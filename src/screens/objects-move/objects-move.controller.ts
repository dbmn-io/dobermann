// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Move to objects (dobermann#74): the screen that moves a catalogue's endpoints to business objects, when the
 * person asks. Nothing moves until they choose; what moved can be put back (Undo) as it was.
 *
 *   Systems   endpoints with no System given one (an object belongs to a System): suggested from the same URL
 *   Objects   the objects suggested (src/data-loading/objects-migration.ts), each with its variants and the
 *             endpoints that send them; ticked when sent by two or more endpoints, or added to an object there is
 *   Fold      endpoints that then differ only in the variant they send, made one: off unless ticked
 *   Done      what moved; Undo puts the endpoints and objects back as they were
 *
 * Every endpoint moved is checked to send exactly what it sent before (planMigration leaves any that wouldn't).
 */
import type { ScreenSession } from '../screen-session';
import type { APIEndpointConfig } from '../../data-loading/zod-schemas';
import type { BusinessObject } from '../../data-loading/business-objects';
import { applyFold, applyMigration, foldGroups, planMigration, suggestSystems, type FoldGroup, type MigrationPlan } from '../../data-loading/objects-migration';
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
    /** Where the last move is kept for Undo (this device). */
    undo: { get(): Promise<MoveUndo | undefined>; set(value: MoveUndo | undefined): Promise<void> };
    toast: { info(message: string): void; warn(message: string): void; error(message: string): void };
    host?: { openObject?(id: string): void };
}

export type ObjectsMoveMessage =
    | { type: 'move.ready' }
    | { type: 'move.system'; ids: string[]; systemId: string }
    | { type: 'move.apply'; objects: string[]; folds: string[] }
    | { type: 'move.undo' }
    | { type: 'move.openObject'; id: string }
    | { type: string; [key: string]: unknown };

/** An object suggested, as the page knows it: its System and name. */
const keyOf = (o: { systemId: string; name: string }): string => `${o.systemId}|${o.name.trim().toLowerCase()}`;

export class ObjectsMoveController {
    /** Systems given on this screen, not yet kept: endpoint id → System id. */
    private readonly given = new Map<string, string>();
    private plan: MigrationPlan | undefined;
    private folds: FoldGroup[] = [];

    constructor(private readonly session: ScreenSession, private readonly ports: ObjectsMovePorts) {}

    async handleMessage(message: ObjectsMoveMessage): Promise<void> {
        try {
            switch (message.type) {
                case 'move.ready': return await this.show();
                case 'move.system': {
                    const m = message as { ids?: unknown; systemId?: unknown };
                    const systemId = typeof m.systemId === 'string' ? m.systemId : '';
                    for (const id of Array.isArray(m.ids) ? m.ids : []) {
                        if (typeof id !== 'string') continue;
                        if (systemId) this.given.set(id, systemId); else this.given.delete(id);
                    }
                    return await this.show();
                }
                case 'move.apply': {
                    const m = message as { objects?: unknown; folds?: unknown };
                    const ids = (v: unknown) => new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
                    return await this.apply(ids(m.objects), ids(m.folds));
                }
                case 'move.undo': return await this.undo();
                case 'move.openObject': {
                    const id = (message as { id?: unknown }).id;
                    if (typeof id === 'string') this.ports.host?.openObject?.(id);
                    return;
                }
            }
        } catch (error) {
            this.ports.toast.error(error instanceof Error ? error.message : String(error));
        }
    }

    /** The endpoints with the Systems given here. */
    private withGiven(endpoints: readonly APIEndpointConfig[]): APIEndpointConfig[] {
        return endpoints.map(e => (this.given.has(e.id) ? { ...e, systemId: this.given.get(e.id) } : e));
    }

    private async show(): Promise<void> {
        const [stored, objects, systems, undo] = await Promise.all([
            this.ports.endpoints.getAllEndpoints(),
            this.ports.objects.getAllObjects(),
            this.ports.systems.getAllSystems(),
            this.ports.undo.get()
        ]);
        const endpoints = this.withGiven(stored);
        const systemName = (id?: string) => systems.find(s => s.id === id)?.name || '';
        this.plan = planMigration(endpoints, objects, { single: true, newId: kind => generateObjectId(kind === 'object' ? 'obj' : 'var') });
        // (folding is worked out as if every suggested object were moved)
        const after = applyMigration(this.plan, endpoints, objects);
        this.folds = foldGroups(after.endpoints);
        const byId = new Map(endpoints.map(e => [e.id, e]));
        const suggestions = suggestSystems(stored);
        const noSystem = stored.filter(e => !e.systemId || !String(e.systemId).trim()).map(e => ({
            id: e.id,
            name: e.name,
            method: e.method,
            path: e.path,
            given: this.given.get(e.id) || '',
            suggested: suggestions.get(e.id)?.systemId || '',
            candidates: (suggestions.get(e.id)?.candidates || []).map(id => ({ id, name: systemName(id) || id }))
        }));
        const reasons = new Map<string, number>();
        for (const l of this.plan.left) reasons.set(l.reason, (reasons.get(l.reason) || 0) + 1);
        this.session.post({
            type: 'move.state',
            systems: systems.map(s => ({ id: s.id, name: s.name })),
            noSystem,
            objects: this.plan.objects.map(o => {
                const count = o.variants.reduce((n, v) => n + v.endpointIds.length, 0);
                return {
                    // (by System and name: the same object however often the plan is worked out again)
                    id: keyOf(o),
                    name: o.name,
                    system: systemName(o.systemId) || o.systemId,
                    existing: o.existing,
                    endpoints: count,
                    suggested: o.existing || count > 1,
                    variants: o.variants.map(v => ({
                        name: v.name,
                        tags: v.tags,
                        endpoints: v.endpointIds.map(id => {
                            const e = byId.get(id);
                            return e ? { name: e.name, method: e.method, path: e.path } : { name: id, method: '', path: '' };
                        })
                    }))
                };
            }),
            folds: this.folds.map(g => {
                const keep = byId.get(g.keep.id);
                return {
                    id: g.keep.id,
                    keep: g.keep.name,
                    remove: g.remove.map(r => r.name),
                    method: keep?.method || '',
                    path: keep?.path || '',
                    object: this.plan!.objects.find(o => o.id === this.plan!.endpoints.find(p => p.id === g.keep.id)?.objectId)?.name || ''
                };
            }),
            left: Array.from(reasons, ([reason, count]) => ({ reason, count })),
            total: stored.length,
            undo: undo ? { at: undo.at, moved: undo.moved, folded: undo.removed.length } : null
        });
    }

    /** The chosen objects made (or added to) and their endpoints moved; the chosen folds done; Undo kept. */
    private async apply(keep: Set<string>, foldKeep: Set<string>): Promise<void> {
        if (!this.plan) await this.show();
        const plan = this.plan!;
        const chosen = plan.objects.filter(o => keep.has(keyOf(o)));
        keep = new Set(chosen.map(o => o.id));
        if (!chosen.length) {
            this.ports.toast.info('Tick the objects to make first.');
            return;
        }
        const [stored, objects] = await Promise.all([this.ports.endpoints.getAllEndpoints(), this.ports.objects.getAllObjects()]);
        const endpoints = this.withGiven(stored);
        const after = applyMigration(plan, endpoints, objects, keep);
        const moved = after.endpoints.filter((e, i) => e !== endpoints[i]);
        // folds still standing with these objects (one whose endpoints didn't all move isn't done)
        const folds = foldGroups(after.endpoints).filter(g => foldKeep.has(g.keep.id));
        const folded = applyFold(after.endpoints, folds);
        const removedIds = new Set(folds.flatMap(g => g.remove.map(r => r.id)));

        // what Undo puts back: every endpoint changed (a System given, a body moved) or folded away, as stored
        const changedIds = new Set([...moved.map(e => e.id), ...this.given.keys(), ...folds.map(g => g.keep.id)]);
        const undo: MoveUndo = {
            at: new Date().toISOString(),
            endpoints: stored.filter(e => changedIds.has(e.id) && !removedIds.has(e.id)),
            removed: stored.filter(e => removedIds.has(e.id)),
            objects,
            moved: moved.length
        };
        await this.ports.undo.set(undo);

        await this.ports.objects.setObjects(after.objects);
        const changes = folded
            .filter(e => changedIds.has(e.id))
            .map(e => ({ id: e.id, updates: { ...e, objectVariantId: e.objectVariantId } as Partial<APIEndpointConfig> }));
        const result = await this.ports.endpoints.updateEndpoints(changes);
        // (an endpoint folded away goes only when the one standing for it was saved)
        const unsaved = new Set(result.skipped.map(s => s.id));
        for (const g of folds) if (unsaved.has(g.keep.id)) g.remove.forEach(r => removedIds.delete(r.id));
        if (removedIds.size) await this.ports.endpoints.deleteEndpoints([...removedIds]);
        this.given.clear();
        const made = chosen.filter(o => !o.existing).length;
        const added = chosen.filter(o => o.existing).length;
        const words = [
            made ? `${made} object${made === 1 ? '' : 's'} made` : '',
            added ? `${added} added to` : '',
            `${moved.length} endpoint${moved.length === 1 ? '' : 's'} moved`,
            removedIds.size ? `${removedIds.size} folded` : ''
        ].filter(Boolean).join(', ');
        if (result.skipped.length) this.ports.toast.warn(`${result.skipped.length} endpoint${result.skipped.length === 1 ? '' : 's'} could not be saved: ${result.skipped[0].reason}`);
        this.ports.toast.info(`${words}. Undo puts them back as they were.`);
        this.session.post({ type: 'move.done', words });
        await this.show();
    }

    /** The endpoints and objects as they were before the last move. */
    private async undo(): Promise<void> {
        const undo = await this.ports.undo.get();
        if (!undo) return;
        await this.ports.objects.setObjects(undo.objects);
        // (the list written back whole: each endpoint the move changed as it was, those folded away in again where
        // they stood, every other one as it is now; two that share a name are kept, as they were)
        const now = await this.ports.endpoints.getAllEndpoints();
        const old = new Map(undo.endpoints.map(e => [e.id, e]));
        const list = now.map(e => old.get(e.id) || e);
        for (const e of undo.removed) if (!list.some(x => x.id === e.id)) list.push(e);
        await this.ports.endpoints.importEndpoints(list, true);
        await this.ports.undo.set(undefined);
        this.ports.toast.info('Put back as it was before the move.');
        await this.show();
    }

    dispose(): void {
        // nothing held
    }
}
