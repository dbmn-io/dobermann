// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * dobermann#75: the desktop window's side of SQL endpoints. A query is sent to the main process (desktop-sql.ts), which
 * runs it read only; Stop cancels it there. What DBMN refused comes back as a refusal, as it does in VS Code.
 */
import type { SqlRun } from '../sql/sql-request-executor';
import { SqlRefusedError, type SqlConnectionCheck, type SqlConnectionSettings } from '../sql/sql-runner';
import type { DesktopBridge } from './desktop-protocol';

function newId(): string {
    return globalThis.crypto.randomUUID();
}

export function bridgeSqlRun(bridge: Pick<DesktopBridge, 'sql' | 'cancelSql'>): SqlRun {
    return async (settings, sql, values, options) => {
        const id = newId();
        const stop = () => bridge.cancelSql(id);
        if (options.signal?.aborted) throw new Error('Stopped');
        options.signal?.addEventListener('abort', stop, { once: true });
        try {
            const reply = await bridge.sql({
                id, settings: { ...settings }, sql, values,
                ...(options.rowLimit ? { rowLimit: options.rowLimit } : {}),
                ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {})
            });
            if (reply.ok) return { columns: reply.columns, columnTypes: reply.columnTypes, rows: reply.rows, truncated: reply.truncated, durationMs: reply.durationMs };
            if (reply.refused) throw new SqlRefusedError(reply.error, reply.line);
            throw new Error(reply.aborted ? 'Stopped' : reply.error);
        } finally {
            options.signal?.removeEventListener('abort', stop);
        }
    };
}

/** Test Connection, from the desktop window. */
export function bridgeCheckDatabase(bridge: Pick<DesktopBridge, 'checkDatabase'>): (settings: SqlConnectionSettings) => Promise<SqlConnectionCheck> {
    return async settings => {
        const reply = await bridge.checkDatabase({ settings: { ...settings } });
        if (!reply.ok) throw new Error(reply.error);
        return { user: reply.user, serverVersion: reply.serverVersion, canWrite: reply.canWrite, ...(reply.tables !== undefined ? { tables: reply.tables } : {}) };
    };
}
