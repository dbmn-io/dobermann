// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A `{{}}` or `{{:type}}` in the path, a query parameter or a header takes its name from where it stands, as a body's
 * takes its JSON key's (James, 2026-12-21: "Take the name"). Before, it had none there: a batch filled it with nothing
 * and would have sent `query=AsnId=`. The name, in this order:
 *   - the word before `=` in its text: `AsnId={{}}` → AsnId
 *   - else the query parameter's or header's own name: `id` = `{{}}` → id
 *   - else, in the path, the segment before it: `/asnId/{{}}` → asnId
 * Its type and steps are kept (`{{:number}}` → `{{AsnId:number}}`). Map and Review then show the name like any other
 * variable, so the user sees which column fills it. Only one with no name to take (`/{{}}` first in the path) is refused:
 * Run API and Run Batch say where every one is; the endpoint editor warns on save.
 */

import { TemplateRules } from './modifier-parser';

/** A `{{}}` or `{{:type}}` outside the body. */
export interface NamelessPlaceholder {
    pattern: string;
    /** "the path", "query parameter 'query'" or "header 'X-Site'". */
    where: string;
    /** The name it takes; none when there is nothing to take one from. */
    name?: string;
}

type Valued = string | { value?: unknown; [key: string]: unknown } | null | undefined;
interface UrlParts { path?: string; queryParams?: unknown; headers?: unknown }

const NAMELESS = /\{\{(\s*(?:[:|][^{}]*)?)\}\}/g;
const WORD = '[A-Za-z_][\\w.-]*';

/** The text with each nameless placeholder named (where it can be), and every one found. */
function nameIn(text: string, where: string, own: string | undefined, isPath: boolean, found: NamelessPlaceholder[]): string {
    return text.replace(NAMELESS, (match: string, rest: string, offset: number) => {
        const before = text.slice(0, offset);
        const name = before.match(new RegExp(`(${WORD})\\s*=\\s*$`))?.[1]
            ?? own
            ?? (isPath ? before.match(new RegExp(`(${WORD})/$`))?.[1] : undefined);
        found.push({ pattern: match, where, ...(name ? { name } : {}) });
        return name ? `{{${name}${rest.trim()}}}` : match;
    });
}

function nameValues<T extends Valued>(record: Record<string, T> | undefined, kind: string, found: NamelessPlaceholder[]): Record<string, T> | undefined {
    if (!record || typeof record !== 'object') return record;
    let changed = false;
    const out: Record<string, T> = {};
    for (const [key, v] of Object.entries(record)) {
        const text = typeof v === 'string' ? v : v && typeof v === 'object' && typeof v.value === 'string' ? v.value : undefined;
        if (text === undefined) { out[key] = v; continue; }
        const named = nameIn(text, `${kind} '${key}'`, key, false, found);
        if (named !== text) changed = true;
        out[key] = (typeof v === 'string' ? named : { ...(v as object), value: named }) as T;
    }
    return changed ? out : record;
}

function named<T extends UrlParts>(endpoint: T): { endpoint: T; found: NamelessPlaceholder[] } {
    const found: NamelessPlaceholder[] = [];
    const path = typeof endpoint.path === 'string' ? nameIn(endpoint.path, 'the path', undefined, true, found) : endpoint.path;
    const queryParams = nameValues(endpoint.queryParams as Record<string, Valued> | undefined, 'query parameter', found);
    const headers = nameValues(endpoint.headers as Record<string, Valued> | undefined, 'header', found);
    if (!found.length) return { endpoint, found };
    return { endpoint: { ...endpoint, path, queryParams, headers }, found };
}

/** The endpoint with every nameless `{{}}` in its path, query parameters and headers named where it stands. */
export function withPlaceholderNames<T extends UrlParts>(endpoint: T): T {
    return endpoint ? named(endpoint).endpoint : endpoint;
}

/** Every `{{}}` and `{{:type}}` in the path, query parameters and headers, with the name each takes (if any). */
export function namelessPlaceholders(endpoint: UrlParts): NamelessPlaceholder[] {
    return endpoint ? named(endpoint).found : [];
}

/** The ones with no name to take: refused. */
export function unnamedPlaceholders(endpoint: UrlParts): NamelessPlaceholder[] {
    return namelessPlaceholders(endpoint).filter(p => !p.name);
}

/**
 * Every word in one brace, `{gtin}`, in the body, the path, a query parameter's or a header's value (James, 2026-12-27:
 * "Single brace is an error"): it was sent as the text "{gtin}". Refused on save and before any run, each place said.
 * The template reader decides what counts (template-rules.js oneBraces): a lone word, never JSON's own braces or `{{…}}`.
 */
export function oneBracePlaces(endpoint: UrlParts & { body?: unknown }): NamelessPlaceholder[] {
    const found: NamelessPlaceholder[] = [];
    if (!endpoint) return found;
    const look = (text: unknown, where: string): void => {
        if (typeof text !== 'string' || !text.includes('{')) return;
        for (const p of TemplateRules.oneBraces(text)) found.push({ pattern: text.slice(p.start, p.end), where, name: p.oneBrace });
    };
    const values = (record: unknown, kind: string): void => {
        if (!record || typeof record !== 'object') return;
        for (const [key, v] of Object.entries(record as Record<string, Valued>)) {
            look(typeof v === 'string' ? v : v && typeof v === 'object' ? v.value : undefined, `${kind} '${key}'`);
        }
    };
    look(endpoint.body, 'the body');
    look(endpoint.path, 'the path');
    values(endpoint.queryParams, 'query parameter');
    values(endpoint.headers, 'header');
    return found;
}

/** Every one in one line: "{id} in the path has one brace: write {{id}}; …". */
export function oneBracesInWords(found: readonly NamelessPlaceholder[]): string {
    return found.map(f => `${f.pattern} in ${f.where} has one brace: write {{${f.name}}}`).join('; ') + (found.length ? '.' : '');
}

/** Every place in one line: "{{}} in the path has no name to take: write one in, like {{AsnId}}; …". */
export function unnamedInWords(found: readonly NamelessPlaceholder[]): string {
    return found.map(f => `${f.pattern} in ${f.where} has no name to take: write one in, like {{AsnId}}`).join('; ')
        + (found.length ? '.' : '');
}
