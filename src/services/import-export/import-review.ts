// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The Review step of an import (dbmn-platform#482): a row for everything in the file, saying what
 * importing it will do, and the item as it will be written. Worked out again whenever the user
 * changes a choice, a name or a System, so the screen only ever draws what it is given.
 *
 * Pure logic: no vscode APIs.
 */

import { APIEndpointConfig } from '../../apiConfigManager';
import { EnvironmentConfig } from '../../environmentManager';
import { normaliseTags } from '../../utils/tag-normalizer';
import type { EndpointLostData } from '../postman-import/postman-collection-parser';
import { ExistingChoice, planEndpointImports, planEnvironmentImports } from './endpoint-import-plan';
import { ImportOptions, withImportOptions } from './import-options';
import { ImportItem, ImportPackage } from './import-export.service.interface';
import { ViewsLike, viewsAdded } from './import-views';

export type ReviewStatus = 'New' | 'Update' | 'Skip' | 'Left out';

export interface ReviewOptions extends ImportOptions {
    /** What to do with endpoints already here: updated unless given. */
    existing?: ExistingChoice;
}

/** What the user changed on a row, by the item's id in the file. */
export interface ReviewOverrides {
    names?: Record<string, string>;
    systems?: Record<string, string>;
}

export interface ReviewRow {
    /** The item's id in the file. */
    id: string;
    kind: 'endpoint' | 'environment';
    status: ReviewStatus;
    name: string;
    method?: string;
    path?: string;
    baseUrl?: string;
    /** The System it goes on: a System here, or (a DBMN file's own) one by name. */
    systemId?: string;
    systemName?: string;
    /** Tags it has before this import adds any: the endpoint's own here, or the file's. */
    hadTags: string[];
    /** Tags this import adds. */
    addTags: string[];
    note: string;
    /**
     * An Update only: what of the endpoint already here the file would replace ('Body', 'Path', …), empty when
     * the file holds the same thing. The screen shows the two side by side from `was` and `now`.
     */
    changes?: string[];
    was?: EndpointSides;
    /** What the file holds for this endpoint, as it will be written (every endpoint row that can be imported). */
    now?: EndpointSides;
}

/** What of an endpoint an update can replace, as text to show beside the other side. */
export interface EndpointSides {
    method: string;
    path: string;
    body: string;
    headers: string;
    query: string;
}

const pretty = (value: unknown): string => {
    if (value === undefined || value === null || value === '') return '';
    if (typeof value !== 'string') return JSON.stringify(value, null, 2);
    try { return JSON.stringify(JSON.parse(value), null, 2); } catch { return value; }
};
const pairs = (value: unknown): string => {
    if (!value || typeof value !== 'object') return '';
    const entries = Array.isArray(value)
        ? (value as Array<{ key?: string; name?: string; value?: unknown }>).map(h => [h.key ?? h.name ?? '', h.value] as const)
        : Object.entries(value as Record<string, unknown>);
    return entries.map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).sort().join('\n');
};
export function sidesOf(endpoint: APIEndpointConfig): EndpointSides {
    return { method: endpoint.method ?? '', path: endpoint.path ?? '', body: pretty(endpoint.body), headers: pairs(endpoint.headers), query: pairs(endpoint.queryParams) };
}
/** Which parts differ: a body is compared as JSON where it is JSON, so spacing alone is not a change. */
export function changedParts(was: EndpointSides, now: EndpointSides): string[] {
    const parts: Array<[keyof EndpointSides, string]> = [['method', 'Method'], ['path', 'Path'], ['body', 'Body'], ['headers', 'Headers'], ['query', 'Query']];
    return parts.filter(([key]) => was[key] !== now[key]).map(([, label]) => label);
}

export interface ImportReview {
    rows: ReviewRow[];
    /** Each row that can be imported, as it will be written, by row id. */
    items: Map<string, ImportItem>;
    /** How many of the file's endpoints are already here. */
    alreadyHere: number;
}

const flat = <T extends { folder?: string }>(item: T): T => (item.folder ? { ...item, folder: item.folder.replace(/\//g, '-') } : item);

export function reviewImport(
    importPackage: ImportPackage,
    existingEndpoints: APIEndpointConfig[],
    existingEnvironments: EnvironmentConfig[],
    options: ReviewOptions = {},
    overrides: ReviewOverrides = {},
    lost: Record<string, EndpointLostData> = {}
): ImportReview {
    const rows: ReviewRow[] = [];
    const items = new Map<string, ImportItem>();
    const names = overrides.names ?? {};
    const systems = overrides.systems ?? {};
    const hereByName = new Set(existingEndpoints.map(e => e.name.trim().toLowerCase()));
    let alreadyHere = 0;

    // A request with nothing to import (a Postman request with no URL) is listed and left out
    const fromFile = importPackage.endpoints.endpoints.map(flat);
    const usable = fromFile.filter(e => !lost[e.id]?.noUrl);
    const typed = usable.map(e => (names[e.id]?.trim() ? { ...e, name: names[e.id].trim() } : e));
    const planned = planEndpointImports(typed, existingEndpoints, { existing: options.existing });
    const plannedById = new Map(planned.map((item, i) => [usable[i].id, { item, original: usable[i] }]));

    for (const original of fromFile) {
        const loss = lost[original.id];
        const entry = plannedById.get(original.id);
        if (!entry) {
            rows.push({ id: original.id, kind: 'endpoint', status: 'Left out', name: original.name, method: original.method, path: '', hadTags: [], addTags: [], note: 'No URL in the file' });
            continue;
        }
        const { item } = entry;
        const existing = item.existingItem as APIEndpointConfig | undefined;
        if (hereByName.has(original.name.trim().toLowerCase()) || existing) alreadyHere += 1;
        // An endpoint that is updated stays on the System it has, unless the user moves it
        const system = systems[original.id] || existing?.systemId || undefined;
        const written = withImportOptions(item.importItem as APIEndpointConfig, options, system);
        const had = normaliseTags(existing ? existing.tags : (item.importItem as APIEndpointConfig).tags);
        const after = normaliseTags([...(existing?.tags ?? []), ...(written.tags ?? [])]);
        const status: ReviewStatus = item.action === 'update' ? 'Update' : item.action === 'skip' ? 'Skip' : 'New';
        rows.push({
            id: original.id, kind: 'endpoint', status, name: written.name, method: written.method, path: written.path,
            systemId: written.systemId, systemName: (written as APIEndpointConfig & { systemName?: string }).systemName,
            hadTags: had, addTags: status === 'Skip' ? [] : after.filter(t => !had.includes(t)),
            note: [noteFor(original, written, item, names[original.id], loss, options.existing), status === 'Skip' ? '' : viewsNote(written, existing)]
                .filter(Boolean).join(' · ')
        });
        // What the file holds, for the row's details; an update also holds yours, and which parts differ
        const row = rows[rows.length - 1];
        row.now = sidesOf(written);
        if (status === 'Update' && existing) {
            row.was = sidesOf(existing);
            row.changes = changedParts(row.was, row.now);
        }
        if (status !== 'Skip') items.set(original.id, { ...item, importItem: written, selected: true });
    }

    planEnvironmentImports(importPackage.environments.environments.map(flat), existingEnvironments).forEach(item => {
        const environment = item.importItem as EnvironmentConfig;
        rows.push({
            id: environment.id, kind: 'environment', status: item.action === 'update' ? 'Update' : 'New', name: environment.name,
            baseUrl: environment.baseUrl, systemId: environment.systemId, systemName: (environment as EnvironmentConfig & { systemName?: string }).systemName,
            hadTags: [], addTags: [], note: ''
        });
        items.set(environment.id, item);
    });

    return { rows, items, alreadyHere };
}

/** The saved Views the file adds to the endpoint (one already here keeps its own on a name both have). */
function viewsNote(written: APIEndpointConfig, existing: APIEndpointConfig | undefined): string {
    const { added, renamed } = viewsAdded(existing?.consoleViews as ViewsLike | undefined, written.consoleViews);
    if (!added) return '';
    const views = added === 1 ? '1 view' : `${added} views`;
    // (one with the name of one of yours comes in beside it, renamed: yours, and any query reading it, are unchanged)
    const beside = renamed ? `, ${renamed === added ? (added === 1 ? 'renamed' : 'all renamed') : `${renamed} renamed`} "(imported)"` : '';
    return `${existing ? 'Adds' : 'With'} ${views}${beside}`;
}

function noteFor(original: APIEndpointConfig, written: APIEndpointConfig, item: ImportItem, typedName: string | undefined,
    loss: EndpointLostData | undefined, existing: ExistingChoice | undefined): string {
    const notes: string[] = [];
    if (item.action === 'skip') notes.push('Already here');
    if (typedName?.trim() && typedName.trim() !== original.name) notes.push(`Renamed here, from "${original.name}"`);
    else if (written.name !== original.name) {
        notes.push(existing === 'both' && / \(\d+\)$/.test(written.name) ? 'Kept beside the one already here' : 'This name is in the file twice: its folder is added');
    }
    if (loss) {
        const filled = loss.scriptFilled ?? [];
        if (filled.length) notes.push(`From its script: ${filled.slice(0, 3).join(', ')}${filled.length > 3 ? ` and ${filled.length - 3} more` : ''}`);
        else if (loss.preRequestScripts) notes.push('Pre-request script not imported');
        (loss.renamedVariables ?? []).forEach(([was, now]) => notes.push(`{{${was}}} is now {{${now}}}`));
        if (loss.nonRawBodyMode) notes.push(`Body (${loss.nonRawBodyMode}) not imported`);
        if (loss.nonBearerAuthType) notes.push(`Sign-in (${loss.nonBearerAuthType}) not imported`);
        if (loss.testScripts) notes.push('Test script not imported');
    }
    return notes.join(' · ');
}
