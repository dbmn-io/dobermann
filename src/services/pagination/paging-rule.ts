// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A System's paging rule (James, 2026-12-19): how every GET of one System pages, set once on the
 * System instead of on each endpoint. A GET runs as written, at the API's own page size; its
 * response says how many rows there are in all (at `totalPath`) and how many a page it sent (at
 * `sizePath`, or counted). When there are more, the Console offers them: Next page, Get pages….
 * Getting pages turns the run into a paged batch: the request as it was sent, with the rule's
 * page field added as a {{A8:PAGE}} template, from the first page; its size field only when the
 * System has a page size override (a {{A8:SIZE}} template). No size is ever sent otherwise.
 *
 * On a System with a rule, a GET's own {{A8:PAGE}} / {{A8:SIZE}} query parameters are left out when
 * it runs (James, 2026-12-20: "ignore the params and move to the NEW way"): it runs as written, and
 * the rule pages it. On a System without one they work as before. POST is left alone until it has
 * been tested where an API reads it.
 *
 * Core: no vscode, no DOM.
 */
import { readPagingRule, type PagingRule } from './paging-rule-schema';
import type { APIEndpointConfig } from '../../data-loading/types';
import { systemConfiguration } from '../systems/system-configuration';
import type { SystemConfig } from '../../data-loading/system-schema';

export { PagingRuleSchema, readPagingRule, type PagingRule } from './paging-rule-schema';

/** What a System's paging rule is read from: its own `paging`, and a Standard System's configuration. */
export interface PagingSystem { scope?: 'global'; config?: Record<string, unknown>; paging?: unknown }

/** DBMN's paging rule for a Standard System (its configuration's `paging`). */
export function dbmnPagingRuleOf(system: Pick<SystemConfig, 'scope' | 'config'> | undefined): PagingRule | undefined {
    return readPagingRule(systemConfiguration(system)?.paging);
}

/** The rule a System's GETs page by: the user's own on the System, else DBMN's. */
export function pagingRuleOf(system: PagingSystem | undefined): PagingRule | undefined {
    return readPagingRule(system?.paging) ?? dbmnPagingRuleOf(system);
}

/** Whether a System's paging rule applies to a request: GETs only, for now. */
export function pagesByRule(method: string | undefined): boolean {
    return String(method || 'GET').toUpperCase() === 'GET';
}

/** Whether a query parameter's value is an old page or size template. */
function pageTemplate(value: unknown): boolean {
    const text = typeof value === 'string' ? value : value && typeof value === 'object' && 'value' in value ? (value as { value?: unknown }).value : undefined;
    return typeof text === 'string' && /\{\{A8:(PAGE|SIZE)\b/.test(text);
}

/**
 * The endpoint Run API sends: on a System with a paging rule, a GET without its page and size
 * templates (the rule pages it); anything else as it is.
 */
export function runsAsWritten(endpoint: APIEndpointConfig, system: PagingSystem | undefined): APIEndpointConfig {
    if (!pagesByRule(endpoint.method) || !pagingRuleOf(system)) return endpoint;
    const params = endpoint.queryParams || {};
    if (!Object.values(params).some(pageTemplate)) return endpoint;
    const queryParams = Object.fromEntries(Object.entries(params).filter(([, value]) => !pageTemplate(value)));
    return { ...endpoint, queryParams } as APIEndpointConfig;
}

/** A template's value, with its page or size template filled for the first page: undefined when nothing is left to send. */
function firstPageOf(text: string): string | undefined {
    let gone = false;
    const filled = text
        // {{A8:PAGE:0:header.totalCount}}: its start, 0 when it names none
        .replace(/\{\{A8:PAGE(?::([^:}]*))?[^}]*\}\}/g, (_, start: string | undefined) => (start && start.trim()) || '0')
        // {{A8:SIZE:20:header.size}}: its size; one naming none is left out (the API's own size)
        .replace(/\{\{A8:SIZE(?::([^:}]*))?[^}]*\}\}/g, (_, size: string | undefined) => {
            if (size && size.trim()) return size.trim();
            gone = true;
            return '';
        });
    return gone && filled.trim() === '' ? undefined : filled;
}

/**
 * What one row of a batch sends: one request, never paged (James's Run Batch of an "ASN by Id" GET, 2026-12-22,
 * sent its {{A8:PAGE}} and {{A8:SIZE}} unfilled). On a System with a paging rule, the GET's old page and size
 * templates are left out, as Run API leaves them; on one without, they ask for the first page at the size they
 * name: `{{A8:PAGE:0:…}}` is 0, `{{A8:SIZE:20:…}}` 20 (a size naming none is left out).
 */
export function batchRowRequest(endpoint: APIEndpointConfig, system: PagingSystem | undefined): APIEndpointConfig {
    const params = endpoint.queryParams || {};
    if (!Object.values(params).some(pageTemplate)) return endpoint;
    if (pagesByRule(endpoint.method) && pagingRuleOf(system)) return runsAsWritten(endpoint, system);
    const queryParams: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(params)) {
        if (!pageTemplate(value)) { queryParams[name] = value; continue; }
        const text = typeof value === 'string' ? value : String((value as { value?: unknown }).value ?? '');
        const filled = firstPageOf(text);
        if (filled === undefined) continue;
        queryParams[name] = typeof value === 'string' ? filled : { ...(value as object), value: filled };
    }
    return { ...endpoint, queryParams } as APIEndpointConfig;
}

/** What one GET's response says about the rest of its rows. */
export interface PagingOffer {
    /** Rows in all, as the response says. */
    total: number;
    /** Rows this response sent. */
    rows: number;
    /** The page size the API sent (its own, when the request asked for none). */
    pageSize: number;
    /** Pages in all at that size. */
    pages: number;
    /** The System's page size override, which Get pages sends; none: the API's own size, nothing sent. */
    askSize?: number;
    /** Roughly how many bytes a row takes, from this response (for "about 4 MB a page"). */
    bytesPerRow?: number;
}

/** The value at a dot path, or undefined. */
function at(body: unknown, dotPath: string): unknown {
    let current: unknown = body;
    for (const part of dotPath.split('.')) {
        if (!current || typeof current !== 'object' || !(part in current)) return undefined;
        current = (current as Record<string, unknown>)[part];
    }
    return current;
}

/** A whole number ≥ 0 at a path (APIs send counts as text too: "75874"), else undefined. */
function countAt(body: unknown, dotPath: string): number | undefined {
    let value = at(body, dotPath);
    // A path written from the saved file ("data.header.totalCount") is read on the body too
    if (value === undefined && dotPath.startsWith('data.')) value = at(body, dotPath.slice(5));
    const n = typeof value === 'number' ? value : typeof value === 'string' && /^\s*\d+\s*$/.test(value) ? Number(value) : NaN;
    return Number.isInteger(n) && n >= 0 ? n : undefined;
}

/** The rows a response sent: its longest list of records, a few levels down (`data`, `data.items`). */
export function rowsIn(body: unknown, depth = 3): number {
    if (Array.isArray(body)) return body.length;
    if (!body || typeof body !== 'object' || depth === 0) return 0;
    let most = 0;
    for (const value of Object.values(body as Record<string, unknown>)) most = Math.max(most, rowsIn(value, depth - 1));
    return most;
}

/** Pages needed for a total at a page size. */
export function pagesAt(total: number, size: number): number {
    return total > 0 && size > 0 ? Math.ceil(total / size) : 0;
}

/**
 * What a GET's response offers beyond itself under a rule, or undefined when it sent everything
 * (or says nothing about a total). `bytes`: the response's size, to tell roughly what a page weighs.
 */
export function pagingOffer(rule: PagingRule, body: unknown, bytes?: number): PagingOffer | undefined {
    const total = countAt(body, rule.totalPath);
    if (total === undefined) return undefined;
    const rows = rowsIn(body);
    if (total <= rows) return undefined;
    const said = rule.sizePath ? countAt(body, rule.sizePath) : undefined;
    const pageSize = said && said > 0 ? said : rows;
    if (pageSize <= 0) return undefined;
    return {
        total,
        rows,
        pageSize,
        pages: pagesAt(total, pageSize),
        ...(rule.pageSize ? { askSize: rule.pageSize } : {}),
        ...(bytes && rows > 0 ? { bytesPerRow: Math.round(bytes / rows) } : {})
    };
}

/**
 * The endpoint a Get pages runs: the GET as it was sent (its query as filled in, so nothing is
 * asked again), with the rule's page field as a template, from the first page. Its size field only
 * when the System overrides the page size; otherwise the query is left as sent and the API pages at
 * its own size (the batch reads it from each response).
 */
export function pagedEndpoint(endpoint: APIEndpointConfig, sentQuery: Record<string, string> | undefined, rule: PagingRule): APIEndpointConfig {
    const query: Record<string, string> = { ...(sentQuery ?? plainQuery(endpoint.queryParams)) };
    delete query[rule.pageField];
    query[rule.pageField] = `{{A8:PAGE:${rule.firstPage}:${rule.totalPath}}}`;
    if (rule.pageSize) {
        delete query[rule.sizeField];
        query[rule.sizeField] = rule.sizePath ? `{{A8:SIZE:${rule.pageSize}:${rule.sizePath}}}` : `{{A8:SIZE:${rule.pageSize}}}`;
    }
    return { ...endpoint, queryParams: query };
}

/** An endpoint's query as plain name → value (its switched-off parameters left out). */
function plainQuery(params: APIEndpointConfig['queryParams']): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(params || {})) {
        if (pageTemplate(value)) continue;
        if (typeof value === 'string') out[key] = value;
        else if (value && typeof value === 'object' && value.enabled !== false && typeof value.value === 'string') out[key] = value.value;
    }
    return out;
}
