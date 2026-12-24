// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Every function a formula can use (dobermann#30): its typed name, its group, what it does in plain
 * words, what it takes and gives, how it is typed, an example, the values it takes, and the other
 * words people search for it by. The builder's list of functions, the hint at the cursor and the
 * parser all read this one list, so a function is described once.
 *
 * The descriptions and search words come from the agreed mock-up (design/mocks/function-builder.html).
 */
import type { ReadDateAs, ReadNumberAs } from '../column-functions/column-functions';

/** The groups, in the order the list shows them. */
export const FORMULA_GROUPS = ['Text', 'Numbers', 'Conditions', 'Lookup', 'Reading a file'] as const;
export type FormulaGroup = typeof FORMULA_GROUPS[number];

/**
 * What a function's value can be:
 * - `operand`: another column (`@col`), a bracket, a number or 'text' (add's value, join's With, if's Then);
 * - `text`: text in single quotes only (replace's two values, join's Between);
 * - `count`: a whole number, 1 or more (first, last); `places`: a whole number, 0 or more (round);
 * - `choice`: one of `options`, a bare word (readnum, readdate);
 * - `test`: if's test (`blank`, `!blank`, or a comparison then a value);
 * - `table`, `from`, `to`: lookup's table and its two columns, bare words.
 */
export type FormulaArgKind = 'operand' | 'text' | 'count' | 'places' | 'fill' | 'choice' | 'test' | 'table' | 'from' | 'to';

export interface FormulaArgOption {
    /** As typed: `dd/mm/yyyy`. */
    typed: string;
    /** As saved by the step it came from (column-functions.ts ReadDateAs / ReadNumberAs). */
    id: string;
    label: string;
}

export interface FormulaArg {
    key: string;
    /** Its name in the hint: "Count", "Then". */
    label: string;
    kind: FormulaArgKind;
    /** Can be left out (if's Otherwise; replace's With, which then removes). */
    optional?: true;
    /** The last value, and any number of them: join's (`join:'ACAU-' @ '-' @uom`). */
    many?: true;
    /** What goes here, as the hint says it: "a whole number, 1 or more". */
    what: string;
    /** As it is written when the function is taken from the list, ready to type over. */
    starting: string;
    options?: FormulaArgOption[];
}

export interface FormulaFunction {
    /** As typed: `first`. */
    name: string;
    group: FormulaGroup;
    /** Its plain name in the list: "First characters". */
    label: string;
    description: string;
    takes: string;
    gives: string;
    /** How it is typed, with its values named: `first:<count>`. */
    typed: string;
    example: { formula: string; from: string; to: string };
    args: FormulaArg[];
    /** Other words for it, for the search ("caps", "vlookup", "decimal"). */
    words: string[];
    /** Reads a file's value: only Run Batch's Map offers it. */
    mapOnly?: true;
}

const T = 'text', N = 'a number', ANY = 'any value';

/** A value that can be another column, a bracket, a number or text. */
const operand = (key: string, label: string, starting: string, optional?: true): FormulaArg =>
    ({ key, label, kind: 'operand', what: "@ for a column, a number, 'text', or a (bracket)", starting, ...(optional ? { optional } : {}) });

export const READ_NUMBER_OPTIONS: (FormulaArgOption & { id: ReadNumberAs })[] = [
    { typed: 'standard', id: 'standard', label: 'A number (1,428)' },
    { typed: 'currency', id: 'currency', label: 'Currency ($1,234.56)' },
    { typed: 'cobol', id: 'cobol', label: 'COBOL (+000000099.9900)' },
    { typed: 'scientific', id: 'scientific', label: 'Scientific (1.5E3)' }
];
export const READ_DATE_OPTIONS: (FormulaArgOption & { id: ReadDateAs })[] = [
    { typed: 'dd/mm/yyyy', id: 'dd-mm-yyyy', label: 'DD/MM/YYYY' },
    { typed: 'mm/dd/yyyy', id: 'mm-dd-yyyy', label: 'MM/DD/YYYY' },
    { typed: 'yyyy/mm/dd', id: 'yyyy-mm-dd', label: 'YYYY/MM/DD' },
    { typed: 'iso', id: 'iso_8601', label: 'ISO 8601' },
    { typed: 'unix', id: 'unix_timestamp', label: 'Unix timestamp' },
    { typed: 'excel', id: 'excel_serial', label: 'Excel serial' }
];

/** if's tests, as typed, with their words (the list after `if:`). */
export const IF_TESTS: { op: string; words: string }[] = [
    { op: 'blank', words: 'is blank' }, { op: '!blank', words: "isn't blank" },
    { op: '=', words: 'is, any capitals' }, { op: '==', words: 'is exactly' },
    { op: '!=', words: 'is not, any capitals' }, { op: '!==', words: 'is not exactly' },
    { op: '>', words: 'is more than' }, { op: '>=', words: 'is at least' },
    { op: '<', words: 'is less than' }, { op: '<=', words: 'is at most' },
    { op: '~', words: 'contains, any capitals' }, { op: '!~', words: "doesn't contain, any capitals" }
];

export const FORMULA_FUNCTIONS: FormulaFunction[] = [
    // ---- Text
    { name: 'trim', group: 'Text', label: 'Trim spaces', takes: T, gives: T, typed: 'trim', args: [],
        description: 'Removes spaces from the start and the end.',
        example: { formula: '@sku | trim', from: '  AB 12 ', to: 'AB 12' }, words: ['strip', 'whitespace', 'clean', 'padding'] },
    { name: 'upper', group: 'Text', label: 'Upper case', takes: T, gives: T, typed: 'upper', args: [],
        description: 'Makes every letter a capital.',
        example: { formula: '@uom | upper', from: 'Each', to: 'EACH' }, words: ['caps', 'capital', 'capitals', 'uppercase'] },
    { name: 'lower', group: 'Text', label: 'Lower case', takes: T, gives: T, typed: 'lower', args: [],
        description: 'Makes every letter small.',
        example: { formula: '@uom | lower', from: 'Each', to: 'each' }, words: ['small', 'lowercase'] },
    { name: 'dropzeros', group: 'Text', label: 'Drop leading zeros', takes: T, gives: T, typed: 'dropzeros', args: [],
        description: 'Removes zeros from the start.',
        example: { formula: '@code | dropzeros', from: '000123', to: '123' }, words: ['strip', 'zero', 'zeros', 'padding', 'pad', 'ltrim', 'leading'] },
    { name: 'pad', group: 'Text', label: 'Pad', takes: ANY, gives: T, typed: 'pad:<width> <fill>',
        args: [
            { key: 'width', label: 'Width', kind: 'count', what: 'how many characters, 1 or more', starting: '5' },
            { key: 'fill', label: 'Fill', kind: 'fill', what: "one character, 0 when left out (' ' for a space)", starting: '0', optional: true }
        ],
        description: 'Fills on the left to the width, with zeros unless another character is given. A value longer than the width fails (it is never cut); a blank stays blank.',
        example: { formula: '@id | pad:5', from: '42', to: '"00042"' }, words: ['zero', 'zeros', 'leading', 'lpad', 'zfill', 'width', 'fixed', 'digits', 'length', 'fill', 'format', 'padding'] },
    { name: 'first', group: 'Text', label: 'First characters', takes: T, gives: T, typed: 'first:<count>',
        args: [{ key: 'n', label: 'Count', kind: 'count', what: 'a whole number, 1 or more', starting: '4' }],
        description: 'Keeps so many characters from the start.',
        example: { formula: '@sku | first:4', from: 'SKU-WOOF-001', to: 'SKU-' }, words: ['left', 'substring', 'start', 'prefix', 'cut', 'shorten'] },
    { name: 'last', group: 'Text', label: 'Last characters', takes: T, gives: T, typed: 'last:<count>',
        args: [{ key: 'n', label: 'Count', kind: 'count', what: 'a whole number, 1 or more', starting: '4' }],
        description: 'Keeps so many characters from the end.',
        example: { formula: '@sku | last:4', from: 'SKU-WOOF-001', to: '-001' }, words: ['right', 'substring', 'end', 'suffix', 'cut'] },
    { name: 'replace', group: 'Text', label: 'Replace text', takes: T, gives: T, typed: "replace:'<replace>' '<with>'",
        args: [
            { key: 'from', label: 'Replace', kind: 'text', what: "text, in 'single quotes'", starting: "'-'" },
            { key: 'to', label: 'With', kind: 'text', what: "text, in 'single quotes' (left out, the text is removed)", starting: "''", optional: true }
        ],
        description: 'Swaps one piece of text for another, wherever it appears. Leave With empty to remove it.',
        example: { formula: "@sku | replace:'-' ''", from: 'A-1-B', to: 'A1B' }, words: ['substitute', 'swap', 'remove', 'delete', 'find'] },
    { name: 'oneline', group: 'Text', label: 'Remove line breaks', takes: T, gives: T, typed: 'oneline', args: [],
        description: 'Turns each line break into a space, so the value is one line.',
        example: { formula: '@description | oneline', from: 'Line 1↵Line 2', to: 'Line 1 Line 2' }, words: ['newline', 'enter', 'multiline', 'single', 'breaks', 'line'] },
    { name: 'join', group: 'Text', label: 'Join text', takes: T, gives: T, typed: 'join:<value> <value> …',
        // (as many values as wanted, joined in the order written; `@` alone is the value so far and is always
        // written, never assumed. James, 2026-12-11)
        args: [
            { key: 'values', label: 'Values', kind: 'operand', many: true, starting: "@ ''",
                what: "as many as you like, joined in order: @ alone is the value so far, 'text', a number, @name for a column" }
        ],
        description: "Joins values end to end, in the order written. @ alone is the value so far: put text before it, after it, or both. Other columns and numbers can go in too.",
        example: { formula: "@uom | join:'ACAU-' @ '-' 11", from: 'EA', to: 'ACAU-EA-11' }, words: ['concat', 'concatenate', 'append', 'combine', 'merge', 'jointext'] },
    { name: 'text', group: 'Text', label: 'As text', takes: ANY, gives: T, typed: 'text', args: [],
        description: 'Treats a number as text, so 123 meets "123".',
        example: { formula: '@code | text', from: '123', to: '"123"' }, words: ['string', 'cast', 'convert'] },
    { name: 'length', group: 'Text', label: 'Length', takes: T, gives: N, typed: 'length', args: [],
        description: 'The number of characters in the value.',
        example: { formula: '@sku | length', from: 'SKU-1', to: '5' }, words: ['count', 'characters', 'len', 'size', 'long', 'how'] },
    // ---- Numbers
    { name: 'number', group: 'Numbers', label: 'As a number', takes: ANY, gives: N, typed: 'number', args: [],
        description: 'Reads text that is a plain number as a number. Any other text becomes blank.',
        example: { formula: '@qty | number', from: '"42"', to: '42' }, words: ['numeric', 'cast', 'convert'] },
    { name: 'add', group: 'Numbers', label: 'Add', takes: N, gives: N, typed: 'add:<value>', args: [operand('other', 'Add', '1')],
        description: 'Adds another column or a value.',
        example: { formula: '@qty | add:2', from: '10', to: '12' }, words: ['plus', 'sum', '+'] },
    { name: 'subtract', group: 'Numbers', label: 'Subtract', takes: N, gives: N, typed: 'subtract:<value>', args: [operand('other', 'Subtract', '1')],
        description: 'Takes another column or a value away.',
        example: { formula: '@qty | subtract:2', from: '10', to: '8' }, words: ['minus', 'take', 'away', 'less', '-'] },
    { name: 'multiply', group: 'Numbers', label: 'Multiply', takes: N, gives: N, typed: 'multiply:<value>', args: [operand('other', 'Multiply by', '1')],
        description: 'Multiplies by another column or a value.',
        example: { formula: '@qty | multiply:12', from: '10', to: '120' }, words: ['times', 'product', '×', '*'] },
    { name: 'divide', group: 'Numbers', label: 'Divide', takes: N, gives: N, typed: 'divide:<value>', args: [operand('other', 'Divided by', '1')],
        description: 'Divides by another column or a value.',
        example: { formula: '@qty | divide:4', from: '10', to: '2.5' }, words: ['division', 'split', 'per', '÷', '/'] },
    { name: 'pctfrom', group: 'Numbers', label: '% change from', takes: N, gives: N, typed: 'pctfrom:<value>', args: [operand('other', 'From', '1')],
        description: 'The percentage this value has changed from another column or a value.',
        example: { formula: '@sales | pctfrom:100', from: '120', to: '20' }, words: ['percent', 'percentage', 'difference', 'growth', 'variance', 'change', 'pct', '%'] },
    { name: 'round', group: 'Numbers', label: 'Round', takes: N, gives: N, typed: 'round:<places>',
        args: [{ key: 'places', label: 'Places', kind: 'places', what: 'a whole number of decimal places, 0 or more', starting: '2' }],
        description: 'Rounds to so many decimal places.',
        example: { formula: '@cost | round:2', from: '13.756', to: '13.76' }, words: ['decimal', 'decimals', 'places', 'precision'] },
    { name: 'floor', group: 'Numbers', label: 'Round down', takes: N, gives: N, typed: 'floor', args: [],
        description: 'The whole number at or below the value.',
        example: { formula: '@qty | floor', from: '2.7', to: '2' }, words: ['down', 'whole', 'integer', 'truncate', 'int'] },
    { name: 'ceil', group: 'Numbers', label: 'Round up', takes: N, gives: N, typed: 'ceil', args: [],
        description: 'The whole number at or above the value.',
        example: { formula: '@qty | ceil', from: '2.1', to: '3' }, words: ['up', 'ceiling', 'whole', 'integer'] },
    // ---- Conditions
    { name: 'if', group: 'Conditions', label: 'If', takes: ANY, gives: ANY, typed: 'if:<test> <then> <otherwise>',
        args: [
            { key: 'test', label: 'Test', kind: 'test', what: "blank, !blank, or a comparison (= any capitals, == exactly, != and !== likewise, > >= < <=, ~ contains) then @ for a column, a number, 'text' or a (bracket)", starting: 'blank' },
            operand('then', 'Then', "''"),
            operand('otherwise', 'Otherwise', "''", true)
        ],
        description: 'Tests the value coming in: is it blank, or how it compares with a value or a column (= ignores capitals; == is exact, capitals counting). When the test is true it gives Then; when it is not, Otherwise (or the value as it is, when Otherwise is left out).',
        example: { formula: "@uom | if:blank 'EA'", from: 'blank', to: 'EA' },
        words: ['ifblank', 'ifis', 'blank', 'empty', 'null', 'default', 'missing', 'fallback', 'when', 'equals', 'condition', 'case', 'switch', 'then', 'else', 'otherwise', 'statement', 'greater', 'less', 'than', 'more', 'contains', 'test', 'capitals', 'case', 'exact', 'exactly'] },
    // ---- Lookup
    { name: 'lookup', group: 'Lookup', label: 'Lookup', takes: ANY, gives: ANY, typed: 'lookup:<table> <column>=<value> … <to column>  or  lookup:<table> <from column> <to column>',
        args: [
            { key: 'table', label: 'Table', kind: 'table', what: 'the lookup table, by its name', starting: 'table' },
            { key: 'from', label: 'From column', kind: 'from', what: 'the column the value is in', starting: 'from' },
            { key: 'to', label: 'To column', kind: 'to', what: 'the column it becomes', starting: 'to' }
        ],
        description: 'Swaps a value for another system\'s code from a lookup table: the table, the column the value is in, then the column it becomes. A value the table does not have stays as it is. In a template, other fields can be the keys: lookup:shipcodes type=@orderType store=@store code.',
        example: { formula: '@uom | lookup:uom tms wms', from: 'EA', to: 'EACH' },
        words: ['translate', 'table', 'map', 'code', 'vlookup', 'xlookup', 'convert', 'cross', 'reference'] },
    { name: 'list', group: 'Lookup', label: 'In a list', takes: ANY, gives: 'the same value', typed: "list:<table> <column>  or  list:'a' 'b'",
        args: [
            { key: 'table', label: 'Table', kind: 'table', what: "the lookup table, by its name, or the values themselves in 'single quotes'", starting: 'table' },
            { key: 'column', label: 'Column', kind: 'from', what: 'the column the value must be in (left out on a table of one column)', starting: 'column', optional: true }
        ],
        description: "Checks the value is in a lookup table's column, or is one of the values you give. It passes through as it is. One that isn't there is said: the run stops at its row.",
        example: { formula: "@uom | list:'EA' 'CS' 'PL'", from: 'EA', to: 'EA' },
        words: ['check', 'valid', 'allowed', 'in', 'one', 'of', 'enum', 'validate', 'table', 'values', 'membership'] },
    // ---- Reading a file (Run Batch's Map)
    { name: 'readnum', group: 'Reading a file', label: 'Read number', takes: T, gives: N, typed: 'readnum:<how>', mapOnly: true,
        args: [{ key: 'as', label: 'Read as', kind: 'choice', what: 'how the file writes it: standard, currency, cobol or scientific', starting: 'standard', options: READ_NUMBER_OPTIONS }],
        description: 'Reads a number the way the file wrote it: with commas, a currency sign, COBOL or scientific.',
        example: { formula: '@unitCost | readnum:currency', from: '$1,234.56', to: '1234.56' }, words: ['parse', 'currency', 'comma', 'cobol', 'money', 'convert', 'dollar'] },
    { name: 'readdate', group: 'Reading a file', label: 'Read date', takes: T, gives: 'a date (YYYY-MM-DD)', typed: 'readdate:<order>', mapOnly: true,
        args: [{ key: 'as', label: 'Written as', kind: 'choice', what: 'the order the file writes it: dd/mm/yyyy, mm/dd/yyyy, yyyy/mm/dd, iso, unix or excel', starting: 'dd/mm/yyyy', options: READ_DATE_OPTIONS }],
        description: 'Reads a date written in the order you say, and gives it as YYYY-MM-DD.',
        example: { formula: '@receivedDate | readdate:dd/mm/yyyy', from: '25/11/2026', to: '2026-11-25' }, words: ['parse', 'format', 'day', 'month', 'year', 'excel', 'convert'] }
];

/**
 * Old spellings still read (dobermann#30): `ifblank:'x'` is `if:blank 'x'`. Not offered in the list;
 * the parser reads it and says how it is written now.
 */
export const OLD_SPELLINGS: Record<string, { args: FormulaArg[]; now: string }> = {
    ifblank: { args: [operand('use', 'Use', "''")], now: 'if:blank' }
};

const BY_NAME = new Map(FORMULA_FUNCTIONS.map(f => [f.name, f]));

/** A function by its typed name, any case. */
export function formulaFunction(name: string): FormulaFunction | undefined {
    return BY_NAME.get(name.toLowerCase());
}

/** The functions a screen offers: Run Batch's Map also reads a file's number or date. */
export function formulaFunctions(opts: { readFile?: boolean } = {}): FormulaFunction[] {
    return FORMULA_FUNCTIONS.filter(f => opts.readFile || !f.mapOnly);
}

/**
 * The functions found by a word, best first: its typed name, then its plain name, then any word for
 * it ("caps" finds upper, "vlookup" lookup, "decimal" round), then its description. An empty search
 * gives them all, in the list's order.
 */
export function searchFormulaFunctions(query: string, opts: { readFile?: boolean } = {}): FormulaFunction[] {
    const q = query.trim().toLowerCase();
    const list = formulaFunctions(opts);
    if (!q) return list;
    const rank = (f: FormulaFunction): number => {
        const label = f.label.toLowerCase();
        if (f.name === q) return 0;
        if (f.name.startsWith(q)) return 1;
        if (label.startsWith(q)) return 2;
        if (label.split(' ').some(w => w.startsWith(q))) return 3;
        if (label.includes(q) || f.name.includes(q)) return 4;
        if (f.words.some(w => w.startsWith(q))) return 5;
        if (f.description.toLowerCase().includes(q)) return 6;
        return -1;
    };
    return list.map((f, i) => ({ f, r: rank(f), i })).filter(x => x.r >= 0).sort((a, b) => a.r - b.r || a.i - b.i).map(x => x.f);
}

/** A function written with its starting values, as it goes in when taken from the list: `first:4`, `replace:'-' ''`. */
export function functionStarter(f: FormulaFunction): string {
    const parts = f.args.filter(a => !a.optional || a.kind === 'text').map(a => a.starting);
    return parts.length ? `${f.name}:${parts.join(' ')}` : f.name;
}

/** The value a function takes at a place: its k-th, or its last when that one can be given any number of times. */
export function formulaArgAt(f: { args: FormulaArg[] } | undefined, k: number): FormulaArg | undefined {
    if (!f) return undefined;
    const last = f.args[f.args.length - 1];
    return f.args[k] ?? (last && last.many ? last : undefined);
}
