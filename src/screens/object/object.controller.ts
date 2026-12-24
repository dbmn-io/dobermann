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
import { answerTemplateEditor, templateFxFunctionsMessage } from '../template-editor-host';
import type { ScreenSession } from '../screen-session';
import { objectsPlaced, objectSenders, objectSlot, findObject, type BusinessObject, type ObjectVariant } from '../../data-loading/business-objects';
import type { APIEndpointConfig } from '../../data-loading/zod-schemas';

export interface ObjectPorts {
    objects: {
        getObject(id: string): Promise<BusinessObject | undefined>;
        getAllObjects(): Promise<BusinessObject[]>;
        updateObject(id: string, updates: Partial<Omit<BusinessObject, 'id' | 'createdAt'>>): Promise<BusinessObject>;
        onObjectsChanged(listener: () => void): { dispose(): void };
    };
    systems: { getSystem(id: string): Promise<{ id: string; name: string } | undefined>; getAllSystems?(): Promise<Array<{ id: string; name: string }>> };
    endpoints: {
        getAllEndpoints(): Promise<APIEndpointConfig[]>;
        onEndpointsChanged?(listener: () => void): { dispose(): void };
        /** Moving the object's System: the endpoints that send it, moved with it when chosen. */
        updateEndpoints?(changes: Array<{ id: string; updates: Partial<APIEndpointConfig> }>): Promise<{ updated: APIEndpointConfig[]; skipped: Array<{ id: string; name?: string; reason: string }> }>;
    };
    toast: { info(message: string): void; warn(message: string): void; error(message: string): void };
    host?: {
        /** One of the endpoints that send it, opened in its own tab. */
        openEndpoint?(id: string): void;
        /** Run from the object: one of its variants sent with an endpoint that places it, by Run API or Run Batch. */
        run?(endpointId: string, variantId: string, how: 'run' | 'file'): void;
        /** Share: a `.dbmn` file of the object (and the endpoints asked for). `saved`: false when cancelled. */
        share?(request: { objectIds: string[]; endpointIds: string[]; filename: string }): Promise<{ saved: boolean; path?: string; error?: string }>;
    };
}

export interface ObjectConfig {
    id: string;
    /** The variant to show first (opened from a variant under a tag). */
    variantId?: string;
}

export type ObjectMessage =
    | { type: 'object.ready' }
    | { type: 'object.save'; object: { description?: string; variants: ObjectVariant[] }; seq?: number }
    | { type: 'object.openEndpoint'; id: string }
    | { type: 'object.run'; variantId: string; how?: 'run' | 'file'; dirty?: boolean }
    | { type: 'object.showVariant'; variantId: string }
    | { type: 'object.share'; dirty?: boolean }
    | { type: 'object.changeSystem'; systemId: string; dirty?: boolean }
    | { type: string; [key: string]: unknown };

/** An object written out the same whatever order its keys come back in (the account's copy may reorder them). */
function sameKey(value: unknown): string {
    const sorted = (v: unknown): unknown => Array.isArray(v) ? v.map(sorted)
        : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v as Record<string, unknown>).sort().map(k => [k, sorted((v as Record<string, unknown>)[k])])) : v;
    return JSON.stringify(sorted(value));
}

export class ObjectController {
    private readonly watch: { dispose(): void };
    /** An endpoint saved elsewhere: Sent By shows it. */
    private readonly watchEndpoints?: { dispose(): void };
    /** A save of ours in progress: the store's change signal for it is ours, not news. */
    private saving = false;
    /** The object as the page last had it (loaded or saved): a change signal that finds it the same is our own save's echo. */
    private shown: string | undefined;

    constructor(private readonly session: ScreenSession, private readonly ports: ObjectPorts, private config: ObjectConfig) {
        // (the signal for our own save can come after it has finished: drawn again, the page closed a menu just opened)
        this.watch = ports.objects.onObjectsChanged(() => { if (!this.saving) void this.loadIfChanged(); });
        this.watchEndpoints = ports.endpoints.onEndpointsChanged?.(() => { if (!this.saving) void this.load(); });
    }

    async handleMessage(message: ObjectMessage): Promise<void> {
        try {
            // The Request Body editor's questions (steps, fx, lookup tables), answered as on the endpoint page
            if (await answerTemplateEditor(message as Record<string, unknown>, m => this.session.post(m))) return;
            switch (message.type) {
                case 'object.ready':
                    // (fx's functions, for the editor's `|` suggestions)
                    this.session.post(templateFxFunctionsMessage());
                    return await this.load();
                case 'object.save': return await this.save(message as Extract<ObjectMessage, { type: 'object.save' }>);
                case 'object.run': return await this.run(String((message as { variantId?: unknown }).variantId ?? ''), (message as { how?: unknown }).how === 'file' ? 'file' : 'run', (message as { dirty?: unknown }).dirty === true);
                case 'object.share': return await this.share((message as { dirty?: unknown }).dirty === true);
                case 'object.changeSystem': return await this.changeSystem(String((message as { systemId?: unknown }).systemId ?? ''), (message as { dirty?: unknown }).dirty === true);
                case 'object.showVariant':
                    this.session.post({ type: 'object.show', variantId: String((message as { variantId?: unknown }).variantId ?? '') });
                    return;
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

    /** Loaded again only when the object is not as the page has it. */
    private async loadIfChanged(): Promise<void> {
        const object = await this.ports.objects.getObject(this.config.id).catch(() => undefined);
        if (object && sameKey(object) === this.shown) return;
        await this.load();
    }

    /** The object as kept, its System's name, the endpoints that send it, and the tags in use (to suggest). */
    private async load(): Promise<void> {
        const object = await this.ports.objects.getObject(this.config.id);
        if (!object) {
            this.shown = undefined;
            this.session.post({ type: 'object.missing' });
            return;
        }
        this.shown = sameKey(object);
        const [system, endpoints, all, systems] = await Promise.all([
            this.ports.systems.getSystem(object.systemId).catch(() => undefined),
            this.ports.endpoints.getAllEndpoints().catch(() => [] as APIEndpointConfig[]),
            this.ports.objects.getAllObjects().catch(() => [] as BusinessObject[]),
            (this.ports.systems.getAllSystems?.() ?? Promise.resolve([])).catch(() => [] as Array<{ id: string; name: string }>)
        ]);
        const sentBy = endpoints
            .filter(e => objectsPlaced(e.body).some(name => findObject(all, name, e.systemId)?.id === object.id))
            .map(e => ({ id: e.id, name: e.name, method: e.method, path: e.path }));
        const knownTags = [...new Set([
            ...endpoints.flatMap(e => e.tags || []),
            ...all.flatMap(o => o.variants.flatMap(v => v.tags || []))
        ])].sort();
        const openOn = this.config.variantId;
        this.config.variantId = undefined;
        // (the Systems it can move to: offered only where the move can be made)
        const canMove = Boolean(this.ports.systems.getAllSystems && this.ports.endpoints.updateEndpoints);
        this.session.post({
            type: 'object.load', object, systemName: system?.name || '', slot: objectSlot(object.name), sentBy, knownTags, ...(openOn ? { openOn } : {}),
            systems: canMove ? systems.map(s => ({ id: s.id, name: s.name })).sort((a, b) => a.name.localeCompare(b.name)) : []
        });
    }

    /**
     * The object moved to another System (James, 2026-12-22: made on the wrong one, "we need the ability to update
     * this"). Its variants go with it. Endpoints place an object by name in their own System, so those sending it are
     * offered the same move (ticked), else they no longer find it. Refused if that System has an object of its name.
     */
    private async changeSystem(systemId: string, dirty: boolean): Promise<void> {
        if (dirty) {
            this.ports.toast.info('Save the object first, then change its System.');
            return;
        }
        const [object, all, endpoints, systems] = await Promise.all([
            this.ports.objects.getObject(this.config.id),
            this.ports.objects.getAllObjects(),
            this.ports.endpoints.getAllEndpoints(),
            this.ports.systems.getAllSystems?.() ?? Promise.resolve([])
        ]);
        const to = systems.find(s => s.id === systemId);
        if (!object || !to || object.systemId === systemId) return;
        const from = systems.find(s => s.id === object.systemId)?.name || 'its System';
        if (all.some(o => o.id !== object.id && o.systemId === systemId && o.name.trim().toLowerCase() === object.name.trim().toLowerCase())) {
            this.ports.toast.warn(`${to.name} already has an object called ${object.name}.`);
            return;
        }
        const senders = endpoints.filter(e => objectsPlaced(e.body).some(name => findObject(all, name, e.systemId)?.id === object.id));
        const result = await this.session.showModal({
            title: `Move ${object.name} to ${to.name}?`,
            body: `${object.name} and its ${object.variants.length === 1 ? 'variant' : `${object.variants.length} variants`} move from ${from} to ${to.name}.`
                + (senders.length ? ` An endpoint finds an object in its own System: ${senders.length === 1 ? 'the endpoint that sends it' : `the ${senders.length} endpoints that send it`} can move too.` : ''),
            fields: senders.length ? [{
                id: 'endpoints', type: 'choices', label: senders.map(e => e.name).join(', '),
                value: 'move',
                options: [{ value: 'move', label: `Move ${senders.length === 1 ? 'it' : 'them'} to ${to.name} too` }, { value: 'stay', label: `Leave ${senders.length === 1 ? 'it' : 'them'} on ${from}` }]
            }] : [],
            actions: [{ id: 'cancel', label: 'Cancel', variant: 'secondary' }, { id: 'move', label: `Move to ${to.name}`, variant: 'primary' }],
            dismissible: true,
            size: 'md'
        });
        if (result.actionId !== 'move') return;
        const withEndpoints = senders.length > 0 && (result.fields as Record<string, unknown> | undefined)?.endpoints !== 'stay';
        this.saving = true;
        try {
            await this.ports.objects.updateObject(object.id, { systemId });
            if (withEndpoints && this.ports.endpoints.updateEndpoints) {
                const r = await this.ports.endpoints.updateEndpoints(senders.map(e => ({ id: e.id, updates: { systemId } as Partial<APIEndpointConfig> })));
                if (r.skipped.length) this.ports.toast.warn(`${r.skipped.length} endpoint${r.skipped.length === 1 ? '' : 's'} not moved: ${r.skipped[0].reason}`);
            }
        } finally {
            this.saving = false;
        }
        this.ports.toast.info(`${object.name} is on ${to.name}${withEndpoints ? `, with ${senders.length === 1 ? 'the endpoint that sends it' : `the ${senders.length} endpoints that send it`}` : ''}.`);
        await this.load();
    }

    /**
     * Run and Run file from the object (dobermann#74; James, 2026-12-21: "a play button on the object"): the variant open on the page, by the endpoint that sends it (objectSenders: one with a list first);
     * Review's Send by changes the endpoint. Unsaved edits are not sent: saved first.
     */
    private async run(variantId: string, how: 'run' | 'file', dirty: boolean): Promise<void> {
        const run = this.ports.host?.run;
        if (!run) return;
        if (dirty) {
            this.ports.toast.info('Save the object first: a run sends what is saved.');
            return;
        }
        const object = await this.ports.objects.getObject(this.config.id);
        if (!object) return;
        const variant = object.variants.find(v => v.id === variantId) || object.variants[0];
        const [endpoints, all] = await Promise.all([this.ports.endpoints.getAllEndpoints(), this.ports.objects.getAllObjects()]);
        const [first] = objectSenders(object, endpoints, all);
        if (!first) {
            this.ports.toast.info(`No endpoint sends ${object.name} yet: put ${objectSlot(object.name)} in an endpoint's body.`);
            return;
        }
        run(first.id, variant.id, how);
    }

    /**
     * Share (dobermann#74): the object and its variants in a `.dbmn` file, with the endpoints that send it when
     * ticked (off to begin with: the person it goes to may send it their own way). What is saved goes in it.
     */
    private async share(dirty: boolean): Promise<void> {
        const share = this.ports.host?.share;
        if (!share) return;
        if (dirty) {
            this.ports.toast.info('Save the object first: Share puts in what is saved.');
            return;
        }
        const object = await this.ports.objects.getObject(this.config.id);
        if (!object) return;
        const [endpoints, all] = await Promise.all([this.ports.endpoints.getAllEndpoints(), this.ports.objects.getAllObjects()]);
        const sentBy = endpoints.filter(e => objectsPlaced(e.body).some(name => findObject(all, name, e.systemId)?.id === object.id));
        const n = object.variants.length;
        const result = await this.session.showModal({
            title: `Share ${object.name}`,
            body: `A ${object.name}.dbmn file: ${object.name} and its ${n} variant${n === 1 ? '' : 's'}, with their tags. Send it in Teams, Slack or an email; it is opened by dropping it into DBMN, or with Import.`,
            fields: sentBy.length ? [{
                id: 'endpoints', type: 'choices', label: `The ${sentBy.length === 1 ? 'endpoint' : `${sentBy.length} endpoints`} that send${sentBy.length === 1 ? 's' : ''} it`,
                value: 'no',
                options: [{ value: 'no', label: 'Leave out' }, { value: 'yes', label: 'Put in' }]
            }] : [],
            actions: [{ id: 'cancel', label: 'Cancel', variant: 'secondary' }, { id: 'save', label: `Save ${object.name}.dbmn`, variant: 'primary' }],
            dismissible: true,
            size: 'md'
        });
        if (result.actionId !== 'save') return;
        const withEndpoints = (result.fields as Record<string, unknown> | undefined)?.endpoints === 'yes';
        const saved = await share({ objectIds: [object.id], endpointIds: withEndpoints ? sentBy.map(e => e.id) : [], filename: object.name });
        if (saved.error) this.ports.toast.error(`Share: ${saved.error}`);
        else if (saved.saved) this.ports.toast.info(`Saved ${saved.path || object.name + '.dbmn'}`);
    }

    /** The page's description and variants, kept (an object's name is fixed: endpoints place it by name). */
    private async save(message: Extract<ObjectMessage, { type: 'object.save' }>): Promise<void> {
        const seq = message.seq;
        const sent = message.object;
        this.saving = true;
        try {
            const saved = await this.ports.objects.updateObject(this.config.id, {
                description: sent?.description ? String(sent.description) : undefined,
                variants: Array.isArray(sent?.variants) ? sent.variants : []
            });
            this.shown = sameKey(saved);
            this.session.post({ type: 'object.saved', seq, object: saved, slot: objectSlot(saved.name) });
        } catch (error) {
            this.session.post({ type: 'object.notSaved', seq, reason: error instanceof Error ? error.message : String(error) });
        } finally {
            this.saving = false;
        }
    }

    dispose(): void {
        this.watch.dispose();
        this.watchEndpoints?.dispose();
    }
}
