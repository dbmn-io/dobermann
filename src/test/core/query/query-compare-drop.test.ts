// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A view's slot dragged onto the compare: what it becomes (query-compare-drop.ts), and the host doing it
 * (query.controller.ts query.joinCompare).
 *   npm run test:core
 */
import * as assert from 'assert';
import { compareDrops, readsAs, type CompareDropView } from '../../../services/query/query-compare-drop';
import { QueryController } from '../../../screens/query/query.controller';
import { ScreenSession } from '../../../screens/screen-session';
import type { SavedQuery } from '../../../services/query/query-store';

const v = (id: string, over: Partial<CompareDropView> = {}): CompareDropView => ({ id, name: id, file: false, endpointId: 'inv', view: 'DEFAULT', ...over });
const next = () => 'C2';

describe('Query: a view dragged onto the compare (the rules)', () => {
    const views = [
        v('inventory'), v('c1', { runOf: 'inventory' }),
        v('carriers', { endpointId: 'car' }),
        v('left', { name: 'inventory_2' }),
        v('file', { file: true, endpointId: undefined, view: '' })
    ];
    const members = ['inventory', 'c1'];

    it('a result of the same endpoint and View is the next run; any other view, a file too, is compared in its own slot', () => {
        assert.deepStrictEqual(compareDrops(views, members, next), [
            { view: 'carriers', onto: 'inventory', as: 'view', says: 'Compare with inventory' },
            { view: 'left', onto: 'inventory', as: 'run', says: 'C2 of inventory' },
            { view: 'file', onto: 'inventory', as: 'view', says: 'Compare with inventory' }
        ]);
        assert.strictEqual(readsAs(v('a'), v('b', { view: 'OTHER' })), false);
        assert.strictEqual(readsAs(v('f', { file: true }), v('b')), false);
        assert.strictEqual(readsAs(v('a'), v('f', { file: true })), false);
    });

    it('one view\'s runs to a query: a second result of a view compared in its own slot is not made its run', () => {
        // carriers is in inventory's compare as a view of its own; another carriers result is dragged onto it
        const all = [v('inventory'), v('c1', { runOf: 'inventory' }), v('carriers', { endpointId: 'car' }), v('carriers_2', { endpointId: 'car' })];
        const drops = compareDrops(all, ['inventory', 'c1', 'carriers'], next).filter(d => d.view === 'carriers_2');
        assert.deepStrictEqual(drops.map(d => [d.onto, d.as]), [['inventory', 'view'], ['carriers', 'view']]);
    });

    it('no compare: nothing to drop on; a full compare says so; a view with runs, or in the compare, is not dragged in', () => {
        assert.deepStrictEqual(compareDrops(views, [], next), []);
        const full = compareDrops(views, ['inventory', 'c1', 'x', 'y'], next);
        assert.ok(full.length > 0 && full.every(d => d.as === '' && d.says === 'The compare is full: 4 runs and views'));
        assert.ok(compareDrops(views, members, next).every(d => d.view !== 'inventory' && d.view !== 'c1'));
    });
});

type Msg = Record<string, unknown> & { type: string };
const memory = () => { const m = new Map<string, unknown>(); return { get: <T>(k: string) => m.get(k) as T, update: async (k: string, val: unknown) => { m.set(k, val); } }; };
const file = (id: string, name: string) => ({ id, name, endpointId: '', endpointName: `${name}.csv`, view: '', executionId: '', isBatch: false, environment: '', executedAt: '', file: { name: `${name}.csv` } });
const FILES: Record<string, string[]> = { vOther: ['SKU', 'bin'] };

async function open(extra: Record<string, unknown>[] = []) {
    const state = memory();
    // (files stand in for results here: the first two are told to read as one endpoint below)
    await state.update('queries', [{
        id: 'qry-c', name: 'Stock', reached: 2, createdAt: '2026-12-17T00:00:00Z', updatedAt: '2026-12-17T00:00:00Z',
        sources: [
            { ...file('vBase', 'inventory'), file: undefined, endpointId: 'inv', executionId: 'r1' },
            { ...file('vRun', 'inventory_C1'), file: undefined, endpointId: 'inv', executionId: 'r2', runOf: 'vBase', run: 'C1' },
            { ...file('vSame', 'inventory_2'), file: undefined, endpointId: 'inv', executionId: 'r3' }, file('vOther', 'bins'), ...extra
        ],
        joins: [
            { view: 'vRun', kind: 'compare', on: [{ left: { parts: [{ view: 'vBase', column: 'sku' }] }, right: { parts: [{ view: 'vRun', column: 'sku' }] } }] },
            { view: 'vSame', kind: 'left', on: [] }, { view: 'vOther', kind: 'left', on: [] }
        ]
    } as unknown as SavedQuery]);
    const seen: Msg[] = [], warned: string[] = [], told: string[] = [];
    const session = new ScreenSession({ post: (m: Msg) => { seen.push(m); } } as never, { openExternal() { /* */ } } as never);
    const ports = {
        metadata: { getUnifiedExecutionHistory: async () => [], getExecution: async () => null, getBatchExecution: async () => null, getExecutionsByEndpoint: async () => [] },
        environments: { getEnvironment: async () => undefined, getEnvironments: async () => [], listEnvironments: async () => [] },
        endpoints: { getEndpoint: async () => undefined, updateEndpoint: async () => undefined },
        state, toast: { info(t: string) { told.push(t); }, warn(t: string) { warned.push(t); }, error() { /* */ } }, logger: { log() { /* */ }, error() { /* */ } },
        host: { close() { /* */ }, openConsole: async () => { /* */ } },
        queryFiles: { read: async (_q: string, id: string) => ({ columns: FILES[id] ?? ['sku', 'qty'], rows: [Object.fromEntries((FILES[id] ?? ['sku', 'qty']).map(c => [c, 'A']))] }), save: async () => { /* */ }, remove: async () => { /* */ } }
    };
    const controller = new QueryController(session, ports as never, { queryId: 'qry-c' });
    // The two results' rows, as if read (no History behind this test)
    const loaded = (controller as unknown as { loaded: Map<string, unknown> }).loaded;
    const rows = { columns: ['sku', 'qty'], rows: [{ sku: 'A', qty: 1 }], rowBasis: 'root' };
    loaded.set('vBase', rows); loaded.set('vRun', rows); loaded.set('vSame', rows);
    await controller.handleMessage({ type: 'query.ready' } as never);
    loaded.set('vBase', rows); loaded.set('vRun', rows); loaded.set('vSame', rows);
    const last = (type: string) => [...seen].reverse().find(m => m.type === type);
    const saved = () => (state.get<SavedQuery[]>('queries') ?? [])[0];
    return { controller, loaded, warned, told, last, saved };
}

describe('Query: a view dragged onto the compare (the host)', function () {
    this.timeout(20000);

    it('the page is told what each view on its own would be on the compare', async () => {
        const { controller, loaded, last } = await open();
        void loaded;
        const drops = (last('query.state') as Msg & { compareDrops: { view: string; as: string; says: string }[] }).compareDrops;
        assert.deepStrictEqual(drops.map(d => [d.view, d.as, d.says]), [['vSame', 'run', 'C2 of inventory'], ['vOther', 'view', 'Compare with inventory']]);
        controller.dispose();
    });

    it('a result of the same endpoint, dropped: the view\'s next run, named as a run, on the compare\'s key', async () => {
        const { controller, saved } = await open();
        await controller.handleMessage({ type: 'query.joinCompare', id: 'vSame', onto: 'vBase' } as never);
        const s = saved().sources.find(x => x.id === 'vSame')!;
        assert.deepStrictEqual([s.runOf, s.run, s.name], ['vBase', 'C2', 'inventory_C2']);
        const join = saved().joins.find(j => j.view === 'vSame')!;
        assert.strictEqual(join.kind, 'compare');
        assert.deepStrictEqual(join.on.map(p => [p.left.parts[0].view, p.left.parts[0].column, p.right.parts[0].view, p.right.parts[0].column]), [['vBase', 'sku', 'vSame', 'sku']]);
        controller.dispose();
    });

    it('a file, dropped: compared in its own slot, its key the column of the same name', async () => {
        const { controller, saved } = await open();
        await controller.handleMessage({ type: 'query.joinCompare', id: 'vOther', onto: 'vBase' } as never);
        const s = saved().sources.find(x => x.id === 'vOther')!;
        assert.deepStrictEqual([s.runOf, s.run, s.name], [undefined, undefined, 'bins']);
        const join = saved().joins.find(j => j.view === 'vOther')!;
        assert.strictEqual(join.kind, 'compare');
        assert.deepStrictEqual(join.on.map(p => [p.left.parts[0].column, p.right.parts[0].column]), [['sku', 'SKU']]);
        controller.dispose();
    });

    it('a full compare takes no more, and says so; a drop the rules don\'t list changes nothing', async () => {
        const { controller, saved, warned } = await open();
        await controller.handleMessage({ type: 'query.joinCompare', id: 'vOther', onto: 'vBase' } as never);
        await controller.handleMessage({ type: 'query.joinCompare', id: 'vSame', onto: 'vBase' } as never);
        const before = JSON.stringify([saved().sources, saved().joins]);
        await controller.handleMessage({ type: 'query.joinCompare', id: 'vSame', onto: 'vBase' } as never);
        await controller.handleMessage({ type: 'query.joinCompare', id: 'vRun', onto: 'vBase' } as never);
        assert.strictEqual(JSON.stringify([saved().sources, saved().joins]), before);
        controller.dispose();
        const full = await open([file('vFifth', 'fifth')]);
        await full.controller.handleMessage({ type: 'query.joinCompare', id: 'vOther', onto: 'vBase' } as never);
        await full.controller.handleMessage({ type: 'query.joinCompare', id: 'vSame', onto: 'vBase' } as never);
        await full.controller.handleMessage({ type: 'query.joinCompare', id: 'vFifth', onto: 'vBase' } as never);
        assert.strictEqual(full.saved().joins.find(j => j.view === 'vFifth')?.kind, 'left');
        assert.deepStrictEqual(full.warned.filter(w => w.includes('full')), ['The compare is full: 4 runs and views. Take one out of it to put fifth in.']);
        void warned;
        full.controller.dispose();
    });
});
