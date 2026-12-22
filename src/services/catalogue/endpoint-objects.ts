// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The business object each endpoint's path names, for the Hub's Endpoints list: grouped by tag, an
 * endpoint with no tag is listed under its object, so `/purchaseOrder`, `/purchaseOrder/save`,
 * `/purchaseOrder/search` and `/purchaseOrder/{{pk}}` are one group, "Purchase order".
 *
 * The object is found, and whatever comes after it in the path is left out:
 *  1. The path stops at its first variable or id: `/inventory/{{pk}}/lines` is `/inventory`.
 *     (Variables it starts with, `/{{ENV:region}}/orders`, are skipped.)
 *  2. `…/api/<component>/<object>/…`, the common shape: the object is the second part after `api`,
 *     whatever follows (`/dcinventory/api/dcinventory/inventory/absoluteAdjustInventory` is "Inventory").
 *  3. Otherwise action words at the end go (`/orders/search`, `/location/bulkImport`).
 *  4. Then, across the catalogue: a path that carries on from another endpoint's object belongs to
 *     that object (`/dc/inventory/black` beside `/dc/inventory` is "Inventory").
 */

/** Words that end a path as an action on the object before them (a camel-case part counts by its first word: bulkImport). */
const ACTIONS = new Set([
    'save', 'saveall', 'create', 'add', 'new', 'insert', 'update', 'edit', 'modify', 'patch', 'upsert', 'delete', 'remove',
    'list', 'search', 'get', 'find', 'query', 'lookup', 'count', 'all', 'bulk', 'batch', 'import', 'export', 'upload',
    'download', 'publish', 'send', 'submit', 'approve', 'reject', 'cancel', 'close', 'open', 'lock', 'unlock', 'validate',
    'process', 'run', 'execute', 'sync', 'adjust', 'move', 'assign', 'release', 'complete', 'confirm'
]);
/** Parts that are never the object themselves, so nothing gathers under them. */
const GENERIC = /^(api|rest|services?|v\d+)$/i;

const isVariable = (part: string): boolean => /\{.*\}/.test(part) || part.startsWith(':');
const isId = (part: string): boolean => /^\d+$/.test(part) || /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(part);
const firstWord = (part: string): string => (part.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[\s\-_.]+/)[0] || '').toLowerCase();

/** The parts of a path up to and including its object (steps 1 to 3). */
export function objectPath(path: string | undefined): string[] {
    let parts = String(path || '').split('?')[0].replace(/^[a-z]+:\/\/[^/]+/i, '').split('/').map(p => p.trim()).filter(Boolean);
    while (parts.length && isVariable(parts[0])) parts.shift();
    const stop = parts.findIndex(p => isVariable(p) || isId(p));
    if (stop !== -1) parts = parts.slice(0, stop);
    const api = parts.findIndex(p => p.toLowerCase() === 'api');
    // (…/api/<object>/save has no component: its last part is the action, not the object)
    if (api !== -1 && parts.length > api + 2 && !ACTIONS.has(firstWord(parts[api + 2]))) return parts.slice(0, api + 3);
    while (parts.length > 1 && ACTIONS.has(firstWord(parts[parts.length - 1]))) parts.pop();
    return parts;
}

function heading(part: string): string {
    const words = part.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[-_.:]+/g, ' ').trim().toLowerCase();
    return words ? words.charAt(0).toUpperCase() + words.slice(1) : '';
}

/** Each endpoint's object, as a heading, by endpoint id ('' when its path names nothing). */
export function endpointObjectNames(endpoints: Array<{ id: string; path?: string }>): Record<string, string> {
    const paths = endpoints.map(e => objectPath(e.path));
    const key = (parts: string[]) => parts.join('/').toLowerCase();
    const known = new Set(paths.filter(p => p.length && !GENERIC.test(p[p.length - 1])).map(key));
    const names: Record<string, string> = {};
    endpoints.forEach((e, i) => {
        let parts = paths[i];
        // (step 4) the shortest object of another endpoint that this path carries on from
        for (let n = 1; n < parts.length; n++) {
            if (known.has(key(parts.slice(0, n)))) { parts = parts.slice(0, n); break; }
        }
        names[e.id] = heading(parts[parts.length - 1] || '');
    });
    return names;
}
