// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * GitHub Issue #247: Chain and Links, the Console's host side.
 *
 *  - console.chain         — Chain pressed: take the Completed tab's rows (view + search, raw
 *                            values, no row limit), map them against every endpoint, and send the
 *                            page what its Chain dialog needs (console.chainOptions).
 *  - console.chainConfirm  — the user picked an endpoint: build the CSV and open Run Batch with it.
 *  - console.getLinks      — the Links tab: runs this one came from and fed, with differences.
 *  - console.openLinkedRun — a Links hyperlink: open that run's Console.
 *
 * Kept out of console-webview-manager.ts (over the Architecture.md file-size limit); the manager
 * only routes. Ranking and mapping are in services/chain (pure).
 */
import type { APIEndpointConfig } from '../../apiConfigManager';
import type { APIEndpointManager } from '../../apiEndpointManager';
import type { EnvironmentConfig, EnvironmentManager } from '../../environmentManager';
import { ColumnDefinition } from '../../types/console-messages';
import { rankChainTargets, ChainTargetCandidate, MAX_SUGGESTIONS, isSuggested } from '../../services/chain/chain-target-ranker';
import { ChainHandoff, ExecutionLinks, ExecutionLinkEnd } from '../../services/chain/chain-types';
import { chainHeaderWarnings, headerDifferences, linkDifferences, RunContext } from '../../services/chain/link-differences';
import { runHeaders } from './run-headers';
import { endpointInputVariables } from '../../services/chain/endpoint-input-variables';
import { objectOf, runOf, type BusinessObject } from '../../data-loading/business-objects';
import { fileFit, variantFields, type Fit } from '../../data-loading/object-run-menu';

export interface ChainRowsRequest {
    tab: 'input' | 'success' | 'errors';
    visibleColumnIds?: string[] | null;
    currentPath?: string;
    searchTerm?: string;
    view?: { name?: string } & Record<string, unknown>;
}

export interface ConsoleChainHost {
    getTabRowsForChain(request: ChainRowsRequest): Promise<{ data: any[]; columns: ColumnDefinition[] } | null>;
    getChainSourceRef(): { executionId?: string; endpointId?: string };
    toCsv(data: any[], columns: ColumnDefinition[]): Promise<string>;
    post(message: Record<string, unknown>): Promise<void>;
    notify(level: 'info' | 'warn' | 'error', message: string): void;
    /** Run history: the run and its links. */
    store?: {
        getExecution?(id: string): Promise<unknown>;
        getExecutionLinks?(id: string): Promise<unknown>;
    };
    endpoints: Pick<APIEndpointManager, 'getAllEndpoints' | 'getEndpoint'>;
    /** dobermann#74: the business objects: an endpoint that sends one is ranked by its variants. */
    objects?: { getAllObjects(): Promise<BusinessObject[]> };
    environments: Pick<EnvironmentManager, 'getActiveEnvironment'> & Partial<Pick<EnvironmentManager, 'getAllEnvironments'>>;
    openConsole(executionId: string, isBatch: boolean): Promise<void>;
    openRunBatch(endpoint: APIEndpointConfig, chain: ChainHandoff): Promise<void>;
}

/** What the page's Chain dialog renders. Pure data; built by buildChainOptions. */
export interface ChainOptions {
    token: string;
    /** "GET Low Stock Report" — the dialog's title says where the rows come from. */
    sourceEndpoint?: string;
    rowCount: number;
    viewName?: string;
    searchTerm?: string;
    warnings: string[];
    /** The CSV's columns, in order — the preview lists every one, used or not. */
    columns: string[];
    firstRow: Record<string, string>;
    suggestedIds: string[];
    candidates: ChainCandidate[];
    /**
     * dobermann#74: the objects the endpoints send, best fit first (the rows' columns against each variant's fields), each
     * with its variants, best first; the dialog's Object and Variant. None: the dialog shows neither.
     */
    objects: Array<{ id: string; name: string; fit: Fit; variants: Array<{ id: string; name: string; fit: Fit }> }>;
    /** dobermann#74: the run's GET is marked as returning this object (one of `objects`): the dialog starts on it. */
    startObjectId?: string;
}

type CandidateCore = Pick<ChainTargetCandidate, 'endpointId' | 'name' | 'method' | 'path' | 'variables' | 'matched' | 'missingRequired' | 'fullyCovered' | 'sameResource' | 'variableCount'>;
/** One endpoint Chain can send to; one that sends an object: its object, and its mapping for each variant (the best first). */
export type ChainCandidate = CandidateCore & {
    objectId?: string;
    variantId?: string;
    variants?: Array<CandidateCore & { variantId: string }>;
};

const core = (c: ChainTargetCandidate): CandidateCore => ({
    endpointId: c.endpointId, name: c.name, method: c.method, path: c.path,
    variables: c.variables, matched: c.matched, missingRequired: c.missingRequired,
    fullyCovered: c.fullyCovered, sameResource: c.sameResource, variableCount: c.variableCount
});
/** Better: every field filled beats not; then the larger share; then more filled (as Run Batch's Object › Variant). */
function better(a: Fit, b: Fit): boolean {
    const full = (f: Fit) => f.of > 0 && f.have === f.of;
    if (full(a) !== full(b)) return full(a);
    const ra = a.of ? a.have / a.of : 0, rb = b.of ? b.have / b.of : 0;
    if (Math.abs(ra - rb) > 1e-9) return ra > rb;
    return a.have > b.have;
}

interface PendingChain {
    token: string;
    executionId: string;
    rows: { data: any[]; columns: ColumnDefinition[] };
    viewName?: string;
    sourceLabel: string;
    sourceIsBatch: boolean;
}

export class ConsoleChainHandler {
    private pending: PendingChain | undefined;

    constructor(private readonly host: ConsoleChainHost) {}

    /** Returns true when the message was ours. */
    async handle(message: { type: string; payload?: any }): Promise<boolean> {
        switch (message.type) {
            case 'console.chain':
                await this.prepare(message.payload as ChainRowsRequest);
                return true;
            case 'console.chainConfirm':
                await this.confirm(message.payload as { token: string; endpointId: string; variantId?: string });
                return true;
            case 'console.getLinks':
                await this.sendLinks();
                return true;
            case 'console.openLinkedRun': {
                const { executionId, isBatch } = (message.payload || {}) as { executionId?: string; isBatch?: boolean };
                if (executionId) {
                    await this.host.openConsole(executionId, !!isBatch);
                }
                return true;
            }
            default:
                return false;
        }
    }

    /** dobermann#74: every business object (none: []). */
    private async allObjects(): Promise<BusinessObject[]> {
        try {
            return (await this.host.objects?.getAllObjects()) ?? [];
        } catch {
            return [];
        }
    }

    /** Every environment, to tell a run's header values from its other variables (none: []). */
    private async allEnvironments(): Promise<EnvironmentConfig[]> {
        try {
            return (await this.host.environments.getAllEnvironments?.()) ?? [];
        } catch {
            return [];
        }
    }

    async sendLinks(): Promise<void> {
        const { executionId } = this.host.getChainSourceRef();
        let links: ExecutionLinks = { upstream: [], downstream: [] };
        let status = '';
        const store = this.host.store as any;
        if (executionId && store) {
            try {
                if (typeof store.getExecutionLinks === 'function') links = await store.getExecutionLinks(executionId);
                const self = typeof store.getExecution === 'function' ? await store.getExecution(executionId) : null;
                status = String(self?.status || '').toLowerCase();
            } catch {
                // No links is the right answer when the store cannot say.
            }
        }
        // Traceability: where each linked run differs from this one (a warning only): its
        // environment, its header values by their own names, the request headers it sent
        const environments = await this.allEnvironments();
        const ctx = (run: RunRecordLike): RunContext => ({ environment: run.environment, headerValues: headerValuesOf(run, environments), headers: run.headers });
        const self: RunContext = ctx(links.self || {});
        const strip = (end: ExecutionLinkEnd, from: RunContext, to: RunContext): ExecutionLinkEnd => {
            const { headers: _headers, organization: _org, environmentVariables: _values, ...rest } = end;   // header values stay on the host
            return { ...rest, differences: linkDifferences(from, to) };
        };
        await this.host.post({
            type: 'console.links',
            payload: {
                executionId,
                status,
                upstream: links.upstream.map(end => strip(end, ctx(end), self)),       // rows came from end → this run
                downstream: links.downstream.map(end => strip(end, self, ctx(end)))    // this run → rows went to end
            }
        });
    }

    private async prepare(request: ChainRowsRequest): Promise<void> {
        const { executionId, endpointId } = this.host.getChainSourceRef();
        const store = this.host.store as any;
        const source = executionId && store?.getExecution ? await store.getExecution(executionId) : null;
        if (!executionId || String(source?.status || '').toLowerCase() !== 'completed') {
            this.host.notify('warn', 'Chain is available once the run has completed.');
            return;
        }
        const rows = await this.host.getTabRowsForChain({ ...request, tab: 'success' });
        if (!rows || rows.data.length === 0) {
            this.host.notify('warn', 'There are no rows to chain. Clear the search, or pick a view with rows.');
            return;
        }

        const endpointManager = this.host.endpoints as any;
        const environmentManager = this.host.environments as any;
        const endpoints = endpointManager?.getAllEndpoints ? await endpointManager.getAllEndpoints() : [];
        const sourceEndpoint = endpointId && endpointManager?.getEndpoint ? await endpointManager.getEndpoint(endpointId) : undefined;
        const active = environmentManager?.getActiveEnvironment ? await environmentManager.getActiveEnvironment() : undefined;

        const sourceEnvironment: string = source?.environment || '';
        const warnings: string[] = [];
        const sameEnvironment = !active || (source?.environmentId && active.id ? source.environmentId === active.id : sourceEnvironment === active.name);
        if (!sameEnvironment) {
            warnings.push(`Rows came from ${sourceEnvironment || 'another environment'}. Run Batch sends to ${active.name}, the active environment.`);
        }
        // Each header value that differs, by its own name (James, 2026-11-24: no fixed Organization)
        if (active) {
            const fromEnvironment = source?.environmentId && source.environmentId === active.id ? active
                : (await this.allEnvironments()).find(e => e.id === source?.environmentId || e.name === source?.environment);
            const toActive = headerValuesOf({ environmentVariables: active.variables }, [], active);
            let fromRun = headerValuesOf(source || {}, [], fromEnvironment);
            // Its environment gone, a batch's kept values can't be told from its other variables:
            // only the names the active environment sends are compared
            if (!fromEnvironment && fromRun && toActive) {
                fromRun = Object.fromEntries(Object.entries(fromRun).filter(([name]) => Object.keys(toActive).some(n => n.toLowerCase() === name.toLowerCase())));
            }
            warnings.push(...chainHeaderWarnings(headerDifferences(fromRun, toActive)));
        }

        const token = `chain_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const method = String(source?.endpointMethod || sourceEndpoint?.method || '').toUpperCase();
        this.pending = {
            token,
            executionId,
            rows,
            viewName: request.view?.name,
            sourceLabel: [`${method} ${source?.endpointName || sourceEndpoint?.name || ''}`.trim(), sourceEnvironment].filter(Boolean).join(' · '),
            sourceIsBatch: source?.executionType === 'batch'
        };

        const options = buildChainOptions({
            token,
            rows,
            endpoints,
            source: { id: endpointId, method: method || undefined, path: source?.endpointPath || sourceEndpoint?.path },
            viewName: request.view?.name,
            searchTerm: request.searchTerm,
            warnings,
            sourceEndpoint: `${method} ${source?.endpointName || sourceEndpoint?.name || ''}`.trim(),
            objects: await this.allObjects(),
            returnsObjectId: sourceEndpoint?.returnsObjectId || undefined
        });
        if (options.candidates.length === 0) {
            this.host.notify('warn', 'There is no other endpoint to chain to. Add one in Endpoints first.');
            return;
        }
        await this.host.post({ type: 'console.chainOptions', payload: options });
    }

    private async confirm(payload: { token: string; endpointId: string; variantId?: string }): Promise<void> {
        const pending = this.pending;
        if (!pending || !payload || payload.token !== pending.token) return;
        const endpointManager = this.host.endpoints as any;
        const target = endpointManager?.getEndpoint ? await endpointManager.getEndpoint(payload.endpointId) : undefined;
        if (!target) return;
        // (dobermann#74: an endpoint that sends an object: the variant picked, put in its slot, has the variables)
        const objects = await this.allObjects();
        const sends = objectOf(target, objects);
        const variantId = sends && typeof payload.variantId === 'string' && sends.variants.some(v => v.id === payload.variantId) ? payload.variantId : undefined;
        const asRun = sends ? runOf(target, objects, variantId).endpoint : target;
        // An endpoint with no variables has nothing for the rows to fill (the dialog disables Chain too).
        if (endpointInputVariables(asRun).length === 0) {
            this.host.notify('warn', `${target.name} has no variables in its URL, query parameters, headers or body. There is nothing for the rows to fill.`);
            return;
        }
        this.pending = undefined;

        const handoff: ChainHandoff = {
            csv: await this.host.toCsv(pending.rows.data, pending.rows.columns),
            rowCount: pending.rows.data.length,
            sourceExecutionId: pending.executionId,
            sourceIsBatch: pending.sourceIsBatch,
            sourceLabel: pending.sourceLabel,
            viewName: pending.viewName,
            ...(variantId ? { variantId } : {})
        };
        await this.host.openRunBatch(target, handoff);
    }
}

function cellText(value: unknown): string {
    if (value === null || value === undefined) return '';
    if (Array.isArray(value)) return value.map(v => (typeof v === 'object' ? JSON.stringify(v) : String(v))).join(', ');
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
}

/** Pure: everything the page's Chain dialog needs. Exported for tests. */
export function buildChainOptions(input: {
    token: string;
    rows: { data: any[]; columns: ColumnDefinition[] };
    endpoints: any[];
    source: { id?: string; method?: string; path?: string };
    viewName?: string;
    searchTerm?: string;
    warnings?: string[];
    sourceEndpoint?: string;
    objects?: BusinessObject[];
    /** dobermann#74: the object the run's GET is marked as returning. */
    returnsObjectId?: string;
}): ChainOptions {
    const names = input.rows.columns.map(c => c.name);
    const objects = input.objects || [];
    // dobermann#74: an endpoint that sends an object is ranked as its best-fitting variant (its body alone has no variables)
    const fitOf = (o: BusinessObject) => o.variants.map(v => ({ v, fit: fileFit(names, variantFields(v.body)) }))
        .sort((a, b) => (better(a.fit, b.fit) ? -1 : better(b.fit, a.fit) ? 1 : 0));
    const sending = new Map<string, BusinessObject>();
    const asRun = input.endpoints.map(e => {
        const o = objectOf(e, objects);
        if (!o) return e;
        sending.set(e.id, o);
        return { ...runOf(e, objects, fitOf(o)[0]?.v.id).endpoint, name: e.name };
    });
    const ranked = rankChainTargets(names, asRun, input.source);
    const first = input.rows.data[0] || {};
    const firstRow: Record<string, string> = {};
    for (const column of input.rows.columns) firstRow[column.name] = cellText(first[column.id]);
    return {
        token: input.token,
        sourceEndpoint: input.sourceEndpoint,
        rowCount: input.rows.data.length,
        viewName: input.viewName,
        searchTerm: input.searchTerm || undefined,
        warnings: input.warnings || [],
        columns: names,
        firstRow,
        suggestedIds: ranked.filter(isSuggested).slice(0, MAX_SUGGESTIONS).map(c => c.endpointId),
        candidates: ranked.map(c => {
            const o = sending.get(c.endpointId);
            if (!o) return core(c);
            const e = input.endpoints.find(x => x.id === c.endpointId);
            const variants = fitOf(o).map(({ v }) => ({
                ...core(rankChainTargets(names, [{ ...runOf(e, objects, v.id).endpoint, name: e.name }], input.source)[0]),
                variantId: v.id
            }));
            return { ...core(c), objectId: o.id, variantId: variants[0]?.variantId, variants };
        }),
        objects: Array.from(new Map(Array.from(sending.values()).map(o => [o.id, o])).values())
            .map(o => { const f = fitOf(o); return { id: o.id, name: o.name, fit: f[0]?.fit ?? { have: 0, of: 0, missing: [] }, variants: f.map(x => ({ id: x.v.id, name: x.v.name, fit: x.fit })) }; })
            .sort((a, b) => (better(a.fit, b.fit) ? -1 : better(b.fit, a.fit) ? 1 : a.name.localeCompare(b.name))),
        ...(input.returnsObjectId && Array.from(sending.values()).some(o => o.id === input.returnsObjectId) ? { startObjectId: input.returnsObjectId } : {})
    };
}

/** What a run kept that says which header values it was sent with. */
interface RunRecordLike {
    environment?: string;
    environmentId?: string;
    organization?: string;
    environmentVariables?: Record<string, string>;
    headers?: Record<string, string>;
}

/**
 * A run's header values by name: what it kept, the header ones of its environment (found by name
 * among `environments`, or `environment` given); an old run's organization as org. None: undefined.
 */
function headerValuesOf(run: RunRecordLike, environments: EnvironmentConfig[], environment?: EnvironmentConfig): Record<string, string> | undefined {
    const env = environment ?? environments.find(e => (run.environmentId && e.id === run.environmentId) || e.name === run.environment);
    const headers = runHeaders(run.environmentVariables, run.organization, env);
    return headers.length ? Object.fromEntries(headers.map(h => [h.name, h.value])) : undefined;
}
