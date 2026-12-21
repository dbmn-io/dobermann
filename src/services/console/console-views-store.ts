// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Phase 1B.17 + Issue #237 — the saved Console Views of an endpoint. Moved out of
 * ConsoleController (#298) so Compare reads and writes the very same Views: a View changed in
 * either screen is the endpoint's View.
 *
 * Storage: a registry in small persistent state, scoped by URL+method, so endpoints sharing a
 * URL+method share one View library. Orphan executions (endpoint deleted) keep their own scope
 * under `orphan:<endpointId>`. The endpoint's `consoleViews` carries a mirror so an endpoint
 * export takes its Views along. In the web app the registry syncs as catalogue items (#365).
 */
import type { IKeyValueStore } from '../../platform/interfaces/key-value-store.interface';
import type { APIEndpointConfig } from '../../apiConfigManager';
import {
    getEndpointViewScopeKey,
    isV2ConsoleViewsRegistry,
    migrateConsoleViewsRegistry,
    stripAutoDefaultForMirror,
    ConsoleViewsRegistryV2
} from './view-scope-key';
import { mergeImportedViews } from '../import-export/import-views';

export const VIEWS_REGISTRY_KEY = 'consoleViewsRegistry';

export interface ConsoleViewsStoreDeps {
    state: Pick<IKeyValueStore, 'get' | 'update'>;
    endpoints?: {
        getEndpoint(id: string): Promise<APIEndpointConfig | undefined>;
        updateEndpoint(id: string, updates: Partial<APIEndpointConfig>, suppressEvents?: boolean): Promise<unknown>;
    };
    log?: (message: string) => void;
}

export class ConsoleViewsStore {
    constructor(private readonly deps: ConsoleViewsStoreDeps) {}

    private log(message: string): void {
        this.deps.log?.(message);
    }

    private async getOrMigrateRegistry(): Promise<ConsoleViewsRegistryV2> {
        const raw = this.deps.state.get(VIEWS_REGISTRY_KEY);
        if (isV2ConsoleViewsRegistry(raw)) {
            return raw;
        }
        if (!raw || typeof raw !== 'object' || Object.keys(raw as object).length === 0) {
            return { schemaVersion: 2, scopes: {} };
        }
        const { registry, migrated, renamed } = await migrateConsoleViewsRegistry(
            raw as Record<string, unknown>,
            endpointId => this.resolveScopeKey(endpointId)
        );
        await this.deps.state.update(VIEWS_REGISTRY_KEY, registry);
        this.log(`[ConsoleViews] Migrated ${migrated} legacy entries → ${Object.keys(registry.scopes).length} scopes (${renamed} renamed for collision)`);
        return registry;
    }

    /**
     * The scope key for an endpoint: its method+path, or a stable `orphan:<id>` key so the
     * views of a deleted endpoint remain reachable for that execution.
     */
    async resolveScopeKey(endpointId: string): Promise<string> {
        const endpointManager = this.deps.endpoints;
        if (!endpointManager) return `orphan:${endpointId}`;
        try {
            const endpoint = await endpointManager.getEndpoint(endpointId);
            if (endpoint) return getEndpointViewScopeKey(endpoint.method, endpoint.path, endpointId);
        } catch {
            // fall through to orphan
        }
        return `orphan:${endpointId}`;
    }

    private async withRequestViewsKept(scopeKey: string, views: unknown): Promise<unknown> {
        if (!views || typeof views !== 'object' || 'requests' in (views as object)) return views;
        const registry = await this.getOrMigrateRegistry();
        const before = registry.scopes[scopeKey] as Record<string, unknown> | undefined;
        return before && typeof before === 'object' && before.requests ? { ...(views as object), requests: before.requests } : views;
    }

    private async writeViewsToRegistry(scopeKey: string, views: unknown): Promise<void> {
        const registry = await this.getOrMigrateRegistry();
        registry.scopes[scopeKey] = views;
        await this.deps.state.update(VIEWS_REGISTRY_KEY, registry);
    }

    /**
     * Issue #229 / #237: Load views for an endpoint.
     * 1. Registry (canonical) keyed by URL+method scope.
     * 2. Fall back to endpoint.consoleViews (legacy embedded + recently-imported endpoints).
     *    On hit, materialize into the registry so future loads stay canonical.
     * Returns null when neither has anything; caller synthesises a Root view.
     */
    /** The data tabs' Views (and Query's reading of them): the Requests tab's are not among them. */
    async load(endpointId: string): Promise<Record<string, unknown> | null> {
        const all = await this.loadAll(endpointId);
        if (!all) return null;
        const { requests: _requests, ...tabs } = all;
        return Object.keys(tabs).length ? tabs : null;
    }

    /** The Requests tab's saved Views (#468), as request-views.ts keeps them. */
    async loadRequestViews(endpointId: string): Promise<unknown[]> {
        const all = await this.loadAll(endpointId);
        const requests = all?.requests as { views?: unknown[] } | undefined;
        return Array.isArray(requests?.views) ? requests!.views! : [];
    }

    /** Keep the Requests tab's Views; the data tabs' stay as they are. Mirrored to the endpoint as save() does. */
    async saveRequestViews(endpointId: string, views: unknown[]): Promise<void> {
        const scopeKey = await this.resolveScopeKey(endpointId);
        const registry = await this.getOrMigrateRegistry();
        const before = (registry.scopes[scopeKey] && typeof registry.scopes[scopeKey] === 'object' ? registry.scopes[scopeKey] : {}) as Record<string, unknown>;
        // (the tab's saved searches, kept beside its Views, stay)
        const had = (before.requests && typeof before.requests === 'object' ? before.requests : {}) as Record<string, unknown>;
        const next = { ...before, requests: { ...had, views } };
        await this.writeViewsToRegistry(scopeKey, next);
        await this.mirror(endpointId, next);
    }

    /**
     * The Input tab's saved searches (the ★ by its box): the Console's Input tab and Run Batch's Validate (the same
     * tab, before the run; slice 5) keep one list, as `input.searches` beside the data tabs' Views.
     */
    async loadInputSearches(endpointId: string): Promise<Array<{ name: string; text: string }>> {
        const all = await this.loadAll(endpointId);
        const input = all?.input as { searches?: unknown } | undefined;
        return Array.isArray(input?.searches) ? (input!.searches as Array<{ name: string; text: string }>) : [];
    }

    /** Keep the Input tab's saved searches; every View stays as it is. Mirrored to the endpoint as save() does. */
    async saveInputSearches(endpointId: string, searches: Array<{ name: string; text: string }>): Promise<void> {
        const scopeKey = await this.resolveScopeKey(endpointId);
        const before = (await this.loadAll(endpointId)) ?? {};
        const input = (before.input && typeof before.input === 'object' ? before.input : { activeView: '', views: [] }) as Record<string, unknown>;
        const next = { ...before, input: { ...input, searches } };
        await this.writeViewsToRegistry(scopeKey, next);
        await this.mirror(endpointId, next);
    }

    private async loadAll(endpointId: string): Promise<Record<string, unknown> | null> {
        const scopeKey = await this.resolveScopeKey(endpointId);
        const registry = await this.getOrMigrateRegistry();
        const fromRegistry = registry.scopes[scopeKey];
        if (fromRegistry && typeof fromRegistry === 'object') {
            return fromRegistry as Record<string, unknown>;
        }
        const endpointManager = this.deps.endpoints;
        if (!endpointManager) return null;
        const endpoint = await endpointManager.getEndpoint(endpointId).catch(() => undefined);
        if (!endpoint || !endpoint.consoleViews) return null;
        // Materialize legacy embedded views into the URL-keyed scope so the
        // registry becomes canonical for this URL+method on next load.
        try {
            await this.writeViewsToRegistry(scopeKey, endpoint.consoleViews);
        } catch (err) {
            this.log(`[loadConsoleViews] materialize from endpoint.consoleViews failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        return endpoint.consoleViews as unknown as Record<string, unknown>;
    }

    /** The Requests tab's added columns (a header or query parameter shown as a column): one list for the tab. */
    async loadRequestAdded(endpointId: string): Promise<unknown[]> {
        const all = await this.loadAll(endpointId);
        const requests = all?.requests as { added?: unknown[] } | undefined;
        return Array.isArray(requests?.added) ? requests!.added! : [];
    }

    /** Keep the Requests tab's added columns; its Views and saved searches stay. Mirrored to the endpoint as save() does. */
    async saveRequestAdded(endpointId: string, added: unknown[]): Promise<void> {
        const scopeKey = await this.resolveScopeKey(endpointId);
        const registry = await this.getOrMigrateRegistry();
        const before = (registry.scopes[scopeKey] && typeof registry.scopes[scopeKey] === 'object' ? registry.scopes[scopeKey] : {}) as Record<string, unknown>;
        const had = (before.requests && typeof before.requests === 'object' ? before.requests : {}) as Record<string, unknown>;
        const next = { ...before, requests: { views: [], ...had, added } };
        await this.writeViewsToRegistry(scopeKey, next);
        await this.mirror(endpointId, next);
    }

    /** The Requests table's layout (its columns' order and set widths): one for the tab. */
    async loadRequestLayout(endpointId: string): Promise<unknown> {
        const all = await this.loadAll(endpointId);
        const requests = all?.requests as { layout?: unknown } | undefined;
        return requests?.layout ?? null;
    }

    /** Keep the Requests table's layout; its Views, saved searches and added columns stay. Mirrored as save() does. */
    async saveRequestLayout(endpointId: string, layout: unknown): Promise<void> {
        const scopeKey = await this.resolveScopeKey(endpointId);
        const registry = await this.getOrMigrateRegistry();
        const before = (registry.scopes[scopeKey] && typeof registry.scopes[scopeKey] === 'object' ? registry.scopes[scopeKey] : {}) as Record<string, unknown>;
        const had = (before.requests && typeof before.requests === 'object' ? before.requests : {}) as Record<string, unknown>;
        const next = { ...before, requests: { views: [], ...had, layout } };
        await this.writeViewsToRegistry(scopeKey, next);
        await this.mirror(endpointId, next);
    }

    /** The Requests tab's saved searches (the ★ by its box): one list for the tab, kept beside its Views. */
    async loadRequestSearches(endpointId: string): Promise<unknown[]> {
        const all = await this.loadAll(endpointId);
        const requests = all?.requests as { searches?: unknown[] } | undefined;
        return Array.isArray(requests?.searches) ? requests!.searches! : [];
    }

    /** Keep the Requests tab's saved searches; every View stays as it is. Mirrored to the endpoint as save() does. */
    async saveRequestSearches(endpointId: string, searches: unknown[]): Promise<void> {
        const scopeKey = await this.resolveScopeKey(endpointId);
        const registry = await this.getOrMigrateRegistry();
        const before = (registry.scopes[scopeKey] && typeof registry.scopes[scopeKey] === 'object' ? registry.scopes[scopeKey] : {}) as Record<string, unknown>;
        const had = (before.requests && typeof before.requests === 'object' ? before.requests : {}) as Record<string, unknown>;
        const next = { ...before, requests: { views: [], ...had, searches } };
        await this.writeViewsToRegistry(scopeKey, next);
        await this.mirror(endpointId, next);
    }

    /**
     * Issue #229 / #237: Persist views.
     * - Always write to the registry under the URL+method scope (canonical,
     *   survives endpoint deletion, shared across endpoints with same URL+method).
     * - When the endpoint exists, also mirror to endpoint.consoleViews so
     *   endpoint export/import keeps carrying views to recipients.
     * - Issue #242: auto-generated DEFAULT views are stripped from the mirror
     *   so they don't travel with endpoint export — recipients regenerate
     *   from their own first response.
     */
    async save(endpointId: string, views: unknown): Promise<void> {
        const scopeKey = await this.resolveScopeKey(endpointId);
        // The Requests tab's Views (#466/#468) are saved on their own (request-views.ts): a save of
        // the data tabs' Views (or Compare's), which never carries them, keeps them
        views = await this.withRequestViewsKept(scopeKey, views);
        await this.writeViewsToRegistry(scopeKey, views);
        await this.mirror(endpointId, views);
    }

    /**
     * An import's Views for this endpoint, added to the ones it has (import-views.ts): a View with the name of
     * one here is left out. Returns how many Views were added. The endpoint's copy is written again either way,
     * since the import has just written the file's copy over it.
     */
    async mergeImported(endpointId: string, fromFile: unknown): Promise<number> {
        const scopeKey = await this.resolveScopeKey(endpointId);
        const registry = await this.getOrMigrateRegistry();
        const before = registry.scopes[scopeKey];
        const mine = before && typeof before === 'object' ? (before as Record<string, unknown>) : null;
        const { views, added, changed } = mergeImportedViews(mine, fromFile);
        if (changed && views) await this.writeViewsToRegistry(scopeKey, views);
        if (views) await this.mirror(endpointId, views);
        return added;
    }

    /** The endpoint carries a copy, so an export takes its Views along (an endpoint deleted: the registry is enough). */
    private async mirror(endpointId: string, views: unknown): Promise<void> {
        const endpointManager = this.deps.endpoints;
        if (!endpointManager) return;
        try {
            const endpoint = await endpointManager.getEndpoint(endpointId);
            if (!endpoint) return; // orphan — registry is enough
            const mirrorViews = stripAutoDefaultForMirror(views);
            await endpointManager.updateEndpoint(
                endpointId,
                { consoleViews: mirrorViews as APIEndpointConfig['consoleViews'] },
                /* suppressEvents */ true
            );
        } catch (err) {
            this.log(`[saveConsoleViews] endpoint mirror skipped: ${err instanceof Error ? err.message : String(err)}`);
        }
    }
}
