// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A result dragged onto a query, the host's part (query.controller.ts; the rules are query-drop.ts, with their own
 * test): the page is told where a dragged result may land; the search is told which runs can't come in; a drop is
 * checked against the rules again; Replace points the view at the other result and keeps its name and joins.
 *   npm run test:core
 */
import * as assert from 'assert';
import { QueryController } from '../../../screens/query/query.controller';
import { ScreenSession } from '../../../screens/screen-session';
import type { SavedQuery } from '../../../services/query/query-store';

type Msg = Record<string, unknown> & { type: string };
const memory = () => { const m = new Map<string, unknown>(); return { get: <T>(k: string) => m.get(k) as T, update: async (k: string, v: unknown) => { m.set(k, v); } }; };
const RUNS: Record<string, Record<string, unknown>> = {
    'run-sit': { id: 'run-sit', endpointId: 'lia', executionType: 'individual', status: 'completed', environment: 'SIT', createdAt: '2026-12-16T06:00:00Z' },
    'run-uat': { id: 'run-uat', endpointId: 'lia', executionType: 'individual', status: 'completed', environment: 'UAT', createdAt: '2026-12-16T07:00:00Z' },
    'run-going': { id: 'run-going', endpointId: 'loc', executionType: 'batch', status: 'running', environment: 'UAT', createdAt: '2026-12-16T07:00:00Z' },
    'run-part': { id: 'run-part', endpointId: 'loc', executionType: 'batch', status: 'stopped', environment: 'UAT', createdAt: '2026-12-16T07:00:00Z', batchConfiguration: { pagesComplete: false } },
    'run-other': { id: 'run-other', endpointId: 'loc', executionType: 'batch', status: 'completed', environment: 'UAT', createdAt: '2026-12-16T07:00:00Z', endpointName: 'Locations', batchConfiguration: { pagesComplete: true, name: 'Locations nightly' } }
};
const QUERY = () => ({
    id: 'qry-d', name: 'Pick face', reached: 2, createdAt: '2026-12-16T00:00:00Z', updatedAt: '2026-12-16T00:00:00Z',
    sources: [
        { id: 'vF', name: 'Migration', endpointId: '', endpointName: 'stock.csv', view: '', executionId: '', isBatch: false, environment: '', executedAt: '', file: { name: 'stock.csv' } },
        { id: 'vA', name: 'Assignments', endpointId: 'lia', endpointName: 'Location assignments', view: '', executionId: 'run-sit', isBatch: false, environment: 'SIT', executedAt: '2026-12-16T06:00:00Z' }
    ],
    joins: [{ view: 'vA', kind: 'left', on: [{ left: { view: 'vF', column: 'sku' }, right: { view: 'vA', column: 'sku' } }] }]
}) as unknown as SavedQuery;

async function open() {
    const state = memory();
    await state.update('queries', [QUERY()]);
    const seen: Msg[] = [], warned: string[] = [], told: string[] = [];
    const session = new ScreenSession({ post: (m: Msg) => { seen.push(m); } } as never, { openExternal() { /* */ } } as never);
    const ports = {
        metadata: { getUnifiedExecutionHistory: async () => [], getExecution: async (id: string) => RUNS[id] ?? null, getBatchExecution: async () => null, getExecutionsByEndpoint: async () => [] },
        environments: { getEnvironment: async () => undefined, getEnvironments: async () => [], listEnvironments: async () => [] },
        endpoints: { getEndpoint: async () => undefined, updateEndpoint: async () => undefined },
        state, toast: { info(t: string) { told.push(t); }, warn(t: string) { warned.push(t); }, error() { /* */ } }, logger: { log() { /* */ }, error() { /* */ } },
        host: { close() { /* */ }, openConsole: async () => { /* */ } },
        queryFiles: { read: async () => ({ columns: ['sku', 'qty'], rows: [{ sku: 'A', qty: 1 }] }), save: async () => { /* */ }, remove: async () => { /* */ } }
    };
    const controller = new QueryController(session, ports as never, { queryId: 'qry-d' });
    await controller.handleMessage({ type: 'query.ready' } as never);
    const last = (type: string) => [...seen].reverse().find(m => m.type === type);
    const saved = () => (state.get<SavedQuery[]>('queries') ?? [])[0];
    return { controller, seen, warned, told, last, saved };
}

describe('Query: a result dragged onto a query (the host)', function () {
    this.timeout(20000);

    it('a drag: the page is told where the result may land', async () => {
        const { controller, last } = await open();
        await controller.handleMessage({ type: 'query.dragRun', executionId: 'run-uat' } as never);
        assert.deepStrictEqual(last('query.dropPlan'), { type: 'query.dropPlan', executionId: 'run-uat', plan: { refuse: '', newView: '', views: [{ view: 'vA', replace: 'Replace SIT with UAT', compare: 'Compare UAT with SIT' }] } });
        await controller.handleMessage({ type: 'query.dragRun', executionId: 'run-sit' } as never);
        assert.strictEqual((last('query.dropPlan') as Msg & { plan: { refuse: string } }).plan.refuse, 'Already in this query (Assignments)');
        await controller.handleMessage({ type: 'query.dragRun', executionId: 'gone' } as never);
        assert.strictEqual((last('query.dropPlan') as Msg & { plan: { refuse: string } }).plan.refuse, 'That result is no longer in History');
        controller.dispose();
    });

    it('the runs the search shows: the ones that can\'t come in, each with why', async () => {
        const { controller, last } = await open();
        await controller.handleMessage({ type: 'query.whyNot', ids: ['run-sit', 'run-uat', 'run-going', 'run-part', 'run-other', 'gone'] } as never);
        assert.deepStrictEqual(last('query.whyNot'), { type: 'query.whyNot', reasons: {
            'run-sit': 'Already in this query (Assignments)', 'run-going': 'Still running', 'run-part': 'Incomplete: not every page was fetched'
        } });
        controller.dispose();
    });

    it('a join\'s value line ("and only where") from the page: saved with the join, said back in the state, gone when none is sent', async () => {
        const { controller, last, saved } = await open();
        const on = [{ left: { view: 'vF', column: 'sku' }, right: { column: 'sku' } }];
        await controller.handleMessage({ type: 'query.setJoin', view: 'vA', kind: 'left', on, where: [{ view: 'vA', column: 'sku', value: 'A', chain: ' @sku | upper ' }, { view: 'vNowhere', column: 'x', value: '1' }] } as never);
        assert.deepStrictEqual(saved().joins[0].where, [{ view: 'vA', column: 'sku', value: 'A', chain: '@sku | upper' }]);
        assert.deepStrictEqual((last('query.state') as Msg & { joins: { where: unknown[] }[] }).joins[0].where, [{ view: 'vA', column: 'sku', value: 'A', chain: '@sku | upper' }]);
        // (its pairs are as they were)
        assert.strictEqual(saved().joins[0].on.length, 1);
        await controller.handleMessage({ type: 'query.setJoin', view: 'vA', kind: 'left', on, where: [] } as never);
        assert.strictEqual(saved().joins[0].where, undefined);
    });

    it('a drop the rules refuse changes nothing, says why, and frees the page', async () => {
        const { controller, warned, last, saved } = await open();
        for (const [executionId, onView, mode] of [['run-sit', '', 'new'], ['run-going', '', 'new'], ['run-other', 'vA', 'replace'], ['run-uat', 'vF', 'replace']]) {
            await controller.handleMessage({ type: 'query.dropRun', executionId, onView, mode } as never);
        }
        assert.deepStrictEqual(warned, [
            'Not added. Already in this query (Assignments).', 'Not added. Still running.',
            'Not added. It is not a result of that view\'s endpoint.', 'Not added. It is not a result of that view\'s endpoint.'
        ]);
        assert.deepStrictEqual(saved().sources.map(s => s.executionId), ['', 'run-sit']);
        assert.ok(last('query.idle'));
        controller.dispose();
    });

    it('dropped in the next slot: a view more, with the views already there', async () => {
        const { controller, warned, saved } = await open();
        await controller.handleMessage({ type: 'query.dropRun', executionId: 'run-other', onView: '', mode: 'new' } as never);
        assert.deepStrictEqual(warned, []);
        assert.deepStrictEqual(saved().sources.map(s => s.executionId), ['', 'run-sit', 'run-other']);
        // Its History row's title and status are kept with it (a batch's own name): the slot's first line
        assert.deepStrictEqual([saved().sources[2].runTitle, saved().sources[2].runStatus], ['Locations nightly', 'completed']);
        controller.dispose();
    });

    it('Replace: the view reads the other result; its name and its join stay', async () => {
        const { controller, told, saved } = await open();
        const before = saved().joins;
        await controller.handleMessage({ type: 'query.dropRun', executionId: 'run-uat', onView: 'vA', mode: 'replace' } as never);
        const view = saved().sources[1];
        assert.deepStrictEqual([view.id, view.name, view.executionId, view.environment, view.executedAt], ['vA', 'Assignments', 'run-uat', 'UAT', '2026-12-16T07:00:00Z']);
        assert.deepStrictEqual(saved().joins, before);
        assert.strictEqual(saved().sources.length, 2);
        // (the slot's first line is the new result's: no batch name, its endpoint's, here none known)
        assert.strictEqual(view.runStatus, 'completed');
        assert.deepStrictEqual(told, ['Assignments now reads UAT in place of SIT. Its joins and columns are kept.']);
        controller.dispose();
    });

    it('several dragged together: the page is told how many can come in; dropped, the ones the rules refuse are left out and said', async () => {
        const { controller, last, saved, warned } = await open();
        await controller.handleMessage({ type: 'query.dragRun', executionId: 'run-uat', executionIds: ['run-uat', 'run-sit', 'run-going'] } as never);
        assert.deepStrictEqual(last('query.dropPlan'), { type: 'query.dropPlan', executionId: 'run-uat', plan: { refuse: '', newView: '', views: [], says: 'Drop here: 1 of 3 results (2 left out: the query can\'t take them)' } });
        await controller.handleMessage({ type: 'query.dragRun', executionId: 'run-sit', executionIds: ['run-sit', 'run-going'] } as never);
        assert.strictEqual((last('query.dropPlan') as Msg & { plan: { refuse: string } }).plan.refuse, 'None of the 2 can come into this query');
        // Dropped: nothing of the refused ones comes in, and it says so once (the one taken is read by the host as any added view)
        const before = saved().sources.length;
        await controller.handleMessage({ type: 'query.dropRun', executionId: 'run-sit', executionIds: ['run-sit', 'run-going'], onView: '', mode: 'new' } as never);
        assert.strictEqual(saved().sources.length, before);
        assert.deepStrictEqual(warned.slice(-1), ['2 of 2 not added: the query can\'t take them.']);
        assert.ok(last('query.idle'));
        controller.dispose();
    });
});
