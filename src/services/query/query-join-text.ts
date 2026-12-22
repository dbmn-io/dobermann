// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A join, written (James, 2026-12-17: "we press the button on the row… and then we can edit the join and do all sorts
 * of things that we need to do on that line"; "join: 'PREFIX-' @m.SKU_ID=@b.ItemId"; "@m.skuId | trim = @b.ItemId").
 *
 * One line a test, the lines "and":
 *
 *     join:'ACAU-' @Inventory.SKU_ID = @LIA.ItemId
 *     and @LIA.LocationTypeId = GTP or @LIA.LocationTypeId = BULK
 *
 * Each side of a test is a formula (formula-parse.ts), every column by its view (`@View.column`), or a plain word,
 * read as text. The signs between the sides are if's (`= != == !== ~ !~ > >= < <=`). `and` / `or` are words.
 *
 * What a line is, by the views it names:
 *  - one view on each side of `=`, the joining view among them: a KEY. Rows match where every key is equal;
 *  - only the joining view, or only views before it: a CONDITION. A row that fails it matches nothing (it limits
 *    what matches and is not a filter on the result: a LEFT JOIN keeps the row). `or` inside a line is read here.
 *
 * Not read yet, and said so: a line that starts with `or` (another way to match), and any sign but `=` between
 * two views' columns. The engine matches rows by equal keys; these need every row tried against every row.
 *
 * Pure: the engine's pairs (joinTextOn), the plain pairs everything else reads (joinTextPairs) and the sample the
 * Edit join window shows (joinPreview) are worked out here, from rows it is given.
 */
import { formatColumn, formatText, parseFormula, type CompareOp, type FormulaChain, type IfTest } from '../formula/formula-parse';
import { compileFormula, evaluateRow, formulaColumns, formulaTables, testExpr, type FormulaTables, type FormulaValue, type LookupNames } from '../formula/formula-eval';
import type { Expr } from '../engine/engine-types';
import { calcColumnLabel, type NamedView } from './query-formula';
import type { QueryPair, QueryRowData } from './query-types';

/** The signs a test can use, the longest first (so `!==` is not read as `!=`). */
const SIGNS: readonly CompareOp[] = ['!==', '==', '!=', '!~', '>=', '<=', '=', '~', '>', '<'];

/** A written join that doesn't read: which line (from 0; -1 the join as a whole), and why, in words. */
export class JoinTextError extends Error {
    constructor(public readonly line: number, message: string) {
        super(message);
        this.name = 'JoinTextError';
    }
}

/** One side of a test. `plain` when it is a column and nothing else: the Join step shows a dropdown for it. */
export interface JoinSide {
    text: string;
    chain: FormulaChain;
    /** The views it names, by id. */
    views: string[];
    plain?: { view: string; column: string };
    /** The first column it names: what everything that reads plain pairs is given. */
    first?: { view: string; column: string };
}

export interface JoinTest { left: JoinSide; op: CompareOp; right: JoinSide }

export interface JoinLine {
    /** As written, without its `and`. */
    text: string;
    /** A key (`pair`: `left` is the earlier view's side, `right` the joining view's), or a condition on one side. */
    shape: 'pair' | 'left' | 'right';
    tests: JoinTest[];
    /** The view it is shown under, for a condition. */
    view: string;
}

export interface JoinText {
    lines: JoinLine[];
    joining: string;
    /** A column's view and name, by the label a formula uses (`View.column`). */
    names: ReadonlyMap<string, { view: string; column: string }>;
}

/** The parts of `text` between each match of `find`, outside 'text' and brackets; `find` is tried at every such place. */
function topLevel(text: string, find: (at: number) => number): { parts: string[]; marks: string[] } {
    const parts: string[] = [];
    const marks: string[] = [];
    let from = 0;
    let quote = false;
    let depth = 0;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (c === "'") { quote = !quote; continue; }
        if (quote) continue;
        if (c === '(') { depth++; continue; }
        if (c === ')') { depth = Math.max(0, depth - 1); continue; }
        if (depth) continue;
        const n = find(i);
        if (n > 0) { parts.push(text.slice(from, i)); marks.push(text.slice(i, i + n)); from = i + n; i += n - 1; }
    }
    parts.push(text.slice(from));
    return { parts, marks };
}

/** A line's word (`and` / `or`, or none) and the rest. */
export function joinLineWord(line: string): { word: '' | 'and' | 'or'; rest: string } {
    const m = /^\s*(and|or)\s+/i.exec(line);
    return m ? { word: m[1].toLowerCase() as 'and' | 'or', rest: line.slice(m[0].length) } : { word: '', rest: line.trim() };
}

/** `left sign right`, the sign the first one that stands apart (a space before it), else the first not part of `if:=`. */
function splitTest(text: string, line: number): { left: string; op: CompareOp; right: string } {
    const signAt = (i: number): CompareOp | undefined => SIGNS.find(s => text.startsWith(s, i));
    for (const apart of [true, false]) {
        const { parts, marks } = topLevel(text, i => {
            const s = signAt(i);
            if (!s) return 0;
            const before = text.slice(0, i);
            if (apart ? !/\s$/.test(before) : /[:|]\s*$/.test(before)) return 0;
            return s.length;
        });
        if (marks.length) return { left: parts[0].trim(), op: marks[0] as CompareOp, right: text.slice(parts[0].length + marks[0].length).trim() };
    }
    throw new JoinTextError(line, `${text.trim() || 'This line'} needs a sign between two values: = != ~ > <`);
}

/**
 * A side that starts with join (James, 2026-12-17, three times: `join: 'ACAU' @b.sku = @a.sku`): the pieces put
 * together, read as Argot writes it, from the first column named (`@b.sku | join:'ACAU' @`). Argot itself is as it
 * was: its join still needs a value to start from. Anything else is read as typed.
 */
export function joinFirst(text: string): string {
    const m = /^\|?\s*join\s*:\s*/i.exec(text);
    if (!m) return text;
    const body = text.slice(m[0].length);
    // (its pieces run to the next | outside quotes)
    let end = body.length;
    for (let i = 0, quote = ''; i < body.length; i++) {
        const c = body[i];
        if (quote) { if (c === quote) quote = ''; } else if (c === "'" || c === '"') quote = c; else if (c === '|') { end = i; break; }
    }
    const pieces = body.slice(0, end).match(/'(?:[^']|'')*'|@"[^"]*"|\S+/g) ?? [];
    const at = pieces.findIndex(p => p.startsWith('@') && p.length > 1);
    if (at < 0) return text;
    const column = pieces[at];
    pieces[at] = '@';
    return `${column} | join:${pieces.join(' ')}${body.slice(end) ? ` ${body.slice(end)}` : ''}`;
}

function readSide(text: string, names: JoinText['names'], line: number): JoinSide {
    if (!text) throw new JoinTextError(line, 'A value is missing on one side of the sign');
    // (a plain word is text: GTP, as it would be typed in a search)
    const bare = /^[^\s@'"|:()]+$/.test(text) && !/^-?\d+(\.\d+)?$/.test(text);
    const r = parseFormula(bare ? formatText(text) : joinFirst(text), { self: true, valueStart: true, columns: [...names.keys()] });
    if (!r.ok || !r.chain) throw new JoinTextError(line, r.problems[0]?.message ?? r.incomplete?.message ?? `${text} is unfinished`);
    const refs = formulaColumns(r.chain).map(n => names.get(n)).filter((x): x is { view: string; column: string } => !!x);
    const start = r.chain.start;
    const plain = start.kind === 'column' && !r.chain.steps.length ? names.get(start.name) : undefined;
    return { text, chain: r.chain, views: [...new Set(refs.map(x => x.view))], ...(plain ? { plain } : {}), ...(refs[0] ? { first: refs[0] } : {}) };
}

/**
 * The join as read: `views` are the query's views up to the joining one, in order (their columns given).
 * Throws JoinTextError at the first line that doesn't read.
 */
export function readJoinText(lines: readonly string[], views: readonly NamedView[], joining: string): JoinText {
    const names = new Map<string, { view: string; column: string }>();
    for (const v of views) for (const c of v.columns ?? []) names.set(calcColumnLabel(v, c), { view: v.id, column: c });
    const joiningName = views.find(v => v.id === joining)?.name ?? 'the joining view';
    const out: JoinLine[] = [];
    lines.forEach((raw, n) => {
        if (!raw.trim()) return;
        const { word, rest } = joinLineWord(raw);
        if (word === 'or' && out.length) {
            throw new JoinTextError(n, 'A line that starts with "or" (another way to match) is not built yet. Keep an "or" inside one line, on one view: @View.type = GTP or @View.type = BULK');
        }
        const pieces = topLevel(rest, i => { const m = /^\s+or\s+/i.exec(rest.slice(i)); return m && i > 0 ? m[0].length : 0; }).parts;
        const tests = pieces.map(p => { const t = splitTest(p, n); return { left: readSide(t.left, names, n), op: t.op, right: readSide(t.right, names, n) }; });
        const used = [...new Set(tests.flatMap(t => [...t.left.views, ...t.right.views]))];
        if (!used.length) throw new JoinTextError(n, `${rest} names no column: write one as @View.column`);
        const t = tests[0];
        const across = (a: JoinSide, b: JoinSide) => a.views.length > 0 && b.views.length > 0 && a.views.every(v => v !== joining) && b.views.every(v => v === joining);
        if (tests.length === 1 && t.op === '=' && (across(t.left, t.right) || across(t.right, t.left))) {
            const flipped = across(t.right, t.left);
            out.push({ text: rest, shape: 'pair', tests: [flipped ? { left: t.right, op: '=', right: t.left } : t], view: joining });
            return;
        }
        if (used.every(v => v === joining)) { out.push({ text: rest, shape: 'right', tests, view: joining }); return; }
        if (used.every(v => v !== joining)) { out.push({ text: rest, shape: 'left', tests, view: used[0] }); return; }
        if (tests.length > 1) throw new JoinTextError(n, `An "or" between ${joiningName} and another view is not built yet: keep each "or" line to one view's columns`);
        throw new JoinTextError(n, `Only = can match two views for now: ${t.op} between ${joiningName} and another view is not built yet`);
    });
    if (!out.some(l => l.shape === 'pair')) {
        throw new JoinTextError(-1, `A join needs one line that matches a column of each view: @View.column = @${joiningName}.column`);
    }
    return { lines: out, joining, names };
}

/**
 * The text of a join made of pairs: what Advanced opens with. A side that has a formula of its own (a key given
 * functions before joins were written: `@sku | trim`, its column by its own name) is written with it, the column
 * under its view's name, so opening Advanced and applying never drops it.
 */
export function pairsAsText(pairs: readonly { left: { view: NamedView; column: string; chain?: string }; right: { view: NamedView; column: string; chain?: string } }[]): string[] {
    const at = (s: { view: NamedView; column: string; chain?: string }): string => {
        const full = formatColumn(calcColumnLabel(s.view, s.column));
        const own = [formatColumn(s.column), `@"${s.column}"`].find(o => !!s.chain && s.chain.startsWith(o) && !/^[\w.]/.test(s.chain.slice(o.length)));
        return own && s.chain ? full + s.chain.slice(own.length) : full;
    };
    return pairs.map(p => `${at(p.left)} = ${at(p.right)}`);
}

/** The lookup tables a written join names, by name: loaded for it to run, and for its sample. */
export function joinTextLookups(read: JoinText): string[] {
    return [...new Set(read.lines.flatMap(l => l.tests.flatMap(t => [...formulaTables(t.left.chain), ...formulaTables(t.right.chain)])))];
}

/** Is it more than pairs of plain columns: only the Edit join window can write it. */
export function isWrittenJoin(read: JoinText): boolean {
    return read.lines.some(l => l.shape !== 'pair' || !l.tests[0].left.plain || !l.tests[0].right.plain);
}

/** The plain pairs of a written join (each side's first column): what the keys shown, the counts' labels and a compare read. */
export function joinTextPairs(read: JoinText): QueryPair[] {
    return read.lines.filter(l => l.shape === 'pair').map(l => ({
        left: { parts: [{ view: l.tests[0].left.first!.view, column: l.tests[0].left.first!.column }] },
        right: { parts: [{ view: l.tests[0].right.first!.view, column: l.tests[0].right.first!.column }] }
    }));
}

const NO_VALUE: IfTest = { op: 'blank' };

/**
 * The join for the engine: a pair of Exprs for each key, the conditions folded into the first (a row that fails
 * one has no key there, and a blank key matches nothing).
 */
export function joinTextOn(read: JoinText, lookup?: LookupNames): { left: Expr; right: Expr }[] {
    const side = (s: JoinSide): Expr => compileFormula(s.chain, {
        column: name => { const c = read.names.get(name)!; return { column: c.column, of: c.view }; },
        self: { value: '' },
        ...(lookup ? { lookup } : {})
    });
    const test = (t: JoinTest): Expr => testExpr({ ...NO_VALUE, op: t.op } as IfTest, side(t.left), side(t.right));
    const line = (l: JoinLine): Expr => (l.tests.length === 1 ? test(l.tests[0]) : { fn: 'OR', args: l.tests.map(test) });
    const only = (key: Expr, tests: Expr[]): Expr => (tests.length ? { fn: 'IF', args: [tests.length === 1 ? tests[0] : { fn: 'AND', args: tests }, key] } : key);
    const conds = (shape: 'left' | 'right') => read.lines.filter(l => l.shape === shape).map(line);
    return read.lines.filter(l => l.shape === 'pair').map((l, i) => ({
        left: only(side(l.tests[0].left), i === 0 ? conds('left') : []),
        right: only(side(l.tests[0].right), i === 0 ? conds('right') : [])
    }));
}

/**
 * A written line with a view called something else: every `@Was.column` as `@Now.column` (text in quotes is left).
 */
export function relabelJoinLine(line: string, was: string, now: string): string {
    if (!was || was === now) return line;
    return line.split(/('(?:[^']|'')*')/).map((part, i) => (i % 2 ? part : part
        .replace(/@"((?:[^"]|"")*)"/g, (all: string, name: string) => (name.replace(/""/g, '"').startsWith(`${was}.`) ? formatColumn(`${now}${name.replace(/""/g, '"').slice(was.length)}`) : all))
        .replace(/@([^\s"'|:()=!~<>]+)/g, (all: string, name: string) => (name.startsWith(`${was}.`) ? formatColumn(`${now}${name.slice(was.length)}`) : all)))).join('');
}

/** A pair line with one side's column picked again (the Join step's dropdown): that side is the column, the rest as written. */
export function repickJoinSide(read: JoinText, lines: readonly string[], line: number, side: 'left' | 'right', label: string): string[] {
    const shown = read.lines[line];
    if (!shown || shown.shape !== 'pair') return [...lines];
    const t = shown.tests[0];
    const text = `${side === 'left' ? formatColumn(label) : t.left.text} = ${side === 'right' ? formatColumn(label) : t.right.text}`;
    // (the lines as saved have no blank ones, so a read line's place is its saved line's)
    return lines.map((l, i) => (i === line ? `${joinLineWord(l).word === 'and' ? 'and ' : ''}${text}` : l));
}

/* ---------- The sample the Edit join window shows ---------- */

export interface JoinPreviewCell { left: string | null; right: string | null; pass: boolean | null }

export interface JoinPreviewRow {
    /** Searched: where the text was found, when it is in a column the join doesn't show (any column of either view is searched). */
    found?: { of: 'left' | 'right'; column: string; value: string };
    cells: JoinPreviewCell[];
    /** Joined; a row of the joining view with the same key that a line leaves out; or no row with the key. */
    status: 'joined' | 'out' | 'none';
    /** The lines that fail (from 1), for a row left out. */
    fails?: number[];
    /** The first row of its group (one row of the view joined to). */
    first?: boolean;
    /** Rows of the same group not shown: how many joined, how many were left out. */
    more?: { joined: number; out: number };
}

export interface JoinPreview {
    /** One per test, in the order written: its sides as written, and the word before it. */
    heads: { left: string; op: string; right: string; word: '' | 'and' | 'or'; line: number }[];
    rows: JoinPreviewRow[];
    /** Over the rows of the view joined to that were tried: how many found a match, how many did not; and rows that joined, and were left out. */
    counts: { tried: number; matched: number; joined: number; out: number; none: number };
    /** The view joined to (the first key's left side), by id. */
    base: string;
    /** How much was read: rows of the view joined to that were looked at, rows of the joining view indexed, and whether either was cut short. */
    read: { base: number; baseOf: number; joining: number; joiningOf: number };
}

const text = (v: FormulaValue): string => (v === null ? '' : String(v));
const blank = (v: FormulaValue): boolean => v === null || v === '';

/** A test on two values, as the engine's (formula-eval's testExpr): = and != ignore capitals, == and !== are exact. */
function holds(op: CompareOp, a: FormulaValue, b: FormulaValue): boolean {
    const x = text(a);
    const y = text(b);
    const num = (s: string): number | undefined => (s.trim() !== '' && Number.isFinite(Number(s)) ? Number(s) : undefined);
    switch (op) {
        case '=': return x.toLowerCase() === y.toLowerCase();
        case '!=': return x.toLowerCase() !== y.toLowerCase();
        case '==': return x === y;
        case '!==': return x !== y;
        case '~': return x.toLowerCase().includes(y.toLowerCase());
        case '!~': return !x.toLowerCase().includes(y.toLowerCase());
        default: {
            const p = num(x);
            const q = num(y);
            const c = p !== undefined && q !== undefined ? p - q : x < y ? -1 : x > y ? 1 : 0;
            return op === '>' ? c > 0 : op === '>=' ? c >= 0 : op === '<' ? c < 0 : c <= 0;
        }
    }
}

/**
 * The join on rows: the first rows of the view joined to (those with `find` in them, when given), each with the
 * rows of the joining view that share its key: joined, or left out by a line. A sample: it reads `limit` rows of
 * one and indexes up to `most` of the other.
 */
export function joinPreview(
    read: JoinText,
    rowsOf: (view: string) => readonly QueryRowData[],
    opts: { find?: string; limit?: number; most?: number; scan?: number; tables?: FormulaTables;
        /** The search as the app's one search engine reads it (`@column=value`, a space and, a comma or): a row of the first view with a row of the joining one, or with none. Without it, `find` is plain text. */
        match?: (left: QueryRowData, right: QueryRowData | undefined) => boolean } = {}
): JoinPreview {
    const limit = opts.limit ?? 50;
    const most = opts.most ?? 50000;
    const pairs = read.lines.filter(l => l.shape === 'pair');
    const base = pairs[0].tests[0].left.first!.view;
    const leftViews = new Set(read.lines.flatMap(l => (l.shape === 'right' ? [] : l.shape === 'left' ? l.tests.flatMap(t => [...t.left.views, ...t.right.views]) : l.tests[0].left.views)));
    if (leftViews.size > 1) throw new JoinTextError(-1, 'The sample shows two views, and this join reads three: its counts show on the Join step once applied');
    const label = new Map<string, string>();
    read.names.forEach((v, k) => label.set(`${v.view}\n${v.column}`, k));
    const columnOf = new Map<string, { view: string; column: string }>(read.names);
    const value = (s: JoinSide, l: QueryRowData | undefined, r: QueryRowData | undefined): FormulaValue => evaluateRow(s.chain, {
        column: name => { const c = columnOf.get(name); if (!c) return null; const row = c.view === read.joining ? r : l; return row ? row[c.column] : null; },
        self: '',
        ...(opts.tables ? { tables: opts.tables } : {})
    }).value;
    const form = (v: FormulaValue): string | undefined => (blank(v) ? undefined : `${text(v).length}:${text(v)}`);

    // The joining view, by its key
    const right = rowsOf(read.joining);
    const index = new Map<string, number[]>();
    const indexed = Math.min(right.length, most);
    for (let i = 0; i < indexed; i++) {
        const parts = pairs.map(p => form(value(p.tests[0].right, undefined, right[i])));
        if (parts.some(p => p === undefined)) continue;
        const k = parts.join('\u0001');
        const had = index.get(k);
        if (had) had.push(i); else index.set(k, [i]);
    }

    const heads: JoinPreview['heads'] = [];
    read.lines.forEach((l, n) => l.tests.forEach((t, i) => heads.push({ left: t.left.text, op: t.op, right: t.right.text, word: i ? 'or' : n ? 'and' : '', line: n })));
    const left = rowsOf(base);
    const find = (opts.find ?? '').trim().toLowerCase();
    const has = (row: QueryRowData | undefined): boolean => !!row && Object.values(row).some(v => v !== null && v !== undefined && String(v).toLowerCase().includes(find));
    const scan = Math.min(left.length, find ? (opts.scan ?? 20000) : limit);
    const rows: JoinPreviewRow[] = [];
    const counts = { tried: 0, matched: 0, joined: 0, out: 0, none: 0 };
    const SHOWN = 3;
    let looked = 0;
    for (; looked < scan && counts.tried < limit; looked++) {
        const l = left[looked];
        const parts = pairs.map(p => form(value(p.tests[0].left, l, undefined)));
        const cands = parts.some(p => p === undefined) ? [] : (index.get(parts.join('\u0001')) ?? []);
        if (find && (opts.match ? !(cands.length ? cands.some(i => opts.match!(l, right[i])) : opts.match(l, undefined)) : !has(l) && !cands.some(i => has(right[i])))) continue;
        counts.tried++;
        const hit = (row: QueryRowData | undefined, of: 'left' | 'right'): JoinPreviewRow['found'] => {
            const k = row && Object.keys(row).find(c => row[c] !== null && row[c] !== undefined && String(row[c]).toLowerCase().includes(find));
            return k && row ? { of, column: k, value: String(row[k]) } : undefined;
        };
        const found = find ? hit(l, 'left') ?? cands.map(i => hit(right[i], 'right')).find(Boolean) : undefined;
        const from = rows.length;
        const cellsFor = (r: QueryRowData | undefined): { cells: JoinPreviewCell[]; fails: number[] } => {
            const cells: JoinPreviewCell[] = [];
            const fails: number[] = [];
            read.lines.forEach((line, n) => {
                let any = false;
                for (const t of line.tests) {
                    const needsRight = t.left.views.includes(read.joining) || t.right.views.includes(read.joining);
                    if (needsRight && !r) { cells.push(line.shape === 'pair' ? { left: text(value(t.left, l, undefined)), right: null, pass: false } : { left: null, right: null, pass: null }); continue; }
                    const a = value(t.left, l, r);
                    const b = value(t.right, l, r);
                    const pass = line.shape === 'pair' ? !blank(a) && text(a) === text(b) : holds(t.op, a, b);
                    any = any || pass;
                    cells.push({ left: text(a), right: text(b), pass });
                }
                if (!any && (r || line.shape === 'left')) fails.push(n + 1);
            });
            return { cells, fails };
        };
        if (!cands.length) {
            const { cells } = cellsFor(undefined);
            rows.push({ cells, status: 'none', first: true, ...(found ? { found } : {}) });
            counts.none++;
            continue;
        }
        const made = cands.map(i => cellsFor(right[i])).sort((a, b) => a.fails.length - b.fails.length);
        const joined = made.filter(m => !m.fails.length).length;
        counts.joined += joined;
        counts.out += made.length - joined;
        if (joined) counts.matched++; else counts.none++;
        made.slice(0, SHOWN).forEach((m, i) => rows.push({
            cells: m.cells,
            status: m.fails.length ? 'out' : 'joined',
            ...(m.fails.length ? { fails: m.fails } : {}),
            ...(i === 0 ? { first: true } : {}),
            ...(i === SHOWN - 1 && made.length > SHOWN ? { more: { joined: made.slice(SHOWN).filter(x => !x.fails.length).length, out: made.slice(SHOWN).filter(x => x.fails.length).length } } : {})
        }));
        if (found && rows[from]) rows[from].found = found;
    }
    return { heads, rows, counts, base, read: { base: looked, baseOf: left.length, joining: indexed, joiningOf: right.length } };
}
