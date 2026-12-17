// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Query's formulas (dobermann#30): a column's or a join key's functions and a calculated column, each kept as the
 * formula typed in the builder (`chain`) and run through the one definition (src/services/formula, compileFormula).
 *
 * - A column's formula starts with that column (`@sku | trim | upper`); another column it names is the same
 *   view's. A key's formula may leave its start out: it starts from the key.
 * - A calculated column names any view's column as `@View.column` (a run's as `@BL.column`), and another
 *   calculated column by its name.
 * - A lookup names its table and columns (`lookup:uom tms wms`); the engine holds the table by name
 *   (formulaLookupName). A value the table doesn't have shows unchanged (dobermann#30, adopted).
 *
 * A query saved in 0.5.0 keeps its steps by name; it is converted as it opens (convertSavedQuery,
 * formula-convert.ts), giving the same values. Steps that can't be written as one formula stay as they were and
 * still run, with the "being replaced" note on their fx.
 */
import { calcToFormula, formatColumn, formulaColumns, formulaTables, parseFormula, stepsToFormula, type FormulaChain } from '../formula';
import type { ColumnFn } from '../column-functions/column-functions';
import type { ColumnRef, QueryCalc, QueryKey } from './query-types';

/** A formula that doesn't read where it is run: its problem, in words. */
export class QueryFormulaError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'QueryFormulaError';
    }
}

const parsed = new Map<string, FormulaChain>();

/**
 * A saved formula, read (once per text). A chain may leave its start out (it starts from the column's own value), or
 * start from a typed value (a calculated column's); the builder checks the names as it is written.
 */
export function queryChain(text: string): FormulaChain {
    const had = parsed.get(text);
    if (had) return had;
    const r = parseFormula(text, { self: true, valueStart: true });
    if (!r.ok || !r.chain) throw new QueryFormulaError(`The formula ${text} doesn't read: ${r.problems[0]?.message ?? r.incomplete?.message ?? 'it is unfinished'}`);
    if (parsed.size > 500) parsed.clear();
    parsed.set(text, r.chain);
    return r.chain;
}

/** The lookup tables a formula names (none when it doesn't read). */
export function chainLookups(text: string | undefined): string[] {
    if (!text) return [];
    try { return formulaTables(queryChain(text)); } catch { return []; }
}

/**
 * A calculated column's formula with a view called something else: every `@Was.column` written as `@Now.column`
 * (James, 2026-12-17, a view renamed: "now the formulas are broken… make sure these formulas get updated").
 * A formula that doesn't read is left as it is.
 */
export function relabelChain(text: string, was: string, now: string): string {
    if (!text || !was || was === now) return text;
    const r = parseFormula(text, { self: true, valueStart: true });
    let out = '';
    let p = 0;
    for (const t of r.tokens) {
        if (t.kind !== 'column' && t.as !== 'column') continue;
        const name = t.text.slice(1).replace(/^"/, '').replace(/"$/, '').replace(/""/g, '"');
        if (!name.startsWith(`${was}.`)) continue;
        out += text.slice(p, t.start) + formatColumn(`${now}${name.slice(was.length)}`);
        p = t.end;
    }
    return out + text.slice(p);
}

/** A view as a calculated column names its columns: its run (BL, C1…) or its name. */
export interface NamedView { id: string; name: string; run?: string; columns?: readonly string[] }

/** `View.column`, as a calculated column's formula names a view's column. */
export function calcColumnLabel(view: NamedView, column: string): string {
    return `${view.run || view.name}.${column}`;
}

/** The names a calculated column's formula can use, each with its id: `view\ncolumn`, or `calc:<name>` for another calculated column. */
export function calcNames(views: readonly NamedView[], calcs: readonly { name: string }[]): Map<string, string> {
    const out = new Map<string, string>();
    for (const v of views) for (const c of v.columns ?? []) out.set(calcColumnLabel(v, c), `${v.id}\n${c}`);
    for (const c of calcs) if (!out.has(c.name)) out.set(c.name, `calc:${c.name}`);
    return out;
}

/** The ids a calculated column's formula uses (its columns and other calculated columns), or the first name it uses that the query hasn't. */
export function calcChainIds(text: string, names: ReadonlyMap<string, string>): { ids: string[] } | { missing: string } {
    const used = formulaColumns(queryChain(text));
    const ids: string[] = [];
    for (const name of used) {
        const id = names.get(name);
        if (id === undefined) return { missing: name };
        ids.push(id);
    }
    return { ids };
}

/** Lookup tables by id, as 0.5.0's Translate values saved them. */
export interface SavedLookup { id: string; name: string; columns: readonly { id: string; name: string }[] }

/**
 * A query saved in 0.5.0, converted to formulas as it opens: each column's and key's steps, each calculated column's
 * start and steps. Changes it in place; true when anything changed. Steps that can't be written as one formula
 * (a column or a lookup table no longer there; Divide into after a bracket) stay as they were, and still run.
 */
export function convertSavedQuery(
    q: { joins: { on: { left: QueryKey; right: QueryKey }[] }[]; select?: ColumnRef[]; calc?: QueryCalc[] },
    views: readonly NamedView[],
    tables: readonly SavedLookup[]
): boolean {
    let changed = false;
    const table = (id: string) => tables.find(t => t.id === id);
    const onColumn = (ref: { column: string; fns?: ColumnFn[]; chain?: string }) => {
        if (!ref.fns?.length || ref.chain) return;
        // (a step's other column is the same view's, saved by its name)
        const made = stepsToFormula({ col: ref.column }, ref.fns, { column: id => id, table });
        if (!made.ok) return;
        ref.chain = made.text;
        delete ref.fns;
        changed = true;
    };
    // Translate values with neither column picked ran on the table's first two (the controller's withLookupColumns)
    const picked = (fns: ColumnFn[]): ColumnFn[] => fns.map(f => {
        if (f.fn !== 'translate' || (f.from && f.to)) return f;
        const cols = table(f.table)?.columns ?? [];
        return { ...f, from: f.from || cols[0]?.id || '', to: f.to || cols[1]?.id || cols[0]?.id || '' };
    });
    const onColumnPicked = (ref: { column: string; fns?: ColumnFn[]; chain?: string }) => {
        if (ref.fns?.length) ref.fns = picked(ref.fns);
        onColumn(ref);
    };
    const onKey = (key: QueryKey) => {
        key.parts.forEach(onColumnPicked);
        if (!key.fns?.length || key.chain) return;
        const fns = picked(key.fns);
        // A key of one column (every key the Join step makes): its own steps are that column's, after the column's own
        // (the page shows and edits the column's formula; a key's steps, kept apart, were never shown: the tester's
        // round 4, 2026-12-01)
        const only = key.parts.length === 1 ? key.parts[0] : undefined;
        if (only && !only.fns?.length) {
            const made = only.chain ? stepsToFormula('self', fns, { column: id => id, table }) : stepsToFormula({ col: only.column }, fns, { column: id => id, table });
            if (!made.ok) return;
            only.chain = only.chain ? `${only.chain} | ${made.text}` : made.text;
            delete key.fns;
            changed = true;
            return;
        }
        const made = stepsToFormula('self', fns, { column: id => id, table });
        if (!made.ok) return;
        key.chain = made.text;
        delete key.fns;
        changed = true;
    };
    q.joins.forEach(j => j.on.forEach(p => { onKey(p.left); onKey(p.right); }));
    (q.select ?? []).forEach(onColumnPicked);
    if (q.calc?.length) {
        // (`view\ncolumn` as `View.column`; `calc:name` as its name)
        const label = (id: string): string | undefined => {
            if (id.startsWith('calc:')) return id.slice(5);
            const at = id.indexOf('\n');
            const v = views.find(x => x.id === id.slice(0, at));
            return v && at > 0 ? calcColumnLabel(v, id.slice(at + 1)) : undefined;
        };
        for (const c of q.calc) {
            if (!c.start || c.chain) continue;
            const made = calcToFormula({ start: c.start, steps: c.steps ?? [] }, { column: label, table });
            if (!made.ok) continue;
            c.chain = made.text;
            delete c.start;
            delete c.steps;
            changed = true;
        }
    }
    return changed;
}
