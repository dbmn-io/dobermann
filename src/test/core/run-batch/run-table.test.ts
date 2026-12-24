// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/** Run on the table: what it opens on, and what a run keeps for the next: each field's values and whole records (James, 2026-12-24). */
import { expect } from 'chai';
import { APIEndpointManager } from '../../../apiEndpointManager';
import { EnvironmentManager } from '../../../environmentManager';
import { memoryStoreContext } from '../../../platform/memory/memory-store-context';
import { RunBatchController } from '../../../screens/run-batch/run-batch.controller';
import { RunValuesHistory } from '../../../services/run-values/run-values-history';
import type { RunBatchPorts } from '../../../screens/run-batch/run-batch.ports';
import { ScreenSession } from '../../../screens/screen-session';
import { memoryRunValues } from '../fixtures/memory-store';

type Message = Record<string, unknown>;

const ITEM = { name: 'Item', method: 'POST' as const, path: '/{{site}}/items', body: '{"sku":"{{sku}}","qty":"{{qty:number}}"}' };
const ORDER = { name: 'Order', method: 'POST' as const, path: '/orders', body: '{"customer":"{{customer}}","lines":[{"sku":"{{sku}}","qty":"{{qty:number}}"}]}' };

async function setup(on: 'table' | 'file' = 'table', made: typeof ITEM = ITEM) {
    const start = on === 'table' ? on : undefined;
    const context = memoryStoreContext();
    const endpoints = new APIEndpointManager(context);
    const environments = new EnvironmentManager(context);
    const table = memoryRunValues();
    const first = await endpoints.addEndpoint(made);
    const open = async (endpoint = first, variantId?: string) => {
        const posted: Message[] = [];
        const session = new ScreenSession({ post: m => posted.push(m) }, { openExternal: () => undefined });
        const controller = new RunBatchController(session, {
            endpoints, environments, runValues: () => table,
            toast: { info: () => undefined, warn: () => undefined, error: (m: string) => { throw new Error(m); } },
            executeBulkLoad: async () => ({ success: true, message: '' }),
            host: { close: () => undefined, openConsole: async () => undefined }
        } as unknown as RunBatchPorts, { context: 'runBatch', endpointId: endpoint.id, endpointName: endpoint.name, endpoint, start, variantId } as never);
        await controller.handleMessage({ type: 'requestEndpointConfig' } as never);
        const run = (jsonData: Message[]) => controller.handleMessage({ type: 'executeBulkLoadCommand', endpointId: endpoint.id, jsonData, mappings: [] } as never);
        return { controller, run, posted, of: (type: string) => posted.filter(m => m.type === type) };
    };
    return { open, environments, endpoints, table };
}

type Offer = { value: string; at: number; endpoint: string; here: boolean };
type Recent = { at: number; rows: Array<Record<string, string>> };
const offers = (m: Message, field: string) => ((m.offered as Record<string, Offer[]>)[field] ?? []).map(o => [o.value, o.endpoint, o.here]);
const recents = (m: Message) => (m.recent as Recent[]).map(r => r.rows);

describe('Run on the table', () => {
    it('opens empty; after a run, its values are offered, never filled in; Earlier Batches are Run file\'s', async () => {
        const s = await setup();
        const first = await s.open();
        expect(first.of('runBatch.table')).to.deep.equal([{ type: 'runBatch.table', timezone: 'UTC', values: {}, offered: {}, recent: [], open: undefined }]);
        expect(first.of('runBatch.earlierInputs')).to.have.length(0);
        expect(first.controller.startedAt).to.equal(undefined);
        await first.run([{ site: 'S1', sku: 'WOOF', qty: '3', 'in:sku': 'woof' }]);
        expect(first.controller.startedAt).to.be.a('number');
        const again = (await s.open()).of('runBatch.table')[0];
        expect(again.values).to.deep.equal({});
        expect(offers(again, 'sku')).to.deep.equal([['WOOF', 'Item', true]]);
        expect(recents(again)).to.deep.equal([[{ sku: 'WOOF', qty: '3', site: 'S1' }]]);
        expect(again.open, 'several fields: whole records first').to.equal('recent');
    });

    it('a field\'s value is offered in every endpoint that asks for it, however its name is written, and says where it was used', async () => {
        const s = await setup();
        await (await s.open()).run([{ site: 'S1', sku: 'WOOF', qty: '3' }]);
        const other = await s.endpoints.addEndpoint({ name: 'Item master', method: 'GET', path: '/items/{{SKU_}}' });
        const h = await s.open(other as never);
        const table = h.of('runBatch.table')[0];
        expect(offers(table, 'SKU_')).to.deep.equal([['WOOF', 'Item', false]]);
        expect(table.recent).to.deep.equal([]);
        expect(table.open, 'one field: its own list').to.equal('SKU_');
    });

    it('several rows are kept, a record for each request; the same again is listed once, the latest first', async () => {
        const s = await setup();
        const a = { sku: 'A', qty: '1', site: 'S1' }, b = { sku: 'B', qty: '2', site: 'S2' };
        await (await s.open()).run([a, b]);
        await (await s.open()).run([a, b]);
        expect(recents((await s.open()).of('runBatch.table')[0])).to.deep.equal([[a], [b]]);
        for (let i = 0; i < 10; i++) await (await s.open()).run([b]);
        expect(recents((await s.open()).of('runBatch.table')[0])).to.deep.equal([[b], [a]]);
        await (await s.open()).run([{ ...b, qty: '3' }]);
        expect(recents((await s.open()).of('runBatch.table')[0]), 'one value changed: another record').to.have.length(3);
    });

    it('an order is one record with its lines, wherever they stood; the same order alone or among others is the same record', async () => {
        const s = await setup('table', ORDER);
        const line = (customer: string, sku: string) => ({ customer, sku, qty: '1' });
        await (await s.open()).run([line('Fetch', 'A'), line('Wag', 'B'), line('Fetch', 'C')]);
        const both = recents((await s.open()).of('runBatch.table')[0]);
        expect(both).to.have.length(2);
        expect(both).to.deep.include([line('Fetch', 'A'), line('Fetch', 'C')]);
        await (await s.open()).run([line('Fetch', 'A'), line('Fetch', 'C')]);
        const after = recents((await s.open()).of('runBatch.table')[0]);
        expect(after).to.have.length(2);
        expect(after[0]).to.deep.equal([line('Fetch', 'A'), line('Fetch', 'C')]);
    });

    it('the last ten different ones; a run of more than ten is a load, and leaves them as they were', async () => {
        const s = await setup();
        const row = (n: number) => ({ sku: `SKU-${n}`, qty: '1', site: 'S1' });
        for (let n = 1; n <= 12; n++) await (await s.open()).run([row(n)]);
        const kept = recents((await s.open()).of('runBatch.table')[0]);
        expect(kept).to.have.length(10);
        expect(kept[0]).to.deep.equal([row(12)]);
        await (await s.open()).run(Array.from({ length: 11 }, (_, i) => row(100 + i)));
        expect(recents((await s.open()).of('runBatch.table')[0])).to.deep.equal(kept);
    });

    it('a value the environment gives is filled in, in place of what a record was sent with', async () => {
        const s = await setup();
        await (await s.open()).run([{ site: 'S1', sku: 'A', qty: '1' }]);
        await (await s.open()).run([{ site: 'S2', sku: 'A', qty: '1' }]);
        const env = await s.environments.addEnvironment({ name: 'Test', baseUrl: 'https://api.example.test', variables: { site: 'S9' } });
        await s.environments.setActiveEnvironment(env.id);
        const table = (await s.open()).of('runBatch.table')[0];
        expect(table.values).to.deep.equal({ site: 'S9' });
        expect(recents(table), 'the two are one now').to.deep.equal([[{ sku: 'A', qty: '1', site: 'S9' }]]);
    });

    it('back in the tab after a run in another: only what is offered is given again', async () => {
        const s = await setup();
        const waiting = await s.open();
        await (await s.open()).run([{ site: 'S1', sku: 'WOOF', qty: '3' }]);
        await waiting.controller.handleMessage({ type: 'runBatch.memory' } as never);
        const again = waiting.of('runBatch.table')[1];
        expect(again.refresh).to.equal(true);
        expect(offers(again, 'sku')).to.deep.equal([['WOOF', 'Item', true]]);
    });

    it('a value looked up is kept as it was typed', async () => {
        const s = await setup();
        await (await s.open()).run([{ site: 'S1', sku: 'EA-PICKED', 'lookup:sku': 'WOOF', qty: '3' }]);
        expect(recents((await s.open()).of('runBatch.table')[0])[0][0].sku).to.equal('WOOF');
    });

    it('Run file is told nothing of it, and its one row is not kept for Run', async () => {
        const s = await setup('file');
        const h = await s.open();
        await h.run([{ site: 'S1', sku: 'A', qty: '1' }]);
        expect(h.of('runBatch.table')).to.have.length(0);
        expect(h.of('runBatch.earlierInputs')).to.have.length(1);
        expect(s.table.rows.filter(r => r.kind === 'values')).to.have.length(0);
    });
});

describe('Recent runs of a business object\'s variant', () => {
    it('each variant has its own, by whichever endpoint it was sent; an endpoint\'s own are apart', async () => {
        let clock = 1000;
        const history = new RunValuesHistory(memoryRunValues(), () => (clock += 1000));
        await history.rememberRequests('create', [[{ sku: 'A' }]], 'standard');
        await history.rememberRequests('update', [[{ sku: 'B' }]], 'standard');
        await history.rememberRequests('create', [[{ sku: 'C' }]], 'rush');
        await history.rememberRequests('create', [[{ sku: 'D' }]]);
        const now = await history.load();
        const skus = (key: string, variant?: string) => now.requestsOf(key, variant).map(r => r.rows[0].sku);
        expect(skus('create', 'standard')).to.deep.equal(['B', 'A']);
        expect(skus('create', 'rush')).to.deep.equal(['C']);
        expect(skus('create')).to.deep.equal(['D']);
    });
});
