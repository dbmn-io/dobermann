// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Run Batch into a lookup table (James, 2026-12-24: "use the run batch… target's not an endpoint, the target is a
 * table"). Run Batch reads its fields from its target's body, so a table stands in as one: a field per column, each
 * optional. Source, Map and Validate then work as they do for an endpoint, and Validate, the last step, loads the rows.
 *
 * A new table's columns are the file's headings, renamed on Map if wanted; the ones left unmapped there are left out.
 */
import {
    LOOKUP_COLUMN_NAME_MAX, LOOKUP_MAX_ROWS, lookupTableProblem, type LookupColumn, type LookupTable, type LookupTablesStore
} from '../../services/lookup-tables/lookup-tables';

/** The table rows go into; no id: a new one, made from the file as it loads. */
export interface TableTarget {
    id?: string;
    name: string;
    columns: LookupColumn[];
    /** How many rows it holds now. */
    rows: number;
    /** Import a table: the tables Map can load into instead of a new one (James, 2026-12-24). */
    choices?: Array<{ id: string; name: string; rows: number }>;
    /** It was picked because the file has its columns. */
    found?: boolean;
}

/** What stands in for the endpoint: only what Run Batch reads of one. */
export interface TableAsEndpoint { id: string; name: string; method: string; path: string; body: string }

const NEW_TABLE = 'new';
const TAB_PREFIX = 'table:';

/** The Run Batch tab's id for a table (the Hub keys its batch tabs by endpoint id). */
export const tableTabRef = (id?: string): string => `${TAB_PREFIX}${id || NEW_TABLE}`;
/** The table a batch tab is for: its id, '' for a new one, or undefined when the tab is an endpoint's. */
export function tableOfTabRef(ref: string): string | undefined {
    if (!ref.startsWith(TAB_PREFIX)) return undefined;
    const id = ref.slice(TAB_PREFIX.length);
    return id === NEW_TABLE ? '' : id;
}

export const targetOf = (table?: LookupTable): TableTarget => (table
    ? { id: table.id, name: table.name, columns: table.columns.map(c => ({ ...c })), rows: table.rows.length }
    : { name: 'New lookup table', columns: [], rows: 0 });

/** The table as Run Batch reads a target: its columns are the body's keys, each `{{}}` taking its key's name. */
export function tableAsEndpoint(target: TableTarget): TableAsEndpoint {
    const body = Object.fromEntries(target.columns.map(c => [c.name, '{{:string opt}}']));
    return { id: tableTabRef(target.id), name: target.name, method: '', path: '', body: JSON.stringify(body) };
}

/** A heading as a column's name, written bare in a lookup: `Max Weight (kg)` → `max_weight_kg` (no spaces: James, 2026-12-24). */
const asColumnName = (heading: string): string => heading.toLowerCase().replace(/[^\p{L}\p{N}_.-]+/gu, '_').replace(/^_+|_+$/g, '');

/** A file's headings as a new table's columns: no spaces, cut to a column name's length, each named differently. */
export function columnsFromHeadings(headings: readonly string[]): Array<LookupColumn & { heading: string }> {
    const taken = new Set<string>();
    return headings.map((heading, i) => {
        const base = asColumnName(heading).slice(0, LOOKUP_COLUMN_NAME_MAX).replace(/_$/, '') || `column_${i + 1}`;
        let name = base;
        for (let n = 2; taken.has(name.toLowerCase()); n++) {
            const tail = `_${n}`;
            name = base.slice(0, LOOKUP_COLUMN_NAME_MAX - tail.length) + tail;
        }
        taken.add(name.toLowerCase());
        return { id: `c${i + 1}`, name, heading };
    });
}

const partsOf = (name: string): string[] => asColumnName(name.replace(/(\p{Ll})(\p{Lu})/gu, '$1_$2')).split(/[_.-]+/).filter(Boolean);

/**
 * The file's heading for each of a table's columns, by index, or -1; none used twice. The same name first, however it is
 * spaced (`Ship Code`, `shipCode`: ship_code), then one whose words are all in the other (`Store`: store_code) where only
 * one heading fits. `named`: how many had the same name.
 */
export function matchColumns(columns: readonly LookupColumn[], headings: readonly string[]): { at: number[]; named: number } {
    const heads = headings.map(partsOf);
    const cols = columns.map(c => partsOf(c.name));
    const used = new Set<number>();
    const at = cols.map(words => {
        const i = heads.findIndex((h, n) => !used.has(n) && h.length > 0 && h.join('') === words.join(''));
        if (i >= 0) used.add(i);
        return i;
    });
    const named = used.size;
    const within = (a: string[], b: string[]) => a.length > 0 && a.every(w => b.includes(w));
    const alike = (a: string[], b: string[]) => within(a, b) || within(b, a);
    const open = cols.map((_, c) => c).filter(c => at[c] < 0);
    const free = heads.map((_, h) => h).filter(h => !used.has(h));
    for (const c of open) {
        const fits = free.filter(h => alike(cols[c], heads[h]));
        if (fits.length === 1 && open.filter(o => alike(cols[o], heads[fits[0]])).length === 1) at[c] = fits[0];
    }
    return { at, named };
}

/**
 * The table a file belongs in: every column of it is in the file. A file with more columns than the table counts only when
 * the names are the same (a wide file has a word in common with too many tables). The most columns by name wins.
 */
export function tableForFile<T extends Pick<LookupTable, 'columns'>>(tables: readonly T[], headings: readonly string[]): T | undefined {
    let best: { table: T; named: number } | undefined;
    for (const table of tables) {
        const { at, named } = matchColumns(table.columns, headings);
        if (!at.length || at.includes(-1)) continue;
        if (named < at.length && at.length !== headings.length) continue;
        if (!best || named > best.named) best = { table, named };
    }
    return best?.table;
}

export interface TableLoad {
    /** A new table's name. */
    name?: string;
    how: 'add' | 'replace';
    /** The columns the rows hold, by name, in the rows' order. */
    columns: string[];
    rows: string[][];
}

/** Load the rows. A row the table has already, every column the same, is left out. Refused in words, with nothing changed. */
export async function loadIntoTable(store: LookupTablesStore, target: TableTarget, load: TableLoad): Promise<{ table: LookupTable; added: number; repeats: number }> {
    const kept = target.id ? await store.get(target.id) : undefined;
    if (target.id && !kept) throw new Error('This lookup table has been deleted.');
    const columns: LookupColumn[] = kept ? kept.columns : load.columns.map((name, i) => ({ id: `c${i + 1}`, name }));
    // (a column named with a quote or a backslash comes back as the body writes it)
    const same = (sent: string, name: string) => sent === name || sent === JSON.stringify(name).slice(1, -1);
    const at = columns.map(c => load.columns.findIndex(n => same(n, c.name)));
    if (kept && at.every(i => i < 0)) throw new Error(`${kept.name}'s columns have changed. Open the import again.`);
    const rows = kept && load.how === 'add' ? [...kept.rows] : [];
    const keyOf = (row: Record<string, string>) => JSON.stringify(columns.map(c => row[c.id] ?? ''));
    const seen = new Set(rows.map(keyOf));
    let added = 0;
    let repeats = 0;
    for (const values of load.rows) {
        const row = Object.fromEntries(columns.map((c, i) => [c.id, at[i] < 0 ? '' : String(values[at[i]] ?? '')]));
        if (Object.values(row).every(v => v === '')) continue;
        const key = keyOf(row);
        if (seen.has(key)) { repeats++; continue; }
        seen.add(key);
        rows.push(row);
        added++;
    }
    const name = kept ? kept.name : String(load.name ?? '').trim();
    if (rows.length > LOOKUP_MAX_ROWS) {
        throw new Error(`A lookup table has up to ${LOOKUP_MAX_ROWS.toLocaleString('en-AU')} rows, and this would make ${rows.length.toLocaleString('en-AU')}.`);
    }
    // (checked before a new table is made, so one that can't hold the rows is never left behind empty)
    const problem = lookupTableProblem({ name, columns, rows });
    if (problem) throw new Error(problem);
    const table = kept ?? await store.create(name, columns.map(c => c.name));
    return { table: await store.save({ ...table, rows }), added, repeats };
}
