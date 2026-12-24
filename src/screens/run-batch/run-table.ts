// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Run (James, 2026-12-24: "do we even need the modal? … we just go straight to the table"): an endpoint with values to
 * fill in opens Run Batch's page on its table, for one row or many; one with none is sent as it is. Run file is the
 * same page from its Source step.
 */
import type { APIEndpointConfig } from '../../apiConfigManager';
import { endpointInputVariables } from '../../services/chain/endpoint-input-variables';
import { PaginationDetectorService } from '../../services/pagination/pagination-detector.service';

const TAB_PREFIX = 'run:';

/** Run's tab for an endpoint, beside its Run file tab (the Hub keys its batch tabs by endpoint id). */
export const runTabRef = (endpointId: string): string => TAB_PREFIX + endpointId;
/** The endpoint a Run tab is for, or undefined when the tab is not Run's. */
export const endpointOfRunTab = (ref: string): string | undefined => (ref.startsWith(TAB_PREFIX) ? ref.slice(TAB_PREFIX.length) : undefined);

type KeyedValues = Record<string, unknown> | undefined;
/** The query parameters or headers that are sent (one switched off asks for nothing). */
const sent = (values: KeyedValues): KeyedValues => (values && typeof values === 'object'
    ? Object.fromEntries(Object.entries(values).filter(([, v]) => !(v && typeof v === 'object' && (v as { enabled?: boolean }).enabled === false)))
    : values);

/** The endpoint without its switched-off query parameters and headers. */
export function asSent<T extends { queryParams?: unknown; headers?: unknown }>(endpoint: T): T {
    return { ...endpoint, queryParams: sent(endpoint.queryParams as KeyedValues), headers: sent(endpoint.headers as KeyedValues) };
}

/**
 * What the endpoint already gives a value to, by name. Not the environment's: its values go only where they are named,
 * {{ENV:sku}}, which is never a column (James, 2026-12-24: "we didn't reference the environment variable… it's a
 * template variable and it shouldn't come up like this").
 */
export function knownValues(endpoint: { variables?: Record<string, string> }, _environment?: { variables?: Record<string, string> }): Record<string, string> {
    const all = { ...(endpoint.variables ?? {}) };
    return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined && v !== null && String(v) !== '').map(([k, v]) => [k, String(v)]));
}

/**
 * Whether Run opens the table. Not for a query (SQL runs one at a time), nor a GET that asks for page after page by its
 * own {{A8:PAGE}} (a batch sends each row once): those two still ask for their values in a window.
 */
export function opensRunTable(endpoint: APIEndpointConfig, environment: { variables?: Record<string, string> } | undefined): boolean {
    if (endpoint.method === 'SQL') return false;
    if (new PaginationDetectorService().detectPagination(endpoint).enabled) return false;
    const known = knownValues(endpoint, environment);
    return endpointInputVariables(asSent(endpoint)).some(v => known[v.name] === undefined);
}
