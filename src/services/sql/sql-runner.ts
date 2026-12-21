// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * SQL endpoints: run one read-only query and give back its rows. The ONLY way a query reaches a database: the
 * read-only check (sql-guard.ts) and the {{variable}} binding (sql-variables.ts) happen here, before any driver is
 * called, so no screen or caller can skip them. A driver (postgres-driver.ts) adds the database's own guards: a
 * session that starts read only, a READ ONLY transaction that is always rolled back, one statement per call.
 *
 * Runs where Node runs: the VS Code extension host and the desktop app's main process. Never in a webview, and not in
 * the web app, which cannot open a database connection.
 */
import { checkReadOnlySql } from './sql-guard';
import { bindSqlVariables, type SqlDialect } from './sql-variables';
import { SqlTextError } from './sql-text';

export type SqlEngine = 'postgresql' | 'oracle' | 'sqlite';

/** How SQL endpoints reach one database: a Database System's environment. */
export type SqlConnectionSettings = SqlServerSettings | SqlFileSettings;

/** A database on a server (PostgreSQL, Oracle). The password comes from secret storage. */
export interface SqlServerSettings {
    engine: 'postgresql' | 'oracle';
    host: string;
    port: number;
    /** PostgreSQL: the database's name. Oracle: its service name (FREEPDB1, ORCLPDB1…). */
    database: string;
    user: string;
    password: string;
    /** verify: encrypted, the server's certificate checked; require: encrypted, not checked; off: not encrypted. */
    ssl: 'verify' | 'require' | 'off';
    /** The schema names are looked up in, so queries can leave it out (wms_test vs wms_prod). */
    schema?: string;
}

/** A database that is one file on this computer (SQLite): DBMN's own history, say. `~` is the home folder. */
export interface SqlFileSettings {
    engine: 'sqlite';
    file: string;
}

export interface SqlRunOptions {
    /** Stop reading after this many rows and say so. */
    rowLimit?: number;
    /** The database cancels the query after this long. */
    timeoutMs?: number;
    signal?: AbortSignal;
}

export const SQL_DEFAULT_ROW_LIMIT = 100_000;
export const SQL_DEFAULT_TIMEOUT_MS = 60_000;

export interface SqlRows {
    /** Column names, in the query's order. */
    columns: string[];
    /** Each column's type as the database names it (text, integer, date…), in the same order; '' when not known. */
    columnTypes?: string[];
    rows: Record<string, unknown>[];
    /** More rows were there than rowLimit. */
    truncated: boolean;
}

export interface SqlResult extends SqlRows {
    durationMs: number;
}

export interface SqlConnectionCheck {
    /** Who DBMN signed in as; for a file, the file's name. */
    user: string;
    /** A file: how many tables and views it holds. */
    tables?: number;
    serverVersion: string;
    /** The user may write to some table (or is a superuser): queries still only read, but a read-only user is safer. */
    canWrite: boolean;
}

/** One database engine's driver. Given a query already checked and bound; it adds the database's own guards. */
export interface SqlDriver {
    readonly dialect: SqlDialect;
    query(settings: SqlConnectionSettings, text: string, params: unknown[], options: Required<Omit<SqlRunOptions, 'signal'>> & { signal?: AbortSignal }): Promise<SqlRows>;
    check(settings: SqlConnectionSettings, timeoutMs: number): Promise<SqlConnectionCheck>;
}

/** A query DBMN would not run, or values it was not given: nothing was sent to the database. */
export class SqlRefusedError extends Error {
    constructor(message: string, public readonly line?: number) {
        super(message);
        this.name = 'SqlRefusedError';
    }
}

/**
 * Run `sql` on the database `settings` names. `values` holds each {{variable}}'s value, keyed by what is inside its
 * braces (SkuPrefix, A8:yesterday, ENV:Site), already resolved by the caller. Throws SqlRefusedError before anything
 * is sent when the query is not one SELECT, or a value is missing; the driver's errors otherwise.
 */
export async function runReadOnlySql(
    driver: SqlDriver,
    settings: SqlConnectionSettings,
    sql: string,
    values: Record<string, unknown>,
    options: SqlRunOptions = {}
): Promise<SqlResult> {
    const check = checkReadOnlySql(sql);
    if (!check.ok) throw new SqlRefusedError(check.reason, check.line);
    let bound;
    try {
        bound = bindSqlVariables(sql, driver.dialect);
    } catch (e) {
        if (e instanceof SqlTextError) throw new SqlRefusedError(e.message, e.line);
        throw e;
    }
    const missing = bound.variables.filter(v => !(v in values));
    if (missing.length) throw new SqlRefusedError(`No value for ${missing.map(v => `{{${v}}}`).join(', ')}`);
    const params = bound.variables.map(v => values[v]);
    const started = Date.now();
    const rows = await driver.query(settings, bound.text, params, {
        rowLimit: options.rowLimit ?? SQL_DEFAULT_ROW_LIMIT,
        timeoutMs: options.timeoutMs ?? SQL_DEFAULT_TIMEOUT_MS,
        signal: options.signal
    });
    return { ...rows, durationMs: Date.now() - started };
}
