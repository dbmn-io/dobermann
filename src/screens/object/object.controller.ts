// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A business object's screen (dobermann#74): its name, its System, and its variants, each a whole body with its
 * tags, one open at a time (the drop-down beside Body, as the endpoint editor's). Save keeps every variant.
 * Below: the endpoints that send it, and how a body places it (`"{{object: Name}}"`).
 *
 * The page (src/webviews/object/object-page.js) edits; this keeps the object, and tells the page when it
 * changes elsewhere (renamed or deleted from the Hub's list).
 */
import type { ScreenSession } from '../screen-session';
import { objectsPlaced, objectSlot, findObject, type BusinessObject, type ObjectVariant } from '../../data-loading/business-objects';
import type { APIEndpointConfig } from '../../data-loading/zod-schemas';

export interface ObjectPorts {
    objects: {
        getObject(id: string): Promise<BusinessObject | undefined>;
        getAllObjects(): Promise<BusinessObject[]>;
        updateObject(id: string, updates: Partial<Omit<BusinessObject, 'id' | 'createdAt'>>): Promise<BusinessObject>;
        onObjectsChanged(listener: () => void): { dispose(): void };
    };
    systems: { getSystem(id: string): Promise<{ id: string; name: string } | undefined> };
    endpoints: { getAllEndpoints(): Promise<APIEndpointConfig[]> };
    toast: { info(message: string): void; warn(message: string): void; error(message: string): void };
    host?: {
        /** The object's name changed (its tab is its name). */
        renamed?(name: string): void;
        /** One of the endpoints that send it, opened in its own tab. */
        openEndpoint?(id: string): void;
    };
}

export interface ObjectConfig {
    id: string;
}

export type ObjectMessage =
    | { type: 'object.ready' }
    | { type: 'object.save'; object: { name: string; description?: string; variants: ObjectVariant[] }; seq?: number }
    | { type: 'object.rename'; name: string }
    | { type: 'object.openEndpoint'; id: string }
    | { type: string; [key: string]: unknown };

export class ObjectController {
    private readonly watch: { dispose(): void };
    /** A save of ours in progress: the store's change signal for it is ours, not news. */
    private saving = false;

    constructor(private readonly session: ScreenSession, private readonly ports: ObjectPorts, private readonly config: ObjectConfig) {
        this.watch = ports.objects.onObjectsChanged(() => { if (!this.saving) void this.load(); });
    }

    async handleMessage(message: ObjectMessage): Promise<void> {
        try {
            switch (message.type) {
                case 'object.ready': return await this.load();
                case 'object.save': return await this.save(message as Extract<ObjectMessage, { type: 'object.save' }>);
                case 'object.rename': return await this.rename(String((message as { name?: unknown }).name ?? ''));
                case 'object.openEndpoint': {
                    const id = (message as { id?: unknown }).id;
                    if (typeof id === 'string') this.ports.host?.openEndpoint?.(id);
                    return;
                }
                default: return;
            }
        } catch (error) {
            this.ports.toast.error(`Object: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    /** The object as kept, its System's name, the endpoints that send it, and the tags in use (to suggest). */
    private async load(): Promise<void> {
        const object = await this.ports.objects.getObject(this.config.id);
        if (!object) {
            this.session.post({ type: 'object.missing' });
            return;
        }
        const [system, endpoints, all] = await Promise.all([
            this.ports.systems.getSystem(object.systemId).catch(() => undefined),
            this.ports.endpoints.getAllEndpoints().catch(() => [] as APIEndpointConfig[]),
            this.ports.objects.getAllObjects().catch(() => [] as BusinessObject[])
        ]);
        const sentBy = endpoints
            .filter(e => objectsPlaced(e.body).some(name => findObject(all, name, e.systemId)?.id === object.id))
            .map(e => ({ id: e.id, name: e.name, method: e.method, path: e.path }));
        const knownTags = [...new Set([
            ...endpoints.flatMap(e => e.tags || []),
            ...all.flatMap(o => o.variants.flatMap(v => v.tags || []))
        ])].sort();
        this.session.post({ type: 'object.load', object, systemName: system?.name || '', slot: objectSlot(object.name), sentBy, knownTags });
    }

    /** The page's name, description and variants, kept. The page hears whether they were. */
    private async save(message: Extract<ObjectMessage, { type: 'object.save' }>): Promise<void> {
        const seq = message.seq;
        const sent = message.object;
        this.saving = true;
        try {
            const before = await this.ports.objects.getObject(this.config.id);
            const saved = await this.ports.objects.updateObject(this.config.id, {
                name: String(sent?.name ?? '').trim(),
                description: sent?.description ? String(sent.description) : undefined,
                variants: Array.isArray(sent?.variants) ? sent.variants : []
            });
            if (before && before.name !== saved.name) this.ports.host?.renamed?.(saved.name);
            this.session.post({ type: 'object.saved', seq, object: saved, slot: objectSlot(saved.name) });
        } catch (error) {
            this.session.post({ type: 'object.notSaved', seq, reason: error instanceof Error ? error.message : String(error) });
        } finally {
            this.saving = false;
        }
    }

    /** Renamed from the Hub's list while open: kept, and the tab follows. */
    private async rename(name: string): Promise<void> {
        const trimmed = name.trim();
        if (!trimmed) return;
        try {
            const saved = await this.ports.objects.updateObject(this.config.id, { name: trimmed });
            this.ports.host?.renamed?.(saved.name);
            await this.load();
        } catch (error) {
            this.ports.toast.warn(error instanceof Error ? error.message : String(error));
        }
    }

    dispose(): void {
        this.watch.dispose();
    }
}
