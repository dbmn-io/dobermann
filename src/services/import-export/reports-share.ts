// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Queries and lookup tables in a DBMN export (2026-12-27): `queries.json` and `lookup-tables.json` in a `.dbmn.zip`,
 * so one file holds everything a job needs: its endpoints, the query over them and the lookup tables both read. An AI
 * can write the same file (James, 2026-12-27: "it's a zip file… here's the endpoints… the query… a lookup table").
 *
 * A query is written as Copy the query writes it (query-store.ts), so it never holds rows or a secret, and is read
 * by the same code as Import a query. A lookup table holds its rows: they are what it is.
 *
 * Ids are this install's own. A lookup table is matched by its name, as a formula names it. One that isn't here is
 * added; one that is gains the file's rows it lacks, and a code both have keeps the value here. Translate values
 * names its table and columns by id, so a query's are moved onto the ids here (`relinkLookups`).
 *
 * Pure logic: no storage, no vscode APIs.
 */
import { z } from 'zod';
import type { QueryCopy, SavedQuery } from '../query/query-store';
import { lookupTableProblem, type LookupTable } from '../lookup-tables/lookup-tables';

export const QUERIES_FILE = 'queries.json';
export const LOOKUPS_FILE = 'lookup-tables.json';
export const REPORTS_FILE_VERSION = '1.0.0';

export type SharedLookup = Omit<LookupTable, 'updatedAt'>;

const SharedLookupSchema = z.object({
    id: z.string().min(1),
    name: z.string().trim().min(1),
    columns: z.array(z.object({ id: z.string().min(1), name: z.string().trim().min(1) })).min(1),
    rows: z.array(z.record(z.unknown())),
    searches: z.array(z.object({ name: z.string(), text: z.string() })).optional()
});
const QueryCopySchema = z.object({
    kind: z.literal('dbmn.query'),
    query: z.object({ sources: z.array(z.object({ id: z.string(), name: z.string() }).passthrough()), joins: z.array(z.unknown()) }).passthrough()
}).passthrough();

const listIn = (raw: unknown, key: string): unknown[] => {
    const list = raw && typeof raw === 'object' ? (raw as Record<string, unknown>)[key] : undefined;
    return Array.isArray(list) ? list : [];
};

/** The queries a file holds; one not as it should be is left out. */
export function readQueriesFile(raw: unknown): QueryCopy[] {
    return listIn(raw, 'queries').filter((q): q is QueryCopy => QueryCopySchema.safeParse(q).success);
}

/** The lookup tables a file holds, every value text; one not as it should be is left out, and a name counts once. */
export function readLookupsFile(raw: unknown): SharedLookup[] {
    const names = new Set<string>();
    return listIn(raw, 'tables').flatMap(t => {
        const r = SharedLookupSchema.safeParse(t);
        if (!r.success || names.has(low(r.data.name))) return [];
        names.add(low(r.data.name));
        const rows = r.data.rows.map(row => Object.fromEntries(r.data.columns.map(c => [c.id, row[c.id] === null || row[c.id] === undefined ? '' : String(row[c.id])])));
        return [{ ...r.data, rows }];
    });
}

const low = (s: string) => s.trim().toLowerCase();

// ---- What uses what (Export ticks it) ----

/** Every text inside a value, and every Translate values step's table. */
function walk(value: unknown, onText: (text: string) => void, onTable: (id: string) => void): void {
    if (typeof value === 'string') { onText(value); return; }
    if (!value || typeof value !== 'object') return;
    const step = value as { fn?: unknown; table?: unknown };
    if (step.fn === 'translate' && typeof step.table === 'string') onTable(step.table);
    Object.values(value).forEach(v => walk(v, onText, onTable));
}

/** The ids of the lookup tables a query, or an endpoint and its objects, reads: named in a formula, or by a Translate values step. */
export function lookupsReadBy(value: unknown, tables: ReadonlyArray<{ id: string; name: string }>): string[] {
    const names = new Set<string>(), ids = new Set<string>();
    walk(value, text => {
        for (const m of text.matchAll(/\b(?:list|lookup)\s*:\s*(?:"([^"]+)"|([^\s'|}"]+))/gi)) names.add(low(m[1] ?? m[2]));
    }, id => ids.add(id));
    return tables.filter(t => ids.has(t.id) || names.has(low(t.name))).map(t => t.id);
}

/** The endpoints a query's views read (a file's view reads none). */
export function endpointsReadBy(query: Pick<SavedQuery, 'sources'>): string[] {
    return [...new Set(query.sources.filter(s => !s.file && s.endpointId).map(s => s.endpointId))];
}

// ---- Lookup tables, against those here ----

export interface LookupPlan {
    status: 'New' | 'Adds rows' | 'Already here' | 'Left out';
    /** The table here of that name. */
    here?: LookupTable;
    /** The rows it adds, by the column ids they will have here. */
    rows: Array<Record<string, string>>;
    /** Codes both have, with another value here: the value here is kept. */
    kept: number;
    /** The file's column ids, as they are here. */
    columns: Map<string, string>;
    /** Why it is left out. */
    problem?: string;
}

/** What importing one of the file's lookup tables would do. */
export function planLookup(shared: SharedLookup, tables: readonly LookupTable[]): LookupPlan {
    const here = tables.find(t => low(t.name) === low(shared.name));
    if (!here) {
        const problem = lookupTableProblem(shared);
        return { status: problem ? 'Left out' : 'New', rows: shared.rows, kept: 0, columns: new Map(shared.columns.map(c => [c.id, c.id])), ...(problem ? { problem } : {}) };
    }
    const columns = new Map<string, string>();
    for (const c of shared.columns) {
        const mine = here.columns.find(h => low(h.name) === low(c.name));
        if (mine) columns.set(c.id, mine.id);
    }
    const missing = shared.columns.filter(c => !columns.has(c.id)).map(c => c.name);
    if (missing.length) return { status: 'Left out', here, rows: [], kept: 0, columns, problem: `Yours has no column ${missing.join(', ')}` };

    const ids = [...columns.values()];
    const text = (row: Record<string, string>) => JSON.stringify(ids.map(id => row[id] ?? ''));
    const have = new Set(here.rows.map(text));
    const incoming = shared.rows.map(row => Object.fromEntries(here.columns.map(h => {
        const from = shared.columns.find(c => columns.get(c.id) === h.id);
        return [h.id, from ? row[from.id] ?? '' : ''];
    })));
    // The first column is the code when neither table repeats a value in it: a code both have keeps the value here.
    // Repeated, a row is told apart by all its columns (a table looked up by several)
    const code = ids[0];
    const codes = new Set(here.rows.map(r => r[code] ?? ''));
    const byCode = codes.size === here.rows.length && new Set(incoming.map(r => r[code])).size === incoming.length;
    const rows: Array<Record<string, string>> = [];
    let kept = 0;
    for (const row of incoming) {
        const key = text(row);
        if (have.has(key)) continue;
        if (byCode && codes.has(row[code])) { kept++; continue; }
        have.add(key);
        rows.push(row);
    }
    const problem = rows.length ? lookupTableProblem({ ...here, rows: [...here.rows, ...rows] }) : '';
    if (problem) return { status: 'Left out', here, rows: [], kept, columns, problem };
    return { status: rows.length ? 'Adds rows' : 'Already here', here, rows, kept, columns };
}

/** Where a file's lookup table is here: its id and its columns' ids. */
export interface LookupLink { id: string; columns: Map<string, string> }

/** A copied query with each Translate values step on the table and columns here. */
export function relinkLookups(copy: QueryCopy, links: ReadonlyMap<string, LookupLink>): QueryCopy {
    const move = (value: unknown): unknown => {
        if (Array.isArray(value)) return value.map(move);
        if (!value || typeof value !== 'object') return value;
        const out = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, move(v)])) as Record<string, unknown>;
        const link = out.fn === 'translate' ? links.get(String(out.table)) : undefined;
        if (link) {
            out.table = link.id;
            out.from = link.columns.get(String(out.from)) ?? out.from;
            out.to = link.columns.get(String(out.to)) ?? out.to;
        }
        return out;
    };
    return move(copy) as QueryCopy;
}

// ---- The review's rows ----

export interface ReportRow {
    /** Its key in the file. */
    key: string;
    kind: 'Query' | 'Lookup table';
    name: string;
    status: 'New' | 'Adds rows' | 'Already here' | 'Left out';
    note: string;
}
export const queryKey = (index: number): string => `query:${index}`;
export const lookupKey = (name: string): string => `lookup:${low(name)}`;

export interface ReportsHere {
    tables: readonly LookupTable[];
    /** The names queries here have. */
    queries: readonly string[];
    /** The endpoints and environments here, and those the file brings. */
    endpoints: ReadonlyArray<{ id: string; name: string }>;
    environments: ReadonlyArray<{ id: string; name: string }>;
}

const plural = (n: number, word: string) => `${n.toLocaleString('en-AU')} ${word}${n === 1 ? '' : 's'}`;
const named = (list: string[]) => [...new Set(list)].join(', ');

/** What importing the file's queries and lookup tables would do, and what a query needs that isn't here or in the file. */
export function reviewReports(queries: readonly QueryCopy[], lookups: readonly SharedLookup[], here: ReportsHere): ReportRow[] {
    const has = (list: ReadonlyArray<{ id: string; name: string }>, id: string | undefined, name: string | undefined) => list.some(x => x.id === id || x.name === name);
    return [
        ...queries.map(({ query }, i): ReportRow => {
            const sources = query.sources ?? [];
            const reads = sources.filter(s => !s.file);
            const endpoints = reads.filter(s => !has(here.endpoints, s.endpointId, s.endpointName)).map(s => s.endpointName || s.name);
            const environments = reads.filter(s => s.fetch && !has(here.environments, s.fetch.environmentId, s.environment)).map(s => s.environment || 'one with no name');
            const files = sources.filter(s => s.file).map(s => s.file!.name);
            const already = here.queries.some(name => low(name) === low(String(query.name ?? '')));
            return {
                key: queryKey(i), kind: 'Query', name: String(query.name || 'Imported query'), status: already ? 'Already here' : 'New',
                note: [plural(sources.length, 'view'),
                    already ? 'A query here has this name: ticked, it is added beside it' : '',
                    endpoints.length ? `Needs an endpoint you don't have: ${named(endpoints)}` : '',
                    environments.length ? `Needs an environment you don't have: ${named(environments)}. Add it first` : '',
                    files.length ? `Add its file again: ${named(files)}` : ''].filter(Boolean).join(' · ')
            };
        }),
        ...lookups.map((table): ReportRow => {
            const plan = planLookup(table, here.tables);
            return {
                key: lookupKey(table.name), kind: 'Lookup table', name: table.name, status: plan.status,
                note: [plan.problem ?? (plan.status === 'New' ? plural(plan.rows.length, 'row') : plan.status === 'Adds rows' ? `Adds ${plural(plan.rows.length, 'row')}` : ''),
                    plan.kept ? `${plural(plan.kept, 'code')} with another value here: yours ${plan.kept === 1 ? 'is' : 'are'} kept` : ''].filter(Boolean).join(' · ')
            };
        })
    ];
}
