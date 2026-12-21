// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * SQL endpoints on SQLite (dobermann#75): a database that is one file on this computer, DBMN's own history
 * (`.dbmn/executions.db`) among them. Through sql.js, which DBMN already ships for its history: no new dependency.
 *
 * The file is never written. It is read into memory and the query runs on that copy, with `PRAGMA query_only` on, on
 * top of the read-only check (sql-guard.ts), which this file runs again. A file DBMN is writing as it runs is read as it
 * was last saved (DBMN saves it whole, by renaming a finished copy over it).
 *
 * sql.js runs on this thread. Rows are read a page at a time, and between pages the thread is given back: Stop, the
 * time limit and the rest of DBMN act there. (A query that sorts or groups the whole file does that work before its
 * first row; on DBMN's history, 115,000 runs and 137 MB, that is a few tens of milliseconds.)
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import initSqlJs, { type Database, type SqlJsStatic, type SqlValue } from 'sql.js';
import { checkReadOnlySql } from './sql-guard';
import type { SqlConnectionCheck, SqlConnectionSettings, SqlDriver, SqlFileSettings, SqlRows } from './sql-runner';
import { SqlRefusedError } from './sql-runner';

/** Rows read between giving the thread back. */
const PAGE = 2000;

/** `~` and `~/…` are the home folder; anything else is as given. */
export function sqliteFilePath(file: string): string {
    const trimmed = file.trim();
    if (trimmed === '~') return os.homedir();
    if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) return path.join(os.homedir(), trimmed.slice(2));
    return trimmed;
}

function fileSettings(settings: SqlConnectionSettings): SqlFileSettings {
    if (settings.engine !== 'sqlite') throw new Error(`Not a SQLite database (${settings.engine})`);
    return settings;
}

/** A value as JSON holds it. Bytes (a BLOB) are said, not sent: they mean nothing in a table of rows. */
function plain(value: SqlValue): unknown {
    if (value instanceof Uint8Array) return `(${value.length} bytes)`;
    return value;
}

/** SQLite types a value, not a column: a column's type is that of its first value that isn't empty. */
function typeOf(value: SqlValue): string | undefined {
    if (value === null || value === undefined) return undefined;
    if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'real';
    if (value instanceof Uint8Array) return 'blob';
    return 'text';
}

const giveBack = () => new Promise<void>(resolve => setImmediate(resolve));

export class SqliteDriver implements SqlDriver {
    readonly dialect = 'sqlite' as const;
    private engine?: Promise<SqlJsStatic>;

    /** `wasmPath`: sql.js's `sql-wasm.wasm` (the extension's dist, or node_modules/sql.js/dist). */
    constructor(private readonly options: { wasmPath: string }) {}

    private sqlJs(): Promise<SqlJsStatic> {
        this.engine ??= initSqlJs({ locateFile: () => this.options.wasmPath });
        return this.engine;
    }

    /** The file, opened as a copy in memory that refuses writes. */
    private async open(settings: SqlConnectionSettings): Promise<{ db: Database; name: string }> {
        const file = sqliteFilePath(fileSettings(settings).file);
        let bytes: Buffer;
        try {
            bytes = await fs.promises.readFile(file);
        } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            throw new Error(code === 'ENOENT' ? `There's no file at ${file}` : code === 'EISDIR' ? `${file} is a folder, not a database file` : `Could not read ${file}: ${(error as Error).message}`);
        }
        const SQL = await this.sqlJs();
        const db = new SQL.Database(bytes);
        try {
            // sql.js checks the file lazily: this is where a file that isn't SQLite says so
            db.exec('PRAGMA query_only = ON');
            db.exec('SELECT count(*) FROM sqlite_master');
        } catch (error) {
            db.close();
            const message = (error as Error).message;
            throw new Error(/not a database|malformed/i.test(message) ? `${path.basename(file)} is not a SQLite database` : message);
        }
        return { db, name: path.basename(file) };
    }

    async query(
        settings: SqlConnectionSettings,
        text: string,
        params: unknown[],
        options: { rowLimit: number; timeoutMs: number; signal?: AbortSignal }
    ): Promise<SqlRows> {
        // The core checked it; a driver never runs what it hasn't checked itself
        const check = checkReadOnlySql(text);
        if (!check.ok) throw new SqlRefusedError(check.reason, check.line);
        if (options.signal?.aborted) throw new Error('Stopped');
        const deadline = Date.now() + options.timeoutMs;
        const { db } = await this.open(settings);
        try {
            const statement = db.prepare(text);
            try {
                if (params.length) statement.bind(params.map(p => (p === undefined ? null : p)) as SqlValue[]);
                const columns = statement.getColumnNames();
                const columnTypes: Array<string | undefined> = columns.map(() => undefined);
                const rows: Record<string, unknown>[] = [];
                let truncated = false;
                while (statement.step()) {
                    if (rows.length >= options.rowLimit) {
                        truncated = true;
                        break;
                    }
                    const values = statement.get();
                    const row: Record<string, unknown> = {};
                    columns.forEach((column, i) => {
                        row[column] = plain(values[i]);
                        columnTypes[i] ??= typeOf(values[i]);
                    });
                    rows.push(row);
                    if (rows.length % PAGE === 0) {
                        await giveBack();
                        if (options.signal?.aborted) throw new Error('Stopped');
                        if (Date.now() > deadline) throw new Error(`Stopped after ${Math.round(options.timeoutMs / 1000)} s, the time limit`);
                    }
                }
                return { columns, columnTypes: columnTypes.map(t => t ?? 'null'), rows, truncated };
            } finally {
                statement.free();
            }
        } finally {
            db.close();
        }
    }

    async check(settings: SqlConnectionSettings): Promise<SqlConnectionCheck> {
        const { db, name } = await this.open(settings);
        try {
            const [result] = db.exec("SELECT sqlite_version(), (SELECT count(*) FROM sqlite_master WHERE type IN ('table', 'view'))");
            const [version, tables] = result.values[0];
            return { user: name, serverVersion: `SQLite ${version}`, canWrite: false, tables: Number(tables) };
        } finally {
            db.close();
        }
    }
}
