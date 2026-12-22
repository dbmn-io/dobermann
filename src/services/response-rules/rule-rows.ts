// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #62: the rules a screen lists, and the changes made from that list. An endpoint lists its own
 * rules, its System's and DBMN's; a System (its page, the environment editor) lists its own and
 * DBMN's. A rule from further up is never changed from below: it is turned off there, or
 * overridden there, by a rule saved there.
 *
 * Turned off for an endpoint (or a System) is a rule saved there that overrides the one above
 * and is itself off, with the same Argot (`isTurnOff`): effectiveResponseRules then leaves both
 * out. The list shows it as the rule above, off, and not as a row of its own.
 *
 * Pure: no host, no storage.
 */
import { generateResponseRuleId, type ResponseRule, type ResponseRuleFlag } from './response-rules';

export type RulePlace = 'endpoint' | 'system' | 'dbmn';

/** One row of a rules list, as a screen draws it. */
export interface RuleRow {
    id: string;
    when: string;
    reason?: string;
    flag: ResponseRuleFlag;
    /** On where this list is: a rule from above that is turned off here is false. */
    enabled: boolean;
    place: RulePlace;
    /** The endpoint's or System's name, or 'DBMN'. */
    placeName: string;
    /** This rule overrides one above it (its Argot, for the row's note). */
    overridesWhen?: string;
    /** A rule here overrides this one: it is not checked here. */
    overriddenHere: boolean;
    /** Can be changed or deleted from this list (a rule saved here); otherwise only turned off or overridden. */
    own: boolean;
}

export interface RuleLayer {
    name: string;
    rules: ResponseRule[];
}

/** A rule saved below that only turns `target` off there. */
export function isTurnOff(rule: ResponseRule, target: ResponseRule): boolean {
    return rule.overrides === target.id && !rule.enabled && rule.when === target.when;
}

/**
 * The rows for a list at `here` (an endpoint, or a System when there is no endpoint): the rules
 * saved there first, then those above it.
 */
export function ruleRows(layers: { endpoint?: RuleLayer; system?: RuleLayer; dbmn?: ResponseRule[] }): RuleRow[] {
    const here: RulePlace = layers.endpoint ? 'endpoint' : 'system';
    const placed: Array<{ rule: ResponseRule; place: RulePlace; placeName: string }> = [
        ...(layers.endpoint?.rules || []).map(rule => ({ rule, place: 'endpoint' as const, placeName: layers.endpoint!.name })),
        ...(layers.system?.rules || []).map(rule => ({ rule, place: 'system' as const, placeName: layers.system!.name })),
        ...(layers.dbmn || []).map(rule => ({ rule, place: 'dbmn' as const, placeName: 'DBMN' }))
    ];
    const byId = new Map(placed.map(p => [p.rule.id, p.rule]));
    // Rules saved below the place a row comes from, that override it
    const below = (place: RulePlace) => placed.filter(p => rank(p.place) < rank(place));
    const rows: RuleRow[] = [];
    for (const { rule, place, placeName } of placed) {
        const target = rule.overrides ? byId.get(rule.overrides) : undefined;
        if (target && isTurnOff(rule, target)) continue; // drawn as the rule it turns off
        const overriders = below(place).filter(p => p.rule.overrides === rule.id);
        const turnedOff = overriders.some(p => isTurnOff(p.rule, rule));
        rows.push({
            id: rule.id,
            when: rule.when,
            ...(rule.reason ? { reason: rule.reason } : {}),
            flag: rule.flag,
            enabled: rule.enabled && !turnedOff,
            place,
            placeName,
            ...(target ? { overridesWhen: target.when } : {}),
            overriddenHere: overriders.some(p => !isTurnOff(p.rule, rule)),
            own: place === here
        });
    }
    return rows;
}

function rank(place: RulePlace): number {
    return place === 'endpoint' ? 0 : place === 'system' ? 1 : 2;
}

/** Turn a rule on or off at `here`: its own flag if saved here, else a turn-off rule saved here (added or removed). */
export function toggleRule(hereRules: ResponseRule[], target: ResponseRule, savedHere: boolean): ResponseRule[] {
    if (savedHere) return hereRules.map(r => (r.id === target.id ? { ...r, enabled: !r.enabled } : r));
    const off = hereRules.find(r => isTurnOff(r, target));
    if (off) return hereRules.filter(r => r !== off);
    return [...hereRules, { id: generateResponseRuleId(), when: target.when, flag: target.flag, enabled: false, overrides: target.id }];
}

export function deleteRule(hereRules: ResponseRule[], id: string): ResponseRule[] {
    return hereRules.filter(r => r.id !== id);
}

/** Add `rule`, or put it in place of the one with its id. An override takes the place of a turn-off of the same rule. */
export function saveRule(hereRules: ResponseRule[], rule: ResponseRule): ResponseRule[] {
    const kept = hereRules.filter(r => !(rule.overrides && r.overrides === rule.overrides && !r.enabled && r.id !== rule.id));
    const at = kept.findIndex(r => r.id === rule.id);
    if (at === -1) return [...kept, rule];
    return kept.map(r => (r.id === rule.id ? rule : r));
}
