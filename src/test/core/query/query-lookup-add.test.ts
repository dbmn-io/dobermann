// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A lookup in the formula builder (dobermann#30), and its "+ Add" (James, 2026-11-23, kept): the builder's table says
 * each value before and after, which ones aren't in the From column (and which are in it twice); a value added from
 * there becomes a row of the lookup table, and asked again it is looked up. A saved Translate values opens as `lookup`.
 *   npm run test:core
 */
import * as assert from 'assert';
import { QueryController } from '../../../screens/query/query.controller';
import { ScreenSession } from '../../../screens/screen-session';
import { LookupTablesStore } from '../../../services/lookup-tables/lookup-tables';
import { MemoryKeyValueStore } from '../../../platform/memory/memory-key-value-store';
import type { SavedQuery } from '../../../services/query/query-store';

type Msg = Record<string, unknown> & { type: string };
type Cell = { value?: unknown; miss?: { value: string }; twice?: string; count?: { value: unknown } };

describe('Query: a lookup in the builder, and "+ Add" (a value not in the lookup table)', function () {
    this.timeout(20000);

    async function setUp(saved?: unknown[], more: Array<{ sku: string; uom: string }> = []) {
        const lookups = new LookupTablesStore(new MemoryKeyValueStore());
        const uom = await lookups.create('UOM', ['TMS', 'WMS']);
        await lookups.save({ ...uom, rows: [{ c1: 'EA', c2: 'EACH' }, { c1: 'BX', c2: 'BOX' }, { c1: 'BX', c2: 'BOX2' }] });
        const files = { vA: { columns: ['sku', 'uom'], rows: [{ sku: 'S1', uom: 'EA' }, { sku: 'S2', uom: 'DZ' }, { sku: 'S3', uom: 'BX' }, { sku: 'S4', uom: 'gr' }, ...more] } };
        const uomColumn = saved ? { view: 'vA', column: 'uom', fns: saved.map(f => (f === 'translate' ? { fn: 'translate', table: uom.id, from: 'c1', to: 'c2' } : f)) } : { view: 'vA', column: 'uom' };
        const query = { id: 'qry-uom', name: 'Units', reached: 4, createdAt: '', updatedAt: '', joins: [], sources: [{ id: 'vA', name: 'Stock', endpointId: '', endpointName: 'stock.csv', view: '', executionId: '', isBatch: false, environment: '', executedAt: '2026-11-23T00:00:00Z', file: { name: 'stock.csv' } }], select: [{ view: 'vA', column: 'sku' }, uomColumn] } as unknown as SavedQuery;
        const store = new Map<string, unknown>([['queries', [query]]]);
        const seen: Msg[] = [];
        const session = new ScreenSession({ post: (m: Msg) => { seen.push(m); } } as never, { openExternal() { /* */ } } as never);
        const ports = {
            metadata: { getUnifiedExecutionHistory: async () => [] },
            environments: { getEnvironment: async () => undefined, getEnvironments: async () => [], listEnvironments: async () => [] },
            endpoints: { getEndpoint: async () => undefined, updateEndpoint: async () => undefined },
            state: { get: (k: string) => store.get(k), update: async (k: string, v: unknown) => { store.set(k, v); } },
            toast: { info() { /* */ }, warn() { /* */ }, error() { /* */ } },
            logger: { log() { /* */ }, error() { /* */ } },
            host: { close() { /* */ }, openConsole: async () => { /* */ } },
            lookups,
            queryFiles: { read: async (_q: string, view: string) => files[view as 'vA'], save: async () => { /* */ }, remove: async () => { /* */ } }
        };
        const controller = new QueryController(session, ports as never, { queryId: query.id, start: 'results' });
        await controller.handleMessage({ type: 'query.ready' } as never);
        /** The builder's table on uom for a formula: each row's start, and its last step's cell. */
        const builder = async (seq: number, text: string) => {
            await controller.handleMessage({ type: 'query.formula', seq, target: { kind: 'column', view: 'vA', column: 'uom' }, ask: { text, pos: null } } as never);
            const got = [...seen].reverse().find(m => m.type === 'query.formula' && m.seq === seq) as Msg & { view: { table: { columns: { id: string; kind: string }[]; rows: Record<string, Cell>[] } }; error?: string };
            assert.strictEqual(got.error, undefined, got.error);
            // (the last step's; a lookup's lines are distinct values, counted in a column after it, James 2026-12-01)
            const last = got.view.table.columns.filter(c => c.kind !== 'count').pop()!.id;
            lastView = got.view as never;
            return new Map(got.view.table.rows.map(r => [String((r.start.value as { text: string }).text), r[last]]));
        };
        let lastView: { table: { summary: string; rows: Record<string, Cell & { value?: unknown }>[] } } | undefined;
        return { controller, lookups, uom, seen, store, builder, view: () => lastView! };
    }

    it('a formula that starts with a function starts from the column the window is on (James, 2026-12-17: "I just want to add a prefix to this SKU ID")', async () => {
        const { builder, controller, view } = await setUp();
        // (typed with no @uom before it, and with join's colon left out)
        const by = await builder(1, "join 'ACAU-' @");
        assert.strictEqual((view() as unknown as { ok: boolean }).ok, true);
        // each row starts from its own uom, not from the view's first column
        assert.deepStrictEqual([...by.keys()].sort(), ['BX', 'DZ', 'EA', 'gr']);
        assert.deepStrictEqual(by.get('EA'), { value: { text: 'ACAU-EA' } });
        // and the same formula with the column written first reads the same
        assert.deepStrictEqual((await builder(2, "@uom | join 'ACAU-' @")).get('EA'), { value: { text: 'ACAU-EA' } });
        controller.dispose();
    });

    it('each value before and after; DZ not in TMS; BX in it twice (the first row\'s)', async () => {
        const { builder, controller } = await setUp();
        const by = await builder(1, '@uom | lookup:UOM TMS WMS');
        assert.deepStrictEqual(by.get('EA'), { value: { text: 'EACH' } });
        assert.deepStrictEqual(by.get('DZ'), { value: { text: 'DZ' }, miss: { table: 'UOM', from: 'TMS', to: 'WMS', value: 'DZ' } });
        assert.deepStrictEqual(by.get('BX'), { value: { text: 'BOX' }, twice: '2 matches, first one used: BOX, BOX2' });
        controller.dispose();
    });

    it('a lookup works on each distinct value of the whole view, counted (James, 2026-12-01: "the ENTIRE dataset")', async () => {
        const many = Array.from({ length: 40 }, (_, i) => ({ sku: `T${i}`, uom: i % 2 ? 'EA' : 'DZ' }));
        const { builder, controller, view } = await setUp(undefined, [...many, { sku: 'LAST', uom: 'PL' }]);
        const by = await builder(5, '@uom | lookup:UOM TMS WMS');
        assert.deepStrictEqual([...by.keys()].sort(), ['BX', 'DZ', 'EA', 'PL', 'gr']);
        const count = (v: string) => (view().table.rows.find(r => (r.start.value as { text: string }).text === v)!.count!.value as { number: number }).number;
        assert.strictEqual(count('EA'), 21);
        assert.strictEqual(count('DZ'), 21);
        assert.strictEqual(count('PL'), 1);
        assert.match(view().table.summary, /23 not in UOM · 5 distinct$/);
        controller.dispose();
    });

    it('a function before the lookup (upper): what was looked up, and what "+ Add" adds, is the value as it reached it', async () => {
        const { builder, controller } = await setUp();
        const by = await builder(3, '@uom | upper | lookup:UOM TMS WMS');
        assert.deepStrictEqual(by.get('gr'), { value: { text: 'GR' }, miss: { table: 'UOM', from: 'TMS', to: 'WMS', value: 'GR' } });
        controller.dispose();
    });

    it('a saved Translate values opens as lookup, and Results shows a value it didn\'t find unchanged', async () => {
        const { controller, store, seen } = await setUp([{ fn: 'upper' }, 'translate']);
        assert.strictEqual((store.get('queries') as SavedQuery[])[0].select?.[1].chain, '@uom | upper | lookup:UOM TMS WMS');
        await controller.handleMessage({ type: 'query.rows', seq: 1, offset: 0, limit: 50, search: '', sort: null, filter: {} } as never);
        const data = [...seen].reverse().find(m => m.type === 'query.rowsData') as Msg & { rows: unknown[][] };
        assert.deepStrictEqual(data.rows.map(r => r[1]), ['EACH', 'DZ', 'BOX', 'GR']);
        controller.dispose();
    });

    it('"+ Add" DZ as DOZEN: a row of the table; asked again, DZ is looked up; added twice, refused in words', async () => {
        const { controller, lookups, uom, seen, builder } = await setUp();
        await builder(1, '@uom | lookup:UOM TMS WMS');
        await controller.handleMessage({ type: 'query.addLookupRow', seq: 7, table: 'UOM', from: 'TMS', to: 'WMS', value: 'DZ', out: 'DOZEN' } as never);
        assert.deepStrictEqual(seen.filter(m => m.type === 'query.lookupRowAdded').pop(), { type: 'query.lookupRowAdded', seq: 7, ok: true });
        assert.deepStrictEqual((await lookups.get(uom.id))?.rows.at(-1), { c1: 'DZ', c2: 'DOZEN' });
        assert.deepStrictEqual((await builder(2, '@uom | lookup:UOM TMS WMS')).get('DZ'), { value: { text: 'DOZEN' } });
        await controller.handleMessage({ type: 'query.addLookupRow', seq: 8, table: 'UOM', from: 'TMS', to: 'WMS', value: 'DZ', out: 'DOZ' } as never);
        const refused = seen.filter(m => m.type === 'query.lookupRowAdded').pop() as Msg & { ok: boolean; error: string };
        assert.strictEqual(refused.ok, false);
        assert.match(refused.error, /DZ is in TMS already/);
        controller.dispose();
    });
});
