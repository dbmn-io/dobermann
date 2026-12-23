// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Working a formula out: on a row in memory, step by step (the builder's table, Run Batch's Validate,
 * a template's value), and as an engine expression (Query's Results, Join keys, calculated columns).
 *
 * One definition: each step is the engine call it is (`stepExpr`), built from the engine's own
 * functions (engine-functions.ts). Query's engine runs that expression; the in-memory run works out
 * the very same expression with the same `callFunction`, so a value is the same everywhere. Only
 * Read number and Read date are not engine calls: they read a file's value, in Run Batch's Map only,
 * with the readers Map has always used (column-functions.ts applyColumnStep).
 *
 * What the in-memory run adds, for the screens to say:
 * - a failure: a step that can't be worked out at all ("divide by 0", "'abc' is not a number", a
 *   date Read date can't read). The value is blank there, as the engine gives it, and the chain stops;
 *   the screen says "couldn't work out: " and the reason. Validate blocks Next on it (dobermann#30).
 * - a lookup miss: the value isn't in the table, so it goes on unchanged, flagged, so Run Batch's
 *   Validate can fail the row while Query shows it unchanged (dobermann#30, still-to-decide 1, adopted).
 */
import { callFunction, type FunctionContext, type LookupSource } from '../engine/engine-functions';
import type { Expr, FunctionName } from '../engine/engine-types';
import { asText, fromValue, num, readNumber, toValue, truthy, type V } from '../engine/engine-values';
import { applyColumnStep, asColumnValue } from '../column-functions/column-functions';
import { formatChain, isSwap, type ChainStart, type FormulaChain, type FormulaStep, type IfTest, type Operand } from './formula-parse';

/** A value in a row, as Query's tables hold it: text, a number, or blank. */
export type FormulaValue = string | number | null;

/**
 * The hidden characters: what the table's ¶ marks, so `blank` and ¶ always agree (dobermann#30):
 * spaces, tabs, line breaks, non-breaking spaces, and characters that draw nothing (zero-width, the
 * byte-order mark, control characters). The same list as SPECIAL_ONE in
 * src/webviews/shared/dbmn-table.js; formula-blank.test.ts holds the two to each other.
 */
export const HIDDEN_CHARACTERS: string = (() => {
    const ranges: [number, number][] = [
        [0x20, 0x20], [0x09, 0x0a], [0x0d, 0x0d], [0xa0, 0xa0], [0xad, 0xad], [0x00, 0x08], [0x0b, 0x0c], [0x0e, 0x1f],
        [0x7f, 0x9f], [0x1680, 0x1680], [0x2000, 0x200f], [0x2028, 0x2029], [0x202f, 0x202f], [0x205f, 0x2064],
        [0x3000, 0x3000], [0xfeff, 0xfeff]
    ];
    let out = '';
    for (const [a, b] of ranges) for (let c = a; c <= b; c++) out += String.fromCharCode(c);
    return out;
})();

/** Blank as `if:blank` means it: nothing there, or only hidden characters. Not 0, not "N/A". */
export function isBlankValue(value: unknown): boolean {
    const v = asColumnValue(value);
    if (v === null) return true;
    if (typeof v === 'number') return false;
    for (const ch of v) if (!HIDDEN_CHARACTERS.includes(ch)) return false;
    return true;
}

/* ---------- Each step as an engine call ---------- */

const val = (value: string | number | null): Expr => ({ value });
const call = (fn: FunctionName, ...args: Expr[]): Expr => ({ fn, args });
/** Blank read as empty text, so a blank meets '' (and another blank) in `=`. */
const orEmpty = (e: Expr): Expr => call('IFBLANK', e, val(''));
/** Nothing you can see: hidden characters taken off the front leave nothing. */
const blankExpr = (e: Expr): Expr => call('=', call('LTRIM', orEmpty(e), val(HIDDEN_CHARACTERS)), val(''));
/** A value to put in order: a number when it reads as one, else as it is (two numbers compare as numbers, else as text). */
const ordered = (e: Expr): Expr => call('IFBLANK', call('NUMBER', e), e);
/** Contains, ignoring capitals; nothing is in everything. */
const containsExpr = (a: Expr, b: Expr): Expr => {
    const text = call('LOWER', orEmpty(a));
    const part = call('LOWER', orEmpty(b));
    return call('OR', call('=', part, val('')), call('<>', call('REPLACE', text, part, val('')), text));
};

/** The values a step is given that can be a column, a bracket or a value, in order (if: its test's, Then, Otherwise). */
export function stepOperands(s: FormulaStep): Operand[] {
    switch (s.fn) {
        case 'join': return s.parts.filter((p): p is Operand => p.kind !== 'self');
        case 'add': case 'subtract': case 'multiply': case 'divide': case 'pctfrom': return [s.other];
        case 'lookup': return (s.keys ?? []).map(k => k.value).filter((p): p is Operand => p.kind !== 'self');
        case 'if': return [...('value' in s.test ? [...(s.test.left ? [s.test.left] : []), s.test.value] : []), s.then, ...(s.otherwise ? [s.otherwise] : [])];
        default: return [];
    }
}

/** if's test on x, `o` the value it compares with. */
export function testExpr(t: IfTest, x: Expr, o?: Expr): Expr {
    switch (t.op) {
        case 'blank': return blankExpr(x);
        case '!blank': return call('NOT', blankExpr(x));
        // (= and != ignore capitals; == and !== are exact, capitals counting)
        case '=': return call('=', call('LOWER', orEmpty(x)), call('LOWER', orEmpty(o!)));
        case '!=': return call('<>', call('LOWER', orEmpty(x)), call('LOWER', orEmpty(o!)));
        case '==': return call('=', orEmpty(x), orEmpty(o!));
        case '!==': return call('<>', orEmpty(x), orEmpty(o!));
        case '~': return containsExpr(x, o!);
        case '!~': return call('NOT', containsExpr(x, o!));
        case '>': case '>=': case '<': case '<=': return call(t.op, ordered(x), ordered(o!));
    }
}

/** A lookup's table and columns as the engine names them (Query: its loaded table and the columns' ids). */
export type LookupNames = (table: string, from: string, to: string) => { table: string; from: string; to: string };
const sameNames: LookupNames = (table, from, to) => ({ table, from, to });

/** A formula that can't run where it was asked to (Read number in Query, a chain with no start and no value given). */
export class FormulaCompileError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'FormulaCompileError';
    }
}

/**
 * A step as an engine call on `x`, its operands' Exprs in `args` (stepOperands' order). The one
 * definition both Query's engine and the in-memory run work out.
 */
export function stepExpr(s: FormulaStep, x: Expr, args: Expr[], lookup: LookupNames = sameNames): Expr {
    switch (s.fn) {
        case 'trim': return call('TRIM', x);
        case 'upper': return call('UPPER', x);
        case 'lower': return call('LOWER', x);
        case 'dropzeros': return call('LTRIM', x, val('0'));
        case 'first': return call('SUBSTR', x, val(1), val(s.n));
        case 'last': return call('SUBSTR', x, val(-s.n));
        // (the fill written out to the width in front, the last `width` characters kept: never longer, as failure()
        //  stops a value already longer than the width; a blank stays blank)
        // (too long or signed: blank, as failure() says why: never cut)
        case 'pad': {
            const t = call('TEXT', x);
            return call('IF', blankExpr(x), x,
                call('IF', call('OR', call('>', call('LENGTH', t), val(s.width)), call('=', call('LEFT', t, val(1)), val('-')), call('=', call('LEFT', t, val(1)), val('+'))),
                    val(null), call('SUBSTR', call('CONCAT', val(s.fill.repeat(s.width)), t), val(-s.width))));
        }
        case 'replace': return call('REPLACE', x, val(s.from), val(s.to));
        case 'oneline': return call('REPLACE', call('REPLACE', call('REPLACE', x, val('\r\n'), val(' ')), val('\n'), val(' ')), val('\r'), val(' '));
        case 'join': {
            // (in the order written; `@` alone is the value so far)
            let k = 0;
            const all = s.parts.map(p => (p.kind === 'self' ? x : args[k++]));
            return call('CONCAT', ...(all.length < 2 ? [...all, val('')] : all));
        }
        case 'text': return call('TEXT', x);
        case 'length': return call('LENGTH', x);
        case 'number': return call('NUMERIC', x);
        case 'add': return call('+', x, args[0]);
        case 'subtract': return call('-', x, args[0]);
        case 'multiply': return call('*', x, args[0]);
        case 'divide': return call('/', x, args[0]);
        case 'pctfrom': return call('*', call('/', call('-', x, args[0]), args[0]), val(100));
        case 'round': return call('ROUND', x, val(s.places));
        case 'floor': return call('FLOOR', x);
        case 'ceil': return call('CEIL', x);
        case 'if': {
            let k = 0;
            const left = 'value' in s.test && s.test.left ? args[k++] : undefined;
            const o = 'value' in s.test ? args[k++] : undefined;
            const then = args[k++];
            const otherwise = s.otherwise ? args[k++] : x;
            return call('IF', testExpr(s.test, left ?? x, o), then, otherwise);
        }
        case 'lookup': {
            if (!isSwap(s.keys)) throw new FormulaCompileError('A lookup on other fields is only in a template');
            const l = lookup(s.table, s.from, s.to);
            return call('TRANSLATE', x, val(l.table), val(l.from), val(l.to));
        }
        // (a check: the value goes on as it is; a value not in the list is flagged where rows are traced)
        case 'list': return x;
        case 'readnum': throw new FormulaCompileError("Read number is only in Run Batch's Map");
        case 'readdate': throw new FormulaCompileError("Read date is only in Run Batch's Map");
    }
}

/* ---------- Query's engine ---------- */

export interface CompileContext {
    /** A column's Expr, by the name the formula uses. */
    column(name: string): Expr;
    /** The value a chain with no start begins from (its own column). */
    self?: Expr;
    /** A lookup's table and columns as the engine has them (Query: `__lookup_<id>` and the columns' ids). Left out: as named. */
    lookup?: LookupNames;
}

function operandExpr(o: Operand, ctx: CompileContext): Expr {
    switch (o.kind) {
        case 'column': return ctx.column(o.name);
        case 'text': return val(o.value);
        case 'number': return val(o.value);
        case 'bracket': return compileFormula(o.chain, ctx);
    }
}

function startExpr(s: ChainStart, ctx: CompileContext): Expr {
    if (s.kind !== 'self') return operandExpr(s, ctx);
    if (!ctx.self) throw new FormulaCompileError('This formula starts from its own value, and none was given');
    return ctx.self;
}

/** The formula's value at its start and after each step, as engine Exprs (the builder's sample, step by step). */
export function compileSteps(chain: FormulaChain, ctx: CompileContext): Expr[] {
    const out = [startExpr(chain.start, ctx)];
    for (const s of chain.steps) out.push(stepExpr(s, out[out.length - 1], stepOperands(s).map(o => operandExpr(o, ctx)), ctx.lookup));
    return out;
}

/** The formula as one engine Expr. Throws FormulaCompileError for Read number / Read date (Map only). */
export function compileFormula(chain: FormulaChain, ctx: CompileContext): Expr {
    const all = compileSteps(chain, ctx);
    return all[all.length - 1];
}

/* ---------- In memory, on a row ---------- */

/** Lookup tables by the names a formula uses, each with its columns by name (lookupTablesByName makes them). */
export interface FormulaTables {
    table(name: string): LookupSource | undefined;
}

/** A row to work a formula out on. */
export interface FormulaRow {
    /** A column's value, by the name the formula uses (in a template: another variable's value). */
    column(name: string): unknown;
    /** The value a chain with no start begins from: the column's (the variable's) own. */
    self?: unknown;
    tables?: FormulaTables;
    /** The answer picked where a lookup has several: used by the first such step when it is one of them, else its first is. */
    pick?: string;
}

/** A value a step pulls in from the row: a column by its name, a bracket by its text. */
export interface StepIn { label: string; value: FormulaValue }

/** One step on one row. */
export interface StepTrace {
    ins: StepIn[];
    /** if's test, True or False. */
    test?: boolean;
    /** What it gives (`=`); blank when it failed or the chain stopped before it. */
    value: FormulaValue;
    /** It couldn't be worked out: why ("divide by 0"). The screen says "couldn't work out: " and this. */
    failed?: string;
    /** An earlier step failed, so this one never ran. */
    stopped?: true;
    /** lookup: the value isn't in the table, so it went on unchanged. */
    miss?: true;
    /** lookup: the value is in two rows or more of the table; the first row's was used. */
    twice?: true;
    /** lookup: its answers when there are two or more, in the table's order, each once; `value` is the one used. */
    options?: string[];
    /** lookup or list: the value it wasn't found as, and where, in words: "PL isn't in uom's tms". */
    notIn?: string;
}

/** A row through the formula, step by step. */
export interface RowTrace {
    start: FormulaValue;
    steps: StepTrace[];
    /** The formula's value: blank when a step failed. */
    value: FormulaValue;
    /** The first failure, and where: the step's index, or -1 for the start (a bracket at the start). */
    failed?: string;
    failedAt?: number;
    /** How many lookups missed, brackets included (Run Batch's Validate fails a row with one). */
    misses: number;
}

const X = '\u0000x';
const ARG = (k: number) => `\u0000${k}`;

/** An Expr worked out with the engine's functions; its columns are the step's own values. */
function evalExpr(e: Expr, env: Map<string, V>, ctx: FunctionContext): V {
    if ('fn' in e) return callFunction(e.fn, e.args.map(a => evalExpr(a, env, ctx)), ctx);
    if ('column' in e) return env.get(e.column) ?? null;
    return fromValue(e.value);
}

const out = (v: V): FormulaValue => {
    const value = toValue(v);
    return typeof value === 'number' && !Number.isFinite(value) ? null : value;
};

/** How a value is said in a message: text in quotes. */
const said = (v: V): string => (typeof v === 'string' ? `'${v}'` : String(out(v)));

/** Text that isn't a number, where a number goes. Blank and empty text are not failures: they stay blank. */
function notANumber(v: V): string | undefined {
    return typeof v === 'string' && v.trim() !== '' && readNumber(v) === null ? `${said(v)} is not a number` : undefined;
}

/** A step that can't be worked out at all, before it is: its reason, or undefined. */
function failure(s: FormulaStep, x: V, args: V[]): string | undefined {
    switch (s.fn) {
        case 'add': case 'subtract': case 'multiply': case 'divide': case 'pctfrom': {
            const bad = notANumber(x) ?? notANumber(args[0]);
            if (bad) return bad;
            if (s.fn === 'divide' || s.fn === 'pctfrom') {
                const by = args[0] === null ? null : readNumber(args[0]);
                if (x !== null && by !== null && num(by) === 0) return s.fn === 'divide' ? 'divide by 0' : 'a % change from 0';
            }
            return undefined;
        }
        case 'round': case 'floor': case 'ceil': return notANumber(x);
        case 'pad': {
            // (never cut, as SQL's LPAD does: too long is said; a sign padded would read 00-12)
            const t = x === null ? '' : (asText(x) ?? '');
            if (t.trim() === '') return undefined;
            if (/^[+-]/.test(t)) return `${said(t)} has a sign: pad needs a value without one`;
            return Array.from(t).length > s.width ? `${said(t)} is more than ${s.width} characters` : undefined;
        }
        default: return undefined;
    }
}

/** Each lookup table's From column as an index: a value (as text) to how many rows hold it (the engine's TRANSLATE rule). */
const INDEXES = new WeakMap<LookupSource, Map<number, Map<string, number>>>();
function rowsHolding(table: LookupSource, fromAt: number, key: string): number {
    let byColumn = INDEXES.get(table);
    if (!byColumn) { byColumn = new Map(); INDEXES.set(table, byColumn); }
    let index = byColumn.get(fromAt);
    if (!index) {
        index = new Map();
        for (let r = 0; r < table.rowCount; r++) {
            const v = table.value(r, fromAt);
            if (typeof v === 'string') index.set(v, (index.get(v) ?? 0) + 1);
        }
        byColumn.set(fromAt, index);
    }
    return index.get(key) ?? 0;
}

/** What a lookup finds: how many rows match, and what they give back (each value once, blanks left out, in the table's order). */
interface LookupHit { rows: number; options: string[] }
const HITS = new WeakMap<LookupSource, Map<string, Map<string, LookupHit>>>();
const NOT_HELD: LookupHit = { rows: 0, options: [] };
/** The rows whose key columns all hold these values, as text (exact, as a lookup on one column is). Indexed once a table. */
function lookupHit(table: LookupSource, fromAt: number[], toAt: number, texts: string[]): LookupHit {
    let made = HITS.get(table);
    if (!made) { made = new Map(); HITS.set(table, made); }
    const sig = `${fromAt.join(',')}>${toAt}`;
    let index = made.get(sig);
    if (!index) {
        index = new Map();
        for (let r = 0; r < table.rowCount; r++) {
            const held = fromAt.map(c => asText(table.value(r, c)) ?? '');
            const key = JSON.stringify(held);
            let hit = index.get(key);
            if (!hit) { hit = { rows: 0, options: [] }; index.set(key, hit); }
            hit.rows++;
            const gives = asText(table.value(r, toAt)) ?? '';
            if (gives !== '' && !hit.options.includes(gives)) hit.options.push(gives);
        }
        made.set(sig, index);
    }
    return index.get(JSON.stringify(texts)) ?? NOT_HELD;
}

interface Worked { v: V; failed?: string; misses: number }

function operandValue(o: Operand, row: FormulaRow): Worked {
    switch (o.kind) {
        case 'column': return { v: fromValue(asColumnValue(row.column(o.name))), misses: 0 };
        case 'text': return { v: fromValue(o.value), misses: 0 };
        case 'number': return { v: fromValue(o.value), misses: 0 };
        case 'bracket': {
            // (a pick is the chain's own lookup's, never a bracket's)
            const t = trace(o.chain, { ...row, pick: undefined });
            return { v: t.v, failed: t.row.failed, misses: t.row.misses };
        }
    }
}

function stepTrace(s: FormulaStep, x: V, row: FormulaRow, ctx: FunctionContext, pick?: string): { t: StepTrace; v: V; misses: number } {
    const ops = stepOperands(s);
    const env = new Map<string, V>([[X, x]]);
    const ins: StepIn[] = [];
    let misses = 0;
    let failed: string | undefined;
    const args: V[] = [];
    ops.forEach((o, k) => {
        const w = operandValue(o, row);
        env.set(ARG(k), w.v);
        args.push(w.v);
        misses += w.misses;
        failed ??= w.failed;
        if (o.kind === 'column') ins.push({ label: o.name, value: out(w.v) });
        if (o.kind === 'bracket') ins.push({ label: `(${formatChain(o.chain)})`, value: out(w.v) });
    });
    const t: StepTrace = { ins, value: null };
    if (s.fn === 'if') {
        const left = 'value' in s.test && s.test.left ? { column: ARG(0) } : undefined;
        const o = 'value' in s.test ? { column: ARG(left ? 1 : 0) } : undefined;
        t.test = truthy(evalExpr(testExpr(s.test, left ?? { column: X }, o), env, ctx)) === true;
    }
    failed ??= failure(s, x, args);
    if (failed) return { t: { ...t, failed }, v: null, misses };
    if (s.fn === 'readnum' || s.fn === 'readdate') {
        const r = applyColumnStep(out(x), s.fn === 'readnum' ? { fn: 'readnum', as: s.as } : { fn: 'readdate', as: s.as });
        if ('failed' in r) return { t: { ...t, failed: r.failed }, v: null, misses };
        const v = fromValue(r.value);
        return { t: { ...t, value: out(v) }, v, misses };
    }
    if (s.fn === 'lookup' && !isSwap(s.keys)) {
        // (filled from other fields: every key must match; blank until each has a value)
        let k = 0;
        const keys = s.keys!.map(key => ({ column: key.column, text: asText(key.value.kind === 'self' ? x : args[k++]) ?? '' }));
        if (keys.some(key => key.text === '')) return { t, v: null, misses };
        const table = ctx.table(s.table);
        const fromAt = keys.map(key => (table ? table.columns.indexOf(key.column) : -1));
        const toAt = table ? table.columns.indexOf(s.to) : -1;
        const hit = table && toAt >= 0 && fromAt.every(at => at >= 0) ? lookupHit(table, fromAt, toAt, keys.map(key => key.text)) : NOT_HELD;
        if (!hit.options.length) {
            t.miss = true;
            t.notIn = !table ? `there's no lookup table called ${s.table}`
                : fromAt.includes(-1) || toAt < 0 ? `${s.table} has no column ${toAt < 0 && !fromAt.includes(-1) ? s.to : keys[fromAt.indexOf(-1)].column}`
                : `${s.table} has no ${s.to} for ${keys.map(key => `${key.column} ${key.text}`).join(' and ')}`;
            return { t, v: null, misses: misses + 1 };
        }
        const v = fromValue(pick !== undefined && hit.options.includes(pick) ? pick : hit.options[0]);
        if (hit.options.length > 1) t.options = hit.options;
        t.value = out(v);
        return { t, v, misses };
    }
    let v = evalExpr(stepExpr(s, { column: X }, ops.map((_, k) => ({ column: ARG(k) }))), env, ctx);
    // `number` reads only real numbers ('1abc2', '1.5kg' give blank), and never silently (James, 2026-12-01): a value
    // with something in it that it turned blank couldn't be worked out. The builder says so; Run Batch stops the row.
    if (s.fn === 'number' && v === null && typeof x === 'string' && x.trim() !== '') return { t: { ...t, failed: `${said(x)} is not a number` }, v: null, misses };
    t.value = out(v);
    if (s.fn === 'lookup' && x !== null) {
        const table = ctx.table(s.table);
        const fromAt = table ? table.columns.indexOf(s.from) : -1;
        const held = table && fromAt >= 0 && table.columns.includes(s.to) ? rowsHolding(table, fromAt, asText(x)!) : 0;
        if (!held) { t.miss = true; t.notIn = `${asText(x)} isn't in ${s.table}'s ${s.from}`; misses++; }
        if (held > 1) {
            t.twice = true;
            const hit = lookupHit(table!, [fromAt], table!.columns.indexOf(s.to), [asText(x)!]).options;
            // (the first row's To blank: the value as it was is what is sent unless another is picked)
            const first = asText(v) ?? '';
            const options = hit.includes(first) ? hit : [first, ...hit];
            if (options.length > 1) {
                t.options = options;
                if (pick !== undefined && options.includes(pick)) { v = fromValue(pick); t.value = out(v); }
            }
        }
    }
    // list: a check (James, 2026-12-01): a value with something in it must be in the column, or one of the values
    if (s.fn === 'list' && x !== null && asText(x) !== '') {
        const text = asText(x)!;
        let found: boolean;
        let where: string;
        if (s.values) {
            found = s.values.includes(text);
            where = `one of ${s.values.map(v => `'${v}'`).join(', ')}`;
        } else {
            const table = ctx.table(s.table ?? '');
            const column = s.column ?? (table && table.columns.length === 1 ? table.columns[0] : undefined);
            const at = table && column !== undefined ? table.columns.indexOf(column) : -1;
            found = !!table && at >= 0 && rowsHolding(table, at, text) > 0;
            where = `in ${s.table}'s ${column ?? 'column'}`;
            // (said as what to write: no such table; a table of more than one column, with none named)
            if (!table) where = `in a lookup table: there's no lookup table called ${s.table}`;
            else if (column === undefined) where = `checked: ${s.table} has ${table.columns.length} columns: name one, list:${s.table} ${table.columns[0]}`;
        }
        if (!found) { t.miss = true; t.notIn = `${text} isn't ${where}`; misses++; }
    }
    return { t, v, misses };
}

function startValue(s: ChainStart, row: FormulaRow): Worked {
    if (s.kind === 'self') return { v: fromValue(asColumnValue(row.self)), misses: 0 };
    return operandValue(s, row);
}

function trace(chain: FormulaChain, row: FormulaRow): { row: RowTrace; v: V } {
    const ctx: FunctionContext = { table: name => row.tables?.table(name) };
    const st = startValue(chain.start, row);
    let misses = st.misses;
    if (st.failed) {
        return {
            row: { start: null, steps: chain.steps.map(() => ({ ins: [], value: null, stopped: true as const })), value: null, failed: st.failed, failedAt: -1, misses },
            v: null
        };
    }
    let x = st.v;
    const steps: StepTrace[] = [];
    let failed: string | undefined;
    let failedAt: number | undefined;
    let offered = false;
    chain.steps.forEach((s, k) => {
        if (failed !== undefined) { steps.push({ ins: [], value: null, stopped: true }); return; }
        const r = stepTrace(s, x, row, ctx, offered ? undefined : row.pick);
        if (r.t.options) offered = true;
        steps.push(r.t);
        misses += r.misses;
        x = r.v;
        if (r.t.failed) { failed = r.t.failed; failedAt = k; }
    });
    const value = failed !== undefined ? null : out(x);
    return {
        row: { start: out(st.v), steps, value, ...(failed !== undefined ? { failed, failedAt } : {}), misses },
        v: failed !== undefined ? null : x
    };
}

/** A row through the formula, step by step: the builder's table and Validate's reasons. */
export function traceRow(chain: FormulaChain, row: FormulaRow): RowTrace {
    return trace(chain, row).row;
}

/** The formula's value on a row, with its failure and lookup misses (traceRow without the steps). */
export function evaluateRow(chain: FormulaChain, row: FormulaRow): { value: FormulaValue; failed?: string; misses: number } {
    const t = traceRow(chain, row);
    return { value: t.value, ...(t.failed !== undefined ? { failed: t.failed } : {}), misses: t.misses };
}

/** Lookup tables as a formula reads them: by name (any case), their columns by name (a table and its columns are saved by id). */
export function lookupTablesByName(tables: readonly { name: string; columns: readonly { id: string; name: string }[]; rows: readonly Record<string, string>[] }[]): FormulaTables {
    const made = new Map<string, LookupSource>();
    return {
        table(name) {
            const had = made.get(name);
            if (had) return had;
            // (any case, as the template reads it, templateTables: Map's sample and run said "no lookup table called
            // uom" for a table named UOM, James 2026-12-02)
            const t = tables.find(x => x.name === name) ?? tables.find(x => x.name.trim().toLowerCase() === String(name).trim().toLowerCase());
            if (!t) return undefined;
            const source: LookupSource = {
                columns: t.columns.map(c => c.name),
                rowCount: t.rows.length,
                value: (r, c) => t.rows[r][t.columns[c].id] ?? null
            };
            made.set(name, source);
            return source;
        }
    };
}

/* ---------- What a formula uses ---------- */

/** The columns a formula names (in a template: the other variables), brackets included, each once, in order. */
export function formulaColumns(chain: FormulaChain): string[] {
    const seen: string[] = [];
    const walk = (c: FormulaChain) => {
        const visit = (o: Operand | ChainStart) => {
            if (o.kind === 'column' && !seen.includes(o.name)) seen.push(o.name);
            if (o.kind === 'bracket') walk(o.chain);
        };
        visit(c.start);
        c.steps.forEach(s => stepOperands(s).forEach(visit));
    };
    walk(chain);
    return seen;
}

/** The inputs a template's chain declares (bare names: `description`, `weight:number`), each once, with its type. */
export function formulaInputs(chain: FormulaChain): { name: string; type: string }[] {
    const seen: { name: string; type: string }[] = [];
    const walk = (c: FormulaChain) => {
        const visit = (o: Operand | ChainStart) => {
            if (o.kind === 'column' && o.input && !seen.some(x => x.name === o.name && x.type === o.input!.type)) seen.push({ name: o.name, type: o.input.type });
            if (o.kind === 'bracket') walk(o.chain);
        };
        visit(c.start);
        c.steps.forEach(s => stepOperands(s).forEach(visit));
    };
    walk(chain);
    return seen;
}

/** The lookup tables a formula reads, each once. */
export function formulaTables(chain: FormulaChain): string[] {
    const seen: string[] = [];
    const walk = (c: FormulaChain) => {
        const visit = (o: Operand | ChainStart) => { if (o.kind === 'bracket') walk(o.chain); };
        visit(c.start);
        c.steps.forEach(s => {
            if (s.fn === 'lookup' && !seen.includes(s.table)) seen.push(s.table);
            if (s.fn === 'list' && s.table && !seen.includes(s.table)) seen.push(s.table);
            stepOperands(s).forEach(visit);
        });
    };
    walk(chain);
    return seen;
}

/**
 * Formulas that use each other (Map's and a template's variables, calculated columns): the first loop
 * found, as a path that ends where it began (`['a', 'b', 'a']`), or undefined. A loop is refused,
 * naming them (dobermann#30).
 */
export function formulaLoop(formulas: Readonly<Record<string, FormulaChain>>): string[] | undefined {
    const done = new Set<string>();
    const path: string[] = [];
    const visit = (name: string): string[] | undefined => {
        if (path.includes(name)) return [...path.slice(path.indexOf(name)), name];
        if (done.has(name) || !(name in formulas)) return undefined;
        path.push(name);
        for (const used of formulaColumns(formulas[name])) {
            const loop = visit(used);
            if (loop) return loop;
        }
        path.pop();
        done.add(name);
        return undefined;
    };
    for (const name of Object.keys(formulas)) {
        const loop = visit(name);
        if (loop) return loop;
    }
    return undefined;
}
