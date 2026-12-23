// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Reading a formula (dobermann#30): `@column | function:value value | function ...`.
 *
 * Four marks carry all of it: `@` a column (`@"lot number"` for a name with spaces), `|` then the
 * next function, `:` before a function's values, a space between them. Text is always in single
 * quotes (a quote inside text is written twice: 'it''s'), so a space inside text is safe; a comma
 * typed from habit is read as a space. A bracketed chain can go wherever a column can, and is worked
 * out first; a bracket inside a bracket is refused. The rules and the words of every message are the
 * agreed mock-up's (design/mocks/function-builder.html, `parse`).
 *
 * The parser gives the UI everything it draws: every token with its kind and span (to colour it),
 * every problem with a span and words that say what to type, the word still being typed at the end
 * (incomplete, never called a mistake), and what the cursor is on (formulaCursor).
 */
import {
    formulaArgAt, formulaFunction, IF_TESTS, OLD_SPELLINGS, READ_DATE_OPTIONS, READ_NUMBER_OPTIONS,
    type FormulaArg, type FormulaFunction
} from './formula-catalogue';
import type { ReadDateAs, ReadNumberAs } from '../column-functions/column-functions';

/* ---------- What a formula is ---------- */

/** Where a piece sits in the text (end not included). Missing on a formula made in code (conversion). */
export interface Span { start: number; end: number }

/** The types an input a template declares can be (`weight:number`); text when left out. */
export const INPUT_TYPES = ['string', 'number', 'integer', 'boolean', 'date', 'datetime'] as const;
export type InputType = typeof INPUT_TYPES[number];

/** if's comparisons: `=` and `!=` ignore capitals, `==` and `!==` are exact (James, 2026-12-01); `~` always ignores them. */
export type CompareOp = '=' | '==' | '!=' | '!==' | '>' | '>=' | '<' | '<=' | '~' | '!~';

/** A value a function is given: another column, text, a number, or a chain in brackets. */
export type Operand = (
    /** `@name`; in a template, `input` marks a bare name: an input it declares (`description`, `weight:number`). */
    | { kind: 'column'; name: string; input?: { type: InputType } }
    | { kind: 'text'; value: string }
    | { kind: 'number'; value: number }
    | { kind: 'bracket'; chain: FormulaChain }
) & Partial<Span>;

/** One of join's values: an operand, or (`@` alone) the value so far. */
export type JoinPart = Operand | ({ kind: 'self' } & Partial<Span>);

/** One of lookup's keys, `column=value`: the column, and what it must hold (`self`: the value so far). */
export interface LookupKey { column: string; value: JoinPart }

/** Where a chain starts: an operand, or (`self`) the value it is given: Map's and a template's own value. */
export type ChainStart = Operand | { kind: 'self' };

/** A comparison's `left` (a column: `if:@picked=@ordered`) is compared in place of the value so far (James, 2026-12-16). */
export type IfTest = { op: 'blank' | '!blank' } | { op: CompareOp; value: Operand; left?: Operand };

/** The functions that take nothing. */
export type PlainFn = 'trim' | 'upper' | 'lower' | 'dropzeros' | 'oneline' | 'text' | 'length' | 'number' | 'floor' | 'ceil';
/** The sums, each with another column or a value. */
export type SumFn = 'add' | 'subtract' | 'multiply' | 'divide' | 'pctfrom';

/** One step of a chain, as read. `text` is the step as it was typed (the table's heading). */
export type FormulaStep = (
    | { fn: PlainFn }
    | { fn: 'first' | 'last'; n: number }
    /** Filled on the left to `width` with `fill` (one character, '0' unless given): never cut, a blank stays blank. */
    | { fn: 'pad'; width: number; fill: string }
    | { fn: 'replace'; from: string; to: string }
    /** The values joined, in order; `self` (`@` alone) is the value so far, written at least once. */
    | { fn: 'join'; parts: JoinPart[] }
    | { fn: SumFn; other: Operand }
    | { fn: 'round'; places: number }
    | { fn: 'if'; test: IfTest; then: Operand; otherwise?: Operand }
    /** `lookup:uom tms wms`, or with its keys written out: `lookup:shipcodes type=@orderType store=@store code` (every key
     *  must match; `@` alone is the value so far: `lookup:uom tms=@ wms` is the short form). `from` is the first key's column. */
    | { fn: 'lookup'; table: string; from: string; to: string; keys?: LookupKey[] }
    /** A check (James, 2026-12-01): the value must be in a table's column (`list:uom wms`; a one-column table's own:
     *  `list:sites`) or one of `values` (`list:'EA' 'SET'`). It passes through unchanged; one not there is flagged. */
    | { fn: 'list'; table?: string; column?: string; values?: string[] }
    | { fn: 'readnum'; as: ReadNumberAs }
    | { fn: 'readdate'; as: ReadDateAs }
) & Partial<Span> & {
    text?: string;
    /** Written in an old spelling (`ifblank:'x'`); `formatStep` writes it the new way. */
    old?: 'ifblank';
};

/** A formula: where it starts, then its steps in order. `flags`: a template's flags, when asked for (ParseOptions.flags). */
export interface FormulaChain {
    start: ChainStart;
    steps: FormulaStep[];
    flags?: string[];
}

/* ---------- What the parser gives ---------- */

/**
 * What a piece of the text is, for its colour: a column, a function (the only bold piece), text, a
 * number, a test (`blank`, `>=`…), a name (a lookup table or its column, a choice such as
 * `dd/mm/yyyy`, a template's flag), a joining mark (`|`, `:`, a comma, a bracket), or a mistake.
 */
export type TokenKind = 'column' | 'input' | 'function' | 'text' | 'number' | 'test' | 'name' | 'mark' | 'error';

export interface FormulaToken extends Span {
    kind: TokenKind;
    text: string;
    /** A mistake: what is wrong, in words. `kind` is then 'error' and `as` what the piece would have been. */
    error?: string;
    as?: TokenKind;
    /** Still being typed at the end of the text: drawn as its kind, not as a mistake. */
    incomplete?: true;
}

/** What is wrong, in words that say what to type, and where. */
export interface FormulaProblem extends Span { message: string }

/** Every step written at the top level, broken or not: where it is, its function, and whether it reads. */
export interface StepSpan extends Span { fn: string | null; ok: boolean }

/** A step written in an old spelling, and how it is written now (the editor's hint to convert). */
export interface FormulaOldSpelling extends Span { message: string; now: string }

export interface ParseResult {
    /** Reads with no mistake and nothing left unfinished. */
    ok: boolean;
    /**
     * The chain as far as it reads: its start and its steps up to the first broken one (the table
     * shows these). Missing when the start itself doesn't read.
     */
    chain?: FormulaChain;
    tokens: FormulaToken[];
    /** The text with the colons written that were left out (`join '-' '11'` → `join:'-' '11'`): what is kept. Only when one was. */
    tidy?: string;
    /** The mistakes, in the order found. */
    problems: FormulaProblem[];
    /** What is still being typed at the end, said as a hint ("Close the text with a '"), not a mistake. */
    incomplete?: FormulaProblem;
    /** Every top-level step written (stepAt finds the one the cursor is in). */
    steps: StepSpan[];
    oldSpellings: FormulaOldSpelling[];
}

export interface ParseOptions {
    /**
     * The columns a formula can name (in a template: the other variables). Given, any other name is a
     * mistake ("No column called x"); left out, any name reads and the caller resolves it.
     */
    columns?: readonly string[];
    /** The lookup tables and their columns, by name. Given, `lookup` is checked against them. */
    tables?: readonly { name: string; columns: readonly string[] }[];
    /** A chain may leave out its start and begin with a function (or `|`): it starts from the value it is given. Map and templates. */
    self?: boolean;
    /** It may start from a typed value (`100 | subtract:@x`): a calculated column. Inside brackets a value can always start. */
    valueStart?: boolean;
    /** Read number and Read date are offered: Run Batch's Map. */
    readFile?: boolean;
    /** A template's flags (`opt`, `null`, `asString`, `noTrim`): read at the end of the chain into `chain.flags`. */
    flags?: readonly string[];
    /**
     * A template's step (dobermann#30, James 2026-12-01): `@name` is another variable (`columns`, when given: "No variable
     * called x"); a bare name declares an input (`description`, `weight:number`), never a mistake, unless it is already
     * a variable ("id is already a variable: write @id").
     */
    inputs?: boolean;
    /** With `inputs`: the chain may start from an input (`{{FX:…| description | upper}}`): an FX: value's. */
    inputStart?: boolean;
}

/* ---------- What the cursor is on ---------- */

/** What can be typed at the cursor. */
export type CursorAccepts = 'column' | 'text' | 'number' | 'bracket' | 'function' | 'pipe' | 'test' | 'table' | 'tableColumn' | 'choice';

export interface FormulaCursor {
    /** At the start, on a function's name, on one of its values, or after a finished step (`|` next). */
    place: 'start' | 'function' | 'value' | 'next';
    /** The step (0 first) in its chain: the bracket's when `inBracket`. -1 at the start. */
    step: number;
    inBracket: boolean;
    /** The function the value belongs to, and which of its values (0 first). */
    fn?: FormulaFunction;
    arg?: number;
    argSpec?: FormulaArg;
    /** On if's test, after its comparison (`if:>=`): the value it compares with. */
    afterTest?: boolean;
    /** On lookup's From or To: the table named before it. */
    table?: string;
    /** The word being typed, and where it starts: what a pick from the list replaces. */
    word: string;
    from: number;
    /** Inside 'text' (an unclosed quote): no list. */
    inText: boolean;
    accepts: CursorAccepts[];
    /** The hint under the cursor: the value's name and what can go there. */
    hint: string;
}

/* ---------- The parser ---------- */

const NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const WORD_RE = /^[^\s|:,'@()]+/;
const NAME_RE = /^[^\s|:,'"@()]+/;
/** One of lookup's keys: a column, then `=` (`type=@orderType`, `"order type" = @x`). */
const LOOKUP_KEY_RE = /^("[^"]*"|[^\s|:,'"@()=]+)\s*=/;
const KEY_NAME_RE = /^[^\s|:,'"@()=]+/;
const OP_RE = /^(!==|==|!=|>=|<=|!~|=|>|<|~)/;
const TEST_WORD_RE = /^!?blank(?=[\s,|)]|$)/i;
/** if's test starting with a column and a comparison: `@picked=@ordered`, `@"on hand" < 5`. */
const LEFT_OF_TEST_RE = /^@("[^"]*"|[^\s|:,'@()=<>!~]+)\s*(!==|==|!=|>=|<=|!~|=|>|<|~)/;

interface Raw extends Span {
    kind: 'column' | 'text' | 'number' | 'bracket' | 'word';
    text: string;
    ok: boolean;
    name?: string;
    value?: string | number;
    chain?: FormulaChain;
    tok?: FormulaToken;
}

interface Problem extends FormulaProblem { typing: boolean; tok?: FormulaToken }
interface Note { at: number; place: FormulaCursor['place']; step: number; depth: number; fn?: FormulaFunction; fnName?: string; arg?: number; afterTest?: boolean; table?: string }

/** Resolve a name: as written, else the one name that matches without regard to case. */
function resolve(name: string, list: readonly string[]): string | undefined {
    if (list.includes(name)) return name;
    const lower = name.toLowerCase();
    const found = list.filter(x => x.toLowerCase() === lower);
    return found.length === 1 ? found[0] : undefined;
}

class Parser {
    i = 0;
    depth = 0;
    readonly n: number;
    readonly tokens: FormulaToken[] = [];
    readonly problems: Problem[] = [];
    readonly notes: Note[] = [];
    readonly steps: StepSpan[] = [];
    readonly olds: FormulaOldSpelling[] = [];
    /** Where a colon was left out: the spaces between a function's name and its first value. */
    readonly implied: Span[] = [];
    /** The step being read in each open chain (the top's, then a bracket's). */
    private stepNo: number[] = [];

    constructor(readonly text: string, readonly o: ParseOptions) {
        this.n = text.length;
    }

    tok(kind: TokenKind, start: number, end: number): FormulaToken {
        const t: FormulaToken = { kind, start, end, text: this.text.slice(start, end) };
        this.tokens.push(t);
        return t;
    }

    /** A mistake; `typing`: it could still come right by typing on at the end. */
    bad(message: string, start: number, end: number, typing = false, tok?: FormulaToken): void {
        if (tok && !tok.error) { tok.as = tok.kind; tok.kind = 'error'; tok.error = message; }
        // (only when nothing has been read past it: the text ends there, or in the spaces after it)
        this.problems.push({ message, start, end, typing: typing && this.i >= this.n, tok });
    }

    note(place: Note['place'], extra: Partial<Note> = {}): void {
        // (the first note at the end of the text is what the cursor is on: the chains it is inside, closing, don't move it)
        if (this.i >= this.n && this.notes.some(x => x.at >= this.n)) return;
        this.notes.push({ at: this.i, place, step: this.stepNo[this.stepNo.length - 1] ?? -1, depth: this.depth, ...extra });
    }

    /** Spaces, and commas (a comma typed from habit is a space). */
    ws(): void {
        while (this.i < this.n) {
            const c = this.text[this.i];
            if (c === ',') { this.tok('mark', this.i, this.i + 1); this.i++; }
            else if (/\s/.test(c)) this.i++;
            else break;
        }
    }

    atEnd(): boolean {
        return this.i >= this.n || (this.depth > 0 && this.text[this.i] === ')');
    }

    /** One value: a column, a bracket, text, a number, or a bare word (the caller says what a word is). */
    value(): Raw | null {
        const { text, n } = this;
        if (this.i >= n) return null;
        const s = this.i;
        const c = text[s];
        if (c === '(') return this.bracket();
        if (c === ')') return null;
        if (c === '@') {
            this.i++;
            let name: string;
            let closed = true;
            if (text[this.i] === '"') {
                const close = text.indexOf('"', this.i + 1);
                closed = close >= 0;
                name = text.slice(this.i + 1, closed ? close : n);
                this.i = closed ? close + 1 : n;
            } else {
                // (the left of if's test, `@picked=@ordered`: the name ends at the comparison)
            name = (this.leftOfTest ? /^[^\s|:,'@()=<>!~]*/ : /^[^\s|:,'@()]*/).exec(text.slice(this.i))![0];
                this.i += name.length;
            }
            const tok = this.tok('column', s, this.i);
            const raw: Raw = { kind: 'column', start: s, end: this.i, text: text.slice(s, this.i), name, ok: true, tok };
            if (!closed) { this.bad('Close the name with "', s, this.i, true, tok); raw.ok = false; }
            else if (!name) { this.bad("Type a column's name after @", s, this.i, true, tok); raw.ok = false; }
            else if (this.o.columns) {
                const known = resolve(name, this.o.columns);
                if (known === undefined) { this.bad(`No ${this.o.inputs ? 'variable' : 'column'} called ${name}`, s, this.i, true, tok); raw.ok = false; }
                else raw.name = known;
            }
            return raw;
        }
        if (c === "'") {
            this.i++;
            let v = '';
            let closed = false;
            while (this.i < n) {
                if (text[this.i] === "'") {
                    // (a quote written twice is one quote in the text)
                    if (text[this.i + 1] === "'") { v += "'"; this.i += 2; continue; }
                    closed = true;
                    this.i++;
                    break;
                }
                v += text[this.i++];
            }
            const tok = this.tok('text', s, this.i);
            if (!closed) this.bad("Close the text with a '", s, this.i, true, tok);
            return { kind: 'text', start: s, end: this.i, text: text.slice(s, this.i), value: v, ok: closed, tok };
        }
        const m = WORD_RE.exec(text.slice(s));
        if (!m) return null;
        this.i += m[0].length;
        if (NUMBER_RE.test(m[0])) {
            const tok = this.tok('number', s, this.i);
            return { kind: 'number', start: s, end: this.i, text: m[0], value: Number(m[0]), ok: true, tok };
        }
        return { kind: 'word', start: s, end: this.i, text: m[0], ok: true };
    }

    bracket(): Raw {
        const s = this.i;
        const open = this.tok('mark', s, s + 1);
        this.i++;
        const nested = this.depth > 0;
        const before = this.problems.length;
        if (nested) this.bad("Brackets can't go inside brackets. Make the inner sum a calculated column.", s, s + 1, false, open);
        this.depth++;
        const sub = this.chain(false);
        this.depth--;
        this.ws();
        let closed = false;
        if (this.text[this.i] === ')') { this.tok('mark', this.i, this.i + 1); this.i++; closed = true; }
        if (!closed) this.bad('Close the bracket with )', s, this.i, true, open);
        else if (sub.empty) this.bad('Nothing to work out inside the brackets', s, this.i);
        return {
            kind: 'bracket', start: s, end: this.i, text: this.text.slice(s, this.i),
            ok: this.problems.length === before && !!sub.chain, chain: sub.chain
        };
    }

    /** What is left up to the next | (or the bracket's end), marked as a mistake. */
    junk(message: string): void {
        const s = this.i;
        while (this.i < this.n && this.text[this.i] !== '|' && !(this.depth > 0 && this.text[this.i] === ')')) this.i++;
        if (this.i === s) this.i++;
        this.bad(message, s, this.i, false, this.tok('error', s, this.i));
    }

    /** A value as an operand (a column, a bracket, text, a number); a bare word is a mistake. */
    operand(raw: Raw): Operand | null {
        if (raw.kind === 'word' && this.o.inputs) return this.input(raw);
        if (raw.kind === 'word') {
            this.bad("Put @ before a column's name, or single quotes round text", raw.start, raw.end, false, this.tok('error', raw.start, raw.end));
            return null;
        }
        if (!raw.ok) return null;
        const at = { start: raw.start, end: raw.end };
        switch (raw.kind) {
            case 'column': return { kind: 'column', name: raw.name!, ...at };
            case 'text': return { kind: 'text', value: String(raw.value), ...at };
            case 'number': return { kind: 'number', value: Number(raw.value), ...at };
            case 'bracket': return { kind: 'bracket', chain: raw.chain!, ...at };
        }
    }

    /** A bare name in a template's step: an input it declares (`description`, `weight:number`). */
    input(raw: Raw): Operand | null {
        const name = raw.text;
        const tok = this.tok('input', raw.start, raw.end);
        let type: InputType = 'string';
        // (`:type` straight after the name)
        if (this.text[this.i] === ':') {
            const m = /^:([A-Za-z]*)/.exec(this.text.slice(this.i))!;
            const colon = this.i;
            this.tok('mark', colon, colon + 1);
            this.i += m[0].length;
            const t = this.tok('name', colon + 1, this.i);
            const want = m[1].toLowerCase() as InputType;
            if (!(INPUT_TYPES as readonly string[]).includes(want)) {
                const typing = this.i >= this.n && INPUT_TYPES.some(x => x.startsWith(want));
                this.bad(`An input's type is one of: ${INPUT_TYPES.join(', ')}`, colon + 1, this.i, typing, t);
                return null;
            }
            type = want;
            tok.end = this.i;
            tok.text = this.text.slice(raw.start, this.i);
        }
        if (this.o.columns && resolve(name, this.o.columns) !== undefined) {
            this.bad(`${name} is already a variable: write @${name}`, raw.start, raw.end, false, tok);
            return null;
        }
        return { kind: 'column', name, input: { type }, start: raw.start, end: this.i };
    }

    /** A chain: its start, then `| step` after `| step`. The top's, or a bracket's (worked out first). */
    chain(top: boolean): { chain?: FormulaChain; empty: boolean } {
        const self = top && !!this.o.self;
        const valueStart = !top || !!this.o.valueStart;
        const startWords = self ? 'Start with a function, or @ for a column' : 'Start with a column: type @ to pick one';
        let start: ChainStart | undefined;
        const steps: FormulaStep[] = [];
        const flags: string[] = [];
        let broken = false;
        this.stepNo.push(-1);
        this.ws();
        this.note('start');
        let empty = false;
        let firstStep: Raw | null = null;
        if (this.atEnd()) {
            empty = true;
            if (self) start = { kind: 'self' };
            else if (top) this.bad(startWords, this.i, this.i, true);
        } else if (self && this.text[this.i] === '|') {
            start = { kind: 'self' };
        } else {
            const raw = this.value();
            if (!raw) {
                // (a ")" with nothing before it: the steps loop says so)
                if (self) start = { kind: 'self' };
            } else if (raw.kind === 'word' && self && this.o.inputs && this.o.inputStart && !formulaFunction(raw.text) && !OLD_SPELLINGS[raw.text.toLowerCase()]
                && !(this.o.flags ?? []).some(f => f.toLowerCase() === raw.text.toLowerCase())) {
                // (an FX: value may start from an input it declares)
                const op = this.input(raw);
                if (op) start = op;
            } else if (raw.kind === 'word' && self) {
                start = { kind: 'self' };
                firstStep = raw;
            } else if (raw.kind === 'word' && this.o.inputs && !top) {
                // (a bracket in a template's step may start from an input)
                const op = this.input(raw);
                if (op) start = op;
            } else if (raw.kind === 'word') {
                this.bad(startWords, raw.start, raw.end, false, this.tok('error', raw.start, raw.end));
            } else if ((raw.kind === 'text' || raw.kind === 'number') && !valueStart) {
                this.bad(startWords, raw.start, raw.end, false, raw.tok);
            } else {
                const op = this.operand(raw);
                if (op) start = op;
            }
        }
        broken = !start;
        const take = (r: { step: FormulaStep | null; flag?: true }, span: Span, fnName: string | null) => {
            const ok = !!r.step || !!r.flag;
            if (top) this.steps.push({ ...span, fn: fnName, ok });
            if (!ok) broken = true;
            if (r.step && !broken) steps.push(r.step);
        };
        if (firstStep) {
            this.stepNo[this.stepNo.length - 1] = 0;
            const s = firstStep.start;
            const r = this.step(firstStep, flags, top);
            take(r, { start: s, end: Math.max(this.i, s) }, r.fn);
        }
        for (;;) {
            this.ws();
            this.note('next');
            if (this.atEnd()) break;
            if (this.text[this.i] !== '|') {
                this.junk(this.text[this.i] === ')' ? 'Nothing opens this bracket' : 'Put | before the next function');
                broken = true;
                continue;
            }
            const ps = this.i;
            this.tok('mark', ps, ps + 1);
            this.i++;
            this.stepNo[this.stepNo.length - 1]++;
            this.ws();
            this.note('function');
            if (this.atEnd() || this.text[this.i] === '|') {
                this.bad('A function name goes after |', ps, ps + 1, this.i >= this.n);
                take({ step: null }, { start: ps, end: ps + 1 }, null);
                continue;
            }
            const raw = this.value();
            if (!raw) {
                this.junk('A function name goes after |');
                take({ step: null }, { start: ps, end: this.i }, null);
                continue;
            }
            const r = this.step(raw, flags, top);
            take(r, { start: ps, end: Math.max(this.i, raw.end) }, r.fn);
        }
        this.stepNo.pop();
        const chain = start ? { start, steps, ...(this.o.flags && top ? { flags } : {}) } : undefined;
        return { chain, empty };
    }

    /** One step from its name (already read) to its last value. */
    step(name: Raw, flags: string[], top: boolean): { step: FormulaStep | null; fn: string | null; flag?: true } {
        const before = this.problems.length;
        if (name.kind !== 'word') {
            const msg = name.kind === 'bracket' ? 'A function goes after |. Brackets go inside one: | divide:(…)'
                : name.kind === 'column' ? `A function goes after |. A column goes inside one: | add:@${name.name ?? ''}`
                    : 'A function name goes after |';
            this.bad(msg, name.start, name.end, false, name.tok);
            this.skipArgs();
            return { step: null, fn: null };
        }
        const word = name.text;
        const lower = word.toLowerCase();
        const flag = top ? this.o.flags?.find(f => f.toLowerCase() === lower) : undefined;
        if (flag !== undefined) {
            const t = this.tok('name', name.start, name.end);
            if (this.peekColon()) { this.bad(`${flag} takes no values`, name.start, name.end, false, t); this.skipArgs(); return { step: null, fn: flag }; }
            flags.push(flag);
            // (a flag is not a step: it changes nothing in the chain)
            return { step: null, fn: flag, flag: true };
        }
        const fnTok = this.tok('function', name.start, name.end);
        const f = formulaFunction(word);
        const old = OLD_SPELLINGS[lower];
        if (!f && !old) {
            this.bad(`No function called ${word}`, name.start, name.end, name.end >= this.n, fnTok);
            this.skipArgs();
            return { step: null, fn: null };
        }
        // (a template's step: Read number and Read date describe the file, so they stay on Map, with the mapping: #30)
        if (f?.mapOnly && !this.o.readFile) this.bad(this.o.inputs ? `${f.name} reads a file: use it on Run Batch's Map` : `${f.label} is only in Run Batch's Map`, name.start, name.end, false, fnTok);
        if (flags.length) this.bad(`Flags go last: put ${word} before ${flags[0]}`, name.start, name.end, false, fnTok);
        const specs = f ? f.args : old!.args;
        const fnName = f ? f.name : lower;
        const got: (Raw | Operand | JoinPart | IfTest | string | number | null)[] = [];
        const keys: LookupKey[] = [];
        // The colon can be left out when typing (join '-' '11'): a space after the name of a function that takes values
        // starts them just the same, and `tidy` is the text with the colon written, which is what is kept (James,
        // 2026-12-11: "you can just type join space blah blah blah and then once we save it it adds the colon")
        const colon = this.peekColon();
        const gap = this.i;
        const spaced = !colon && specs.length > 0 && gap < this.n && /\s/.test(this.text[gap]);
        if (colon || spaced) {
            this.ws();
            if (colon) { this.tok('mark', this.i, this.i + 1); this.i++; }
            const valuesFrom = this.i;
            const c = this.text[valuesFrom];
            if (spaced && valuesFrom < this.n && c !== '|' && !(this.depth > 0 && c === ')')) this.implied.push({ start: gap, end: valuesFrom });
            for (let k = 0; ; k++) {
                this.ws();
                this.note('value', { fn: f, fnName, arg: k, table: typeof got[0] === 'string' && (f?.name === 'lookup' || f?.name === 'list') ? got[0] : undefined });
                if (this.atEnd() || this.text[this.i] === '|' || this.text[this.i] === ':') break;
                // (list's values, in single quotes: all of them, as its one value)
                if (fnName === 'list' && k === 0 && this.text[this.i] === "'") {
                    const values = this.listValues();
                    if (values === null) break;
                    got.push({ kind: 'text', start: 0, end: 0, text: '', ok: true, value: JSON.stringify(values) } as Raw);
                    break;
                }
                // (lookup's keys, `column=value`, as many as it needs; the column it gives back is last, on its own)
                if (fnName === 'lookup' && k >= 1 && LOOKUP_KEY_RE.test(this.text.slice(this.i))) {
                    const at = this.i;
                    const key = this.lookupKey(specs[1], f, got);
                    if (key && k === 2 && !keys.length) this.bad(`Write every key as column=value: ${formatName(String(got[1]))}=@ ${this.text.slice(at, this.i)}`, at, this.i);
                    else if (key && k > 2) this.bad('The column it gives back goes last, after every key', at, this.i);
                    if (!key) { got.push(null); break; }
                    keys.push(key);
                    if (k === 1) got.push(key.column); else k--;
                    continue;
                }
                // (a field where the table's column goes, `@orderType=` or `@orderType`: the column is first, James 2026-12-24)
                const turned = fnName === 'lookup' && k >= 1 ? /^@([\w.]+)\s*(?:=\s*(?:"[^"]*"|[^\s|=)]*))?/.exec(this.text.slice(this.i)) : null;
                if (turned) {
                    const at = this.i;
                    this.i += turned[0].trimEnd().length;
                    this.bad(`The table's column goes first: column=@${turned[1]}`, at, this.i, false, this.tok('error', at, this.i));
                    got.push(null);
                    break;
                }
                const spec = formulaArgAt({ args: specs }, k);
                if (!spec) {
                    const s = this.i;
                    const raw = this.value();
                    if (!raw) break;
                    // (a bare word after all its values: the next function, its | left out, as after list's values)
                    if (raw.kind === 'word') { this.i = s; break; }
                    const count = specs.length;
                    this.bad(count ? `${fnName} takes ${count} ${count === 1 ? 'value' : 'values'}` : `${fnName} takes no values`, s, this.i, false, raw.tok ?? this.tok('error', s, this.i));
                    continue;
                }
                // (`@` alone among join's values: the value so far)
                if (spec.many && this.text[this.i] === '@' && (this.i + 1 >= this.n || /[\s|),]/.test(this.text[this.i + 1]))) {
                    this.tok('column', this.i, this.i + 1);
                    got.push({ kind: 'self', start: this.i, end: this.i + 1 });
                    this.i++;
                    continue;
                }
                const v = this.arg(spec, k, f, fnName, got);
                if (v === undefined) break;
                got.push(v);
            }
        }
        // (a value left out that it needs)
        const missing = specs.findIndex((a, k) => !a.optional && got[k] === undefined);
        if (missing >= 0 && this.problems.length === before) {
            const a = specs[missing];
            this.bad(`${fnName} needs its ${a.label}: ${a.what}`, name.start, this.lastEnd(name.end), this.i >= this.n);
        }
        // (join says where the value so far goes: `@` alone, never assumed. James, 2026-12-11: "I think we should be
        // explicit … force them to do an at to bring that current value in")
        if (fnName === 'join' && got.length > 0 && this.problems.length === before && !got.some(v => !!v && typeof v === 'object' && 'kind' in v && v.kind === 'self')) {
            const from = this.text.slice(name.end, this.lastEnd(name.end)).replace(/^\s*:?\s*/, '');
            this.bad(`join needs @ for the value so far. In front: join:@ ${from}   On the end: join:${from} @`, name.start, this.lastEnd(name.end), false);
        }
        // (list on a table of more than one column: which one, said)
        if (fnName === 'list' && typeof got[0] === 'string' && got[1] === undefined && this.problems.length === before) {
            const t = this.o.tables?.find(x => x.name === got[0]);
            if (t && t.columns.length > 1) this.bad(`${t.name} has ${t.columns.length} columns: name one, list:${formatName(t.name)} ${formatName(t.columns[0])}`, name.start, this.lastEnd(name.end), this.i >= this.n);
        }
        const text = this.text.slice(name.start, this.lastEnd(name.end));
        if (this.problems.length !== before) return { step: null, fn: fnName };
        const at = { start: name.start, end: name.start + text.length, text };
        // (Query reads one value from its own column; the engine has no lookup on several)
        if (keys.length && !this.o.inputs && !isSwap(keys)) {
            this.bad(`Here a lookup finds the value so far: lookup:${formatName(String(got[0]))} ${formatName(keys[0].column)}=@ ${formatName(String(got[2]))}. Other fields as keys are for a template`, at.start, at.end);
            return { step: null, fn: fnName };
        }
        const built = this.build(fnName, got, at);
        const step: FormulaStep = keys.length && built.fn === 'lookup' ? { ...built, keys } : built;
        if (old) this.olds.push({ start: name.start, end: at.end, message: `${word} is written ${old.now} now`, now: formatStep(step) });
        return { step, fn: fnName };
    }

    /** list's values: 'EA' 'SET' 'BOX' (a space inside quotes is fine), up to the next | . Null when one is unfinished or not text. */
    listValues(): string[] | null {
        const values: string[] = [];
        for (;;) {
            this.ws();
            if (this.atEnd() || this.text[this.i] === '|') return values;
            const at = this.i;
            const raw = this.value();
            if (!raw) return values;
            // (a bare word after the values is the next function being typed with its | left out, `'KG' join`: the
            // values end there, so the list at the cursor finds it and writes the | . James, 2026-12-11: "i start
            // typing join, does not show join")
            if (raw.kind === 'word' && values.length) { this.i = at; return values; }
            if (raw.kind !== 'text') {
                this.bad("list's values go in single quotes: list:'EA' 'SET'", raw.start, raw.end, false, raw.tok ?? this.tok('error', raw.start, raw.end));
                return null;
            }
            if (!raw.ok) return null;
            values.push(String(raw.value));
        }
    }

    /** The end of the last token read (the step's text runs to it, not into the spaces after). */
    lastEnd(least: number): number {
        let e = least;
        for (const t of this.tokens) if (t.end <= this.i && t.end > e) e = t.end;
        return e;
    }

    /** A `:` next (spaces before it allowed); the position is left before it. */
    peekColon(): boolean {
        let j = this.i;
        while (j < this.n && /\s/.test(this.text[j])) j++;
        if (this.text[j] === ':') { this.i = j; return true; }
        return false;
    }

    /** After a name that isn't a function: its values are passed over (they still get colours). */
    skipArgs(): void {
        if (!this.peekColon()) return;
        this.tok('mark', this.i, this.i + 1);
        this.i++;
        for (;;) {
            this.ws();
            if (this.atEnd() || this.text[this.i] === '|' || this.text[this.i] === ':') return;
            const raw = this.value();
            if (!raw) return;
            if (raw.kind === 'word') this.tok('name', raw.start, raw.end);
        }
    }

    /** One of a function's values, by what it takes. Undefined: nothing to read here. Null: read, but wrong. */
    arg(spec: FormulaArg, k: number, f: FormulaFunction | undefined, fnName: string, got: unknown[]): Operand | IfTest | string | number | null | undefined {
        switch (spec.kind) {
            case 'test': return this.test(f, fnName, k);
            case 'operand': {
                const raw = this.value();
                if (!raw) return undefined;
                return this.operand(raw);
            }
            case 'text': {
                const raw = this.value();
                if (!raw) return undefined;
                if (raw.kind === 'text') return raw.ok ? String(raw.value) : null;
                if (raw.kind === 'number') return raw.text;
                const msg = raw.kind === 'word' ? `Text goes in single quotes: '${raw.text}'`
                    : raw.kind === 'column' ? `${spec.label} is text, in single quotes`
                        : `${spec.label} can't be worked out in brackets: it is text`;
                this.bad(msg, raw.start, raw.end, false, raw.tok ?? this.tok('error', raw.start, raw.end));
                return null;
            }
            case 'count': case 'places': {
                const raw = this.value();
                if (!raw) return undefined;
                const least = spec.kind === 'count' ? 1 : 0;
                if (raw.kind === 'number') {
                    const v = Number(raw.value);
                    if (Number.isInteger(v) && v >= least) return v;
                    this.bad(`${spec.label} is a whole number, ${least} or more`, raw.start, raw.end, false, raw.tok);
                    return null;
                }
                const msg = raw.kind === 'bracket' ? `${spec.label} can't be worked out in brackets: it is a number` : `${spec.label} is a number`;
                this.bad(msg, raw.start, raw.end, false, raw.tok ?? this.tok('error', raw.start, raw.end));
                return null;
            }
            case 'fill': {
                // pad's fill: one character, bare (`x`, `0`) or in quotes (`' '` for a space)
                const raw = this.value();
                if (!raw) return undefined;
                const t = raw.kind === 'text' ? (raw.ok ? String(raw.value) : null)
                    : raw.kind === 'word' || raw.kind === 'number' ? raw.text : null;
                if (t !== null && Array.from(t).length === 1) return t;
                this.bad("Fill is one character: pad:5 0, pad:5 x, or pad:5 ' ' for a space", raw.start, raw.end, false, raw.tok ?? this.tok('error', raw.start, raw.end));
                return null;
            }
            case 'choice': {
                const raw = this.value();
                if (!raw) return undefined;
                const opts = spec.options ?? [];
                const w = raw.text.toLowerCase();
                const hit = raw.kind === 'word' || raw.kind === 'number' ? opts.find(o => o.typed === w || o.id === w) : undefined;
                const tok = raw.tok ?? this.tok('name', raw.start, raw.end);
                if (hit) { tok.kind = 'name'; return hit.id; }
                const typing = raw.kind === 'word' && opts.some(o => o.typed.startsWith(w));
                this.bad(`${spec.label} is one of: ${opts.map(o => o.typed).join(', ')}`, raw.start, raw.end, typing, tok);
                return null;
            }
            case 'table': case 'from': case 'to': return this.lookupName(spec, got);
        }
    }

    /** One of lookup's keys: `tms=@` (the value so far), `store=@store`, `type='RETAIL'`. Null when it is wrong. */
    lookupKey(spec: FormulaArg, f: FormulaFunction | undefined, got: unknown[]): LookupKey | null {
        this.keyName = true;
        const column = this.lookupName(spec, got);
        this.keyName = false;
        this.ws();
        const s = this.i;
        this.tok('test', s, s + 1);
        this.i++;
        this.ws();
        this.note('value', { fn: f, fnName: 'lookup', arg: 1, afterTest: true, table: typeof got[0] === 'string' ? got[0] : undefined });
        if (this.atEnd() || this.text[this.i] === '|') {
            this.bad("Put a value after =: @ for the value here, @field, a number or 'text'", s, s + 1, true);
            return null;
        }
        let value: JoinPart | null = null;
        if (this.text[this.i] === '@' && (this.i + 1 >= this.n || /[\s|),]/.test(this.text[this.i + 1]))) {
            this.tok('column', this.i, this.i + 1);
            value = { kind: 'self', start: this.i, end: this.i + 1 };
            this.i++;
        } else {
            const raw = this.value();
            value = raw ? this.operand(raw) : null;
        }
        return typeof column === 'string' && value ? { column, value } : null;
    }
    /** Reading one of lookup's keys: its column's name ends at the `=`. */
    private keyName = false;

    /** lookup's table, or one of its columns: a bare word, or a name with spaces in double quotes. */
    lookupName(spec: FormulaArg, got: unknown[]): string | null | undefined {
        const { text } = this;
        const s = this.i;
        let name: string;
        let closed = true;
        if (text[s] === '"') {
            const close = text.indexOf('"', s + 1);
            closed = close >= 0;
            name = text.slice(s + 1, closed ? close : this.n);
            this.i = closed ? close + 1 : this.n;
        } else if (text[s] === "'" || text[s] === '@' || text[s] === '(') {
            const raw = this.value();
            if (!raw) return undefined;
            const what = spec.kind === 'table' ? "A lookup table's name" : "A lookup table's column";
            const written = raw.kind === 'text' ? String(raw.value) : raw.name ?? raw.text;
            // (a name with a space is the one that needs quotes, and they are double)
            this.bad(/\s/.test(written) && raw.kind === 'text' ? `A name with a space goes in double quotes: "${written}"` : `${what} is written as it is, with no quotes or @: ${written}`, raw.start, raw.end, false, raw.tok ?? this.tok('error', raw.start, raw.end));
            return null;
        } else {
            const m = (this.keyName ? KEY_NAME_RE : NAME_RE).exec(text.slice(s));
            if (!m) return undefined;
            name = m[0];
            this.i += name.length;
        }
        const tok = this.tok('name', s, this.i);
        if (!closed) { this.bad('Close the name with "', s, this.i, true, tok); return null; }
        const tables = this.o.tables;
        if (!tables) return name;
        if (spec.kind === 'table') {
            const found = resolve(name, tables.map(t => t.name));
            if (found !== undefined) return found;
            const names = tables.map(t => t.name);
            const typing = names.some(x => x.toLowerCase().startsWith(name.toLowerCase()));
            this.bad(names.length ? `No lookup table called ${name}. There are: ${names.join(', ')}` : `No lookup table called ${name}. There are none yet: make one in Lookup Tables`, s, this.i, typing, tok);
            return null;
        }
        const tableName = typeof got[0] === 'string' ? got[0] : undefined;
        const table = tables.find(t => t.name === tableName);
        if (!table) return name;
        const found = resolve(name, table.columns);
        if (found !== undefined) return found;
        const typing = table.columns.some(x => x.toLowerCase().startsWith(name.toLowerCase()));
        this.bad(`${table.name} has no column called ${name}. It has: ${table.columns.join(', ')}`, s, this.i, typing, tok);
        return null;
    }

    /** if's test: `blank`, `!blank`, or a comparison then a value (with no comparison, `=`). */
    test(f: FormulaFunction | undefined, fnName: string, k: number): IfTest | null | undefined {
        // (a column first, then a comparison: that column is compared, not the value so far: `if:@picked=@ordered`)
        let left: Operand | undefined;
        if (LEFT_OF_TEST_RE.test(this.text.slice(this.i))) {
            this.leftOfTest = true;
            const raw = this.value();
            this.leftOfTest = false;
            if (!raw) return undefined;
            const operand = this.operand(raw);
            if (!operand) return null;
            left = operand;
            this.ws();
        }
        const rest = this.text.slice(this.i);
        const s = this.i;
        const kw = TEST_WORD_RE.exec(rest);
        if (kw) {
            this.tok('test', s, s + kw[0].length);
            this.i += kw[0].length;
            return { op: kw[0].toLowerCase() as 'blank' | '!blank' };
        }
        const m = OP_RE.exec(rest);
        let op: CompareOp = '=';
        if (m) {
            this.tok('test', s, s + m[0].length);
            this.i += m[0].length;
            op = m[0] as CompareOp;
            this.ws();
            this.note('value', { fn: f, fnName, arg: k, afterTest: true });
            if (this.atEnd() || this.text[this.i] === '|') {
                this.bad(`Put a value after ${op}: @ for a column, a number, 'text' or a (bracket)`, s, s + m[0].length, true);
                return null;
            }
        }
        const raw = this.value();
        if (!raw) return undefined;
        if (!m && raw.kind === 'word') {
            // (a test word still being typed: "bla", "!")
            const w = raw.text.toLowerCase();
            if (raw.end >= this.n && IF_TESTS.some(t => t.op.startsWith(w))) {
                this.bad('Finish the test: blank, !blank, or a comparison', raw.start, raw.end, true, this.tok('test', raw.start, raw.end));
                return null;
            }
        }
        const value = this.operand(raw);
        return value ? { op, value, ...(left ? { left } : {}) } : null;
    }
    /** Reading the left of if's test: a name ends at a comparison. */
    private leftOfTest = false;

    /** The step, from the values read. */
    build(fn: string, got: (Raw | Operand | JoinPart | IfTest | string | number | null)[], at: Span & { text: string }): FormulaStep {
        const g = (k: number) => got[k];
        const op = (k: number) => got[k] as Operand;
        switch (fn) {
            case 'first': case 'last': return { fn, n: g(0) as number, ...at };
            case 'pad': return { fn, width: g(0) as number, fill: (g(1) as string | undefined) ?? '0', ...at };
            case 'replace': return { fn, from: g(0) as string, to: (g(1) as string | undefined) ?? '', ...at };
            case 'join': return { fn, parts: got.filter((v): v is JoinPart => !!v && typeof v === 'object' && 'kind' in v), ...at };
            case 'add': case 'subtract': case 'multiply': case 'divide': case 'pctfrom': return { fn, other: op(0), ...at };
            case 'round': return { fn, places: g(0) as number, ...at };
            case 'if': return { fn, test: g(0) as IfTest, then: op(1), ...(got[2] ? { otherwise: op(2) } : {}), ...at };
            case 'ifblank': return { fn: 'if', test: { op: 'blank' }, then: op(0), old: 'ifblank', ...at };
            case 'lookup': return { fn, table: g(0) as string, from: g(1) as string, to: g(2) as string, ...at };
            case 'list': {
                const first = g(0) as Raw | string;
                if (first && typeof first === 'object') return { fn, values: JSON.parse(String(first.value)) as string[], ...at };
                return { fn, table: first as string, ...(g(1) !== undefined ? { column: g(1) as string } : {}), ...at };
            }
            case 'readnum': return { fn, as: g(0) as ReadNumberAs, ...at };
            case 'readdate': return { fn, as: g(0) as ReadDateAs, ...at };
            default: return { fn: fn as PlainFn, ...at };
        }
    }

    result(): ParseResult {
        const top = this.chain(true);
        // (a word still being typed at the end is a hint, not a mistake)
        const typing = this.problems.filter(p => p.typing);
        for (const p of typing) {
            if (p.tok && p.tok.error === p.message) {
                p.tok.kind = p.tok.as ?? p.tok.kind;
                delete p.tok.as;
                delete p.tok.error;
                p.tok.incomplete = true;
            }
        }
        const problems = this.problems.filter(p => !p.typing).map(({ message, start, end }) => ({ message, start, end }));
        const incomplete = typing.length ? { message: typing[0].message, start: typing[0].start, end: typing[0].end } : undefined;
        this.tokens.sort((a, b) => a.start - b.start || a.end - b.end);
        return {
            ok: !problems.length && !incomplete && !!top.chain,
            ...(this.implied.length ? { tidy: this.implied.slice().sort((x, y) => y.start - x.start).reduce((t, g) => `${t.slice(0, g.start)}:${t.slice(g.end)}`, this.text) } : {}),
            chain: top.chain,
            tokens: this.tokens,
            problems,
            ...(incomplete ? { incomplete } : {}),
            steps: this.steps,
            oldSpellings: this.olds
        };
    }
}

/**
 * Read a formula. Never throws: a formula that doesn't read gives its problems, and the chain as far
 * as it reads.
 */
export function parseFormula(text: string, options: ParseOptions = {}): ParseResult {
    return new Parser(text, options).result();
}

/**
 * The steps part of a template's placeholder (`{{name:type extras | steps | flags}}`): the text after
 * the type's extras, with or without its first `|`. It starts from the variable's own value (`self`);
 * `@x` names another variable; the caller gives the flags it reads (`opt`, `null`, `asString`, `noTrim`).
 */
export function parseSteps(text: string, options: Omit<ParseOptions, 'self'> = {}): ParseResult {
    return parseFormula(text, { ...options, self: true });
}

/** The top-level step the position is in (its | to its last value), or -1. */
export function stepAt(result: ParseResult, pos: number): number {
    return result.steps.findIndex(s => pos >= s.start && pos <= s.end);
}

/**
 * What the cursor is on: the start, a function's name, one of its values (which, and what can go
 * there), or after a finished step. For the hint under the cursor and the list it opens.
 */
export function formulaCursor(text: string, pos: number, options: ParseOptions = {}): FormulaCursor {
    const p = new Parser(text.slice(0, pos), options);
    p.result();
    const notes = p.notes;
    const last = p.tokens.filter(t => t.kind !== 'mark').reduce<FormulaToken | undefined>((a, t) => (!a || t.end > a.end ? t : a), undefined);
    // (a comparison is a word of its own: after `>=` the cursor is on what it compares with)
    const typingWord = !!last && last.end === pos && !/[\s,|:()]/.test(text[pos - 1] ?? '') && !(last.kind === 'test' && OP_RE.test(last.text));
    let note = notes[notes.length - 1];
    if (typingWord) {
        const before = notes.filter(x => x.at <= last!.start);
        note = before[before.length - 1] ?? note;
    }
    const word = typingWord ? text.slice(note.at, pos) : '';
    const from = typingWord ? note.at : pos;
    const inText = typingWord && last!.kind === 'text' && !!last!.incomplete;
    const inBracket = note.depth > 0;
    const base = { step: note.step, inBracket, word, from, inText };
    if (note.place === 'start') {
        const accepts: CursorAccepts[] = ['column'];
        if (inBracket || options.valueStart) accepts.push('number', 'text');
        if (!inBracket) accepts.push('bracket');
        if (options.self && !inBracket) accepts.push('function');
        return { place: 'start', ...base, accepts, hint: options.self && !inBracket ? 'a function, or @ for a column' : 'the start: type @ to pick a column' };
    }
    if (note.place === 'function') return { place: 'function', ...base, accepts: ['function'], hint: 'a function: type any word for it to find one' };
    if (note.place === 'next') return { place: 'next', ...base, accepts: ['pipe'], hint: '| then the next function' };
    const f = note.fn;
    const spec = formulaArgAt(f, note.arg ?? 0) ?? OLD_SPELLINGS[note.fnName ?? '']?.args[note.arg ?? 0];
    if (!spec) {
        return { place: 'value', ...base, fn: f, arg: note.arg, accepts: ['pipe'], hint: `${note.fnName ?? 'This function'} takes no more values: | for the next function` };
    }
    const operandAccepts: CursorAccepts[] = inBracket ? ['column', 'number', 'text'] : ['column', 'number', 'text', 'bracket'];
    const accepts: CursorAccepts[] =
        spec.kind === 'operand' ? operandAccepts
            : spec.kind === 'text' ? ['text']
                : spec.kind === 'count' || spec.kind === 'places' ? ['number']
                    : spec.kind === 'fill' ? ['text', 'number']
                    : spec.kind === 'choice' ? ['choice']
                        : spec.kind === 'test' ? (note.afterTest ? operandAccepts : ['test'])
                            : spec.kind === 'table' ? ['table'] : note.afterTest ? operandAccepts : ['tableColumn'];
    return {
        place: 'value', ...base, fn: f, arg: note.arg, argSpec: spec,
        ...(note.afterTest ? { afterTest: true } : {}),
        ...(note.table ? { table: note.table } : {}),
        accepts,
        hint: `${spec.label}: ${note.afterTest ? "@ for a column, a number, 'text' or a (bracket)" : spec.what}`
    };
}

/* ---------- Writing a formula ---------- */

/** A column as written: `@sku`, or `@"lot number"` when its name has a space or a mark in it. */
export function formatColumn(name: string): string {
    return NAME_RE.test(name) && NAME_RE.exec(name)![0] === name ? `@${name}` : `@"${name}"`;
}

/** Text in single quotes, a quote inside written twice. */
export function formatText(value: string): string {
    return `'${value.replace(/'/g, "''")}'`;
}

/** A lookup table's or column's name: bare, or in double quotes when it has a space or a mark. */
export function formatName(name: string): string {
    return NAME_RE.test(name) && NAME_RE.exec(name)![0] === name && !name.includes('=') ? name : `"${name}"`;
}

export function formatOperand(o: Operand): string {
    switch (o.kind) {
        case 'column': return o.input ? o.name + (o.input.type === 'string' ? '' : `:${o.input.type}`) : formatColumn(o.name);
        case 'text': return formatText(o.value);
        case 'number': return String(o.value);
        case 'bracket': return `(${formatChain(o.chain)})`;
    }
}

function formatTest(t: IfTest): string {
    return 'value' in t ? `${t.left ? formatOperand(t.left) : ''}${t.op}${formatOperand(t.value)}` : t.op;
}

/** A step as it is written now (an old spelling in its new form). */
export function formatStep(s: FormulaStep): string {
    const w = (...args: string[]) => `${s.fn}:${args.join(' ')}`;
    switch (s.fn) {
        case 'first': case 'last': return w(String(s.n));
        case 'pad': return s.fill === '0' ? w(String(s.width)) : w(String(s.width), s.fill === ' ' || s.fill === "'" ? formatText(s.fill) : s.fill);
        case 'replace': return w(formatText(s.from), formatText(s.to));
        case 'join': return w(...s.parts.map(p => (p.kind === 'self' ? '@' : formatOperand(p))));
        case 'add': case 'subtract': case 'multiply': case 'divide': case 'pctfrom': return w(formatOperand(s.other));
        case 'round': return w(String(s.places));
        case 'if': return w(formatTest(s.test), formatOperand(s.then), ...(s.otherwise ? [formatOperand(s.otherwise)] : []));
        case 'lookup': return s.keys && s.keys.length
            ? w(formatName(s.table), ...s.keys.map(k => `${formatName(k.column)}=${k.value.kind === 'self' ? '@' : formatOperand(k.value)}`), formatName(s.to))
            : w(formatName(s.table), formatName(s.from), formatName(s.to));
        case 'list': return s.values ? w(...s.values.map(formatText)) : w(formatName(s.table ?? ''), ...(s.column ? [formatName(s.column)] : []));
        case 'readnum': return w(READ_NUMBER_OPTIONS.find(o => o.id === s.as)?.typed ?? s.as);
        case 'readdate': return w(READ_DATE_OPTIONS.find(o => o.id === s.as)?.typed ?? s.as);
        default: return s.fn;
    }
}

/** Does a lookup only swap the value it is given (`lookup:uom tms wms`, `lookup:uom tms=@ wms`)? Else it is filled from other fields. */
export function isSwap(keys: readonly LookupKey[] | undefined): boolean {
    return !keys || !keys.length || (keys.length === 1 && keys[0].value.kind === 'self');
}

/** A chain as it is written: `@sku | trim | first:10`; a chain from its own value leaves its start out. */
export function formatChain(c: FormulaChain): string {
    const parts = c.steps.map(formatStep).concat(c.flags ?? []);
    if (c.start.kind === 'self') return parts.join(' | ');
    return [formatOperand(c.start), ...parts].join(' | ');
}
