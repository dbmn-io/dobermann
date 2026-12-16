// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Working a formula out (dobermann#30): on rows in memory, step by step (the builder's table, Validate),
 * and as Query's engine runs it, with the same value either way for every function and every test.
 * A step that can't be worked out says why; a lookup that misses is flagged and leaves the value.
 *   npm run test:core
 */
import * as assert from 'assert';
import { QueryEngine } from '../../../services/engine/engine';
import { localEngineHost } from '../../../services/engine/engine-host';
import type { Expr } from '../../../services/engine/engine-types';
import { loadLookupInto, loadViewInto, lookupTableName } from '../../../services/query/query-new-engine';
import {
    compileFormula, evaluateRow, FORMULA_FUNCTIONS, FormulaCompileError, formulaColumns, formulaLoop, formulaTables,
    isBlankValue, lookupTablesByName, parseFormula, traceRow, type FormulaChain, type FormulaValue, type ParseOptions
} from '../../../services/formula';

type Row = Record<string, string | number | null>;
const ROWS: Row[] = [
    { sku: ' sku-woof-001 ', onHand: 1428, allocated: 310, unitCost: 12.5, uom: 'EA', status: 'Available', desc: 'Line 1\r\nLine 2', qty: '96', code: '000123', note: ' ​\t', cut: 2.5 },
    { sku: 'SKU-BARK', onHand: 96, allocated: 96, unitCost: 4.95, uom: 'cs', status: 'On hold', desc: null, qty: 'abc', code: '', note: null, cut: -2.5 },
    { sku: null, onHand: 0, allocated: null, unitCost: 7.2549, uom: null, status: 'Damaged', desc: 'émile', qty: '0', code: '00', note: 'x', cut: 0 },
    { sku: 'Hold-it', onHand: 40, allocated: 0, unitCost: 2, uom: 'CS', status: 'on HOLD', desc: '', qty: ' 12 ', code: '0', note: '', cut: 7 }
];
const COLUMNS = Object.keys(ROWS[0]);

/** Lookup tables as saved: ids, with names. */
const TABLES = [
    { id: 't1', name: 'uom', columns: [{ id: 'c1', name: 'tms' }, { id: 'c2', name: 'wms' }], rows: [{ c1: 'EA', c2: 'EACH' }, { c1: 'CS', c2: 'CASE' }, { c1: 'CS', c2: 'CASE2' }], updatedAt: '' },
    { id: 't2', name: 'status', columns: [{ id: 'd1', name: 'wms' }, { id: 'd2', name: 'erp' }], rows: [{ d1: 'Available', d2: 'A' }, { d1: 'EACH', d2: 'E' }], updatedAt: '' }
];
const OPTS: ParseOptions = { columns: COLUMNS, tables: TABLES.map(t => ({ name: t.name, columns: t.columns.map(c => c.name) })) };

const chainOf = (text: string, o: ParseOptions = OPTS): FormulaChain => {
    const r = parseFormula(text, o);
    assert.ok(r.ok, `${text}: ${JSON.stringify(r.problems)} ${JSON.stringify(r.incomplete)}`);
    return r.chain!;
};
const tables = lookupTablesByName(TABLES);
const rowOf = (r: Row) => ({ column: (name: string) => r[name], tables });
const inMemory = (text: string, o?: ParseOptions): FormulaValue[] => ROWS.map(r => evaluateRow(chainOf(text, o), rowOf(r)).value);

/** Each formula run by Query's engine on the rows: its values, a formula to a list. */
async function onEngine(texts: string[]): Promise<FormulaValue[][]> {
    const engine = new QueryEngine();
    const host = localEngineHost(engine);
    await loadViewInto(host, 'v', COLUMNS, ROWS);
    for (const t of TABLES) await loadLookupInto(host, t);
    const lookup = (table: string, from: string, to: string) => {
        const t = TABLES.find(x => x.name === table)!;
        const id = (name: string) => t.columns.find(c => c.name === name)!.id;
        return { table: lookupTableName(t.id), from: id(from), to: id(to) };
    };
    const columns = texts.map((text, k) => ({ name: `f${k}`, value: compileFormula(chainOf(text), { column: (name): Expr => ({ column: name, of: 'v' }), lookup }) }));
    const out = await engine.run({ steps: [{ as: 'rows', select: 'v', columns }], result: 'rows' });
    assert.ok('result' in out, JSON.stringify(out));
    const rows = engine.read(out.result, 0, ROWS.length).rows;
    return texts.map((_, k) => rows.map(r => r[k]));
}

/** A formula for every function and every test, each run in memory and by the engine. */
const EVERY = [
    '@sku | trim', '@sku | upper', '@desc | upper', '@desc | lower', '@code | dropzeros', '@sku | first:4', '@sku | last:3',
    "@sku | replace:'-' ''", "@sku | replace:'o'", '@desc | oneline', "@sku | join:@ ' / ' @uom", "@uom | join:@ '-' 5", '@onHand | text', '@unitCost | text',
    '@sku | length', '@qty | number', '@onHand | add:@allocated', '@onHand | subtract:@allocated', '@unitCost | multiply:@onHand',
    '@onHand | divide:@allocated', '@onHand | pctfrom:@allocated', '@unitCost | round:2', '@unitCost | round:0', '@cut | round:0',
    '@unitCost | floor', '@cut | ceil', '@cut | floor', '@qty | add:1', '@unitCost | multiply:2 | text',
    "@note | if:blank 'B'", "@note | if:!blank 'S' 'B'", "@status | if:='On hold' 'H' 'other'", "@status | if:!='Available' 'N'",
    "@onHand | if:>@allocated 'more'", "@onHand | if:>=96 'yes' 'no'", "@onHand | if:<50 'Reorder' 'OK'", "@onHand | if:<=0 'none'",
    "@status | if:~'hold' 'held' 'free'", "@status | if:!~'hold' 'free'", "@qty | if:>50 'big' 'small'", "@code | if:='' 'empty'",
    "@uom | if:=@status 'same' 'apart'", '@status | if:=\'On hold\' @allocated @onHand',
    '@uom | upper | lookup:uom tms wms', '@uom | lookup:uom tms wms | lookup:status wms erp', "@uom | if:blank 'EA' | upper | lookup:uom tms wms",
    '@onHand | subtract:@allocated | divide:(@onHand | add:@allocated)', '(@onHand | add:@allocated) | divide:2',
    "@onHand | if:>(@allocated | add:100) (@onHand | subtract:1) 0", "@uom | ifblank:'EA'",
    '@uom | list:uom tms', "@uom | upper | list:'EA' 'CS'",
    "@uom | join:'ACAU-' @", "@uom | join:@ '12' '-' 14 'get ready'", "@uom | join:@ '11'", '@uom | join:@', '@uom | join:@status @ @onHand @',
    "@uom | upper | join:'[' @ ']' | join:@sku @",
    '@code | pad:8', "@uom | pad:4 x", "@sku | pad:12 ' '", '@onHand | pad:4', '@onHand | pad:3', '@cut | pad:5', '@unitCost | pad:6',
    "@sku | if:@onHand>@allocated 'more' 'less'", "@uom | if:@onHand=@allocated 'all'", "@sku | if:@status!=@uom (@onHand | add:1)"
];

describe('Formula: working it out', () => {
    it("join puts its values end to end in the order written; @ alone is the value so far (James, 2026-12-11)", () => {
        const first = (text: string) => inMemory(text)[0];
        assert.strictEqual(first("@uom | join:'ACAU-' @"), 'ACAU-EA');
        assert.strictEqual(first("@uom | join:@ '12' '-' 14 'get ready'"), 'EA12-14get ready');
        assert.strictEqual(first("@uom | join:@ '11'"), 'EA11');
        assert.strictEqual(first("@uom | join:@ ' / ' @status"), 'EA / Available');
        assert.strictEqual(first("@uom | join:@ '-' @"), 'EA-EA');
        assert.strictEqual(first('@uom | join:@status @ @onHand @'), 'AvailableEA1428EA');
        // (the value so far is the one the steps before it gave, not the column's)
        assert.strictEqual(first("@uom | lower | join:'<' @ '>'"), '<ea>');
        assert.strictEqual(first("@uom | join:@ '(' (@status | upper) ')'"), 'EA(AVAILABLE)');
    });

    it('every function and every test gives the same value in memory as on the engine', async () => {
        const engine = await onEngine(EVERY);
        EVERY.forEach((text, k) => assert.deepStrictEqual(inMemory(text), engine[k], text));
        // (every function but Map's two is in the list above)
        for (const f of FORMULA_FUNCTIONS.filter(x => !x.mapOnly)) assert.ok(EVERY.some(t => new RegExp(`\\| ${f.name}\\b`).test(t)), f.name);
    });

    it('the issue\'s table: each step\'s pulled-in values, the test\'s True or False, and its result', () => {
        const chain = chainOf("@onHand | subtract:@allocated | if:<50 'Reorder' 'OK'");
        const [a, b] = [traceRow(chain, rowOf(ROWS[0])), traceRow(chain, rowOf(ROWS[1]))];
        assert.deepStrictEqual(a, { start: 1428, steps: [{ ins: [{ label: 'allocated', value: 310 }], value: 1118 }, { ins: [], test: false, value: 'OK' }], value: 'OK', misses: 0 });
        assert.deepStrictEqual(b, { start: 96, steps: [{ ins: [{ label: 'allocated', value: 96 }], value: 0 }, { ins: [], test: true, value: 'Reorder' }], value: 'Reorder', misses: 0 });
    });

    it('a bracket is pulled in by its text; a typed value gets no column', () => {
        const t = traceRow(chainOf('@onHand | subtract:@allocated | divide:(@onHand | add:@allocated) | multiply:100'), rowOf(ROWS[0]));
        assert.deepStrictEqual(t.steps.map(s => s.ins), [[{ label: 'allocated', value: 310 }], [{ label: '(@onHand | add:@allocated)', value: 1738 }], []]);
        assert.strictEqual(Math.round(t.value as number), 64);
    });

    it('blank is nothing you can see: empty, nothing there, or only hidden characters; never 0 or a word', () => {
        assert.deepStrictEqual(inMemory("@note | if:blank 'B' 'S'"), ['B', 'B', 'S', 'B']);
        for (const v of [null, undefined, '', ' ', ' ', '​﻿', '\r\n\t']) assert.strictEqual(isBlankValue(v), true, JSON.stringify(v));
        for (const v of [0, '0', 'N/A', '-', false, ' x ']) assert.strictEqual(isBlankValue(v), false, JSON.stringify(v));
    });

    it("a step that can't be worked out says why; the value is blank and the steps after it don't run", () => {
        const t = traceRow(chainOf('@qty | add:1 | multiply:2'), rowOf(ROWS[1]));
        assert.deepStrictEqual(t, {
            start: 'abc', steps: [{ ins: [], value: null, failed: "'abc' is not a number" }, { ins: [], value: null, stopped: true }],
            value: null, failed: "'abc' is not a number", failedAt: 0, misses: 0
        });
        assert.strictEqual(evaluateRow(chainOf('@onHand | divide:@allocated'), rowOf(ROWS[3])).failed, 'divide by 0');
        assert.strictEqual(evaluateRow(chainOf('@onHand | pctfrom:0'), rowOf(ROWS[0])).failed, 'a % change from 0');
        assert.strictEqual(evaluateRow(chainOf('@sku | round:1'), rowOf(ROWS[1])).failed, "'SKU-BARK' is not a number");
        // (inside a bracket: the step that uses it fails, with the bracket's reason)
        assert.strictEqual(evaluateRow(chainOf('@onHand | add:(@qty | multiply:2)'), rowOf(ROWS[1])).failed, "'abc' is not a number");
        // (a blank input is not a failure: blank, and nothing red, until it has a value)
        assert.deepStrictEqual(evaluateRow(chainOf('@onHand | divide:@allocated'), rowOf(ROWS[2])), { value: null, misses: 0 });
        assert.deepStrictEqual(evaluateRow(chainOf('@code | add:1'), rowOf(ROWS[1])), { value: null, misses: 0 });
        // (text that is a number, spaces round it, is a number)
        assert.strictEqual(evaluateRow(chainOf('@qty | add:1'), rowOf(ROWS[3])).value, 13);
    });

    it('= and != ignore capitals; == and !== are exact (2026-12-01); the same on the engine', async () => {
        const texts = ["@status | if:=='On hold' 'y' 'n'", "@status | if:='on HOLD' 'y' 'n'", "@status | if:!=='On hold' 'y' 'n'", "@status | if:!='on hold' 'y' 'n'"];
        const mem = texts.map(t => inMemory(t));
        assert.deepStrictEqual(mem, [['n', 'y', 'n', 'n'], ['n', 'y', 'n', 'y'], ['y', 'n', 'y', 'y'], ['y', 'n', 'y', 'n']]);
        assert.deepStrictEqual(await onEngine(texts), mem);
    });

    it('number reads only real numbers, and never silently: a value it turns blank couldn\'t be worked out', () => {
        const at = (v: string | null) => traceRow(chainOf('@x | number', { columns: ['x'] }), { column: () => v });
        assert.deepStrictEqual([at('42').value, at(' 7 ').value], [42, 7]);
        for (const bad of ['1abc2', '1.5kg', '1.5kg1']) {
            const t = at(bad);
            assert.strictEqual(t.value, null);
            assert.strictEqual(t.failed, `'${bad}' is not a number`);
        }
        assert.strictEqual(at('').failed, undefined, 'empty stays blank, not a failure');
        assert.strictEqual(at(null).failed, undefined);
        // (cleaned first, it reads)
        assert.strictEqual(traceRow(chainOf("@x | replace:'kg' '' | trim | number", { columns: ['x'] }), { column: () => '1.5kg' }).value, 1.5);
    });

    it('list (James, 2026-12-01): a check; the value goes on as it is; one not there is flagged, said where', () => {
        const t = (text: string, v: string | null) => traceRow(chainOf(text), { column: () => v, tables });
        assert.deepStrictEqual(t('@uom | list:uom tms', 'EA').steps[0], { ins: [], value: 'EA' });
        assert.deepStrictEqual(t('@uom | list:uom tms', 'PL').steps[0], { ins: [], value: 'PL', miss: true, notIn: "PL isn't in uom's tms" });
        assert.strictEqual(t('@uom | list:uom tms', 'PL').misses, 1);
        assert.deepStrictEqual(t("@uom | list:'EA' 'Each unit'", 'Each unit').misses, 0);
        assert.strictEqual(t("@uom | list:'EA' 'CS'", 'ea').steps[0].notIn, "ea isn't one of 'EA', 'CS'");
        assert.strictEqual(t('@uom | list:uom tms', null).misses, 0, 'a blank is not checked');
        // (a table of more than one column with none named: said by the parser, given tables)
        assert.match(parseFormula('@uom | list:uom', OPTS).incomplete!.message, /uom has 2 columns: name one, list:uom tms/);
        assert.ok(parseFormula('@uom | list:status wms', OPTS).ok);
    });

    it('lookup: a hit gives the To column; a miss leaves the value and is flagged; a value in two rows takes the first, flagged', () => {
        const chain = chainOf('@uom | lookup:uom tms wms');
        const [hit, miss, blank, twice] = ROWS.map(r => traceRow(chain, rowOf(r)));
        assert.deepStrictEqual([hit.value, hit.misses, hit.steps[0].miss], ['EACH', 0, undefined]);
        assert.deepStrictEqual([miss.value, miss.misses, miss.steps[0].miss], ['cs', 1, true]);
        assert.deepStrictEqual([blank.value, blank.misses], [null, 0]);
        assert.deepStrictEqual([twice.value, twice.misses, twice.steps[0].twice], ['CASE', 0, true]);
    });

    it('lookup twice in one formula: each counted, a bracket\'s too', () => {
        const chain = chainOf('@uom | lookup:uom tms wms | lookup:status wms erp');
        assert.deepStrictEqual(ROWS.map(r => evaluateRow(chain, rowOf(r))), [
            { value: 'E', misses: 0 }, { value: 'cs', misses: 2 }, { value: null, misses: 0 }, { value: 'CASE', misses: 1 }]);
        const inBracket = chainOf("@sku | join:@ '-' (@uom | lookup:uom tms wms)");
        assert.deepStrictEqual(evaluateRow(inBracket, rowOf(ROWS[1])), { value: 'SKU-BARK-cs', misses: 1 });
        assert.deepStrictEqual(formulaTables(chain), ['uom', 'status']);
    });

    it('Read number and Read date (Map): the value read, or why not; never on the engine', () => {
        const map = { columns: ['price', 'day'], readFile: true };
        const run = (text: string, row: Row) => evaluateRow(chainOf(text, map), { column: n => row[n] });
        assert.deepStrictEqual(run('@price | readnum:currency | multiply:2', { price: '$1,234.56' }), { value: 2469.12, misses: 0 });
        assert.deepStrictEqual(run('@price | readnum:currency', { price: 'lots' }), { value: null, failed: 'lots is not currency', misses: 0 });
        assert.deepStrictEqual(run('@day | readdate:dd/mm/yyyy', { day: '25/11/2026' }), { value: '2026-11-25', misses: 0 });
        assert.deepStrictEqual(run('@day | readdate:mm/dd/yyyy', { day: '25/11/2026' }), { value: null, failed: '25/11/2026 is not a date written MM/DD/YYYY', misses: 0 });
        assert.throws(() => compileFormula(chainOf('@price | readnum:standard', map), { column: n => ({ column: n }) }), FormulaCompileError);
    });

    it('a chain from its own value (Map, templates): the value given, then its steps', () => {
        const chain = chainOf("trim | upper | if:=='SKU-WOOF-001' @uom", { columns: COLUMNS, self: true });
        assert.deepStrictEqual(evaluateRow(chain, { ...rowOf(ROWS[0]), self: ' sku-woof-001 ' }), { value: 'EA', misses: 0 });
        assert.deepStrictEqual(compileFormula(chain, { column: n => ({ column: n }), self: { column: 'me' } }),
            { fn: 'IF', args: [
                { fn: '=', args: [{ fn: 'IFBLANK', args: [{ fn: 'UPPER', args: [{ fn: 'TRIM', args: [{ column: 'me' }] }] }, { value: '' }] }, { fn: 'IFBLANK', args: [{ value: 'SKU-WOOF-001' }, { value: '' }] }] },
                { column: 'uom' },
                { fn: 'UPPER', args: [{ fn: 'TRIM', args: [{ column: 'me' }] }] }] });
        assert.throws(() => compileFormula(chain, { column: n => ({ column: n }) }), FormulaCompileError);
    });

    it('what a formula uses, and a loop between formulas named', () => {
        assert.deepStrictEqual(formulaColumns(chainOf('@onHand | subtract:@allocated | divide:(@onHand | add:@unitCost) | if:=@status @uom')), ['onHand', 'allocated', 'unitCost', 'status', 'uom']);
        const self = { self: true };
        assert.deepStrictEqual(formulaLoop({ a: chainOf('multiply:@b', self), b: chainOf('add:@a', self) }), ['a', 'b', 'a']);
        assert.deepStrictEqual(formulaLoop({ a: chainOf('multiply:@b', self), b: chainOf('add:@c', self), c: chainOf('trim', self) }), undefined);
    });
});
