// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The formula builder's working out (dobermann#30): everything the builder draws, from the formula
 * as typed, the cursor, and a screen's sample rows. The builder (src/webviews/shared/dbmn-formula.js)
 * only draws what this gives it; each screen's host answers its `formula.analyse` with `analyseFormula`
 * on that screen's own rows (Query's from the engine, Map's from the file), so the page holds no copy
 * of any rule.
 *
 * What it gives (`FormulaView`):
 * - the formula's pieces with their kinds, for colour; the mistakes, said in words; a word still
 *   being typed at the cursor is neither underlined nor said;
 * - the hint under the cursor (the function's values, the one the cursor is on, what goes there);
 * - the list at the cursor: columns with the selected row's value (`@`), functions found by any word
 *   with what each would do to that value, if's tests to suit the value coming in, lookup's tables,
 *   then their columns with samples; each with what a pick writes and what it selects;
 * - the step table: the start, then a heading per step as typed, a column for each value it pulls in,
 *   if's True/False, `=` (hidden but for the last when `eq` is off), the highlighted function
 *   previewed as a column, the cursor's step marked, a heading line only when something is wrong;
 * - the list of functions beside the bar, grouped and searchable, and the highlighted one's detail.
 *
 * The layout, wording and behaviour are the agreed mock-up's (design/mocks/function-builder.html).
 */
import {
    FORMULA_GROUPS, IF_TESTS, formulaFunction, formulaFunctions, functionStarter, searchFormulaFunctions,
    type FormulaFunction
} from './formula-catalogue';
import {
    formatChain, formatColumn, formatOperand, formulaCursor, isSwap, parseFormula, stepAt,
    type FormulaChain, type FormulaCursor, type FormulaStep, type IfTest, type ParseOptions, type TokenKind
} from './formula-parse';
import { isBlankValue, lookupTablesByName, stepOperands, traceRow, type FormulaRow, type FormulaTables, type FormulaValue, type RowTrace } from './formula-eval';

/* ---------- What a screen gives ---------- */

/** A lookup table as the builder reads it: its columns by id and name, its rows by column id. */
export interface BuilderTable {
    name: string;
    columns: readonly { id: string; name: string }[];
    rows: readonly Record<string, string>[];
}

/** A sample row: each column's value by the name a formula uses; `self` the value a chain with no start begins from (Map). */
export interface BuilderRow {
    values: Record<string, FormulaValue>;
    self?: FormulaValue;
    /** How many of the data's rows it stands for (Query's distinct values, #30): 1 when not said. */
    count?: number;
}

/** Where the builder is opened, and on what. */
export interface BuilderContext {
    /** The names `@` offers, in the list's order (Query: the view's columns; a calculated column: View.column and the other calculations; Map: the template's other variables). */
    columns: readonly string[];
    rows: readonly BuilderRow[];
    tables: readonly BuilderTable[];
    /** A chain may start from its own value, with a function (Map). */
    self?: boolean;
    /** A chain may start from a typed value (a calculated column). */
    valueStart?: boolean;
    /** Read number and Read date are offered (Map). */
    readFile?: boolean;
    /** A template's chain (Map): a bare name declares an input (`description`); `columns` are then the variables. */
    inputs?: boolean;
    /** The start column's heading for a chain from its own value (Map: the file's column). */
    selfName?: string;
    /** The variable's type, where it has one (the template editor): with no values to go on, its functions come first. */
    selfType?: string;
    /** The last column's heading: 'Shows', 'Sends', a calculated column's name. */
    result: string;
    /** Under the start column's heading: 'As in the file', 'As in the result'. */
    startNote: string;
    /**
     * The rows are values the person typed to try it on (the template editor: no file, James 2026-12-02): kept in their
     * order, one line each (never grouped or counted, so a line doesn't move as it is typed), each start cell marked
     * `tryAt` for its box; the values a list or lookup holds still follow them.
     */
    testRows?: boolean;
}

/** What the builder asks, each time the formula or the cursor moves. */
export interface BuilderAsk {
    text: string;
    /** The cursor; null before the bar was clicked (the end, for the table; after the last step, for a function added). */
    pos: number | null;
    /** The cursor is in the bar: its step is marked, the word it is in is not yet a mistake. */
    focused?: boolean;
    /** The selected sample row. */
    row?: number;
    /** The function highlighted in the list at the cursor (`list`) or the list beside the bar (`catalogue`): previewed as a column. */
    preview?: { fn: string; from: 'list' | 'catalogue' };
    /** The list beside the bar's search. */
    search?: string;
    /** The in-between `=` columns shown. */
    eq?: boolean;
}

/* ---------- What the builder draws ---------- */

export interface ViewToken { start: number; end: number; kind: TokenKind; error?: string; incomplete?: true }

/** The hint under the cursor: `if:` Test **Then** Otherwise, and what goes in the one it is on. */
export interface ViewHint { fn?: string; args?: string[]; at?: number; text: string }

/** One line of the list at the cursor. A pick replaces the text from `from` to the end of the word with `insert`, selecting `select` (offsets in `insert`). */
export interface ViewItem {
    key: string;
    kind: 'column' | 'function' | 'test' | 'table' | 'tableColumn' | 'choice' | 'newTable';
    label: string;
    /** The function's typed name, beside its plain one. */
    typed?: string;
    /** Words after the label (a test's, a table's columns, a column's samples). */
    detail?: string;
    /** Suggested for these values: why ("3 of 8 have spaces at the ends"). */
    why?: string;
    description?: string;
    /** The selected row's value (a column), or what the function would do to it. */
    value?: ViewValue;
    before?: ViewValue;
    after?: ViewValue;
    failed?: string;
    insert: string;
    /** When the function's values are already typed after it (`name:` next): only its name. */
    name?: string;
    select?: [number, number];
    /** Nothing after it yet: ` | ` goes after it, ready for the next function. */
    pipe?: true;
    group?: string;
}

/** A value as a cell draws it: blank (nothing there), empty text, a number, or text (its spaces and breaks shown). */
export type ViewValue = { blank: true } | { text: string } | { number: number };

export interface ViewCell {
    value?: ViewValue;
    /** if's test, True or False. */
    test?: boolean;
    /** It couldn't be worked out: why. */
    failed?: string;
    /** An earlier step failed: never reached. */
    stopped?: true;
    /** A preview that changes nothing. */
    same?: true;
    /**
     * A value a lookup or a list doesn't have, for "+ Add": a lookup's table and both its columns (what it becomes is
     * asked); a list's table and its column (added as it is); or a typed list's own values, where `insert` puts it into
     * the formula's text (James, 2026-12-01).
     */
    miss?: { table: string; from: string; to?: string; value: string; insert?: { at: number; text: string } };
    /** In the table twice: the first row's was used. */
    twice?: string;
    /** list: the value isn't in it ("PL isn't in uom's wms"); it goes on as it is. */
    notIn?: string;
    /** A value the list or lookup holds that no row reaches it with (its full outer join, James 2026-12-02). */
    unused?: true;
    /** A value typed to try it on (BuilderContext.testRows): its start cell, which one, for its box. */
    tryAt?: number;
}

export interface ViewColumn {
    id: string;
    name: string;
    kind: 'start' | 'in' | 'test' | 'result' | 'final' | 'preview' | 'gap' | 'count';
    /** The step it is under (a heading over its columns): `step` its place, -1 a preview's. */
    group?: ViewGroup;
    note?: string;
}

export interface ViewGroup {
    id: string;
    step: number;
    /** The function's name (the only bold piece), then its values as typed. */
    fn: string;
    rest: string;
    /** Where it is in the text: a click on its heading selects it. */
    start?: number;
    end?: number;
    remove?: { start: number; end: number };
    cur?: true;
    /** Something is wrong on some rows: "1 couldn't be read". */
    problem?: string;
    preview?: true;
}

export interface ViewTable {
    columns: ViewColumn[];
    rows: Record<string, ViewCell>[];
    /** The start column is the cursor's. */
    startCur?: boolean;
    summary: string;
    problems?: string;
    /**
     * With a list or lookup step, each line is a distinct value, its rows counted, the ones not in the list first
     * (James, 2026-12-01: "just show the list, and where there's any mismatches"): the sample rows each line stands for.
     */
    groups?: number[][];
}

export interface ViewFunction {
    name: string;
    label: string;
    group: string;
    description: string;
    takes: string;
    gives: string;
    typed: string;
    sets: string;
    example: { from: string; to: string };
    /** Suggested for these values: why ("3 of 8 have spaces at the ends"). */
    why?: string;
}

export interface ViewDetail extends ViewFunction {
    /** What it would do to the selected row's value, where it would go. */
    before?: ViewValue;
    after?: ViewValue;
    failed?: string;
    same?: true;
    /** The chain stops before it on this row. */
    stopped?: true;
}

export interface FormulaView {
    ok: boolean;
    /** The formula with the colons written that were left out while typing: what Apply keeps. Only when one was. */
    tidy?: string;
    tokens: ViewToken[];
    problems: string[];
    /** Said as a hint, not a mistake: what to type to finish. */
    incomplete?: string;
    /** Steps in an old spelling, and how they are written now. */
    oldSpellings: string[];
    hint?: ViewHint;
    list: { from: number; inText: boolean; items: ViewItem[]; heading?: string; grouped?: boolean; none?: string };
    table: ViewTable;
    catalogue: { group: string; functions: ViewFunction[] }[];
    detail?: ViewDetail;
    /** Every function, for the page to know a typed name from a half-typed one. */
    names: string[];
    /** Every function as it is written when taken from the list: what its name and a colon typed out are written as. */
    starters: Record<string, { insert: string; select?: [number, number] }>;
    rows: number;
    row: number;
    /** The lookup the cursor is in, for Open. */
    lookup?: string;
    title: string;
}

/* ---------- Working out ---------- */

const viewValue = (v: FormulaValue | undefined): ViewValue => (v === null || v === undefined ? { blank: true } : typeof v === 'number' ? { number: v } : { text: v });
const sameValue = (a: FormulaValue | undefined, b: FormulaValue | undefined): boolean => (a ?? null) === (b ?? null);

function optionsOf(ctx: BuilderContext): ParseOptions {
    return {
        columns: ctx.columns,
        tables: ctx.tables.map(t => ({ name: t.name, columns: t.columns.map(c => c.name) })),
        ...(ctx.self ? { self: true } : {}),
        ...(ctx.valueStart ? { valueStart: true } : {}),
        ...(ctx.readFile ? { readFile: true } : {}),
        ...(ctx.inputs ? { inputs: true, inputStart: true } : {})
    };
}

function rowOf(r: BuilderRow, tables: FormulaTables): FormulaRow {
    return { column: name => r.values[name] ?? null, self: r.self ?? null, tables };
}

/** The value a step at `at` is given on a row: the start, or what the step before gave (undefined: the chain stopped before it). */
function givenAt(t: RowTrace, at: number): FormulaValue | undefined {
    if (at <= 0) return t.failedAt === -1 ? undefined : t.start;
    const s = t.steps[at - 1];
    if (!s || s.stopped || s.failed !== undefined) return undefined;
    return s.value;
}

const testText = (t: IfTest): string => ('value' in t ? `${t.left ? formatOperand(t.left) : ''}${t.op}${formatOperand(t.value)}` : t.op);

/** What `@` offers here: the columns, by the word typed after it. */
function columnItems(ctx: BuilderContext, word: string, row: BuilderRow | undefined): ViewItem[] {
    const w = word.replace(/^@"?/, '').toLowerCase();
    const items = ctx.columns
        .filter(c => c.toLowerCase().includes(w))
        .sort((a, b) => a.toLowerCase().indexOf(w) - b.toLowerCase().indexOf(w))
        .map((c): ViewItem => ({ key: `col:${c}`, kind: 'column', label: c, insert: formatColumn(c), value: viewValue(row?.values[c]) }));
    return items.length === 1 && items[0].insert === word ? [] : items;
}

/** A function as it is written when taken, with its first value selected, ready to type over. */
export function starterOf(f: FormulaFunction): { insert: string; select?: [number, number] } {
    // (text goes in as empty quotes, the cursor in the first, whether typed or clicked: James, 2026-12-02, "replace:'' ''
    // with cursor between the first ''". A number or a choice stays, selected to type over.)
    const parts = f.args.filter(a => !a.optional || a.kind === 'text').map(a => (a.starting.startsWith("'") ? "''" : a.starting));
    const insert = parts.length ? `${f.name}:${parts.join(' ')}` : f.name;
    const first = f.args.find(a => !a.optional || a.kind === 'text');
    if (!first) return { insert };
    const at = f.name.length + 1;
    // (lookup's three words are one pick after another: all selected, typing the table's name lists them)
    if (f.name === 'lookup') return { insert, select: [at, insert.length] };
    // (join:@ '' with the cursor in the quotes: text to add on the end)
    if (f.name === 'join') return { insert, select: [insert.length - 1, insert.length - 1] };
    if (first.starting.startsWith("'")) return { insert, select: [at + 1, at + 1] };
    return { insert, select: [at, at + first.starting.length] };
}

/** A function as a step to try on a value (its starting values; a column or a table its first one), or undefined. */
function trialStep(f: FormulaFunction, ctx: BuilderContext): FormulaStep | undefined {
    let text = functionStarter(f);
    if (f.name === 'join') text = `join:@ ' ' ${ctx.columns[0] ? formatColumn(ctx.columns[0]) : "''"}`;
    if (f.name === 'lookup') {
        const t = ctx.tables[0];
        if (!t || t.columns.length < 1) return undefined;
        const names = t.columns.map(c => c.name);
        text = `lookup:${JSON.stringify(t.name)} ${JSON.stringify(names[0])} ${JSON.stringify(names[1] ?? names[0])}`;
    }
    const r = parseFormula(text, { self: true, readFile: true });
    return r.ok ? r.chain?.steps[0] : undefined;
}

/** What a function would do to a value on a row. */
function tryOn(f: FormulaFunction, ctx: BuilderContext, value: FormulaValue | undefined, row: BuilderRow | undefined, tables: FormulaTables): { after?: FormulaValue; failed?: string } | undefined {
    if (value === undefined || !row) return undefined;
    const step = trialStep(f, ctx);
    if (!step) return undefined;
    const t = traceRow({ start: { kind: 'self' }, steps: [step] }, { ...rowOf(row, tables), self: value });
    return t.failed !== undefined ? { failed: t.failed } : { after: t.value };
}

function viewFunction(f: FormulaFunction): ViewFunction {
    return {
        name: f.name, label: f.label, group: f.group, description: f.description, takes: f.takes, gives: f.gives,
        typed: `| ${f.typed}`,
        sets: f.args.length ? f.args.map(a => a.label + (a.kind === 'test' ? ' (blank, or =, >, < and the like with a value or a column)' : a.kind === 'operand' ? ' (a value or a column)' : a.kind === 'table' ? ' (a lookup table)' : '')).join(', ') : 'Nothing',
        example: { from: f.example.from, to: f.example.to }
    };
}

/** The heading of the functions suggested for the sample's values. */
export const SUGGESTED = 'Suggested for these values';

/**
 * Functions suggested for the values a step would be given (the mock-up's `suggest`), each with why: "n of m …". Not one
 * the step before is (`after`). Read date and Read number only where a file is read (Map).
 */
export function suggestFunctions(values: readonly (FormulaValue | undefined)[], opts: { readFile?: boolean; after?: string } = {}): { name: string; why: string }[] {
    const vals = values.filter((v): v is FormulaValue => v !== undefined);
    const strs = vals.filter((v): v is string => typeof v === 'string');
    const out: { name: string; why: string }[] = [];
    const add = (name: string, count: number, why: string) => {
        if (!count || name === opts.after) return;
        if ((name === 'readdate' || name === 'readnum') && !opts.readFile) return;
        out.push({ name, why: `${count} of ${vals.length} ${why}` });
    };
    const n = (test: (s: string) => boolean) => strs.filter(test).length;
    add('trim', n(s => /^ | $/.test(s)), 'have spaces at the ends');
    add('oneline', n(s => /[\r\n]/.test(s)), 'have a line break');
    add('readdate', n(s => /^\d{1,2}[/\-.]\d{1,2}[/\-.]\d{4}$/.test(s.trim())), 'look like dates');
    add('readnum', n(s => /^[$(]?\d[\d,]*(\.\d+)?\)?$/.test(s.trim()) && /[$,(]/.test(s)), 'are numbers written with $ or commas');
    const small = n(s => /[a-z]/.test(s));
    const capitals = n(s => /[A-Z]/.test(s) && !/[a-z]/.test(s));
    add('upper', small && capitals ? small : 0, 'are not in capitals, the others are');
    add('if', vals.filter(v => isBlankValue(v)).length, 'are blank');
    add('round', vals.filter(v => typeof v === 'number' && !Number.isInteger(v) && (String(v).split('.')[1] ?? '').length > 2).length, 'have more than 2 decimal places');
    return out;
}

/** Is the value a number, or text that reads as one? */
const numeric = (v: FormulaValue): boolean => typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v.trim())));

/**
 * The function groups in the order to list them: Numbers first when the values coming in are numbers (or, with none
 * to go on, the variable is a number). James, 2026-12-04: "we know the data type here is number, so can we have number
 * functions at the top?"
 */
export function groupOrder(values: readonly (FormulaValue | undefined)[], selfType?: string): string[] {
    const filled = values.filter((v): v is FormulaValue => v !== undefined && !isBlankValue(v));
    const numbers = filled.length ? filled.every(numeric) : selfType === 'number';
    const groups = FORMULA_GROUPS.map(g => g as string);
    return numbers ? ['Numbers', ...groups.filter(g => g !== 'Numbers')] : groups;
}

/**
 * Everything the builder draws, for the formula and the cursor in `ask`, on the screen's rows in `ctx`.
 */
export function analyseFormula(ask: BuilderAsk, ctx: BuilderContext): FormulaView {
    const text = String(ask.text ?? '');
    const pos = typeof ask.pos === 'number' && Number.isFinite(ask.pos) ? Math.max(0, Math.min(text.length, ask.pos)) : text.length;
    const focused = ask.focused !== false && ask.pos !== null;
    const options = optionsOf(ctx);
    const parsed = parseFormula(text, options);
    const tables = lookupTablesByName(ctx.tables.map(t => ({ name: t.name, columns: t.columns, rows: t.rows })));
    const rowAt = Math.max(0, Math.min(ctx.rows.length - 1, ask.row ?? 0));
    const row = ctx.rows[rowAt];
    const cursor: FormulaCursor = formulaCursor(text, pos, options);
    const chain: FormulaChain | undefined = parsed.chain;
    const traces = chain ? ctx.rows.map(r => traceRow(chain, rowOf(r, tables))) : [];
    const n = chain?.steps.length ?? 0;
    // (the value the step being typed would be given: the cursor's step, never past the chain as far as it reads)
    // (after a space that ends a step, the next one is given what that step gives)
    const ended = !cursor.inBracket && /\s$/.test(text.slice(0, pos)) && (cursor.place === 'next' || (cursor.place === 'value' && !cursor.argSpec && !!cursor.fn));
    const givenStep = cursor.inBracket ? -1 : Math.min(Math.max(0, cursor.step + (ended ? 1 : 0)), n);
    const givenHere = (r: number): FormulaValue | undefined => {
        if (cursor.place === 'start' && ctx.self) return ctx.rows[r]?.self ?? null;
        return traces[r] ? givenAt(traces[r], givenStep) : undefined;
    };

    // The pieces: a word the cursor is still in is not a mistake until the cursor leaves it (the mock's rule)
    const typing = focused ? parsed.tokens.find(t => t.error && t.end === pos && t.start < pos) : undefined;
    const tokens: ViewToken[] = parsed.tokens.map(t => (t === typing
        ? { start: t.start, end: t.end, kind: t.as ?? 'name', incomplete: true as const }
        : { start: t.start, end: t.end, kind: t.kind, ...(t.error ? { error: t.error } : {}), ...(t.incomplete ? { incomplete: true as const } : {}) }));
    const problems = parsed.problems.filter(p => !(typing && p.start === typing.start && p.end === typing.end)).map(p => p.message);

    // The hint, and the list at the cursor
    const word = cursor.word;
    const items: ViewItem[] = [];
    let heading: string | undefined;
    let grouped = false;
    let none: string | undefined;
    let hint: ViewHint | undefined;
    const fnHint = (f: FormulaFunction | undefined, at: number | undefined, words: string): ViewHint =>
        (f ? { fn: f.name, args: f.args.map(a => a.label), at: at === undefined ? at : Math.min(at, Math.max(0, f.args.length - 1)), text: words } : { text: words });
    const functionList = () => {
        const found = searchFormulaFunctions(word, { readFile: ctx.readFile });
        grouped = !word.trim();
        if (!found.length) none = `No function matches "${word}". Try another word for it.`;
        // (no word yet: the functions suggested for the values coming in come first; a word typed, the matches)
        const suggested = grouped && !cursor.inBracket ? suggestFunctions(ctx.rows.map((_, r) => givenHere(r)), { readFile: ctx.readFile, after: chain?.steps[givenStep - 1]?.fn }) : [];
        const whyOf = new Map(suggested.map(x => [x.name, x.why]));
        // (no word yet: the groups in the order the values coming in call for, Numbers first for numbers)
        const order = groupOrder(ctx.rows.map((_, r) => givenHere(r)), cursor.place === 'start' || givenStep === 0 ? ctx.selfType : undefined);
        const byGroup = grouped ? [...found].sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group)) : found;
        const ordered = [...suggested.map(x => formulaFunction(x.name)!).filter(Boolean), ...byGroup.filter(f => !whyOf.has(f.name))];
        for (const f of ordered) {
            const s = starterOf(f);
            const tried = cursor.inBracket ? undefined : tryOn(f, ctx, givenHere(rowAt), row, tables);
            items.push({
                key: `fn:${f.name}`, kind: 'function', label: f.label, typed: f.name, description: f.description,
                group: whyOf.has(f.name) ? SUGGESTED : f.group, ...(whyOf.has(f.name) ? { why: whyOf.get(f.name) } : {}),
                insert: s.insert, name: f.name, ...(s.select ? { select: s.select } : { pipe: true as const }),
                ...(tried ? { before: viewValue(givenHere(rowAt)), ...(tried.failed !== undefined ? { failed: tried.failed } : { after: viewValue(tried.after) }) } : {})
            });
        }
    };
    /** The functions, each going in with the | before it: offered after a space that ends a step. */
    const nextFunctions = () => {
        functionList();
        items.forEach(i => {
            if (i.kind !== 'function' || !i.insert) return;
            i.insert = `| ${i.insert}`;
            if (i.select) i.select = [i.select[0] + 2, i.select[1] + 2];
        });
    };
    let lookup: string | undefined;
    if (!cursor.inText) {
        if (cursor.place === 'start') {
            hint = { text: cursor.hint };
            if (word.startsWith('@') || !ctx.self) { items.push(...columnItems(ctx, word, row)); heading = 'Columns'; }
            else if (ctx.self && !/^['(\d]/.test(word)) functionList();
            items.forEach(i => { if (i.kind === 'column') i.pipe = true; });
        } else if (cursor.place === 'function') {
            hint = { text: cursor.hint };
            if (!word.startsWith('@')) functionList();
        } else if (cursor.place === 'next') {
            // (a space after a step: the functions again, each going in with its | (James, 2026-12-04: "after space we
            // should show function list again"))
            hint = { text: cursor.hint };
            nextFunctions();
        } else if (ended) {
            // (the same after a step whose values are all given: `round:2 `)
            hint = fnHint(cursor.fn, cursor.arg, cursor.hint);
            nextFunctions();
        } else {
            const f = cursor.fn;
            const spec = cursor.argSpec;
            hint = fnHint(f, cursor.arg, cursor.hint);
            if (f?.name === 'lookup' || f?.name === 'list') lookup = typeof cursor.table === 'string' ? cursor.table : undefined;
            if (spec) {
                if (spec.kind === 'test' && !cursor.afterTest && !word.startsWith('@') && !/^[\d'(]/.test(word)) {
                    // if's tests, to suit what is coming in: a number gets the comparisons; text gets "is" and "contains" first
                    const values = ctx.rows.map((_, r) => givenHere(r)).filter((v): v is string | number => v !== undefined && v !== null && v !== '');
                    const isNumber = values.length > 0 && values.every(numeric);
                    // (a number has no capitals: == and !== are for text)
                    const ordered = IF_TESTS.filter(t => !isNumber || (!t.op.includes('~') && t.op !== '==' && t.op !== '!=='))
                        .map((t, i) => ({ t, i, late: !isNumber && /[<>]/.test(t.op) ? 1 : 0 }))
                        .sort((a, b) => a.late - b.late || a.i - b.i).map(x => x.t);
                    const fit = ordered.filter(t => t.op.startsWith(word.toLowerCase()));
                    if (!(fit.length === 1 && fit[0].op === word.toLowerCase())) {
                        items.push(...fit.map((t): ViewItem => ({ key: `test:${t.op}`, kind: 'test', label: t.op, detail: t.words, insert: t.op })));
                    }
                    hint = fnHint(f, cursor.arg, `${isNumber ? 'the value coming in is a number' : "the value coming in is text: = ignores capitals, == is exact"}: blank, or a comparison then @ for a column, a number or 'text'`);
                } else if (spec.kind === 'operand' || spec.kind === 'test') {
                    // (join's `@` alone is the value so far: first in the list and the highlighted one, so Enter keeps it
                    // and doesn't take the first column in its place. James, 2026-12-11: "the @ is not working")
                    if (spec.many && word === '@') items.push({ key: 'self', kind: 'column', label: '@', detail: 'the value so far', insert: '@ ', value: viewValue(givenHere(rowAt)) });
                    if (word.startsWith('@')) { items.push(...columnItems(ctx, word, row)); heading = 'Columns'; }
                } else if (spec.kind === 'choice') {
                    const w = word.toLowerCase();
                    const fit = (spec.options ?? []).filter(o => o.typed.includes(w));
                    if (!(fit.length === 1 && fit[0].typed === w)) items.push(...fit.map((o): ViewItem => ({ key: `choice:${o.typed}`, kind: 'choice', label: o.typed, detail: o.label, insert: o.typed })));
                } else if (spec.kind === 'table') {
                    const w = word.replace(/^"/, '').toLowerCase();
                    heading = 'Lookup tables';
                    const fit = ctx.tables.filter(t => t.name.toLowerCase().startsWith(w));
                    if (!(fit.length === 1 && fit[0].name.toLowerCase() === w)) {
                        items.push(...fit.map((t): ViewItem => ({
                            key: `table:${t.name}`, kind: 'table', label: t.name, detail: `${t.columns.map(c => c.name).join(', ')} · ${t.rows.length} rows`,
                            insert: `${/^[^\s|:,'"@()]+$/.test(t.name) ? t.name : JSON.stringify(t.name)} `
                        })));
                    }
                    if (!ctx.tables.length) none = 'There are no lookup tables yet.';
                    items.push({ key: 'newTable', kind: 'newTable', label: '+ New lookup table…', insert: '' });
                } else if (spec.kind === 'from' || spec.kind === 'to') {
                    const t = ctx.tables.find(x => x.name === cursor.table);
                    const w = word.replace(/^"/, '').toLowerCase();
                    if (t) {
                        heading = spec.kind === 'from' ? `${t.name}: the column the value is in` : `${t.name}: the column it becomes`;
                        const fromNow = spec.kind === 'to' ? lookupFrom(text, pos) : undefined;
                        const fit = t.columns.filter(c => c.name.toLowerCase().startsWith(w) && c.name !== fromNow);
                        if (!(fit.length === 1 && fit[0].name.toLowerCase() === w)) {
                            items.push(...fit.map((c): ViewItem => ({
                                key: `col:${c.name}`, kind: 'tableColumn', label: c.name,
                                detail: `e.g. ${t.rows.map(r => r[c.id]).filter(v => v !== undefined && v !== '').slice(0, 3).join(', ')}`,
                                insert: `${/^[^\s|:,'"@()]+$/.test(c.name) ? c.name : JSON.stringify(c.name)}${spec.kind === 'from' ? ' ' : ''}`
                            })));
                        }
                    }
                }
            }
        }
    }

    // The preview: the function highlighted in a list, as a column where it would go
    const previewFn = ask.preview ? formulaFunction(ask.preview.fn) : undefined;
    const showable = previewFn && (!previewFn.mapOnly || ctx.readFile) ? previewFn : undefined;
    const topStep = focused ? stepAt(parsed, pos) : -1;
    const previewAt = !showable ? -1
        : ask.preview!.from === 'catalogue' ? Math.min(n, (focused ? Math.max(cursor.inBracket ? topStep : cursor.step, -1) : n - 1) + 1)
            : cursor.inBracket ? -1 : Math.min(n, Math.max(0, cursor.step));

    // The table
    const columns: ViewColumn[] = [];
    const rows: Record<string, ViewCell>[] = ctx.rows.map(() => ({}));
    const startName = !chain ? (ctx.self ? ctx.selfName ?? 'value' : 'start')
        : chain.start.kind === 'self' ? ctx.selfName ?? 'value'
            : chain.start.kind === 'column' ? chain.start.name
                : chain.start.kind === 'bracket' ? `(${formatChain(chain.start.chain)})` : formatOperand(chain.start);
    columns.push({ id: 'start', name: startName, kind: 'start', note: ctx.startNote });
    ctx.rows.forEach((r, k) => {
        const t = traces[k];
        rows[k].start = t ? (t.failedAt === -1 ? { failed: t.failed } : { value: viewValue(t.start) }) : { value: viewValue(chain ? null : r.self ?? null) };
    });
    const addPreview = () => {
        if (!showable) return;
        const g: ViewGroup = { id: 'preview', step: -1, fn: showable.name, rest: functionStarter(showable).slice(showable.name.length), problem: 'Preview', preview: true };
        columns.push({ id: 'preview', name: showable.label, kind: 'preview', group: g });
        ctx.rows.forEach((r, k) => {
            const given = traces[k] ? givenAt(traces[k], previewAt) : (previewAt === 0 ? r.self ?? null : undefined);
            if (given === undefined) { rows[k].preview = { stopped: true }; return; }
            const tried = tryOn(showable, ctx, given, r, tables);
            rows[k].preview = !tried ? { stopped: true } : tried.failed !== undefined ? { failed: tried.failed } : sameValue(tried.after, given) ? { same: true } : { value: viewValue(tried.after) };
        });
    };
    const eq = ask.eq !== false;
    // (a row may stand for many of the data's: Query's distinct values; the counts said are of the data's rows)
    const rowCount = (k: number): number => ctx.rows[k]?.count ?? 1;
    const weigh = <T>(list: readonly T[], test: (t: T) => boolean): number => list.reduce((n, t, k) => n + (test(t) ? rowCount(k) : 0), 0);
    const size = (g: number[]): number => g.reduce((n, k) => n + rowCount(k), 0);
    chain?.steps.forEach((s, k) => {
        if (previewAt === k) addPreview();
        const span = parsed.steps[k];
        const typed = s.text ?? text.slice(s.start ?? 0, s.end ?? 0);
        const fails = weigh(traces, t => t.steps[k]?.failed !== undefined);
        const misses = weigh(traces, t => !!t.steps[k]?.miss);
        const where = s.fn === 'lookup' ? s.table : s.fn === 'list' ? (s.values ? 'the list' : `${s.table}'s ${s.column ?? 'column'}`) : '';
        const said = [fails ? `${fails} couldn't be read` : '', misses && where ? `${misses} not in ${where}` : ''].filter(Boolean).join(', ');
        const g: ViewGroup = {
            id: `s${k}`, step: k, fn: typed.slice(0, s.fn.length), rest: typed.slice(s.fn.length),
            ...(s.start !== undefined ? { start: s.start, end: s.end } : {}),
            ...(span ? { remove: { start: span.start, end: span.end } } : {}),
            ...(topStep === k ? { cur: true as const } : {}),
            ...(said ? { problem: said } : {})
        };
        const last = k === n - 1;
        const ops = stepOperands(s).filter(o => o.kind === 'column' || o.kind === 'bracket');
        ops.forEach((o, j) => columns.push({ id: `s${k}i${j}`, name: o.kind === 'column' ? o.name : `(${formatChain((o as { chain: FormulaChain }).chain)})`, kind: 'in', group: g }));
        if (s.fn === 'if') columns.push({ id: `s${k}t`, name: `${testText(s.test)} ?`, kind: 'test', group: g });
        const showResult = eq || last;
        if (showResult) columns.push({ id: `s${k}r`, name: last ? ctx.result : '=', kind: last ? 'final' : 'result', group: g });
        else if (!ops.length && s.fn !== 'if') columns.push({ id: `s${k}g`, name: '', kind: 'gap', group: g });
        traces.forEach((t, r) => {
            const st = t.steps[k];
            const cells = rows[r];
            const before = givenAt(t, k);
            ops.forEach((_, j) => { cells[`s${k}i${j}`] = !st || st.stopped ? { stopped: true } : { value: viewValue(st.ins[j]?.value) }; });
            if (s.fn === 'if') cells[`s${k}t`] = !st || st.stopped ? { stopped: true } : { test: !!st.test };
            if (!showResult) return;
            const cell: ViewCell = !st || st.stopped ? { stopped: true } : st.failed !== undefined ? { failed: st.failed } : { value: viewValue(st.value) };
            if (st?.miss && s.fn === 'lookup' && !isSwap(s.keys)) cell.notIn = st.notIn;
            else if (st?.miss && s.fn === 'lookup' && before !== undefined && before !== null) cell.miss = { table: s.table, from: s.from, to: s.to, value: String(before) };
            if (st?.options) cell.twice = `${st.options.length} matches, first one used: ${st.options.slice(0, 5).join(', ')}${st.options.length > 5 ? '…' : ''}`;
            else if (st?.twice && s.fn === 'lookup') cell.twice = `in ${s.from} twice, first row used`;
            // (list: a check; a value not in it is said in its cell, and goes on as it is; + Add puts it in the list)
            if (st?.miss && s.fn === 'list') {
                cell.notIn = st.notIn;
                const value = before === undefined || before === null ? '' : String(before);
                const table = s.table ? ctx.tables.find(tb => tb.name.toLowerCase() === String(s.table).toLowerCase()) : undefined;
                const names = table ? table.columns.map(c => c.name) : [];
                const column = s.column ?? (names.length === 1 ? names[0] : undefined);
                if (value && s.values && s.end !== undefined && !value.includes("'")) cell.miss = { table: '', from: '', value, insert: { at: s.end, text: ` '${value}'` } };
                else if (value && table && column !== undefined && names.includes(column)) cell.miss = { table: table.name, from: column, value };
            }
            cells[`s${k}r`] = cell;
        });
    });
    if (previewAt === n) addPreview();
    if (!n) {
        columns.push({ id: 'final', name: ctx.result, kind: 'final' });
        ctx.rows.forEach((r, k) => { rows[k].final = { ...rows[k].start }; });
    }
    // A list or lookup: one line per distinct value (its cells all alike), counted, the ones not in it first
    let groups: number[][] | undefined;
    if (ctx.testRows) {
        rows.forEach((r, k) => { r.start = { ...(r.start ?? {}), tryAt: k }; });
        if (chain && chain.steps.some(st => st.fn === 'list' || st.fn === 'lookup')) groups = rows.map((_, k) => [k]);
    } else if (chain && chain.steps.some(st => st.fn === 'list' || st.fn === 'lookup') && (rows.length > 1 || ctx.rows.some(r => r.count !== undefined))) {
        const byKey = new Map<string, number[]>();
        rows.forEach((r, k) => { const key = JSON.stringify(r); const g = byKey.get(key); if (g) g.push(k); else byKey.set(key, [k]); });
        const wrong = (r: Record<string, ViewCell>) => Object.values(r).some(c => c.failed !== undefined || !!c.notIn || !!c.miss);
        groups = Array.from(byKey.values()).map((g, order) => ({ g, order, bad: wrong(rows[g[0]]) }))
            .sort((a, b) => Number(b.bad) - Number(a.bad) || size(b.g) - size(a.g) || a.order - b.order)
            .map(x => x.g);
        columns.push({ id: 'count', name: 'Rows', kind: 'count' });
        groups.forEach(g => { rows[g[0]].count = { value: { number: g.reduce((n, k) => n + rowCount(k), 0) } }; });
    }
    const shown = groups ? groups.map(g => rows[g[0]]) : rows;
    // ... and every value the last list or lookup holds that no row reaches it with, last, 0 rows: a full outer join
    // (James, 2026-12-02: "I also want to see the values that aren't being used", to know what to replace PALLETS with)
    let unusedCount = 0;
    if (groups && chain) {
        const fns = chain.steps.map(st => st.fn);
        const k = Math.max(fns.lastIndexOf('list'), fns.lastIndexOf('lookup'));
        const s = chain.steps[k];
        const held = new Set(traces.map(t => givenAt(t, k)).filter(v => v !== undefined && v !== null).map(v => String(v)));
        let holds: string[] = [];
        if (s.fn === 'list' && s.values) holds = s.values.slice();
        else if (s.fn === 'list' || (s.fn === 'lookup' && isSwap(s.keys))) {
            const name = s.table;
            const table = name ? ctx.tables.find(tb => tb.name.toLowerCase() === String(name).toLowerCase()) : undefined;
            const names = table ? table.columns.map(c => c.name) : [];
            const colName = s.fn === 'lookup' ? s.from : (s.column ?? (names.length === 1 ? names[0] : undefined));
            const col = table ? table.columns.find(c => c.name === colName) : undefined;
            if (table && col) holds = table.rows.map(r => r[col.id]).filter((v): v is string => typeof v === 'string' && v !== '');
        }
        const seen = new Set<string>();
        holds.forEach(v => {
            if (held.has(v) || seen.has(v)) return;
            seen.add(v);
            const at = s.fn === 'list' || eq || k === n - 1 ? `s${k}r` : undefined;
            const cells: Record<string, ViewCell> = { count: { value: { number: 0 } } };
            if (at) cells[at] = { value: viewValue(v), unused: true };
            shown.push(cells);
            groups!.push([]);
            unusedCount += 1;
        });
    }
    const finals = traces;
    const withValue = weigh(finals, t => t.failed === undefined && t.value !== null && t.value !== '');
    const failed = weigh(finals, t => t.failed !== undefined);
    const blank = weigh(finals, () => true) - withValue - failed;
    const missed = weigh(finals, t => t.misses > 0);
    // (named when there is one list or lookup: "not in Names", as the step's heading said before the headings went;
    // James, 2026-12-04)
    const places = (chain?.steps ?? [])
        .map(st => (st.fn === 'lookup' ? String(st.table) : st.fn === 'list' ? (st.values ? 'the list' : `${st.table}'s ${st.column ?? 'column'}`) : ''))
        .filter(Boolean);
    const place = places.length === 1 ? places[0] : 'the list';
    const summary = chain
        ? `${ctx.result}: ${withValue} with a value${blank ? `, ${blank} blank` : ''}${failed ? `, ${failed} that couldn't be read` : ''}${missed ? `, ${missed} not in ${place}` : ''}${groups ? ` · ${groups.filter(g => g.length).length} distinct` : ''}${unusedCount ? ` · ${unusedCount} in ${place} not used` : ''}`
        : '';

    // The list of functions beside the bar, and the highlighted one's detail
    const found = new Set(searchFormulaFunctions(ask.search ?? '', { readFile: ctx.readFile }).map(f => f.name));
    const catAt = Math.min(n, (focused ? Math.max(cursor.inBracket ? topStep : cursor.step, -1) : n - 1) + 1);
    const catValues = traces.length ? traces.map(t => givenAt(t, catAt)) : ctx.rows.map(r => r.self ?? null);
    const catalogue: { group: string; functions: ViewFunction[] }[] = groupOrder(catValues, catAt === 0 ? ctx.selfType : undefined)
        .map(group => ({ group, functions: formulaFunctions({ readFile: ctx.readFile }).filter(f => f.group === group && found.has(f.name)).map(viewFunction) }))
        .filter(g => g.functions.length);
    // (search box empty: the functions suggested for the values where a click would add one come first)
    if (!(ask.search ?? '').trim()) {
        const suggested = suggestFunctions(catValues, { readFile: ctx.readFile, after: chain?.steps[catAt - 1]?.fn });
        if (suggested.length) catalogue.unshift({ group: SUGGESTED, functions: suggested.map(x => ({ ...viewFunction(formulaFunction(x.name)!), why: x.why })) });
    }
    const detailFn = showable;
    let detail: ViewDetail | undefined;
    if (detailFn) {
        detail = viewFunction(detailFn);
        const given = traces[rowAt] ? givenAt(traces[rowAt], Math.max(0, previewAt)) : (row?.self ?? undefined);
        if (given === undefined) detail.stopped = true;
        else {
            const tried = tryOn(detailFn, ctx, given, row, tables);
            if (tried) {
                detail.before = viewValue(given);
                if (tried.failed !== undefined) detail.failed = tried.failed;
                else if (sameValue(tried.after, given)) detail.same = true;
                else detail.after = viewValue(tried.after);
            }
        }
    }

    const startCur = focused && topStep < 0 && (!parsed.steps.length || pos <= parsed.steps[0].start);
    return {
        ok: parsed.ok,
        ...(parsed.tidy !== undefined ? { tidy: parsed.tidy } : {}),
        tokens,
        problems,
        ...(parsed.incomplete && !(typing && parsed.incomplete.end === typing.end) ? { incomplete: parsed.incomplete.message } : {}),
        oldSpellings: parsed.oldSpellings.map(o => `${o.message}: ${o.now}`),
        ...(hint ? { hint } : {}),
        list: { from: cursor.from, inText: cursor.inText, items, ...(heading ? { heading } : {}), ...(grouped ? { grouped } : {}), ...(none ? { none } : {}) },
        table: { columns, rows: shown, ...(startCur ? { startCur } : {}), summary, ...(groups ? { groups } : {}) },
        catalogue,
        ...(detail ? { detail } : {}),
        names: formulaFunctions({ readFile: true }).map(f => f.name),
        starters: Object.fromEntries(formulaFunctions({ readFile: true }).map(f => [f.name, starterOf(f)])),
        rows: ctx.rows.length,
        row: rowAt,
        ...(lookup ? { lookup } : {}),
        title: chain?.start.kind === 'column' ? chain.start.name : ctx.selfName ?? ''
    };
}

/** lookup's From, already typed before the cursor (`lookup:uom tms |`), so To doesn't offer it again. */
function lookupFrom(text: string, pos: number): string | undefined {
    const m = /lookup\s*:\s*("[^"]*"|[^\s|:,'"@()]+)\s+("[^"]*"|[^\s|:,'"@()]+)\s+[^\s|]*$/i.exec(text.slice(0, pos));
    return m ? m[2].replace(/^"|"$/g, '') : undefined;
}

/**
 * A click in the list of functions: the function goes in after the step the cursor is in (or at the end, before the
 * bar was clicked), written with its starting values and its first value selected. A half-typed name is finished by it.
 */
export function addFunction(text: string, pos: number | null, name: string, opts: { self?: boolean; valueStart?: boolean; readFile?: boolean } = {}): { text: string; select: [number, number] } {
    const f = formulaFunction(name);
    if (!f) return { text, select: [text.length, text.length] };
    const s = starterOf(f);
    const at = pos === null ? text.length : Math.max(0, Math.min(text.length, pos));
    const cursor = formulaCursor(text, at, opts);
    let wordEnd = at;
    while (wordEnd < text.length && /[^\s|:,'()]/.test(text[wordEnd])) wordEnd++;
    const typedHere = text.slice(cursor.from, wordEnd);
    // (a half-typed name is finished by the click; a whole step is left alone and the new one goes after it)
    if (pos !== null && cursor.place === 'function' && !cursor.inText && !formulaFunction(typedHere)) {
        const tail = text.slice(wordEnd);
        const insert = s.insert + (!s.select && tail.trim() === '' ? ' | ' : '');
        const out = text.slice(0, cursor.from) + insert + tail;
        const sel: [number, number] = s.select ? [cursor.from + s.select[0], cursor.from + s.select[1]] : [cursor.from + insert.length, cursor.from + insert.length];
        return { text: out, select: sel };
    }
    // The end of the step the cursor is in: the next | outside text and brackets, or the bracket's close
    let segEnd = text.length;
    let inQ = false;
    let depth = 0;
    for (let k = 0; k < text.length; k++) {
        const ch = text[k];
        if (ch === "'") inQ = !inQ;
        if (inQ || k < at) continue;
        if (ch === '(') depth++;
        else if (ch === ')') { if (depth === 0) { segEnd = k; break; } depth--; }
        else if (ch === '|' && depth === 0) { segEnd = k; break; }
    }
    const left = text.slice(0, segEnd).trimEnd();
    const right = text.slice(segEnd);
    const lead = left === '' || left.endsWith('(') ? '' : left.endsWith('|') ? ' ' : ' | ';
    const base = left.length + lead.length;
    const out = left + lead + s.insert + (right ? (right.startsWith(')') ? '' : ' ') + right : '');
    const end = base + s.insert.length;
    return { text: out, select: s.select ? [base + s.select[0], base + s.select[1]] : [end, end] };
}

/** A builder's question as a screen's host gets it: `add`, a function clicked in the list beside the bar. */
export interface BuilderMessage extends BuilderAsk { add?: string }

/** The host's answer: the view, and with `add` the formula as it is now (`edit`), worked out for it. */
export function answerFormula(ask: BuilderMessage, ctx: BuilderContext): FormulaView & { edit?: { text: string; select: [number, number] } } {
    if (!ask.add) return analyseFormula(ask, ctx);
    const edit = addFunction(String(ask.text ?? ''), typeof ask.pos === 'number' ? ask.pos : null, ask.add, { self: ctx.self, valueStart: ctx.valueStart, readFile: ctx.readFile });
    return { ...analyseFormula({ ...ask, text: edit.text, pos: edit.select[1], focused: true, preview: undefined }, ctx), edit };
}

/** A formula with a column renamed (a calculated column it names, renamed): every `@was` written as `@now`. */
export function renameColumn(text: string, was: string, now: string): string {
    const r = parseFormula(text, { self: true, valueStart: true });
    let out = '';
    let p = 0;
    for (const t of r.tokens) {
        if (t.kind !== 'column' && t.as !== 'column') continue;
        const name = t.text.slice(1).replace(/^"/, '').replace(/"$/, '');
        if (name !== was) continue;
        out += text.slice(p, t.start) + formatColumn(now);
        p = t.end;
    }
    return out + text.slice(p);
}
