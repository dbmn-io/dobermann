// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The lookup tables a request template's list and lookup steps read (dobermann#30, James 2026-12-01:
 * `{{uom | list:uom wms}}`, `{{uom:string | lookup:uom tms wms}}`; types from 2026-11-23 to 12-01).
 *
 * Each host says once where its tables are (`useTemplateLookups`: the same store the Hub and Query
 * read), and the tables are read again before a run fills its template or Validate checks it
 * (`refreshTemplateLookups`), so an edit made a moment ago counts. Filling itself is synchronous
 * (modifier-executor.ts), so it reads what was last read here. Small: a table is up to 1,000 rows.
 *
 * The rule for a value is lookup-tables.ts lookupValue, the one Query's Translate values follows:
 * exact text, any column to any other. What `lu` adds: a value that is blank, not in the table,
 * whose To is blank, fails, and says why in words; one in it more than once takes the first row's
 * (the manager for James, 2026-11-23: "if we're looking up, we pick the first one").
 */
import { addLookupRow, lookupColumn, type LookupTable, type LookupTablesReader } from '../services/lookup-tables/lookup-tables';

/** What a list or lookup step offers as valid values (template-rules.js listOffer). */
export interface LookupOffer { table: string; from: string; to?: string; values?: string[]; keys?: string[]; filled?: true }

let read: (() => Promise<LookupTable[]>) | undefined;
let write: Pick<LookupTablesReader, 'list' | 'addRow'> | undefined;
let tables: LookupTable[] = [];

/** Where this host's lookup tables are: every table, whole; and the store, for Map's "+ Add" (#30). */
export function useTemplateLookups(source: () => Promise<LookupTable[]>, store?: Pick<LookupTablesReader, 'list' | 'addRow'>): void {
    read = source;
    write = store;
}

/** Map's "+ Add" (James, 2026-12-01): a row for a value a list or lookup step didn't have; the tables read again after. */
export async function addTemplateLookupRow(add: { table: string; from: string; to?: string; value: string; out?: string }): Promise<{ ok: true } | { ok: false; error: string }> {
    if (!write) return { ok: false, error: "Lookup tables can't be changed here." };
    const added = await addLookupRow(write, add);
    if (added.ok) await refreshTemplateLookups();
    return added;
}

/** Every table a store holds, whole (the store lists them, then reads each). */
export function allTablesOf(store: { list(): Promise<Array<{ id: string }>>; get(id: string): Promise<LookupTable | undefined> }): () => Promise<LookupTable[]> {
    return async () => (await Promise.all((await store.list()).map(t => store.get(t.id)))).filter((t): t is LookupTable => !!t);
}

/** The tables read again (before a run, before Validate); kept as they were when they can't be read. */
export async function refreshTemplateLookups(): Promise<LookupTable[]> {
    if (!read) return tables;
    try { tables = await read(); } catch { /* the last ones read */ }
    return tables;
}

/** The tables as last read (for Run Batch's page: Validate checks there as the run will). */
export function templateLookupTables(): LookupTable[] {
    return tables;
}

/** For tests: the tables as given. */
export function setTemplateLookupTables(list: LookupTable[]): void {
    tables = list;
}

/** Does a template use a list or lookup step anywhere (`| list:uom wms`, `| lookup:uom tms wms`), so the tables are worth reading first? */
export function templateUsesLookups(text: string): boolean {
    return /\|\s*(list|lookup)\s*:\s*[^\s'|}"]/i.test(String(text || ''));
}

/** The lookup tables a template's list and lookup steps name, lower case. */
export function lookupTablesNamed(text: string): Set<string> {
    return new Set(Array.from(String(text || '').matchAll(/\|\s*(?:list|lookup)\s*:\s*([^\s'|}"]+)/gi), m => m[1].trim().toLowerCase()));
}

/** A list or lookup's valid values: its From column's (or its table's one column's), each once. */
export function lookupValuesOf(mod: LookupOffer, list: LookupTable[] = tables): string[] {
    if (mod.values) return [...mod.values];
    // (filled from other fields: what it offers is worked out on the row)
    if (mod.filled) return [];
    const table = list.find(t => t.name.trim().toLowerCase() === mod.table.trim().toLowerCase());
    if (!table) return [];
    const from = mod.from ? lookupColumn(table, mod.from) : (table.columns.length === 1 ? table.columns[0] : undefined);
    if (!from) return [];
    return [...new Set(table.rows.map(r => r[from.id] ?? '').filter(v => v !== ''))];
}

