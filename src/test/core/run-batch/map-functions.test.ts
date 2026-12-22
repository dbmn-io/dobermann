// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Run Batch's Map: a column's steps on its first rows (map-functions.ts), as the Functions window and the Sample's
 * In and Out show them: worked out on the host with the one definition of each step.
 *   npm run test:core
 */
import * as assert from 'assert';
import { distinctAnswers, knownSteps, splitReadSteps, mapFormula, mapFormulaSample, mapSample, mapStepsToFormula, mapTranslate, wholeFileColumns, groupedAnswers } from '../../../screens/run-batch/map-functions';
import { chainsIntoEndpoint } from '../../../data-loading/template-write';
import { TemplateRules } from '../../../data-loading/modifier-parser';
import { TemplateParser } from '../../../data-loading/template-parser';

const HEADERS = ['sku', 'uom', 'qty', 'reserved', 'delivery'];
const ROWS = [
    ['SKU-WOOF-001', ' ea ', '1,428', '120', '05/01/2026'],
    ['SKU-WOOF-002', 'CS', '40', '8', '31/02/2026'],
    ['SKU-WOOF-003', 'pk', '', '0', '2026-03-01']
];

describe('Map: a column\'s steps on its first rows', () => {
    it('each row: its value as it came, after each step, and what is sent', () => {
        const rows = mapSample([{ fn: 'trim' }, { fn: 'upper' }, { fn: 'ifis', is: 'EA', then: 'EACH', else: '' }], 'uom', HEADERS, ROWS);
        assert.deepStrictEqual(rows[0], { before: ' ea ', steps: ['ea', 'EA', 'EACH'], after: 'EACH' });
        assert.deepStrictEqual(rows[1], { before: 'CS', steps: ['CS', 'CS', 'CS'], after: 'CS' });
    });

    it('a step that names another column reads that column of the same row', () => {
        const rows = mapSample([{ fn: 'readnum', as: 'standard' }, { fn: 'minus', col: 'reserved' }], 'qty', HEADERS, ROWS);
        // (an empty quantity minus a number: blank, as the engine gives it everywhere)
        assert.deepStrictEqual(rows.map(r => r.after), [1308, 32, null]);
    });

    it('a value a Read step can\'t read: where and why, and no value sent', () => {
        const rows = mapSample([{ fn: 'readdate', as: 'dd-mm-yyyy' }], 'delivery', HEADERS, ROWS);
        assert.deepStrictEqual(rows[0], { before: '05/01/2026', steps: ['2026-01-05'], after: '2026-01-05' });
        assert.deepStrictEqual(rows[1], { before: '31/02/2026', steps: [], failedAt: 0, failed: '31/02/2026 is not a date written DD/MM/YYYY' });
        assert.strictEqual(rows[2].after, '2026-03-01');
    });

    it('no steps: the value as it came; a column the file hasn\'t: blank', () => {
        assert.deepStrictEqual(mapSample([], 'sku', HEADERS, ROWS)[0], { before: 'SKU-WOOF-001', steps: [], after: 'SKU-WOOF-001' });
        assert.strictEqual(mapSample([], 'gone', HEADERS, ROWS)[0].before, null);
    });

    it('only steps Map offers are taken from the page', () => {
        assert.deepStrictEqual(knownSteps([{ fn: 'trim' }, { fn: 'nope' }, null, 'x', { fn: 'readdate', as: 'dd-mm-yyyy' }]), [{ fn: 'trim' }, { fn: 'readdate', as: 'dd-mm-yyyy' }]);
        assert.deepStrictEqual(knownSteps('trim'), []);
    });

    it('Next to Validate: every row of each column with steps through its steps, once (the translated input)', () => {
        const out = mapTranslate({
            variables: [
                { variable: 'uom', column: 'uom', fns: [{ fn: 'trim' }, { fn: 'upper' }] },
                { variable: 'onHand', column: 'qty', fns: [{ fn: 'readnum', as: 'standard' }, { fn: 'minus', col: 'reserved' }] },
                { variable: 'delivery', column: 'delivery', fns: [{ fn: 'readdate', as: 'dd-mm-yyyy' }] }
            ],
            columns: { uom: [' ea ', 'CS', 'pk'], qty: ['1,428', '40', ''], reserved: ['120', '8', '0'], delivery: ['05/01/2026', '31/02/2026', ''] }
        });
        assert.deepStrictEqual(out.values.uom, ['EA', 'CS', 'PK']);
        assert.deepStrictEqual(out.values.onHand, [1308, 32, null]);
        // (a value a step can't read is kept as it came, for Validate to stop; counted)
        assert.deepStrictEqual(out.values.delivery, ['2026-01-05', '31/02/2026', '']);
        assert.deepStrictEqual(out.unread, { uom: 0, onHand: 0, delivery: 1 });
    });

    it('a step this build doesn\'t offer is never run, and a missing column gives nothing to translate', () => {
        const out = mapTranslate({ variables: [{ variable: 'a', column: 'a', fns: [{ fn: 'nope' }, { fn: 'upper' }] }, { variable: 'b', column: 'gone', fns: [{ fn: 'upper' }] }], columns: { a: ['x'] } });
        assert.deepStrictEqual(out.values, { a: ['X'], b: [] });
    });
});

describe('Map: a variable\'s formula (dobermann#30)', () => {
    const MAPPING = { code: 'sku', unit: 'uom', count: 'qty', held: 'reserved' };
    const UOM = [{ id: 't1', name: 'uom', columns: [{ id: 'a', name: 'tms' }, { id: 'b', name: 'wms' }], rows: [{ a: 'EA', b: 'EACH' }, { a: 'CS', b: 'CASE' }], updatedAt: '' }];

    it('starts from its own value; @ is another variable as mapped; Read number is offered', () => {
        const rows = mapFormulaSample('readnum:standard | subtract:@held', 'count', MAPPING, HEADERS, ROWS, []);
        assert.deepStrictEqual(rows.map(r => r.after), [1308, 32, null]);
        assert.deepStrictEqual(rows[0].before, '1,428');
    });

    it('the builder: the other variables by @, the start headed by the file\'s column; a loop refused, naming them', () => {
        const view = mapFormula({ variable: 'unit', ask: { text: 'trim | upper', pos: null }, mapping: MAPPING, headers: HEADERS, rows: ROWS }, UOM);
        assert.ok(view.ok);
        assert.strictEqual(view.table.columns[0].name, 'uom');
        const loop = mapFormula({ variable: 'count', ask: { text: 'add:@held', pos: null }, mapping: MAPPING, headers: HEADERS, rows: ROWS, others: { held: 'add:@count' } }, UOM);
        assert.strictEqual(loop.ok, false);
        assert.match(loop.problems.join(' '), /(count uses held uses count|held uses count uses held): a loop/);
    });

    it('a list shows the values it holds that no row uses, last, 0 rows: a full outer join (James, 2026-12-02)', () => {
        const all = [['SKU-1', 'EA', '1', '0', ''], ['SKU-2', 'PL', '1', '0', '']];
        const view = mapFormula({ variable: 'unit', ask: { text: 'list:uom tms', pos: null }, mapping: MAPPING, headers: HEADERS, rows: all, allRows: all }, UOM);
        const text = (r: Record<string, { value?: unknown }>) => { const v = (r.s0r?.value ?? r.start?.value) as { text?: string } | undefined; return v?.text; };
        assert.deepStrictEqual(view.table.rows.map(text), ['PL', 'EA', 'CS'], 'the miss, the match, then CS that no row uses');
        const cs = view.table.rows[2] as Record<string, { value?: unknown; unused?: boolean }>;
        assert.strictEqual(cs.s0r.unused, true);
        assert.deepStrictEqual(cs.count.value, { number: 0 });
        assert.deepStrictEqual(view.table.groups?.[2], []);
        assert.match(view.table.summary, /2 distinct · 1 in uom's tms not used/);
    });

    it('a table is named in any case, as the template reads it: list:uom finds UOM, in the Sample and the run (James, 2026-12-02)', () => {
        const upper = [{ ...UOM[0], name: 'UOM' }];
        const sample = mapFormulaSample('list:uom tms', 'unit', MAPPING, HEADERS, [['SKU-1', 'EA', '1', '0', '']], upper);
        assert.strictEqual(sample[0].failed, undefined, String(sample[0].failed));
        const run = mapTranslate({ variables: [{ variable: 'unit', column: 'uom', formula: 'list:uom tms' }], columns: { uom: ['EA', 'PL'] }, mapping: MAPPING }, upper);
        assert.deepStrictEqual(Object.keys(run.failures.unit ?? {}), ['1'], 'only PL fails');
    });

    it('a list or lookup shows the distinct values of the whole file, not its first rows (James, 2026-12-01)', () => {
        const all = [...ROWS, ...Array.from({ length: 30 }, () => ROWS[0]), ['SKU-9', 'PL', '1', '0', '2026-03-01']];
        const list = mapFormula({ variable: 'unit', ask: { text: 'list:uom tms', pos: null }, mapping: MAPPING, headers: HEADERS, rows: ROWS, allRows: all }, UOM);
        assert.ok(list.table.rows.some(r => r.start.value && 'text' in r.start.value && r.start.value.text === 'PL'), 'PL, the last row, is shown');
        // (one line per distinct value, counted: the 31 ' ea ' rows are one line)
        assert.strictEqual(list.rows, 4);
        const ea = list.table.rows.find(r => r.start.value && 'text' in r.start.value && r.start.value.text === ' ea ')!;
        assert.deepStrictEqual(ea.count.value, { number: 31 });
        // (with no list or lookup, the first rows as before)
        const plain = mapFormula({ variable: 'unit', ask: { text: 'trim', pos: null }, mapping: MAPPING, headers: HEADERS, rows: ROWS, allRows: all }, UOM);
        assert.strictEqual(plain.rows, ROWS.length);
    });

    it('the tick over a whole file: each distinct answer once, its first row and how many', () => {
        const out = distinctAnswers([{ before: 'EA', steps: ['EA'], after: 'EA' }, { before: 'PL', steps: [], failedAt: 0, failed: "PL isn't one" }, { before: 'EA', steps: ['EA'], after: 'EA' }]);
        assert.deepStrictEqual(out.map(r => [r.before, r.n, r.count]), [['EA', 0, 2], ['PL', 1, 1]]);
    });

    // #53: the page counts the groups (it has the file) and sends only those; 100,010 rows crossed to the host on every
    // opening of the window before. The groups must give what the whole file gave.
    /** As the page counts them (data-transformer.js wholeFileGroups): each distinct set of `columns`' values once. */
    const pageGroups = (rows: unknown[][], columns: string[]) => {
        const at = columns.map(c => HEADERS.indexOf(c));
        const seen = new Map<string, { row: unknown[]; count: number; first: number }>();
        rows.forEach((row, n) => {
            const picked = at.map(i => (i < 0 ? null : row[i] ?? null));
            const key = JSON.stringify(picked);
            const had = seen.get(key);
            if (had) { had.count += 1; return; }
            const only: unknown[] = HEADERS.map(() => null);
            at.forEach((i, k) => { if (i >= 0) only[i] = picked[k]; });
            seen.set(key, { row: only, count: 1, first: n });
        });
        return [...seen.values()];
    };

    it('#53: the window\'s whole-file counts from the page\'s groups are the same as from the whole file sent', () => {
        const all = [...ROWS, ...Array.from({ length: 30 }, () => ROWS[0]), ['SKU-9', 'PL', '1', '0', '2026-03-01']];
        for (const text of ['list:uom tms', 'trim | upper | list:uom tms', 'lookup:uom tms>wms']) {
            const columns = wholeFileColumns(text, 'unit', MAPPING, HEADERS);
            assert.ok(columns && columns.length, `${text}: the columns to count`);
            const sent = mapFormula({ variable: 'unit', ask: { text, pos: null }, mapping: MAPPING, headers: HEADERS, rows: ROWS, allRows: all }, UOM);
            const counted = mapFormula({ variable: 'unit', ask: { text, pos: null }, mapping: MAPPING, headers: HEADERS, rows: ROWS, groups: pageGroups(all, columns!) }, UOM);
            assert.deepStrictEqual(counted.table, sent.table, text);
            assert.strictEqual(counted.rows, sent.rows, text);
        }
        assert.strictEqual(wholeFileColumns('trim | upper', 'unit', MAPPING, HEADERS), undefined, 'no list or lookup: nothing counted');
    });

    it('#53: Map\'s Sample over the page\'s groups gives each distinct answer, its first row and count, as over the whole file', () => {
        const all = [...ROWS, ...Array.from({ length: 250 }, (_, i) => ['SKU-x', ['EA', 'PL', ' ea '][i % 3], '1', '0', ''])];
        const text = 'trim | upper | list:uom tms';
        const whole = distinctAnswers(mapFormulaSample(text, 'unit', MAPPING, HEADERS, all, UOM));
        const groups = pageGroups(all, wholeFileColumns(text, 'unit', MAPPING, HEADERS)!);
        const counted = groupedAnswers(mapFormulaSample(text, 'unit', MAPPING, HEADERS, groups.map(g => g.row), UOM), groups);
        assert.deepStrictEqual(counted.rows.map(r => [r.before, r.after ?? r.failed, r.n, r.count]), whole.map(r => [r.before, r.after ?? r.failed, r.n, r.count]));
        assert.strictEqual(counted.total, all.length);
    });

    it('a big file (70,000 rows) is grouped once; each keystroke after works on its few distinct values', () => {
        const big = Array.from({ length: 70000 }, (_, i) => [`SKU-${i}`, ['EA', 'CS', 'BX', 'PL'][i % 4], '1', '0', '2026-01-01']);
        const ask = (text: string) => mapFormula({ variable: 'unit', ask: { text, pos: text.length }, mapping: MAPPING, headers: HEADERS, rows: ROWS, allRows: big }, UOM);
        const first = Date.now();
        assert.strictEqual(ask('list:uom tms').rows, 4);
        const grouping = Date.now() - first;
        const typed = Date.now();
        for (const text of ['list:uom tm', 'list:uom tms', 'upper | list:uom tms', 'trim | upper | list:uom tms']) ask(text);
        const keystrokes = (Date.now() - typed) / 4;
        assert.ok(keystrokes < 50, `a keystroke took ${keystrokes} ms (grouping took ${grouping} ms)`);
    });

    it('at Next to Validate: a lookup that doesn\'t find the value fails the row, its value as the formula left it', () => {
        const out = mapTranslate({ variables: [{ variable: 'unit', column: 'uom', formula: 'trim | upper | lookup:uom tms wms' }], columns: { uom: [' ea ', 'CS', 'pk'] }, mapping: MAPPING }, UOM);
        assert.deepStrictEqual(out.values.unit, ['EACH', 'CASE', 'PK']);
        assert.deepStrictEqual(out.failures, { unit: { 2: { value: 'PK', error: 'PK isn\'t in uom\'s tms' } } });
    });

    it('0.5.0\'s steps as a formula: another file column is the variable mapped to it; one no variable is, an input it declares', () => {
        assert.deepStrictEqual(mapStepsToFormula([{ fn: 'readnum', as: 'standard' }, { fn: 'minus', col: 'reserved' }], MAPPING), { ok: true, text: 'readnum:standard | subtract:@held' });
        // (James, 2026-12-01: the Description case: a column no variable is mapped to becomes an input, named bare)
        assert.deepStrictEqual(mapStepsToFormula([{ fn: 'jointext', between: ' ', col: 'delivery' }], MAPPING), { ok: true, text: "join:@ ' ' delivery" });
        // (and reads the file's column of that name, as the 0.5.0 step did)
        assert.deepStrictEqual(mapTranslate({ variables: [{ variable: 'code', column: 'sku', formula: "join:@ ' ' delivery" }], columns: { sku: ['A'], delivery: ['05/01'] }, mapping: MAPPING }).values.code, ['A 05/01']);
    });
});

describe('Map: Update Endpoint Template writes a formula into the template\'s chain (dobermann#30)', () => {
    it('each placeholder of the variable gets the chain; the rest is as it was; the mapping keeps what it keeps (its read steps)', () => {
        const endpoint = {
            name: 'Items', path: '/items/{{sku}}',
            body: '{"uom": "{{uom:string}}", "qty": "{{qty:number >0}}", "total": "{{FX:total:number | @qty | multiply:2}}"}',
            dataLoadingConfig: { columnMappings: { uom: 'UOM' }, columnFunctions: { uom: [{ fn: 'trim' }], qty: [{ fn: 'round', places: 0 }] } }
        };
        const out = chainsIntoEndpoint(endpoint, { uom: 'trim | upper' });
        assert.strictEqual(out.body, '{"uom": "{{uom:string | trim | upper}}", "qty": "{{qty:number >0}}", "total": "{{FX:total:number | @qty | multiply:2}}"}');
        assert.strictEqual(out.path, '/items/{{sku}}');
        assert.deepStrictEqual(out.dataLoadingConfig.columnFunctions, { uom: [{ fn: 'trim' }], qty: [{ fn: 'round', places: 0 }] });
        assert.deepStrictEqual(out.dataLoadingConfig.columnMappings, { uom: 'UOM' });
    });
});

describe('Map: Read number and Read date stay with the mapping (dobermann#30)', () => {
    it('a formula split: its read steps for the mapping, the rest for the template', () => {
        assert.deepStrictEqual(splitReadSteps('readnum:currency | multiply:1.1 | round:2'), { read: [{ fn: 'readnum', as: 'currency' }], rest: 'multiply:1.1 | round:2' });
        assert.deepStrictEqual(splitReadSteps('trim | readdate:dd/mm/yyyy'), { read: [{ fn: 'readdate', as: 'dd-mm-yyyy' }], rest: 'trim' });
        assert.deepStrictEqual(splitReadSteps('readdate:iso'), { read: [{ fn: 'readdate', as: 'iso_8601' }], rest: '' });
        assert.deepStrictEqual(splitReadSteps('trim | upper'), { read: [], rest: 'trim | upper' });
    });

    it('written to the template, only the rest; the mapping keeps the read steps, which Map works out before the template\'s chain', () => {
        const endpoint = { body: '{"cost": "{{cost:number}}"}', dataLoadingConfig: { columnFunctions: { cost: [{ fn: 'readnum', as: 'currency' }] } } };
        const split = splitReadSteps('readnum:currency | multiply:1.1 | round:2');
        const out = chainsIntoEndpoint(endpoint, { cost: split.rest });
        assert.strictEqual(out.body, '{"cost": "{{cost:number | multiply:1.1 | round:2}}"}');
        assert.deepStrictEqual(out.dataLoadingConfig.columnFunctions, { cost: [{ fn: 'readnum', as: 'currency' }] });
    });

    it('a template never reads a file: the editor (the one reader) and the run say so', async () => {
        assert.strictEqual(TemplateRules.readContent('d:date | readdate:dd/mm/yyyy').error, "readdate reads a file: use it on Run Batch's Map");
        assert.strictEqual(TemplateRules.readContent('c:number | readnum:currency | round:2').error, "readnum reads a file: use it on Run Batch's Map");
        const result = await new TemplateParser().processTemplateAsync(JSON.stringify({ d: '{{d:date | readdate:dd/mm/yyyy}}' }), { d: '25/11/2026' });
        assert.strictEqual(result.success, false);
        assert.match(String(result.error), /readdate reads a file: use it on Run Batch's Map/);
    });
});

