// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The last check before a body is sent (dobermann#35, James 2026-12-04): every variable of the template must have been
 * filled. 0.5.0 sent a template it couldn't read as it was, `{{…}}` and all; whatever the reason a variable isn't
 * filled, the request now stops, naming it, and nothing goes to the API.
 *
 * It compares with the template's own placeholders, not with any `{{` in the body: a value from the data may hold
 * braces (a description cell), and that is sent as it is. Lines commented out of the template aren't sent, so they
 * aren't looked for. `{{ENV:…}}` is left out: a missing environment value is refused before a run, and its own check
 * says which. Generated values (`A8:`) are in: they are filled before this runs, so one left means it failed.
 */
import { stripJsonCommentsSafe } from '../utils/json-comment-stripper';

/** The template's placeholders, each once, as written (`{{QTY:number int >0}}`), in order. */
function placeholdersOf(template: string): string[] {
    const out: string[] = [];
    for (const m of stripJsonCommentsSafe(String(template || '')).matchAll(/\{\{[^}]*\}\}/g)) {
        if (/^\{\{\s*ENV:/i.test(m[0])) continue;
        if (!out.includes(m[0])) out.push(m[0]);
    }
    return out;
}

/** The strings of a generated body, at any depth (a placeholder is always in a string, or is one). */
function stringsOf(value: unknown, into: string[]): string[] {
    if (typeof value === 'string') into.push(value);
    else if (Array.isArray(value)) value.forEach(v => stringsOf(v, into));
    else if (value && typeof value === 'object') Object.values(value).forEach(v => stringsOf(v, into));
    return into;
}

/** The template's placeholders still in the generated body, as written; empty when every one was filled. */
export function unfilledPlaceholders(template: string, body: unknown): string[] {
    const wanted = placeholdersOf(template);
    if (!wanted.length) return [];
    const strings = typeof body === 'string' ? [body] : stringsOf(body, []);
    return wanted.filter(p => strings.some(s => s.includes(p)));
}

/** The message a request that stops says: the first variable, and how many more. */
export function unfilledMessage(unfilled: readonly string[]): string {
    const first = unfilled[0];
    const more = unfilled.length > 1 ? ` (and ${unfilled.length - 1} more)` : '';
    return `${first}${more} wasn't filled in, so nothing was sent. Check how it's written in the endpoint's Body.`;
}
