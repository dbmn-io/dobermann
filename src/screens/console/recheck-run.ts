// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #62: check a run that has already been made against the rules as they are now (James,
 * 2026-12-15: "run the rule against the batch we created the rule against. Not just future runs").
 * The responses the run saved are read again; nothing is sent.
 *
 * Only the server's answers (2xx/3xx) are looked at, and only what a rule decides changes:
 *   - Completed, and a rule finds it: Error or Warning, with the rule's reason.
 *   - Flagged by a rule, and a rule (the same or another) finds it now: flagged by that one.
 *   - Flagged by a rule, and no rule finds it now: Completed again.
 * An HTTP error, a cancelled or a pending request is left as it is.
 *
 * Portable: no host; what it reads and writes comes from the caller.
 */
import { checkResponse, type ResponseRuleVerdict, type ScopedResponseRule } from '../../services/response-rules/response-rules';

export interface RecheckRequest {
    id: string;
    status: string;
    endpointId?: string;
    responseFile?: string;
    testResults?: unknown;
}

export interface RecheckDeps {
    requests: RecheckRequest[];
    rulesFor(endpointId: string | undefined): Promise<ScopedResponseRule[]>;
    /** The saved response's body when the server answered 2xx/3xx; undefined otherwise or when it can't be read. */
    body(responseFile: string): unknown;
    update(id: string, updates: Record<string, unknown>): Promise<void>;
}

export interface RecheckOutcome {
    /** Requests whose answer was checked. */
    checked: number;
    /** Now flagged (that weren't, or by another rule or as another flag). */
    errors: number;
    warnings: number;
    /** Flagged before, Completed now. */
    cleared: number;
}

/** The rule a request was flagged by, as saved (execution.service: testResults.rule). */
export function ruleOnRequest(testResults: unknown): { id?: string; flag?: string } | undefined {
    if (!testResults || typeof testResults !== 'object') return undefined;
    const rule = (testResults as { rule?: unknown }).rule;
    return rule && typeof rule === 'object' ? rule as { id?: string; flag?: string } : undefined;
}

export async function recheckRun(deps: RecheckDeps): Promise<RecheckOutcome> {
    const outcome: RecheckOutcome = { checked: 0, errors: 0, warnings: 0, cleared: 0 };
    for (const request of deps.requests) {
        const was = request.status === 'error' ? ruleOnRequest(request.testResults) : undefined;
        if (!request.responseFile || !(request.status === 'completed' || was)) continue;
        const body = deps.body(request.responseFile);
        if (body === undefined) continue;
        outcome.checked++;
        const rules = await deps.rulesFor(request.endpointId);
        const verdict: ResponseRuleVerdict | undefined = rules.length ? checkResponse(body, rules) : undefined;
        if (verdict) {
            if (was && was.id === verdict.rule.id && was.flag === verdict.flag) continue; // as it was
            await deps.update(request.id, {
                status: 'error',
                testStatus: 'failed',
                errorMessage: verdict.reason,
                testResults: { rule: { id: verdict.rule.id, when: verdict.rule.when, flag: verdict.flag, savedOn: verdict.source } }
            });
            if (verdict.flag === 'warning') outcome.warnings++; else outcome.errors++;
        } else if (was) {
            await deps.update(request.id, { status: 'completed', testStatus: 'no-tests', errorMessage: undefined, testResults: undefined });
            outcome.cleared++;
        }
    }
    return outcome;
}

/** What the person is told after a check. */
export function recheckWords(outcome: RecheckOutcome): string {
    const flagged = outcome.errors + outcome.warnings;
    const parts: string[] = [];
    if (outcome.errors) parts.push(`${outcome.errors} now ${outcome.errors === 1 ? 'an Error' : 'Errors'}`);
    if (outcome.warnings) parts.push(`${outcome.warnings} now ${outcome.warnings === 1 ? 'a Warning' : 'Warnings'}`);
    if (outcome.cleared) parts.push(`${outcome.cleared} Completed again`);
    if (!outcome.checked) return 'This run has no answered responses to check.';
    const checked = `Checked ${outcome.checked} ${outcome.checked === 1 ? 'response' : 'responses'} against the rules`;
    if (!flagged && !outcome.cleared) return `${checked}: nothing changed.`;
    return `${checked}: ${parts.join(', ')}.`;
}
