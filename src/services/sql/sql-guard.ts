// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * SQL endpoints read data and never change it (James, 2026-12-21: "there's no back door here to run an update. It's
 * got to be in the core platform."). This check is the first of three, all in the core, none in a screen:
 *
 *  1. here: the text is one SELECT (or WITH … SELECT) and nothing that writes or locks can hide inside it;
 *  2. the runner (sql-runner.ts): the session starts read only, the query runs in a READ ONLY transaction, and that
 *     transaction is always rolled back, never committed;
 *  3. the database user: Test Connection says when the user could write, and suggests one that can only read.
 *
 * The check is strict on purpose: a word that could write is refused even where it would be harmless, and the
 * message says which word and on which line. It can never be turned off.
 */
import { lexSql, significant, SqlTextError, type SqlToken } from './sql-text';

export type SqlCheck = { ok: true } | { ok: false; reason: string; line?: number };

/** Words that write or lock even inside a SELECT: a data-changing WITH, SELECT … INTO a new table, FOR UPDATE. */
const WRITING_WORDS = new Set(['insert', 'update', 'delete', 'merge', 'upsert', 'into', 'truncate', 'copy']);

/**
 * Functions a SELECT can call that act outside the query: on another database (dblink), on the server's files
 * (lo_*, pg_read_file), on other sessions or the server, on settings, or on sequences. A READ ONLY transaction stops
 * most of them; these are refused before they reach it, so a misconfigured server is never the only guard.
 */
const ACTING_FUNCTIONS = new Set([
    'dblink', 'dblink_exec', 'dblink_connect', 'dblink_connect_u', 'dblink_send_query', 'dblink_open', 'dblink_fetch',
    'lo_import', 'lo_export', 'lo_unlink', 'lo_create', 'lo_creat', 'lo_put', 'lo_from_bytea', 'lo_truncate',
    'pg_read_file', 'pg_read_binary_file', 'pg_ls_dir', 'pg_stat_file',
    'pg_terminate_backend', 'pg_cancel_backend', 'pg_reload_conf', 'pg_rotate_logfile', 'pg_promote', 'pg_switch_wal',
    'pg_create_restore_point', 'pg_notify', 'pg_advisory_lock', 'pg_advisory_xact_lock', 'pg_try_advisory_lock',
    'pg_try_advisory_xact_lock', 'pg_advisory_lock_shared', 'pg_advisory_xact_lock_shared',
    'set_config', 'nextval', 'setval', 'query_to_xml', 'query_to_xml_and_xmlschema', 'cursor_to_xml', 'table_to_xml'
]);

const FIRST_WORDS = new Set(['select', 'with']);

/**
 * Whether `sql` may run: one SELECT that cannot write. `bound`: the text has been through bindSqlVariables, so $1, $2…
 * are its own parameters (a driver checks again with this, so calling a driver directly skips nothing).
 */
export function checkReadOnlySql(sql: string, opts: { bound?: boolean } = {}): SqlCheck {
    let tokens: SqlToken[];
    try {
        tokens = significant(lexSql(sql));
    } catch (e) {
        if (e instanceof SqlTextError) return { ok: false, reason: e.message, line: e.line };
        throw e;
    }
    if (tokens.length === 0) return { ok: false, reason: 'There is no query to run' };

    // One statement: a ; only at the very end
    const last = tokens[tokens.length - 1].kind === 'semicolon' ? tokens.length - 1 : tokens.length;
    const body = tokens.slice(0, last);
    const extra = body.find(t => t.kind === 'semicolon');
    if (extra) return { ok: false, reason: 'Only one query runs at a time: there is a ; before the end', line: extra.line };
    if (body.length === 0) return { ok: false, reason: 'There is no query to run' };

    // It starts with SELECT or WITH (after any opening brackets)
    const first = body.find(t => !(t.kind === 'punct' && t.text === '('));
    if (!first || first.kind !== 'word' || !FIRST_WORDS.has(first.text.toLowerCase())) {
        const word = first && first.kind === 'word' ? first.text.toUpperCase() : (first ? first.text : '');
        return { ok: false, reason: `Only SELECT queries run${word ? `, and this one starts with ${word}` : ''}`, line: first?.line };
    }

    for (let k = 0; k < body.length; k++) {
        const t = body[k];
        if (t.kind === 'param' && !opts.bound) {
            return { ok: false, reason: `Use a {{variable}} in place of ${t.text}`, line: t.line };
        }
        const next = body[k + 1];
        // A quoted name called as a function ("dblink"(…)) is checked as the function it names
        if (t.kind === 'name') {
            const named = t.text.slice(1, -1).replace(/""/g, '"').toLowerCase();
            if (next && next.kind === 'punct' && next.text === '(' && ACTING_FUNCTIONS.has(named)) {
                return { ok: false, reason: `${named}() acts outside the query, so it isn't run here`, line: t.line };
            }
            continue;
        }
        if (t.kind !== 'word') continue;
        const w = t.text.toLowerCase();
        // U&"…" and U&'…' spell names and text in escapes, which this check couldn't read: refused
        if (w === 'u' && next && next.kind === 'punct' && next.text === '&' && next.start === t.start + 1) {
            return { ok: false, reason: 'U& escaped names and text aren\'t supported here', line: t.line };
        }
        if (WRITING_WORDS.has(w)) return { ok: false, reason: `Only SELECT queries run, and this one has ${t.text.toUpperCase()}`, line: t.line };
        // FOR SHARE / FOR KEY SHARE / FOR NO KEY UPDATE lock rows (FOR UPDATE is refused above, by UPDATE)
        if (w === 'for') {
            const after = body.slice(k + 1, k + 3).map(x => x.kind === 'word' ? x.text.toLowerCase() : '');
            if (after[0] === 'share' || (after[0] === 'key' && after[1] === 'share')) {
                return { ok: false, reason: 'FOR SHARE locks rows: queries here only read', line: t.line };
            }
        }
        if (next && next.kind === 'punct' && next.text === '(' && ACTING_FUNCTIONS.has(w)) {
            return { ok: false, reason: `${t.text}() acts outside the query, so it isn't run here`, line: t.line };
        }
    }
    return { ok: true };
}
