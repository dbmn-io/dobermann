// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The saved queries, on the Hub's Reporting list beside the compares. A query keeps which
 * results it reads (each through one Console View), how they join and which columns show. It
 * stores no rows: those stay in History.
 *
 * Kept in the same small state store as the compares and the Console's Views.
 */
import { freeReportName, REPORT_NAME_MAX } from '../compare/report-name';
import type { IKeyValueStore } from '../../platform/interfaces/key-value-store.interface';
import type { ColumnRef, QueryCalc, QueryJoin, QueryKey } from './query-types';
import { isReservedWord } from './query-columns';
import { relabelChain } from './query-formula';
import { pairsAsText, relabelJoinLine } from './query-join-text';
import { formatColumn } from '../formula/formula-parse';
import { readFolderQueries, removeFolderQuery, writeFolderQuery } from './query-folder';
import { SECRET_LOOKING_NAME } from '../catalogue/catalogue-safe-form';

export const QUERIES_KEY = 'queries';
const ID_PREFIX = 'qry-';

/** A view of the query: a saved result of an endpoint, read through one of its Console Views. */
export interface QuerySource {
    /** The view's id within the query (joins and columns name it). */
    id: string;
    /** Its name, on its slot and in the SQL (Products.sku) and the search (@Products.sku): short, no spaces (cleanViewName). */
    name: string;
    endpointId: string;
    endpointName: string;
    /** Its request ("GET /path") and its System's name, as they were when it was added. */
    request?: string;
    system?: string;
    view: string;
    executionId: string;
    isBatch: boolean;
    environment: string;
    executedAt: string;
    /**
     * Its result's title and status as History lists it (a batch's own name, or its endpoint's), kept when it is added
     * or its result changed: the slot's first line, so a view is found again in History by eye. Absent on a query saved
     * before this: the slot shows its endpoint's name.
     */
    runTitle?: string;
    runStatus?: string;
    /**
     * A file from the user's computer, not a saved result (endpointId, executionId and view are
     * empty). Its rows are read when it is picked and kept on this computer (query-file-store),
     * not here: on another computer the query asks for the file.
     */
    file?: { name: string; sheet?: string };
    /** Hidden by the user: kept in the query, with its joins, but left out of what it makes until shown again. */
    off?: boolean;
    /**
     * Another run of the same endpoint and View as the view `runOf` (its first run, the BL): a
     * table of its own, always matched with the first by a Compare join on the same key column.
     * `run` is its name: C1, C2... The first run has neither; it is BL once it has a run.
     */
    runOf?: string;
    run?: string;
    /**
     * What the view runs when its query runs its APIs (query-runs.ts, 2026-12-27): its endpoint (endpointId) in this
     * environment, by id (`environment` keeps the name, to find it on another computer), with these header values
     * (org 880) laid over the environment's own, never saved to it, and the endpoint's own inputs. Without it the view
     * only reads the run it was given.
     */
    fetch?: QueryFetch;
    /**
     * How the view's last run went. Failed, the view sits out of what the query makes, as a hidden one does: it never
     * quietly reads an older result. `error` is in fixed words with the HTTP status at most, never the API's text.
     * Kept on this computer's copy only: never in a copy for support.
     */
    lastRun?: { at: string; ok: boolean; error?: string };
}

export interface QueryFetch {
    environmentId: string;
    variables?: Record<string, string>;
    values?: Record<string, string>;
}

/** An environment as a query's copy needs it: to find a view's by id or name, and to know its secrets. */
export interface QueryEnvironmentRef { id: string; name: string; secretVariables?: string[] }

/** A view's environment: by id, else by its one environment of that name (two of a name: none, never a guess). */
export function environmentOfView(source: Pick<QuerySource, 'fetch' | 'environment'>, environments: ReadonlyArray<QueryEnvironmentRef>): QueryEnvironmentRef | undefined {
    const byId = environments.find(e => e.id === source.fetch?.environmentId);
    if (byId) return byId;
    const named = environments.filter(e => e.name === source.environment);
    return named.length === 1 ? named[0] : undefined;
}

/**
 * What a view runs, with no secret in it: a header value its environment marks secret now (marked after the query was
 * saved, too), or that looks secret (token, password, key…), is left out; so are all its header values when its
 * environment can't be found, as their secrets can't be told. Inputs that look secret are left out as well. A copy, an
 * import and a save all go through here. The run refuses a secret on its own as well.
 */
export function fetchWithoutSecrets(source: Pick<QuerySource, 'fetch' | 'environment'>, environments: ReadonlyArray<QueryEnvironmentRef>): QueryFetch | undefined {
    const fetch = source.fetch;
    if (!fetch) return undefined;
    const environment = environmentOfView(source, environments);
    const secret = new Set(environment?.secretVariables ?? []);
    const keep = (values: Record<string, string> | undefined, isSecret: (name: string) => boolean) => {
        const kept = Object.fromEntries(Object.entries(values ?? {}).filter(([name]) => !isSecret(name) && !SECRET_LOOKING_NAME.test(name)));
        return Object.keys(kept).length ? kept : undefined;
    };
    const variables = environment ? keep(fetch.variables, name => secret.has(name)) : undefined;
    const values = keep(fetch.values, () => false);
    return { environmentId: fetch.environmentId, ...(variables ? { variables } : {}), ...(values ? { values } : {}) };
}

/** A view out of what the query makes for now: hidden by the user, or its last run failed. */
export function sitsOut(source: Pick<QuerySource, 'off' | 'lastRun'>): boolean {
    return !!source.off || source.lastRun?.ok === false;
}

/** A run's name, or BL for the first run of a view that has runs, or '' for a view with none. */
export function runName(query: Pick<SavedQuery, 'sources'>, id: string): string {
    const source = query.sources.find(s => s.id === id);
    if (!source) return '';
    if (source.run) return source.run;
    return query.sources.some(s => s.runOf === id) ? 'BL' : '';
}

/** The next run's name for the view `of`: C1, C2... (never one already taken). */
export function nextRunName(query: Pick<SavedQuery, 'sources'>, of: string): string {
    const taken = new Set(query.sources.filter(s => s.runOf === of).map(s => s.run));
    let n = 1;
    while (taken.has(`C${n}`)) n++;
    return `C${n}`;
}

/** A search kept under a name on Results (James, 2026-11-23, issue 16): the search box's text only. */
export interface SavedSearch {
    name: string;
    text: string;
}
/** A saved search's name, at most; and how many a query keeps. */
export const SAVED_SEARCH_NAME_MAX = 30;
export const SAVED_SEARCHES_MAX = 50;

/**
 * A query's saved searches as it keeps them: trimmed; one with no name or no text left out; a name cut to 30 characters;
 * each name once, any letter case (the first kept); up to 50. The ★ drop-down refuses the same in words, so nothing it
 * sends is dropped here; this is for a pasted (imported) query, or a file edited by hand.
 */
export function cleanSearches(list: unknown): SavedSearch[] {
    const out: SavedSearch[] = [];
    const names = new Set<string>();
    for (const item of Array.isArray(list) ? list : []) {
        if (!item || typeof item !== 'object') continue;
        const name = String((item as SavedSearch).name ?? '').trim().slice(0, SAVED_SEARCH_NAME_MAX).trim();
        const text = String((item as SavedSearch).text ?? '').trim();
        if (!name || !text || names.has(name.toLowerCase())) continue;
        names.add(name.toLowerCase());
        out.push({ name, text });
        if (out.length >= SAVED_SEARCHES_MAX) break;
    }
    return out;
}

export interface SavedQuery {
    id: string;
    name: string;
    sources: QuerySource[];
    joins: QueryJoin[];
    /** The columns shown, in order. Absent: every column of every view. */
    select?: ColumnRef[];
    distinct?: boolean;
    /** Calculated columns, each an SQL expression. */
    calc?: QueryCalc[];
    /** Results as it was left: its search, its sort and whether totals show. */
    search?: string;
    /** Searches kept under a name (the ★ beside Results' search): they travel with Duplicate, Copy the query and Import. */
    searches?: SavedSearch[];
    sort?: { column: number; dir: 'asc' | 'desc' } | null;
    totals?: boolean;
    /** Results' column widths the user set, in px, by `view:column`. */
    widths?: Record<string, number>;
    /** Results' columns of text the user treats as numbers, by `view:column` ("Treat as number", James 2026-12-21). */
    numberColumns?: string[];
    createdAt: string;
    updatedAt: string;
    /** Rows the query made when it last ran (the Hub list's line). */
    rows?: number;
    /** A compare's DIFF and Missing rows when Results last counted them all (the Hub list's line, #11). */
    found?: { diff: number; missing: number };
    /**
     * The furthest step reached while the query was being built (1 Views … 4 Results). A new query's
     * steps open one at a time; once it has reached Results they are all open. Absent: a query made
     * before this was kept, all open.
     */
    reached?: number;
    /** The old saved compare it was made from (query-from-compare.ts): opening that compare opens this. */
    fromCompare?: string;
    /** Said once when it next opens, then dropped (what a conversion could not keep). */
    notice?: string;
    /**
     * Results to add as it next opens (the Console's New Query / New Compare / Add to Compare): its screen adds them
     * as Add a view does (a run of a view already in it joins its compare), then drops this.
     */
    adding?: { endpointId: string; executionId: string; view: string }[];
    /** With `adding`: then offer its first view's other runs at once (New Compare). */
    pickRun?: boolean;
}

/** How many views a query takes. */
export const MAX_QUERY_VIEWS = 10;
/** A view's name is short: it heads its slot, and the SQL writes it before every column. */
/** A view's name at most: the slot shortens a long one with "…", the whole of it on hover. */
export const VIEW_NAME_MAX = 32;

/** A name as SQL takes it without quotes: letters, digits and _, a letter first, no longer than the slot shows. */
export function cleanViewName(text: string): string {
    return String(text ?? '').replace(/[^A-Za-z0-9_]/g, '').replace(/^[^A-Za-z]+/, '').slice(0, VIEW_NAME_MAX);
}

/** Why a view can't be called `name`, or '' when it can. `others`: the names the query's other views have. */
export function viewNameProblem(name: string, others: string[]): string {
    if (!name) return 'A view needs a name.';
    if (name !== cleanViewName(name)) return `A name is letters, digits and _, a letter first, up to ${VIEW_NAME_MAX}.`;
    if (isReservedWord(name)) return `${name} is a word SQL keeps for itself. Pick another name.`;
    if (others.some(o => o.toLowerCase() === name.toLowerCase())) return `Another view is already called ${name}.`;
    return '';
}

/** The words a request's name starts with that say nothing about what it reads. */
const VERBS = /^(get|list|fetch|find|search|query|read|load|export|post|put)\s+(?=\S)/i;

/**
 * A name for a new view, from what it reads ("Get Products" is Products, "Bins.csv" was already
 * Bins): cleaned, and numbered when another view has it (Products2).
 */
/** The last word of a path that only says what to do: the word before it goes in front (inventory_search). */
const ACTION_WORDS = new Set(['save', 'search', 'find', 'list', 'export', 'query', 'bulk', 'all']);

/**
 * A new view's name, from what it reads: the last word of the request's path, a parameter
 * ({{sku}}, {id}, :id, a number) skipped; an action word (ACTION_WORDS) takes the word before it
 * in front; a View other than the default goes on the end. GET /inventory: inventory;
 * POST /inventory/search: inventory_search; View "Stock lines": inventory_StockLines.
 */
export function viewNameFromPath(path: string, view?: string): string {
    const words = String(path ?? '').split(/[?#]/)[0].split('/').map(w => w.trim())
        .filter(w => w && !/[{}$]/.test(w) && !w.startsWith(':') && !/^\d+$/.test(w));
    const word = (w: string | undefined): string => String(w ?? '').replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
    let name = word(words.pop());
    if (ACTION_WORDS.has(name.toLowerCase()) && words.length) name = `${word(words.pop())}_${name}`;
    if (view && !/^(default|root|view)$/i.test(view.trim())) {
        const v = view.split(/[^A-Za-z0-9]+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join('');
        if (v) name = name ? `${name}_${v}` : v;
    }
    return name;
}

export function guessViewName(from: string, others: string[]): string {
    const base = cleanViewName(String(from ?? '').trim().replace(VERBS, '')) || 'Data';
    const free = (name: string): boolean => !viewNameProblem(name, others);
    if (free(base)) return base;
    for (let n = 2; ; n++) {
        const name = `${base.slice(0, VIEW_NAME_MAX - String(n).length)}${n}`;
        if (free(name)) return name;
    }
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `text` with what it calls a view changed: before a column (old.sku), where FROM and JOIN name it, and after AS. */
function renamed(text: string, was: string, now: string): string {
    if (!was || was.toLowerCase() === now.toLowerCase()) return text;
    const old = escaped(was);
    return text
        .replace(new RegExp(`\\b${old}\\b(?=\\s*\\.)`, 'gi'), now)
        .replace(new RegExp(`(\\b(?:FROM|JOIN|AS)\\s+)${old}\\b`, 'gi'), `$1${now}`)
        .replace(new RegExp(`\\b${escaped(now)}\\s+AS\\s+${escaped(now)}\\b`, 'gi'), now);
}

/** Calculated columns' formulas, where they name a view's columns (`@View.column`): the view under another name. */
function relabelCalcs(query: SavedQuery, was: string, now: string): void {
    query.calc?.forEach(c => { if (c.chain) c.chain = relabelChain(c.chain, was, now); });
}

function rewrite(query: SavedQuery, change: (text: string) => string): void {
    query.calc?.forEach(c => { if (c.expr) c.expr = change(c.expr); });
    if (query.search) query.search = change(query.search);
}

/**
 * Call a view something else. Its calculated columns and the saved search follow. Returns why it can't be, or ''.
 */
export function renameView(query: SavedQuery, id: string, name: string): string {
    const source = query.sources.find(s => s.id === id);
    if (!source) return '';
    const problem = viewNameProblem(name, query.sources.filter(s => s !== source).map(s => s.name));
    if (problem) return problem;
    const was = source.name;
    source.name = name;
    rewrite(query, text => renamed(text, was, name));
    // (a run's columns are named by its run, @C1.qty: its view's name is not in any formula)
    if (!source.run) relabelCalcs(query, was, name);
    // (and the joins written in Edit join, which name a view's columns the same way)
    if (!source.run) query.joins.forEach(j => { if (j.written) j.written = j.written.map(l => relabelJoinLine(l, was, name)); });
    return '';
}

/** Make a view the first: the one FROM reads, whose rows a LEFT JOIN keeps. */
/**
 * A saved query made whole as it opens, so no shape it can be saved in leaves it stuck (2026-11-22: a support case is a
 * query the user can't edit their way out of). Every view after the first has exactly one join, in the views' order (a
 * join missing is made, empty: "Pick a column"; one for the first view, for a view no longer there, or said twice, goes);
 * a pair naming a view no longer there goes (the join asks for its columns again); a run of a view no longer there is a view of its own; the report's columns of a view
 * no longer there go; a compare's views come first (compareLeads). True when anything changed.
 */
export function repairQuery(query: SavedQuery): boolean {
    const before = JSON.stringify([query.sources, query.joins, query.select]);
    // Views: each once, each with an id
    const seen = new Set<string>();
    query.sources = (Array.isArray(query.sources) ? query.sources : []).filter(s => s && typeof s.id === 'string' && !seen.has(s.id) && !!seen.add(s.id));
    const ids = new Set(query.sources.map(s => s.id));
    for (const s of query.sources) {
        if (s.runOf && (!ids.has(s.runOf) || s.runOf === s.id)) { delete s.runOf; delete s.run; }
    }
    // (a run of a run: of the first run)
    for (const s of query.sources) {
        const head = s.runOf ? query.sources.find(h => h.id === s.runOf) : undefined;
        if (head?.runOf) s.runOf = head.runOf;
    }
    // A key side's parts, each naming a view
    const side = (k: unknown): QueryKey => {
        const key = (k ?? {}) as QueryKey;
        return { ...key, parts: (Array.isArray(key.parts) ? key.parts : []).filter(p => p && typeof p.view === 'string') };
    };
    const first = query.sources[0]?.id;
    const joins = new Map<string, QueryJoin>();
    for (const j of Array.isArray(query.joins) ? query.joins : []) {
        if (!j || !ids.has(j.view) || j.view === first || joins.has(j.view)) continue;
        const on = (Array.isArray(j.on) ? j.on : []).map(p => ({ left: side(p?.left), right: side(p?.right) }))
            // (a pair to a view no longer there: gone, the join asks for its columns again)
            .filter(p => p.left.parts.length > 0 && p.left.parts.every(c => ids.has(c.view)) && p.left.parts.every(c => c.view !== j.view))
            .map(p => ({ ...p, right: { ...p.right, parts: p.right.parts.length ? p.right.parts.map(c => ({ ...c, view: j.view })) : [{ view: j.view, column: '' }] } }));
        // (the join as written in Edit join: its lines, kept as typed; not in a compare)
        const written = j.kind !== 'compare' && Array.isArray(j.written) ? j.written.filter(l => typeof l === 'string' && l.trim()) : [];
        joins.set(j.view, { view: j.view, kind: j.kind || 'left', on, ...(written.length ? { written } : {}) });
    }
    query.joins = query.sources.slice(1).map(s => joins.get(s.id) ?? { view: s.id, kind: 'left', on: [] });
    if (query.select) query.select = query.select.filter(c => c && (!c.view || ids.has(c.view)));
    keyFormulasToText(query);
    compareLeads(query);
    keysShown(query);
    return JSON.stringify([query.sources, query.joins, query.select]) !== before;
}

/**
 * One form for a join that is more than plain columns: its text. A key given a formula of its own before joins were
 * written (`@sku | trim` on a side; or steps saved in 0.5.0, once convertSavedQuery has made them a formula) becomes
 * the join's text and leaves the pair (James, 2026-12-17: "Get rid of the old stuff… let's have it clean"). A
 * compare's key keeps its own: a compare is not written. True when a join changed.
 */
export function keyFormulasToText(query: Pick<SavedQuery, 'sources' | 'joins'>): boolean {
    let changed = false;
    for (const j of query.joins) {
        const on = j.on;
        const whole = on.length > 0 && on.every(p => p.left.parts.length === 1 && p.right.parts.length === 1 && !!p.left.parts[0].column && !!p.right.parts[0].column);
        if (j.kind === 'compare' || j.written?.length || !whole || !on.some(p => !!p.left.chain || !!p.right.chain || !!p.left.parts[0].chain || !!p.right.parts[0].chain)) continue;
        // (steps that could not be written as a formula still run from the pair: such a join stays as it is)
        if (on.some(p => [p.left, p.right].some(k => !!k.fns?.length || !!k.parts[0].fns?.length))) continue;
        // (so does a formula that does not start from its own column: the text could not say it, and nothing is dropped)
        const starts = (k: QueryKey) => { const c = k.chain ?? k.parts[0].chain; return !c || [formatColumn(k.parts[0].column), `@"${k.parts[0].column}"`].some(o => c.startsWith(o) && !/^[\w.]/.test(c.slice(o.length))); };
        if (on.some(p => !starts(p.left) || !starts(p.right))) continue;
        const named = (id: string) => { const s = query.sources.find(x => x.id === id); const run = runName(query, id); return { id, name: s?.name ?? '', columns: [], ...(run ? { run } : {}) }; };
        const ofSide = (k: QueryKey) => ({ view: named(k.parts[0].view), column: k.parts[0].column, chain: k.chain ?? k.parts[0].chain });
        j.written = pairsAsText(on.map(p => ({ left: ofSide(p.left), right: ofSide(p.right) })));
        const plain = (k: QueryKey): QueryKey => ({ parts: [{ view: k.parts[0].view, column: k.parts[0].column }] });
        on.forEach(p => { p.left = plain(p.left); p.right = plain(p.right); });
        changed = true;
    }
    return changed;
}

/**
 * The key is always in a report whose columns were picked (James, 2026-12-17: joined on LocationId and SKU, Results had
 * no LocationId: "it's part of the join, it should be part of the results"). Columns shows the Key's lines from the
 * joins and never offers a key's column under "Not used", so a pair with neither of its columns in the report (a view
 * swapped, a join made after the columns were picked) could not be put back by hand. Each such pair's first column
 * goes in, at the front. Pairs of one column each side only, between views that are shown; with no columns picked,
 * the default ones have the key.
 */
function keysShown(query: SavedQuery): void {
    const select = query.select;
    if (!select?.length) return;
    // The Key's lines, as Columns draws them: pairs that share a column are one line (L.id = M.loc = A.id)
    const lines: ColumnRef[][] = [];
    const off = new Set(query.sources.filter(sitsOut).map(v => v.id));
    const same = (a: ColumnRef, b: ColumnRef): boolean => a.view === b.view && a.column === b.column;
    for (const j of query.joins) {
        for (const p of j.on) {
            if (p.left.parts.length !== 1 || p.right.parts.length !== 1) continue;
            const left = { view: p.left.parts[0].view, column: p.left.parts[0].column }, right = { view: p.right.parts[0].view, column: p.right.parts[0].column };
            if (!left.column || !right.column) continue;
            // (a hidden view is out of the query for now: its join matches nothing, and none of its columns is shown)
            if (off.has(left.view) || off.has(right.view)) continue;
            const on = lines.filter(line => line.some(c => same(c, left) || same(c, right)));
            if (!on.length) { lines.push([left, right]); continue; }
            // (a pair that links two lines makes them one)
            const line = on[0];
            for (const other of on.slice(1)) { line.push(...other); lines.splice(lines.indexOf(other), 1); }
            for (const c of [left, right]) if (!line.some(x => same(x, c))) line.push(c);
        }
    }
    const missing = lines.filter(line => !line.some(c => select.some(x => !x.group && same(x, c)))).map(line => line[0]);
    if (missing.length) query.select = [...missing, ...select];
}

/**
 * A compare's views lead (James, 2026-11-22): the engine works the compare out first and joins every other view to it,
 * so the Baseline is the first view and the compare's other views follow it. A view that came before them (added
 * first, the runs after it) moves after them, joined to the compare by its own columns; pairs it had turn round with it.
 * True when anything moved.
 */
export function compareLeads(query: SavedQuery): boolean {
    const compares = query.joins.filter(j => j.kind === 'compare');
    if (!compares.length) return false;
    const has = (id: string | undefined): id is string => !!id && query.sources.some(s => s.id === id);
    const baseline = compares[0].on[0]?.left.parts[0]?.view;
    if (!has(baseline)) return false;
    // (the compare's other views keep the order they have on screen)
    const inCompare = new Set([baseline, ...compares.map(j => j.view).filter(has)]);
    const members = [baseline, ...query.sources.map(s => s.id).filter(id => id !== baseline && inCompare.has(id))];
    if (members.every((id, i) => query.sources[i]?.id === id)) return false;
    // The Baseline made first: every join fits the new order (a pair to the view that was first now belongs to that view)
    if (query.sources[0]?.id !== baseline) reanchorView(query, baseline, 0);
    const byId = new Map(query.sources.map(s => [s.id, s]));
    query.sources = [...members.map(id => byId.get(id)!), ...query.sources.filter(s => !members.includes(s.id))];
    const joins = new Map(query.joins.map(j => [j.view, j]));
    query.joins = query.sources.slice(1).map(s => joins.get(s.id) ?? { view: s.id, kind: 'left', on: [] });
    return true;
}

export function moveViewFirst(query: SavedQuery, id: string): void {
    if (rebaseCompare(query, id)) return;
    if (changesCompareBaseline(query, id, 0)) return;
    reanchorView(query, id, 0);
}

/**
 * Would this move change which view is first while the query holds a compare, in a way that can't be done? Moves that
 * make another of the compare's views first are done by rebaseCompare; what is left (a view outside the compare made
 * first, or a compare whose views don't all have their key) is refused.
 */
export function changesCompareBaseline(query: SavedQuery, id: string, to: number): boolean {
    if (!query.joins.some(j => j.kind === 'compare')) return false;
    const at = query.sources.findIndex(s => s.id === id);
    const place = Math.max(0, Math.min(query.sources.length - 1, Math.floor(to)));
    if (at < 0 || !Number.isFinite(to) || place === at || (at !== 0 && place !== 0)) return false;
    const first = place === 0 ? id : query.sources[1]?.id;
    return !first || !canRebase(query, first);
}

/** The compare's views, the Baseline first, each with its key (one per key line), or nothing when a key is not whole. */
function compareKeys(query: SavedQuery): { view: string; key: QueryKey[] }[] | undefined {
    const compares = query.joins.filter(j => j.kind === 'compare');
    const first = compares[0];
    const baseline = first?.on[0]?.left.parts[0]?.view;
    if (!first || !baseline) return undefined;
    const lines = first.on.length;
    const out = [{ view: baseline, key: first.on.map(p => p.left) }, ...compares.map(j => ({ view: j.view, key: j.on.map(p => p.right) }))];
    const whole = (k: QueryKey) => k.parts.length > 0 && k.parts.every(p => !!p.column);
    return out.every(v => v.key.length === lines && v.key.every(whole)) ? out : undefined;
}

function canRebase(query: SavedQuery, id: string): boolean {
    const keys = compareKeys(query);
    return !!keys && keys.some(k => k.view === id) && keys[0].view !== id;
}

/**
 * Another of the compare's views made its Baseline (#7, 2026-11-22: as old Compare let any result be the Baseline): it
 * goes first; every other view of the compare, the old Baseline too, is compared with it on the same key lines, each
 * by its own columns; a run of the old Baseline's view becomes a run of the new one, the old Baseline its run in turn.
 * Joins outside the compare stay as they are. False (nothing changed) when it can't be: not in the compare, or a key
 * not whole yet.
 */
export function rebaseCompare(query: SavedQuery, id: string): boolean {
    if (!canRebase(query, id)) return false;
    const keys = compareKeys(query)!;
    const oldBase = keys[0].view;
    const newKey = keys.find(k => k.view === id)!.key;
    // The new Baseline first; the others keep their order
    const at = query.sources.findIndex(s => s.id === id);
    query.sources.unshift(...query.sources.splice(at, 1));
    const others = keys.filter(k => k.view !== id);
    const order = new Map(query.sources.map((s, i) => [s.id, i]));
    others.sort((a, b) => (order.get(a.view) ?? 0) - (order.get(b.view) ?? 0));
    const compareJoins: QueryJoin[] = others.map(k => ({
        view: k.view, kind: 'compare',
        on: newKey.map((left, i) => ({ left: JSON.parse(JSON.stringify(left)) as QueryKey, right: JSON.parse(JSON.stringify(k.key[i])) as QueryKey }))
    }));
    query.joins = [...compareJoins, ...query.joins.filter(j => j.kind !== 'compare')];
    // Runs: the new Baseline is its view's first run, the old Baseline the run it was (its label)
    const head = query.sources.find(s => s.id === id)!;
    if (head.runOf === oldBase) {
        const label = head.run;
        const old = query.sources.find(s => s.id === oldBase);
        query.sources.forEach(s => { if (s.runOf === oldBase) s.runOf = id; });
        delete head.runOf;
        delete head.run;
        if (old) { old.runOf = id; if (label) old.run = label; }
    }
    return true;
}

/**
 * Take a view out of the query.
 *
 * A view that has runs is not lost with it: its next run takes its place (James, 2026-12-17: swapping a result by
 * adding the new one and removing the old "wipes all the joins… I've lost my whole query"). The run takes the
 * view's name, its join, every join that matched on it, and its columns in the report with their functions, so the
 * query reads as it did, from the other result. Any other view goes with its join, the pairs that matched on it and
 * its columns: there is nothing to hand them to.
 */
export function removeView(query: SavedQuery, id: string): void {
    const gone = query.sources.find(s => s.id === id);
    if (!gone) return;
    const wasHead = !gone.runOf;
    const goneLabel = gone.run || gone.name;
    const ownJoin = query.joins.find(j => j.view === id);
    // The compare's Baseline taken out: the next of its views is the Baseline first, so the compare keeps its key
    const compares = query.joins.filter(j => j.kind === 'compare');
    const baseline = compares[0]?.on[0]?.left.parts[0]?.view || (compares.length ? query.sources[0]?.id : undefined);
    const members = baseline ? [baseline, ...compares.map(j => j.view)] : [];
    if (baseline === id && members.length > 1) rebaseCompare(query, members[1]);
    // Its runs stay: the first of them is the view's first run now (rebaseCompare may have made it so already)
    const runs = query.sources.filter(s => s.runOf === id);
    const heir = !wasHead ? undefined : gone.runOf ? query.sources.find(s => s.id === gone.runOf) : runs[0];
    const heirLabel = heir ? heir.run || heir.name : '';
    if (runs.length) {
        delete runs[0].runOf;
        delete runs[0].run;
        runs.slice(1).forEach(r => { r.runOf = runs[0].id; });
    }
    query.sources = query.sources.filter(s => s.id !== id);
    if (!heir) {
        query.joins = query.joins.filter(j => j.view !== id).map(j => ({ ...j, on: j.on.filter(p => p.left.parts.every(c => c.view !== id)) }));
        query.select = query.select?.filter(c => c.view !== id);
        return;
    }
    const mine = (key: QueryKey): void => { key.parts.forEach(part => { if (part.view === id) part.view = heir.id; }); };
    query.joins = query.joins.filter(j => j.view !== id);
    // The join the view came in by is the run's now (it is no longer compared with the view it replaces)
    if (ownJoin && query.sources[0]?.id !== heir.id) {
        ownJoin.on.forEach(p => mine(p.right));
        query.joins = [...query.joins.filter(j => j.view !== heir.id), { ...ownJoin, view: heir.id }];
    }
    for (const j of query.joins) {
        j.on.forEach(p => mine(p.left));
        // (a pair that would now match the run with itself: gone)
        j.on = j.on.filter(p => !(p.left.parts.length > 0 && p.left.parts.every(c => c.view === j.view)));
    }
    // Its columns in the report: the run's, where the run doesn't show that column already
    if (query.select) {
        const has = new Set(query.select.filter(c => c.view === heir.id).map(c => c.column));
        query.select = query.select.filter(c => c.view !== id || !has.has(c.column)).map(c => {
            if (c.view !== id) return c;
            const { group, ...rest } = c;
            void group;
            return { ...rest, view: heir.id };
        });
        // (a compared column left with one cell is that cell, shown)
        const groups = new Map<string, number>();
        query.select.forEach(c => { if (c.group) groups.set(c.group, (groups.get(c.group) ?? 0) + 1); });
        query.select = query.select.map(c => {
            if (!c.group || c.view !== heir.id || (groups.get(c.group) ?? 0) > 1) return c;
            const { group, ...rest } = c;
            void group;
            return rest;
        });
    }
    // Its name, so calculated columns and searches that name the view still read
    const name = gone.name;
    const heirWas = heirLabel;
    renameView(query, heir.id, name);
    // (and calculated columns: one that named the view that went, or the run by its run, names the view that stays)
    for (const was of new Set([goneLabel, heirWas])) relabelCalcs(query, was, name);
}

/**
 * Move a view to another place. Its join goes with it, as it is, and so do everyone else's (James, 2026-11-22: "moving
 * a view should move its joins"): only the order on screen changes, and the query joins each view once the views it
 * joins to are in, wherever they sit (the controller's spec). A move to or from the first place changes which view
 * FROM reads, so there the pairs are turned round as reanchorView does.
 */
export function moveView(query: SavedQuery, id: string, to: number): void {
    const at = query.sources.findIndex(s => s.id === id);
    const place = Math.max(0, Math.min(query.sources.length - 1, Math.floor(to)));
    if (at < 0 || !Number.isFinite(to) || place === at) return;
    // (in a compare, a move that makes another of its views first makes it the Baseline; the view moved then takes its place)
    if (query.joins.some(j => j.kind === 'compare') && (at === 0 || place === 0)) {
        if (changesCompareBaseline(query, id, to)) return;
        const first = place === 0 ? id : query.sources[1].id;
        rebaseCompare(query, first);
        if (place !== 0) { const now = query.sources.findIndex(s => s.id === id); query.sources.splice(place, 0, ...query.sources.splice(now, 1)); }
        return;
    }
    if (at === 0 || place === 0) { reanchorView(query, id, to); return; }
    query.sources.splice(place, 0, ...query.sources.splice(at, 1));
}

/**
 * Move a view to another place and make every join fit the new order (each pair with whichever of its views is now
 * further right; a view whose pairs all moved on has none, and waits for its columns to be picked). What making a
 * view the first does: FROM reads it.
 */
export function reanchorView(query: SavedQuery, id: string, to: number): void {
    const at = query.sources.findIndex(s => s.id === id);
    const place0 = Math.max(0, Math.min(query.sources.length - 1, Math.floor(to)));
    if (at < 0 || !Number.isFinite(to) || place0 === at) return;
    query.sources.splice(place0, 0, ...query.sources.splice(at, 1));
    const place = new Map(query.sources.map((s, i) => [s.id, i]));
    const kinds = new Map(query.joins.map(j => [j.view, j.kind]));
    const pairs = new Map<string, QueryJoin['on']>();
    for (const join of query.joins) {
        for (const pair of join.on) {
            const lefts = [...new Set(pair.left.parts.map(part => part.view))];
            const last = [join.view, ...lefts].reduce((a, b) => ((place.get(b) ?? -1) > (place.get(a) ?? -1) ? b : a));
            // Turned round when its left view is now the later one; a left side made of several views can't be
            if (last !== join.view && lefts.length > 1) continue;
            const kept = last === join.view ? pair : { left: pair.right, right: pair.left };
            pairs.set(last, [...(pairs.get(last) ?? []), kept]);
        }
    }
    query.joins = query.sources.slice(1).map(s => ({ view: s.id, kind: kinds.get(s.id) ?? 'left', on: pairs.get(s.id) ?? [] }));
}

export type QueryState = Pick<IKeyValueStore, 'get' | 'update'>;

export function isQueryId(id: string): boolean {
    return id.startsWith(ID_PREFIX);
}

const isSavedQuery = (q: unknown): q is SavedQuery =>
    !!q && typeof (q as SavedQuery).id === 'string' && Array.isArray((q as SavedQuery).sources);

/**
 * The saved queries, newest first. With a workspace folder (query-folder), the ones in its
 * Queries folder, which every app on that folder shares; without one, this app's state store.
 */
export function listQueries(state: QueryState): SavedQuery[] {
    const inFolder = readFolderQueries();
    if (inFolder) {
        return (inFolder.filter(isSavedQuery) as SavedQuery[])
            .sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')));
    }
    const list = state.get<SavedQuery[]>(QUERIES_KEY);
    return Array.isArray(list) ? list.filter(isSavedQuery) : [];
}

const QUERIES_OPENED_KEY = 'queriesOpened';

/**
 * When each query was last opened, by its id (James, 2026-12-18: the list by last touched, "similar to endpoints").
 * Kept beside the queries, never in one: with a workspace folder a query is a file every app on the folder shares,
 * and looking at it must not rewrite it.
 */
export function queriesOpened(state: QueryState): Record<string, string> {
    const at = state.get<Record<string, string>>(QUERIES_OPENED_KEY);
    return at && typeof at === 'object' && !Array.isArray(at) ? at : {};
}

export async function markQueryOpened(state: QueryState, id: string, now = new Date().toISOString()): Promise<void> {
    const saved = new Set(listQueries(state).map(q => q.id));
    const kept = Object.fromEntries(Object.entries(queriesOpened(state)).filter(([k]) => saved.has(k)));
    await state.update(QUERIES_OPENED_KEY, { ...kept, [id]: now });
}

export function getQuery(state: QueryState, id: string): SavedQuery | undefined {
    return listQueries(state).find(q => q.id === id);
}

/** A query saved or deleted here; `elsewhere`: because of a change made on another computer (report-sync.ts). */
export type QueryChange = { kind: 'saved' | 'deleted'; id: string; elsewhere?: true };
const queryListeners = new Set<(change: QueryChange) => void>();

/** Hear of every query saved or deleted in this app; returns a function that stops it. */
export function onQueryChange(listener: (change: QueryChange) => void): () => void {
    queryListeners.add(listener);
    return () => { queryListeners.delete(listener); };
}

function tellQuery(change: QueryChange): void {
    queryListeners.forEach(listener => {
        try { listener(change); } catch { /* a listener's trouble is its own */ }
    });
}

/** Save a query, newest first: its own file in the workspace folder, or the state store without one. */
export async function saveQuery(state: QueryState, query: SavedQuery, elsewhere?: true): Promise<void> {
    if (!writeFolderQuery(query)) await state.update(QUERIES_KEY, [query, ...listQueries(state).filter(q => q.id !== query.id)]);
    tellQuery({ kind: 'saved', id: query.id, ...(elsewhere ? { elsewhere } : {}) });
}

export async function removeQuery(state: QueryState, id: string, elsewhere?: true): Promise<void> {
    if (!removeFolderQuery(id)) await state.update(QUERIES_KEY, listQueries(state).filter(q => q.id !== id));
    tellQuery({ kind: 'deleted', id, ...(elsewhere ? { elsewhere } : {}) });
}

function newId(prefix: string): string {
    return `${prefix}${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** A new query's id. */
export function newQueryId(): string {
    return newId(ID_PREFIX);
}

export function newSourceId(): string {
    return newId('v-');
}

/** A new, empty query: the Reporting list's New query. */
export async function createQuery(state: QueryState): Promise<SavedQuery> {
    const name = freeReportName(state, 'New query');
    const now = new Date().toISOString();
    const query: SavedQuery = { id: newId(ID_PREFIX), name, sources: [], joins: [], reached: 1, createdAt: now, updatedAt: now };
    await saveQuery(state, query);
    return query;
}

/** A query copied out for support (Hub: Copy the query): what it is made of, no rows, no result data, nothing secret. */
export interface QueryCopy { kind: 'dbmn.query'; version: 1; copiedAt: string; query: Partial<SavedQuery> }

/**
 * A query as text to paste into an email or a file: its views (which endpoint, View and run each reads, by name and id),
 * joins, columns, calculated columns, search and sort. Never rows (a file view's rows stay on this computer), never
 * counts, and nothing from an environment: a query holds no tokens or credentials.
 */
export function queryForSupport(query: SavedQuery, environments: ReadonlyArray<QueryEnvironmentRef> = []): QueryCopy {
    const keep = <T extends object>(o: T, keys: (keyof T)[]): Partial<T> => Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, o[k]])) as Partial<T>;
    // (what a view runs goes with it, its environment by name as well; how its last run went stays here)
    // (never a secret: fetchWithoutSecrets, against the environments as they are now)
    const sources = query.sources.map(s => {
        const kept = keep(s, ['id', 'name', 'endpointId', 'endpointName', 'request', 'system', 'view', 'executionId', 'isBatch', 'environment', 'executedAt', 'file', 'off', 'runOf', 'run']) as QuerySource;
        const fetch = fetchWithoutSecrets(s, environments);
        return fetch ? { ...kept, fetch } : kept;
    });
    return {
        kind: 'dbmn.query', version: 1, copiedAt: new Date().toISOString(),
        query: { ...keep(query, ['name', 'joins', 'select', 'distinct', 'calc', 'search', 'searches', 'sort', 'totals', 'widths', 'numberColumns', 'createdAt', 'updatedAt']), sources }
    };
}

/**
 * A copied query made a saved one of this app's (Hub: Import a query): a new id and a free name; its views keep what
 * they read, and a run this computer doesn't have says so on its view (the query still opens, to look at and edit).
 * A problem is said in words for the user, and nothing is saved.
 */
/** An endpoint here, for an imported query's views to be found by (Import a query). */
export interface QueryEndpointRef { id: string; name: string; method?: string; path?: string }

/**
 * An imported view's endpoint here: by id, else by its one endpoint of that name (and method and path, when the view
 * says its request, "GET /inventory"). Endpoints imported from a .dbmn.zip get new ids here, so a query handed over with
 * them is found by name. Two that fit, or none: left as it came (its view then says its endpoint isn't here).
 */
export function endpointOfView(source: Pick<QuerySource, 'endpointId' | 'endpointName' | 'request'>, endpoints: ReadonlyArray<QueryEndpointRef>): QueryEndpointRef | undefined {
    const byId = endpoints.find(e => e.id === source.endpointId);
    if (byId) return byId;
    const request = String(source.request ?? '').trim().toUpperCase();
    const named = endpoints.filter(e => e.name === source.endpointName
        && (!request || request === `${String(e.method || 'GET').toUpperCase()} ${String(e.path ?? '').toUpperCase()}`));
    return named.length === 1 ? named[0] : undefined;
}

export async function importQueryCopy(state: QueryState, text: string, environments: ReadonlyArray<QueryEnvironmentRef> = [], endpoints: ReadonlyArray<QueryEndpointRef> = []): Promise<{ query?: SavedQuery; problem?: string }> {
    let copy: Partial<QueryCopy> | undefined;
    try { copy = JSON.parse(String(text ?? '').trim()) as Partial<QueryCopy>; } catch { copy = undefined; }
    const q = copy?.query;
    if (!copy || copy.kind !== 'dbmn.query' || !q || !Array.isArray(q.sources) || !Array.isArray(q.joins)) {
        return { problem: 'That is not a copied query. Copy it again with Copy the query, and paste all of it.' };
    }
    if ((copy.version ?? 1) > 1) return { problem: 'This query was copied from a newer DBMN. Update DBMN, then import it.' };
    const now = new Date().toISOString();
    const query = {
        ...(JSON.parse(JSON.stringify(q)) as SavedQuery),
        id: newId(ID_PREFIX),
        name: freeReportName(state, String(q.name || 'Imported query').slice(0, REPORT_NAME_MAX)),
        createdAt: q.createdAt || now, updatedAt: now, reached: 4
    } as SavedQuery;
    // (its saved searches as a query keeps them: a pasted copy may have been edited)
    if (query.searches !== undefined) query.searches = cleanSearches(query.searches);
    // A view that runs names its environment by id; on another computer the id differs, so it is found by its name.
    // Two of that name, or none: it is left as it came, and its run says so (never a guess)
    // A pasted copy may have been edited: a secret in it is left out here too
    for (const source of query.sources) {
        delete source.lastRun;
        // (its endpoint by name when the id isn't here: imported endpoints get new ids)
        if (!source.file && source.endpointId && endpoints.length) {
            const endpoint = endpointOfView(source, endpoints);
            if (endpoint) source.endpointId = endpoint.id;
        }
        if (!source.fetch) continue;
        const here = environmentOfView(source, environments);
        source.fetch = fetchWithoutSecrets(source, environments);
        if (here && source.fetch) source.fetch.environmentId = here.id;
    }
    repairQuery(query);
    await saveQuery(state, query);
    return { query };
}

export async function duplicateQuery(state: QueryState, id: string): Promise<SavedQuery | undefined> {
    const from = getQuery(state, id);
    if (!from) return undefined;
    const now = new Date().toISOString();
    const copy: SavedQuery = { ...JSON.parse(JSON.stringify(from)) as SavedQuery, id: newId(ID_PREFIX), name: freeReportName(state, `${from.name.slice(0, REPORT_NAME_MAX - 5)} copy`), createdAt: now, updatedAt: now };
    await saveQuery(state, copy);
    return copy;
}
