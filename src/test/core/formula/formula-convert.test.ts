// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Steps saved in 0.5.0 as formulas (dobermann#30, the rules in dbmn-platform#481): every old step id,
 * written as the formula, read back, and run on Query's engine beside the old steps: the same values.
 *   npm run test:core
 */
import * as assert from 'assert';
import { QueryEngine } from '../../../services/engine/engine';
import { localEngineHost } from '../../../services/engine/engine-host';
import type { Expr } from '../../../services/engine/engine-types';
import type { ColumnFn, OtherValue } from '../../../services/column-functions/column-functions';
import { CALC_ID, calcExprs } from '../../../services/query/calc-steps';
import { loadLookupInto, loadViewInto, lookupTableName } from '../../../services/query/query-new-engine';
import {
    calcToFormula, compileFormula, evaluateRow, formulaToSteps, lookupTablesByName, parseFormula, stepsToFormula,
    type ConvertNames, type FormulaValue
} from '../../../services/formula';

type Row = Record<string, string | number | null>;
/** The step tests' rows (query-calc-steps.test.ts), with a code, a unit and a number written as text. */
const ROWS: Row[] = [
    { a: 20, b: 3, c: 2, s: ' ab-1 ', t: 'x', d: 'line one\r\nline two\nthree', u: 'EA', z: '0042', n: '7.5' },
    { a: 7, b: null, c: 1, s: '', t: 'HOLD', d: 'plain', u: 'cs', z: null, n: 'abc' },
    { a: -4, b: 0, c: 0.5, s: 'Émile', t: '', d: '', u: null, z: '000', n: ' 12 ' }
];
const COLUMNS = Object.keys(ROWS[0]);
const TABLES = [{ id: 't1', name: 'units', columns: [{ id: 'k1', name: 'tms' }, { id: 'k2', name: 'wms' }], rows: [{ k1: 'EA', k2: 'EACH' }, { k1: 'cs', k2: 'CASE' }], updatedAt: '' }];

/** Old steps save columns by id: here a column's id is `id:<name>`, so a name written from an id shows. */
const NAMES: ConvertNames = {
    column: id => (id.startsWith('id:') ? id.slice(3) : undefined),
    table: id => TABLES.find(t => t.id === id)
};
const col = (name: string): OtherValue => ({ col: `id:${name}` });
const OPTS = { columns: COLUMNS, tables: TABLES.map(t => ({ name: t.name, columns: t.columns.map(c => c.name) })), valueStart: true };

interface Case { start: OtherValue; steps: ColumnFn[]; text?: string }

/** Each case's values: the old steps on the engine, and the formula (written, then read back) on the engine and in memory. */
async function both(cases: Case[]): Promise<{ old: FormulaValue[]; formula: FormulaValue[]; memory: FormulaValue[]; text: string }[]> {
    const engine = new QueryEngine();
    const host = localEngineHost(engine);
    await loadViewInto(host, 'v', COLUMNS, ROWS);
    for (const t of TABLES) await loadLookupInto(host, t);
    const byId = (id: string): Expr => ({ column: id.slice(3), of: 'v' });
    const lookup = (table: string, from: string, to: string) => {
        const t = TABLES.find(x => x.name === table)!;
        const id = (name: string) => t.columns.find(c => c.name === name)!.id;
        return { table: lookupTableName(t.id), from: id(from), to: id(to) };
    };
    const texts: string[] = [];
    const columns: { name: string; value: Expr }[] = [];
    const chains = cases.map((c, k) => {
        const old = calcExprs([{ name: 'r', start: c.start, steps: c.steps }], byId, id => ({ value: lookupTableName(id) })).get('r')!;
        const conv = calcToFormula(c, NAMES);
        assert.ok(conv.ok, `${JSON.stringify(c)}: ${conv.ok ? '' : conv.error}`);
        if (c.text !== undefined) assert.strictEqual(conv.text, c.text);
        const read = parseFormula(conv.text, OPTS);
        assert.ok(read.ok, `${conv.text}: ${JSON.stringify(read.problems)}`);
        texts.push(conv.text);
        columns.push({ name: `old${k}`, value: old }, { name: `new${k}`, value: compileFormula(read.chain!, { column: n => ({ column: n, of: 'v' }), lookup }) });
        return read.chain!;
    });
    const out = await engine.run({ steps: [{ as: 'rows', select: 'v', columns }], result: 'rows' });
    assert.ok('result' in out, JSON.stringify(out));
    const rows = engine.read(out.result, 0, ROWS.length).rows;
    const tables = lookupTablesByName(TABLES);
    return cases.map((_, k) => ({
        old: rows.map(r => r[2 * k]), formula: rows.map(r => r[2 * k + 1]), text: texts[k],
        memory: ROWS.map(r => evaluateRow(chains[k], { column: n => r[n], tables }).value)
    }));
}

async function same(cases: Case[]): Promise<void> {
    const got = await both(cases);
    got.forEach((g, k) => {
        assert.deepStrictEqual(g.formula, g.old, `${g.text} (engine) from ${JSON.stringify(cases[k].steps)}`);
        assert.deepStrictEqual(g.memory, g.old, `${g.text} (memory)`);
    });
}

describe('Formula: steps saved in 0.5.0', () => {
    it('every old step id, renamed where its name changed, gives the same values', async () => {
        await same([
            { start: col('s'), steps: [{ fn: 'trim' }], text: '@s | trim' },
            { start: col('s'), steps: [{ fn: 'upper' }], text: '@s | upper' },
            { start: col('s'), steps: [{ fn: 'lower' }], text: '@s | lower' },
            { start: col('z'), steps: [{ fn: 'ltrimZeros' }], text: '@z | dropzeros' },
            { start: col('a'), steps: [{ fn: 'text' }], text: '@a | text' },
            { start: col('n'), steps: [{ fn: 'number' }], text: '@n | number' },
            { start: col('s'), steps: [{ fn: 'first', n: 2 }], text: '@s | first:2' },
            { start: col('s'), steps: [{ fn: 'last', n: 3 }], text: '@s | last:3' },
            { start: col('s'), steps: [{ fn: 'replace', from: '-', to: '' }], text: "@s | replace:'-' ''" },
            { start: col('s'), steps: [{ fn: 'replace', from: "'", to: "it's" }], text: "@s | replace:'''' 'it''s'" },
            { start: col('u'), steps: [{ fn: 'translate', table: 't1', from: 'k1', to: 'k2' }], text: '@u | lookup:units tms wms' },
            { start: col('d'), steps: [{ fn: 'breaks' }], text: '@d | oneline' },
            { start: col('t'), steps: [{ fn: 'ifblank', use: 'none' }], text: "@t | if:blank 'none'" },
            { start: col('t'), steps: [{ fn: 'ifis', is: 'HOLD', then: 'On hold', else: '' }], text: "@t | if:=='HOLD' 'On hold'" },
            { start: col('t'), steps: [{ fn: 'ifis', is: 'HOLD', then: 'On hold', else: 'Free' }], text: "@t | if:=='HOLD' 'On hold' 'Free'" },
            { start: col('a'), steps: [{ fn: 'plus', ...col('b') }], text: '@a | add:@b' },
            { start: col('a'), steps: [{ fn: 'minus', value: 5 }], text: '@a | subtract:5' },
            { start: col('a'), steps: [{ fn: 'times', value: 1.1 }], text: '@a | multiply:1.1' },
            { start: col('a'), steps: [{ fn: 'divide', ...col('c') }], text: '@a | divide:@c' },
            { start: col('a'), steps: [{ fn: 'divide', value: '4' }], text: "@a | divide:'4'" },
            { start: col('a'), steps: [{ fn: 'pct', ...col('c') }], text: '@a | pctfrom:@c' },
            { start: col('n'), steps: [{ fn: 'round', places: 1 }], text: '@n | round:1' },
            { start: col('t'), steps: [{ fn: 'jointext', between: ' · ', ...col('a') }], text: "@t | join:' · ' @a" },
            { start: col('t'), steps: [{ fn: 'jointext', between: '-', value: 'end' }], text: "@t | join:'-' 'end'" }
        ]);
    });

    it('Subtract from and Divide into: the chain restarts from the other side, the chain so far in brackets', async () => {
        await same([
            { start: col('b'), steps: [{ fn: 'subfrom', ...col('a') }], text: '@a | subtract:@b' },
            { start: col('b'), steps: [{ fn: 'divinto', ...col('a') }], text: '@a | divide:@b' },
            // (the step tests' a − (b + c) and a ÷ (b + c))
            { start: col('b'), steps: [{ fn: 'plus', ...col('c') }, { fn: 'subfrom', ...col('a') }], text: '@a | subtract:(@b | add:@c)' },
            { start: col('b'), steps: [{ fn: 'plus', ...col('c') }, { fn: 'divinto', ...col('a') }, { fn: 'round', places: 2 }], text: '@a | divide:(@b | add:@c) | round:2' },
            // (from a typed value: a calculated column may start from one)
            { start: col('c'), steps: [{ fn: 'subfrom', value: 100 }], text: '100 | subtract:@c' },
            { start: { value: 10 }, steps: [{ fn: 'divinto', value: 100 }], text: '100 | divide:10' },
            // (a second Subtract from, with a bracket already in the chain: × −1, the same number)
            { start: col('b'), steps: [{ fn: 'plus', ...col('c') }, { fn: 'subfrom', ...col('a') }, { fn: 'subfrom', value: 50 }], text: '@a | subtract:(@b | add:@c) | subtract:50 | multiply:-1' }
        ]);
    });

    it("a column's functions with no typed start write a value it restarts from in brackets", () => {
        const r = stepsToFormula(col('c'), [{ fn: 'subfrom', value: 100 }], NAMES);
        assert.deepStrictEqual(r.ok && r.text, '(100) | subtract:@c');
        assert.ok(parseFormula('(100) | subtract:@c', { columns: COLUMNS }).ok);
    });

    it("Divide into after a bracket can't be one formula: it isn't converted, and says why", () => {
        const r = calcToFormula({ start: col('b'), steps: [{ fn: 'plus', ...col('c') }, { fn: 'subfrom', ...col('a') }, { fn: 'divinto', value: 50 }] }, NAMES);
        assert.deepStrictEqual(r, { ok: false, error: "Divide into can't be written as one formula here: make the part before it a calculated column" });
    });

    it('Map\'s steps start from the column\'s own value; a lookup table or column that is gone stops it', () => {
        const r = stepsToFormula('self', [{ fn: 'trim' }, { fn: 'readnum', as: 'currency' }, { fn: 'readdate', as: 'dd-mm-yyyy' }], NAMES);
        assert.deepStrictEqual(r.ok && r.text, 'trim | readnum:currency | readdate:dd/mm/yyyy');
        assert.deepStrictEqual(stepsToFormula('self', [{ fn: 'subfrom', value: 1 }], NAMES), { ok: true, chain: { start: { kind: 'self' }, steps: [
            { fn: 'subtract', other: { kind: 'number', value: 1 } }, { fn: 'multiply', other: { kind: 'number', value: -1 } }] }, text: 'subtract:1 | multiply:-1' });
        assert.strictEqual(stepsToFormula('self', [{ fn: 'divinto', value: 1 }], NAMES).ok, false);
        assert.deepStrictEqual(stepsToFormula(col('u'), [{ fn: 'translate', table: 'gone', from: 'k1', to: 'k2' }], NAMES), { ok: false, error: 'A step uses a lookup table that is no longer there (gone)' });
        assert.deepStrictEqual(stepsToFormula(col('u'), [{ fn: 'plus', col: 'x:gone' }], NAMES), { ok: false, error: 'A step uses a column that is no longer there (x:gone)' });
    });

    it('a calculated column that uses another: its name, from calc:<name>', () => {
        const r = calcToFormula({ start: { col: CALC_ID('total') }, steps: [{ fn: 'subfrom', col: 'id:a' }] }, { column: id => (id.startsWith('calc:') ? id.slice(5) : id.slice(3)) });
        assert.deepStrictEqual(r.ok && r.text, '@a | subtract:@total');
    });

    it('If blank is now the one blank: a value of only hidden characters is blank too (the one change)', () => {
        const r = calcToFormula({ start: col('t'), steps: [{ fn: 'ifblank', use: 'none' }] }, NAMES);
        assert.ok(r.ok);
        assert.strictEqual(evaluateRow(r.chain, { column: () => ' ' }).value, 'none');
    });

    it('a formula back to 0.5.0 steps where they say exactly the same; not where they would not', async () => {
        const ids = { column: (n: string) => `id:${n}`, table: (n: string) => TABLES.find(t => t.name === n) };
        const back = (text: string) => formulaToSteps(parseFormula(text, OPTS).chain!, ids);
        for (const text of ['@s | trim | upper | first:2', "@t | if:=='HOLD' 'On hold' 'Free'", '@u | lookup:units tms wms', "@a | add:@b | pctfrom:@c | round:1 | join:' ' 'x'"]) {
            const r = back(text);
            assert.ok(r.ok, text);
            assert.ok(r.start !== 'self');
            const conv = calcToFormula({ start: r.start, steps: r.steps }, NAMES);
            assert.deepStrictEqual(conv.ok && conv.text, text);
            await same([{ start: r.start, steps: r.steps }]);
        }
        for (const text of ["@t | if:blank 'x'", '@a | add:(@b | add:1)', "@t | if:>1 'x'", '@s | length', "@t | if:='HOLD' 'x'", "@t | if:=='HOLD' @a"]) assert.strictEqual(back(text).ok, false, text);
    });
});
