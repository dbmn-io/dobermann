// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Objectify (dobermann#74; James, 2026-12-21: "selecting an endpoint and converting to objects"): one endpoint's
 * document becomes a business object (one its System has, or a new one), other endpoints that send the same kind
 * become its variants, and those on its own URL can become that one endpoint. Started from the endpoint; nothing
 * changes until Objectify is pressed; Undo puts it back.
 *
 *   Object     one of the System's objects like it (best first), or a new one, named
 *   Endpoints  others that send the same kind: on its URL (ticked), then alike on other URLs (not ticked)
 *   Variants   each different body a variant, named; every endpoint checked to send what it sends now; those on
 *              its URL made the one endpoint (ticked)
 *
 * The working out is src/data-loading/objects-migration.ts (objectifyStart, objectifyCandidates, planObjectify).
 */
import type { ScreenSession } from '../screen-session';
import type { APIEndpointConfig } from '../../data-loading/zod-schemas';
import type { BusinessObject } from '../../data-loading/business-objects';
import { documentFields, objectifyCandidates, objectifyStart, planObjectify, type ObjectifyChoice } from '../../data-loading/objects-migration';
import { generateObjectId } from '../../businessObjectManager';

/** What Undo puts back: the endpoints as they were (those changed, and those folded away) and every object. */
export interface MoveUndo {
    at: string;
    endpoints: APIEndpointConfig[];
    removed: APIEndpointConfig[];
    objects: BusinessObject[];
    moved: number;
}

export interface ObjectsMovePorts {
    endpoints: {
        getAllEndpoints(): Promise<APIEndpointConfig[]>;
        updateEndpoints(changes: Array<{ id: string; updates: Partial<APIEndpointConfig> }>): Promise<{ updated: APIEndpointConfig[]; skipped: Array<{ id: string; name?: string; reason: string }> }>;
        deleteEndpoints(ids: string[]): Promise<unknown>;
        importEndpoints(endpoints: APIEndpointConfig[], replaceExisting?: boolean): Promise<number>;
    };
    objects: {
        getAllObjects(): Promise<BusinessObject[]>;
        setObjects(objects: readonly BusinessObject[]): Promise<void>;
    };
    systems: { getAllSystems(): Promise<Array<{ id: string; name: string }>> };
    /** Where the last Objectify is kept for Undo (this device). */
    undo: { get(): Promise<MoveUndo | undefined>; set(value: MoveUndo | undefined): Promise<void> };
    toast: { info(message: string): void; warn(message: string): void; error(message: string): void };
    host?: { openObject?(id: string): void };
}

export type ObjectsMoveMessage =
    | { type: 'obj.ready' }
    | { type: 'obj.plan'; target: ObjectifyChoice['target']; endpointIds: string[]; names: Record<string, string> }
    | { type: 'obj.apply'; target: ObjectifyChoice['target']; endpointIds: string[]; names: Record<string, string> }
    | { type: 'obj.deleteOthers'; ids: string[] }
    | { type: 'obj.undo' }
    | { type: 'obj.openObject'; id: string }
    | { type: string; [key: string]: unknown };

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const record = (v: unknown): Record<string, string> => {
    const out: Record<string, string> = {};
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (typeof x === 'string') out[k] = x;
    return out;
};
const targetOf = (v: unknown): ObjectifyChoice['target'] => {
    const t = (v || {}) as { objectId?: unknown; name?: unknown };
    return typeof t.objectId === 'string' && t.objectId ? { objectId: t.objectId } : { name: typeof t.name === 'string' ? t.name : '' };
};

export class ObjectsMoveController {
    /** New ids, kept for the screen's life: a plan worked out again keeps its variants' ids. */
    private readonly ids = new Map<string, string>();
    private counter = 0;

    constructor(private readonly session: ScreenSession, private readonly ports: ObjectsMovePorts, private readonly config: { startId?: string } = {}) {}

    async handleMessage(message: ObjectsMoveMessage): Promise<void> {
        try {
            switch (message.type) {
                case 'obj.ready': return await this.show();
                case 'obj.plan': {
                    const m = message as { target?: unknown; endpointIds?: unknown; names?: unknown };
                    return await this.planned(targetOf(m.target), strings(m.endpointIds), record(m.names));
                }
                case 'obj.apply': {
                    const m = message as { target?: unknown; endpointIds?: unknown; names?: unknown };
                    return await this.apply(targetOf(m.target), strings(m.endpointIds), record(m.names));
                }
                case 'obj.deleteOthers': return await this.deleteOthers(strings((message as { ids?: unknown }).ids));
                case 'obj.undo': return await this.undo();
                case 'obj.openObject': {
                    const id = (message as { id?: unknown }).id;
                    if (typeof id === 'string') this.ports.host?.openObject?.(id);
                    return;
                }
            }
        } catch (error) {
            this.ports.toast.error(error instanceof Error ? error.message : String(error));
        }
    }

    /** Ids stable for the screen's life: the nth new object or variant asked for keeps its id when worked out again. */
    private newId(): (kind: 'object' | 'variant') => string {
        let n = 0;
        return kind => {
            const key = `${kind}:${++n}`;
            if (!this.ids.has(key)) this.ids.set(key, generateObjectId(kind === 'object' ? 'obj' : 'var'));
            this.counter = Math.max(this.counter, n);
            return this.ids.get(key)!;
        };
    }

    private async read(): Promise<{ endpoints: APIEndpointConfig[]; objects: BusinessObject[]; start?: APIEndpointConfig }> {
        const [endpoints, objects] = await Promise.all([this.ports.endpoints.getAllEndpoints(), this.ports.objects.getAllObjects()]);
        return { endpoints, objects, start: endpoints.find(e => e.id === this.config.startId) };
    }

    /** The start: its System, fields, the objects like it, and the endpoints that could join. */
    private async show(): Promise<void> {
        const [{ endpoints, objects, start }, systems, undo] = await Promise.all([this.read(), this.ports.systems.getAllSystems(), this.ports.undo.get()]);
        const undoState = undo ? { at: undo.at, moved: undo.moved, removed: undo.removed.length } : null;
        if (!start) {
            this.session.post({ type: 'obj.state', start: null, reason: 'This endpoint is no longer there.', undo: undoState });
            return;
        }
        const head = { id: start.id, name: start.name, method: (start.method || '').toUpperCase(), path: start.path || '', system: systems.find(s => s.id === start.systemId)?.name || '' };
        const s = objectifyStart(start, objects);
        if (!s.ok) {
            this.session.post({ type: 'obj.state', start: head, reason: s.reason, undo: undoState });
            return;
        }
        // (every object of the System offered: the ones like it first)
        const like = new Map(s.objects.map(o => [o.id, o]));
        const own = objects.filter(o => o.systemId === s.systemId).map(o => like.get(o.id) || { id: o.id, name: o.name, variants: o.variants.length, alike: 0, byName: false });
        own.sort((a, b) => Number(b.byName) - Number(a.byName) || b.alike - a.alike || a.name.localeCompare(b.name));
        this.session.post({
            type: 'obj.state',
            start: head,
            fields: s.fields,
            name: s.name,
            objects: own.map(o => ({ ...o, alike: Math.round(o.alike * 100) })),
            candidates: objectifyCandidates(start, endpoints, s.fields).map(c => ({ ...c, alike: Math.round(c.alike * 100) })),
            undo: undoState
        });
    }

    /** What Objectify would do with these choices: the variants (named), what was left and why, the fold. */
    private async planned(target: ObjectifyChoice['target'], endpointIds: string[], names: Record<string, string>): Promise<void> {
        const { endpoints, objects, start } = await this.read();
        if (!start) return;
        const r = planObjectify(endpoints, objects, { startId: start.id, endpointIds, target, names, newId: this.newId() });
        const object = r.plan.objects[0];
        const byId = new Map(endpoints.map(e => [e.id, e]));
        const startFields = objectifyStart(start, objects);
        const base = startFields.ok ? startFields.fields : [];
        const existing = objects.find(o => object && o.id === object.id);
        this.session.post({
            type: 'obj.plan',
            object: object ? { id: object.id, name: object.name, existing: object.existing } : null,
            variants: (object?.variants || []).map(v => {
                const fields = documentFields(v.bodyWithComments ?? v.body);
                const had = Boolean(existing?.variants.some(x => x.id === v.id));
                return {
                    key: v.endpointIds[0] || v.id,
                    name: v.name,
                    had,
                    endpoints: v.endpointIds.map(id => byId.get(id)?.name || id),
                    added: fields.filter(f => !base.includes(f)),
                    missing: base.filter(f => !fields.includes(f))
                };
            }).filter(v => v.endpoints.length || !v.had),
            moved: r.plan.endpoints.length,
            left: r.plan.left.map(l => ({ name: l.name, reason: l.reason })),
            fold: r.fold ? r.fold.remove.map(x => x.name) : []
        });
    }

    /**
     * Objectify: the object made or added to, every endpoint chosen sending it (each its variant); Undo kept. Then the
     * last step (James, 2026-12-22: "prompt the user, hey you don't need these endpoints anymore, they can be deleted as
     * a last step"): the others are listed, those sending just what this one now does ticked, and deleted only if chosen.
     */
    private async apply(target: ObjectifyChoice['target'], endpointIds: string[], names: Record<string, string>): Promise<void> {
        const { endpoints, objects, start } = await this.read();
        if (!start) return;
        const r = planObjectify(endpoints, objects, { startId: start.id, endpointIds, target, names, newId: this.newId() });
        const object = r.plan.objects[0];
        if (!object || !r.plan.endpoints.some(p => p.id === start.id)) {
            this.ports.toast.warn(r.plan.left.find(l => l.id === start.id)?.reason || 'Nothing could be made an object.');
            return;
        }
        const changed = new Set(r.plan.endpoints.map(p => p.id));
        await this.ports.undo.set({
            at: new Date().toISOString(),
            endpoints: endpoints.filter(e => changed.has(e.id)),
            removed: [],
            objects,
            moved: r.plan.endpoints.length
        });
        await this.ports.objects.setObjects(r.after.objects);
        const result = await this.ports.endpoints.updateEndpoints(r.after.endpoints.filter(e => changed.has(e.id)).map(e => ({ id: e.id, updates: { ...e } as Partial<APIEndpointConfig> })));
        if (result.skipped.length) this.ports.toast.warn(`${result.skipped.length} endpoint${result.skipped.length === 1 ? '' : 's'} could not be saved: ${result.skipped[0].reason}`);
        const saved = (id: string) => !result.skipped.some(x => x.id === id);
        const variants = object.variants.filter(v => v.endpointIds.length).length;
        // (the last step offers nothing when this one wasn't saved: the others are still how it's sent)
        const same = new Set(saved(start.id) && r.fold ? r.fold.remove.map(x => x.id) : []);
        const apart = new Map(r.apart.map(a => [a.id, a.reason]));
        const startAfter = r.after.endpoints.find(e => e.id === start.id);
        const others = saved(start.id) ? r.plan.endpoints.filter(p => p.id !== start.id && saved(p.id)).map(p => {
            const e = r.after.endpoints.find(x => x.id === p.id);
            const reason = same.has(p.id) ? '' : apart.get(p.id) || (e && startAfter && (e.method || '').toUpperCase() === (startAfter.method || '').toUpperCase()
                ? 'It\'s on another URL: it sends the object a different way.' : 'It sends the object by another method.');
            return { id: p.id, name: e?.name || p.id, notNeeded: same.has(p.id), reason };
        }) : [];
        this.session.post({
            type: 'obj.done',
            object: { id: object.id, name: object.name, existing: object.existing },
            variants,
            moved: r.plan.endpoints.length,
            endpoint: start.name,
            others
        });
    }

    /** The last step: the endpoints chosen deleted, kept for Undo as they were before Objectify. */
    private async deleteOthers(ids: string[]): Promise<void> {
        const undo = await this.ports.undo.get();
        const before = new Map((undo?.endpoints || []).map(e => [e.id, e]));
        // (only endpoints this Objectify changed: nothing else can be deleted from here)
        const chosen = ids.filter(id => before.has(id));
        if (!chosen.length) return;
        if (undo) await this.ports.undo.set({ ...undo, endpoints: undo.endpoints.filter(e => !chosen.includes(e.id)), removed: [...undo.removed, ...chosen.map(id => before.get(id)!)] });
        await this.ports.endpoints.deleteEndpoints(chosen);
        this.session.post({ type: 'obj.deleted', count: chosen.length });
    }

    /** The endpoints and objects as they were before the last Objectify. */
    private async undo(): Promise<void> {
        const undo = await this.ports.undo.get();
        if (!undo) return;
        await this.ports.objects.setObjects(undo.objects);
        const now = await this.ports.endpoints.getAllEndpoints();
        const old = new Map(undo.endpoints.map(e => [e.id, e]));
        const list = now.map(e => old.get(e.id) || e);
        for (const e of undo.removed) if (!list.some(x => x.id === e.id)) list.push(e);
        await this.ports.endpoints.importEndpoints(list, true);
        await this.ports.undo.set(undefined);
        this.ports.toast.info('Put back as it was before Objectify.');
        await this.show();
    }

    dispose(): void {
        // nothing held
    }
}
