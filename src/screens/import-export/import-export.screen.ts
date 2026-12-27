// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Import and Export (dbmn-platform#482): one screen, a Hub tab, and this is its host side, shared by VS Code, the
 * web app and the desktop app. The page (webviews/import-export/import-export-page.js) sends what the user chose; this works out
 * what the file holds and what importing it will do (services/import-export/import-review.ts), and the page
 * draws what it is sent.
 *
 *   page → host   { type: 'importExport', action }
 *     ready                                              → state
 *     file      name, data (the file's bytes)            → a review
 *     options   tags, systemId, existing, foldersAsTags, headers, names, systems   → the review again
 *     import    ids, objects, reports (what is ticked)   → imported
 *     export    endpoints, environments, queries, lookups (ids), includeCredentials, systemRules (System ids) → exported
 *     openQuery id                                       a query just imported, in its tab
 *     reveal    path                                     the saved file, in its folder
 *     show      search                                   the Hub's Endpoints list, on that search
 *     reset                                              the file is forgotten
 *   host → page   { type: 'importExport', event: 'state' | 'review' | 'imported' | 'exported' | 'error' }
 *
 * #62: a System's rules travel with its endpoints and environments when the user ticks "Include <system>'s rules"
 * (state carries each System's rule count for that). On import, a System here that lacks some of the file's rules
 * is asked about (showModal) before any is added; a System the import itself created takes them all.
 *
 * Nothing of VS Code's: what differs between the apps comes through the ports.
 */

import { importObjects, objectsFile, reviewObjects, sharedKey } from '../../data-loading/objects-share';
import { findObject, objectsPlaced, type BusinessObject } from '../../data-loading/business-objects';
import { generateObjectId } from '../../businessObjectManager';
import { APIEndpointConfig } from '../../apiConfigManager';
import { EnvironmentConfig } from '../../environmentManager';
import { ExistingChoice } from '../../services/import-export/endpoint-import-plan';
import { IImportExportService, ImportItem, ImportPackage } from '../../services/import-export/import-export.service.interface';
import { ImportReview, ReviewOptions, ReviewOverrides, reviewImport } from '../../services/import-export/import-review';
import { EndpointLostData, PostmanCollectionParser } from '../../services/postman-import/postman-collection-parser';
import { normaliseTags } from '../../utils/tag-normalizer';
import { chosenRules, systemRulesModal } from '../../services/import-export/system-rules';
import { DbmnModalResult, DbmnModalSpec } from '../modal.types';
import { getQuery, importQueryCopy, listQueries, queryForSupport, type QueryEnvironmentRef, type QueryState } from '../../services/query/query-store';
import type { LookupTable, LookupTablesStore } from '../../services/lookup-tables/lookup-tables';
import { endpointsReadBy, lookupKey, lookupsReadBy, planLookup, queryKey, relinkLookups, reviewReports, type LookupLink } from '../../services/import-export/reports-share';

export interface ImportExportPorts {
    /** To the Hub's page. */
    post(message: Record<string, unknown>): void;
    service: Pick<IImportExportService, 'parseImportFile' | 'validateImportPackage' | 'executeImportWithSelection' | 'exportToZip' | 'systemRulesToOffer' | 'addSystemRules'>;
    endpoints(): Promise<APIEndpointConfig[]>;
    environments(): Promise<EnvironmentConfig[]>;
    /** Each System, and how many response rules it has (#62: Export offers to include them). */
    systems(): Promise<Array<{ id: string; name: string; rules?: number }>>;
    /** A DbmnModal in this screen (#62: which of a file's rules to add to a System). Absent: none are added. */
    showModal?(spec: DbmnModalSpec): Promise<DbmnModalResult>;
    /** The System the Hub is on. */
    activeSystemId(): Promise<string | undefined>;
    /** Show a saved file in its folder. Absent where the browser downloads it. */
    reveal?(path: string): Promise<void>;
    /** The catalogue changed: the Hub's lists are drawn again. */
    changed?(): Promise<void> | void;
    /** The Hub's Endpoints list, searched (Done's "Show them in Endpoints"). */
    showEndpoints?(search: string): Promise<void> | void;
    /** dobermann#74: business objects, so a file's objects are imported beside those here. Absent: they are not. */
    objects?: { getAllObjects(): Promise<BusinessObject[]>; setObjects(objects: BusinessObject[]): Promise<void> };
    /** dobermann#74: a System made by name, for an imported object on one not here (and no endpoint made it). */
    addSystem?(name: string): Promise<unknown>;
    /** Queries and lookup tables, so a file carries them too. Absent: they are not offered. */
    reports?: { state(): QueryState; lookups: Pick<LookupTablesStore, 'list' | 'get' | 'addWhole' | 'save'> };
    /** Open a query (Done's "Open the query"). */
    openQuery?(id: string): Promise<void> | void;
}

export interface ImportExportScreen {
    handle(message: Record<string, unknown>): Promise<void>;
    /** dobermann#74: a file dropped or pasted anywhere in DBMN, to review (held until the page is listening). */
    file(name: string, base64: string): Promise<void>;
    dispose(): void;
}

interface LoadedFile {
    name: string;
    kind: 'postman' | 'dbmn';
    /** A Postman collection's text, parsed again when Headers is switched. */
    postmanText?: string;
    package: ImportPackage;
    lost: Record<string, EndpointLostData>;
    title: string;
    folders: string[];
}

interface Chosen extends ReviewOptions {
    headers: boolean;
}

const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);
const record = (value: unknown): Record<string, string> => {
    const out: Record<string, string> = {};
    if (value && typeof value === 'object') {
        for (const [key, v] of Object.entries(value as Record<string, unknown>)) if (typeof v === 'string') out[key] = v;
    }
    return out;
};

/** The file's bytes, however the page's message carried them. */
export function bytesOf(data: unknown): Uint8Array {
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (Array.isArray(data)) return Uint8Array.from(data as number[]);
    if (data && typeof data === 'object') {
        const held = data as { data?: unknown; buffer?: unknown; byteLength?: number };
        if (Array.isArray(held.data)) return Uint8Array.from(held.data as number[]);
        if (held.buffer instanceof ArrayBuffer) return new Uint8Array(held.buffer);
        // (a typed array that crossed a message as a plain object: { 0: 80, 1: 75, … })
        const values = Object.values(data as Record<string, unknown>);
        if (values.length && values.every(v => typeof v === 'number')) return Uint8Array.from(values as number[]);
    }
    if (typeof data === 'string') return new TextEncoder().encode(data);
    return new Uint8Array();
}

export function createImportExportScreen(ports: ImportExportPorts): ImportExportScreen {
    let file: LoadedFile | undefined;
    let chosen: Chosen = { headers: false };
    let overrides: ReviewOverrides = {};
    let review: ImportReview | undefined;

    const fail = (message: string) => ports.post({ type: 'importExport', event: 'error', message });

    /** The ids of the objects an endpoint's body places, found in its System (James, 2026-12-24: they go with it). */
    const objectIdsOf = (endpoint: APIEndpointConfig, objects: readonly BusinessObject[]): string[] =>
        objectsPlaced(endpoint.body).flatMap(name => { const o = findObject(objects, name, endpoint.systemId); return o ? [o.id] : []; });

    /** Every lookup table here, whole. */
    const lookupTables = async (): Promise<LookupTable[]> => {
        const store = ports.reports?.lookups;
        if (!store) return [];
        return (await Promise.all((await store.list()).map(t => store.get(t.id)))).filter((t): t is LookupTable => !!t);
    };
    const environmentRefs = async (): Promise<QueryEnvironmentRef[]> =>
        (await ports.environments()).map(e => ({ id: e.id, name: e.name, secretVariables: (e as { secretVariables?: string[] }).secretVariables ?? [] }));

    const pushState = async (): Promise<void> => {
        const [endpoints, environments, systems, activeSystemId, objects] = await Promise.all([
            ports.endpoints(), ports.environments(), ports.systems(), ports.activeSystemId(), ports.objects?.getAllObjects() ?? Promise.resolve([])]);
        const tables = (await ports.reports?.lookups.list()) ?? [];
        // (what an endpoint sends, and the lookup tables it and those objects read: ticked with it)
        const placed = (e: APIEndpointConfig) => {
            const ids = objectIdsOf(e, objects);
            const lookups = lookupsReadBy([e.body, (e as { bodyWithComments?: string }).bodyWithComments, e.path, e.headers, e.queryParams, objects.filter(o => ids.includes(o.id)).map(o => o.variants)], tables);
            return { ...(ids.length ? { objects: ids } : {}), ...(lookups.length ? { lookups } : {}) };
        };
        const queries = ports.reports ? listQueries(ports.reports.state()) : [];
        ports.post({
            type: 'importExport', event: 'state', systems, activeSystemId, canReveal: !!ports.reveal,
            objects: objects.map(o => ({ id: o.id, name: o.name, variants: o.variants.length })),
            endpoints: endpoints.map(e => ({ id: e.id, name: e.name, method: e.method, path: e.path, tags: normaliseTags(e.tags), systemId: e.systemId, ...placed(e) })),
            environments: environments.map(e => ({ id: e.id, name: e.name, systemId: e.systemId, baseUrl: e.baseUrl })),
            hasReports: !!ports.reports,
            queries: queries.map(q => ({ id: q.id, name: q.name, views: q.sources.map(s => s.run ? `${s.name} (${s.run})` : s.name).join(', '), files: q.sources.filter(s => s.file).map(s => s.file!.name).join(', '), endpoints: endpointsReadBy(q), lookups: lookupsReadBy(q, tables) })),
            lookups: tables.map(t => ({ id: t.id, name: t.name, columns: t.columns.map(c => c.name).join(', '), rows: t.rows }))
        });
    };

    const pushReview = async (): Promise<void> => {
        if (!file) return;
        const [endpoints, environments] = await Promise.all([ports.endpoints(), ports.environments()]);
        review = reviewImport(file.package, endpoints, environments, chosen, overrides, file.lost);
        // dobermann#74: the file's objects, against those here (a System not here yet is made by the import)
        const shared = file.package.objects ?? [];
        const objectRows = shared.length && ports.objects
            ? reviewObjects(shared, await ports.objects.getAllObjects(), await systemIdByName())
            : [];
        const queries = file.package.queries ?? [], lookups = file.package.lookups ?? [];
        const reports = ports.reports && (queries.length || lookups.length)
            ? reviewReports(queries, lookups, {
                tables: await lookupTables(), queries: listQueries(ports.reports.state()).map(q => q.name),
                endpoints: [...endpoints, ...file.package.endpoints.endpoints], environments: [...environments, ...file.package.environments.environments]
            })
            : [];
        ports.post({
            type: 'importExport', event: 'review',
            file: { name: file.name, kind: file.kind, title: file.title, folders: file.folders,
                endpoints: file.package.endpoints.endpoints.length, environments: file.package.environments.environments.length },
            options: { tags: chosen.tags ?? [], systemId: chosen.systemId ?? '', existing: chosen.existing ?? 'update', foldersAsTags: chosen.foldersAsTags !== false, headers: chosen.headers },
            rows: review.rows, alreadyHere: review.alreadyHere, objects: objectRows, reports
        });
    };

    /** The System here of a name (case ignored). */
    const systemIdByName = async (): Promise<(name: string) => string | undefined> => {
        const systems = await ports.systems();
        return name => systems.find(s => s.name.trim().toLowerCase() === name.trim().toLowerCase())?.id;
    };

    const parsePostman = (name: string, json: string, headers: boolean): LoadedFile => {
        const parsed = new PostmanCollectionParser().parse(json, { includeHeaders: headers });
        const endpoints = parsed.importPackage.endpoints.endpoints;
        const folders = Array.from(new Set(endpoints.map(e => e.folder).filter((f): f is string => !!f)));
        return { name, kind: 'postman', postmanText: json, package: parsed.importPackage, lost: parsed.lostByEndpointId, title: parsed.collectionName || name.replace(/(\.postman_collection)?\.json$/i, ''), folders };
    };

    const load = async (name: string, data: unknown): Promise<void> => {
        const bytes = bytesOf(data);
        if (!bytes.length) return fail('That file is empty.');
        const activeSystemId = await ports.activeSystemId();
        overrides = {};
        // A zip starts "PK": a DBMN export. Anything else is read as a Postman collection
        if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
            const importPackage = await ports.service.parseImportFile(bytes);
            const validation = await ports.service.validateImportPackage(importPackage);
            if (!validation.valid) return fail(`This file can't be imported: ${validation.errors.map(e => e.message).join('; ')}`);
            file = { name, kind: 'dbmn', package: importPackage, lost: {}, title: name.replace(/(\.dbmn)?\.zip$|\.dbmn$/i, ''), folders: [] };
            // A DBMN export says which System each endpoint is on, by name: kept unless the user picks one
            chosen = { headers: false, tags: [], existing: 'update', foldersAsTags: true };
        } else {
            let json = new TextDecoder().decode(bytes);
            if (json.charCodeAt(0) === 0xfeff) json = json.slice(1);
            file = parsePostman(name, json, false);
            // Tagged with the collection's name to begin with, so the import can be found again; on the Hub's System
            chosen = { headers: false, tags: normaliseTags([file.title]), systemId: activeSystemId, existing: 'update', foldersAsTags: true };
        }
        await pushReview();
    };

    const setOptions = async (msg: Record<string, unknown>): Promise<void> => {
        if (!file) return;
        const headers = msg.headers === true;
        if (file.kind === 'postman' && headers !== chosen.headers && file.postmanText) {
            // The collection read again, with or without its headers. Each request keeps the id it had (the same
            // text gives the same requests in the same order), so the rows ticked, renamed or moved stay so
            const before = file.package.endpoints.endpoints.map(e => e.id);
            const again = parsePostman(file.name, file.postmanText, headers);
            const lost: Record<string, EndpointLostData> = {};
            again.package.endpoints.endpoints.forEach((endpoint, i) => {
                const id = before[i] ?? endpoint.id;
                if (again.lost[endpoint.id]) lost[id] = again.lost[endpoint.id];
                endpoint.id = id;
            });
            file = { ...again, lost };
        }
        const existing = text(msg.existing);
        chosen = {
            headers, tags: normaliseTags(strings(msg.tags)), systemId: text(msg.systemId),
            existing: (existing === 'both' || existing === 'skip' ? existing : 'update') as ExistingChoice,
            foldersAsTags: msg.foldersAsTags !== false
        };
        overrides = { names: record(msg.names), systems: record(msg.systems) };
        await pushReview();
    };

    const runImport = async (ids: string[], objectKeys: string[] = [], reportKeys: string[] = []): Promise<void> => {
        if (!file || !review) return fail('Choose a file first.');
        const wanted = new Set(ids);
        const picked: Array<{ id: string; item: ImportItem }> = [];
        review.items.forEach((item, id) => {
            if (!wanted.has(id)) return;
            // Folders not wanted as tags: the folder goes, so nothing downstream turns it into one
            const importItem = item.type === 'endpoint' && chosen.foldersAsTags === false
                ? (({ folder: _folder, ...rest }) => rest)(item.importItem as APIEndpointConfig) as APIEndpointConfig
                : item.importItem;
            picked.push({ id, item: { ...item, importItem } });
        });
        const shared = file.package.objects ?? [];
        const objectsWanted = ports.objects ? objectKeys.filter(k => shared.some(o => sharedKey(o) === k)) : [];
        const reportsWanted = new Set(ports.reports ? reportKeys : []);
        if (!picked.length && !objectsWanted.length && !reportsWanted.size) return fail('Nothing is ticked to import.');
        const systemsBefore = new Set((await ports.systems()).map(s => s.id));
        const result = picked.length
            ? await ports.service.executeImportWithSelection(picked.map(p => p.item))
            : { success: true, imported: [], errors: [] as string[], warnings: [] as string[] };
        // dobermann#74: the objects ticked (a System none of the endpoints made is made here, by its name)
        let objectsDone: { added: number; variantsAdded: number; skipped: string[] } | undefined;
        if (objectsWanted.length && ports.objects) {
            for (const name of new Set(shared.filter(o => objectsWanted.includes(sharedKey(o))).map(o => o.systemName))) {
                if (!(await systemIdByName())(name)) await ports.addSystem?.(name);
            }
            const done = importObjects(shared, await ports.objects.getAllObjects(), await systemIdByName(), generateObjectId, objectsWanted);
            if (done.added || done.variantsAdded) await ports.objects.setObjects(done.objects);
            objectsDone = { added: done.added, variantsAdded: done.variantsAdded, skipped: done.skipped };
        }
        const reports = await importReports(file.package, reportsWanted, picked);
        const rulesAdded = result.imported.length ? await importSystemRules(file.package, systemsBefore) : [];
        const failed = (item: ImportItem) => result.errors.some(e => e.includes(`"${item.importItem.name}"`));
        const results: Record<string, string> = {};
        picked.forEach(({ id, item }) => { results[id] = failed(item) ? 'Failed' : item.action === 'update' ? 'Updated' : 'Imported'; });
        await ports.changed?.();
        ports.post({ type: 'importExport', event: 'imported', results, errors: [...result.errors, ...(objectsDone?.skipped ?? []), ...reports.problems], warnings: result.warnings ?? [], rows: review.rows, tags: chosen.tags ?? [], rulesAdded, objects: objectsDone, reports: reportsWanted.size ? reports : undefined, canOpenQuery: !!ports.openQuery });
        await pushState();
    };

    /**
     * The file's lookup tables and queries ticked, after its endpoints and environments are written: a query finds
     * both by name, its endpoint by the name it was given here (one renamed in the review, or kept beside another).
     */
    const importReports = async (importPackage: ImportPackage, wanted: Set<string>, picked: Array<{ id: string; item: ImportItem }>) => {
        const done = { queries: [] as Array<{ id: string; name: string }>, tablesAdded: 0, rowsAdded: 0, problems: [] as string[] };
        if (!ports.reports || !wanted.size) return done;
        const links = new Map<string, LookupLink>();
        for (const table of importPackage.lookups ?? []) {
            const plan = planLookup(table, await lookupTables());
            // (not ticked, but here already: a query's Translate values still finds it)
            if (plan.here && !plan.problem) links.set(table.id, { id: plan.here.id, columns: plan.columns });
            if (!wanted.has(lookupKey(table.name))) continue;
            try {
                if (plan.problem) throw new Error(plan.problem);
                if (plan.here) {
                    if (plan.rows.length) await ports.reports.lookups.save({ ...plan.here, rows: [...plan.here.rows, ...plan.rows] });
                    done.rowsAdded += plan.rows.length;
                } else {
                    links.set(table.id, { id: (await ports.reports.lookups.addWhole(table)).id, columns: plan.columns });
                    done.tablesAdded += 1;
                }
            } catch (error) { done.problems.push(`Lookup table "${table.name}": ${error instanceof Error ? error.message : String(error)}`); }
        }
        const nameHere = new Map(picked.filter(p => p.item.type === 'endpoint').map(p => [p.id, p.item.importItem.name]));
        const [environments, endpoints] = await Promise.all([environmentRefs(), ports.endpoints()]);
        for (const [i, copy] of (importPackage.queries ?? []).entries()) {
            if (!wanted.has(queryKey(i))) continue;
            const linked = relinkLookups(copy, links);
            linked.query.sources?.forEach(s => { s.endpointName = nameHere.get(s.endpointId) ?? s.endpointName; });
            const made = await importQueryCopy(ports.reports.state(), JSON.stringify(linked), environments, endpoints);
            if (made.query) done.queries.push({ id: made.query.id, name: made.query.name });
            else done.problems.push(`Query "${copy.query.name ?? ''}": ${made.problem ?? 'it could not be read'}`);
        }
        return done;
    };

    /**
     * #62: the file's System rules, after its items are written. A System the import created takes them all; one
     * that was here already is asked about, and only the rules ticked are added. Never asked: nothing is added.
     */
    const importSystemRules = async (importPackage: ImportPackage, systemsBefore: Set<string>): Promise<Array<{ system: string; rules: number }>> => {
        const added: Array<{ system: string; rules: number }> = [];
        for (const offer of await ports.service.systemRulesToOffer(importPackage)) {
            let wanted = offer.rules;
            if (systemsBefore.has(offer.systemId)) {
                wanted = ports.showModal ? chosenRules(offer, await ports.showModal(systemRulesModal(offer))) : [];
            }
            const written = await ports.service.addSystemRules(offer.systemId, wanted);
            if (written.length) added.push({ system: offer.systemName, rules: written.length });
        }
        return added;
    };

    const runExport = async (msg: Record<string, unknown>): Promise<void> => {
        const endpoints = strings(msg.endpoints);
        const environments = strings(msg.environments);
        const state = ports.reports?.state();
        const tickedQueries = state ? strings(msg.queries).flatMap(id => { const q = getQuery(state, id); return q ? [q] : []; }) : [];
        const wantedLookups = new Set(strings(msg.lookups));
        const lookups = wantedLookups.size ? (await lookupTables()).filter(t => wantedLookups.has(t.id)).map(({ updatedAt: _at, ...t }) => t) : [];
        if (!endpoints.length && !environments.length && !tickedQueries.length && !lookups.length) return fail('Nothing is ticked to export.');
        const secrets = tickedQueries.length ? await environmentRefs() : [];
        // The objects the ticked endpoints send go in the file whole, every variant, so those endpoints work after Import
        const allObjects = (await ports.objects?.getAllObjects()) ?? [];
        const ticked = (await ports.endpoints()).filter(e => endpoints.includes(e.id));
        const objectIds = Array.from(new Set(ticked.flatMap(e => objectIdsOf(e, allObjects))));
        const objects = objectIds.length ? objectsFile(allObjects, await ports.systems(), objectIds) : undefined;
        const result = await ports.service.exportToZip({
            endpoints, environments, includeConsoleSettings: true, includeCredentials: msg.includeCredentials === true,
            ...(objects?.objects.length ? { objects } : {}),
            ...(tickedQueries.length ? { queries: tickedQueries.map(q => queryForSupport(q, secrets)) } : {}),
            ...(lookups.length ? { lookups } : {}),
            systemRules: strings(msg.systemRules),
            filename: text(msg.filename) ?? `dbmn-export-${new Date().toISOString().slice(0, 10)}`
        });
        if (!result.success) {
            // (the save dialog closed without a file is not an error)
            if (result.error && !/cancel/i.test(result.error)) fail(`Export failed: ${result.error}`);
            else ports.post({ type: 'importExport', event: 'exported', cancelled: true });
            return;
        }
        ports.post({
            type: 'importExport', event: 'exported', path: result.filePath ?? '', endpoints: endpoints.length, environments: environments.length,
            objects: objects?.objects.length ?? 0, queries: tickedQueries.length, lookups: lookups.length,
            credentialsIncluded: result.credentialsIncluded === true, systemRules: result.systemRules ?? []
        });
    };

    // (a file given before the page said it was ready waits for it: the review is then drawn, not lost)
    let pageReady = false;
    let waiting: { name: string; base64: string } | undefined;
    const fromBase64 = (b64: string) => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    return {
        dispose: () => { file = undefined; review = undefined; },
        file: async (name, base64) => {
            if (!pageReady) { waiting = { name, base64 }; return; }
            try { await load(name, fromBase64(base64)); } catch (error) { fail(error instanceof Error ? error.message : String(error)); }
        },
        handle: async msg => {
            if (msg.type !== 'importExport') return;
            try {
                switch (msg.action) {
                    case 'ready': {
                        await pushState();
                        pageReady = true;
                        if (waiting) { const w = waiting; waiting = undefined; await load(w.name, fromBase64(w.base64)); }
                        break;
                    }
                    case 'show': await ports.showEndpoints?.(text(msg.search) ?? ''); break;
                    // (the page sends the file as base64 text: every host's messages carry text unchanged)
                    case 'file': await load(text(msg.name) ?? 'file', typeof msg.base64 === 'string' ? Uint8Array.from(atob(msg.base64), c => c.charCodeAt(0)) : msg.data); break;
                    case 'options': await setOptions(msg); break;
                    case 'import': await runImport(strings(msg.ids), strings(msg.objects), strings(msg.reports)); break;
                    case 'openQuery': if (text(msg.id)) await ports.openQuery?.(text(msg.id)!); break;
                    case 'export': await runExport(msg); break;
                    case 'reveal': if (text(msg.path)) await ports.reveal?.(text(msg.path)!); break;
                    case 'reset': file = undefined; review = undefined; overrides = {}; await pushState(); break;
                }
            } catch (error) {
                fail(error instanceof Error ? error.message : String(error));
            }
        }
    };
}
