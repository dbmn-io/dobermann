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
