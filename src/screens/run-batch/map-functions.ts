// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Run Batch's Map: a column's functions (steps) on its first rows, for the Functions window and the Sample's
 * In and Out (James, 2026-11-25: "I want to see the output… Only on this screen"). Worked out here, on the host,
 * with the one definition of each step (column-functions.ts), so Map shows what is sent: the page holds no copy
 * of the rules. A step that names another column reads that column of the same row.
 */
import { applyColumnStep, asColumnValue, MAP_FUNCTIONS, type ColumnFn, type ColumnValue } from '../../services/column-functions/column-functions';
import {
    answerFormula, formatChain, traceRow, formulaLoop, lookupTablesByName, parseFormula, stepsToFormula,
    type BuilderMessage, type FormulaChain, type FormulaTables, type FormulaView
} from '../../services/formula';
import type { LookupTable } from '../../services/lookup-tables/lookup-tables';

/*
 * The formula builder on Map (dobermann#30). A variable's formula starts from its own mapped value (a chain with no @
 * starts there); `@x` is another variable of the template, as mapped (its file column's value), before its own
 * steps: never a file column by name, so a mapping keeps working when the next file names its columns differently.
 * Read number and Read date are offered. A lookup that doesn't find a value fails the row at Validate.
 */

/** Which file column each variable is mapped to. */
export type MapMapping = Record<string, string>;

/** A variable's formula, read as Map reads it: from its own value, the template's other variables by @, Read number and Read date. */
export function mapChain(text: string, variables?: readonly string[]): { chain?: FormulaChain; error?: string } {
    // (a template's chain: a bare name is an input it declares, #30)
    const r = parseFormula(text, { self: true, readFile: true, inputs: true, inputStart: true, ...(variables ? { columns: variables } : {}) });
    if (!r.ok || !r.chain) return { error: r.problems[0]?.message ?? r.incomplete?.message ?? 'The formula is unfinished' };
    return { chain: r.chain };
}

/** A row of the file as a formula reads it: `@x` the value of x's column, its own value its column's. */
function mapRow(row: (name: string) => unknown, mapping: MapMapping, own: string, tables: FormulaTables) {
    // (a variable's, or an input's, as mapped; an input not mapped: the file's column of that name, as 0.5.0's steps read it)
    return { column: (name: string) => (mapping[name] ? row(mapping[name]) : row(name)), self: row(own), tables };
}

/** Each distinct answer of a column's steps once, with the first row it came from (`n`, from 0) and how many rows gave it. */
export function distinctAnswers(rows: readonly MapSampleRow[]): Array<MapSampleRow & { n: number; count: number }> {
    const seen = new Map<string, MapSampleRow & { n: number; count: number }>();
    rows.forEach((r, n) => {
        const k = JSON.stringify(r);
        const had = seen.get(k);
        if (had) had.count++; else seen.set(k, { ...r, n, count: 1 });
    });
    return [...seen.values()];
}

/**
 * #53: the answers on the page's groups (one row per distinct set of values, `count` rows each, the first at `first`)
 * as distinctAnswers gives them on the whole file: each distinct answer once, its first row `n`, how many rows, and
 * the file's row count. (A file of 200 rows or fewer is sent whole instead, each row answered.)
 */
export function groupedAnswers(sample: readonly MapSampleRow[], groups: ReadonlyArray<{ count: number; first: number }>): { rows: Array<MapSampleRow & { n: number; count: number }>; total: number } {
    const total = groups.reduce((n, g) => n + g.count, 0);
    const seen = new Map<string, MapSampleRow & { n: number; count: number }>();
    sample.forEach((r, i) => {
        const g = groups[i] ?? { count: 1, first: i };
        const k = JSON.stringify(r);
        const had = seen.get(k);
        if (had) { had.count += g.count; had.n = Math.min(had.n, g.first); } else seen.set(k, { ...r, n: g.first, count: g.count });
    });
    return { rows: [...seen.values()].sort((a, b) => a.n - b.n), total };
}

/** The file's columns a formula works on: the variable's own, then each variable, input or column it names (as mapped). */
function groupColumns(text: string, own: string, mapping: MapMapping, headers: readonly string[]): string[] {
    const named = (name: string) => new RegExp(`(^|[^\\w.])@?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w.])`).test(text);
    const columns = new Set<string>(own ? [own] : []);
    for (const [variable, column] of Object.entries(mapping)) if (column && named(variable)) columns.add(column);
    for (const header of headers) if (named(header)) columns.add(header);
    return [...columns];
}

/** The file's rows, one per distinct set of values in `columns`, with how many rows each stands for; kept per file and columns. */
const grouped = new WeakMap<unknown[][], Map<string, Array<{ row: unknown[]; count: number }>>>();
export function distinctRows(rows: unknown[][], headers: readonly string[], columns: readonly string[]): Array<{ row: unknown[]; count: number }> {
    let byColumns = grouped.get(rows);
    if (!byColumns) { byColumns = new Map(); grouped.set(rows, byColumns); }
    const key = columns.join('\u0001');
    const had = byColumns.get(key);
    if (had) return had;
    const at = columns.map(c => headers.indexOf(c));
    const seen = new Map<string, { row: unknown[]; count: number }>();
    for (const row of rows) {
        const k = JSON.stringify(at.map(i => (i < 0 ? null : row[i] ?? null)));
        const g = seen.get(k);
        if (g) g.count++; else seen.set(k, { row, count: 1 });
    }
    const out = [...seen.values()];
    byColumns.set(key, out);
    return out;
}

/** What the builder asks on Map, answered on the file's first rows: the view, with a loop through other variables refused, named. */
/**
 * #53: the file's columns a list or lookup is counted on across the whole file (each distinct value once, with how many
 * rows), or none when the formula has neither. The page counts them (it has the file) and sends the groups
 * (`groups`), never the file itself: 100,010 rows crossed to the host on every opening of the window, 4–5 s.
 */
export function wholeFileColumns(text: string, variable: string, mapping: MapMapping, headers: readonly string[]): string[] | undefined {
    if (!/\b(list|lookup)\s*:/i.test(text)) return undefined;
    return groupColumns(text, (mapping || {})[variable] || '', mapping || {}, headers);
}

export function mapFormula(m: { variable: string; ask: BuilderMessage; mapping: MapMapping; inputs?: string[]; headers: string[]; rows: unknown[][]; allRows?: unknown[][]; groups?: Array<{ row: unknown[]; count: number }>; others?: Record<string, string> }, tables: readonly LookupTable[]): FormulaView {
    const mapping = m.mapping || {};
    const own = mapping[m.variable] || '';
    const inputs = new Set(m.inputs ?? []);
    // (`@` names the template's other variables; its inputs are named bare, #30)
    const variables = Object.keys(mapping).filter(v => v !== m.variable && !inputs.has(v));
    const at = (row: unknown[], column: string) => { const i = m.headers.indexOf(column); return i < 0 ? null : asColumnValue(row[i]); };
    // (each row's values by name: the file's columns, then each variable and input as mapped)
    const valuesOf = (r: unknown[]) => ({ ...Object.fromEntries(m.headers.map(h => [h, at(r, h)])), ...Object.fromEntries(Object.keys(mapping).map(v => [v, at(r, mapping[v])])) });
    const view = answerFormula(m.ask, {
        columns: variables,
        inputs: true,
        // (a list or lookup: each distinct value across the whole file, counted, grouped once, not every row on every
        // keystroke: James, 2026-12-01)
        rows: m.allRows && /\b(list|lookup)\s*:/i.test(m.ask.text)
            ? distinctRows(m.allRows, m.headers, groupColumns(m.ask.text, own, mapping, m.headers)).map(g => ({ values: valuesOf(g.row), self: at(g.row, own), count: g.count }))
            // (#53: the same groups, counted by the page: given when the formula has a list or lookup)
            : m.groups && /\b(list|lookup)\s*:/i.test(m.ask.text)
                ? m.groups.map(g => ({ values: valuesOf(g.row), self: at(g.row, own), count: g.count }))
                : m.rows.map(r => ({ values: valuesOf(r), self: at(r, own) })),
        tables: tables.map(t => ({ name: t.name, columns: t.columns, rows: t.rows })),
        self: true, readFile: true, selfName: own || m.variable, result: 'Sends', startNote: 'As in the file'
    });
    // A loop (a uses @b, b uses @a) is refused, naming them
    const chains: Record<string, FormulaChain> = {};
    for (const [name, text] of Object.entries(m.others ?? {})) { if (name !== m.variable) { const c = mapChain(text).chain; if (c) chains[name] = c; } }
    const mine = mapChain(view.edit?.text ?? m.ask.text).chain;
    if (mine) chains[m.variable] = mine;
    const loop = formulaLoop(chains);
    if (loop && loop.includes(m.variable)) {
        view.ok = false;
        view.problems.push(`${loop.join(' uses ')}: a loop. Take one of them out.`);
    }
    return view;
}

/**
 * A Map formula split for Update Endpoint Template (dobermann#30: "Read number and Read date describe the file and stay
 * with the mapping"): its read steps, as the mapping keeps them (0.5.0's steps, which Map works out before the
 * template's chain), and the rest of the chain, which goes to the template. A formula that doesn't read: all of it rest.
 */
export function splitReadSteps(text: string): { read: ColumnFn[]; rest: string } {
    const r = parseFormula(text, { self: true, readFile: true, inputs: true, inputStart: true });
    if (!r.ok || !r.chain) return { read: [], rest: text };
    const read: ColumnFn[] = [];
    const steps = r.chain.steps.filter(s => {
        if (s.fn === 'readnum') { read.push({ fn: 'readnum', as: s.as }); return false; }
        if (s.fn === 'readdate') { read.push({ fn: 'readdate', as: s.as }); return false; }
        return true;
    });
    if (!read.length) return { read, rest: text };
    return { read, rest: steps.length || r.chain.start.kind !== 'self' ? formatChain({ ...r.chain, steps }) : '' };
}

/** 0.5.0's steps on a Map column as a formula: a step's other file column is the variable mapped to it (none: kept as steps). */
export function mapStepsToFormula(fns: ColumnFn[], mapping: MapMapping): { ok: true; text: string } | { ok: false; error: string } {
    const byColumn = (column: string) => Object.keys(mapping).find(v => mapping[v] === column);
    // (a file column no variable is mapped to: an input the chain declares, named after it, #30)
    const input = (column: string) => (/^[A-Za-z_][\w.]*$/.test(column) ? column : undefined);
    const made = stepsToFormula('self', fns, { column: byColumn, input });
    return made.ok ? { ok: true, text: made.text } : { ok: false, error: made.error };
}

const OFFERED = new Set<string>(MAP_FUNCTIONS.map(f => f.id));

/**
 * What is sent for a value: every cell is trimmed on its way out (James, 2026-11-25: "trimming stays"; the send path's
 * csvCells trims each cell), so a column's Out, and what Validate holds, is its value after the steps, trimmed the same
 * way: Map's Out is what is sent, with or without a Trim spaces step (which trims spaces only, as SQLite does).
 */
export function asSent(value: ColumnValue): ColumnValue {
    return typeof value === 'string' ? value.trim() : value;
}

/** One row's value through the steps: as it came, after each step, and where a step couldn't read it. */
export interface MapSampleRow {
    before: ColumnValue;
    steps: ColumnValue[];
    after?: ColumnValue;
    failedAt?: number;
    failed?: string;
}

/** A variable's formula on the file's first rows: each row's In, Out, or why it couldn't (a lookup miss fails it, as Validate will). */
export function mapFormulaSample(text: string, variable: string, mapping: MapMapping, headers: string[], rows: unknown[][], tables: readonly LookupTable[]): MapSampleRow[] {
    const read = mapChain(text);
    const own = mapping[variable] || '';
    const byName = lookupTablesByName(tables);
    return rows.map(row => {
        const at = (column: string): unknown => { const i = headers.indexOf(column); return i < 0 ? null : row[i]; };
        const before = asColumnValue(at(own));
        if (!read.chain) return { before, steps: [], failedAt: 0, failed: read.error };
        const r = traceRow(read.chain, mapRow(at, mapping, own, byName));
        if (r.failed !== undefined) return { before, steps: [], failedAt: 0, failed: `couldn't work out: ${r.failed}` };
        if (r.misses) return { before, steps: [], failedAt: 0, failed: r.steps.find(s => s.notIn)?.notIn ?? `${String(before ?? '')} isn't in the lookup table` };
        return { before, steps: [r.value], after: asSent(r.value) };
    });
}

/** The column's value on each row through the steps (`rows` are the file's first rows, under `headers`). */
export function mapSample(fns: ColumnFn[], column: string, headers: string[], rows: unknown[][]): MapSampleRow[] {
    const at = headers.indexOf(column);
    return rows.map(row => {
        const col = (id: string): unknown => { const i = headers.indexOf(id); return i < 0 ? null : row[i]; };
        const before = asColumnValue(at < 0 ? null : row[at]);
        const steps: ColumnValue[] = [];
        let now = before;
        for (let i = 0; i < fns.length; i++) {
            const r = applyColumnStep(now, fns[i], col);
            if ('failed' in r) return { before, steps, failedAt: i, failed: r.failed };
            now = r.value;
            steps.push(now);
        }
        return { before, steps, after: asSent(now) };
    });
}

/** The steps as the page sends them, kept only when each is a step this build knows (a page never sends anything else). */
export function knownSteps(fns: unknown): ColumnFn[] {
    if (!Array.isArray(fns)) return [];
    return fns.filter((f): f is ColumnFn => !!f && typeof f === 'object' && OFFERED.has(String((f as { fn?: unknown }).fn)));
}

/** What Next to Validate asks: each variable's column and steps, and the file's columns they read (values by column name). */
export interface MapTranslateAsk {
    /** Each variable with a formula (or 0.5.0's steps it couldn't be written as). */
    variables: { variable: string; column: string; fns?: unknown; formula?: string }[];
    columns: Record<string, unknown[]>;
    /** Which column each variable is mapped to: what a formula's @ reads. */
    mapping?: MapMapping;
}
/**
 * Each variable's values after its steps (what is stored and sent), how many rows a step couldn't read, and the rows
 * that fail at Validate (a lookup that didn't find the value, a formula that couldn't be worked out), each with the
 * value given and why, by row.
 */
export interface MapTranslated {
    values: Record<string, unknown[]>;
    unread: Record<string, number>;
    failures: Record<string, Record<number, { value: unknown; error: string }>>;
}

/**
 * The translated input (James, 2026-11-25: "we translate BEFORE we generate our Input file… Then the execution does not
 * need to do anything"): every row of each column with steps, through its steps, once, at Next to Validate. A value a
 * step can't read is kept as it came (Validate stops it, as for a value its type can't read); a blank stays blank.
 */
export function mapTranslate(ask: MapTranslateAsk, tables: readonly LookupTable[] = []): MapTranslated {
    const values: Record<string, unknown[]> = {};
    const unread: Record<string, number> = {};
    const failures: MapTranslated['failures'] = {};
    const columns = ask.columns || {};
    const mapping = ask.mapping || {};
    const byName = lookupTablesByName(tables);
    for (const v of ask.variables || []) {
        if (typeof v.formula === 'string' && v.formula.trim()) {
            const read = mapChain(v.formula);
            const own = Array.isArray(columns[v.column]) ? columns[v.column] : [];
            let bad = 0;
            const failed: Record<number, { value: unknown; error: string }> = {};
            values[v.variable] = own.map((raw, row) => {
                const at = (column: string): unknown => (Array.isArray(columns[column]) ? columns[column][row] : null);
                if (!read.chain) { bad += 1; failed[row] = { value: raw, error: `its formula doesn't read: ${read.error}` }; return raw; }
                const r = traceRow(read.chain, mapRow(at, { ...mapping, [v.variable]: v.column }, v.column, byName));
                if (r.failed !== undefined) { bad += 1; failed[row] = { value: raw, error: `couldn't work out: ${r.failed}` }; return raw; }
                const out = asSent(r.value);
                // (a lookup that didn't find the value, or a list it isn't in: the row fails at Validate, its value as left)
                if (r.misses) failed[row] = { value: out, error: r.steps.find(s => s.notIn)?.notIn ?? `${String(raw ?? '')} isn't in the lookup table` };
                return out;
            });
            unread[v.variable] = bad;
            if (Object.keys(failed).length) failures[v.variable] = failed;
            continue;
        }
        const fns = knownSteps(v.fns);
        const own = Array.isArray(columns[v.column]) ? columns[v.column] : [];
        let bad = 0;
        values[v.variable] = own.map((raw, row) => {
            const col = (id: string): unknown => (Array.isArray(columns[id]) ? columns[id][row] : null);
            let now = asColumnValue(raw);
            for (const f of fns) {
                const r = applyColumnStep(now, f, col);
                if ('failed' in r) { bad += 1; return raw; }
                now = r.value;
            }
            return asSent(now);
        });
        unread[v.variable] = bad;
    }
    return { values, unread, failures };
}
