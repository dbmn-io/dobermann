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
    answerFormula, evaluateRow, formulaLoop, lookupTablesByName, parseFormula, stepsToFormula,
    type BuilderMessage, type FormulaChain, type FormulaTables, type FormulaView
} from '../../services/formula';
import type { LookupTable } from '../../services/lookup-tables/lookup-tables';
import { writeVariableChain } from '../../data-loading/template-write';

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
    const r = parseFormula(text, { self: true, readFile: true, ...(variables ? { columns: variables } : {}) });
    if (!r.ok || !r.chain) return { error: r.problems[0]?.message ?? r.incomplete?.message ?? 'The formula is unfinished' };
    return { chain: r.chain };
}

/** A row of the file as a formula reads it: `@x` the value of x's column, its own value its column's. */
function mapRow(row: (name: string) => unknown, mapping: MapMapping, own: string, tables: FormulaTables) {
    return { column: (name: string) => (mapping[name] ? row(mapping[name]) : null), self: row(own), tables };
}

/** What the builder asks on Map, answered on the file's first rows: the view, with a loop through other variables refused, named. */
export function mapFormula(m: { variable: string; ask: BuilderMessage; mapping: MapMapping; headers: string[]; rows: unknown[][]; others?: Record<string, string> }, tables: readonly LookupTable[]): FormulaView {
    const mapping = m.mapping || {};
    const own = mapping[m.variable] || '';
    const variables = Object.keys(mapping).filter(v => v !== m.variable);
    const at = (row: unknown[], column: string) => { const i = m.headers.indexOf(column); return i < 0 ? null : asColumnValue(row[i]); };
    const view = answerFormula(m.ask, {
        columns: variables,
        rows: m.rows.map(r => ({ values: Object.fromEntries(variables.map(v => [v, at(r, mapping[v])])), self: at(r, own) })),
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

/** 0.5.0's steps on a Map column as a formula: a step's other file column is the variable mapped to it (none: kept as steps). */
export function mapStepsToFormula(fns: ColumnFn[], mapping: MapMapping): { ok: true; text: string } | { ok: false; error: string } {
    const byColumn = (column: string) => Object.keys(mapping).find(v => mapping[v] === column);
    const made = stepsToFormula('self', fns, { column: byColumn });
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
        const r = evaluateRow(read.chain, mapRow(at, mapping, own, byName));
        if (r.failed !== undefined) return { before, steps: [], failedAt: 0, failed: `couldn't work out: ${r.failed}` };
        if (r.misses) return { before, steps: [], failedAt: 0, failed: `${String(before ?? '')} isn't in the lookup table` };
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
                const r = evaluateRow(read.chain, mapRow(at, { ...mapping, [v.variable]: v.column }, v.column, byName));
                if (r.failed !== undefined) { bad += 1; failed[row] = { value: raw, error: `couldn't work out: ${r.failed}` }; return raw; }
                const out = asSent(r.value);
                // (a lookup that didn't find the value: the row fails at Validate, its value as the formula left it)
                if (r.misses) failed[row] = { value: out, error: `${String(raw ?? '')} isn't in the lookup table` };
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

/**
 * Update Endpoint Template, for Map's formulas (dobermann#30: Map is an editor for the template's chain): each variable's
 * placeholders given its formula as their chain (writeVariableChain), in the body, the path and the data loading
 * template. The template owns the chain from then on, so the mapping forgets the formula (it would run twice).
 */
export function chainsIntoEndpoint<T extends Record<string, unknown>>(endpoint: T, chains: Record<string, string>): T {
    const names = Object.keys(chains || {});
    if (!names.length) return endpoint;
    const write = (text: string) => names.reduce((t, name) => writeVariableChain(t, name, chains[name]), text);
    const next: Record<string, unknown> = { ...endpoint };
    for (const key of ['body', 'bodyWithComments', 'path']) if (typeof next[key] === 'string') next[key] = write(next[key] as string);
    const dlc = next.dataLoadingConfig as Record<string, unknown> | undefined;
    if (dlc) {
        const out: Record<string, unknown> = { ...dlc };
        if (typeof out.jsonTemplate === 'string') out.jsonTemplate = write(out.jsonTemplate);
        for (const kept of ['columnFormulas', 'columnFunctions']) {
            const was = out[kept] as Record<string, unknown> | undefined;
            if (was) { const left = { ...was }; names.forEach(n => { delete left[n]; }); out[kept] = left; }
        }
        next.dataLoadingConfig = out;
    }
    return next as T;
}

