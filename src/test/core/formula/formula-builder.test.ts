// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The builder's working out (dobermann#30, formula-builder.ts): what the page draws for a formula and a
 * cursor, on a screen's rows. The behaviour is the agreed mock-up's (design/mocks/function-builder.html).
 *   npm run test:core
 */
import * as assert from 'assert';
import { addFunction, analyseFormula, type BuilderContext, type FormulaView } from '../../../services/formula';

const QUERY: BuilderContext = {
    columns: ['sku', 'onHand', 'allocated', 'uom', 'status'],
    rows: [
        { values: { sku: ' sku-woof ', onHand: 1428, allocated: 310, uom: 'EA', status: 'Available' } },
        { values: { sku: 'SKU-BARK', onHand: 96, allocated: 96, uom: 'cs', status: 'On hold' } },
        { values: { sku: null, onHand: 40, allocated: 55, uom: 'PL', status: 'Damaged' } }
    ],
    tables: [{ name: 'uom', columns: [{ id: 'a', name: 'tms' }, { id: 'b', name: 'wms' }, { id: 'c', name: 'label' }], rows: [{ a: 'EA', b: 'EACH', c: 'Each' }, { a: 'CS', b: 'CASE', c: 'Case' }] }],
    result: 'Shows',
    startNote: 'As in the result'
};
const MAP: BuilderContext = {
    columns: ['unitCost', 'qty'],
    rows: [{ values: { unitCost: '$12.50', qty: '3' }, self: ' sku-1 ' }, { values: { unitCost: '$4.95', qty: '2' }, self: 'sku-2' }],
    tables: [], self: true, readFile: true, selfName: 'sku', result: 'Sends', startNote: 'As in the file'
};
const at = (text: string, ctx: BuilderContext = QUERY, more: Partial<Parameters<typeof analyseFormula>[0]> = {}): FormulaView =>
    analyseFormula({ text, pos: text.length, ...more }, ctx);

describe('Formula builder: what the page draws', () => {
    it('colours each piece, the function the only bold kind, and a mistake underlined with its words', () => {
        const v = at('@onHand | subtract:allocated', QUERY, { focused: false });
        assert.deepStrictEqual(v.tokens.map(t => t.kind), ['column', 'mark', 'function', 'mark', 'error']);
        assert.deepStrictEqual(v.problems, ["Put @ before a column's name, or single quotes round text"]);
    });

    it('a word still being typed at the cursor is not a mistake', () => {
        const v = at('@onHand | subtr');
        assert.deepStrictEqual(v.problems, []);
        assert.ok(!v.tokens.some(t => t.error));
        assert.ok(v.list.items.some(i => i.typed === 'subtract'), 'the list finds it');
    });

    it('@ lists the columns with the selected row\'s value; a pick writes @name and | after it at the start', () => {
        const v = at('@on', QUERY, { row: 1 });
        assert.strictEqual(v.list.heading, 'Columns');
        assert.deepStrictEqual(v.list.items.map(i => i.label), ['onHand']);
        assert.deepStrictEqual(v.list.items[0].value, { number: 96 });
        assert.strictEqual(v.list.items[0].insert, '@onHand');
        assert.ok(v.list.items[0].pipe);
        assert.strictEqual(v.list.from, 0);
    });

    it('a number coming in: the Numbers functions first, in the list and in Functions ▾ (James, 2026-12-04)', () => {
        const tries = (tests: string[], selfType?: string): BuilderContext => ({ columns: [], inputs: true, rows: tests.map(t => ({ values: {}, self: t })), tables: [], self: true, selfName: 'qty', result: 'Sends', startNote: 'A value to try', testRows: true, ...(selfType ? { selfType } : {}) });
        const firstGroup = (v: FormulaView) => v.list.items.find(i => i.kind === 'function' && i.group !== 'Suggested')?.group;
        assert.strictEqual(firstGroup(at('', tries(['12']))), 'Numbers');
        assert.strictEqual(at('', tries(['12'])).catalogue[0].group, 'Numbers');
        assert.strictEqual(firstGroup(at('', tries([], 'number'))), 'Numbers', 'no samples: the type says');
        assert.strictEqual(firstGroup(at('', tries(['ABC']))), 'Text');
        assert.strictEqual(firstGroup(at('', tries(['ABC'], 'number'))), 'Text', 'the values coming in say more than the type');
    });

    it('a space after a step lists the functions again, each going in with its | (James, 2026-12-04)', () => {
        for (const [text, ctx] of [['trim ', MAP], ['@sku | trim ', QUERY], ['@sku | first:4 ', QUERY]] as const) {
            const v = at(text, ctx);
            const upper = v.list.items.find(i => i.typed === 'upper');
            assert.ok(upper, `${text}: upper is offered`);
            assert.strictEqual(upper!.insert, '| upper', text);
            assert.strictEqual(v.list.from, text.length, `${text}: written at the cursor`);
        }
        const first = at('@sku | trim ').list.items.find(i => i.typed === 'first')!;
        assert.strictEqual(first.insert, '| first:4');
        assert.deepStrictEqual(first.select, [8, 9]);
        const up = at('@sku | trim ').list.items.find(i => i.typed === 'upper')!;
        assert.deepStrictEqual(up.after, { text: 'SKU-WOOF' }, 'tried on what trim gives');
    });

    it('after |, any word finds functions, each with what it would do to the value; a pick selects its first value', () => {
        const v = at('@sku | caps');
        const upper = v.list.items.find(i => i.typed === 'upper')!;
        assert.ok(upper, 'caps finds upper');
        assert.deepStrictEqual(upper.before, { text: ' sku-woof ' });
        assert.deepStrictEqual(upper.after, { text: ' SKU-WOOF ' });
        assert.ok(upper.pipe, 'a function with no values: | goes after it');
        const first = at('@sku | first').list.items.find(i => i.typed === 'first')!;
        assert.strictEqual(first.insert, 'first:4');
        assert.deepStrictEqual(first.select, [6, 7]);
        const replace = at('@sku | repl').list.items.find(i => i.typed === 'replace')!;
        // (text goes in as empty quotes, the cursor in the first: James, 2026-12-02, "replace:'' '' with cursor between the first ''")
        assert.strictEqual(replace.insert, "replace:'' ''");
        assert.deepStrictEqual(replace.select, [9, 9], 'inside the first quotes');
        // (a click in the list beside the bar writes the same)
        const added = addFunction('@sku | trim', null, 'replace');
        assert.strictEqual(added.text, "@sku | trim | replace:'' ''");
        assert.strictEqual(added.text.slice(0, added.select[0]), "@sku | trim | replace:'");
    });

    it("if's tests suit the value coming in: a number gets the comparisons (no contains); text gets is and contains first", () => {
        const num = at('@onHand | if:').list.items.map(i => i.label);
        assert.ok(num.includes('>') && !num.includes('~'));
        const txt = at('@status | if:').list.items.map(i => i.label);
        assert.ok(txt.indexOf('~') < txt.indexOf('>'), txt.join(' '));
        assert.match(at('@status | if:').hint!.text, /text/);
    });

    it('lookup: the tables, then the table\'s columns with samples, then the column it becomes (not the one it is in)', () => {
        const tables = at('@uom | lookup:').list;
        assert.deepStrictEqual(tables.items.filter(i => i.kind === 'table').map(i => i.label), ['uom']);
        assert.ok(tables.items.some(i => i.kind === 'newTable'));
        const from = at('@uom | lookup:uom ').list.items;
        assert.deepStrictEqual(from.map(i => i.label), ['tms', 'wms', 'label']);
        assert.match(from[0].detail!, /EA, CS/);
        const to = at('@uom | lookup:uom tms ').list.items;
        assert.deepStrictEqual(to.map(i => i.label), ['wms', 'label']);
        assert.strictEqual(at('@uom | lookup:uom tms ').lookup, 'uom');
    });

    it('every function is sent as it is written from the list, for its name and colon typed out', () => {
        const v = at('@sku');
        assert.deepStrictEqual(Object.keys(v.starters).sort(), [...v.names].sort());
        assert.deepStrictEqual(v.starters.join, { insert: "join:@ ''", select: [8, 8] });
        assert.deepStrictEqual(v.starters.round, { insert: 'round:2', select: [6, 7] });
        assert.deepStrictEqual(v.starters.replace, { insert: "replace:'' ''", select: [9, 9] });
        assert.deepStrictEqual(v.starters.upper, { insert: 'upper' });
    });

    it('the hint names the function\'s values and the one the cursor is on', () => {
        const v = at("@status | if:='On hold' ");
        assert.strictEqual(v.hint!.fn, 'if');
        assert.deepStrictEqual(v.hint!.args, ['Test', 'Then', 'Otherwise']);
        assert.strictEqual(v.hint!.at, 1);
    });

    it('the table: a heading per step as typed, a column per value pulled in, True/False for if, = and the result last', () => {
        const v = at("@onHand | subtract:@allocated | if:<50 'Reorder' 'OK'", QUERY, { focused: false });
        const cols = v.table.columns.map(c => `${c.group ? c.group.fn + c.group.rest + '/' : ''}${c.name}`);
        assert.deepStrictEqual(cols, ['onHand', 'subtract:@allocated/allocated', 'subtract:@allocated/=', "if:<50 'Reorder' 'OK'/<50 ?", "if:<50 'Reorder' 'OK'/Shows"]);
        assert.deepStrictEqual(v.table.rows.map(r => r.s1t.test), [false, true, true]);
        assert.deepStrictEqual(v.table.rows.map(r => r.s1r.value), [{ text: 'OK' }, { text: 'Reorder' }, { text: 'Reorder' }]);
        assert.strictEqual(v.table.summary, 'Shows: 3 with a value');
    });

    it('with the = columns hidden, the last step still shows its result under the column\'s name', () => {
        const v = at('@sku | trim | upper', QUERY, { eq: false, focused: false });
        assert.deepStrictEqual(v.table.columns.map(c => c.name), ['sku', '', 'Shows']);
    });

    it('a step that can\'t be worked out says so on its heading', () => {
        const v = at('@onHand | divide:0', QUERY, { focused: false });
        assert.strictEqual(v.table.columns[1].group!.problem, "3 couldn't be read");
        assert.strictEqual(v.table.rows[0].s0r.failed, 'divide by 0');
    });

    it('number: every value it turns blank is said on its heading and in its cell', () => {
        const ctx: BuilderContext = { ...QUERY, rows: [{ values: { sku: '1abc2' } }, { values: { sku: '12' } }, { values: { sku: '' } }] };
        const v = at('@sku | number', ctx, { focused: false });
        assert.strictEqual(v.table.columns[1].group!.problem, "1 couldn't be read");
        assert.strictEqual(v.table.rows[0].s0r.failed, "'1abc2' is not a number");
        assert.deepStrictEqual(v.table.rows[1].s0r.value, { number: 12 });
    });

    it('the highlighted function is previewed as a column where it would go; the cursor\'s step is marked', () => {
        const v = at('@sku | trim', QUERY, { pos: 8, preview: { fn: 'upper', from: 'catalogue' } });
        const ids = v.table.columns.map(c => c.id);
        assert.deepStrictEqual(ids, ['start', 's0r', 'preview']);
        assert.deepStrictEqual(v.table.rows[0].preview.value, { text: 'SKU-WOOF' });
        assert.ok(v.table.columns[1].group!.cur);
        assert.strictEqual(v.detail!.name, 'upper');
    });

    it('a lookup that misses: the value goes on, the cell says so for + Add', () => {
        const v = at('@uom | lookup:uom tms wms', QUERY, { focused: false });
        // (a lookup's lines are its distinct values, the ones not in the table first: each found by the row it stands for)
        const line = (k: number) => v.table.rows[v.table.groups!.findIndex(g => g.includes(k))];
        assert.deepStrictEqual(line(0).s0r.value, { text: 'EACH' });
        assert.deepStrictEqual(line(2).s0r.miss, { table: 'uom', from: 'tms', to: 'wms', value: 'PL' });
        assert.match(v.table.columns[1].group!.problem!, /2 not in uom/);
    });

    it('Map: a chain with no @ starts from its own value, read number offered, the start headed by the file\'s column', () => {
        const v = at('trim | upper', MAP, { focused: false });
        assert.ok(v.ok);
        assert.strictEqual(v.table.columns[0].name, 'sku');
        assert.deepStrictEqual(v.table.rows.map(r => r.s1r.value), [{ text: 'SKU-1' }, { text: 'SKU-2' }]);
        assert.ok(v.catalogue.some(g => g.group === 'Reading a file'));
        assert.ok(!at('@x', QUERY).catalogue.some(g => g.group === 'Reading a file'));
    });

    it('the list of functions is searched by any word', () => {
        const v = at('@sku', QUERY, { search: 'vlookup' });
        assert.deepStrictEqual(v.catalogue.flatMap(g => g.functions.map(f => f.name)), ['lookup']);
    });
});

describe('Formula builder: a click in the list of functions', () => {
    it('adds after the step the cursor is in, its first value selected', () => {
        const r = addFunction('@sku | trim | upper', 8, 'first');
        assert.strictEqual(r.text, '@sku | trim | first:4 | upper');
        assert.strictEqual(r.text.slice(r.select[0], r.select[1]), '4');
    });
    it('at the end before the bar was clicked', () => {
        assert.strictEqual(addFunction('@sku | trim', null, 'upper').text, '@sku | trim | upper');
    });
    it('finishes a half-typed name', () => {
        const r = addFunction('@sku | upp', 10, 'upper');
        assert.strictEqual(r.text, '@sku | upper | ');
    });
    it('inside a bracket, before its close', () => {
        assert.strictEqual(addFunction('@a | divide:(@b | add:1)', 22, 'round').text, '@a | divide:(@b | add:1 | round:2)');
    });
});

describe('Formula builder: suggested for these values (the mock-up\'s suggest)', () => {
    const ROWS: BuilderContext = {
        columns: ['sku', 'cost', 'note', 'when', 'price'],
        rows: [
            { values: { sku: ' ab-1', cost: 2.5, note: 'a\nb', when: '25/11/2026', price: '$1,200.00' } },
            { values: { sku: 'CD-2', cost: 1.256, note: '', when: '03/11/2026', price: '$4.95' } },
            { values: { sku: 'ef-3 ', cost: 7, note: 'x', when: '2026-11-01', price: '12' } }
        ],
        tables: [], result: 'Shows', startNote: ''
    };
    const MAP: BuilderContext = { ...ROWS, self: true, readFile: true };
    const why = (v: FormulaView) => v.list.items.filter(i => i.why).map(i => `${i.typed}: ${i.why}`);
    const cat = (v: FormulaView) => v.catalogue[0].group === 'Suggested for these values' ? v.catalogue[0].functions.map(f => `${f.name}: ${f.why}`) : [];

    it('first in the list at the cursor with no word typed, each with n of m and why; while a word is typed, the matches', () => {
        expect3(why(at('@sku | ', ROWS)), ['trim: 2 of 3 have spaces at the ends', 'upper: 2 of 3 are not in capitals, the others are']);
        assert.strictEqual(at('@sku | ', ROWS).list.items[0].group, 'Suggested for these values');
        assert.deepStrictEqual(why(at('@sku | tr', ROWS)), []);
        expect3(why(at('@note | ', ROWS)), ['oneline: 1 of 3 have a line break', 'if: 1 of 3 are blank']);
        expect3(why(at('@cost | ', ROWS)), ['round: 1 of 3 have more than 2 decimal places']);
    });

    it('never straight after the same step', () => {
        assert.ok(!why(at('@sku | trim | ', ROWS)).some(w => w.startsWith('trim:')));
    });

    it('Read date and Read number only on Map', () => {
        assert.deepStrictEqual(why(at('@when | ', ROWS)), []);
        expect3(why(at('@when | ', MAP)), ['readdate: 2 of 3 look like dates']);
        expect3(why(at('@price | ', MAP)), ['readnum: 2 of 3 are numbers written with $ or commas']);
    });

    it('the list beside the bar: its first section while its search is empty', () => {
        expect3(cat(at('@sku', ROWS, { focused: false })), ['trim: 2 of 3 have spaces at the ends', 'upper: 2 of 3 are not in capitals, the others are']);
        assert.deepStrictEqual(cat(at('@sku', ROWS, { focused: false, search: 'caps' })), []);
    });
});

function expect3(got: string[], want: string[]): void {
    assert.deepStrictEqual(got, want);
}
