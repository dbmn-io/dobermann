// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The Console's paging by a System's rule (James, 2026-12-19; services/pagination/paging-rule.ts).
 *
 * A GET runs as written. When it ends, its response is read under its System's paging rule: if
 * there are more rows than it sent, the Console is told (`pagingOffer`) and its footer offers them:
 * Next page, Get pages…. Getting pages runs the request as it was sent (its query filled in, so
 * nothing is asked again) with the rule's page and size fields, from the first page at the size
 * picked: a paged batch, which takes the single run's tab (`pagingStarts`, seen by the Hub).
 *
 *   host → page  { type: 'pagingOffer', offer: PagingOffer | null }
 *   page → host  { type: 'getPages', payload: { executionId, size, pages } }
 *   host → page  { type: 'pagingStarts', endpointId }   (also read by the Hub: the batch's Console
 *                                                         opens in this tab's place)
 *
 * A paged batch (by a rule, or an endpoint's own {{A8:PAGE}} templates on a System with no rule,
 * which run as one from the start) offers the same Get pages…: at its page size, the pages still to get; at another, every
 * page again from the first, as a new batch in its tab.
 *
 *   page → host  { type: 'pagingFacts', payload: { batchId } }
 *   host → page  { type: 'pagingOffer', batchId, offer: BatchPagingOffer | null }
 *   page → host  { type: 'getPages', payload: { batchId, size } }
 *
 * Portable: no vscode, no DOM.
 */
import type { APIEndpointConfig } from '../../data-loading/types';
import { PaginationDetectorService } from '../../services/pagination/pagination-detector.service';
import { pagedEndpoint, pagesByRule, pagingOffer, pagingRuleOf, rowsIn, type PagingOffer, type PagingRule, type PagingSystem } from '../../services/pagination/paging-rule';

/**
 * A Run Batch of a GET whose requests got fewer rows than their responses say there are (James, 2026-12-22: three
 * items of 50 records at the API's page of 20 gave 60 rows of 150, and nothing said so). Each request is paged on its
 * own: these are the ones with pages still to get, and what getting them takes, one call a page.
 *
 *   host → page  { type: 'rowsPagingOffer', batchId, offer: RowsPagingOffer | null }   (when the batch ends, or opens ended)
 *   page → host  { type: 'getPages', payload: { batchId, rest: true } }                 (Get the rest: those pages, into the batch)
 */
export interface RowsPagingOffer {
    /** Requests with pages still to get. */
    requests: number;
    /** Rows those requests have got so far, and the rows their responses say there are. */
    rows: number;
    total: number;
    /** Pages still to get across them: one call each. */
    pages: number;
    /** Roughly how many bytes a row takes (for "about 4 KB each"), and the page size the pages come at. */
    bytesPerRow?: number;
    pageSize: number;
}

/** A request of the batch with pages still to get: as it was sent, its page field aside. */
interface ShortRequest {
    path?: string;
    query: Record<string, string>;
    rowStart?: number;
    /** Pages it has (its first, and any got since), and pages in all */
    fetched: number;
    pages: number;
    total: number;
    pageSize: number;
}

/** What a paged batch offers: the single run's offer, with how far it has got. */
export interface BatchPagingOffer extends PagingOffer {
    /** Pages fetched so far. */
    fetched: number;
    /** Whether its page size can change (a {{A8:SIZE}} template; a fixed size can't). */
    resizable: boolean;
}

/** What the Console needs of a run. */
interface PagingRun {
    endpointId: string;
    endpointPath?: string;
    batchId?: string;
    status?: string;
    responseFile?: string;
    requestQueryParams?: Record<string, string>;
    endpointConfig?: APIEndpointConfig;
    createdAt?: Date | string;
    rowStart?: number;
}

export interface ConsolePagingDeps {
    getExecution(id: string): Promise<PagingRun | undefined | null>;
    getBatchMembers?(batchId: string): Promise<PagingRun[]>;
    getEndpoint(id: string): Promise<APIEndpointConfig | undefined>;
    getSystem?(id: string): Promise<PagingSystem | undefined>;
    /** A saved response file's text (its envelope: { httpStatus, data, … }), or undefined. */
    readResponse(file: string): string | undefined;
    /** Runs an endpoint as Run API does (a paged one becomes a batch, page 1 first). */
    runApi(endpoint: APIEndpointConfig): Promise<void>;
    /** After the batch's first page: this many more (ConsoleController's pending fetch). */
    fetchAfterFirst(endpointId: string, more: number | 'all'): void;
    post(message: Record<string, unknown>): void | Promise<void>;
}

/** An offer and what it was worked out from. */
interface Found {
    run: PagingRun;
    endpoint: APIEndpointConfig;
    rule: PagingRule;
    offer: PagingOffer;
}

export class ConsolePaging {
    private readonly detector = new PaginationDetectorService();

    constructor(private readonly deps: ConsolePagingDeps) {}

    /** What a finished single GET offers beyond itself, or undefined. */
    async offerFor(executionId: string): Promise<PagingOffer | undefined> {
        return (await this.find(executionId))?.offer;
    }

    /** Tells the page what this run offers (null: nothing). */
    async send(executionId: string): Promise<void> {
        let offer: PagingOffer | undefined;
        try {
            offer = await this.offerFor(executionId);
        } catch {
            offer = undefined;
        }
        await this.deps.post({ type: 'pagingOffer', executionId, offer: offer ?? null });
    }

    /**
     * Get pages: the run's request again as a paged batch, from the first page (at the System's page
     * size override, or the API's own), and `pages` pages in all (more than there are: all of them).
     */
    async getPages(executionId: string, pages: number): Promise<void> {
        const found = await this.find(executionId);
        if (!found) throw new Error('This run has no more pages to get');
        if (!Number.isInteger(pages) || pages < 1) throw new Error('Pages must be a whole number above 0');
        const { run, endpoint, rule, offer } = found;
        const sent = { ...endpoint, ...(run.endpointPath ? { path: run.endpointPath } : {}) };
        const paged = pagedEndpoint(sent, run.requestQueryParams, rule);
        const all = Math.ceil(offer.total / (offer.askSize ?? offer.pageSize));
        if (pages > 1) this.deps.fetchAfterFirst(endpoint.id, pages >= all ? 'all' : pages - 1);
        await this.deps.post({ type: 'pagingStarts', endpointId: endpoint.id });
        await this.deps.runApi(paged);
    }

    /** What a paged batch offers, from its first page's response; undefined when it can't be told. */
    async batchOffer(batchId: string): Promise<BatchPagingOffer | undefined> {
        const batch = await this.deps.getExecution(batchId);
        const endpoint = batch?.endpointConfig;
        if (!endpoint || !this.deps.getBatchMembers) return undefined;
        const config = this.detector.detectPagination(endpoint);
        if (!config.enabled || !config.totalCountPath) return undefined;
        const members = await this.deps.getBatchMembers(batchId);
        const done = members.filter(m => String(m.status).toLowerCase() === 'completed' && m.responseFile);
        const first = [...done].sort((a, b) => new Date(a.createdAt ?? 0).getTime() - new Date(b.createdAt ?? 0).getTime())[0];
        const body = first?.responseFile ? this.answered(first.responseFile) : undefined;
        if (body === undefined) return undefined;
        let total = this.detector.extractTotalCount(body, config.totalCountPath);
        if (total === null && config.totalCountPath.startsWith('data.')) total = this.detector.extractTotalCount(body, config.totalCountPath.slice(5));
        if (total === null) return undefined;
        const size = this.detector.detectSize(endpoint);
        const asked = config.location === 'body' ? this.detector.extractPageSizeFromBody(endpoint.body) : this.detector.extractPageSize(endpoint.queryParams || {});
        const sized = this.detector.pagesFor(total, asked, body, size.enabled ? size.sizePath : undefined);
        if (!sized) return undefined;
        const rows = Math.min(total, done.length * sized.pageSize);
        const bytes = JSON.stringify(body ?? null).length;
        const sent = rowsIn(body);
        return {
            total, rows, pageSize: sized.pageSize, pages: sized.totalPages, askSize: sized.pageSize, fetched: done.length, resizable: size.enabled,
            ...(sent > 0 ? { bytesPerRow: Math.round(bytes / sent) } : {})
        };
    }

    /** Tells the page what a paged batch offers (null: nothing). */
    async sendBatch(batchId: string): Promise<void> {
        const offer = await this.batchOffer(batchId).catch(() => undefined);
        await this.deps.post({ type: 'pagingOffer', batchId, offer: offer ?? null });
    }

    /**
     * Get pages on a paged batch: at its page size, `rest` fetches the pages still to get, or `next`
     * the next `pages` of them when that is fewer; at another size, every page again from the first,
     * as a new batch (its endpoint's {{A8:SIZE}} changed) in this tab.
     */
    async getBatchPages(batchId: string, size: number, rest: () => Promise<void>, some?: { pages: number; next: (pages: number) => Promise<void> }): Promise<void> {
        const offer = await this.batchOffer(batchId);
        if (!offer) throw new Error('This batch\'s pages can\'t be told from its first page');
        if (!Number.isInteger(size) || size < 1) throw new Error('The page size must be a whole number above 0');
        if (size === offer.pageSize) {
            const left = Math.max(0, offer.pages - offer.fetched);
            if (some && Number.isInteger(some.pages) && some.pages >= 1 && some.pages < left) return some.next(some.pages);
            return rest();
        }
        if (!offer.resizable) throw new Error(`This endpoint asks for ${offer.pageSize} a page: its size is fixed`);
        const batch = await this.deps.getExecution(batchId);
        const endpoint = batch!.endpointConfig!;
        const resize = (text: string) => text.replace(/\{\{A8:SIZE:\d+/g, `{{A8:SIZE:${size}`);
        const queryParams = Object.fromEntries(Object.entries(endpoint.queryParams || {}).map(([key, value]) => [key,
            typeof value === 'string' ? resize(value) : value && typeof value === 'object' && typeof value.value === 'string' ? { ...value, value: resize(value.value) } : value]));
        const resized = { ...endpoint, queryParams, ...(typeof endpoint.body === 'string' ? { body: resize(endpoint.body) } : {}) } as APIEndpointConfig;
        this.deps.fetchAfterFirst(endpoint.id, 'all');
        await this.deps.post({ type: 'pagingStarts', endpointId: endpoint.id });
        await this.deps.runApi(resized);
    }

    /**
     * A Run Batch of a GET, by its System's paging rule: its requests whose responses say there are more rows than
     * they got, counting the pages got for each since (members asking for the same request with the rule's page
     * field). Undefined: not a GET, no rule, a paged batch (batchOffer's), or nothing short.
     */
    async rowsPaging(batchId: string): Promise<{ offer: RowsPagingOffer; short: ShortRequest[]; endpoint: APIEndpointConfig; rule: PagingRule } | undefined> {
        if (!this.deps.getBatchMembers) return undefined;
        const batch = await this.deps.getExecution(batchId);
        const config = batch?.endpointConfig;
        if (!batch || !config || !pagesByRule(config.method)) return undefined;
        if (this.detector.detectPagination(config).enabled) return undefined;
        const stored = batch.endpointId ? await this.deps.getEndpoint(batch.endpointId).catch(() => undefined) : undefined;
        const systemId = stored?.systemId ?? config.systemId;
        const system = systemId && this.deps.getSystem ? await this.deps.getSystem(systemId) : undefined;
        const rule = pagingRuleOf(system);
        if (!rule) return undefined;
        // (each request, its page field aside: its first page, and the pages got for it since)
        const groups = new Map<string, { first?: PagingRun; query: Record<string, string>; more: number }>();
        for (const member of await this.deps.getBatchMembers(batchId)) {
            const query: Record<string, string> = { ...(member.requestQueryParams || {}) };
            const page = query[rule.pageField];
            delete query[rule.pageField];
            const key = `${member.endpointPath ?? ''}?${JSON.stringify(Object.keys(query).sort().map(k => [k, query[k]]))}`;
            const group = groups.get(key) ?? { query, more: 0 };
            if (page === undefined || page === String(rule.firstPage)) group.first ??= member;
            else group.more++;
            groups.set(key, group);
        }
        const short: ShortRequest[] = [];
        let bytesPerRow: number | undefined;
        for (const { first, query, more } of groups.values()) {
            if (!first || String(first.status).toLowerCase() !== 'completed' || !first.responseFile) continue;
            const body = this.answered(first.responseFile);
            if (body === undefined) continue;
            const offer = pagingOffer(rule, body, JSON.stringify(body ?? null).length);
            if (!offer || 1 + more >= offer.pages) continue;
            bytesPerRow ??= offer.bytesPerRow;
            short.push({ path: first.endpointPath, query, rowStart: first.rowStart, fetched: 1 + more, pages: offer.pages, total: offer.total, pageSize: offer.pageSize });
        }
        if (!short.length) return undefined;
        const offer: RowsPagingOffer = {
            requests: short.length,
            rows: short.reduce((sum, s) => sum + Math.min(s.total, s.fetched * s.pageSize), 0),
            total: short.reduce((sum, s) => sum + s.total, 0),
            pages: short.reduce((sum, s) => sum + s.pages - s.fetched, 0),
            pageSize: short[0].pageSize,
            ...(bytesPerRow ? { bytesPerRow } : {})
        };
        return { offer, short, endpoint: config, rule };
    }

    /** Tells the page what a Run Batch's short requests still have to get (null: nothing). */
    async sendRows(batchId: string): Promise<void> {
        const found = await this.rowsPaging(batchId).catch(() => undefined);
        await this.deps.post({ type: 'rowsPagingOffer', batchId, offer: found?.offer ?? null });
    }

    /**
     * Get the rest: for each short request, its missing pages as it was sent with the rule's page field, at the size
     * its first page came at (no size sent: the API's own, as the batch's rows were). `add` puts one in the batch,
     * for the input row its request came from; `run` then runs the batch's new members, on its own threads.
     */
    async getRest(batchId: string, add: (endpoint: APIEndpointConfig, rowStart: number | undefined) => Promise<void>, run: () => Promise<void>): Promise<number> {
        const found = await this.rowsPaging(batchId);
        if (!found) throw new Error('This batch has no more pages to get');
        const { short, endpoint, rule } = found;
        let added = 0;
        for (const request of short) {
            for (let got = request.fetched; got < request.pages; got++) {
                await add({
                    ...endpoint,
                    ...(request.path ? { path: request.path } : {}),
                    queryParams: { ...request.query, [rule.pageField]: String(rule.firstPage + got) }
                } as APIEndpointConfig, request.rowStart);
                added++;
            }
        }
        await run();
        return added;
    }

    /** A saved response's body, when the server answered 2xx; undefined otherwise. */
    private answered(file: string): unknown {
        const text = this.deps.readResponse(file);
        if (!text) return undefined;
        try {
            const saved = JSON.parse(text) as { httpStatus?: number; data?: unknown };
            return typeof saved?.httpStatus === 'number' && saved.httpStatus >= 200 && saved.httpStatus < 300 ? saved.data : undefined;
        } catch {
            return undefined;
        }
    }

    private async find(executionId: string): Promise<Found | undefined> {
        const run = await this.deps.getExecution(executionId);
        // A single run that answered; a batch's pages are offered by the batch
        if (!run || run.batchId || run.status !== 'completed' || !run.responseFile || !run.endpointId) return undefined;
        const endpoint = await this.deps.getEndpoint(run.endpointId);
        if (!endpoint || !pagesByRule(endpoint.method)) return undefined;
        const system = endpoint.systemId && this.deps.getSystem ? await this.deps.getSystem(endpoint.systemId) : undefined;
        const rule = pagingRuleOf(system);
        if (!rule) return undefined;
        const body = this.answered(run.responseFile);
        if (body === undefined) return undefined;
        const offer = pagingOffer(rule, body, JSON.stringify(body ?? null).length);
        return offer ? { run, endpoint, rule, offer } : undefined;
    }
}
