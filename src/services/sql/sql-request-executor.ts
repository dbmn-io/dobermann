// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * SQL endpoints (dobermann#75): a run's request goes to its database when its method is SQL, and on to the HTTP
 * executor otherwise. Everything around the request (the run's record, its status, the Console, History) is the same
 * as any Run API: the rows come back as the response's data, so the Console shows them and Chain sends them on.
 *
 * The stored request of an SQL run is `{ sql, values }`: the query as written and each {{variable}}'s value, so the
 * Console's Request shows exactly what ran. The query is checked again where it runs (runReadOnlySql).
 *
 * Where it is used: VS Code's runs, and the desktop app's main process. Not the web app (no `run`: it says so), and
 * not the local agent the web app sends requests through, which keeps the HTTP executor.
 */
import type { APIEndpointConfig } from '../../apiConfigManager';
import type { EndpointExecutionOptions, EndpointResponse, IRequestExecutor } from '../execution/request-executor.interface';
import type { SqlConnectionSettings, SqlResult, SqlRunOptions } from './sql-runner';
import { sqlConnectionFor, type EnvironmentDatabase, type SystemKindInfo } from './sql-settings';

/** What an SQL run's stored request holds. */
export interface SqlRequest {
    sql: string;
    values: Record<string, string>;
}

export function sqlRequestBody(request: SqlRequest): string {
    return JSON.stringify(request);
}

export function readSqlRequest(body: string | undefined): SqlRequest | undefined {
    if (!body) return undefined;
    try {
        const parsed = JSON.parse(body) as Partial<SqlRequest>;
        if (typeof parsed.sql !== 'string') return undefined;
        const values: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed.values ?? {})) values[k] = String(v);
        return { sql: parsed.sql, values };
    } catch {
        return undefined;
    }
}

/** Runs a checked query: VS Code calls runReadOnlySql here; the desktop window asks its main process. */
export type SqlRun = (settings: SqlConnectionSettings, sql: string, values: Record<string, string>, options: SqlRunOptions) => Promise<SqlResult>;

export interface SqlTargets {
    getEnvironment(id: string): Promise<({ name: string; systemId?: string; database?: EnvironmentDatabase }) | undefined>;
    getActiveEnvironment(): Promise<({ name: string; systemId?: string; database?: EnvironmentDatabase }) | undefined>;
    getSystem(id: string): Promise<SystemKindInfo | undefined>;
}

/** Where a run's response says it went: the database, never the password. */
export function sqlUrl(settings: SqlConnectionSettings): string {
    if (settings.engine === 'sqlite') return `sqlite:${settings.file}`;
    return `${settings.engine}://${encodeURIComponent(settings.user)}@${settings.host}:${settings.port}/${encodeURIComponent(settings.database)}`;
}

/** Where a query's facts are kept in its response's headers: `column:<name>` is that column's type. */
export const SQL_COLUMN_FACT = 'column:';

/** What a query gave back, as its response's Details show it: rows, time, the database, and each column's type. */
export function sqlResultFacts(result: SqlResult, database: string): Record<string, string> {
    const facts: Record<string, string> = {
        Rows: result.truncated ? `${result.rows.length} (stopped at the row limit)` : String(result.rows.length),
        Time: `${result.durationMs} ms`,
        Database: database
    };
    result.columns.forEach((name, i) => { facts[SQL_COLUMN_FACT + name] = result.columnTypes?.[i] ?? ''; });
    return facts;
}

export class SqlRoutingExecutor implements IRequestExecutor {
    constructor(
        private readonly http: IRequestExecutor,
        private readonly targets: SqlTargets,
        /** Undefined where SQL can't run (the web app). */
        private readonly run: SqlRun | undefined
    ) {}

    async executeEndpoint(endpoint: APIEndpointConfig, abortSignal?: AbortSignal, environmentId?: string, options?: EndpointExecutionOptions): Promise<EndpointResponse> {
        if (endpoint.method !== 'SQL') return this.http.executeEndpoint(endpoint, abortSignal, environmentId, options);
        const started = Date.now();
        const failed = (error: string, url = ''): EndpointResponse => ({ success: false, statusText: error, data: { error }, duration: Date.now() - started, url, error });

        if (!this.run) return failed('SQL endpoints run in VS Code and the desktop app');
        const request = readSqlRequest(endpoint.body);
        if (!request) return failed('The run holds no query');

        const environment = environmentId ? await this.targets.getEnvironment(environmentId) : await this.targets.getActiveEnvironment();
        if (environmentId && !environment) return failed(`Environment '${environmentId}' not found`);
        const system = environment?.systemId ? await this.targets.getSystem(environment.systemId) : undefined;
        const target = sqlConnectionFor(system, environment);
        if (!target.ok) return failed(target.reason);
        const url = sqlUrl(target.settings);

        try {
            const result = await this.run(target.settings, request.sql, request.values, { signal: abortSignal });
            return {
                success: true,
                // (a query that ran is a 200 to the run's record, so it is Completed like any answered request; History
                // and the Console don't show it for SQL)
                status: 200,
                statusText: result.truncated ? `Stopped at ${result.rows.length.toLocaleString()} rows` : 'OK',
                data: result.rows,
                duration: result.durationMs,
                url,
                // (what came back, where an HTTP response keeps its headers: the run's Response > Details shows them)
                headers: sqlResultFacts(result, url)
            };
        } catch (e) {
            return failed(e instanceof Error ? e.message : String(e), url);
        }
    }
}
