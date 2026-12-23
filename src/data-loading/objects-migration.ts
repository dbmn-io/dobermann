// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Moving endpoints to business objects (dobermann#74), by choice: never done to anyone who doesn't ask.
 *
 * `planMigration` reads a catalogue's endpoints and suggests, per System, the objects they send: each endpoint's
 * document is found in its body (the whole body, or inside the wrapper it is sent in: `{ "Data": [ … ] }`, a list
 * of one, a message's `data:BASE64`), documents of one kind become one object, and each different document one
 * of its variants (named after its endpoint, with its tags). An object the System already has is matched by name
 * or by its fields, and gets the new variants. Each endpoint's body becomes its wrapper with the object's slot,
 * and it keeps its own variant as the one it sends (`objectVariantId`).
 *
 * Nothing sent changes: the document is cut out of the body's text as written (comments, spacing and all), and
 * every endpoint is checked (`sendsTheSame`) by running it as a run would and reading both requests. One that
 * would differ is left as it is. `fold` is the further, optional step: endpoints on one System + method + URL
 * that now differ only in the variant they send become one endpoint.
 */
import { stripJsonCommentsSafe } from '../utils/json-comment-stripper';
import { objectSlot, objectsPlaced, runOfObject, type BusinessObject, type ObjectVariant } from './business-objects';
import type { APIEndpointConfig } from './zod-schemas';

// ---------------------------------------------------------------------------------------------------------------
// Where each value is in a body's text (JSON with comments)

interface Span {
    start: number;
    end: number;
    kind: 'object' | 'array' | 'string' | 'other';
    /** An object's members, in order. */
    members?: Array<{ key: string; value: Span }>;
    /** An array's items. */
    items?: Span[];
}

/** The body's values and where each is written; undefined when it isn't JSON (with comments). */
export function spansOf(text: string): Span | undefined {
    let i = 0;
    const n = text.length;
    const skip = (): void => {
        for (;;) {
            while (i < n && /\s/.test(text[i])) i++;
            if (text.startsWith('//', i)) { const e = text.indexOf('\n', i); i = e < 0 ? n : e + 1; continue; }
            if (text.startsWith('/*', i)) { const e = text.indexOf('*/', i + 2); if (e < 0) throw new Error('comment'); i = e + 2; continue; }
            return;
        }
    };
    const str = (): string => {
        const start = i;
        i++;
        while (i < n && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
        if (i >= n) throw new Error('string');
        i++;
        return JSON.parse(text.slice(start, i)) as string;
    };
    const value = (): Span => {
        skip();
        const start = i;
        const c = text[i];
        if (c === '{') {
            i++;
            const members: Array<{ key: string; value: Span }> = [];
            skip();
            if (text[i] === '}') { i++; return { start, end: i, kind: 'object', members }; }
            for (;;) {
                skip();
                if (text[i] !== '"') throw new Error('key');
                const key = str();
                skip();
                if (text[i] !== ':') throw new Error(':');
                i++;
                members.push({ key, value: value() });
                skip();
                if (text[i] === ',') { i++; skip(); if (text[i] === '}') { i++; break; } continue; }
                if (text[i] === '}') { i++; break; }
                throw new Error('object');
            }
            return { start, end: i, kind: 'object', members };
        }
        if (c === '[') {
            i++;
            const items: Span[] = [];
            skip();
            if (text[i] === ']') { i++; return { start, end: i, kind: 'array', items }; }
            for (;;) {
                items.push(value());
                skip();
                if (text[i] === ',') { i++; skip(); if (text[i] === ']') { i++; break; } continue; }
                if (text[i] === ']') { i++; break; }
                throw new Error('array');
            }
            return { start, end: i, kind: 'array', items };
        }
        if (c === '"') { str(); return { start, end: i, kind: 'string' }; }
        const m = /^(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(text.slice(i, i + 64));
        if (!m) throw new Error('value');
        i += m[0].length;
        return { start, end: i, kind: 'other' };
    };
    try {
        const root = value();
        skip();
        return i === n ? root : undefined;
    } catch {
        return undefined;
    }
}

/** Keys a list may be sent under, as a wrapper with other plain settings beside it (`StopOnFirstError`). */
const LIST_KEYS = new Set(['data', 'messages', 'orders', 'shipments', 'items', 'records']);

/**
 * The path to the document a body sends, inside its wrappers: a list of one, an object with only a list of one
 * (or a known list key beside plain settings), a message's `…:BASE64` value. [] when the whole body is it.
 */
export function documentPath(root: Span): Array<string | number> {
    const path: Array<string | number> = [];
    let at = root;
    for (let depth = 0; depth < 6; depth++) {
        if (at.kind === 'array' && at.items!.length === 1 && at.items![0].kind === 'object') {
            path.push(0); at = at.items![0]; continue;
        }
        if (at.kind === 'object') {
            const members = at.members!;
            const base64 = members.find(m => /:base64$/i.test(m.key) && m.value.kind === 'object');
            if (base64) { path.push(base64.key); at = base64.value; continue; }
            const lists = members.filter(m => m.value.kind === 'array' && m.value.items!.length === 1 && m.value.items![0].kind === 'object');
            const plain = members.every(m => m.value.kind === 'string' || m.value.kind === 'other' || lists.includes(m));
            if (lists.length === 1 && (members.length === 1 || (plain && LIST_KEYS.has(lists[0].key.toLowerCase())))) {
                path.push(lists[0].key, 0); at = lists[0].value.items![0]; continue;
            }
        }
        break;
    }
    return path;
}

function spanAt(root: Span, path: Array<string | number>): Span | undefined {
    let at: Span | undefined = root;
    for (const step of path) {
        if (!at) return undefined;
        at = typeof step === 'number' ? at.items?.[step] : at.members?.find(m => m.key === step)?.value;
    }
    return at;
}

/**
 * `text` with the value at `path` taken out: the wrapper with the slot in its place, and the document as an
 * object's variant holds it (its later lines without the indent of the line it starts on, which placing puts
 * back). Undefined when the path isn't there or the text can't be cut cleanly.
 */
export function cutDocument(text: string, path: Array<string | number>, name: string): { wrapper: string; document: string } | undefined {
    const root = spansOf(text);
    if (!root) return undefined;
    const span = spanAt(root, path);
    if (!span || span.kind !== 'object') return undefined;
    const lineStart = text.lastIndexOf('\n', span.start - 1) + 1;
    const indent = (/^[ \t]*/.exec(text.slice(lineStart, span.start)) || [''])[0];
    const lines = text.slice(span.start, span.end).split('\n');
    if (lines.slice(1).some(l => l.trim() && !l.startsWith(indent))) return undefined;
    const document = lines.map((l, i) => (i === 0 || !l.trim() ? l : l.slice(indent.length))).join('\n');
    return { wrapper: text.slice(0, span.start) + objectSlot(name) + text.slice(span.end), document };
}

// ---------------------------------------------------------------------------------------------------------------
// Naming and kinds

/** "purchaseOrder" → "Purchase order"; "PURCHASE_ORDER" → "Purchase order". */
export function humanName(word: string): string {
    const spaced = word
        .replace(/[_\-.]+/g, ' ')
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
        .trim()
        .toLowerCase();
    return spaced ? spaced[0].toUpperCase() + spaced.slice(1) : '';
}

const VERBS = new Set(['api', 'save', 'bulkimport', 'bulk', 'import', 'create', 'update', 'delete', 'remove', 'search', 'query', 'list',
    'get', 'find', 'post', 'put', 'v1', 'v2', 'v3', 'rest', 'services', 'service', 'functions', 'send', 'publish', 'batch']);

/** A query parameter that names the kind of message sent (`/send?messageType=PIX_XIN_Receipt`). */
const TYPE_PARAMS = /^(messagetype|message_type|type|entitytype|eventtype|doctype|documenttype)$/i;

/**
 * The thing a path is about: the kind of message its query names, else its last word that is not a verb
 * (`quickSearch` and `bulkImport` count as verbs), a version or a {parameter}.
 */
export function pathEntity(path: string): string {
    const [route, query] = String(path || '').split('?');
    for (const pair of (query || '').split('&')) {
        const [k, v] = pair.split('=');
        if (k && v && TYPE_PARAMS.test(k.trim()) && !/\{\{/.test(v)) return decodeURIComponent(v.trim());
    }
    const words = route.split('/').map(w => w.trim()).filter(w => w && !/^\{.*\}$/.test(w) && !/^:/.test(w));
    for (let i = words.length - 1; i >= 0; i--) {
        const w = words[i].toLowerCase();
        if (!VERBS.has(w) && !/(search|import|save|query)$/.test(w)) return words[i];
    }
    return '';
}

const SEARCH_KEYS = new Set(['query', 'template', 'filters', 'size', 'page', 'sort', 'viewname', 'fields', 'offset', 'limit']);

/** A search's body (Query, Size, Template, Filters…) or a path that searches. */
function isSearch(path: string, keys: string[]): boolean {
    if (/(^|\/)\w*(search|query|find)(\/|$|\?)/i.test(String(path).split('?')[0])) return true;
    const lower = keys.map(k => k.toLowerCase());
    return lower.length > 0 && lower.length <= 6 && lower.some(k => k === 'query' || k === 'template' || k === 'filters')
        && lower.every(k => SEARCH_KEYS.has(k) || k.endsWith('id'));
}

const squash = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** What a document is called: its key naming the entity (`PurchaseOrderId` → "Purchase order") when its path agrees, else its path's entity. */
function kindName(path: string, keys: string[]): string {
    const entity = pathEntity(path);
    const idKey = keys.find(k => /id$/i.test(k) && k.length > 2 && squash(k.slice(0, -2)) === squash(entity));
    const base = idKey ? humanName(idKey.slice(0, -2)) : humanName(entity);
    return isSearch(path, keys) ? `${base || 'Record'} search` : base;
}

function overlap(a: readonly string[], b: readonly string[]): number {
    const A = new Set(a.map(k => k.toLowerCase()));
    const B = new Set(b.map(k => k.toLowerCase()));
    if (!A.size || !B.size) return 0;
    let both = 0;
    for (const k of A) if (B.has(k)) both++;
    return both / (A.size + B.size - both);
}

function topKeys(documentText: string): string[] {
    try {
        const v = JSON.parse(stripJsonCommentsSafe(documentText)) as unknown;
        return v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v as object) : [];
    } catch {
        return [];
    }
}

// ---------------------------------------------------------------------------------------------------------------
// The plan

export interface PlannedVariant {
    id: string;
    name: string;
    body: string;
    bodyWithComments?: string;
    tags: string[];
    /** The endpoints whose document it is. */
    endpointIds: string[];
}

export interface PlannedObject {
    /** The object's id: an existing object's, or a new one's. */
    id: string;
    name: string;
    systemId: string;
    /** It is already in the System: these variants are added to it. */
    existing: boolean;
    variants: PlannedVariant[];
}

export interface PlannedEndpoint {
    id: string;
    name: string;
    objectId: string;
    variantId: string;
    /** Its body (and its body with comments) as the wrapper with the slot. */
    body?: string;
    bodyWithComments?: string;
}

export interface MigrationPlan {
    objects: PlannedObject[];
    endpoints: PlannedEndpoint[];
    /** Endpoints left as they are, and why (no System, no body, one of a kind, would send differently…). */
    left: Array<{ id: string; name: string; reason: string }>;
}

export interface PlanOptions {
    /** New ids (objects and variants); a counter by default, for tests. */
    newId?: (kind: 'object' | 'variant') => string;
    /** A kind sent by only one endpoint is suggested too (default: not: an object is for what's sent more than once). */
    single?: boolean;
}

interface Found {
    endpoint: APIEndpointConfig;
    systemId: string;
    kind: string;
    keys: string[];
    body?: { wrapper: string; document: string };
    withComments?: { wrapper: string; document: string };
}

/** The document an endpoint sends, cut from its body (and its body with comments), or why it can't be. */
function findDocument(endpoint: APIEndpointConfig): Found | string {
    if (endpoint.systemId === undefined || !String(endpoint.systemId).trim()) return 'It has no System: give it one, and it can be moved.';
    const text = endpoint.body || '';
    const commented = endpoint.bodyWithComments || '';
    if (!text.trim() && !commented.trim()) return 'It sends no body.';
    if (objectsPlaced(text).length || objectsPlaced(commented).length) return 'It already sends an object.';
    const read = spansOf(commented.trim() ? commented : text);
    if (!read) return 'Its body is not JSON.';
    const path = documentPath(read);
    const slotName = '\u0000';
    const body = text.trim() ? cutDocument(text, path, slotName) : undefined;
    const withComments = commented.trim() ? cutDocument(commented, path, slotName) : undefined;
    if ((text.trim() && !body) || (commented.trim() && !withComments)) return 'Its document could not be cut out as written.';
    const keys = topKeys((withComments || body)!.document);
    if (!keys.length) return 'It sends an empty document.';
    return { endpoint, systemId: String(endpoint.systemId), kind: kindName(endpoint.path || '', keys), keys, body, withComments };
}

/** The endpoint with its slot named `name`. */
const named = (cut: { wrapper: string } | undefined, name: string): string | undefined => cut?.wrapper.replace(objectSlot('\u0000'), objectSlot(name));

/**
 * The objects a catalogue's endpoints could send, and each endpoint's wrapper: a suggestion, applied only by
 * `applyMigration` for the objects the person keeps.
 */
export function planMigration(endpoints: readonly APIEndpointConfig[], objects: readonly BusinessObject[], options: PlanOptions = {}): MigrationPlan {
    let count = 0;
    const newId = options.newId || ((kind: 'object' | 'variant') => `${kind}_${++count}`);
    const left: MigrationPlan['left'] = [];
    const found: Found[] = [];
    for (const endpoint of endpoints) {
        const f = findDocument(endpoint);
        if (typeof f === 'string') left.push({ id: endpoint.id, name: endpoint.name, reason: f });
        else found.push(f);
    }

    // documents of one kind, per System: by name, then by their fields against the System's objects and each other
    const groups: Group[] = [];
    for (const f of found) {
        const own = objects.filter(o => o.systemId === f.systemId);
        // (an object of its name; else, with nothing naming it, or one written much the same, by its fields)
        const existing = own.find(o => squash(o.name) === squash(f.kind))
            || own.find(o => overlap(topKeys(o.variants[0]?.body || ''), f.keys) >= (f.kind ? 0.8 : 0.6));
        let group = groups.find(g => g.systemId === f.systemId && (existing ? g.existing === existing : (!g.existing && squash(g.name) === squash(f.kind))));
        if (!group && !existing && !f.kind) {
            group = groups.find(g => g.systemId === f.systemId && !g.existing && overlap(g.keys, f.keys) >= 0.6);
        }
        if (!group) {
            group = { systemId: f.systemId, name: existing ? existing.name : (f.kind || humanName(f.endpoint.name)), keys: [], existing, members: [] };
            groups.push(group);
        }
        group.members.push(f);
        group.keys = Array.from(new Set([...group.keys, ...f.keys]));
    }

    const planned: PlannedObject[] = [];
    const moved: PlannedEndpoint[] = [];
    for (const g of groups) {
        if (!g.existing && g.members.length < 2 && !options.single) {
            for (const m of g.members) left.push({ id: m.endpoint.id, name: m.endpoint.name, reason: 'The only endpoint that sends its kind of document.' });
            continue;
        }
        planGroup(g, objects, planned, moved, newId);
    }
    const plan: MigrationPlan = { objects: planned, endpoints: moved, left };
    return checked(plan, endpoints, objects);
}

type Group = { systemId: string; name: string; keys: string[]; existing?: BusinessObject; members: Found[] };

/** One group's object (made, or one the System has with its new variants) and its endpoints' wrappers. */
function planGroup(g: Group, objects: readonly BusinessObject[], planned: PlannedObject[], moved: PlannedEndpoint[], newId: (kind: 'object' | 'variant') => string): PlannedObject {
    // (a new object's name kept clear of the System's others)
    let name = g.name;
    if (!g.existing) {
        const taken = (n: string) => objects.some(o => o.systemId === g.systemId && squash(o.name) === squash(n))
            || planned.some(p => p.systemId === g.systemId && squash(p.name) === squash(n));
        for (let k = 2; taken(name); k++) name = `${g.name} ${k}`;
    }
    const object: PlannedObject = { id: g.existing ? g.existing.id : newId('object'), name, systemId: g.systemId, existing: Boolean(g.existing), variants: [] };
    const names = new Set((g.existing?.variants || []).map(v => v.name.toLowerCase()));
    for (const m of g.members) {
        const body = m.body?.document;
        const withComments = m.withComments?.document;
        const sameAs = (v: { body: string; bodyWithComments?: string }) =>
            v.body === (body ?? withComments ?? '') && (v.bodyWithComments ?? undefined) === (withComments !== undefined && withComments !== body ? withComments : undefined);
        const tags = (m.endpoint.tags || []).map(t => t.trim()).filter(Boolean);
        const had = g.existing?.variants.find(sameAs);
        let variant: PlannedVariant | undefined = object.variants.find(sameAs);
        if (had) {
            variant = object.variants.find(v => v.id === had.id);
            if (!variant) {
                variant = { id: had.id, name: had.name, body: had.body, bodyWithComments: had.bodyWithComments, tags: [...(had.tags || [])], endpointIds: [] };
                object.variants.push(variant);
            }
        }
        if (!variant) {
            let vname = m.endpoint.name.trim() || 'Variant';
            const stem = vname;
            for (let k = 2; names.has(vname.toLowerCase()); k++) vname = `${stem} ${k}`;
            names.add(vname.toLowerCase());
            variant = {
                id: newId('variant'),
                name: vname,
                body: body ?? withComments ?? '',
                ...(withComments !== undefined && withComments !== body ? { bodyWithComments: withComments } : {}),
                tags: [],
                endpointIds: []
            };
            object.variants.push(variant);
        }
        variant.endpointIds.push(m.endpoint.id);
        for (const t of tags) if (!variant.tags.includes(t)) variant.tags.push(t);
        moved.push({
            id: m.endpoint.id,
            name: m.endpoint.name,
            objectId: object.id,
            variantId: variant.id,
            ...(m.body ? { body: named(m.body, name) } : {}),
            ...(m.withComments ? { bodyWithComments: named(m.withComments, name) } : {})
        });
    }
    planned.push(object);
    return object;
}

/** The plan with any endpoint that would send differently left out (and an object left with none, dropped). */
function checked(plan: MigrationPlan, endpoints: readonly APIEndpointConfig[], objects: readonly BusinessObject[]): MigrationPlan {
    const after = applyMigration(plan, endpoints, objects);
    const wrong = new Set<string>();
    for (const p of plan.endpoints) {
        const before = endpoints.find(e => e.id === p.id)!;
        const now = after.endpoints.find(e => e.id === p.id)!;
        if (!sendsTheSame(before, now, after.objects)) wrong.add(p.id);
    }
    if (!wrong.size) return plan;
    const endpointsLeft = plan.endpoints.filter(p => !wrong.has(p.id));
    const objectsLeft = plan.objects
        .map(o => ({ ...o, variants: o.variants.map(v => ({ ...v, endpointIds: v.endpointIds.filter(id => !wrong.has(id)) })).filter(v => v.endpointIds.length || o.existing) }))
        .filter(o => o.variants.some(v => v.endpointIds.length));
    return {
        objects: objectsLeft,
        endpoints: endpointsLeft.filter(p => objectsLeft.some(o => o.id === p.objectId)),
        left: [...plan.left, ...plan.endpoints.filter(p => wrong.has(p.id)).map(p => ({ id: p.id, name: p.name, reason: 'Moved, it would not send exactly what it sends now.' }))]
    };
}

/** What a run of the endpoint sends, read as JSON (comments dropped): both bodies, and the one with comments. */
function sent(endpoint: APIEndpointConfig, objects: readonly BusinessObject[]): { body: unknown; withComments: unknown } | undefined {
    const run = objectsPlaced(endpoint.body).length || objectsPlaced(endpoint.bodyWithComments).length
        ? runOfObject(endpoint, objects, endpoint.objectVariantId)
        : { endpoint, missing: [] };
    if (run.missing.length) return undefined;
    const read = (t: string | undefined) => { try { return t && t.trim() ? JSON.parse(stripJsonCommentsSafe(t)) as unknown : null; } catch { return Symbol('unreadable'); } };
    return { body: read(run.endpoint.body), withComments: read(run.endpoint.bodyWithComments) };
}

/** A run of `after` (with `objects`) sends what a run of `before` does. */
export function sendsTheSame(before: APIEndpointConfig, after: APIEndpointConfig, objects: readonly BusinessObject[]): boolean {
    const a = sent(before, []);
    const b = sent(after, objects);
    return Boolean(a && b) && JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The catalogue with the plan done: the objects made or given their new variants, the endpoints' bodies now
 * their wrappers, each sending its own variant. `keep`: the objects to do (by id; all when not given).
 */
export function applyMigration(plan: MigrationPlan, endpoints: readonly APIEndpointConfig[], objects: readonly BusinessObject[], keep?: ReadonlySet<string>): { endpoints: APIEndpointConfig[]; objects: BusinessObject[] } {
    const doing = plan.objects.filter(o => !keep || keep.has(o.id));
    const now = new Date().toISOString();
    const variantOf = (v: PlannedVariant): ObjectVariant => ({
        id: v.id,
        name: v.name,
        body: v.body,
        ...(v.bodyWithComments !== undefined ? { bodyWithComments: v.bodyWithComments } : {}),
        ...(v.tags.length ? { tags: v.tags } : {})
    });
    const nextObjects = objects.map(o => {
        const p = doing.find(d => d.existing && d.id === o.id);
        if (!p) return o;
        const variants = o.variants.map(v => {
            const q = p.variants.find(x => x.id === v.id);
            return q ? { ...v, ...(q.tags.length ? { tags: q.tags } : {}) } : v;
        });
        for (const v of p.variants) if (!variants.some(x => x.id === v.id)) variants.push(variantOf(v));
        return { ...o, variants, updatedAt: now };
    });
    for (const p of doing.filter(d => !d.existing)) {
        nextObjects.push({ id: p.id, name: p.name, systemId: p.systemId, variants: p.variants.map(variantOf), createdAt: now, updatedAt: now });
    }
    const nextEndpoints = endpoints.map(e => {
        const p = plan.endpoints.find(x => x.id === e.id && doing.some(d => d.id === x.objectId));
        if (!p) return e;
        const out: APIEndpointConfig = { ...e, objectVariantId: p.variantId };
        if (p.body !== undefined) out.body = p.body;
        if (p.bodyWithComments !== undefined) out.bodyWithComments = p.bodyWithComments;
        // (Run Batch's saved copy of the template, when it is the body, follows it)
        const dlc = e.dataLoadingConfig;
        if (dlc && typeof dlc.jsonTemplate === 'string' && p.body !== undefined && (dlc.jsonTemplate === e.body || dlc.jsonTemplate === e.bodyWithComments)) {
            out.dataLoadingConfig = { ...dlc, jsonTemplate: dlc.jsonTemplate === e.body ? p.body : (p.bodyWithComments ?? p.body) };
        }
        // (the old one-body list: what the body now is)
        if (Array.isArray(e.flavours) && e.flavours.length === 1) {
            out.flavours = [{ ...e.flavours[0], body: out.body, bodyWithComments: out.bodyWithComments }];
        }
        return out;
    });
    return { endpoints: nextEndpoints, objects: nextObjects };
}

// ---------------------------------------------------------------------------------------------------------------
// Folding: endpoints that now differ only in the variant they send

/**
 * What two endpoints on one URL must share to become one: what goes out, apart from the variant (2026-12-22, James
 * expected Objectify to leave one endpoint; requiring every setting to match folded 36 of 180 in his catalogue). Run
 * Batch's settings (mappings, error handling, arrays, checks) and response rules are the kept endpoint's from then on.
 */
const SENT: ReadonlyArray<[string, string]> = [
    ['method', 'method'], ['path', 'URL'], ['systemId', 'System'], ['body', 'wrapper around the object'],
    ['headers', 'headers'], ['queryParams', 'query parameters'], ['useEnvironmentHeaders', 'environment headers'], ['environmentHeadersOff', 'environment headers turned off'], ['autoHeaderConfig', 'automatic headers']
];
function sentParts(e: APIEndpointConfig): Record<string, string> {
    const r = e as unknown as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k] of SENT) {
        // (exactly as written: a path's capitals and a trailing slash are part of what is sent)
        const v = k === 'method' ? String(r.method || '').toUpperCase() : k === 'path' ? String(r.path || '').trim()
            : k === 'systemId' ? String(r.systemId || '') : k === 'body' ? String(r.body || r.bodyWithComments || '').replace(/\s+/g, ' ').trim()
            : JSON.stringify(r[k] ?? (k === 'headers' || k === 'queryParams' ? {} : null));
        out[k] = v;
    }
    return out;
}
function setup(e: APIEndpointConfig): string {
    return JSON.stringify(sentParts(e));
}
/** Why an endpoint on the same URL can't be one with another: the first thing they send differently. */
export function whyApart(a: APIEndpointConfig, b: APIEndpointConfig): string | undefined {
    const x = sentParts(a), y = sentParts(b);
    const diff = SENT.find(([k]) => x[k] !== y[k]);
    return diff ? `It sends different ${diff[1]}.` : undefined;
}

export interface FoldGroup {
    /** The endpoint kept (the first by name). */
    keep: { id: string; name: string };
    /** The endpoints it stands for from now on: their variants are on its object. */
    remove: Array<{ id: string; name: string }>;
}

/** Endpoints sending one object through one wrapper, alike in all else: each group could be one endpoint. */
export function foldGroups(endpoints: readonly APIEndpointConfig[]): FoldGroup[] {
    const by = new Map<string, APIEndpointConfig[]>();
    for (const e of endpoints) {
        if (!objectsPlaced(e.body).length && !objectsPlaced(e.bodyWithComments).length) continue;
        const key = setup(e);
        by.set(key, [...(by.get(key) || []), e]);
    }
    const groups: FoldGroup[] = [];
    for (const list of by.values()) {
        if (list.length < 2) continue;
        const sorted = [...list].sort((a, b) => a.name.localeCompare(b.name));
        groups.push({ keep: { id: sorted[0].id, name: sorted[0].name }, remove: sorted.slice(1).map(e => ({ id: e.id, name: e.name })) });
    }
    return groups;
}

/** The endpoints with the chosen groups folded: the kept one named for its object when they had different names. */
export function applyFold(endpoints: readonly APIEndpointConfig[], groups: readonly FoldGroup[]): APIEndpointConfig[] {
    const gone = new Set(groups.flatMap(g => g.remove.map(r => r.id)));
    return endpoints.filter(e => !gone.has(e.id)).map(e => {
        const g = groups.find(x => x.keep.id === e.id);
        if (!g) return e;
        const tags = Array.from(new Set([e, ...g.remove.map(r => endpoints.find(x => x.id === r.id)!)].flatMap(x => x.tags || [])));
        return { ...e, ...(tags.length ? { tags } : {}) };
    });
}

// ---------------------------------------------------------------------------------------------------------------
// Endpoints with no System: which it most likely is (objects belong to a System)

/** The first word of a path (its service: `/receiving/api/…` → receiving). */
const service = (path: string): string => (String(path || '').split('?')[0].split('/').find(w => w.trim()) || '').toLowerCase();
const route = (path: string): string => String(path || '').split('?')[0].trim().replace(/\/+$/, '').toLowerCase();

/**
 * For each endpoint with no System, the Systems its URL is used under elsewhere: the same URL first, then the
 * same service. `systemId` when there is only one, for the screen to fill in; the person chooses otherwise.
 */
export function suggestSystems(endpoints: readonly APIEndpointConfig[]): Map<string, { systemId?: string; candidates: string[] }> {
    const withSystem = endpoints.filter(e => e.systemId && String(e.systemId).trim());
    const out = new Map<string, { systemId?: string; candidates: string[] }>();
    for (const e of endpoints) {
        if (e.systemId && String(e.systemId).trim()) continue;
        const byRoute = Array.from(new Set(withSystem.filter(x => route(x.path) === route(e.path)).map(x => String(x.systemId))));
        const byService = byRoute.length ? byRoute : Array.from(new Set(withSystem.filter(x => service(x.path) && service(x.path) === service(e.path)).map(x => String(x.systemId))));
        out.set(e.id, { ...(byService.length === 1 ? { systemId: byService[0] } : {}), candidates: byService });
    }
    return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Make an object from part of a body (the endpoint editor's right-click)

/** The path to the innermost JSON object around `offset` in `text`; undefined when it is in none (or not JSON). */
export function objectPathAt(text: string, offset: number): Array<string | number> | undefined {
    const root = spansOf(text);
    if (!root) return undefined;
    let best: Array<string | number> | undefined;
    const walk = (span: Span, path: Array<string | number>): void => {
        if (offset < span.start || offset > span.end) return;
        if (span.kind === 'object') best = path;
        span.members?.forEach(m => walk(m.value, [...path, m.key]));
        span.items?.forEach((s, i) => walk(s, [...path, i]));
    };
    walk(root, []);
    return best;
}

/** What a document cut from a body is likely called, from its endpoint's path and its fields. */
export function suggestName(path: string, documentText: string): string {
    return kindName(path, topKeys(documentText));
}

/**
 * The System's objects most like a document: by name (its path's kind), then by the fields they share. `alike` is
 * the share of their fields in common (0 to 1); only those at least `least` alike, best first.
 */
export function similarObjects(documentText: string, path: string, objects: readonly BusinessObject[], least = 0.4): Array<{ object: BusinessObject; alike: number; byName: boolean }> {
    const keys = topKeys(documentText);
    const name = kindName(path, keys);
    return objects
        .map(object => ({ object, alike: overlap(keys, topKeys(object.variants[0]?.body || '')), byName: Boolean(name) && squash(object.name) === squash(name) }))
        .filter(x => x.byName || x.alike >= least)
        .sort((a, b) => Number(b.byName) - Number(a.byName) || b.alike - a.alike);
}

// ---------------------------------------------------------------------------------------------------------------
// Objectify (James, 2026-12-21): from one endpoint. Its document becomes an object (one the System has, or a new
// one), other endpoints that send the same kind become its variants, and those on its own URL can become it.

/** The endpoint to start from: its System, its document's fields, the name suggested, the System's look-alikes. */
export function objectifyStart(start: APIEndpointConfig, objects: readonly BusinessObject[]):
    | { ok: false; reason: string }
    | { ok: true; systemId: string; fields: string[]; name: string; objects: Array<{ id: string; name: string; variants: number; alike: number; byName: boolean }> } {
    const f = findDocument(start);
    if (typeof f === 'string') return { ok: false, reason: f };
    const document = (f.withComments || f.body)!.document;
    const own = objects.filter(o => o.systemId === f.systemId);
    const name = f.kind || humanName(start.name);
    return {
        ok: true,
        systemId: f.systemId,
        fields: f.keys,
        name,
        objects: similarObjects(document, start.path || '', own, 0.5).map(x => ({ id: x.object.id, name: x.object.name, variants: x.object.variants.length, alike: x.alike, byName: x.byName }))
    };
}

/** An endpoint that could join: on the start's own URL (method and path as written), or sending the same kind. */
export interface ObjectifyCandidate { id: string; name: string; method: string; path: string; sameUrl: boolean; alike: number }

const urlOf = (e: APIEndpointConfig): string => `${(e.method || '').toUpperCase()} ${(e.path || '').trim()}`;

/**
 * The other endpoints of the start's System that send a document like it (`keys`: the object's fields, or the start's):
 * those on the same URL first, then the most alike. One that already sends an object, or sends none, isn't offered.
 */
export function objectifyCandidates(start: APIEndpointConfig, endpoints: readonly APIEndpointConfig[], keys: readonly string[]): ObjectifyCandidate[] {
    const out: ObjectifyCandidate[] = [];
    for (const e of endpoints) {
        if (e.id === start.id || (e.systemId || '') !== (start.systemId || '')) continue;
        const f = findDocument(e);
        if (typeof f === 'string') continue;
        const sameUrl = urlOf(e) === urlOf(start);
        const alike = overlap([...keys], f.keys);
        if (sameUrl || alike >= 0.6) out.push({ id: e.id, name: e.name, method: (e.method || '').toUpperCase(), path: e.path || '', sameUrl, alike });
    }
    return out.sort((a, b) => Number(b.sameUrl) - Number(a.sameUrl) || b.alike - a.alike || a.name.localeCompare(b.name));
}

export interface ObjectifyChoice {
    startId: string;
    /** The other endpoints to join (the start always does). */
    endpointIds: readonly string[];
    /** An object of the System's, or a new one's name. */
    target: { objectId: string } | { name: string };
    /** Names for new variants, by the first endpoint whose document each is. */
    names?: Readonly<Record<string, string>>;
    newId?: (kind: 'object' | 'variant') => string;
}

/**
 * The plan for one Objectify: the object and its variants, each endpoint's wrapper (checked to send what it sends now,
 * else left), and `fold`: the endpoints joined on the start's URL that can now be the start (they differ only in their
 * variant). `after`: the catalogue with the plan done, before any fold.
 */
export function planObjectify(endpoints: readonly APIEndpointConfig[], objects: readonly BusinessObject[], choice: ObjectifyChoice):
    { plan: MigrationPlan; fold: FoldGroup | null; apart: Array<{ id: string; name: string; reason: string }>; after: { endpoints: APIEndpointConfig[]; objects: BusinessObject[] } } {
    let count = 0;
    const newId = choice.newId || ((kind: 'object' | 'variant') => `${kind}_${++count}`);
    const start = endpoints.find(e => e.id === choice.startId);
    const empty = { plan: { objects: [], endpoints: [], left: [] } as MigrationPlan, fold: null, apart: [], after: { endpoints: [...endpoints], objects: [...objects] } };
    if (!start) return empty;
    const ids = [start.id, ...choice.endpointIds.filter(id => id !== start.id)];
    const left: MigrationPlan['left'] = [];
    const found: Found[] = [];
    for (const id of ids) {
        const e = endpoints.find(x => x.id === id);
        if (!e) continue;
        const f = findDocument(e);
        if (typeof f === 'string') left.push({ id: e.id, name: e.name, reason: f });
        else if (f.systemId !== String(start.systemId)) left.push({ id: e.id, name: e.name, reason: 'It is on another System.' });
        else found.push(f);
    }
    if (!found.length || found[0].endpoint.id !== start.id) return { ...empty, plan: { ...empty.plan, left } };
    const existing = 'objectId' in choice.target ? objects.find(o => o.id === (choice.target as { objectId: string }).objectId && o.systemId === found[0].systemId) : undefined;
    const name = existing ? existing.name : ('name' in choice.target && choice.target.name.trim() ? choice.target.name.trim() : (found[0].kind || humanName(start.name)));
    const group: Group = { systemId: found[0].systemId, name, keys: Array.from(new Set(found.flatMap(f => f.keys))), existing, members: found };
    const planned: PlannedObject[] = [];
    const moved: PlannedEndpoint[] = [];
    const object = planGroup(group, objects, planned, moved, newId);
    // (a new variant's name, as chosen: kept clear of the object's others)
    const taken = new Set((existing?.variants || []).map(v => v.name.toLowerCase()));
    for (const v of object.variants) {
        const isNew = !existing?.variants.some(x => x.id === v.id);
        const wanted = isNew ? (choice.names?.[v.endpointIds[0]] || '').trim() : '';
        if (wanted && !taken.has(wanted.toLowerCase())) v.name = wanted;
        taken.add(v.name.toLowerCase());
    }
    const plan = checked({ objects: planned, endpoints: moved, left }, endpoints, objects);
    const after = applyMigration(plan, endpoints, objects);
    const startAfter = after.endpoints.find(e => e.id === start.id);
    const movedIds = new Set(plan.endpoints.map(p => p.id));
    const sameUrl = startAfter && movedIds.has(start.id)
        ? after.endpoints.filter(e => e.id !== start.id && movedIds.has(e.id)
            && (e.method || '').toUpperCase() === (startAfter.method || '').toUpperCase() && (e.path || '').trim() === (startAfter.path || '').trim())
        : [];
    const fold = sameUrl.filter(e => setup(e) === setup(startAfter!)).map(e => ({ id: e.id, name: e.name }));
    // (on its URL but kept: said, so it isn't a surprise that they stay)
    const apart = sameUrl.filter(e => !fold.some(f => f.id === e.id)).map(e => ({ id: e.id, name: e.name, reason: whyApart(startAfter!, e) || '' }));
    return { plan, fold: fold.length ? { keep: { id: start.id, name: start.name }, remove: fold } : null, apart, after };
}

/** A document's top-level fields (a variant's body, or the one cut from an endpoint): for showing what differs. */
export function documentFields(text: string): string[] {
    return topKeys(text);
}
