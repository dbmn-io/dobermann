// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * SQL endpoints (dobermann#75): a query's run, as its log reads. The run logs `sql_query_sent` (the query and each
 * {{variable}}'s value, sent to the database as values) and `sql_rows_received` (rows, time, the database, each
 * column's type; or why it did not run). Both log views (the Console's request log, the app's Logs) draw them here.
 */
import { SQL_COLUMN_FACT } from './sql-request-executor';

interface SqlLogEvent {
    event?: string;
    data?: {
        query?: string;
        values?: Record<string, unknown>;
        environment?: string;
        database?: string;
        rows?: number;
        facts?: Record<string, string>;
        error?: string;
        duration?: number;
    };
}

export function isSqlLogEvent(event: { event?: string } | undefined): boolean {
    return event?.event === 'sql_query_sent' || event?.event === 'sql_rows_received';
}

/** The lines under the event's own heading line, indented by `pad`. */
export function sqlLogLines(event: SqlLogEvent, pad = '   '): string[] {
    const data = event.data ?? {};
    const lines: string[] = [];
    if (event.event === 'sql_query_sent') {
        if (data.environment) lines.push(`${pad}🏢 ${data.environment}`);
        lines.push(`${pad}🗄️ Query:`);
        for (const line of String(data.query ?? '').split('\n')) lines.push(`${pad}   ${line}`);
        const values = Object.entries(data.values ?? {});
        if (values.length) {
            lines.push(`${pad}🔣 Values (sent to the database as values, never in the query):`);
            for (const [name, value] of values) lines.push(`${pad}   ${name} = ${String(value)}`);
        }
        return lines;
    }
    const took = data.duration !== undefined ? ` in ${data.duration} ms` : '';
    if (data.error) {
        lines.push(`${pad}❌ Not run${took}: ${data.error}`);
        if (data.database) lines.push(`${pad}🗄️ ${data.database}`);
        return lines;
    }
    const facts = data.facts ?? {};
    lines.push(`${pad}✅ ${facts.Rows ?? String(data.rows ?? 0)} rows${took}`);
    if (data.database) lines.push(`${pad}🗄️ ${data.database}`);
    const columns = Object.entries(facts).filter(([name]) => name.startsWith(SQL_COLUMN_FACT));
    if (columns.length) {
        lines.push(`${pad}📋 Columns:`);
        for (const [name, type] of columns) lines.push(`${pad}   ${name.slice(SQL_COLUMN_FACT.length)}: ${type || '?'}`);
    }
    return lines;
}
