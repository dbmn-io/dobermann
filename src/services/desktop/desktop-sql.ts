// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * dobermann#75: the desktop app's main process runs SQL endpoints' queries for its window, which cannot open a database
 * connection. The window is not trusted (desktop-protocol.ts): every payload is parsed first, and the query goes through
 * runReadOnlySql, the core's only way to a database, which refuses anything but one read-only SELECT. The page gets back
 * rows, or why not.
 */
import type { SqlEngines } from '../sql/sql-drivers';
import { SqlRefusedError } from '../sql/sql-runner';
import {
    desktopFetchCancelSchema, desktopSqlCheckSchema, desktopSqlRequestSchema,
    type DesktopSqlCheckReply, type DesktopSqlReply
} from './desktop-protocol';

export interface DesktopSqlRunner {
    run(raw: unknown): Promise<DesktopSqlReply>;
    cancel(raw: unknown): void;
    check(raw: unknown): Promise<DesktopSqlCheckReply>;
}

const CHECK_TIMEOUT_MS = 15_000;

export function desktopSqlRunner(deps: { engines: SqlEngines; log?: (message: string, error?: unknown) => void }): DesktopSqlRunner {
    const running = new Map<string, AbortController>();
    return {
        async run(raw) {
            const parsed = desktopSqlRequestSchema.safeParse(raw);
            if (!parsed.success) return { ok: false, aborted: false, error: 'Not a query DBMN can run.' };
            const { id, settings, sql, values, rowLimit, timeoutMs } = parsed.data;
            const stop = new AbortController();
            running.set(id, stop);
            try {
                const result = await deps.engines.run(settings, sql, values, {
                    signal: stop.signal,
                    ...(rowLimit ? { rowLimit } : {}),
                    ...(timeoutMs ? { timeoutMs } : {})
                });
                return { ok: true, columns: result.columns, columnTypes: result.columnTypes, rows: result.rows, truncated: result.truncated, durationMs: result.durationMs };
            } catch (error) {
                if (error instanceof SqlRefusedError) return { ok: false, aborted: false, refused: true, error: error.message, ...(error.line ? { line: error.line } : {}) };
                const message = error instanceof Error ? error.message : String(error);
                if (!stop.signal.aborted) deps.log?.('SQL query failed', message);
                return { ok: false, aborted: stop.signal.aborted, error: message };
            } finally {
                running.delete(id);
            }
        },
        cancel(raw) {
            const parsed = desktopFetchCancelSchema.safeParse(raw);
            if (parsed.success) running.get(parsed.data.id)?.abort();
        },
        async check(raw) {
            const parsed = desktopSqlCheckSchema.safeParse(raw);
            if (!parsed.success) return { ok: false, error: 'Not a database DBMN can reach.' };
            try {
                return { ok: true, ...(await deps.engines.check(parsed.data.settings, CHECK_TIMEOUT_MS)) };
            } catch (error) {
                return { ok: false, error: error instanceof Error ? error.message : String(error) };
            }
        }
    };
}
