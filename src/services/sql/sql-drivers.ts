// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * SQL endpoints (dobermann#75): the driver for each engine, made once per process, and the two things done with them,
 * both read only: run a query (through runReadOnlySql, the core's only way to a database) and Test Connection.
 * Used where a database can be reached: DBMN for VS Code, and the desktop app's main process.
 */
import { OracleDriver } from './oracle-driver';
import { PostgresDriver } from './postgres-driver';
import { SqliteDriver } from './sqlite-driver';
import { runReadOnlySql, type SqlConnectionCheck, type SqlConnectionSettings, type SqlDriver, type SqlEngine, type SqlResult, type SqlRunOptions } from './sql-runner';

const CHECK_TIMEOUT_MS = 15_000;

export interface SqlEngines {
    run(settings: SqlConnectionSettings, sql: string, values: Record<string, unknown>, options?: SqlRunOptions): Promise<SqlResult>;
    check(settings: SqlConnectionSettings, timeoutMs?: number): Promise<SqlConnectionCheck>;
}

/** `sqliteWasm`: sql.js's `sql-wasm.wasm`, which DBMN already ships for its history. */
export function sqlEngines(options: { sqliteWasm: string }): SqlEngines {
    const drivers: Record<SqlEngine, SqlDriver> = {
        postgresql: new PostgresDriver(),
        oracle: new OracleDriver(),
        sqlite: new SqliteDriver({ wasmPath: options.sqliteWasm })
    };
    const driverFor = (settings: SqlConnectionSettings): SqlDriver => {
        const driver = drivers[settings.engine];
        if (!driver) throw new Error(`DBMN can't read ${String(settings.engine)} databases`);
        return driver;
    };
    return {
        run: (settings, sql, values, runOptions) => runReadOnlySql(driverFor(settings), settings, sql, values, runOptions),
        check: (settings, timeoutMs = CHECK_TIMEOUT_MS) => driverFor(settings).check(settings, timeoutMs)
    };
}
