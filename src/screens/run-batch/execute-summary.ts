// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #470: what Run Batch is about to send, from the batch plan Review was drawn from and the active environment:
 * N rows as M requests to <environment> with its header values, the URL. `ask` says whether to stop and say so
 * first: only production (the shared guard, production-guard.service) and a warning about this run do. Anything else
 * runs at once, by Settings › Execution (execute-choices.ts; James, 2026-12-24).
 * Pure: the page draws it (runBatch.executeConfirm), the host never decides it twice.
 */
import { productionGuardFor, type ProductionGuard, type ProductionGuardEnv } from '../../services/ui/production-guard.service';

export interface ExecuteSummary {
    rows: number;
    requests: number;
    /** Rows (or items) per request where the plan has one, else null. */
    rowsPerRequest: { label: string; value: number } | null;
    method: string;
    /** The environment's base URL and the endpoint's path with its {{variables}}. */
    url: string;
    environment: { name: string; production: boolean; headers: Array<{ name: string; value: string }> };
    /** Whether the window opens: production still asking, or a warning to read. */
    ask: boolean;
    guard: ProductionGuard | null;
    /** The whole of it in one line, e.g. "105 rows as 21 requests to Test (ORG DM1): POST https://…/items". */
    sentence: string;
    /** Lines said under it in amber, not stopping the run: a padded sequence running past its width (sequence-width.ts). */
    warnings: string[];
}

export interface ExecuteSummaryInput {
    plan: {
        method: string;
        urlTemplate: string;
        reps: { applies: boolean; label: string; value: number };
        totals: { rows: number; requests: number };
        requests: Array<{ url: string }>;
    } | undefined;
    environment: ProductionGuardEnv & { baseUrl?: string; parallelProcessing?: { enabled: boolean; maxConcurrency: number } };
    headers: Array<{ name: string; value: string }>;
    warnings?: string[];
}

const PARALLEL = [2, 4, 8, 16];
const plural = (n: number, one: string) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;

/** The Threads a run may use: one always; in parallel, 2, 4, 8, 16 up to the environment's limit. */
export function threadChoices(environment: ExecuteSummaryInput['environment']): number[] {
    const parallel = environment.parallelProcessing;
    if (!parallel || !parallel.enabled) return [1];
    const max = parallel.maxConcurrency || 16;
    return [1, ...PARALLEL.filter(n => n <= max)];
}

export function executeSummary(input: ExecuteSummaryInput): ExecuteSummary {
    const { plan, environment, headers } = input;
    if (!plan) throw new Error('Review has not been drawn yet: nothing to confirm');
    const rows = plan.totals.rows;
    const requests = plan.totals.requests;
    const base = (environment.baseUrl || '').replace(/\/+$/, '');
    const url = plan.urlTemplate ? `${base}${plan.urlTemplate.startsWith('/') ? '' : '/'}${plan.urlTemplate}` : (plan.requests[0]?.url || base);
    const guard = productionGuardFor(environment, 'Run Batch');
    const warnings = input.warnings ?? [];
    const shownHeaders = headers.filter(h => h.value).map(h => ({ name: h.name, value: h.value }));
    const said = shownHeaders.length ? ` (${shownHeaders.map(h => `${h.name} ${h.value}`).join(', ')})` : '';
    return {
        rows,
        requests,
        rowsPerRequest: plan.reps.applies ? { label: plan.reps.label, value: plan.reps.value } : null,
        method: plan.method,
        url,
        environment: { name: environment.name, production: environment.environmentType === 'production', headers: shownHeaders },
        ask: !!guard?.ask || warnings.length > 0,
        guard,
        sentence: `${plural(rows, 'row')} as ${plural(requests, 'request')} to ${environment.name}${said}: ${plan.method} ${url}`,
        warnings
    };
}
