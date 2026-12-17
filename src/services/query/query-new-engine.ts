// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Query on its engine (src/services/engine; ARCHITECTURE.md, "Query's engine"). Every query runs
 * here. This file only translates: the views' rows and the lookup tables into the engine, the spec
 * into an engine Query (its joins and compare, calculated columns and functions, then a select of
 * Results' columns and each view's key), the engine's rows back into what Results reads (rows and
 * key values), and the engine's stats into the fields the Join step reads (QueryJoinStats).
 */
import { asColumnValue, callExpr, columnFnCall, type ColumnFn } from '../column-functions/column-functions';
import { QueryEngine } from '../engine/engine';
import { localEngineHost, type EngineHost } from '../engine/engine-host';
import type { CompareStats, Expr, FunctionName, JoinStats, Progress, Query, StatsWindow, Table, Value } from '../engine/engine-types';
import { ROW_LIMIT } from '../engine/engine-types';
import { FUNCTIONS } from '../engine/engine-types';
import type { FormulaNode } from './formula';
import { isCompare, queryCompare } from './query-compare';
import { resultColumns } from './query-columns';
import { comparedGroups, type RelationKind, type RowStatus, type StatusCounts, type StatusFilter } from './query-status';
import { calcExprs, type CalcFormulaNames, type StepsCalc } from './calc-steps';
import { compileFormula } from '../formula';
import { calcNames, chainLookups, queryChain } from './query-formula';
import { CALC_VIEW, type ColumnRef, type QueryFn, type QueryJoin, type QueryJoinStats, type QueryKey, type QuerySpec, type QueryWhere } from './query-types';

/** The compare's views, the Baseline first, and each one's key: one QueryKey per pair (+ AND). */
function compareKeysByView(spec: QuerySpec): { view: string; keys: QueryKey[] }[] {
    const joins = spec.joins.filter(j => j.kind === 'compare');
    const first = joins[0];
    if (!first) return [];
    const baseline = first.on[0]?.left.parts[0]?.view ?? spec.views[0]?.id ?? '';
    return [
        { view: baseline, keys: first.on.map(p => p.left) },
        ...joins.map(j => ({ view: j.view, keys: j.on.map(p => p.right) }))
    ];
}

/** One run's (or view's) figures against the Baseline, as the Join step shows them run by run. */
export interface JoinCount {
    /** Its records that find one of the Baseline's. */
    matched: number;
    /** Its records the Baseline hasn't (a blank key not counted: noKey). */
    onlyHere: number;
    /** The Baseline's records it hasn't (the Baseline's blank keys not counted). */
    onlyBaseline: number;
    /** Keys it holds more than once: the Baseline's record with one is compared with every one (a row each in Results). */
    repeatedKeys: number;
    /** Its records with one of those keys (each key's first record and its duplicates). */
    repeatedRecords: number;
    /** Keys the Baseline holds more than once. */
    baselineRepeatedKeys: number;
    /** Its records with a blank key. */
    noKey: number;
}

/**
 * The Join step's counts, run by run: for each view in the compare after the Baseline, a compare of the
 * Baseline and it alone (its figures don't wait for the others), then the whole compare once for
 * Results' rows. Empty when it isn't a compare with every key picked.
 */
export function joinCountPlan(spec: QuerySpec): { baseline: string; pairs: { view: string; query: Query }[]; whole: Query; key: string } | undefined {
    const byView = compareKeysByView(spec);
    if (byView.length < 2 || byView.some(v => !v.keys.length || v.keys.some(k => !k.parts.length || k.parts.some(p => !p.column)))) return undefined;
    const exprs = (v: { keys: QueryKey[] }): Expr[] => v.keys.flatMap(k => k.parts.map(p => withFns(k, p.view, refExpr(p))));
    const base = byView[0];
    return {
        baseline: base.view,
        pairs: byView.slice(1).map(v => ({ view: v.view, query: { steps: [{ as: 'compare', compare: [base.view, v.view], on: [exprs(base), exprs(v)], columns: [] }], result: 'compare' } })),
        whole: { steps: [{ as: 'compare', compare: byView.map(v => v.view), on: byView.map(exprs), columns: [] }], result: 'compare' },
        key: JSON.stringify(byView)
    };
}

/** The Status column a repeated key's records come with (the Join dialog's first column). */
export const JOIN_STATUS = 'Status';

/** Which of a Join count's records: matched, only in the run, only in the Baseline, a key it repeats, a blank key. */
export type JoinCountKind = 'matched' | 'onlyHere' | 'onlyBaseline' | 'repeat' | 'noKey';

/**
 * The records behind one of the Join step's counts, from that pair's compare kept in the engine (`kept`,
 * the Baseline and `other`): the shown view's columns (the Baseline's for onlyBaseline, else the other's),
 * named as they are. A repeated key's records come sorted by the key, so each key's records sit together.
 */
export function joinCountRowsQuery(kept: string, baseline: string, other: string, kind: JoinCountKind, columns: string[], keyColumns: string[]): Query {
    const own = (name: string): Expr => ({ column: name, of: 'compare' });
    const is = (name: string, value: Value): Expr => ({ fn: '=', args: [own(name), { value }] });
    const blank = is('status', 'noKey');
    const where: Expr = kind === 'matched' ? and([is(`missing:${baseline}`, 0), is(`missing:${other}`, 0), not(blank)])
        : kind === 'onlyHere' ? and([is(`missing:${baseline}`, 1), is(`missing:${other}`, 0), not(blank)])
            : kind === 'onlyBaseline' ? and([is(`missing:${other}`, 1), is(`missing:${baseline}`, 0), not(blank)])
                : kind === 'repeat' ? and([is(`repeated:${other}`, 1), is(`missing:${other}`, 0)])
                    : and([blank, is(`missing:${other}`, 0)]);
    const shown = kind === 'onlyBaseline' ? baseline : other;
    const steps: Query['steps'] = [
        { as: 'compare', from: kept },
        { as: 'kept', filter: 'compare', where },
        // (a repeated key's records: a Status first, Duplicate on each key's later records, as the Join dialog shows them)
        { as: 'rows', select: 'kept', columns: [...(kind === 'repeat' ? [{ name: JOIN_STATUS, value: { fn: 'IF', args: [is('duplicate', 1), { value: 'Duplicate' }, { value: '' }] } as Expr }] : []), ...columns.map(c => ({ name: c, value: { column: c, of: shown } }))] }
    ];
    if (kind === 'repeat' && keyColumns.length) steps.push({ as: 'sorted', sort: 'rows', by: keyColumns.map(c => ({ value: { column: c }, descending: false, order: 'shown' as const })) });
    return { steps, result: kind === 'repeat' && keyColumns.length ? 'sorted' : 'rows' };
}

/** A pair's figures from its compare's statistics (the Baseline first, the other second). */
export function joinCountOf(stats: CompareStats): JoinCount {
    const [base, other] = stats.perInput;
    return {
        matched: other?.againstBaseline.matched ?? 0,
        onlyHere: Math.max(0, (other?.againstBaseline.only ?? 0) - (other?.noKey ?? 0)),
        onlyBaseline: Math.max(0, (base?.againstAll.onlyHere ?? 0) - (base?.noKey ?? 0)),
        repeatedKeys: other?.againstAll.repeatedKeys ?? 0,
        repeatedRecords: other?.againstAll.repeatedRecords ?? 0,
        baselineRepeatedKeys: base?.againstAll.repeatedKeys ?? 0,
        noKey: other?.noKey ?? 0
    };
}

function compareKeys(spec: QuerySpec): QueryKey[] {
    return compareKeysByView(spec).flatMap(v => v.keys);
}

/**
 * A column function as an engine Expr around `x`: its call (column-functions.ts columnFnCall), the one
 * definition the in-memory run uses too. `col` gives another column's Expr, for a step that names one.
 */
export function fnExpr(x: Expr, f: ColumnFn, col: (id: string) => Expr = () => { throw new Error('A step names another column, and nothing here gives columns'); }): Expr {
    return callExpr(columnFnCall(f), x, col, id => ({ value: lookupTableName(id) }));
}

/** A lookup table's name in the engine. */
export function lookupTableName(id: string): string {
    return `__lookup_${id}`;
}

/**
 * A lookup table a formula names (`lookup:uom tms wms`), in the engine: loaded by its name, its columns by their names
 * (loadLookupByName), as the formula writes them (dobermann#30). A saved 0.5.0 Translate values reads the table by id.
 */
export function formulaLookupName(name: string): string {
    return `__lookupname_${name}`;
}

/** The calculated columns that run: each by its formula, or 0.5.0's steps (one with neither is left out by the controller). */
export function stepsCalcs(spec: Pick<QuerySpec, 'calc'>): StepsCalc[] {
    return (spec.calc ?? []).filter(x => !!x.chain || !!x.start).map((x): StepsCalc => (x.chain
        ? { name: x.name, chain: queryChain(x.chain) }
        : { name: x.name, start: x.start, steps: x.steps ?? [] }));
}

/** How a calculated column's formula names columns (`@Stock.onHand`, another calculation's name) and lookups, in this query. */
export function calcFormulaNames(spec: Pick<QuerySpec, 'views' | 'calc'>): CalcFormulaNames {
    const names = calcNames(spec.views, spec.calc ?? []);
    return { id: name => names.get(name), lookup: (table, from, to) => ({ table: formulaLookupName(table), from, to }) };
}

/** Does a column or key have functions: 0.5.0's steps, or a formula. */
export function hasFns(h: { fns?: QueryFn[]; chain?: string } | undefined): boolean {
    return !!h && (!!h.fns?.length || !!h.chain);
}

/**
 * `x` through a column's or a key's functions: its formula (dobermann#30), compiled by the one definition
 * (compileFormula), a column it names read from the same view; else the steps saved in 0.5.0 that could not be
 * written as a formula, as before.
 */
export function withFns(h: { fns?: QueryFn[]; chain?: string }, view: string, x: Expr): Expr {
    if (h.chain) {
        return compileFormula(queryChain(h.chain), {
            column: name => ({ column: name, of: view }),
            self: x,
            lookup: (table, from, to) => ({ table: formulaLookupName(table), from, to })
        });
    }
    return (h.fns ?? []).reduce<Expr>((y, f) => fnExpr(y, f, sameView(view)), x);
}

/**
 * A calculated column's formula (formula.ts's tree) as an engine Expr: formulaSql, node for node.
 * `column(key)` gives a column's Expr. Every builder function is an engine function of the same
 * name; the engine's listed differences from SQLite apply (engine-types.ts). COMPARE has no single
 * value: its sides are columns of their own (resultColumns), as in formulaSql.
 */
export function formulaExpr(node: FormulaNode, column: (key: string) => Expr): Expr {
    const go = (n: FormulaNode): Expr => formulaExpr(n, column);
    switch (node.k) {
        case 'num': return { value: Number.isFinite(node.v) ? node.v : null };
        case 'str': return { value: node.v };
        case 'ref': return column(node.key);
        case 'neg': return { fn: 'NEG', args: [go(node.a)] };
        case 'bin': return { fn: node.op, args: [go(node.a), go(node.b)] };
        case 'fn': {
            if (node.name === 'COMPARE') throw new Error('Formula: COMPARE has no single value; write each side');
            if (!(FUNCTIONS as readonly string[]).includes(node.name)) throw new Error(`Formula: no function ${node.name}`);
            return { fn: node.name as FunctionName, args: node.args.map(go) };
        }
    }
}

/** A view's column with its functions, the first innermost. */
/** A step that names another column, on a key or a cell: that column of the same view. */
const sameView = (view: string) => (id: string): Expr => ({ column: id, of: view });

export function refExpr(ref: ColumnRef): Expr {
    // (a step naming another column reads it from the same view)
    return withFns(ref, ref.view, { column: ref.column, of: ref.view });
}

/** How Results' rows come out of the engine's select: which of its columns is what. */
export interface CompareLayout {
    /** Results' columns (resultColumns(spec)). */
    columns: ColumnRef[];
    /** The compare's views, the Baseline first. */
    places: string[];
    /** For each place, its key's parts: their select column, and the key's separator (several parts joined as SQL's || would). */
    keyParts: { at: number[]; separator: string }[];
    /** For a Results column that is the compare's key (shown from whichever view has the record): the key's place pair. */
    keyColumnOf: (number | undefined)[];
    /** A compare's status columns (statusColumns), when asked for. */
    status?: StatusLayout;
}

/** The spec as an engine Query: the compare, then a select of Results' columns and each view's key parts. */
export function compareQuery(spec: QuerySpec): { query: Query; layout: CompareLayout } {
    const byView = compareKeysByView(spec);
    const places = byView.map(v => v.view);
    const columns = resultColumns(spec);
    // A key part per column of each pair's key (a key of two columns is two parts: they match as both)
    const keyExprs = byView.map(v => v.keys.flatMap(k => k.parts.map(p => withFns(k, p.view, refExpr(p)))));
    const select: { name: string; value: Expr }[] = columns.map((c, i) => ({ name: `c${i}`, value: refExpr(c) }));
    const keyParts = byView.map((v, p) => {
        const at = keyExprs[p].map((e, i) => { select.push({ name: `k${p}_${i}`, value: e }); return select.length - 1; });
        return { at, separator: v.keys.length === 1 && v.keys[0].parts.length > 1 ? v.keys[0].separator ?? '' : '' };
    });
    // Results' key column: a Baseline key column (no functions) shows whichever view's key the record has
    const first = spec.joins.find(j => j.kind === 'compare');
    const keyColumnOf = columns.map(c => {
        if (hasFns(c) || !first) return undefined;
        const pair = first.on.findIndex(p => p.left.parts.length === 1 && !hasFns(p.left) && p.left.parts[0].view === c.view && p.left.parts[0].column === c.column && !hasFns(p.left.parts[0]));
        return pair < 0 ? undefined : pair;
    });
    return {
        query: {
            steps: [
                { as: 'compare', compare: places, on: keyExprs, columns: [] },
                { as: 'rows', select: 'compare', columns: select }
            ],
            result: 'rows'
        },
        layout: { columns, places, keyParts, keyColumnOf }
    };
}

/** A key value as SQL's || makes it from its parts: blank when a part is blank. */
function joinedKey(parts: Value[], separator: string): Value {
    if (parts.length === 1) return parts[0];
    if (parts.some(p => p === null)) return null;
    return parts.map(p => String(p)).join(separator);
}

/** Results' rows and each row's key in each place, from the engine's rows (QuerySession.rows({ extra }) gives the same shape). */
export function resultRows(rows: Value[][], layout: CompareLayout): { rows: unknown[][]; keyValues: unknown[][] } {
    const outRows: unknown[][] = [];
    const keyValues: unknown[][] = [];
    for (const row of rows) {
        const keys = layout.keyParts.map(k => joinedKey(k.at.map(i => row[i]), k.separator));
        const shown = layout.columns.map((_, i) => {
            const pair = layout.keyColumnOf[i];
            if (pair === undefined || row[i] !== null) return row[i];
            // The key from whichever view has the record (COALESCE over the views' keys)
            for (const k of layout.keyParts) { const v = row[k.at[pair] ?? -1]; if (v !== null && v !== undefined) return v; }
            return null;
        });
        outRows.push(shown);
        keyValues.push(keys);
    }
    return { rows: outRows, keyValues };
}

/**
 * The compare summary's figures as the Join step reads them (QueryJoinStats per Compare join, by
 * its view): each later view's records against the Baseline on its own join's right side; the
 * Baseline's on every join's left side, against the whole compare (its records no other view
 * has, its repeats). Rows after: the compare's rows.
 */
export function compareJoinStats(stats: CompareStats, places: string[]): Map<string, QueryJoinStats> {
    const base = stats.perInput[0];
    const out = new Map<string, QueryJoinStats>();
    places.slice(1).forEach((view, i) => {
        const x = stats.perInput[i + 1];
        const ab = x.againstBaseline;
        const none = { oneToOne: 0, oneToMany: 0, manyToOne: 0, manyToMany: 0 };
        out.set(view, {
            leftRows: base.rows,
            leftMatched: base.rows - base.againstAll.onlyHere,
            rightRows: x.rows,
            rightMatched: ab.matched,
            rowsAfter: stats.rows,
            relationship: !ab.matched ? 'none' : ab.repeatedKeys ? 'oneToMany' : 'oneToOne',
            keys: { ...none, oneToOne: ab.oneToOne, oneToMany: ab.repeatedKeys, manyToOne: base.againstAll.repeatedKeys },
            typeMismatch: false,
            rows: { ...none, oneToOne: ab.oneToOne, manyToOne: base.againstAll.repeatedRecords },
            records: { ...none, oneToOne: ab.oneToOne, oneToMany: ab.repeatedRecords },
            leftBlank: base.noKey,
            rightBlank: x.noKey,
            leftValues: 0,
            rightValues: 0,
            values: [],
            valuesTotal: 0
        });
    });
    return out;
}

/** A view's rows into the engine, its values as Query's tables hold them (yes/no as text, a whole number as one). */
export function loadView(engine: QueryEngine, viewId: string, columns: string[], rows: Record<string, unknown>[]): void {
    engine.load(viewId, { columns, rows: rows.map(r => columns.map(c => asColumnValue(r[c]))) });
}

/** Rows a piece of a view carries to the engine (a worker's message stays small; the page gives way between pieces). */
const PIECE = 20_000;

/** A view's rows into an engine host, a piece at a time. */
export async function loadViewInto(host: EngineHost, viewId: string, columns: string[], rows: Record<string, unknown>[]): Promise<void> {
    const piece = (from: number) => ({ columns, rows: rows.slice(from, from + PIECE).map(r => columns.map(c => asColumnValue(r[c]))) });
    if (rows.length <= PIECE) { await host.load(viewId, piece(0)); return; }
    await host.load(viewId, piece(0), { more: true });
    for (let from = PIECE; from < rows.length; from += PIECE) await host.append(viewId, piece(from), { last: from + PIECE >= rows.length });
}

/** A lookup table a formula names into an engine host: under its name, its columns by their names (formulaLookupName). */
export async function loadLookupByName(host: EngineHost, table: { name: string; columns: { id: string; name: string }[]; rows: Array<Record<string, string>> }): Promise<void> {
    await host.load(formulaLookupName(table.name), { columns: table.columns.map(c => c.name), rows: table.rows.map(r => table.columns.map(c => (r[c.id] === undefined ? null : String(r[c.id])))) });
}

/** A lookup table into an engine host (loadLookupTable's rows). */
export async function loadLookupInto(host: EngineHost, table: { id: string; columns: { id: string }[]; rows: Array<Record<string, string>> }): Promise<void> {
    const columns = table.columns.map(c => c.id);
    await host.load(lookupTableName(table.id), { columns, rows: table.rows.map(r => columns.map(c => (r[c] === undefined ? null : String(r[c])))) });
}

/** A compare run on the engine: Results' rows and key values, the Join step's figures, and the total. */
export interface CompareOnEngine {
    rows: unknown[][];
    keyValues: unknown[][];
    stats: Map<string, QueryJoinStats>;
    total: number;
    layout: CompareLayout;
}

/**
 * Runs any query (buildQuery): the views must be loaded (loadView). `onProgress` hears each stage;
 * `cancel` stops it (undefined is returned). The Join step's figures: a compare's from CompareStats,
 * each plain join's from its JoinStats (the values behind a count not yet: `values` empty). Throws
 * with the engine's words when the query can't run (the row limit among them).
 * `timings`: how long each part took, in ms, for the stage timings the setting logs.
 */
/** The engine refused a join past the row limit: which join of the spec, how many rows, and the figures counted until then. */
export class TooManyOnEngine extends Error {
    constructor(readonly tooMany: { join: number; rows: number; limit: number }, readonly stats: Map<string, QueryJoinStats>) {
        super(`Join ${tooMany.join + 1} would make ${tooMany.rows} rows`);
    }
}

/** A plain join's figures as the Join step reads them, with the values behind each count (the first 50 of each kind, as today). */
async function plainJoinStats(host: EngineHost, result: string, step: string, stats: JoinStats): Promise<QueryJoinStats> {
    const kinds: StatsWindow['kind'][] = ['onlyLeft', 'onlyRight', 'oneToOne', 'oneToMany', 'manyToOne', 'manyToMany'];
    const values = (await Promise.all(kinds.map(async kind => {
        const w = await host.stats(result, step, { kind, side: 'left', from: 0, count: 50 }) as Table;
        const parts = w.columns.length - 2;
        return w.rows.map(r => ({ key: r.slice(0, parts), left: Number(r[parts]), right: Number(r[parts + 1]) }));
    }))).flat();
    return { ...stats, typeMismatch: false, values };
}

/** The Join step's figures from a run: a compare's from CompareStats, each plain join's (its spec index's view) from its JoinStats. */
async function joinFigures(spec: QuerySpec, places: string[], get: (step: string) => Promise<JoinStats | CompareStats | undefined>, values?: (step: string, stats: JoinStats) => Promise<QueryJoinStats>): Promise<Map<string, QueryJoinStats>> {
    const compare = places.length ? await get('compare') as CompareStats | undefined : undefined;
    const out = compare ? compareJoinStats(compare, places) : new Map<string, QueryJoinStats>();
    const plain = spec.joins.filter(j => j.kind !== 'compare');
    for (const [i, j] of plain.entries()) {
        const st = await get(`join${i + 1}`) as JoinStats | undefined;
        if (st) out.set(j.view, values ? await values(`join${i + 1}`, st) : { ...st, typeMismatch: false, values: [] });
    }
    return out;
}

/** A query's compare step as what it compares (its inputs and keys; not what it adds for a status): the same text, the same rows. */
export function compareStepKey(query: Query): string {
    const step = query.steps.find(s => 'compare' in s && s.as === 'compare') as Extract<Query['steps'][number], { compare: string[] }> | undefined;
    return step ? JSON.stringify([step.compare, step.on]) : '';
}

/**
 * The query with its compare step read from a compare kept from an earlier run (RunOptions.keepSteps),
 * when that run compared the same (compareStepKey): no compare made again. Else as it is.
 */
export function fromKeptCompare(query: Query, kept: { id: string; step: string } | undefined): Query {
    if (!kept || compareStepKey(query) !== kept.step) return query;
    return { ...query, steps: query.steps.map(s => ('compare' in s && s.as === 'compare' ? { as: 'compare', from: kept.id } : s)) };
}

/** An engine as an EngineHost (tests and the VS Code host hand in the engine itself). */
const hostOf = (engine: QueryEngine | EngineHost): EngineHost => (engine instanceof QueryEngine ? localEngineHost(engine) : engine);

export async function runOnEngine(engineIn: QueryEngine | EngineHost, spec: QuerySpec, onProgress?: (p: Progress) => void, options?: { keep?: boolean; sort?: ShownSort | null; status?: PagedStatus; hold?: boolean; sample?: number }): Promise<(CompareOnEngine & { timings: [string, number][]; duplicates: number; notNumbers: NotNumbers; kept?: PagedResult; held?: PagedResult; compare?: { id: string; step: string }; sample?: SampleFacts }) | undefined> {
    const timings: [string, number][] = [];
    let at = now();
    const lap = (what: string) => { const t = now(); timings.push([what, Math.round(t - at)]); at = t; };
    const engine = hostOf(engineIn);
    // Kept for Results' pages: as Results first asks for them (its sort, a compare's status columns), and in the
    // same run the rows alike in every column shown (Distinct's count): one run serves the Join step and Results
    // (a compare: held without its sort, its status worked out once; the sort then a run from it)
    const holding = !!options?.keep && !!options.status && !!options.hold;
    // (a compare's sample, for Join and Columns: no rows alike, no numbers counted; Results works them out, runHeld)
    const sample = options?.sample !== undefined && isCompare(spec.joins) ? options.sample : undefined;
    const built = options?.keep ? pagedQuery(spec, holding ? null : options.sort, undefined, holding ? { ...options.status!, filter: undefined } : options.status, undefined, sample) : buildQuery(spec);
    const { layout } = built;
    const query: Query = options?.keep && !spec.distinct && sample === undefined ? withAlike(built.query, layout) : built.query;
    // Results' columns that read text as a number: their rows where it wasn't one, counted in the same run
    const counted = sample === undefined ? readsNumbersColumns(built.query) : [];
    // (a compare's own step kept too, when Results' rows are: the sample record and a calculation's first rows read from it)
    const keepCompare = !!options?.keep && query.steps.some(s => 'compare' in s && s.as === 'compare');
    const out = await engine.run(query, { onProgress: p => { onProgress?.(p); }, ...(counted.length ? { countNotNumbers: counted } : {}), ...(holding ? { hold: true } : {}), ...(keepCompare ? { keepSteps: ['compare'] } : {}) });
    lap('engine run');
    if ('cancelled' in out) return undefined;
    if ('problems' in out) {
        // Past the row limit: which join (by the spec's numbering), and the figures counted until then
        const failing = out.problems.find(p => /^join\d+$/.test(p.step));
        if (failing && out.stats) {
            const plain = spec.joins.map((j, i) => ({ j, i })).filter(x => x.j.kind !== 'compare');
            const at = plain[Number(failing.step.slice(4)) - 1]?.i ?? 0;
            const stats = await joinFigures(spec, layout.places, async step => out.stats?.[step]);
            throw new TooManyOnEngine({ join: at, rows: (out.stats[failing.step] as JoinStats).rowsAfter, limit: ROW_LIMIT }, stats);
        }
        throw new Error(out.problems.map(p => p.message).join(' '));
    }
    let keep = false;
    try {
        const stats = await joinFigures(spec, layout.places, async step => await engine.stats(out.result, step) as JoinStats | CompareStats, (step, st) => plainJoinStats(engine, out.result, step, st));
        lap('statistics');
        if (options?.keep) {
            // Its rows stay in the engine, read a page at a time; the rows alike counted in the same run
            keep = true;
            const duplicates = spec.distinct ? 0 : (out.steps?.rows ?? out.total) - (out.steps?.alike ?? out.steps?.rows ?? out.total);
            const held = holding ? { id: out.result, total: out.total, layout } : undefined;
            // (Results' remembered sort, from the held rows)
            let kept: PagedResult = { id: out.result, total: out.total, layout };
            if (held && options.sort) {
                const sorted = await runPaged(engine, spec, options.sort, onProgress, undefined, options.status, held.id);
                if (!sorted) { await engine.release(held.id); return undefined; }
                kept = sorted;
                lap('sorted');
            }
            const facts = sample !== undefined ? (await engine.stats(out.result, 'compare') as CompareStats).sample : undefined;
            return { rows: [], keyValues: [], stats, total: out.total, layout, timings, duplicates: sample !== undefined ? 0 : duplicates, notNumbers: notNumbersOf(out.notNumbers, query), kept, ...(held ? { held } : {}), ...(out.kept?.compare ? { compare: { id: out.kept.compare, step: compareStepKey(query) } } : {}), ...(facts ? { sample: facts } : {}) };
        }
        const read = await engine.read(out.result, 0, out.total);
        lap('read every row');
        const { rows, keyValues } = resultRows(read.rows, layout);
        lap('rows for Results');
        // Rows alike in every column shown: what Distinct would fold
        const seen = new Set<string>();
        for (const r of rows) seen.add(r.map(v => (v === null ? '\u0000' : typeof v === 'number' ? `n${v}` : `t${String(v)}`)).join('\u0001'));
        const duplicates = spec.distinct ? 0 : rows.length - seen.size;
        lap('rows alike');
        return { rows, keyValues, stats, total: out.total, layout, timings, duplicates, notNumbers: notNumbersOf(out.notNumbers, query) };
    } finally {
        if (!keep) await engine.release(out.result);
    }
}

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Results' columns (by number) with rows where text read as a number wasn't one, and how many rows (James, 2026-11-21: blank, plus a count). */
/**
 * Results' columns' counts from the engine's count pass: text that wasn't a number (left blank), and with `kind: 'twice'`
 * values a lookup table holds in two rows (left as they were, Translate values).
 */
export type NotNumbers = { column: number; rows: number; kind?: 'twice'; name?: string }[];

/** The functions that read text as a number (engine-values.ts readNumberCounted). */
const READS_NUMBERS = new Set<string>(['+', '-', '*', '/', 'NEG', 'ROUND', 'ABS', 'FLOOR', 'CEIL', 'NUMBER', 'NUMERIC']);
// (and Translate values, whose values a lookup table may hold twice: counted in the same pass)
const readsNumbers = (e: Expr): boolean => 'fn' in e && (READS_NUMBERS.has(e.fn) || e.fn === 'TRANSLATE' || e.args.some(readsNumbers));

/** Results' columns (c0, c1…) whose value reads text as a number somewhere: the ones worth counting. */
function readsNumbersColumns(query: Query): string[] {
    const select = [...query.steps].reverse().find((s): s is Extract<Query['steps'][number], { select: string }> => 'select' in s && s.columns.some(c => c.name === 'c0'));
    return select ? select.columns.filter(c => /^c\d+$/.test(c.name) && readsNumbers(c.value)).map(c => c.name) : [];
}

/**
 * A join key's Translate values meeting a value its lookup table holds in two rows (James, 2026-11-23, the mock's step 6:
 * "yes ok"): the first row's value is used (the first row wins, 2026-11-23), and said. Counted per key column for the line above Results
 * ("In the lookup table twice, so the first row's was used: N rows in <column>"), as Results' own columns are (NotNumbers,
 * kind 'twice', by name). One small run over each side whose key translates (the lookup tables already loaded).
 */
export async function joinKeysTwice(engineIn: QueryEngine | EngineHost, spec: QuerySpec): Promise<{ view: string; name: string; rows: number }[]> {
    const engine = hostOf(engineIn);
    const out: { view: string; name: string; rows: number }[] = [];
    const seen = new Set<string>();
    const translates = (h: { fns?: QueryFn[]; chain?: string }) => (h.fns ?? []).some(f => f.fn === 'translate') || chainLookups(h.chain).length > 0;
    for (const join of spec.joins) {
        for (const pair of join.on) {
            for (const side of [pair.left, pair.right]) {
                if (!translates(side) && !side.parts.some(p => translates(p))) continue;
                const views = [...new Set(side.parts.map(p => p.view))];
                if (views.length !== 1) continue;   // (a key made of two views' columns: not counted)
                const view = views[0];
                const name = side.parts.map(p => p.column).join(' + ');
                if (seen.has(`${view}\n${name}`)) continue;
                seen.add(`${view}\n${name}`);
                const run = await engine.run({ steps: [{ as: 'rows', from: view }, { as: 'keys', select: 'rows', columns: [{ name: 'k', value: keyExpr(side) }] }], result: 'keys' }, { countNotNumbers: ['k'] });
                if (!('result' in run)) continue;
                try {
                    const rows = run.notNumbers?.keys?.['twice:k'] ?? 0;
                    if (rows) out.push({ view, name, rows });
                } finally {
                    await engine.release(run.result);
                }
            }
        }
    }
    return out;
}

/** The run's counts for Results' columns, by column number. */
function notNumbersOf(noted: Record<string, Record<string, number>> | undefined, query: Query): NotNumbers {
    const step = query.result ?? '';
    return Object.entries(noted?.[step] ?? {}).flatMap(([name, rows]) => {
        const twice = /^twice:c(\d+)$/.exec(name);
        if (twice) return [{ column: Number(twice[1]), rows, kind: 'twice' as const }];
        return /^c\d+$/.test(name) ? [{ column: Number(name.slice(1)), rows }] : [];
    });
}

/**
 * Runs the compare: the views must be loaded (loadView). `onProgress` hears each stage; `cancel`
 * stops it (undefined is returned). Throws with the engine's words when the query can't run.
 */
export async function runCompareOnEngine(engineIn: QueryEngine | EngineHost, spec: QuerySpec, onProgress?: (p: Progress) => void): Promise<CompareOnEngine | undefined> {
    const engine = hostOf(engineIn);
    const { query, layout } = compareQuery(spec);
    const out = await engine.run(query, { onProgress });
    if ('cancelled' in out) return undefined;
    if ('problems' in out) throw new Error(out.problems.map(p => p.message).join(' '));
    try {
        const stats = await engine.stats(out.result, 'compare') as CompareStats;
        const read = await engine.read(out.result, 0, out.total);
        const { rows, keyValues } = resultRows(read.rows, layout);
        return { rows, keyValues, stats: compareJoinStats(stats, layout.places), total: out.total, layout };
    } finally {
        await engine.release(out.result);
    }
}

/* ---------- Any query: plain joins, a view brought in beside a compare, calculated columns, Distinct ---------- */

/** The first of `values` that is not blank: COALESCE, as IF(x = x, x, …) (x = x is blank only when x is). */
function coalesce(values: Expr[]): Expr {
    return values.reduceRight<Expr | undefined>((rest, x) => (rest ? { fn: 'IF', args: [{ fn: '=', args: [x, x] }, x, rest] } : x), undefined) ?? { value: null };
}

/**
 * One side of a join pair as an Expr: a column, or several joined end to end with the separator
 * as SQL's || joins them (blank when any is blank), then the key's own functions.
 */
export function keyExpr(key: QueryKey): Expr {
    const parts = key.parts.map(refExpr);
    let joined: Expr;
    if (parts.length === 1) joined = parts[0];
    else {
        const pieces = key.separator ? parts.flatMap((p, i) => (i ? [{ value: key.separator! } as Expr, p] : [p])) : parts;
        const known = parts.length === 1 ? { fn: '=' as const, args: [parts[0], parts[0]] } : { fn: 'AND' as const, args: parts.map(p => ({ fn: '=' as const, args: [p, p] })) };
        joined = { fn: 'IF', args: [known, { fn: 'CONCAT', args: pieces }] };
    }
    return withFns(key, key.parts[0]?.view ?? '', joined);
}

/** A join's value lines that say something: a column and a value (one half-written asks nothing yet). */
export function joinWheres(join: Pick<QueryJoin, 'where'>): QueryWhere[] {
    return (join.where ?? []).filter(w => !!w.view && !!w.column && w.value.trim() !== '');
}

/**
 * A value line as a test: the column's text is the value, capitals not counting; `a|b` any of them; a leading `!`
 * none of them.
 */
export function whereExpr(w: QueryWhere): Expr {
    const typed = w.value.trim();
    const not = typed.startsWith('!');
    const values = (not ? typed.slice(1) : typed).split('|').map(v => v.trim()).filter(v => v !== '');
    const text: Expr = { fn: 'UPPER', args: [{ fn: 'TEXT', args: [{ column: w.column, of: w.view }] }] };
    const each = values.map<Expr>(v => ({ fn: '=', args: [text, { value: v.toUpperCase() }] }));
    const any: Expr = each.length === 1 ? each[0] : { fn: 'OR', args: each };
    // (not: a blank is not the value either, so it passes)
    return not ? { fn: 'IF', args: [any, { value: 0 }, { value: 1 }] } : any;
}

/**
 * A join's pairs for the engine, its value lines folded into the first pair: a row that fails a line has no key
 * there, and a blank key matches nothing. A line on the joining view is on the pair's right side; one on any
 * earlier view is on its left (the rows so far hold every earlier view's columns).
 */
export function joinOn(join: QueryJoin): { left: Expr; right: Expr }[] {
    const wheres = joinWheres(join);
    const only = (key: Expr, tests: Expr[]): Expr => (tests.length ? { fn: 'IF', args: [tests.length === 1 ? tests[0] : { fn: 'AND', args: tests }, key] } : key);
    return join.on.map((p, i) => ({
        left: only(keyExpr(p.left), i === 0 ? wheres.filter(w => w.view !== join.view).map(whereExpr) : []),
        right: only(keyExpr(p.right), i === 0 ? wheres.filter(w => w.view === join.view).map(whereExpr) : [])
    }));
}

/**
 * Any query as an engine Query: a compare step over the compare's views (when it is one), then each
 * other join in order on what came before, then a select of Results' columns (calculated ones by
 * their formula, a compare's key from whichever view has the record) and each compare view's key;
 * Distinct a group by every column.
 */
export function buildQuery(spec: QuerySpec, options?: { status?: StatusPlaces; sample?: number }): { query: Query; layout: CompareLayout } {
    const steps: Query['steps'] = [];
    const byView = compareKeysByView(spec);
    const places = byView.map(v => v.view);
    let base = spec.views[0].id;
    const keyExprs = byView.map(v => v.keys.flatMap(k => k.parts.map(p => withFns(k, p.view, refExpr(p)))));
    // (a compare's status: its compared columns compared by the compare step itself when it can, nativeCompared)
    const native = options?.status && byView.length ? nativeCompared(spec, places, options.status) : undefined;
    if (byView.length) {
        steps.push({ as: 'compare', compare: places, on: keyExprs, columns: native?.columns ?? [], ...(native?.notCompared.length ? { notCompared: native.notCompared } : {}), ...(options?.sample !== undefined ? { sample: options.sample } : {}) });
        base = 'compare';
    }
    spec.joins.filter(j => j.kind !== 'compare').forEach((j, i) => {
        steps.push({ as: `join${i + 1}`, join: j.kind as 'inner' | 'left' | 'right' | 'outer', left: base, right: j.view, on: joinOn(j) });
        base = `join${i + 1}`;
    });
    const columns = resultColumns(spec);
    const byKey = (key: string): Expr => { const at = key.indexOf('\n'); return { column: key.slice(at + 1), of: key.slice(0, at) }; };
    // (every calculated column with steps, once, in order of use: the controller has left out any it can't run)
    let made: Map<string, Expr> | undefined;
    const calcs = () => (made ??= calcExprs(stepsCalcs(spec), byKey, id => ({ value: lookupTableName(id) }), calcFormulaNames(spec)));
    const first = spec.joins.find(j => j.kind === 'compare');
    const keyColumnOf = columns.map(c => {
        if (c.view === CALC_VIEW || hasFns(c) || !first) return undefined;
        const pair = first.on.findIndex(p => p.left.parts.length === 1 && !hasFns(p.left) && p.left.parts[0].view === c.view && p.left.parts[0].column === c.column && !hasFns(p.left.parts[0]));
        return pair < 0 ? undefined : pair;
    });
    const valueOf = (c: ColumnRef, i: number): Expr => {
        if (c.view !== CALC_VIEW) {
            const pair = keyColumnOf[i];
            // A compare's key column: whichever view's key the record has
            if (pair !== undefined) return coalesce([refExpr(c), ...byView.slice(1).map(v => v.keys[pair]).filter(Boolean).map(keyExpr)]);
            return refExpr(c);
        }
        // A calculated column (a COMPARE formula a column per side: "name 1", "name 2"…)
        // A calculated column: its steps (calc-steps.ts), each other column it names by its key
        const made = calcs().get(c.column);
        if (!made) throw new Error(`Query: no calculated column "${c.column}"`);
        return made;
    };
    const select: { name: string; value: Expr }[] = columns.map((c, i) => ({ name: `c${i}`, value: valueOf(c, i) }));
    const keyParts = byView.map((v, p) => {
        const at = keyExprs[p].map((e, i) => { select.push({ name: `k${p}_${i}`, value: e }); return select.length - 1; });
        return { at, separator: v.keys.length === 1 && v.keys[0].parts.length > 1 ? v.keys[0].separator ?? '' : '' };
    });
    // Each row's status, worked out as Results works it out (statusColumns), when asked for
    let status: StatusLayout | undefined;
    if (options?.status && byView.length) {
        const made = statusColumns(spec, select.slice(0, columns.length).map(c => c.value), places, options.status, !!native);
        select.push(...made.columns);
        status = made.layout;
    }
    steps.push({ as: 'rows', select: base, columns: select });
    if (spec.distinct) steps.push({ as: 'distinct', group: 'rows', by: select.map(c => ({ name: c.name, value: { column: c.name } })), aggregates: [] });
    return {
        query: { steps, result: spec.distinct ? 'distinct' : 'rows' },
        // (the keys already shown by a compare's key column: resultRows leaves them as they are)
        layout: { columns, places, keyParts, keyColumnOf: columns.map(() => undefined), ...(status ? { status } : {}) }
    };
}

/**
 * A compare's status on Results, worked out by the engine as Results has always worked it out
 * (query-status.ts rowStatus), equal by the engine's sameValue (42 and "42" alike, as rowStatus's
 * text; "042" and 42 not): each compared column's
 * cells measured against its first cell that is shown and whose view has the record; which places
 * differ, which compare views lack the record, which repeat the key, the relation. Cells may be any
 * column of the query: a compare view's, a view joined beside it, a COMPARE calculation's side.
 */
export interface StatusPlaces {
    /** A compare view's place on Results (BL, C1…). */
    label: (view: string) => string;
    /** A Results column's place, as rowStatus names it (a view's place, a calculation's side). */
    placeOfColumn: (column: number) => string;
    /** Places hidden on Results: left out of every status. */
    hidden: string[];
}

/** The status columns a select adds (statusColumns) and where they are. */
export interface StatusLayout {
    /** Compare views (ids), their places. */
    places: string[];
    labels: string[];
    /** Places a cell can differ in, in order. */
    diffPlaces: string[];
    groups: string[];
    hidden: string[];
    /** Compared by the compare step (nativeCompared): stored a row at a time, nothing to hold. */
    native?: boolean;
}

/**
 * A compare's compared columns as the compare step compares them (engine-compare.ts: each measured
 * against the first input that has the record and is compared, by sameValue, two blanks alike), so
 * its differs and diff columns are stored once a row rather than worked out from expressions. Only
 * where that is Results' own rule: every shown cell is a compare view's own column, one per view, in
 * the views' order, and the Baseline is shown. Else undefined (statusColumns' expressions).
 */
function nativeCompared(spec: QuerySpec, places: string[], where: StatusPlaces): { columns: { name: string; values: (Expr | null)[] }[]; notCompared: string[] } | undefined {
    if (where.hidden.includes(where.label(places[0]))) return undefined;
    const resultCols = resultColumns(spec);
    // (a compare's key column shows the key from whichever view has it: buildQuery's valueOf, not the view's own)
    const first = spec.joins.find(j => j.kind === 'compare');
    const isKey = (c: ColumnRef) => !hasFns(c) && !!first?.on.some(p => p.left.parts.length === 1 && !hasFns(p.left) && p.left.parts[0].view === c.view && p.left.parts[0].column === c.column && !hasFns(p.left.parts[0]));
    const columns: { name: string; values: (Expr | null)[] }[] = [];
    for (const [gi, g] of comparedGroups(resultCols).entries()) {
        const values: (Expr | null)[] = places.map(() => null);
        let last = -1;
        for (const i of g.cells) {
            const c = resultCols[i];
            const p = places.indexOf(c.view);
            if (c.view === CALC_VIEW || p < 0 || p <= last || isKey(c)) return undefined;
            last = p;
            values[p] = refExpr(c);
        }
        columns.push({ name: `g${gi}`, values });
    }
    return { columns, notCompared: places.filter(v => where.hidden.includes(where.label(v))) };
}

const known = (e: Expr): Expr => ({ fn: '=', args: [e, e] });
const not = (e: Expr): Expr => ({ fn: 'NOT', args: [e] });
const and = (parts: Expr[]): Expr => (parts.length === 0 ? { value: 1 } : parts.length === 1 ? parts[0] : { fn: 'AND', args: parts });
const or = (parts: Expr[]): Expr => (parts.length === 0 ? { value: 0 } : parts.length === 1 ? parts[0] : { fn: 'OR', args: parts });
const ifThen = (test: Expr, then: Expr, otherwise: Expr): Expr => ({ fn: 'IF', args: [test, then, otherwise] });
/** Two cells differ: not sameValue; a blank and a value differ; two blanks don't. 1 or 0, never blank. */
const differ = (a: Expr, b: Expr): Expr => ifThen(known(a), ifThen(known(b), { fn: '<>', args: [a, b] }, { value: 1 }), ifThen(known(b), { value: 1 }, { value: 0 }));
const yes = (e: Expr): Expr => ifThen(e, { value: 1 }, { value: 0 });

/** The status columns for a select over a compare (named s_…), from Results' columns' values. */
function statusColumns(spec: QuerySpec, values: Expr[], places: string[], where: StatusPlaces, native = false): { columns: { name: string; value: Expr }[]; layout: StatusLayout } {
    const labels = places.map(where.label);
    const shown = (place: string) => !where.hidden.includes(place);
    const own = (name: string): Expr => ({ column: name, of: 'compare' });
    const missing = (p: number): Expr => ({ fn: '=', args: [own(`missing:${places[p]}`), { value: 1 }] });
    // A record whose key is blank (James, 2026-11-21): its own status, No key, when the result holding it is shown
    const holders = places.map((_, p) => p).filter(p => shown(labels[p]));
    const keyIsBlank: Expr = { fn: '=', args: [own('status'), { value: 'noKey' }] };
    const noKey = and([keyIsBlank, or(holders.map(p => not(missing(p))))]);
    const columns: { name: string; value: Expr }[] = [];
    const resultCols = resultColumns(spec);
    // Each compared column: its cells (shown), each present when its view has the record; a cell differs from the first present
    const groups = comparedGroups(resultCols);
    const diffPlaces: string[] = [];
    const placeFlags = new Map<string, Expr[]>();
    // Compared by the compare step (nativeCompared): its differs and diff columns, stored once a row
    const placeView = new Map<string, string>();
    if (native) groups.forEach((g, gi) => {
        columns.push({ name: `s_g${gi}`, value: own(`differs:g${gi}`) });
        g.cells.filter(i => shown(where.placeOfColumn(i))).forEach(i => {
            const place = where.placeOfColumn(i);
            if (!placeView.has(place)) { placeView.set(place, resultCols[i].view); diffPlaces.push(place); }
        });
    });
    if (!native) groups.forEach((g, gi) => {
        const cells = g.cells.filter(i => shown(where.placeOfColumn(i)));
        const present = cells.map(i => { const p = places.indexOf(resultCols[i].view); return p >= 0 ? not(missing(p)) : { value: 1 } as Expr; });
        const flags = cells.map((i, k) => {
            if (k === 0) return { value: 0 } as Expr;
            const firstIs = (j: number) => and([present[j], not(or(present.slice(0, j)))]);
            return yes(and([not(noKey), present[k], or(cells.slice(0, k).map((jCol, j) => and([firstIs(j), differ(values[i], values[jCol])])))]));
        });
        columns.push({ name: `s_g${gi}`, value: yes(or(flags)) });
        cells.forEach((i, k) => {
            const place = where.placeOfColumn(i);
            if (!placeFlags.has(place)) { placeFlags.set(place, []); diffPlaces.push(place); }
            placeFlags.get(place)!.push(flags[k]);
        });
    });
    diffPlaces.forEach((place, k) => columns.push({ name: `s_dp${k}`, value: native ? own(`diff:${placeView.get(place)}`) : yes(or(placeFlags.get(place)!)) }));
    // Compared by the compare step with every view shown: its own status and relation are Results' rule (a blank key
    // its own row, never DIFF; Same where nothing differs and no view lacks the record): read as they are
    const direct = native && !where.hidden.length;
    const statusIs = (v: string): Expr => ({ fn: '=', args: [own('status'), { value: v }] });
    places.forEach((v, p) => {
        columns.push({ name: `s_missing${p}`, value: ifThen(direct ? statusIs('noKey') : noKey, { value: 0 }, own(`missing:${v}`)) });
        columns.push({ name: `s_repeated${p}`, value: own(`repeated:${v}`) });
    });
    const shownMissing = places.map((_, p) => p).filter(p => shown(labels[p])).map(missing);
    const shownRepeated = places.map((_, p) => p).filter(p => shown(labels[p])).map(p => ({ fn: '=', args: [own(`repeated:${places[p]}`), { value: 1 }] } as Expr));
    const anyDiff = or(groups.map((_, gi) => ({ fn: '=', args: [{ column: `s_g${gi}` }, { value: 1 }] } as Expr)));
    // (worked out from the columns above: the select's own columns can't be read in it, so again from their parts)
    const groupFlags = columns.filter(c => /^s_g\d+$/.test(c.name)).map(c => ({ fn: '=', args: [c.value, { value: 1 }] } as Expr));
    void anyDiff;
    columns.push({ name: 's_diff', value: direct ? yes(statusIs('diff')) : yes(or(groupFlags)) });
    columns.push({ name: 's_same', value: direct ? yes(statusIs('same')) : yes(and([not(or(groupFlags)), not(or(shownMissing))])) });
    // (No key's place: the shown result holding the record)
    columns.push({ name: 's_nokey', value: holders.reduceRight<Expr>((rest, p) => ifThen(and([keyIsBlank, not(missing(p))]), { value: labels[p] }, rest), { value: null }) });
    // Relation: a shown Baseline without the record, only in another; a shown view without it, only in the Baseline; a shown view repeating the key, one to many
    const baseShown = shown(labels[0]);
    columns.push({
        name: 's_relation',
        value: direct ? own('relation') : ifThen(baseShown ? missing(0) : { value: 0 }, { value: 'onlyOther' }, ifThen(or(shownMissing), { value: 'onlyBase' }, ifThen(or(shownRepeated), { value: 'oneToMany' }, { value: 'oneToOne' })))
    });
    return { columns, layout: { places, labels, diffPlaces, groups: groups.map(g => g.name), hidden: where.hidden, ...(native ? { native } : {}) } };
}

/** A row's status (rowStatus's shape) from its status columns, by name. */
export function statusOfRow(get: (name: string) => Value, st: StatusLayout): RowStatus {
    const shown = (place: string) => !st.hidden.includes(place);
    const out: RowStatus = {
        diff: st.diffPlaces.filter((_, k) => get(`s_dp${k}`) === 1),
        missing: st.labels.filter((l, p) => shown(l) && get(`s_missing${p}`) === 1),
        groups: st.groups.filter((_, g) => get(`s_g${g}`) === 1)
    };
    const noKey = get('s_nokey');
    if (typeof noKey === 'string') out.noKey = noKey;
    out.relation = get('s_relation') as RelationKind;
    const repeated = st.labels.filter((l, p) => shown(l) && get(`s_repeated${p}`) === 1);
    if (repeated.length) out.repeated = repeated;
    return out;
}

/** Results' status filter (the Status ticks, a column's DIFF pill, the relations) as an engine filter over the status columns. */
export function statusFilterExpr(filter: StatusFilter, st: StatusLayout): Expr | undefined {
    const is = (column: string, v: Value): Expr => ({ fn: '=', args: [{ column }, { value: v }] });
    const all: Expr[] = [];
    if (filter.kinds) {
        const kinds: Expr[] = [];
        if (filter.kinds.includes('diff')) kinds.push(is('s_diff', 1));
        if (filter.kinds.includes('same')) kinds.push(is('s_same', 1));
        if (filter.kinds.includes('noKey')) kinds.push(known({ column: 's_nokey' }));
        st.labels.forEach((l, p) => { if (!st.hidden.includes(l) && filter.kinds!.includes(`missing:${l}`)) kinds.push(is(`s_missing${p}`, 1)); });
        all.push(or(kinds));
    }
    if (filter.columns?.length) all.push(or(filter.columns.map(c => st.groups.indexOf(c)).filter(g => g >= 0).map(g => is(`s_g${g}`, 1))));
    if (filter.relations) all.push(or(filter.relations.map(r => is('s_relation', r))));
    return all.length ? and(all) : undefined;
}

const RELATIONS: RelationKind[] = ['oneToOne', 'oneToMany', 'onlyBase', 'onlyOther'];

/** The Status menu's counts (statusCounts'), as a group over the status columns: one row of sums. */
export function statusCountsStep(input: string, st: StatusLayout): Query['steps'][number] {
    const sumOf = (name: string, e: Expr) => ({ name, fn: 'sum' as const, value: e });
    const is = (column: string, v: Value): Expr => ({ fn: '=', args: [{ column }, { value: v }] });
    return {
        as: 'counts', group: input, by: [],
        aggregates: [
            { name: 'all', fn: 'count' },
            sumOf('diff', { column: 's_diff' }),
            sumOf('same', { column: 's_same' }),
            sumOf('nokey', yes(known({ column: 's_nokey' }))),
            ...st.places.map((_, p) => sumOf(`missing${p}`, { column: `s_missing${p}` })),
            ...RELATIONS.map(r => sumOf(`rel_${r}`, is('s_relation', r))),
            ...st.groups.map((_, g) => sumOf(`g${g}`, { column: `s_g${g}` }))
        ]
    };
}

/** The counts' row as statusCounts gave them (a count only where there is one). */
export function statusCountsOf(row: Value[], st: StatusLayout): StatusCounts {
    const n = st.places.length;
    const num = (v: Value) => (typeof v === 'number' ? v : 0);
    const out: StatusCounts = { all: num(row[0]), diff: num(row[1]), same: num(row[2]), missing: {}, relations: {}, columns: {} };
    if (num(row[3])) out.noKey = num(row[3]);
    st.labels.forEach((l, p) => { const k = num(row[4 + p]); if (k && !st.hidden.includes(l)) out.missing[l] = k; });
    RELATIONS.forEach((r, i) => { const k = num(row[4 + n + i]); if (k) out.relations[r] = k; });
    st.groups.forEach((g, i) => { const k = num(row[4 + n + 4 + i]); if (k) out.columns[g] = k; });
    return out;
}

/* ---------- The Columns step's and Results' small reads, on the engine ---------- */

/** A lookup table (Translate values) into the engine, under the name TRANSLATE reads: its columns by id, its values as text. */
export function loadLookupTable(engine: QueryEngine, table: { id: string; columns: { id: string }[]; rows: Array<Record<string, string>> }): void {
    const columns = table.columns.map(c => c.id);
    engine.load(lookupTableName(table.id), { columns, rows: table.rows.map(r => columns.map(c => (r[c] === undefined ? null : String(r[c])))) });
}

/**
 * Each compare view's whole key, a part per column of every pair (as the compare matches them, and in the order the
 * layout's keyParts read them): the record window finds a view's records by all of them (a key of sku AND location
 * found nothing by its first alone, 2026-11-22).
 */
export function compareKeyPartExprs(spec: QuerySpec): { view: string; exprs: Expr[] }[] {
    return compareKeysByView(spec).filter(v => v.keys.length).map(v => ({ view: v.view, exprs: v.keys.flatMap(k => k.parts.map(p => withFns(k, p.view, refExpr(p)))) }));
}

/** Each compare view's key (its first pair's, as compareKeySql), as an Expr over that view alone. */
export function compareKeyExprs(spec: QuerySpec): { view: string; expr: Expr }[] {
    return compareKeysByView(spec).filter(v => v.keys[0]).map(v => ({ view: v.view, expr: keyExpr(v.keys[0]) }));
}

/** The query's rows as buildQuery makes them, but with these columns: the calculation check's first rows. */
export function queryWithColumns(spec: QuerySpec, columns: Expr[]): Query {
    const { query } = buildQuery({ ...spec, distinct: false });
    const last = query.steps[query.steps.length - 1] as Extract<Query['steps'][number], { select: string }>;
    return { steps: [...query.steps.slice(0, -1), { as: 'rows', select: last.select, columns: columns.map((value, i) => ({ name: `c${i}`, value })) }], result: 'rows' };
}

/** The label beside each line of the calculation check: a compare's key from whichever view has it, else the column. */
export function labelExpr(spec: QuerySpec, ref: ColumnRef): Expr {
    const keys = compareKeysByView(spec);
    const first = keys[0]?.keys.findIndex(k => k.parts.length === 1 && k.parts[0].view === ref.view && k.parts[0].column === ref.column && !hasFns(k) && !hasFns(k.parts[0])) ?? -1;
    if (first < 0) return refExpr(ref);
    return coalesce([refExpr(ref), ...keys.slice(1).map(v => v.keys[first]).filter(Boolean).map(keyExpr)]);
}

/**
 * The sample Join and Columns work on (James, 2026-11-21: "we should only be using this subset of
 * data... The only time it should be slow is when we are getting the results"): the Baseline's first
 * rows, and their keys looked up in the other views. The function dialog's few values too.
 */
export const SAMPLE_ROWS = 1000;
export const FN_SAMPLE_ROWS = SAMPLE_ROWS;

/** The function dialog's sample: a few different values of a view's column, as they are and as `fns` leave them; the record's own first. */
export function fnSampleQueries(view: string, column: string, fns: ColumnFn[], record: string, steps = false): { few: Query; own: Query | undefined } {
    const plain: Expr = { column, of: view };
    // (`steps`: the value after each function in turn, the dialog's chain of steps (James, 2026-11-23, mock v6); the last
    // column is the value after them all either way)
    const after: Expr[] = [];
    fns.reduce<Expr>((x, f) => { const next = fnExpr(x, f, sameView(view)); after.push(next); return next; }, plain);
    const made = after.length ? after[after.length - 1] : plain;
    const outs = steps && after.length ? after.map((value, i) => ({ name: `s${i + 1}`, value })) : [{ name: 'made', value: made }];
    const pick = { select: 'kept', columns: [{ name: 'plain', value: plain }, ...outs] };
    return {
        // (a few values to show: from the first rows of the view, never the whole of a large one)
        few: { steps: [
            { from: view, first: FN_SAMPLE_ROWS },
            { as: 'kept', filter: 'step 1', where: { fn: 'AND', args: [{ fn: '=', args: [plain, plain] }, { fn: '<>', args: [plain, { value: '' }] }] } },
            { as: 'picked', ...pick },
            { group: 'picked', by: [{ name: 'plain', value: { column: 'plain' } }, ...outs.map(o => ({ name: o.name, value: { column: o.name } }))], aggregates: [] }
        ] },
        own: record ? { steps: [
            { from: view },
            { as: 'kept', filter: 'step 1', where: { fn: '=', args: [{ fn: 'TEXT', args: [plain] }, { value: record }] } },
            pick
        ] } : undefined
    };
}

/** The record window's records of one view: the rows whose key is the row's (up to five). */
export function recordQuery(view: string, key: Expr | Expr[], value: Value | Value[]): Query {
    const keys = Array.isArray(key) ? key : [key];
    const values = Array.isArray(value) ? value : [value];
    const each: Expr[] = keys.map((k, i) => ({ fn: '=', args: [k, { value: values[i] }] }));
    return { steps: [{ from: view }, { filter: 'step 1', where: each.length === 1 ? each[0] : { fn: 'AND', args: each } }] };
}

/* ---------- Results by pages: its rows stay in the engine, read a window at a time ---------- */

/** Results' sort: a column of Results (its place), up or down. */
export interface ShownSort { column: number; dir: 'asc' | 'desc' }

/**
 * The query Results pages through: buildQuery; the search box's rows (a filter step by the host's
 * "search" row test, given `search`: query-search.ts); then sorted as Results sorts when a column is picked.
 */
export function pagedQuery(spec: QuerySpec, sort?: ShownSort | null, search?: unknown, status?: PagedStatus, held?: string, sample?: number): { query: Query; layout: CompareLayout } {
    const { query, layout } = buildQuery(spec, { ...(status ? { status } : {}), ...(sample !== undefined ? { sample } : {}) });
    // (from a compare held in the engine, its status worked out once: runHeld; else the whole query again)
    let base = held ? 'held' : query.result ?? 'rows';
    const steps: Query['steps'] = held ? [{ as: 'held', from: held }] : [...query.steps];
    if (search !== undefined) {
        // (the search reads Results' columns only: c0, c1… in order, searchTest)
        steps.push({ as: 'found', filter: base, test: { name: 'search', arg: search, columns: layout.columns.map((_, i) => `c${i}`) } });
        base = 'found';
    }
    // Results' status filter, over the engine's status columns
    const kept = status?.filter && layout.status ? statusFilterExpr(status.filter, layout.status) : undefined;
    if (kept) {
        steps.push({ as: 'kept', filter: base, where: kept });
        base = 'kept';
    }
    if (sort && Number.isInteger(sort.column) && sort.column >= 0 && sort.column < layout.columns.length) {
        steps.push({ as: 'sorted', sort: base, by: [{ value: { column: `c${sort.column}` }, descending: sort.dir === 'desc', order: 'shown' }] });
        base = 'sorted';
    }
    return { query: { steps, result: base }, layout };
}

/** A compare's status on Results' pages: its places (StatusPlaces: names, hidden ones) and the Status filter. */
export interface PagedStatus extends StatusPlaces {
    filter?: StatusFilter;
}

/** The status counts (statusCounts') among the rows the search finds: the paged query up to its search, then a group over its status columns. */
export async function pagedCounts(engineIn: QueryEngine | EngineHost, spec: QuerySpec, search: unknown, status: PagedStatus, held?: string, narrow?: StatusFilter): Promise<StatusCounts | undefined> {
    const engine = hostOf(engineIn);
    // (`narrow`: the filters to count under, the Status menu's other filters (otherFilters); none: every row the search finds)
    const { query, layout } = pagedQuery(spec, null, search, { ...status, filter: narrow }, held);
    if (!layout.status) return undefined;
    const st = layout.status;
    // The rows (the search's, or all of them), then each count in one pass over their status columns (statusCountsStep's, in its order)
    const out = await engine.run(query);
    if (!('result' in out)) return undefined;
    try {
        const { rows, values } = await engine.measure(out.result, [
            { column: 's_diff' }, { column: 's_same' }, { column: 's_nokey', known: true },
            ...st.places.map((_, p) => ({ column: `s_missing${p}` })),
            ...RELATIONS.map(r => ({ column: 's_relation', equals: r })),
            ...st.groups.map((_, g) => ({ column: `s_g${g}` }))
        ]);
        return statusCountsOf([rows, ...values], st);
    } finally {
        await engine.release(out.result);
    }
}

/** A page of a compare's Results with each row's status (rowStatus's shape) and its place in the paged result. */
export async function readStatusPage(engineIn: QueryEngine | EngineHost, paged: PagedResult, offset: number, limit: number, status: PagedStatus): Promise<{ rows: unknown[][]; status: RowStatus[]; index: number[] }> {
    const window = await hostOf(engineIn).read(paged.id, offset, limit);
    const { rows } = resultRows(window.rows, paged.layout);
    const at = new Map(window.columns.map((c, i) => [c, i]));
    void status;
    return { rows, status: window.rows.map(r => statusOfRow(name => r[at.get(name) ?? -1] ?? null, paged.layout.status!)), index: window.rows.map((_, i) => offset + i) };
}

/** One row of a paged result by its place: Results' row and its key in each compare view (the record window). */
export async function readPagedRow(engineIn: QueryEngine | EngineHost, paged: PagedResult, index: number): Promise<{ row: unknown[]; keys: unknown[]; parts: Value[][] } | undefined> {
    const window = await hostOf(engineIn).readRows(paged.id, [index]);
    if (!window.rows.length) return undefined;
    const { rows, keyValues } = resultRows(window.rows, paged.layout);
    // (each place's key, part by part: every column of a key of several)
    return { row: rows[0], keys: keyValues[0], parts: paged.layout.keyParts.map(k => k.at.map(i => window.rows[0][i])) };
}

/** A query's rows kept in the engine for Results to page through. */
export interface PagedResult {
    id: string;
    total: number;
    layout: CompareLayout;
}

/** Runs a paged query: its result kept (release it when done); undefined when stopped. */
export async function runPaged(engineIn: QueryEngine | EngineHost, spec: QuerySpec, sort?: ShownSort | null, onProgress?: (p: Progress) => void, search?: unknown, status?: PagedStatus, held?: string): Promise<PagedResult | undefined> {
    const engine = hostOf(engineIn);
    const { query, layout } = pagedQuery(spec, sort, search, status, held);
    const out = await engine.run(query, { onProgress });
    if ('cancelled' in out) return undefined;
    if ('problems' in out) throw new Error(out.problems.map(p => p.message).join(' '));
    return { id: out.result, total: out.total, layout };
}

/**
 * A compare held in the engine for Results (RunOptions.hold): every row and its status worked out
 * once, no sort, search or Status filter; Results' runs then start from it (pagedQuery's `held`).
 */
export async function runHeld(engineIn: QueryEngine | EngineHost, spec: QuerySpec, status: PagedStatus, onProgress?: (p: Progress) => void): Promise<(PagedResult & { figures?: FullFigures }) | undefined> {
    const engine = hostOf(engineIn);
    const built = pagedQuery(spec, null, undefined, { ...status, filter: undefined });
    const { layout } = built;
    // The whole compare: with it the figures Join and Columns only had for a sample (the join figures, numbers counted;
    // the rows alike afterwards, countAlike, so the first page doesn't wait for them)
    const query = built.query;
    const counted = readsNumbersColumns(built.query);
    // (status from expressions: every column held; from the compare step's own columns: its status columns only, holdStatus)
    const out = await engine.run(query, { onProgress, ...(counted.length ? { countNotNumbers: counted } : {}), ...(layout.status?.native ? {} : { hold: true }) });
    if ('cancelled' in out) return undefined;
    if ('problems' in out) throw new Error(out.problems.map(p => p.message).join(' '));
    const figures: FullFigures = {
        stats: await joinFigures(spec, layout.places, async step => await engine.stats(out.result, step) as JoinStats | CompareStats, (step, st) => plainJoinStats(engine, out.result, step, st)),
        duplicates: spec.distinct ? 0 : undefined,
        notNumbers: notNumbersOf(out.notNumbers, query),
        total: out.total,
        ...await quietOf(engine, out.result)
    };
    const run = { id: out.result, total: out.total, layout };
    if (!layout.status?.native) return { ...run, figures };
    try {
        return { ...await holdStatus(engine, run), figures };
    } finally {
        await engine.release(out.result);
    }
}

/** The compare step's unseen-only differences, when the run has a compare step (and some). */
async function quietOf(engine: EngineHost, result: string): Promise<{ quiet?: number }> {
    const stats = await Promise.resolve(engine.stats(result, 'compare')).catch(() => undefined) as CompareStats | undefined;
    return stats && 'quiet' in stats && stats.quiet ? { quiet: stats.quiet } : {};
}

/** A compare's figures from its whole run (runHeld): what Join showed for a sample until then. */
export interface FullFigures {
    stats: Map<string, QueryJoinStats>;
    /** Rows alike in every column shown (Distinct's count): undefined until counted (countAlike). */
    duplicates: number | undefined;
    notNumbers: NotNumbers;
    total: number;
    /**
     * DIFF cells that are only unseen characters or blank against null (CompareStats.quiet), over the
     * whole compare: Results' hidden characters come on by themselves for them. Taken here because the
     * held compare's status (holdStatus) is a result of its own, without the compare step's figures.
     */
    quiet?: number;
}

/** A compare's sample (Join and Columns): the Baseline's first records, how many there are in all, how many have their key in every view and in each. */
export type SampleFacts = { rows: number; of: number; inEvery: number; byInput: number[] };

/** Distinct's count for a compare held for Results: its rows alike in every column shown, counted from it (no compare again). */
export async function countAlike(engineIn: QueryEngine | EngineHost, held: PagedResult, onRun?: (result: string) => void): Promise<number | undefined> {
    const engine = hostOf(engineIn);
    const by = held.layout.columns.map((_, i) => ({ name: `c${i}`, value: { column: `c${i}` } as Expr }));
    // (its run named as it starts: the user's next request stops it, and it starts again after: undefined when stopped)
    const out = await engine.run({ steps: [{ as: 'held', from: held.id }, { as: 'alike', group: 'held', by, aggregates: [] }], result: 'alike' }, { onProgress: p => onRun?.(p.result) });
    if (!('result' in out)) return undefined;
    await engine.release(out.result);
    return held.total - out.total;
}

/** The rows alike in every column shown (Distinct's count), as a step after the rows. */
function withAlike(query: Query, layout: CompareLayout): Query {
    const shown = layout.columns.map((_, i) => ({ name: `c${i}`, value: { column: `c${i}` } as Expr }));
    return { steps: [...query.steps, { as: 'alike', group: 'rows', by: shown, aggregates: [] }], result: query.result };
}

/** The status columns statusColumns adds, by name. */
export function statusNames(st: StatusLayout): string[] {
    return [...st.groups.map((_, g) => `s_g${g}`), ...st.diffPlaces.map((_, k) => `s_dp${k}`), ...st.places.flatMap((_, p) => [`s_missing${p}`, `s_repeated${p}`]), 's_diff', 's_same', 's_nokey', 's_relation'];
}

/**
 * A compare's rows with their status columns worked out once and stored (the engine's hold): the
 * rows' values are read from the compare as they are, a page at a time. Results' sorts, filters,
 * searches and counts start from it.
 */
export async function holdStatus(engineIn: QueryEngine | EngineHost, run: PagedResult): Promise<PagedResult> {
    const engine = hostOf(engineIn);
    const id = await engine.hold(run.id, run.layout.status ? statusNames(run.layout.status) : []);
    return { id, total: run.total, layout: run.layout };
}

/** One page of Results from a paged result: the rows as Results shows them (keys left out). */
export async function readPage(engineIn: QueryEngine | EngineHost, paged: PagedResult, offset: number, limit: number): Promise<unknown[][]> {
    const window = await hostOf(engineIn).read(paged.id, offset, limit);
    return resultRows(window.rows, paged.layout).rows;
}

/** Every row of a paged result, a window at a time (export, Chain, totals): `each` hears each window. */
export async function eachPage(engineIn: QueryEngine | EngineHost, paged: PagedResult, each: (rows: unknown[][], offset: number) => void | Promise<void>, size = 20_000): Promise<void> {
    for (let offset = 0; offset < paged.total; offset += size) await each(await readPage(engineIn, paged, offset, size), offset);
}

/** Rows spread across a paged result, for what kind of values each column holds: 20 windows evenly apart (20 reads, not one per row). */
export async function spreadPage(engineIn: QueryEngine | EngineHost, paged: PagedResult, count: number): Promise<unknown[][]> {
    if (paged.total <= count) return readPage(engineIn, paged, 0, count);
    const windows = 20;
    const size = Math.ceil(count / windows);
    const out: unknown[][] = [];
    for (let i = 0; i < windows; i++) out.push(...await readPage(engineIn, paged, Math.floor((i * (paged.total - size)) / (windows - 1)), size));
    return out;
}

/** Results' totals as they were worked out on its rows: per column, the numbers' sum (blank when a value is text), to two places at most. */
export async function pagedTotals(engineIn: QueryEngine | EngineHost, paged: PagedResult): Promise<{ totals: (number | null)[]; places: number[] }> {
    const n = paged.layout.columns.length;
    // (Results' columns as the engine has them, none filled from another view's key: added up in the engine, no row read out)
    if (paged.layout.keyColumnOf.every(k => k === undefined)) return hostOf(engineIn).totals(paged.id, n);
    const sums = new Array<number>(n).fill(0);
    const any = new Array<boolean>(n).fill(false);
    const text = new Array<boolean>(n).fill(false);
    const decimals = new Array<number>(n).fill(0);
    await eachPage(engineIn, paged, rows => {
        for (const row of rows) for (let c = 0; c < n; c++) {
            const v = row[c];
            if (text[c] || v === null || v === undefined || v === '') continue;
            if (typeof v !== 'number') { text[c] = true; continue; }
            sums[c] += v;
            any[c] = true;
            if (decimals[c] < 2 && !Number.isInteger(v)) decimals[c] = Math.max(decimals[c], Math.min(2, (String(v).split('.')[1] ?? '').length || 2));
        }
    });
    const places = decimals.map((d, c) => (text[c] ? 0 : d));
    return { totals: sums.map((sum, c) => (text[c] || !any[c] ? null : Math.round(sum * 10 ** places[c]) / 10 ** places[c])), places };
}

/**
 * The Columns step's sample record on the engine (sampleRow's): every view's columns as they are,
 * then `extra` (the report's columns after their functions), from the first row where every view
 * has its record (its plain joins as inner joins, no compare view missing), else the first row.
 */
export function sampleQueries(spec: QuerySpec, raw: ColumnRef[], extra: ColumnRef[]): { everyView: Query; any: Query } {
    const exprs = [...raw, ...extra].map(refExpr);
    const any = queryWithColumns(spec, exprs);
    const inner: QuerySpec = { ...spec, joins: spec.joins.map(j => (j.kind === 'compare' ? j : { ...j, kind: 'inner' as const })) };
    const places = compareKeysByView(spec).map(v => v.view);
    const flags: Expr[] = places.map(p => ({ column: `missing:${p}`, of: 'compare' }));
    const withFlags = queryWithColumns(inner, [...exprs, ...flags]);
    const n = exprs.length;
    const everyView: Query = places.length
        ? {
            steps: [
                ...withFlags.steps,
                { as: 'present', filter: 'rows', where: and(places.map((_, i) => ({ fn: '=', args: [{ column: `c${n + i}` }, { value: 0 }] } as Expr))) },
                { as: 'sample', select: 'present', columns: exprs.map((_, i) => ({ name: `c${i}`, value: { column: `c${i}` } })) }
            ],
            result: 'sample'
        }
        : queryWithColumns(inner, exprs);
    return { everyView, any };
}

/** Which kept result Results' rows are: the query, its sort, its search, a compare's hidden views and Status filter. */
export function resultsKey(specKey: string, sort: ShownSort | null | undefined, search: string, status: PagedStatus | undefined): string {
    return `${specKey}\n${JSON.stringify(sort ?? null)}${search ? `\n${search}` : ''}${status ? `\n${JSON.stringify([status.hidden, status.filter ?? null])}` : ''}`;
}
