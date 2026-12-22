// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * What a Run Batch sends, chosen as the person sees it (dobermann#74, James 2026-12-21): the object first, then its
 * variant; the endpoint it goes in by is chosen at Review ("Send by"). Pure: the screen asks for the menu and draws it.
 *
 *   objectRunMenu(endpoint, endpoints, objects)   the objects in the endpoint's System that some endpoint sends, each
 *                                                  with its variants (their fields) and the endpoints that send it
 *   variantFields(body)                            the fields a variant takes: the names of its template variables
 *   fileFit(columns, fields)                       how many of a variant's fields the file's columns fill, and which not
 */
import { endpointInputVariables } from '../services/chain/endpoint-input-variables';
import { objectOf, objectsPlaced, findObject, objectVariant, type BusinessObject } from './business-objects';
import type { APIEndpointConfig } from './zod-schemas';

export interface MenuVariant { id: string; name: string; tags: string[]; fields: string[] }
/** An endpoint that sends an object; `list`: it sends a list of them in one request (`["{{object: …}}"]`), else one each. */
export interface MenuSender { id: string; name: string; method: string; path: string; list: boolean }
export interface MenuObject { id: string; name: string; variants: MenuVariant[]; senders: MenuSender[] }

export interface ObjectRunMenu {
    objects: MenuObject[];
    /** The object the endpoint sends, and the variant this run starts on. */
    objectId?: string;
    variantId?: string;
}

/** The fields a variant takes: its template variables, A8 and ENV left out (they fill themselves). */
export function variantFields(body: string | undefined): string[] {
    return endpointInputVariables({ body: body || '' } as APIEndpointConfig).map(v => v.name);
}

/** Whether a body sends its object as a list: `["{{object: …}}"]`. */
const sendsList = (body: string | undefined): boolean => /\[\s*"\{\{\s*object\s*:/i.test(body || '');

/** The endpoints that send an object: their body places it, in the object's System. */
export function sendersOf(object: BusinessObject, endpoints: readonly APIEndpointConfig[]): MenuSender[] {
    return endpoints
        .filter(e => e.id && e.systemId === object.systemId && objectsPlaced(e.body).some(n => findObject([object], n, e.systemId)))
        .map(e => ({ id: e.id!, name: e.name || e.path || e.id!, method: (e.method || 'POST').toUpperCase(), path: e.path || '', list: sendsList(e.body) }))
        .sort((a, b) => a.name.localeCompare(b.name));
}

export function objectRunMenu(
    endpoint: Pick<APIEndpointConfig, 'body' | 'systemId' | 'objectVariantId'>,
    endpoints: readonly APIEndpointConfig[],
    objects: readonly BusinessObject[],
    variantId?: string
): ObjectRunMenu {
    const sent = objectOf(endpoint, objects);
    if (!sent) return { objects: [] };
    const menu = objects
        .filter(o => o.systemId === sent.systemId)
        .map(o => ({
            id: o.id,
            name: o.name,
            variants: o.variants.map(v => ({ id: v.id, name: v.name, tags: v.tags || [], fields: variantFields(v.body) })),
            senders: sendersOf(o, endpoints)
        }))
        // (an object nothing sends can't be run from here)
        .filter(o => o.senders.length || o.id === sent.id)
        .sort((a, b) => a.name.localeCompare(b.name));
    return { objects: menu, objectId: sent.id, variantId: objectVariant(sent, variantId ?? endpoint.objectVariantId).id };
}

/** Run Batch's own loose match (data-transformer: a name ignoring case and punctuation). */
const loose = (s: string): string => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

export interface Fit { have: number; of: number; missing: string[] }

export function fileFit(columns: readonly string[], fields: readonly string[]): Fit {
    const names = new Set(columns.map(loose));
    const missing = fields.filter(f => !names.has(loose(f)));
    return { have: fields.length - missing.length, of: fields.length, missing };
}

/**
 * The endpoint a run of `object` goes by when it is picked from another endpoint's run: the one sending it most like
 * the current one (the same method, and a list where the current sends a list), else the first by name. Review's
 * Send by changes it.
 */
export function pickSender(current: Pick<APIEndpointConfig, 'body' | 'method'>, object: BusinessObject, endpoints: readonly APIEndpointConfig[]): string | undefined {
    const senders = sendersOf(object, endpoints);
    const score = (s: MenuSender): number =>
        (s.method === (current.method || 'POST').toUpperCase() ? 2 : 0) + (s.list === sendsList(current.body) ? 1 : 0);
    let best: MenuSender | undefined;
    for (const s of senders) if (!best || score(s) > score(best)) best = s;
    return best?.id;
}
