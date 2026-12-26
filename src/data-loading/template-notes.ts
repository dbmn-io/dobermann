// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * What the body editor says of a template's steps (#30), worked out here because the formula engine is the app's
 * (the page's reader only tells a step from a rule): a step that can't be read, a loop of `@`, and a check written on
 * a calculated value (it has none: its inputs are checked). The editor asks with the body's text
 * (`template.checkSteps`) and marks each placeholder by its content.
 */
import { extractModifiersFromFormat, TemplateRules } from './modifier-parser';
import { templateLoop } from './json-template-parser';
import { templateInputs } from './template-inputs';
import type { DataType } from './types';

export interface StepNote {
    /** The placeholder's content, between its braces, trimmed. */
    content: string;
    message: string;
    /** It is about the text as written, not a whole `{{content}}` (a bracket missing). */
    asWritten?: boolean;
    /** The exact text in the content that is wrong (`@ordered_quantity`): the editor marks only that. */
    part?: string;
    /** Said, not a mistake: the value is still sent. */
    isWarning?: boolean;
}

/**
 * The template's mistakes (James, 2026-12-01: "syntax MUST be enforced in the template"): what the editor marks red,
 * the page's own reading and the app's notes together, warnings left out. Run API and Run Batch refuse while there is one.
 */
export function templateMistakes(text: string): StepNote[] {
    // (brackets that don't pair up first: what follows them can't be read right. An endpoint saved before Save refused
    // them, or imported, still has them)
    const out: StepNote[] = TemplateRules.braceProblems(text).map(p => ({ content: String(text).slice(p.start, p.end), message: p.message, asWritten: true }));
    for (const match of String(text || '').matchAll(/\{\{([^}]*)\}\}/g)) {
        const content = match[1].trim();
        const read = TemplateRules.readContent(content);
        if (read.kind === 'user' && read.error) out.push({ content, message: read.error });
    }
    for (const note of templateStepNotes(text)) {
        if (!note.isWarning && !out.some(m => m.content === note.content)) out.push(note);
    }
    return out;
}

/** The mistakes said in one line, for a refusal: `{{content}}: message`, the first one and how many more. */
export function mistakesInWords(mistakes: readonly StepNote[]): string {
    if (!mistakes.length) return '';
    const first = `${mistakes[0].asWritten ? mistakes[0].content : `{{${mistakes[0].content}}}`}: ${mistakes[0].message}`;
    return mistakes.length > 1 ? `${first} (and ${mistakes.length - 1} more)` : first;
}

/** The notes on every placeholder of a template's text that has steps. */
export function templateStepNotes(text: string): StepNote[] {
    const notes: StepNote[] = [];
    const loop = templateLoop(text);
    // #30: inputs: an @ that names no variable, a bare name that is one, two types for one input
    const inputs = templateInputs(text);
    for (const match of String(text || '').matchAll(/\{\{([^}]*)\}\}/g)) {
        const content = match[1].trim();
        const read = TemplateRules.readContent(content);
        if (read.kind !== 'user' || !read.chain || read.error) continue;
        const mods = extractModifiersFromFormat(read.chain, read.dataType as DataType, { fx: !!read.fx }).modifiers;
        // (the ones the page says itself, from its own reading, are left to it)
        const stepError = mods.errors.find(e => !/^(Invalid length|Round decimals|Put the text|ifblank needs|list|lookup needs|lu is now)/.test(e));
        if (stepError) { notes.push({ content, message: stepError }); continue; }
        const inputProblem = inputs.problems.find(p => p.content === content);
        if (inputProblem) { notes.push(inputProblem.part ? { content, message: inputProblem.message, part: inputProblem.part } : { content, message: inputProblem.message }); continue; }
        if (loop && loop.includes(read.name)) {
            const uses = loop.slice(0, -1).map((name, i) => `${name} uses @${loop[i + 1]}`).join(', and ');
            notes.push({ content, message: `${uses}: a value can't be worked out from itself. Take one of the @ out` });
            continue;
        }
        if (read.fx && TemplateRules.hasValidationModifiers({ ...mods, modifiers: mods.modifiers.filter(m => m.kind !== 'step') })) {
            const inputs = read.refs.map(r => `@${r}`).join(', ');
            notes.push({ content, message: `A calculated value has no checks of its own: put them on its inputs (${inputs}). This one isn't checked`, isWarning: true });
        }
    }
    return notes;
}
