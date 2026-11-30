// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Writing a variable's steps into a template (#30): what Run Batch's Map saves when **Update Endpoint Template** is
 * ticked (the builder calls it: formula-builder). Every placeholder of the variable is written in the new spelling,
 * `{{name:type extras | steps | flags}}`: its type, extras and flags kept, its steps replaced by the chain given.
 */
import { TemplateRules } from './modifier-parser';

/**
 * `template` with each placeholder of `name` given `steps` (`trim | upper`, `multiply:@price | round:2`; '' takes its
 * steps away). A placeholder named by its JSON key (`"qty": "{{:number}}"`) is found by that key. Other text is left
 * exactly as it was.
 */
export function writeVariableChain(template: string, name: string, steps: string): string {
    const chain = String(steps || '').trim().replace(/^\|\s*/, '');
    return String(template || '').replace(/\{\{([^}]*)\}\}/g, (whole, inner: string, at: number, text: string) => {
        const content = inner.trim();
        const key = content === '' || content.startsWith(':') ? keyBefore(text, at) : null;
        const read = TemplateRules.readContent(content, key);
        if (read.kind !== 'user' || read.name !== name || read.error) return whole;
        const flags = (read.flags || []).map(f => ` | ${f}`).join('');
        const tail = (chain ? ` | ${chain}` : '') + flags;
        const fx = read.fx ? 'FX:' : '';
        if (!read.hasExplicitType) return `{{${fx}${read.inferred ? '' : name}${tail}}}`;
        return `{{${fx}${read.inferred ? '' : name}:${read.head || read.type}${tail}}}`;
    });
}

/** The JSON key whose value a placeholder at `at` is in (`"qty": "{{:number}}"` → qty), or null. */
function keyBefore(text: string, at: number): string | null {
    const m = /"([^"]+)"\s*:\s*"[^"]*$/.exec(text.slice(0, at));
    return m ? m[1] : null;
}

/**
 * Chains written into an endpoint (#30: Map is an editor for the template's chain): each variable's placeholders given
 * its chain (writeVariableChain; '' takes the steps away), in the body, the path and the data loading template. The
 * template owns the chain then, so the mapping forgets any functions it kept for the variable (they would run twice).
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
        for (const kept of ['columnFunctions']) {
            const was = out[kept] as Record<string, unknown> | undefined;
            if (was) { const left = { ...was }; names.forEach(n => { delete left[n]; }); out[kept] = left; }
        }
        next.dataLoadingConfig = out;
    }
    return next as T;
}

/** This run's endpoint: the chains Map worked out already (`replaced`, variable names) left out of the template. */
export function withoutChains<T extends object>(endpoint: T, replaced: readonly string[] | undefined): T {
    return replaced && replaced.length ? chainsIntoEndpoint(endpoint, Object.fromEntries(replaced.map(n => [n, '']))) : endpoint;
}

