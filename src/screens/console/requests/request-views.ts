// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The Requests tab's Views (#468, host side; messages agreed with the design system 2026-11-24):
 * which of a request's columns show, and in what order, saved under a name. Kept beside the data
 * tabs' Views of the same endpoint (console-views-store.ts, saveRequestViews), so they are shared
 * the same way and travel with the endpoint's export. "All columns" is built in: always first,
 * never saved over or deleted.
 */

export interface RequestsView {
    id: string;
    name: string;
    columns: Array<{ id: string; hidden?: boolean }>;
    order: string[];
    builtIn?: true;
}

export interface RequestViewsStore {
    loadRequestViews(endpointId: string): Promise<unknown[]>;
    saveRequestViews(endpointId: string, views: unknown[]): Promise<void>;
    loadRequestSearches(endpointId: string): Promise<unknown[]>;
    saveRequestSearches(endpointId: string, searches: unknown[]): Promise<void>;
    loadRequestAdded(endpointId: string): Promise<unknown[]>;
    saveRequestAdded(endpointId: string, added: unknown[]): Promise<void>;
    loadRequestLayout(endpointId: string): Promise<unknown>;
    saveRequestLayout(endpointId: string, layout: unknown): Promise<void>;
}

/**
 * A header or query parameter shown as a column of the Requests table (James, 2026-12-10: the open-out lists stay,
 * "add as column" on a line, "then that's basically saved"): where it is read from, and its name.
 */
export interface RequestsAddedColumn { from: 'requestHeaders' | 'responseHeaders' | 'query'; name: string }
export const MAX_ADDED = 50;
const ADDED_FROM = new Set(['requestHeaders', 'responseHeaders', 'query']);

/** Added columns as kept: a known place and a name each, once each (a header's letter case aside), at most 50. */
/** The Requests table as the person left it: its columns in their order, and the widths they set. */
export interface RequestsLayout { order: string[]; widths: Record<string, number> }

/** A layout as kept: column ids once each, widths as whole pixels within reason. Null when there is nothing to keep. */
export function cleanLayout(raw: unknown): RequestsLayout | null {
    if (!raw || typeof raw !== 'object') return null;
    const l = raw as { order?: unknown; widths?: unknown };
    const order = [...new Set((Array.isArray(l.order) ? l.order : []).filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 300))].slice(0, 200);
    const widths: Record<string, number> = {};
    if (l.widths && typeof l.widths === 'object') {
        for (const [id, w] of Object.entries(l.widths as Record<string, unknown>).slice(0, 200)) {
            const px = Math.round(Number(w));
            if (id.length <= 300 && px >= 20 && px <= 5000) widths[id] = px;
        }
    }
    return order.length || Object.keys(widths).length ? { order, widths } : null;
}

export function cleanAdded(raw: unknown): RequestsAddedColumn[] {
    const seen = new Set<string>();
    const out: RequestsAddedColumn[] = [];
    for (const c of Array.isArray(raw) ? raw : []) {
        if (!c || typeof c !== 'object') continue;
        const from = (c as { from?: unknown }).from;
        const name = (c as { name?: unknown }).name;
        if (typeof from !== 'string' || !ADDED_FROM.has(from) || typeof name !== 'string' || !name.trim() || name.length > 200) continue;
        const key = `${from}\n${name.trim().toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ from: from as RequestsAddedColumn['from'], name: name.trim() });
        if (out.length >= MAX_ADDED) break;
    }
    return out;
}

/** A saved search of the Requests tab's box: its name and the box's text (dbmn-saved-searches.js: nothing else). */
export interface RequestsSearch { name: string; text: string }
export const MAX_SEARCH_NAME = 30;
export const MAX_SEARCHES = 50;

/** Saved searches as kept: a name and a text each, no two names alike (letter case aside), at most 50. */
export function cleanSearches(raw: unknown): RequestsSearch[] {
    const seen = new Set<string>();
    const out: RequestsSearch[] = [];
    for (const s of Array.isArray(raw) ? raw : []) {
        if (!s || typeof s !== 'object') continue;
        const name = String((s as { name?: unknown }).name ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_SEARCH_NAME);
        const text = (s as { text?: unknown }).text;
        if (!name || typeof text !== 'string' || !text.trim() || seen.has(name.toLowerCase())) continue;
        seen.add(name.toLowerCase());
        out.push({ name, text });
        if (out.length >= MAX_SEARCHES) break;
    }
    return out;
}

export const ALL_COLUMNS: RequestsView = { id: 'all', name: 'All columns', columns: [], order: [], builtIn: true };
export const MAX_VIEW_NAME = 100;
const MAX_COLUMNS = 500;
const MAX_ID = 300;

/** A saved View as kept (anything else in storage is left out, not trusted). */
function clean(raw: unknown): RequestsView | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const v = raw as Record<string, unknown>;
    if (typeof v.id !== 'string' || !v.id || v.id === ALL_COLUMNS.id || typeof v.name !== 'string' || !v.name.trim()) return undefined;
    return { id: v.id, name: v.name.trim().slice(0, MAX_VIEW_NAME), columns: columnsOf(v.columns), order: orderOf(v.order) };
}

function columnsOf(raw: unknown): RequestsView['columns'] {
    const seen = new Set<string>();
    const out: RequestsView['columns'] = [];
    for (const c of Array.isArray(raw) ? raw : []) {
        const id = c && typeof c === 'object' ? (c as { id?: unknown }).id : undefined;
        if (typeof id !== 'string' || !id || id.length > MAX_ID || seen.has(id)) continue;
        seen.add(id);
        out.push((c as { hidden?: unknown }).hidden === true ? { id, hidden: true } : { id });
        if (out.length >= MAX_COLUMNS) break;
    }
    return out;
}

function orderOf(raw: unknown): string[] {
    const ids = (Array.isArray(raw) ? raw : []).filter((id): id is string => typeof id === 'string' && !!id && id.length <= MAX_ID);
    return [...new Set(ids)].slice(0, MAX_COLUMNS);
}

const newId = () => `rv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export class RequestViews {
    constructor(private readonly store: RequestViewsStore, private readonly makeId: () => string = newId) {}

    /** "All columns", then the saved Views in the order they were made. */
    async list(endpointId: string): Promise<RequestsView[]> {
        return [ALL_COLUMNS, ...(await this.saved(endpointId))];
    }

    /**
     * A View saved: a new one (no id) is given one; an existing one is replaced. A name already
     * taken by another View, an empty name, or "All columns" itself is refused, with why.
     */
    async save(endpointId: string, view: { id?: string | null; name?: unknown; columns?: unknown; order?: unknown }): Promise<{ views: RequestsView[]; id?: string; refused?: string }> {
        const saved = await this.saved(endpointId);
        const name = String(view.name ?? '').replace(/\s+/g, ' ').trim();
        const refuse = async (refused: string) => ({ views: [ALL_COLUMNS, ...saved], refused });
        if (view.id === ALL_COLUMNS.id) return refuse('All columns can\'t be changed: save it under a new name.');
        if (!name) return refuse('A View needs a name.');
        if (name.length > MAX_VIEW_NAME) return refuse(`Up to ${MAX_VIEW_NAME} characters.`);
        const taken = (n: string) => n.toLowerCase() === name.toLowerCase();
        if (taken(ALL_COLUMNS.name) || saved.some(v => taken(v.name) && v.id !== view.id)) return refuse(`There is already a View called ${name}.`);
        const existing = view.id ? saved.findIndex(v => v.id === view.id) : -1;
        const id = existing >= 0 ? saved[existing].id : this.makeId();
        const next: RequestsView = { id, name, columns: columnsOf(view.columns), order: orderOf(view.order) };
        const views = existing >= 0 ? saved.map((v, i) => (i === existing ? next : v)) : [...saved, next];
        await this.store.saveRequestViews(endpointId, views);
        return { views: [ALL_COLUMNS, ...views], id };
    }

    /** A saved View deleted ("All columns" stays). */
    async remove(endpointId: string, id: string): Promise<{ views: RequestsView[]; refused?: string }> {
        const saved = await this.saved(endpointId);
        if (id === ALL_COLUMNS.id) return { views: [ALL_COLUMNS, ...saved], refused: 'All columns is always there.' };
        const views = saved.filter(v => v.id !== id);
        if (views.length !== saved.length) await this.store.saveRequestViews(endpointId, views);
        return { views: [ALL_COLUMNS, ...views] };
    }

    /** The tab's added columns, in the order they were added. */
    async added(endpointId: string): Promise<RequestsAddedColumn[]> {
        return cleanAdded(await this.store.loadRequestAdded(endpointId));
    }

    /** The tab's added columns replaced by this list (one added, or taken out): what was kept. */
    async saveAdded(endpointId: string, added: unknown): Promise<RequestsAddedColumn[]> {
        const kept = cleanAdded(added);
        await this.store.saveRequestAdded(endpointId, kept);
        return kept;
    }

    /** The table's layout (order and set widths), or null when it was never changed. */
    async layout(endpointId: string): Promise<RequestsLayout | null> {
        return cleanLayout(await this.store.loadRequestLayout(endpointId));
    }

    /** The table's layout replaced (a column moved or resized): what was kept. */
    async saveLayout(endpointId: string, layout: unknown): Promise<RequestsLayout | null> {
        const kept = cleanLayout(layout);
        await this.store.saveRequestLayout(endpointId, kept ?? { order: [], widths: {} });
        return kept;
    }

    /** The tab's saved searches, in the order they were saved. */
    async searches(endpointId: string): Promise<RequestsSearch[]> {
        return cleanSearches(await this.store.loadRequestSearches(endpointId));
    }

    /** The tab's saved searches replaced by this list (after a save, rename or delete of one): what was kept. */
    async saveSearches(endpointId: string, searches: unknown): Promise<RequestsSearch[]> {
        const kept = cleanSearches(searches);
        await this.store.saveRequestSearches(endpointId, kept);
        return kept;
    }

    private async saved(endpointId: string): Promise<RequestsView[]> {
        return (await this.store.loadRequestViews(endpointId)).map(clean).filter((v): v is RequestsView => !!v);
    }
}
