// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The inputs a template declares in its steps (dobermann#30, James 2026-12-01). In a step:
 *  - `@name` is another variable of the template, already there; an unknown one is a mistake ("No variable called x");
 *  - a bare `name` declares an input: Run Batch asks for it (Map offers it a file column, Validate checks it), Run API
 *    prompts for it, and it is never sent on its own. Text unless typed: `weight:number`;
 *  - a bare name that is already a variable is a mistake ("id is already a variable: write @id");
 *  - declared once: the same bare name in two steps, or two variables, is one input; two types for it are refused.
 * Placeholders are unchanged (`{{id:string}}`). Each variable's steps are read by the formula parser (parseSteps).
 */
import { formulaColumns, formulaInputs, parseSteps } from '../services/formula';
import { TemplateRules } from './modifier-parser';
import { TEMPLATE_FLAGS } from './template-steps';

export interface TemplateInput { name: string; type: string }
export interface TemplateInputProblem {
    /** The placeholder's content, between its braces, trimmed (the editor marks it). */
    content: string;
    message: string;
    /** The exact text in it that is wrong (`@ordered_quantity`): the editor marks only that. */
    part?: string;
}

/** Every placeholder's content in a text, its JSON key when it has none of its own. */
function placeholders(text: string): { content: string; key: string | null }[] {
    const out: { content: string; key: string | null }[] = [];
    for (const m of String(text || '').matchAll(/\{\{([^}]*)\}\}/g)) {
        const content = m[1].trim();
        const before = /"([^"]+)"\s*:\s*"[^"]*$/.exec(String(text).slice(0, m.index ?? 0));
        out.push({ content, key: content === '' || content.startsWith(':') ? (before ? before[1] : null) : null });
    }
    return out;
}

/** The inputs a template's text declares (body, path, headers, query, as one text), and what is wrong with them. */
export function templateInputs(text: string): { inputs: TemplateInput[]; problems: TemplateInputProblem[] } {
    const found = placeholders(text).map(p => ({ ...p, read: TemplateRules.readContent(p.content, p.key) }))
        .filter(p => p.read.kind === 'user' && p.read.name);
    const variables = new Set(found.map(p => p.read.name as string));
    const inputs: TemplateInput[] = [];
    const problems: TemplateInputProblem[] = [];
    const said = new Set<string>();
    const say = (content: string, message: string, part?: string) => { if (!said.has(content + message)) { said.add(content + message); problems.push(part ? { content, message, part } : { content, message }); } };
    for (const p of found) {
        // (a check naming another variable, `number <=@ordered`: that variable must be there)
        for (const name of ((p.read as { checks?: string[] }).checks || []).flatMap(c => TemplateRules.refsIn(c))) {
            if (!variables.has(name)) say(p.content, `No variable called ${name}`, `@${name}`);
        }
        // (its steps, as the one reader tells them from its rules and flags; an FX: value's chain may start from an input)
        const steps = ((p.read as { steps?: string[] }).steps || []).join(' | ');
        if (!steps) continue;
        const parsed = parseSteps(steps, { flags: TEMPLATE_FLAGS, inputs: true, inputStart: !!p.read.fx, valueStart: !!p.read.fx });
        if (!parsed.chain) continue;
        const declared = formulaInputs(parsed.chain);
        for (const input of declared) {
            if (variables.has(input.name)) { say(p.content, `${input.name} is already a variable: write @${input.name}`); continue; }
            const had = inputs.find(i => i.name === input.name);
            if (!had) inputs.push({ ...input });
            else if (had.type !== input.type) say(p.content, `${input.name} is declared as ${had.type} and as ${input.type}: give it one type`);
        }
        for (const name of formulaColumns(parsed.chain)) {
            if (declared.some(i => i.name === name)) continue;
            if (!variables.has(name)) say(p.content, `No variable called ${name}`, `@${name}`);
        }
    }
    return { inputs, problems };
}

/** An endpoint's template as one text: its body, path, headers and query parameters. */
export function endpointTemplateText(endpoint: unknown): string {
    const e = (endpoint || {}) as { body?: unknown; path?: unknown; headers?: unknown; queryParams?: unknown };
    return [typeof e.body === 'string' ? e.body : e.body ? JSON.stringify(e.body) : '', String(e.path ?? ''), e.headers ? JSON.stringify(e.headers) : '', e.queryParams ? JSON.stringify(e.queryParams) : ''].join('\n');
}
