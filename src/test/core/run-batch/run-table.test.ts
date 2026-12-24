// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/** Run on the table: what it opens on, and what a run keeps for the next: each field's values, and the runs the history has (James, 2026-12-24). */
import { expect } from 'chai';
import { APIEndpointManager } from '../../../apiEndpointManager';
import { EnvironmentManager } from '../../../environmentManager';
import { memoryStoreContext } from '../../../platform/memory/memory-store-context';
import { RunBatchController } from '../../../screens/run-batch/run-batch.controller';
import type { RunInput } from '../../../services/run-values/recent-runs';
import type { RunBatchPorts } from '../../../screens/run-batch/run-batch.ports';
import { ScreenSession } from '../../../screens/screen-session';
import { csvLine } from '../../../utils/csv-text';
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
    // The history: each batch with its input file, as the run writes them
    const history: Array<RunInput & { endpointId: string; variantId?: string }> = [];
    const files = new Map<string, string>();
    const ran = (endpointId: string, rows: Message[], variantId?: string) => {
        const n = history.length + 1, columns = Object.keys(rows[0]);
        files.set(`/runs/${n}.csv`, [columns, ...rows.map(row => columns.map(c => row[c]))].map(line => csvLine(line)).join('\n'));
        history.unshift({ id: `run-${n}`, at: n * 1000, rows: rows.length, file: `/runs/${n}.csv`, endpointId, variantId });
    };
    const read: string[] = [];
    const pastRuns = {
        table: { listRunInputs: async (of: { endpointId: string; variantId?: string }, limit: number) => history.filter(h => of.variantId ? h.variantId === of.variantId : h.endpointId === of.endpointId).slice(0, limit) },
        read: async (file: string) => { read.push(file); const text = files.get(file); if (text === undefined) throw new Error('gone'); return text; }
    };
    const first = await endpoints.addEndpoint(made);
    const errors: string[] = [];
    const open = async (endpoint = first, variantId?: string, objects: unknown[] = [], input?: { id: string; file: string }) => {
        const posted: Message[] = [];
        const session = new ScreenSession({ post: m => posted.push(m) }, { openExternal: () => undefined });
        const controller = new RunBatchController(session, {
            endpoints, environments, runValues: () => table, pastRuns: () => pastRuns, objects: { getAllObjects: async () => objects },
            toast: { info: () => undefined, warn: () => undefined, error: (m: string) => { errors.push(m); } },
            executeBulkLoad: async (q: { endpointId: string; jsonData: Message[]; variantId?: string }) => { ran(q.endpointId, q.jsonData, q.variantId); return { success: true, message: '' }; },
            host: { close: () => undefined, openConsole: async () => undefined }
        } as unknown as RunBatchPorts, { context: 'runBatch', endpointId: endpoint.id, endpointName: endpoint.name, endpoint, start, variantId, input } as never);
        await controller.handleMessage({ type: 'requestEndpointConfig' } as never);
        const run = (jsonData: Message[]) => controller.handleMessage({ type: 'executeBulkLoadCommand', endpointId: endpoint.id, jsonData, mappings: [] } as never);
        const load = async (...ids: string[]) => {
            await controller.handleMessage({ type: 'runBatch.loadRecent', ids } as never);
            return posted.filter(m => m.type === 'runBatch.recentRows').at(-1)?.rows;
        };
        return { controller, run, load, posted, of: (type: string) => posted.filter(m => m.type === type) };
    };
    return { open, first, environments, endpoints, table, history, files, read, ran, errors };
}

type Offer = { value: string; at: number; endpoint: string; here: boolean };
type Recent = { id: string; at: number; rows: number; requests?: number; head: Array<Record<string, string>> };
const offers = (m: Message, field: string) => ((m.offered as Record<string, Offer[]>)[field] ?? []).map(o => [o.value, o.endpoint, o.here]);
const runsOf = (h: { of(type: string): Message[] }) => h.of('runBatch.recent').at(-1)!.runs as Recent[];
const heads = (h: { of(type: string): Message[] }) => runsOf(h).map(r => r.head);

describe('Run on the table', () => {
    it('opens empty; after a run, its values are offered, never filled in; Earlier Batches are Run file\'s', async () => {
        const s = await setup();
        const first = await s.open();
        expect(first.of('runBatch.table')).to.deep.equal([{ type: 'runBatch.table', timezone: 'UTC', values: {}, offered: {}, open: undefined }]);
        expect(first.of('runBatch.recent')).to.deep.equal([{ type: 'runBatch.recent', runs: [], open: true }]);
        expect(first.of('runBatch.earlierInputs')).to.have.length(0);
        expect(first.controller.startedAt).to.equal(undefined);
        await first.run([{ site: 'S1', sku: 'WOOF', qty: '3', 'in:sku': 'woof' }]);
        expect(first.controller.startedAt).to.be.a('number');
        const h = await s.open();
        const again = h.of('runBatch.table')[0];
        expect(again.values).to.deep.equal({});
        expect(offers(again, 'sku')).to.deep.equal([['WOOF', 'Item', true]]);
        expect(heads(h)).to.deep.equal([[{ sku: 'WOOF', qty: '3', site: 'S1' }]]);
        expect(h.of('runBatch.recent')[0].open, 'several fields: whole runs first').to.equal(true);
    });

    it('a field\'s value is offered in every endpoint that asks for it, however its name is written, and says where it was used', async () => {
        const s = await setup();
        await (await s.open()).run([{ site: 'S1', sku: 'WOOF', qty: '3' }]);
        const other = await s.endpoints.addEndpoint({ name: 'Item master', method: 'GET', path: '/items/{{SKU_}}' });
        const h = await s.open(other as never);
        const table = h.of('runBatch.table')[0];
        expect(offers(table, 'SKU_')).to.deep.equal([['WOOF', 'Item', false]]);
        expect(runsOf(h)).to.deep.equal([]);
        expect(table.open, 'one field: its own list').to.equal('SKU_');
        expect(h.of('runBatch.recent')[0].open).to.equal(false);
    });

    it('a run is one entry, whatever its size; the same run again is listed once, the latest first', async () => {
        const s = await setup();
        const a = { sku: 'A', qty: '1', site: 'S1' }, b = { sku: 'B', qty: '2', site: 'S2' };
        await (await s.open()).run([a, b]);
        await (await s.open()).run([b]);
        for (let i = 0; i < 10; i++) await (await s.open()).run([a, b]);
        const h = await s.open();
        expect(heads(h)).to.deep.equal([[a, b], [b]]);
        expect(runsOf(h)[0]).to.include({ id: 'run-12', rows: 2 });
        await (await s.open()).run([{ ...b, qty: '3' }]);
        expect(heads(await s.open()), 'one value changed: another run').to.have.length(3);
    });

    it('three runs of a hundred orders are three entries, and load whole, read from the history', async () => {
        const s = await setup('table', ORDER);
        const orders = (of: string) => Array.from({ length: 100 }, (_, i) => ({ customer: `${of}, ${i}`, sku: 'A', qty: String(i) }));
        for (const of of ['Mon', 'Tue', 'Wed']) await (await s.open()).run(orders(of));
        const h = await s.open();
        expect(runsOf(h).map(r => [r.rows, r.head[0].customer])).to.deep.equal([[100, 'Wed, 0'], [100, 'Tue, 0'], [100, 'Mon, 0']]);
        expect(runsOf(h)[0].head.length, 'only its first rows sent to the list').to.be.lessThan(100);
        expect(await h.load(...runsOf(h).map(r => r.id))).to.deep.equal([...orders('Wed'), ...orders('Tue'), ...orders('Mon')]);
        expect(s.table.rows.some(r => r.data.includes('Mon, 50')), 'not stored again').to.equal(false);
    });

    it('big runs that start the same are told apart, and the same one is still listed once', async () => {
        const s = await setup();
        const rows = (last: string) => Array.from({ length: 5000 }, (_, i) => ({ sku: i === 4999 ? last : `S${i}`, qty: '1', site: 'S1' }));
        for (const last of ['X', 'Y', 'X']) s.ran(s.first.id, rows(last));
        expect(runsOf(await s.open()).map(r => [r.id, r.rows])).to.deep.equal([['run-3', 5000], ['run-2', 5000]]);
    });

    it('the last ten different ones, found past many repeats; each input is read once while the tab is open', async () => {
        const s = await setup();
        for (let n = 1; n <= 12; n++) s.ran(s.first.id, [{ sku: `SKU-${n}`, qty: '1', site: 'S1' }]);
        for (let n = 0; n < 100; n++) s.ran(s.first.id, [{ sku: 'SKU-12', qty: '1', site: 'S1' }]);
        const h = await s.open();
        expect(heads(h).map(r => r[0].sku)).to.deep.equal([12, 11, 10, 9, 8, 7, 6, 5, 4, 3].map(n => `SKU-${n}`));
        const reads = s.read.length;
        await h.controller.handleMessage({ type: 'runBatch.memory' } as never);
        expect(s.read.length).to.equal(reads);
    });

    it('a run deleted from History, or whose file is gone, is not listed; one deleted since says so', async () => {
        const s = await setup();
        s.ran(s.first.id, [{ sku: 'A', qty: '1', site: 'S1' }]);
        s.ran(s.first.id, [{ sku: 'B', qty: '1', site: 'S1' }]);
        s.files.delete('/runs/2.csv');
        const h = await s.open();
        expect(heads(h).map(r => r[0].sku)).to.deep.equal(['A']);
        s.history.length = 0;
        expect(await h.load('run-1')).to.equal(undefined);
        expect(s.errors[0]).to.contain('no longer in History');
    });

    it('a value the environment gives is filled in, in place of what a record was sent with', async () => {
        const s = await setup();
        await (await s.open()).run([{ site: 'S1', sku: 'A', qty: '1' }]);
        await (await s.open()).run([{ site: 'S2', sku: 'A', qty: '1' }]);
        const env = await s.environments.addEnvironment({ name: 'Test', baseUrl: 'https://api.example.test', variables: { site: 'S9' } });
        await s.environments.setActiveEnvironment(env.id);
        const h = await s.open();
        expect(h.of('runBatch.table')[0].values).to.deep.equal({ site: 'S9' });
        expect(heads(h), 'the two are one now').to.deep.equal([[{ sku: 'A', qty: '1', site: 'S9' }]]);
        expect(await h.load('run-1')).to.deep.equal([{ sku: 'A', qty: '1', site: 'S9' }]);
    });

    it('back in the tab after a run in another: only what is offered is given again', async () => {
        const s = await setup();
        const waiting = await s.open();
        await (await s.open()).run([{ site: 'S1', sku: 'WOOF', qty: '3' }]);
        await waiting.controller.handleMessage({ type: 'runBatch.memory' } as never);
        const again = waiting.of('runBatch.table')[1];
        expect(again.refresh).to.equal(true);
        expect(offers(again, 'sku')).to.deep.equal([['WOOF', 'Item', true]]);
        expect(heads(waiting)).to.have.length(1);
        expect(waiting.of('runBatch.recent')[1].open, 'a list opened over nobody\'s typing').to.equal(false);
    });

    it('a value looked up is kept as it was typed', async () => {
        const s = await setup();
        await (await s.open()).run([{ site: 'S1', sku: 'EA-PICKED', 'lookup:sku': 'WOOF', qty: '3' }]);
        const h = await s.open();
        expect(heads(h)[0][0].sku).to.equal('WOOF');
        expect(await h.load('run-1')).to.deep.equal([{ sku: 'WOOF', qty: '3', site: 'S1' }]);
        expect(offers(h.of('runBatch.table')[0], 'sku')[0][0]).to.equal('WOOF');
    });

    it('Run file is told nothing of it; its run is one of the endpoint\'s, so Run lists it', async () => {
        const s = await setup('file');
        const h = await s.open();
        await h.run([{ site: 'S1', sku: 'A', qty: '1' }]);
        expect(h.of('runBatch.table').concat(h.of('runBatch.recent'))).to.have.length(0);
        expect(h.of('runBatch.earlierInputs')).to.have.length(1);
        expect(s.table.rows.filter(r => r.kind === 'values')).to.have.length(0);
    });
});

describe('A past run\'s input opened in Run (the Console\'s Open input in Run)', () => {
    const rowsIn = (h: { of(type: string): Message[] }) => h.of('runBatch.recentRows').map(m => m.rows);
    const A = { sku: 'A', qty: '1', site: 'S1' }, B = { sku: 'B', qty: '2', site: 'S1' };

    it('opens with every row of it in the table, nothing sent, no list over it; the environment active now gives its own values', async () => {
        const s = await setup();
        s.ran(s.first.id, [A, B]);
        const h = await s.open(s.first, undefined, [], s.history[0]);
        expect(rowsIn(h)).to.deep.equal([[A, B]]);
        expect(h.of('runBatch.recentRows')[0].again, 'loaded, not executed').to.equal(false);
        expect(h.of('runBatch.recent')[0].open).to.equal(false);
        expect(s.history).to.have.length(1);
        const other = await s.environments.addEnvironment({ name: 'Other', baseUrl: 'https://other.example.test', variables: { site: 'S9' } });
        await s.environments.setActiveEnvironment(other.id);
        expect(rowsIn(await s.open(s.first, undefined, [], s.history[0]))[0]).to.deep.equal([{ ...A, site: 'S9' }, { ...B, site: 'S9' }]);
    });

    it('open already: its rows go in once; an input that is gone, or has no field asked for, says so', async () => {
        const s = await setup();
        s.ran(s.first.id, [A]);
        const h = await s.open();
        await h.controller.applyInput(s.history[0]);
        expect(rowsIn(h)).to.deep.equal([[A]]);
        await h.controller.handleMessage({ type: 'requestEndpointConfig' } as never);
        expect(rowsIn(h), 'not put in again').to.have.length(1);
        await h.controller.applyInput({ id: 'x', file: '/runs/none.csv' });
        s.ran(s.first.id, [{ other: '1' }]);
        await h.controller.applyInput(s.history[0]);
        expect(rowsIn(h)).to.have.length(1);
        expect(s.errors[0]).to.match(/^Input not loaded/);
        expect(s.errors[1]).to.match(/nothing in that run's input/);
    });
});

describe('Recent inputs of a business object\'s variant', () => {
    it('each variant has its own, by whichever endpoint sent it', async () => {
        const s = await setup('table', { name: 'Create', method: 'POST', path: '/orders', body: '{"Data":["{{object: Order}}"]}' });
        const stored = (await s.endpoints.getEndpoint(s.first.id))!;
        const variant = (id: string) => ({ id, name: id, body: '{"sku":"{{sku}}"}', tags: [] });
        const objects = [{ id: 'o1', name: 'Order', systemId: stored.systemId, variants: [variant('standard'), variant('rush')] }];
        s.ran('another-endpoint', [{ sku: 'B' }], 'standard');
        s.ran(s.first.id, [{ sku: 'C' }], 'rush');
        const skus = async (v?: string) => heads(await s.open(stored as never, v, objects)).map(r => r[0].sku);
        expect(await skus('rush')).to.deep.equal(['C']);
        expect(await skus('standard')).to.deep.equal(['B']);
        expect(await skus(), 'none picked: the default variant').to.deep.equal(['B']);
    });
});
