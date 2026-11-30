// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Query's formulas (dobermann#30, query-formula.ts): a column's, a key's and a calculated column's formula run on the
 * engine; a query saved in 0.5.0 opens converted, giving the same values; steps that can't be written as a formula
 * stay as they were.
 *   npm run test:core
 */
import * as assert from 'assert';
import { QueryEngine } from '../../../services/engine/engine';
import { localEngineHost } from '../../../services/engine/engine-host';
import { buildQuery, loadLookupByName, loadLookupTable, loadView } from '../../../services/query/query-new-engine';
import { convertSavedQuery, calcNames } from '../../../services/query/query-formula';
import type { QuerySpec } from '../../../services/query/query-types';

type Row = Record<string, string | number | null>;
const ROWS: Row[] = [{ sku: ' a-1 ', qty: 2, uom: 'EA' }, { sku: 'b-2', qty: 5, uom: 'DZ' }];
const UOM = { id: 't1', name: 'uom', columns: [{ id: 'c1', name: 'tms' }, { id: 'c2', name: 'wms' }], rows: [{ c1: 'EA', c2: 'EACH' }], updatedAt: '' };

async function run(spec: QuerySpec): Promise<unknown[][]> {
    const engine = new QueryEngine();
    loadView(engine, 'vA', ['sku', 'qty', 'uom'], ROWS);
    loadLookupTable(engine, UOM);
    await loadLookupByName(localEngineHost(engine), UOM);
    const out = await engine.run(buildQuery(spec).query);
    assert.ok('result' in out, JSON.stringify(out));
    return engine.read(out.result, 0, 10).rows;
}
const VIEWS = [{ id: 'vA', name: 'Stock', columns: ['sku', 'qty', 'uom'] }];

describe('Query: formulas', () => {
    it('a column\'s formula, a lookup by name, and a calculated column by View.column, on the engine', async () => {
        const spec: QuerySpec = {
            views: VIEWS, joins: [],
            select: [{ view: 'vA', column: 'sku', chain: '@sku | trim | upper' }, { view: 'vA', column: 'uom', chain: '@uom | lookup:uom tms wms' }, { view: '', column: 'more' }],
            calc: [{ name: 'more', chain: "@Stock.qty | if:>3 'many' 'few'" }]
        };
        assert.deepStrictEqual(await run(spec), [['A-1', 'EACH', 'few'], ['B-2', 'DZ', 'many']]);
    });

    it('a query saved in 0.5.0 opens converted, giving the same values; steps that can\'t be written as one stay', async () => {
        const saved: { joins: never[]; select: { view: string; column: string; fns?: unknown[]; chain?: string }[]; calc: { name: string; start?: unknown; steps?: unknown[]; chain?: string }[] } = {
            joins: [],
            select: [
                { view: 'vA', column: 'sku', fns: [{ fn: 'trim' as const }, { fn: 'upper' as const }] },
                { view: 'vA', column: 'uom', fns: [{ fn: 'translate' as const, table: 't1', from: 'c1', to: 'c2' }] },
                { view: 'vA', column: 'qty', fns: [{ fn: 'translate' as const, table: 'gone', from: 'c1', to: 'c2' }] },
                { view: '', column: 'left' }
            ],
            calc: [{ name: 'left', start: { value: 10 }, steps: [{ fn: 'subfrom' as const, col: 'vA\nqty' }] }]
        };
        const before = await run({ views: VIEWS, ...JSON.parse(JSON.stringify(saved)) });
        assert.strictEqual(convertSavedQuery(saved as never, VIEWS, [UOM]), true);
        assert.strictEqual(saved.select[0].chain, '@sku | trim | upper');
        assert.strictEqual(saved.select[1].chain, '@uom | lookup:uom tms wms');
        assert.ok(!('chain' in saved.select[2]) && saved.select[2].fns, 'a table no longer there: the steps stay');
        // (Subtract from: `x | subfrom:o` is o − x, here qty − 10)
        assert.strictEqual(saved.calc[0].chain, '@Stock.qty | subtract:10');
        assert.deepStrictEqual(await run({ views: VIEWS, ...saved } as QuerySpec), before);
    });

    it('the names a calculated column can use: View.column (a run as BL.column) and the other calculated columns', () => {
        const names = calcNames([{ id: 'v1', name: 'Stock', run: 'BL', columns: ['qty'] }, { id: 'v2', name: 'Bins', columns: ['bin'] }], [{ name: 'x' }]);
        assert.deepStrictEqual([...names], [['BL.qty', 'v1\nqty'], ['Bins.bin', 'v2\nbin'], ['x', 'calc:x']]);
    });
});
