// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * SQL endpoints on PostgreSQL, through `postgres` (porsager/postgres, 3.4: no dependencies, CommonJS). No ORM and no
 * query builder: the query is sent as written, with its {{variables}} as parameters.
 *
 * The database's own guards, on top of the read-only check (sql-guard.ts), which this file runs again:
 *  - the session starts read only (default_transaction_read_only), with a time limit (statement_timeout);
 *  - the query runs inside BEGIN TRANSACTION READ ONLY, and that transaction is always rolled back, never committed.
 *    PostgreSQL refuses there any write, nextval, SELECT … FOR UPDATE, and switching back to read-write;
 *  - it goes by the extended protocol (simple: false), where PostgreSQL itself refuses a second statement
 *    ("cannot insert multiple commands into a prepared statement"). The simple protocol would run them all.
 * Each run opens one connection and closes it: SQL endpoints run once in a while, not thousands of times a second.
 */
import postgres = require('postgres');
import { checkReadOnlySql } from './sql-guard';
import type { SqlConnectionCheck, SqlConnectionSettings, SqlDriver, SqlRows } from './sql-runner';
import { SqlRefusedError } from './sql-runner';

/** Rows are read from the database in pages of this many, so a stopped or limited run never reads everything. */
const PAGE = 1000;
const CONNECT_TIMEOUT_S = 10;
/** The extended protocol: one statement per call, enforced by PostgreSQL. `simple` is read by the driver
 *  (cjs/src/index.js: `'simple' in options ? options.simple : args.length === 0`) but missing from its types. */
const ONE_STATEMENT = { simple: false } as unknown as postgres.UnsafeQueryOptions;
/** Our own fixed BEGIN and ROLLBACK. */
const FIXED = { simple: true } as unknown as postgres.UnsafeQueryOptions;

// PostgreSQL type ids kept as the database's own text: a date stays 2026-12-21 (not a JavaScript Date at midnight
// UTC), and exact numbers and big integers are already text in `postgres`, so no digits are lost
const DATE_OID = 1082;

function open(settings: SqlConnectionSettings, timeoutMs: number) {
    const connection: Record<string, string> = {
        application_name: 'DBMN',
        default_transaction_read_only: 'on',
        statement_timeout: String(Math.max(1, Math.round(timeoutMs)))
    };
    if (settings.schema) connection.search_path = settings.schema;
    return postgres({
        host: settings.host,
        port: settings.port,
        database: settings.database,
        username: settings.user,
        password: settings.password,
        ssl: settings.ssl === 'verify' ? 'verify-full' : settings.ssl === 'require' ? 'require' : false,
        max: 1,
        prepare: false,
        connect_timeout: CONNECT_TIMEOUT_S,
        idle_timeout: 1,
        onnotice: () => { /* (notices are not results) */ },
        connection,
        types: {
            date: { to: DATE_OID, from: [DATE_OID], serialize: (x: unknown) => String(x), parse: (x: string) => x }
        }
    });
}

/** A value as the Console and Chain take it: a timestamp as ISO text, binary as hex. */
function plain(value: unknown): unknown {
    if (value instanceof Date) return isNaN(value.getTime()) ? null : value.toISOString();
    if (Buffer.isBuffer(value)) return '\\x' + value.toString('hex');
    return value;
}

async function readOnly<T>(settings: SqlConnectionSettings, timeoutMs: number, work: (conn: postgres.ReservedSql) => Promise<T>): Promise<T> {
    const sql = open(settings, timeoutMs);
    try {
        const conn = await sql.reserve();
        try {
            await conn.unsafe('BEGIN TRANSACTION READ ONLY', [], FIXED);
            try {
                return await work(conn);
            } finally {
                await conn.unsafe('ROLLBACK', [], FIXED).catch(() => { /* (the connection closes next) */ });
            }
        } finally {
            conn.release();
        }
    } finally {
        await sql.end({ timeout: 1 });
    }
}

export class PostgresDriver implements SqlDriver {
    readonly dialect = 'postgresql' as const;

    async query(
        settings: SqlConnectionSettings,
        text: string,
        params: unknown[],
        options: { rowLimit: number; timeoutMs: number; signal?: AbortSignal }
    ): Promise<SqlRows> {
        // (again here, so a caller that reaches the driver without runReadOnlySql skips nothing)
        const check = checkReadOnlySql(text, { bound: true });
        if (!check.ok) throw new SqlRefusedError(check.reason, check.line);
        if (options.signal?.aborted) throw new Error('Stopped');
        return readOnly(settings, options.timeoutMs, async conn => {
            const query = conn.unsafe(text, params as postgres.ParameterOrJSON<never>[], ONE_STATEMENT);
            const stop = () => { query.cancel(); };
            options.signal?.addEventListener('abort', stop, { once: true });
            const rows: Record<string, unknown>[] = [];
            let columns: string[] = [];
            let truncated = false;
            try {
                for await (const page of query.cursor(PAGE)) {
                    const described = (page as unknown as { columns?: { name: string }[] }).columns;
                    if (!columns.length && described) columns = described.map(c => c.name);
                    for (const row of page) {
                        if (rows.length >= options.rowLimit) { truncated = true; break; }
                        const out: Record<string, unknown> = {};
                        for (const k of Object.keys(row)) out[k] = plain((row as Record<string, unknown>)[k]);
                        rows.push(out);
                    }
                    if (truncated) break;
                }
            } finally {
                options.signal?.removeEventListener('abort', stop);
            }
            if (!columns.length && rows.length) columns = Object.keys(rows[0]);
            // No rows: the columns still head the Console (described, not run again)
            if (!columns.length) {
                const described = await conn.unsafe(text, params as postgres.ParameterOrJSON<never>[], ONE_STATEMENT).describe();
                columns = (described.columns || []).map(c => c.name);
            }
            return { columns, rows, truncated };
        });
    }

    async check(settings: SqlConnectionSettings, timeoutMs: number): Promise<SqlConnectionCheck> {
        return readOnly(settings, timeoutMs, async conn => {
            // Tables, views and foreign tables outside PostgreSQL's own schemas that the user could change. (Not
            // information_schema.table_privileges: it counts pg_settings, which every user may UPDATE.)
            const [r] = await conn.unsafe(`
                SELECT current_user AS "user",
                       current_setting('server_version') AS "serverVersion",
                       COALESCE((SELECT rolsuper FROM pg_roles WHERE rolname = current_user), false)
                       OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                                   WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
                                     AND n.nspname NOT IN ('pg_catalog', 'information_schema')
                                     AND n.nspname NOT LIKE 'pg\\_toast%' AND n.nspname NOT LIKE 'pg\\_temp%'
                                     AND has_schema_privilege(n.oid, 'USAGE')
                                     AND has_table_privilege(c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE')) AS "canWrite"`, [], ONE_STATEMENT);
            return { user: String(r.user), serverVersion: String(r.serverVersion), canWrite: !!r.canWrite };
        });
    }
}
