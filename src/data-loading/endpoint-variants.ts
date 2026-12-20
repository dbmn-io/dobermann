// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Endpoint variants (dobermann#74).
 *
 * One saved endpoint is a System + method + URL. Its bodies are its variants, stored in `flavours`
 * (the schema's older name for them). The first variant is the default: the sanitiser keeps it in step
 * with the endpoint's own `body`, so everything that reads `endpoint.body` runs the default.
 *
 * A run of another variant is a run of `withVariant(endpoint, id)`: the same endpoint with that variant's
 * body and, where the variant has its own, its query parameters, batch settings and environment-headers
 * switch. Nothing downstream needs to know variants exist.
 *
 * Folding turns several saved endpoints on one System + method + URL into one endpoint whose variants are
 * their bodies. It loses nothing: each variant keeps what differed, its tags, and the ids of the endpoints
 * it came from (`foldedFrom`), so a run recorded against one of them still finds its variant.
 *
 * Pure: no storage, no VS Code. The callers save.
 */
import { createDefaultDataLoadingConfig, type APIEndpointConfig, type Flavour } from './zod-schemas';
import { generateFlavourId } from '../apiConfigManager';

type Endpoint = APIEndpointConfig;
type ViewsByTab = NonNullable<Endpoint['consoleViews']>;

/** The endpoint's variants. A record saved before variants has one: its own body, as "Default". */
export function variantsOf(endpoint: Endpoint): Flavour[] {
    if (endpoint.flavours && endpoint.flavours.length > 0) return endpoint.flavours;
    return [{ id: 'default', name: 'Default', body: endpoint.body, bodyWithComments: endpoint.bodyWithComments }];
}

/** The variant with this id, or the default when the id is missing or no longer there. */
export function findVariant(endpoint: Endpoint, variantId?: string): Flavour {
    const all = variantsOf(endpoint);
    return (variantId && all.find(v => v.id === variantId)) || all[0];
}

/**
 * The endpoint as a run of one variant sees it: that variant's body, and its own query parameters,
 * batch settings and environment-headers switch where it has them. The default variant (or an unknown
 * id) gives the endpoint back unchanged.
 */
export function withVariant(endpoint: Endpoint, variantId?: string): Endpoint {
    const all = variantsOf(endpoint);
    const v = findVariant(endpoint, variantId);
    if (v === all[0]) return endpoint;
    return {
        ...endpoint,
        body: v.body,
        bodyWithComments: v.bodyWithComments,
        ...(v.queryParams ? { queryParams: v.queryParams } : {}),
        ...(v.dataLoadingConfig ? { dataLoadingConfig: v.dataLoadingConfig } : {}),
        ...(v.useEnvironmentHeaders !== undefined ? { useEnvironmentHeaders: v.useEnvironmentHeaders } : {}),
    };
}

/** Which endpoint and variant a recorded endpoint id now means: itself, or the variant it was folded into. */
export function resolveEndpointId(endpoints: readonly Endpoint[], id: string): { endpoint: Endpoint; variantId?: string } | undefined {
    const own = endpoints.find(e => e.id === id);
    if (own) return { endpoint: own };
    for (const endpoint of endpoints) {
        const v = (endpoint.flavours || []).find(f => f.foldedFrom?.includes(id));
        if (v) return { endpoint, variantId: v.id };
    }
    return undefined;
}

/**
 * The path as folding compares it: no trailing `/`, and a path value written as `{id}`, `{{id}}` or
 * `{{id:number}}` counts as the same place. Case is kept (a server may treat `/Order` and `/order` as
 * different), and so is a query string written into the path: `…/send?messageType=A` and
 * `…/send?messageType=B` are sent to different places, and folding them would lose one.
 */
export function foldPath(path: string): string {
    const [base, query] = (path || '').trim().split(/\?(.*)/s);
    let p = base.replace(/\{\{[^}]*\}\}|\{[^}]*\}/g, '{}');
    if (p.length > 1) p = p.replace(/\/+$/, '');
    return query ? `${p}?${query}` : p;
}

/** Endpoints with the same key are one endpoint: System + method + URL. */
export function foldKey(endpoint: Endpoint): string {
    return `${endpoint.systemId || ''}|${endpoint.method}|${foldPath(endpoint.path)}`;
}

export interface FoldGroup {
    key: string;
    /** The endpoint the others fold into: its id, name, headers and settings are kept. */
    keeper: Endpoint;
    /** Every endpoint in the group, the keeper first, in the collection's order. */
    members: Endpoint[];
}

/** Every System + method + URL saved more than once, in the order the collection first meets them. */
export function planFolds(endpoints: readonly Endpoint[]): FoldGroup[] {
    const byKey = new Map<string, Endpoint[]>();
    for (const e of endpoints) {
        const k = foldKey(e);
        const list = byKey.get(k);
        if (list) list.push(e); else byKey.set(k, [e]);
    }
    const groups: FoldGroup[] = [];
    for (const [key, members] of byKey) {
        if (members.length > 1) groups.push({ key, keeper: members[0], members });
    }
    return groups;
}

export interface FoldResult {
    /** The keeper, now holding every member's variants. */
    endpoint: Endpoint;
    /** The other members' ids: the caller removes them. */
    removedIds: string[];
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const envHeaders = (e: Endpoint): boolean => e.useEnvironmentHeaders !== false;

/** A name not yet taken among `taken` (compared without case): `name`, then `name (2)`, `name (3)`… */
function freeName(name: string, taken: Set<string>): string {
    let candidate = name;
    for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${name} (${n})`;
    taken.add(candidate.toLowerCase());
    return candidate;
}

/**
 * Folds one group. The keeper's own variants come first, unchanged. Each other member's variants follow,
 * named after that member (its only variant takes the member's name; several are "member · variant"),
 * with that member's description and tags, and with the query parameters, batch settings or
 * environment-headers switch it had where they differ from the keeper's. Console views are merged by
 * name, the keeper's winning. The highest sequence counters are kept, so no generated value repeats.
 */
export function foldGroup(group: FoldGroup): FoldResult {
    const keeper = group.keeper;
    const taken = new Set<string>();
    // A copied endpoint carries the same variant ids as the one it was copied from: each id must be one variant
    const ids = new Set<string>();
    const freeId = (id: string): string => {
        const out = ids.has(id) ? generateFlavourId() : id;
        ids.add(out);
        return out;
    };
    const variants: Flavour[] = variantsOf(keeper).map((v, i) => ({
        ...v,
        id: freeId(v.id === 'default' ? `fold_${keeper.id}` : v.id),
        // A lone "Default" is better named after the endpoint it was
        name: freeName(v.name === 'Default' ? keeper.name : v.name, taken),
        ...(i === 0 && !v.tags && keeper.tags?.length ? { tags: keeper.tags } : {}),
    }));

    let views: ViewsByTab | undefined = keeper.consoleViews ? structuredClone(keeper.consoleViews) : undefined;
    let sequenceCounter = keeper.sequenceCounter || 0;
    const arrayCounters: Record<string, number> = { ...(keeper.arraySequenceCounters || {}) };

    for (const member of group.members) {
        if (member === keeper) continue;
        const own = variantsOf(member);
        own.forEach((v, i) => {
            const label = own.length === 1 || v.name === 'Default' ? member.name : `${member.name} · ${v.name}`;
            const variant: Flavour = {
                ...v,
                id: freeId(v.id === 'default' ? `fold_${member.id}` : v.id),
                name: freeName(label, taken),
                ...(!v.description && member.description ? { description: member.description } : {}),
                ...(!v.tags && member.tags?.length ? { tags: member.tags } : {}),
                ...(!v.queryParams && !same(member.queryParams, keeper.queryParams) ? { queryParams: member.queryParams } : {}),
                // (an endpoint with no batch settings ran on the defaults: its variant keeps them, not the keeper's)
                ...(!v.dataLoadingConfig && !same(member.dataLoadingConfig, keeper.dataLoadingConfig)
                    ? { dataLoadingConfig: member.dataLoadingConfig || createDefaultDataLoadingConfig() } : {}),
                ...(v.useEnvironmentHeaders === undefined && envHeaders(member) !== envHeaders(keeper)
                    ? { useEnvironmentHeaders: envHeaders(member) } : {}),
                ...(i === 0 ? { foldedFrom: [...(v.foldedFrom || []), member.id] } : {}),
            };
            variants.push(variant);
        });
        views = mergeViews(views, member.consoleViews);
        sequenceCounter = Math.max(sequenceCounter, member.sequenceCounter || 0);
        for (const [path, n] of Object.entries(member.arraySequenceCounters || {})) {
            arrayCounters[path] = Math.max(arrayCounters[path] || 0, n);
        }
    }

    const tags = Array.from(new Set(variants.flatMap(v => v.tags || [])));
    return {
        endpoint: {
            ...keeper,
            body: variants[0].body,
            bodyWithComments: variants[0].bodyWithComments,
            flavours: variants,
            // The endpoint's own tags are every variant's, so the Hub still finds it under each
            ...(tags.length ? { tags } : {}),
            ...(views ? { consoleViews: views } : {}),
            sequenceCounter,
            arraySequenceCounters: arrayCounters,
        },
        removedIds: group.members.filter(m => m !== keeper).map(m => m.id),
    };
}

type Named = { name?: string };
type TabLike = { views?: Named[]; searches?: Named[] } & Record<string, unknown>;

/** `extra`'s named items added to `into`'s; a name `into` already has keeps `into`'s. */
function addByName(into: TabLike, key: 'views' | 'searches', extra: Named[] | undefined): void {
    if (!extra?.length) return;
    const list = (into[key] ||= []);
    const names = new Set(list.map(v => v.name));
    for (const v of extra) {
        if (!names.has(v.name)) { list.push(structuredClone(v)); names.add(v.name); }
    }
}

/** Views (and saved searches) from `extra` added to `base` per tab, by name; `base`'s win on a clash. */
function mergeViews(base: ViewsByTab | undefined, extra: ViewsByTab | undefined): ViewsByTab | undefined {
    if (!extra) return base;
    if (!base) return structuredClone(extra);
    const out = base as unknown as Record<string, TabLike>;
    for (const [tab, cfg] of Object.entries(extra as unknown as Record<string, TabLike | undefined>)) {
        if (!cfg) continue;
        if (!out[tab]) { out[tab] = structuredClone(cfg); continue; }
        addByName(out[tab], 'views', cfg.views);
        addByName(out[tab], 'searches', cfg.searches);
    }
    return out as unknown as ViewsByTab;
}

/** Folds every group in the collection: the keepers in place, the other members gone. */
export function foldAll(endpoints: readonly Endpoint[]): { endpoints: Endpoint[]; folded: number; groups: number } {
    const groups = planFolds(endpoints);
    if (!groups.length) return { endpoints: [...endpoints], folded: 0, groups: 0 };
    const replace = new Map<string, Endpoint>();
    const remove = new Set<string>();
    for (const g of groups) {
        const r = foldGroup(g);
        replace.set(g.keeper.id, r.endpoint);
        r.removedIds.forEach(id => remove.add(id));
    }
    return {
        endpoints: endpoints.filter(e => !remove.has(e.id)).map(e => replace.get(e.id) || e),
        folded: remove.size,
        groups: groups.length,
    };
}

/** "Endpoint · Variant" for a variant other than the default; the endpoint's name for the default. */
export function variantLabel(endpoint: Endpoint, variantId?: string): string {
    const all = variantsOf(endpoint);
    const v = findVariant(endpoint, variantId);
    return v === all[0] || all.length < 2 ? endpoint.name : `${endpoint.name} · ${v.name}`;
}

/**
 * The endpoint a run of one variant sends (`withVariant`), named for History and the Console as
 * "Endpoint · Variant" (dobermann#74: History says which variant ran). The default runs as the endpoint.
 */
export function runOfVariant(endpoint: Endpoint, variantId?: string): Endpoint {
    const run = withVariant(endpoint, variantId);
    const name = variantLabel(endpoint, variantId);
    return run === endpoint && name === endpoint.name ? endpoint : { ...run, name };
}

/**
 * The update that saves `patch` (a body, batch settings) to one variant: the endpoint's own fields for the
 * default (the sanitiser keeps the default variant in step), else that variant inside `flavours`.
 */
export function writeToVariant(
    endpoint: Endpoint,
    variantId: string | undefined,
    patch: Partial<Pick<Endpoint, 'body' | 'bodyWithComments' | 'dataLoadingConfig'>>
): Partial<Endpoint> {
    const all = variantsOf(endpoint);
    const v = findVariant(endpoint, variantId);
    if (v === all[0]) return patch;
    return { flavours: all.map(f => (f.id === v.id ? { ...f, ...patch } : f)) };
}

/**
 * A change made to the endpoint as one variant runs it (a template rename, Map's chains written in): `edit` is given
 * that variant's view and returns it changed. For the default, the whole edited endpoint, as before variants; for
 * another, its body and batch settings go into the variant, and only what all variants share (the path) to the endpoint.
 */
export function editVariant(endpoint: Endpoint, variantId: string | undefined, edit: (view: Endpoint) => Endpoint): Partial<Endpoint> {
    const all = variantsOf(endpoint);
    const v = findVariant(endpoint, variantId);
    if (v === all[0]) return edit(endpoint);
    const view = withVariant(endpoint, v.id);
    const done = edit(view);
    return {
        ...(done.path !== view.path ? { path: done.path } : {}),
        ...writeToVariant(endpoint, v.id, { body: done.body, bodyWithComments: done.bodyWithComments, dataLoadingConfig: done.dataLoadingConfig })
    };
}
