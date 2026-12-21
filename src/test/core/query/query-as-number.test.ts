// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Treat as number on Query's Results (James, 2026-12-21): a column of text the user says is numbers is totalled and
 * sorted as numbers, kept with the query. Most text is not a number: one value that is not a plain number ("007",
 * "N/A") and it is refused, the toast saying which. The values never change.
 *   npm run test:core
 */
import * as assert from 'assert';
import { QueryController } from '../../../screens/query/query.controller';
import { ScreenSession } from '../../../screens/screen-session';
import type { SavedQuery } from '../../../services/query/query-store';
import { TotalsCounter, numberOrder } from '../../../services/engine/engine-totals';
import { pagedQuery } from '../../../services/query/query-new-engine';

type Msg = Record<string, unknown> & { type: string };
const memory = () => { const m = new Map<string, unknown>(); return { get: <T>(k: string) => m.get(k) as T, update: async (k: string, v: unknown) => { m.set(k, v); } }; };
const QUERY = () => ({
    id: 'qry-n', name: 'Stock', reached: 4, createdAt: '2026-12-21T00:00:00Z', updatedAt: '2026-12-21T00:00:00Z',
    sources: [{ id: 'vA', name: 'Stock', endpointId: '', endpointName: 'stock.csv', view: '', executionId: '', isBatch: false, environment: '', executedAt: '', file: { name: 'stock.csv' } }],
    joins: []
}) as unknown as SavedQuery;

async function open(rows: Record<string, unknown>[]) {
    const state = memory();
    await state.update('queries', [QUERY()]);
    const seen: Msg[] = [];
    const warned: string[] = [];
    const session = new ScreenSession({ post: (m: Msg) => { seen.push(m); } } as never, { openExternal() { /* */ } } as never);
    const ports = {
        metadata: { getUnifiedExecutionHistory: async () => [] },
        environments: { getEnvironment: async () => undefined, getEnvironments: async () => [], listEnvironments: async () => [] },
        endpoints: { getEndpoint: async () => undefined, updateEndpoint: async () => undefined },
        state, toast: { info() { /* */ }, warn(text: string) { warned.push(text); }, error() { /* */ } }, logger: { log() { /* */ }, error() { /* */ } },
        host: { close() { /* */ }, openConsole: async () => { /* */ } },
        queryFiles: { read: async () => ({ columns: ['sku', 'qty'], rows }), save: async () => { /* */ }, remove: async () => { /* */ } }
    };
    const controller = new QueryController(session, ports as never, { queryId: 'qry-n', start: 'results' });
    await controller.handleMessage({ type: 'query.ready' } as never);
    const saved = () => (state.get<SavedQuery[]>('queries') ?? [])[0];
    const lastState = () => [...seen].reverse().find(m => m.type === 'query.state') as Msg & { resultColumns: { column: string; asNumber?: boolean }[] };
    const rowsData = async (sort: { column: number; dir: 'asc' | 'desc' } | null) => {
        const seq = Math.floor(Math.random() * 1e9);
        await controller.handleMessage({ type: 'query.rows', seq, offset: 0, limit: 50, search: '', sort, totals: true } as never);
        return seen.find(m => m.type === 'query.rowsData' && m.seq === seq) as Msg & { rows: unknown[][]; totals: (number | null)[]; places: number[]; notNumbers?: (string | null)[] };
    };
    return { controller, seen, warned, saved, lastState, rowsData };
}

describe('Query: Treat as number', function () {
    this.timeout(20000);

    it('a column of plain numbers as text: kept with the query, said in its state, totalled and sorted by its numbers', async () => {
        const q = await open([{ sku: 'A', qty: '5' }, { sku: 'B', qty: '12' }, { sku: 'C', qty: '1.5' }, { sku: 'D', qty: '' }]);
        const before = await q.rowsData(null);
        assert.strictEqual(before.totals[1], null, 'text has no total until treated as numbers');
        await q.controller.handleMessage({ type: 'query.asNumber', key: 'vA:qty', on: true } as never);
        assert.deepStrictEqual(q.warned, []);
        assert.deepStrictEqual(q.saved().numberColumns, ['vA:qty']);
        assert.deepStrictEqual(q.lastState().resultColumns.map(c => [c.column, !!c.asNumber]), [['sku', false], ['qty', true]]);
        const after = await q.rowsData({ column: 1, dir: 'asc' });
        assert.strictEqual(after.totals[1], 18.5);
        assert.strictEqual(after.places[1], 1);
        assert.deepStrictEqual(after.rows.map(r => r[1]), ['1.5', '5', '12', ''], 'by size, the blank last, each as it came');
        q.controller.dispose();
    });

    it('refused when a value is not a plain number: the toast says which, nothing kept', async () => {
        const q = await open([{ sku: 'A', qty: '5' }, { sku: 'B', qty: '007' }, { sku: 'C', qty: 'N/A' }]);
        await q.controller.handleMessage({ type: 'query.asNumber', key: 'vA:qty', on: true } as never);
        assert.strictEqual(q.warned.length, 1);
        assert.match(q.warned[0], /^qty stays text: row 2 "007", row 3 "N\/A"\./);
        assert.strictEqual(q.saved().numberColumns, undefined);
        q.controller.dispose();
    });

    it('Treat as text takes it back', async () => {
        const q = await open([{ sku: 'A', qty: '5' }]);
        await q.controller.handleMessage({ type: 'query.asNumber', key: 'vA:qty', on: true } as never);
        await q.controller.handleMessage({ type: 'query.asNumber', key: 'vA:qty', on: false } as never);
        assert.strictEqual(q.saved().numberColumns, undefined);
        assert.strictEqual((await q.rowsData(null)).totals[1], null);
        q.controller.dispose();
    });

    it('the totals counter: a treated column with a value that is not a number has no total and says which', () => {
        const counter = new TotalsCounter(2, [false, true]);
        ['5', '7', 'x'].forEach((v, r) => { counter.add(0, r, r); counter.add(1, v, r); });
        const out = counter.result();
        assert.deepStrictEqual(out.totals, [3, null]);
        assert.deepStrictEqual(out.notNumbers, [null, 'row 3 "x"']);
        const plain = new TotalsCounter(1);
        ['5', '7'].forEach((v, r) => plain.add(0, v, r));
        const out2 = plain.result();
        assert.deepStrictEqual({ totals: out2.totals, places: out2.places, notNumbers: out2.notNumbers }, { totals: [null], places: [0], notNumbers: undefined }, 'text not treated: no total, nothing to say');
        assert.deepStrictEqual(out2.summaries?.[0]?.values, { distinct: 2, many: false, top: [['5', 1], ['7', 1]] }, 'its values, for the summary');
    });

    it('sorts by size, blanks and other text last; the engine sorts a treated column by NUMBER', () => {
        assert.deepStrictEqual(['12', '', '-3', '1.25', '1.5'].sort(numberOrder), ['-3', '1.25', '1.5', '12', '']);
        const spec = { views: [{ id: 'vA', table: 'vA', columns: ['sku', 'qty'] }], joins: [], select: [{ view: 'vA', column: 'sku' }, { view: 'vA', column: 'qty' }] };
        const { query } = pagedQuery(spec as never, { column: 1, dir: 'asc', numbers: true });
        const sorted = query.steps.find(s => 'sort' in s) as { by: { value: unknown }[] };
        assert.deepStrictEqual(sorted.by[0].value, { fn: 'NUMBER', args: [{ column: 'c1' }] });
    });
});
