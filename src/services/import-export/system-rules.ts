// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #62: a System's response rules in a .dbmn.zip export.
 *
 * Systems are not exported on their own, but the endpoints and environments on one are. When the
 * user ticks "Include <system>'s rules", the file carries that System's rules in `systems.json`,
 * keyed by the System's id and name. An endpoint's own rules (`responseRules`) are part of the
 * endpoint and go with it regardless.
 *
 * On import the System here is found by id, else by name (case ignored). Rules it already has are
 * never changed or removed: only the ones it lacks are offered (a rule is already there when it has
 * the same id, or the same `when` and flag), and the user ticks which to add.
 *
 * Pure: no host, no storage. The service reads and writes; the screen asks.
 */
import { SystemConfig } from '../../data-loading/system-schema';
import { DbmnModalResult, DbmnModalSpec } from '../../screens/modal.types';
import { ResponseRule, readResponseRules } from '../response-rules/response-rules';

/** The file that carries the Systems' rules, beside endpoints.json. */
export const SYSTEM_RULES_FILE = 'systems.json';
export const SYSTEM_RULES_VERSION = '1.0.0';

/** One System's rules, as an export carries them. */
export interface ExportedSystemRules {
    id: string;
    name: string;
    rules: ResponseRule[];
}

export interface SystemRulesFile {
    version: string;
    systems: ExportedSystemRules[];
}

/** A System here that lacks some of the file's rules for it. */
export interface SystemRulesOffer {
    systemId: string;
    systemName: string;
    rules: ResponseRule[];
}

/**
 * The rules to write into an export: each System asked for (`wanted`) that an exported endpoint or
 * environment is on (`itemSystemIds`) and that has rules.
 */
export function systemRulesForExport(
    systems: Array<Pick<SystemConfig, 'id' | 'name' | 'rules'>>,
    wanted: string[],
    itemSystemIds: Array<string | undefined>
): ExportedSystemRules[] {
    const onItems = new Set(itemSystemIds.filter((id): id is string => !!id));
    const asked = new Set(wanted);
    return systems
        .filter(s => asked.has(s.id) && onItems.has(s.id))
        .map(s => ({ id: s.id, name: s.name, rules: readResponseRules(s.rules) }))
        .filter(s => s.rules.length > 0);
}

/** A file's `systems.json`, made safe to use: anything that doesn't read is dropped. */
export function readExportedSystemRules(value: unknown): ExportedSystemRules[] {
    const list = value && typeof value === 'object' ? (value as { systems?: unknown }).systems : undefined;
    if (!Array.isArray(list)) return [];
    const out: ExportedSystemRules[] = [];
    for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const { id, name, rules } = item as { id?: unknown; name?: unknown; rules?: unknown };
        if (typeof name !== 'string' || !name.trim()) continue;
        const read = readResponseRules(rules);
        if (read.length) out.push({ id: typeof id === 'string' ? id : '', name: name.trim(), rules: read });
    }
    return out;
}

/** The System here for one in a file: the same id, else the same name. */
export function matchSystem<T extends Pick<SystemConfig, 'id' | 'name'>>(fromFile: Pick<ExportedSystemRules, 'id' | 'name'>, here: T[]): T | undefined {
    return (fromFile.id ? here.find(s => s.id === fromFile.id) : undefined)
        ?? here.find(s => s.name.toLowerCase() === fromFile.name.toLowerCase());
}

const sameRule = (a: ResponseRule, b: ResponseRule): boolean =>
    a.id === b.id || (a.when.trim() === b.when.trim() && a.flag === b.flag);

/** The file's rules the System here hasn't got (by id, or by the same `when` and flag). */
export function missingRules(fromFile: ResponseRule[], here: ResponseRule[]): ResponseRule[] {
    const out: ResponseRule[] = [];
    for (const rule of fromFile) {
        if (!here.some(h => sameRule(h, rule)) && !out.some(o => sameRule(o, rule))) out.push(rule);
    }
    return out;
}

/** For each System in the file that has a match here, the rules it lacks. Systems lacking none are left out. */
export function planSystemRuleImports(
    fromFile: ExportedSystemRules[],
    here: Array<Pick<SystemConfig, 'id' | 'name' | 'rules'>>
): SystemRulesOffer[] {
    const offers: SystemRulesOffer[] = [];
    for (const system of fromFile) {
        const match = matchSystem(system, here);
        if (!match) continue;
        const already = offers.find(o => o.systemId === match.id);
        const rules = missingRules(system.rules, [...readResponseRules(match.rules), ...(already?.rules ?? [])]);
        if (!rules.length) continue;
        if (already) already.rules.push(...rules);
        else offers.push({ systemId: match.id, systemName: match.name, rules });
    }
    return offers;
}

/** The System's rules with the chosen ones added after them; the ones it has are kept as they are. */
export function withAddedRules(here: ResponseRule[], chosen: ResponseRule[]): ResponseRule[] {
    return [...here, ...missingRules(chosen, here)];
}

const flagWord = (rule: ResponseRule): string => (rule.flag === 'warning' ? 'Warning' : 'Error');
const fieldId = (index: number): string => `rule${index}`;

/** The question: which of the rules the System lacks to add. One Add / Skip pick per rule, Add to begin with. */
export function systemRulesModal(offer: SystemRulesOffer): DbmnModalSpec {
    const n = offer.rules.length;
    return {
        title: `Import: ${offer.systemName} has rules you don't`,
        body: `Your ${offer.systemName} keeps its own rules. Choose the ones to add to it:`,
        fields: offer.rules.map((rule, i) => ({
            id: fieldId(i),
            type: 'choices' as const,
            label: `${rule.when}  ·  ${flagWord(rule)}`,
            value: 'add',
            options: [{ value: 'add', label: 'Add' }, { value: 'skip', label: 'Skip' }]
        })),
        actions: [
            { id: 'skip', label: 'Skip', variant: 'secondary' },
            { id: 'add', label: `Add ${n === 1 ? 'the rule' : 'these rules'} to ${offer.systemName}`, variant: 'primary' }
        ],
        dismissible: true,
        size: 'md'
    };
}

/** The rules the user chose in systemRulesModal: none unless they pressed Add. */
export function chosenRules(offer: SystemRulesOffer, result: DbmnModalResult): ResponseRule[] {
    if (result.actionId !== 'add') return [];
    return offer.rules.filter((_rule, i) => (result.fields[fieldId(i)] ?? 'add') !== 'skip');
}
