// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * SQL endpoints on Oracle Database, through `oracledb` (Oracle's own driver, Thin mode: plain JavaScript, no Oracle
 * Client to install, no dependencies). No ORM and no query builder: the query is sent as written, with its
 * {{variables}} as bind values (:v1, :v2… bound by name, so a variable used twice is one value).
 *
 * The database's own guards, on top of the read-only check (sql-guard.ts), which this file runs again:
 *  - every query runs inside SET TRANSACTION READ ONLY, which Oracle holds to: an INSERT, UPDATE, DELETE, MERGE or
 *    SELECT … FOR UPDATE is refused (ORA-01456), and the transaction is always rolled back, never committed;
 *  - `execute` runs exactly one statement; Oracle refuses a second;
 *  - a time limit on every call (callTimeout), and Stop breaks the call (connection.break()).
 * Each run opens one connection and closes it: SQL endpoints run once in a while, not thousands of times a second.
 */
/// <reference path="../../types/oracledb.d.ts" />
import oracledb = require('oracledb');
import { checkReadOnlySql } from './sql-guard';
import { lexSql } from './sql-text';
import { exactNumber } from './postgres-driver';
import type { SqlConnectionCheck, SqlConnectionSettings, SqlDriver, SqlRows, SqlServerSettings } from './sql-runner';
import { SqlRefusedError } from './sql-runner';

/** Rows are read from the database in pages of this many, so a stopped or limited run never reads everything. */
const PAGE = 1000;
const CONNECT_TIMEOUT_S = 10;

/** A schema name as Oracle takes it unquoted (it is put in the session's ALTER, never in the user's query). */
const SCHEMA_NAME = /^[A-Za-z][A-Za-z0-9_$#]{0,127}$/;

function serverSettings(settings: SqlConnectionSettings): SqlServerSettings {
    if (settings.engine !== 'oracle') throw new Error(`Not an Oracle database (${settings.engine})`);
    return settings;
}

/** host:port/service, by Oracle's Easy Connect; tcps:// when encrypted ("require" doesn't check the certificate's name). */
export function oracleConnectString(settings: SqlServerSettings): string {
    const address = `${settings.host}:${settings.port}/${settings.database}`;
    if (settings.ssl === 'off') return address;
    return `tcps://${address}${settings.ssl === 'require' ? '?ssl_server_dn_match=false' : ''}`;
}

/** Oracle refuses a statement that ends in ;, which the read-only check allows: the last one, and only that, is dropped. */
export function withoutFinalSemicolon(text: string): string {
    const tokens = lexSql(text);
    for (let k = tokens.length - 1; k >= 0; k--) {
        const t = tokens[k];
        if (t.kind === 'space' || t.kind === 'comment') continue;
        if (t.kind !== 'semicolon') return text;
        return tokens.slice(0, k).map(x => x.text).join('') + tokens.slice(k + 1).map(x => x.text).join('');
    }
    return text;
}

/** The bind values by name: $1 → v1, as the bound text writes them (:v1). */
function bindsByName(params: unknown[]): Record<string, unknown> {
    return Object.fromEntries(params.map((value, k) => [`v${k + 1}`, value ?? null]));
}

/**
 * A value as the Console and Chain take it. Numbers come as Oracle's text and are numbers when a number holds them
 * exactly (one past that stays text, so no digit is lost); binary is hex.
 * Dates: Oracle's driver hands every one over as a JavaScript Date, a DATE or TIMESTAMP (which have no time zone) read
 * as this computer's local time. So they are written back from the local clock, as Oracle holds them:
 * 2026-12-17T08:30:00, and a DATE at midnight as its day, 2026-12-17 (an Oracle DATE always has a time). A TIMESTAMP
 * WITH TIME ZONE is a moment, written as ISO's UTC.
 */
function plain(value: unknown, dbType: number | undefined): unknown {
    if (value === null || value === undefined) return null;
    if (Buffer.isBuffer(value)) return '\\x' + value.toString('hex');
    if (typeof value === 'string' && (dbType === NUMBER || dbType === BINARY_DOUBLE || dbType === BINARY_FLOAT)) return oracleNumber(value);
    if (value instanceof Date) {
        if (isNaN(value.getTime())) return null;
        if (dbType === DATE) return localDateTime(value, false);
        if (dbType === TIMESTAMP) return localDateTime(value, true);
        return value.toISOString();
    }
    return value;
}

/** Oracle writes 0.5 as .5 and -0.5 as -.5. */
export function oracleNumber(text: string): number | string {
    const normal = text.replace(/^(-?)\./, '$10.');
    return exactNumber(normal) ?? text;
}

/** The wall-clock time a Date was made from, as ISO writes it without a zone; a DATE at midnight is its day. */
export function localDateTime(d: Date, withMillis: boolean): string {
    const two = (n: number) => String(n).padStart(2, '0');
    const day = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
    const ms = d.getMilliseconds();
    if (!withMillis && !d.getHours() && !d.getMinutes() && !d.getSeconds()) return day;
    const time = `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
    return `${day}T${time}${withMillis && ms ? '.' + String(ms).padStart(3, '0') : ''}`;
}

const typeNum = (t: unknown): number | undefined => (t && typeof t === 'object' && 'num' in t ? Number((t as { num: number }).num) : undefined);
const NUMBER = typeNum(oracledb.DB_TYPE_NUMBER);
const BINARY_DOUBLE = typeNum(oracledb.DB_TYPE_BINARY_DOUBLE);
const BINARY_FLOAT = typeNum(oracledb.DB_TYPE_BINARY_FLOAT);
const DATE = typeNum(oracledb.DB_TYPE_DATE);
const TIMESTAMP = typeNum(oracledb.DB_TYPE_TIMESTAMP);
const AS_TEXT = new Set([NUMBER, BINARY_DOUBLE, BINARY_FLOAT, typeNum(oracledb.DB_TYPE_CLOB), typeNum(oracledb.DB_TYPE_NCLOB)]);
const AS_BYTES = new Set([typeNum(oracledb.DB_TYPE_BLOB)]);

/** Numbers and CLOBs fetched as text, BLOBs as bytes, so `plain` decides what each is (no digit lost to a float). */
function fetchTypeHandler(meta: oracledb.Metadata<unknown>): oracledb.FetchTypeHandlerReturn | undefined {
    const n = typeNum(meta.dbType);
    if (AS_TEXT.has(n)) return { type: oracledb.STRING };
    if (AS_BYTES.has(n)) return { type: oracledb.BUFFER };
    return undefined;
}

async function readOnly<T>(settings: SqlConnectionSettings, timeoutMs: number, signal: AbortSignal | undefined, work: (conn: oracledb.Connection) => Promise<T>): Promise<T> {
    const db = serverSettings(settings);
    if (db.schema && !SCHEMA_NAME.test(db.schema)) throw new Error(`"${db.schema}" is not a schema name Oracle takes`);
    const conn = await oracledb.getConnection({
        user: db.user,
        password: db.password,
        connectString: oracleConnectString(db),
        connectTimeout: CONNECT_TIMEOUT_S
    });
    const stop = () => { void conn.break().catch(() => { /* (the call ends with its own error) */ }); };
    signal?.addEventListener('abort', stop, { once: true });
    try {
        conn.callTimeout = Math.max(1, Math.round(timeoutMs));
        conn.module = 'DBMN';
        if (db.schema) await conn.execute(`ALTER SESSION SET CURRENT_SCHEMA = ${db.schema}`);
        await conn.execute('SET TRANSACTION READ ONLY');
        try {
            return await work(conn);
        } finally {
            await conn.rollback().catch(() => { /* (the connection closes next) */ });
        }
    } finally {
        signal?.removeEventListener('abort', stop);
        await conn.close().catch(() => { /* (already gone) */ });
    }
}

/**
 * Oracle's error as the Console shows it: its ORA- line, without the link to Oracle's help that follows it, and the
 * time limit said as the other engines say it.
 */
export function plainError(e: unknown, timeoutMs: number): Error {
    const message = e instanceof Error ? e.message : String(e);
    if (/^NJS-123\b/.test(message)) return new Error(`Stopped after ${Math.round(timeoutMs / 1000)} s, the time limit`);
    const first = message.split('\n').find(line => line.trim() && !/^Help:/.test(line.trim())) ?? message;
    return new Error(first.trim());
}

export class OracleDriver implements SqlDriver {
    readonly dialect = 'oracle' as const;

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
        try {
            return await readOnly(settings, options.timeoutMs, options.signal, async conn => {
                const result = await conn.execute<Record<string, unknown>>(withoutFinalSemicolon(text), bindsByName(params), {
                    resultSet: true,
                    outFormat: oracledb.OUT_FORMAT_OBJECT,
                    fetchTypeHandler
                });
                const meta = result.metaData ?? [];
                const columns = meta.map(m => m.name);
                const columnTypes = meta.map(m => (m.dbTypeName ?? '').toLowerCase());
                const types = Object.fromEntries(meta.map(m => [m.name, typeNum(m.dbType)]));
                const rows: Record<string, unknown>[] = [];
                let truncated = false;
                const set = result.resultSet;
                if (set) {
                    try {
                        for (;;) {
                            const page = await set.getRows(PAGE);
                            for (const row of page) {
                                if (rows.length >= options.rowLimit) { truncated = true; break; }
                                const out: Record<string, unknown> = {};
                                for (const k of Object.keys(row)) out[k] = plain(row[k], types[k]);
                                rows.push(out);
                            }
                            if (truncated || page.length < PAGE) break;
                        }
                    } finally {
                        await set.close().catch(() => { /* (the connection closes next) */ });
                    }
                }
                return { columns, columnTypes, rows, truncated };
            });
        } catch (e) {
            if (options.signal?.aborted) throw new Error('Stopped');
            throw plainError(e, options.timeoutMs);
        }
    }

    async check(settings: SqlConnectionSettings, timeoutMs: number): Promise<SqlConnectionCheck> {
        return this.checked(settings, timeoutMs).catch(e => { throw plainError(e, timeoutMs); });
    }

    private async checked(settings: SqlConnectionSettings, timeoutMs: number): Promise<SqlConnectionCheck> {
        return readOnly(settings, timeoutMs, undefined, async conn => {
            // Could this user change data? Tables of its own, a grant on someone else's (directly or through a role
            // in force), or an ANY TABLE privilege.
            const r = await conn.execute<{ USERNAME: string; CAN_WRITE: number }>(`
                SELECT USER AS USERNAME,
                       CASE WHEN EXISTS (SELECT 1 FROM user_tables)
                              OR EXISTS (SELECT 1 FROM user_tab_privs WHERE grantee = USER AND privilege IN ('INSERT', 'UPDATE', 'DELETE'))
                              OR EXISTS (SELECT 1 FROM role_tab_privs WHERE role IN (SELECT role FROM session_roles) AND privilege IN ('INSERT', 'UPDATE', 'DELETE'))
                              OR EXISTS (SELECT 1 FROM session_privs WHERE privilege IN ('INSERT ANY TABLE', 'UPDATE ANY TABLE', 'DELETE ANY TABLE'))
                            THEN 1 ELSE 0 END AS CAN_WRITE
                  FROM dual`, [], { outFormat: oracledb.OUT_FORMAT_OBJECT });
            const row = r.rows?.[0];
            return {
                user: String(row?.USERNAME ?? serverSettings(settings).user),
                serverVersion: `Oracle ${conn.oracleServerVersionString}`,
                canWrite: Number(row?.CAN_WRITE) === 1
            };
        });
    }
}
