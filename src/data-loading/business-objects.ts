// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Business objects (dobermann#74): a document written once ("Purchase order": its header, lines and Extended),
 * kept in a System, with its variants ("Create PO", "All inners", "Unclose PO"), each a whole body and its tags.
 * An endpoint that sends one only wraps it: its body places the object with `"{{object: Purchase order}}"`,
 * the whole body (a save API), inside a list (`{ "Data": [ "{{object: Purchase order}}" ] }`: repeated per
 * row as any array element is), or in a message (`"data:BASE64": "{{object: Purchase order}}"`).
 *
 * A run reads the endpoint with the chosen variant put in the object's place (`runOfObject`): from there the
 * template is the one it always was, so Run API, Run Batch's Map, Validate and the preview need nothing new.
 * No nesting: an object is a whole document, and a slot inside an object's body is left as it is.
 *
 * Endpoints that send no object (a search, a GET) keep their own variants (endpoint-variants.ts).
 */
import { runOfVariant, variantsOf } from './endpoint-variants';
import { z } from 'zod';
import { stripJsonCommentsSafe } from '../utils/json-comment-stripper';
import type { APIEndpointConfig } from './zod-schemas';

export const ObjectVariantSchema = z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    body: z.string().refine(body => {
        if (!body.trim()) return true;
        try { JSON.parse(stripJsonCommentsSafe(body)); return true; } catch { return false; }
    }, 'A variant\'s body must be valid JSON (comments are allowed)'),
    bodyWithComments: z.string().optional(),
    description: z.string().optional(),
    /** A variant's tags name the business processes it belongs to ("sscc receiving"). */
    tags: z.array(z.string()).optional()
});
export type ObjectVariant = z.infer<typeof ObjectVariantSchema>;

export const BusinessObjectSchema = z.object({
    id: z.string().min(1),
    name: z.string().min(1, 'An object needs a name'),
    /** Objects belong to a System; its endpoints place them. */
    systemId: z.string().min(1, 'An object belongs to a System'),
    description: z.string().optional(),
    /** The first is the default: what an endpoint sends when no other is picked. */
    variants: z.array(ObjectVariantSchema).min(1, 'An object has at least one variant'),
    createdAt: z.string().optional(),
    updatedAt: z.string().optional()
});
export type BusinessObject = z.infer<typeof BusinessObjectSchema>;

/** `"{{object: Name}}"`, a JSON string standing for the whole object (its quotes included). */
const SLOT = /"\{\{\s*object\s*:\s*([^"{}]+?)\s*\}\}"/gi;

const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The objects a body places, by name, in order, each once. */
export function objectsPlaced(text: string | undefined): string[] {
    const names: string[] = [];
    for (const m of String(text || '').matchAll(SLOT)) {
        const name = m[1].trim();
        if (!names.some(n => sameName(n, name))) names.push(name);
    }
    return names;
}

/** The written form of a slot, for a body that places `name`. */
export function objectSlot(name: string): string {
    return `"{{object: ${name.trim()}}}"`;
}

/**
 * The body with each slot replaced by `bodyFor(name)` (trimmed, its later lines indented as the slot's line is),
 * a slot whose object `bodyFor` doesn't know is left as written. `missing`: the names left.
 */
export function placeObjects(text: string, bodyFor: (name: string) => string | undefined): { text: string; missing: string[] } {
    const missing: string[] = [];
    const out = text.replace(SLOT, (slot, raw: string, at: number) => {
        const name = raw.trim();
        const body = bodyFor(name);
        if (body === undefined || !body.trim()) {
            if (!missing.some(n => sameName(n, name))) missing.push(name);
            return slot;
        }
        const lineStart = text.lastIndexOf('\n', at - 1) + 1;
        const indent = (/^[ \t]*/.exec(text.slice(lineStart, at)) || [''])[0];
        return body.trim().split('\n').map((line, i) => (i === 0 ? line : indent + line)).join('\n');
    });
    return { text: out, missing };
}

/** The object called `name` in the endpoint's System (else one of that name with no System to match). */
export function findObject(objects: readonly BusinessObject[], name: string, systemId?: string): BusinessObject | undefined {
    const named = objects.filter(o => sameName(o.name, name));
    return named.find(o => o.systemId === systemId) || (systemId ? undefined : named[0]);
}

/** The object an endpoint sends: the first its body places, found in its System. */
export function objectOf(endpoint: Pick<APIEndpointConfig, 'body' | 'systemId'>, objects: readonly BusinessObject[]): BusinessObject | undefined {
    const [first] = objectsPlaced(endpoint.body);
    return first ? findObject(objects, first, endpoint.systemId) : undefined;
}

/** One of an object's variants; the default (the first) when `id` is not one of them. */
export function objectVariant(object: BusinessObject, id?: string): ObjectVariant {
    return object.variants.find(v => v.id === id) || object.variants[0];
}

/**
 * The endpoint as a run sends it: each object it places put in its slot, the variant picked (`variantId`) for
 * the object it sends (`objectOf`), the default for any other. Named "Endpoint · Variant" for History when a
 * variant other than the default is sent. An endpoint that places no object comes back as it is.
 */
export function runOfObject(endpoint: APIEndpointConfig, objects: readonly BusinessObject[], variantId?: string): { endpoint: APIEndpointConfig; missing: string[] } {
    const names = objectsPlaced(endpoint.body);
    if (!names.length) return { endpoint, missing: [] };
    const sent = objectOf(endpoint, objects);
    const chosen = (name: string): ObjectVariant | undefined => {
        const object = findObject(objects, name, endpoint.systemId);
        if (!object) return undefined;
        return object === sent ? objectVariant(object, variantId) : object.variants[0];
    };
    const body = placeObjects(endpoint.body || '', name => chosen(name)?.body);
    const withComments = endpoint.bodyWithComments
        ? placeObjects(endpoint.bodyWithComments, name => { const v = chosen(name); return v ? (v.bodyWithComments || v.body) : undefined; }).text
        : endpoint.bodyWithComments;
    const picked = sent ? objectVariant(sent, variantId) : undefined;
    const name = sent && picked && picked !== sent.variants[0] ? `${endpoint.name} · ${picked.name}` : endpoint.name;
    // (the template Run Batch reads: dataLoadingConfig.jsonTemplate, when it holds the body)
    const dlc = endpoint.dataLoadingConfig;
    const jsonTemplate = dlc && typeof dlc.jsonTemplate === 'string' && objectsPlaced(dlc.jsonTemplate).length
        ? placeObjects(dlc.jsonTemplate, n => chosen(n)?.body).text
        : undefined;
    return {
        endpoint: {
            ...endpoint,
            name,
            body: body.text,
            ...(withComments !== undefined ? { bodyWithComments: withComments } : {}),
            ...(jsonTemplate !== undefined && dlc ? { dataLoadingConfig: { ...dlc, jsonTemplate } } : {})
        },
        missing: body.missing
    };
}

/** A variant a run can pick: an endpoint's own, or (an endpoint that sends an object) the object's. */
export interface RunChoice {
    id: string;
    name: string;
    tags: string[];
}

/**
 * What a run of this endpoint picks from (dobermann#74). An endpoint that sends an object runs the object's
 * variants (James: "business objects is where the other variant should be"); any other, its own.
 */
export function runChoices(endpoint: APIEndpointConfig, objects: readonly BusinessObject[]): { object?: { id: string; name: string }; items: RunChoice[] } {
    const sent = objectOf(endpoint, objects);
    if (sent) return { object: { id: sent.id, name: sent.name }, items: sent.variants.map(v => ({ id: v.id, name: v.name, tags: v.tags || [] })) };
    return { items: variantsOf(endpoint).map(v => ({ id: v.id, name: v.name, tags: v.tags || [] })) };
}

/**
 * The endpoint as one run sends it: for an endpoint that sends an object, its envelope with the object's variant
 * `variantId` placed in it; for any other, its own variant `variantId` (and any object its body places, at its
 * default). `missing`: objects the body places that its System has none of: the run can't go.
 */
export function runOf(endpoint: APIEndpointConfig, objects: readonly BusinessObject[], variantId?: string): { endpoint: APIEndpointConfig; missing: string[] } {
    if (objectOf(endpoint, objects)) return runOfObject(endpoint, objects, variantId);
    return runOfObject(runOfVariant(endpoint, variantId), objects);
}

/** The words a run that can't go says, for objects its System has none of. */
export function missingObjectsMessage(missing: readonly string[]): string {
    const names = missing.map(n => `"${n}"`).join(', ');
    return `This endpoint places ${names}, but its System has no object of that name. Make it under Objects, or check the name.`;
}
