// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Writing a variable's steps into a template (#30): what Run Batch's Map saves when **Update Endpoint Template** is
 * ticked (the builder calls it: formula-builder). Every placeholder of the variable is written in the new spelling,
 * `{{name:type extras flags | steps}}`: its type, extras and flags kept, its steps replaced by the chain given.
 */
import { TemplateRules } from './modifier-parser';

/**
 * `template` with each placeholder of `name` given `steps` (`trim | upper`, `multiply:@price | round:2`; '' takes its
 * steps away). A placeholder named by its JSON key (`"qty": "{{:number}}"`) is found by that key. Other text is left
 * exactly as it was.
 */
export function writeVariableChain(template: string, name: string, steps: string, blank?: '' | 'opt' | 'null'): string {
    const chain = String(steps || '').trim().replace(/^\|\s*/, '');
    return String(template || '').replace(/\{\{([^}]*)\}\}/g, (whole, inner: string, at: number, text: string) => {
        const content = inner.trim();
        const key = content === '' || content.startsWith(':') ? keyBefore(text, at) : null;
        const read = TemplateRules.readContent(content, key);
        if (read.kind !== 'user' || read.name !== name || read.error) return whole;
        // (its flags are in its head, after the type and checks: James, 2026-12-02). `blank` given (fx's When blank):
        // opt or null in place of either, or neither ('')
        const tail = chain ? ` | ${chain}` : '';
        const fx = read.fx ? 'FX:' : '';
        let flags: string[] = read.flags || [];
        if (blank !== undefined) flags = flags.filter(f => f !== 'opt' && f !== 'null').concat(blank ? [blank] : []);
        const head = ([read.type] as string[]).concat(read.checks || [], flags).join(' ');
        if (!read.hasExplicitType && !flags.length) return `{{${fx}${read.inferred ? '' : name}${tail}}}`;
        return `{{${fx}${read.inferred ? '' : name}:${head}${tail}}}`;
    });
}

/**
 * Flags moved from after a pipe to after the type (James, 2026-12-02: `{{code:string | opt}}` is written
 * `{{code:string opt}}`): each placeholder that has one is written as the template reader writes it now, which sends
 * exactly the same. Everything else, a placeholder with a mistake included, is left exactly as it was.
 */
export function flagsAfterType(template: string): string {
    return String(template).replace(/\{\{([^}]*)\}\}/g, (whole, inner: string, at: number, text: string) => {
        const content = inner.trim();
        const key = content === '' || content.startsWith(':') ? keyBefore(text, at) : null;
        const read = TemplateRules.readContent(content, key);
        if (read.kind !== 'user' || read.error) return whole;
        const moved = (read.converts || []).some(c => /^\|\s*(opt|null|asstring|notrim)$/i.test(c.old));
        return moved && read.newContent ? `{{${read.newContent}}}` : whole;
    });
}

/** Every string in an endpoint (its body, flavours, path, headers, query) with flagsAfterType; the same object if none changed. */
export function endpointFlagsAfterType<T>(value: T): T {
    if (typeof value === 'string') return flagsAfterType(value) as unknown as T;
    if (Array.isArray(value)) {
        const out = value.map(v => endpointFlagsAfterType(v));
        return out.some((v, i) => v !== value[i]) ? out as unknown as T : value;
    }
    if (value && typeof value === 'object') {
        let changed = false;
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
            out[k] = endpointFlagsAfterType(v);
            if (out[k] !== v) changed = true;
        }
        return changed ? out as T : value;
    }
    return value;
}

/** The JSON key whose value a placeholder at `at` is in (`"qty": "{{:number}}"` → qty), or null. */
function keyBefore(text: string, at: number): string | null {
    const m = /"([^"]+)"\s*:\s*"[^"]*$/.exec(text.slice(0, at));
    return m ? m[1] : null;
}

/**
 * Chains written into an endpoint (#30: Map is an editor for the template's chain): each variable's placeholders given
 * its chain (writeVariableChain; '' takes the steps away), in the body, the path and the data loading template. The
 * template owns the chain then. What the mapping keeps for the variable stays: since #30 that is only its Read number and
 * Read date steps, which describe the file and are worked out on Map before the template's chain.
 *  - Update Endpoint Template, after the batch: Map's formulas, saved.
 *  - This run, not saved: '' for each variable whose chain Map worked out already (its values carry it), so the run
 *    and Validate use the one chain, never both.
 */
export function chainsIntoEndpoint<T extends object>(endpoint: T, chains: Record<string, string>): T {
    const names = Object.keys(chains || {});
    if (!names.length || !endpoint) return endpoint;
    const write = (text: string): string => names.reduce((t, name) => writeVariableChain(t, name, chains[name]), text);
    const next: Record<string, unknown> = { ...(endpoint as Record<string, unknown>) };
    for (const key of ['body', 'bodyWithComments', 'path']) if (typeof next[key] === 'string') next[key] = write(next[key] as string);
    const dlc = next.dataLoadingConfig as Record<string, unknown> | undefined;
    if (dlc) {
        const out: Record<string, unknown> = { ...dlc };
        if (typeof out.jsonTemplate === 'string') out.jsonTemplate = write(out.jsonTemplate);
        next.dataLoadingConfig = out;
    }
    return next as T;
}

/** This run's endpoint: the chains Map worked out already (`replaced`, variable names) left out of the template. */
export function withoutChains<T extends object>(endpoint: T, replaced: readonly string[] | undefined): T {
    return replaced && replaced.length ? chainsIntoEndpoint(endpoint, Object.fromEntries(replaced.map(n => [n, '']))) : endpoint;
}

