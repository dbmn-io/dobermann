// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A saved query runs its own APIs (2026-12-27, James: "what do we need to build … to support this"): each view that
 * says what to run (its `fetch`: endpoint, environment by id, header values, inputs) runs it in the background
 * (RunOrchestrator.runInBackground), then reads the new run. Example: Get items in PROD, and in STAGING for three orgs.
 *
 *  - Any endpoint runs (James, 2026-12-27: "Let users compare ANYTHING"), its body made from its template and the
 *    view's inputs. Production is confirmed once for the whole query, naming each production run's method and path.
 *    With nowhere to ask, or a no, nothing runs. A failed run is never sent again by itself.
 *  - Runs go one after another (one environment's runs share its one sign-in; side by side across environments is
 *    not built).
 *  - A run that fails marks its view failed (lastRun), and the view sits out of what the query makes: it never
 *    quietly reads an older result. The other runs carry on.
 *  - Each finished run is written to its view by the view's id, on the query as it is then: it may have been edited,
 *    or the view taken out, meanwhile. A run cut short (the app closed) writes nothing, so it never counts as done.
 *  - One run of a query at a time.
 */
import { isPaginatedBatch } from '../pagination/pagination-detector.service';
import { getQuery, saveQuery, type QueryFetch, type QuerySource, type QueryState, type SavedQuery } from './query-store';
import type { BackgroundRunRequest, BackgroundRunResult } from '../execution/run-orchestrator';

export interface QueryRunEnvironment { id: string; name: string; environmentType?: string }

export interface QueryRunPorts {
    state: QueryState;
    runInBackground(request: BackgroundRunRequest): Promise<BackgroundRunResult>;
    environments(): Promise<QueryRunEnvironment[]>;
    /**
     * One question a click, before anything is sent (James, 2026-12-27): every run that goes to production, any method,
     * and every other run that isn't a GET, each named with its method and path ("Orders: POST /orders on UAT"). Not
     * asked when both lists are empty. True: run them; false: the user said no; undefined: nowhere to ask.
     */
    confirmRuns(ask: { production: string[]; others: string[] }): Promise<boolean | undefined>;
    /** An endpoint's method and path, to name a production run by. */
    endpointOf?(id: string): Promise<{ method?: string; path?: string } | undefined>;
    /** A run as History keeps it: when it ran, for the view's slot; and what it was, so a batch's view only reads (readsOnly). */
    getExecution?(id: string): Promise<QueryRunRecord | null>;
    now?(): string;
    /** Only these views run (a failed view's Run it again); all that run when left out. */
    only?: string[];
    /** A view's run is starting; and the views still to run after it, waiting. */
    started?(viewId: string, waiting: string[]): void;
    /** A view's run is written to the saved query (or failed): the screen reads it now. */
    written?(viewId: string, result: QueryRunViewResult): void | Promise<void>;
}

export interface QueryRunViewResult { viewId: string; viewName: string; ok: boolean; error?: string; executionId?: string }

export type QueryRunResult =
    | { ran: true; views: QueryRunViewResult[] }
    | { ran: false; reason: string };

const running = new Set<string>();

/** Is this query's run going now? */
export function queryRunning(queryId: string): boolean {
    return running.has(queryId);
}

/** A run as History keeps it, as far as Run query reads it. */
export type QueryRunRecord = { startedAt?: unknown; createdAt?: unknown; executionType?: string; endpointConfig?: unknown };

/** Said for a view of a batch from a file or a table, which Run query leaves as it is. */
export const READS_A_BATCH = 'It reads a batch from a file or a table: Run query leaves it as it is.';

/**
 * Whether a view only reads, whatever its fetch (2026-12-27): a view of a batch from a file or a table. Run query sends
 * one request a view, so it would send that batch again as one request (an extra write for a POST) and put that one
 * answer in place of the batch's result. A paged GET is a batch too, of its pages, and runs again; so what the run was
 * decides (its endpoint pages: isPaginatedBatch), not isBatch alone. A batch whose run has gone from History can't be
 * told apart: it only reads. A view with no run yet (a fetch only) runs.
 */
export function readsOnly(view: Pick<QuerySource, 'executionId' | 'isBatch'>, run: QueryRunRecord | null | undefined): boolean {
    if (!view.executionId) return false;
    if (!run) return !!view.isBatch;
    return run.executionType === 'batch' && !isPaginatedBatch(run);
}

/** The views of a query that run their APIs, in its order (files and views without a fetch only read). */
export function viewsThatRun(query: Pick<SavedQuery, 'sources'>): QuerySource[] {
    return query.sources.filter(s => !s.file && !!s.fetch && !!s.endpointId);
}

/** The environment a view runs in: by id, else (a copy from another computer) by its one environment of that name. */
function environmentOf(source: QuerySource, environments: QueryRunEnvironment[]): QueryRunEnvironment | string {
    const byId = environments.find(e => e.id === source.fetch!.environmentId);
    if (byId) return byId;
    const named = environments.filter(e => e.name === source.environment);
    if (named.length === 1) return named[0];
    return named.length > 1
        ? `Two environments are called ${source.environment}: pick the one it runs in.`
        : `Its environment${source.environment ? ` ${source.environment}` : ''} isn't here.`;
}

/** Runs every view of the query that runs its API, one after another, and writes each run to its view. */
export async function runQuery(ports: QueryRunPorts, queryId: string): Promise<QueryRunResult> {
    const query = getQuery(ports.state, queryId);
    if (!query) return { ran: false, reason: 'That query is no longer here.' };
    const asked = viewsThatRun(query).filter(v => !ports.only || ports.only.includes(v.id));
    if (!asked.length) return { ran: false, reason: ports.only ? 'That view doesn\'t run an API.' : 'None of its views runs an API.' };
    if (running.has(queryId)) return { ran: false, reason: `${query.name} is running already.` };
    running.add(queryId);
    try {
        // (a view of a batch from a file or a table is left alone: nothing sent, its result as it is)
        const kept = await Promise.all(asked.map(async v => {
            const run = v.executionId ? await ports.getExecution?.(v.executionId).catch(() => null) ?? null : null;
            return readsOnly(v, run) ? undefined : v;
        }));
        const views = kept.filter((v): v is QuerySource => !!v);
        if (!views.length) return { ran: false, reason: asked.length === 1 ? READS_A_BATCH : 'None of its views runs an API: they read batches from files or tables.' };
        const environments = await ports.environments();
        const where = new Map(views.map(v => [v.id, environmentOf(v, environments)]));
        const inProduction = (v: QuerySource): boolean => { const e = where.get(v.id); return typeof e === 'object' && e.environmentType === 'production'; };
        // (each view's method and path, to name it by and to know a GET; an environment it can't find fails it, unasked)
        const sent = new Map(await Promise.all(views.map(async v => {
            const endpoint = await ports.endpointOf?.(v.endpointId).catch(() => undefined);
            return [v.id, { method: String(endpoint?.method || 'GET').toUpperCase(), path: endpoint?.path || v.endpointName || '' }] as const;
        })));
        const changes = (v: QuerySource): boolean => typeof where.get(v.id) === 'object' && sent.get(v.id)!.method !== 'GET';
        const named = (v: QuerySource): string => `${v.name}: ${`${sent.get(v.id)!.method} ${sent.get(v.id)!.path}`.trim()} on ${(where.get(v.id) as QueryRunEnvironment).name}`;
        const production = views.filter(inProduction);
        const others = views.filter(v => !inProduction(v) && changes(v));
        let confirmed = false;
        if (production.length || others.length) {
            const said = await ports.confirmRuns({ production: production.map(named), others: others.map(named) });
            if (said === undefined) {
                return { ran: false, reason: production.length
                    ? `${query.name} runs on production, and there is nowhere to confirm it.`
                    : `${query.name} sends requests that may change data, and there is nowhere to confirm them.` };
            }
            if (!said) return { ran: false, reason: production.length ? 'Not run: production wasn\'t confirmed.' : 'Not run: nothing was sent.' };
            confirmed = true;
        }
        const results: QueryRunViewResult[] = [];
        for (const [at, view] of views.entries()) {
            ports.started?.(view.id, views.slice(at + 1).map(v => v.id));
            const environment = where.get(view.id)!;
            const result: BackgroundRunResult = typeof environment === 'string'
                ? { ok: false, error: environment }
                : await ports.runInBackground({
                    endpointId: view.endpointId,
                    environmentId: environment.id,
                    ...(view.fetch!.variables ? { variables: view.fetch!.variables } : {}),
                    ...(view.fetch!.values ? { values: view.fetch!.values } : {}),
                    productionConfirmed: confirmed && environment.environmentType === 'production',
                    sendConfirmed: confirmed && changes(view),
                    startedBy: { queryId: query.id, queryName: query.name, viewId: view.id, viewName: view.name }
                });
            const now = ports.now?.() ?? new Date().toISOString();
            const run = result.ok && ports.getExecution ? await ports.getExecution(result.executionId).catch(() => null) : null;
            await writeBack(ports.state, queryId, view.id, result, now, typeof environment === 'object' ? environment.name : undefined, run);
            const said: QueryRunViewResult = { viewId: view.id, viewName: view.name, ok: result.ok, ...(result.ok ? { executionId: result.executionId } : { error: result.error, ...(result.executionId ? { executionId: result.executionId } : {}) }) };
            results.push(said);
            await ports.written?.(view.id, said);
        }
        return { ran: true, views: results };
    } finally {
        running.delete(queryId);
    }
}

/** One finished run, onto its view of the query as it is now (by id: it may have moved, or gone). */
async function writeBack(state: QueryState, queryId: string, viewId: string, result: BackgroundRunResult, at: string, environmentName: string | undefined,
    run: { startedAt?: unknown; createdAt?: unknown } | null): Promise<void> {
    const query = getQuery(state, queryId);
    const view = query?.sources.find(s => s.id === viewId);
    if (!query || !view) return;
    if (result.ok) {
        view.executionId = result.executionId;
        view.isBatch = result.isBatch;
        view.executedAt = iso(run?.startedAt) || iso(run?.createdAt) || at;
        if (environmentName) view.environment = environmentName;
        view.lastRun = { at, ok: true };
    } else {
        // (the run it read stays named, so a later run that works replaces it; it is not read while this one failed)
        view.lastRun = { at, ok: false, error: result.error };
    }
    query.updatedAt = at;
    await saveQuery(state, query);
}

function iso(value: unknown): string {
    if (value instanceof Date) return value.toISOString();
    return typeof value === 'string' ? value : '';
}

/**
 * What a view runs, made from the run it reads (a view added from History has no `fetch` yet): its endpoint, the
 * environment it ran in (by id), the header values it was sent with, and the inputs it was given (the endpoint's
 * remembered values nearest before it ran). Undefined when the run can't say where it ran: the view only reads.
 */
export function fetchFromRun(run: { environmentId?: string; environmentVariables?: Record<string, string>; startedAt?: unknown; createdAt?: unknown } | null | undefined,
    remembered: ReadonlyArray<{ at: number; values: Record<string, string> }> = []): QueryFetch | undefined {
    if (!run?.environmentId) return undefined;
    const ranAt = Date.parse(iso(run.startedAt) || iso(run.createdAt)) || Number.POSITIVE_INFINITY;
    // (a moment's grace: the values are kept as the run starts)
    const values = remembered.filter(r => r.at <= ranAt + 60_000).sort((a, b) => b.at - a.at)[0]?.values;
    const variables = run.environmentVariables && Object.keys(run.environmentVariables).length ? { ...run.environmentVariables } : undefined;
    return { environmentId: run.environmentId, ...(variables ? { variables } : {}), ...(values && Object.keys(values).length ? { values: { ...values } } : {}) };
}
