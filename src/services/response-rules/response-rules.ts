// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #62: response rules. Many APIs answer 200 when the request failed, and say so in the body
 * (`"FailedCount": 1`, `"success": false`). A rule says what that looks like, in Argot, read
 * exactly as a search is read (search-matcher.js, the one copy of its rules): `@data.FailedCount>0,
 * @success=false`. A space is and, a comma is or, a path reaches into nested data, a list matches
 * when any item does, and a field the response doesn't have matches nothing.
 *
 * A rule lives on a System (every endpoint in it) or on one endpoint, and flags a matching
 * response as an Error or a Warning. A rule can override one above it: an endpoint's can
 * override its System's (or one DBMN ships), a System's can override DBMN's. The overridden
 * rule is then not checked there, and the overriding one is.
 *
 * Pure: no host, no storage. ExecutionService asks it about each 2xx/3xx response.
 */
import { z } from 'zod';
import * as searchMatcherScript from '../../webviews/shared/search-matcher.js';
import { sharedScript } from '../../utils/shared-script';

export const ResponseRuleFlagSchema = z.enum(['error', 'warning']);
export type ResponseRuleFlag = z.infer<typeof ResponseRuleFlagSchema>;

export const ResponseRuleSchema = z.object({
    id: z.string().min(1),
    /** Argot, read as a search: the response matches when this search finds it. */
    when: z.string().trim().min(1),
    /** An Argot path (`@messages.Message.Description`): its value in the response is the reason shown. */
    reason: z.string().trim().optional(),
    flag: ResponseRuleFlagSchema.default('error'),
    enabled: z.boolean().default(true),
    /** The id of a rule above this one (its System's, or DBMN's) that this one replaces. */
    overrides: z.string().optional(),
    /** Shipped by DBMN: turned off or overridden, never changed. */
    fromDbmn: z.boolean().optional()
});
export type ResponseRule = z.infer<typeof ResponseRuleSchema>;
export const ResponseRulesSchema = z.array(ResponseRuleSchema);

/** Where a rule checked for an endpoint comes from. */
export type ResponseRuleSource = 'endpoint' | 'system' | 'dbmn';

export interface ScopedResponseRule {
    rule: ResponseRule;
    source: ResponseRuleSource;
}

/** What a response's check found: the rule that matched first (errors before warnings) and the reason. */
export interface ResponseRuleVerdict {
    flag: ResponseRuleFlag;
    rule: ResponseRule;
    source: ResponseRuleSource;
    reason: string;
}

export function generateResponseRuleId(): string {
    return `rule_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

/** Rules as stored, made safe to use: anything that doesn't parse is dropped, never thrown. */
export function readResponseRules(value: unknown): ResponseRule[] {
    if (!Array.isArray(value)) return [];
    const out: ResponseRule[] = [];
    for (const item of value) {
        const parsed = ResponseRuleSchema.safeParse(item);
        if (parsed.success) out.push(parsed.data);
    }
    return out;
}

/**
 * The rules an endpoint's responses are checked against, nearest first: its own, its System's,
 * then DBMN's. A rule another one overrides is left out, and so is a rule that is off. (An
 * override that is itself off still takes the rule it overrides out: turning a rule off for one
 * endpoint is an override that is off.)
 */
export function effectiveResponseRules(
    endpointRules: ResponseRule[] | undefined,
    systemRules: ResponseRule[] | undefined,
    dbmnRules: ResponseRule[] = []
): ScopedResponseRule[] {
    const layers: ScopedResponseRule[] = [
        ...(endpointRules || []).map(rule => ({ rule, source: 'endpoint' as const })),
        ...(systemRules || []).map(rule => ({ rule, source: 'system' as const })),
        ...dbmnRules.map(rule => ({ rule: { ...rule, fromDbmn: true }, source: 'dbmn' as const }))
    ];
    const overridden = new Set(layers.map(l => l.rule.overrides).filter((id): id is string => !!id));
    return layers.filter(l => l.rule.enabled && !overridden.has(l.rule.id));
}

interface SearchPlan {
    terms: { columns: string[]; test(value: unknown): boolean }[];
    rowMatches(hit: (term: number) => boolean): boolean;
}
const { parseSearchExpression, planSearch, columnTerms } = sharedScript<{
    parseSearchExpression(text: string): unknown;
    columnTerms(text: string): Array<{ name: string; done: boolean }>;
    planSearch(parsed: unknown, columns: unknown[]): SearchPlan;
}>(searchMatcherScript, 'SearchMatcher');

type Row = Record<string, unknown>;

/**
 * The response as rows the search reads: an object is one row whose columns are its top-level
 * keys; a list is one row per item (so the rule matches when any item does); text that isn't
 * JSON is one row with the text in `body`.
 */
function rowsOf(body: unknown): Row[] {
    let value = body;
    if (typeof value === 'string') {
        const text = value.trim();
        if (!text) return [];
        try {
            value = JSON.parse(text);
        } catch {
            return [{ body: value }];
        }
    }
    if (value === null || value === undefined) return [];
    if (Array.isArray(value)) return value.map(item => (item !== null && typeof item === 'object' && !Array.isArray(item) ? item as Row : { value: item }));
    if (typeof value === 'object') return [value as Row];
    return [{ value }];
}

/** Whether one rule's search finds the response. A rule whose Argot can't be read matches nothing. */
export function responseMatches(when: string, body: unknown): boolean {
    const rows = rowsOf(body);
    if (!rows.length || !when.trim()) return false;
    try {
        const parsed = parseSearchExpression(when);
        return rows.some(row => {
            const columns = Object.keys(row).map(key => ({ id: key, name: key, type: 'string', hidden: false }));
            const plan = planSearch(parsed, columns);
            // (no terms at all: an empty search would find everything; a rule never does)
            if (!plan.terms.length) return false;
            return plan.rowMatches(i => plan.terms[i].columns.some(id => plan.terms[i].test(row[id])));
        });
    } catch {
        return false;
    }
}

/** Whether a rule's Argot can be read at all (#62: the rule window refuses one that can't). */
export function ruleIsReadable(when: string): boolean {
    if (!when.trim()) return false;
    try {
        // (a field's test, @a.b=1, is read apart from plain words; one finished is enough)
        const parsed = parseSearchExpression(when);
        return (Array.isArray(parsed) && parsed.length > 0) || columnTerms(when).some(term => term.done);
    } catch {
        return false;
    }
}

const REASON_LIMIT = 500;

/** The values at an Argot path (`@a.b.c`, any case), through lists: every value found, in order. */
export function valuesAtPath(body: unknown, path: string): unknown[] {
    const parts = path.trim().replace(/^@/, '').split('.').map(p => p.trim()).filter(Boolean);
    if (!parts.length) return [];
    const rows = rowsOf(body);
    const out: unknown[] = [];
    const walk = (value: unknown, at: number): void => {
        if (Array.isArray(value)) {
            value.forEach(item => walk(item, at));
            return;
        }
        if (at === parts.length) {
            if (value !== undefined) out.push(value);
            return;
        }
        if (value === null || typeof value !== 'object') return;
        const want = parts[at].toLowerCase();
        for (const key of Object.keys(value as Row)) {
            if (key.toLowerCase() === want) walk((value as Row)[key], at + 1);
        }
    };
    rows.forEach(row => walk(row, 0));
    return out;
}

/**
 * The values of a field found by its name, at any depth (`@Description` finds `messages.Message.Description`): the
 * path's last parts, as Argot finds a column by the end of its name (James, 2026-12-16: "use argot to find it").
 * The values at the path from the top come first; only when there are none is the response searched.
 */
export function valuesFound(body: unknown, path: string): unknown[] {
    const direct = valuesAtPath(body, path);
    if (direct.length) return direct;
    const want = path.trim().replace(/^@/, '').split('.').map(p => p.trim().toLowerCase()).filter(Boolean);
    if (!want.length) return [];
    const out: unknown[] = [];
    const walk = (value: unknown, trail: string[], depth: number): void => {
        if (depth > 40 || value === null || typeof value !== 'object') return;
        if (Array.isArray(value)) {
            value.forEach(item => walk(item, trail, depth + 1));
            return;
        }
        for (const [key, child] of Object.entries(value as Row)) {
            const next = trail.concat(key.toLowerCase());
            const tail = next.slice(-want.length);
            if (tail.length === want.length && tail.every((part, i) => part === want[i])) {
                if (Array.isArray(child)) child.forEach(item => out.push(item));
                else if (child !== undefined) out.push(child);
            } else {
                walk(child, next, depth + 1);
            }
        }
    };
    walk(body, [], 0);
    return out;
}

/** The reason a rule gives: its reason field's values in the response (found by its name, at any depth), else the rule itself. */
export function reasonFor(rule: ResponseRule, body: unknown): string {
    if (rule.reason) {
        const seen = new Set<string>();
        const parts: string[] = [];
        for (const value of valuesFound(body, rule.reason)) {
            if (value === null || value === '') continue;
            const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
            if (!seen.has(text)) {
                seen.add(text);
                parts.push(text);
            }
        }
        const joined = parts.join('; ');
        if (joined) return joined.length > REASON_LIMIT ? `${joined.slice(0, REASON_LIMIT - 1)}…` : joined;
    }
    return `Matched the rule ${rule.when}`;
}

/**
 * Check a response against the rules, nearest first. An Error rule that matches wins over any
 * Warning; otherwise the first Warning that matches. Nothing matched: undefined.
 */
export function checkResponse(body: unknown, rules: ScopedResponseRule[]): ResponseRuleVerdict | undefined {
    let warning: ResponseRuleVerdict | undefined;
    for (const { rule, source } of rules) {
        if (rule.flag !== 'error' && warning) continue;
        if (!responseMatches(rule.when, body)) continue;
        const verdict = { flag: rule.flag, rule, source, reason: reasonFor(rule, body) };
        if (rule.flag === 'error') return verdict;
        warning = verdict;
    }
    return warning;
}

/** What a request keeps of the rule that flagged it (ExecutionService writes it into its testResults). */
export interface RuleOutcome {
    when: string;
    flag: ResponseRuleFlag;
    savedOn?: ResponseRuleSource;
}

/** The rule a request was flagged by, from its stored testResults (an object, or its JSON); undefined when none. */
export function ruleOutcomeOf(testResults: unknown): RuleOutcome | undefined {
    let value = testResults;
    if (typeof value === 'string') {
        try { value = JSON.parse(value); } catch { return undefined; }
    }
    const rule = value && typeof value === 'object' ? (value as { rule?: unknown }).rule : undefined;
    if (!rule || typeof rule !== 'object') return undefined;
    const { when, flag, savedOn } = rule as { when?: unknown; flag?: unknown; savedOn?: unknown };
    if (typeof when !== 'string' || (flag !== 'error' && flag !== 'warning')) return undefined;
    return {
        when,
        flag,
        ...(savedOn === 'endpoint' || savedOn === 'system' || savedOn === 'dbmn' ? { savedOn } : {})
    };
}
