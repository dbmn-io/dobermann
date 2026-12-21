// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * SQL endpoints: reading a query's text. One small lexer, shared by the read-only check (sql-guard.ts) and the
 * variable binding (sql-variables.ts), so both see the same words: a word inside a string, a quoted name or a comment
 * is never taken for a keyword, and a {{variable}} is found only where SQL could take a value.
 *
 * PostgreSQL's rules: -- and nested /* *\/ comments, '…' strings ('' inside), E'…' strings (\' inside too), "…" names,
 * $tag$…$tag$ strings. Other engines add theirs here when they come (MySQL's `…` and #, SQL Server's […]).
 */

export type SqlTokenKind = 'word' | 'string' | 'name' | 'comment' | 'variable' | 'param' | 'semicolon' | 'punct' | 'space';

export interface SqlToken {
    kind: SqlTokenKind;
    text: string;
    /** Where it starts in the query, counted from 0. */
    start: number;
    /** 1-based line, for messages. */
    line: number;
}

export class SqlTextError extends Error {
    constructor(message: string, public readonly line: number) {
        super(message);
        this.name = 'SqlTextError';
    }
}

const WORD_START = /[A-Za-z_\u0080-￿]/;
const WORD_PART = /[A-Za-z0-9_$\u0080-￿]/;

/** The query as tokens. Throws SqlTextError on a quote, comment or {{ left open. */
export function lexSql(sql: string): SqlToken[] {
    const tokens: SqlToken[] = [];
    let i = 0;
    let line = 1;
    const push = (kind: SqlTokenKind, end: number, startLine: number) => {
        const text = sql.slice(i, end);
        tokens.push({ kind, text, start: i, line: startLine });
        for (let k = 0; k < text.length; k++) if (text.charCodeAt(k) === 10) line++;
        i = end;
    };
    while (i < sql.length) {
        const c = sql[i];
        const next = sql[i + 1];
        const at = line;
        if (/\s/.test(c)) {
            let j = i + 1;
            while (j < sql.length && /\s/.test(sql[j])) j++;
            push('space', j, at);
        } else if (c === '-' && next === '-') {
            let j = sql.indexOf('\n', i);
            if (j === -1) j = sql.length;
            push('comment', j, at);
        } else if (c === '/' && next === '*') {
            // PostgreSQL nests block comments
            let depth = 1;
            let j = i + 2;
            while (j < sql.length && depth > 0) {
                if (sql[j] === '/' && sql[j + 1] === '*') { depth++; j += 2; }
                else if (sql[j] === '*' && sql[j + 1] === '/') { depth--; j += 2; }
                else j++;
            }
            if (depth > 0) throw new SqlTextError('A /* comment is never closed', at);
            push('comment', j, at);
        } else if (c === "'" || ((c === 'E' || c === 'e') && next === "'" && !isWordBefore(sql, i))) {
            const escapes = c !== "'";
            let j = i + (escapes ? 2 : 1);
            for (;;) {
                if (j >= sql.length) throw new SqlTextError('A quote is never closed', at);
                if (escapes && sql[j] === '\\') { j += 2; continue; }
                if (sql[j] === "'") {
                    if (sql[j + 1] === "'") { j += 2; continue; }
                    j++;
                    break;
                }
                j++;
            }
            push('string', j, at);
        } else if (c === '"') {
            let j = i + 1;
            for (;;) {
                if (j >= sql.length) throw new SqlTextError('A " is never closed', at);
                if (sql[j] === '"') {
                    if (sql[j + 1] === '"') { j += 2; continue; }
                    j++;
                    break;
                }
                j++;
            }
            push('name', j, at);
        } else if (c === '$' && /[0-9]/.test(next || '')) {
            let j = i + 1;
            while (j < sql.length && /[0-9]/.test(sql[j])) j++;
            push('param', j, at);
        } else if (c === '$' && (next === '$' || WORD_START.test(next || ''))) {
            const m = /^\$([A-Za-z_\u0080-￿][A-Za-z0-9_\u0080-￿]*)?\$/.exec(sql.slice(i));
            if (!m) { push('punct', i + 1, at); continue; }
            const tag = m[0];
            const close = sql.indexOf(tag, i + tag.length);
            if (close === -1) throw new SqlTextError(`A ${tag} string is never closed`, at);
            push('string', close + tag.length, at);
        } else if (c === '{' && next === '{') {
            const close = sql.indexOf('}}', i + 2);
            if (close === -1) throw new SqlTextError('A {{ is never closed', at);
            push('variable', close + 2, at);
        } else if (c === ';') {
            push('semicolon', i + 1, at);
        } else if (WORD_START.test(c)) {
            let j = i + 1;
            while (j < sql.length && WORD_PART.test(sql[j])) j++;
            push('word', j, at);
        } else {
            push('punct', i + 1, at);
        }
    }
    return tokens;
}

function isWordBefore(sql: string, i: number): boolean {
    return i > 0 && WORD_PART.test(sql[i - 1]);
}

/** The tokens that carry meaning: no spaces, no comments. */
export function significant(tokens: SqlToken[]): SqlToken[] {
    return tokens.filter(t => t.kind !== 'space' && t.kind !== 'comment');
}
