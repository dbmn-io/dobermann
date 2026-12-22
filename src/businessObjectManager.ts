// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Business objects (dobermann#74), kept like Systems: one collection under one key of the store. Not in the
 * account's catalogue yet (CATALOGUE_KEYS): on this device only, until the cloud tables are made (a production
 * change, which waits for James's go).
 */
import { Event, EventEmitter } from './platform/events';
import type { StoreContext } from './platform/interfaces/store-context.interface';
import { BusinessObjectSchema, type BusinessObject, type ObjectVariant } from './data-loading/business-objects';

interface BusinessObjectCollection {
    objects: BusinessObject[];
    version: string;
}

/** A new id, as the app makes them for Systems and variants. */
export function generateObjectId(prefix = 'obj'): string {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export class BusinessObjectManager {
    private readonly STORAGE_KEY = 'businessObjects';
    private readonly CURRENT_VERSION = '1.0.0';
    private _onObjectsChanged = new EventEmitter<void>();
    public readonly onObjectsChanged: Event<void> = this._onObjectsChanged.event;

    constructor(private readonly context: StoreContext) {}

    /** The store behind this manager changed. */
    notifyChanged(): void {
        this._onObjectsChanged.fire();
    }

    async getAllObjects(): Promise<BusinessObject[]> {
        const stored = await this.context.globalState.get<BusinessObjectCollection>(this.STORAGE_KEY);
        return (stored?.objects || []).filter(o => BusinessObjectSchema.safeParse(o).success);
    }

    async getObject(id: string): Promise<BusinessObject | undefined> {
        return (await this.getAllObjects()).find(o => o.id === id);
    }

    /** A new object: `name` in `systemId`, its first variant `body` (refused when the System already has that name). */
    async addObject(input: { name: string; systemId: string; description?: string; variants?: ObjectVariant[]; body?: string }): Promise<BusinessObject> {
        const all = await this.getAllObjects();
        this.refuseClash(all, input.name, input.systemId);
        const now = new Date().toISOString();
        const object: BusinessObject = BusinessObjectSchema.parse({
            id: generateObjectId(),
            name: input.name.trim(),
            systemId: input.systemId,
            ...(input.description ? { description: input.description } : {}),
            variants: input.variants && input.variants.length
                ? input.variants
                : [{ id: generateObjectId('var'), name: 'Default', body: input.body ?? '{}' }],
            createdAt: now,
            updatedAt: now
        });
        await this.save([...all, object]);
        return object;
    }

    /** Its description and variants. Its name and System are fixed once made: endpoints place it by name (James, 2026-12-20). */
    async updateObject(id: string, updates: Partial<Pick<BusinessObject, 'description' | 'variants' | 'systemId'>>): Promise<BusinessObject> {
        const all = await this.getAllObjects();
        const index = all.findIndex(o => o.id === id);
        if (index < 0) throw new Error(`Object not found: ${id}`);
        const { description, variants, systemId } = updates;
        // (systemId: moved to another System, 2026-12-22; refused below if that System has one of its name)
        const next = BusinessObjectSchema.parse({ ...all[index], ...(description !== undefined || 'description' in updates ? { description } : {}), ...(variants ? { variants } : {}), ...(systemId ? { systemId } : {}), id, updatedAt: new Date().toISOString() });
        this.refuseClash(all.filter(o => o.id !== id), next.name, next.systemId);
        all[index] = next;
        await this.save(all);
        return next;
    }

    /**
     * The whole list at once (moving endpoints to objects, and its Undo: dobermann#74): each checked, and no two of
     * one name in a System.
     */
    async setObjects(objects: readonly BusinessObject[]): Promise<void> {
        const checked = objects.map(o => BusinessObjectSchema.parse(o));
        checked.forEach((o, i) => this.refuseClash(checked.slice(0, i), o.name, o.systemId));
        await this.save(checked);
    }

    async deleteObject(id: string): Promise<boolean> {
        const all = await this.getAllObjects();
        const left = all.filter(o => o.id !== id);
        if (left.length === all.length) return false;
        await this.save(left);
        return true;
    }

    /** (an endpoint finds its object by name in its System: two of one name there could not be told apart) */
    private refuseClash(others: BusinessObject[], name: string, systemId: string): void {
        const clash = others.find(o => o.systemId === systemId && o.name.trim().toLowerCase() === name.trim().toLowerCase());
        if (clash) throw new Error(`This System already has an object called ${clash.name}`);
    }

    private async save(objects: BusinessObject[]): Promise<void> {
        await this.context.globalState.update(this.STORAGE_KEY, { objects, version: this.CURRENT_VERSION } satisfies BusinessObjectCollection);
        this._onObjectsChanged.fire();
    }
}
