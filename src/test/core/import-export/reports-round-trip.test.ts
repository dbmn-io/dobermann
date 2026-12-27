// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * One export carries a job whole: the query, the endpoint it runs and the lookup tables both read, out of one install
 * and into another, through the real service, screen and stores. Never a secret, never a result.
 */
import { expect } from 'chai';
import * as JSZip from 'jszip';
import { createImportExportScreen } from '../../../screens/import-export/import-export.screen';
import { ImportExportService } from '../../../services/import-export/import-export.service';
import { LookupTablesStore } from '../../../services/lookup-tables/lookup-tables';
import { listQueries, saveQuery, type SavedQuery } from '../../../services/query/query-store';
import { MemoryKeyValueStore } from '../../../platform/memory/memory-key-value-store';

type Item = Record<string, unknown> & { id: string; name: string };
type Posted = Record<string, unknown>;

function install(prefix: string, start: { endpoints?: Item[]; environments?: Item[] } = {}) {
    const endpoints = start.endpoints ?? [], environments = start.environments ?? [];
    const state = new MemoryKeyValueStore();
    const lookups = new LookupTablesStore(state);
    const world = { endpoints, environments, state, lookups, posted: [] as Posted[], file: undefined as Uint8Array | undefined, opened: '' };
    const store = (list: Item[]) => async (item: Item) => { const made = { ...item, id: `${prefix}${list.length}` }; list.push(made); return made; };
    const service = new ImportExportService(
        { getAllEndpoints: async () => endpoints, addEndpoint: store(endpoints), updateEndpoint: async () => undefined },
        { getAllEnvironments: async () => environments, addEnvironment: store(environments), updateEnvironment: async () => undefined },
        null, { extension: { packageJSON: { version: '0.0.0-test' } } }, undefined,
        { save: async request => { world.file = request.data as Uint8Array; return { saved: true, path: request.suggestedName }; } });
    const screen = createImportExportScreen({
        post: m => { world.posted.push(m); }, service, endpoints: async () => endpoints as never, environments: async () => environments as never,
        systems: async () => [], activeSystemId: async () => undefined,
        reports: { state: () => state, lookups }, openQuery: id => { world.opened = id; }
    });
    const send = async (action: string, more: Posted = {}) => {
        world.posted = [];
        await screen.handle({ type: 'importExport', action, ...more });
        const problem = world.posted.find(m => m.event === 'error');
        if (problem) throw new Error(String(problem.message));
        return (event: string) => world.posted.find(m => m.event === event) as Posted;
    };
    return Object.assign(world, { send });
}

const endpoint = (id: string): Item => ({ id, name: 'Get stock', method: 'GET', path: '/stock', body: '', headers: {}, queryParams: {} });
const environment = (id: string, name: string): Item => ({ id, name, baseUrl: 'https://stock.example.test', variables: { org: '840', token: 'sekret-1' }, secretVariables: ['token'] });

async function sender() {
    const from = install('from-', { endpoints: [endpoint('e-from'), { ...endpoint('e-other'), name: 'Other', path: '/other' }], environments: [environment('v-from', 'STAGING')] });
    const uom = await from.lookups.create('uom', ['old', 'new']);
    await from.lookups.save({ ...uom, rows: [{ c1: 'EACH', c2: 'EA' }, { c1: 'CASE', c2: 'CS' }] });
    await from.lookups.create('unused', ['a']);
    const query: SavedQuery = {
        id: 'qry-stock', name: 'Stock check', createdAt: '2026-12-27T00:00:00.000Z', updatedAt: '2026-12-27T00:00:00.000Z', reached: 4, joins: [],
        sources: [{
            id: 'v1', name: 'stock', endpointId: 'e-from', endpointName: 'Get stock', request: 'GET /stock', view: '', executionId: 'run-1', isBatch: true, environment: 'STAGING', executedAt: '2026-12-27T00:00:00.000Z',
            fetch: { environmentId: 'v-from', variables: { org: '880', token: 'sekret-2' } }, lastRun: { at: '2026-12-27T00:00:00.000Z', ok: false, error: 'The API answered HTTP 503.' }
        }],
        select: [{ view: 'v1', column: 'uom', fns: [{ fn: 'translate', table: uom.id, from: 'c1', to: 'c2' }] }]
    } as unknown as SavedQuery;
    await saveQuery(from.state, query);
    return { from, uomId: uom.id };
}

const zipOf = async (bytes: Uint8Array) => {
    const zip = await JSZip.loadAsync(bytes);
    return Object.fromEntries(await Promise.all(Object.keys(zip.files).map(async name => [name, await zip.files[name].async('string')])));
};

describe('An export with a query and its lookup tables', () => {
    it('says what a query runs and reads, so ticking it can tick them', async () => {
        const { from, uomId } = await sender();
        const state = (await from.send('ready'))('state');
        expect(state.queries).to.deep.equal([{ id: 'qry-stock', name: 'Stock check', views: 'stock', files: '', endpoints: ['e-from'], lookups: [uomId] }]);
        expect((state.lookups as Item[]).map(t => [t.name, t.rows])).to.deep.equal([['unused', 0], ['uom', 2]]);
    });

    it('goes out of one install and into another: the query finds its endpoint, environment and lookup table there', async () => {
        const { from, uomId } = await sender();
        await from.send('export', { endpoints: ['e-from'], environments: [], queries: ['qry-stock'], lookups: [uomId] });
        const files = await zipOf(from.file!);
        expect(files).to.include.keys('queries.json', 'lookup-tables.json');
        expect(Object.values(files).join('\n')).to.not.match(/sekret/);
        expect(files['queries.json']).to.not.contain('503');
        expect(files['lookup-tables.json']).to.not.contain('unused');

        // There: a uom table of its own with one row, its columns the other way round, and STAGING under another id
        const to = install('to-', { environments: [environment('v-to', 'STAGING')] });
        const mine = await to.lookups.create('UOM', ['new', 'old']);
        await to.lookups.save({ ...mine, rows: [{ c1: 'EACH', c2: 'EACH' }] });
        const review = (await to.send('file', { name: 'stock.dbmn.zip', data: from.file }))('review');
        const reports = review.reports as Array<{ key: string; kind: string; status: string; note: string }>;
        expect(reports.map(r => [r.kind, r.status])).to.deep.equal([['Query', 'New'], ['Lookup table', 'Adds rows']]);
        expect(reports[0].note).to.equal('1 view');

        const done = (await to.send('import', { ids: (review.rows as Item[]).map(r => r.id), reports: reports.map(r => r.key) }))('imported');
        expect(done.errors).to.deep.equal([]);
        const [query] = listQueries(to.state);
        expect(query.name).to.equal('Stock check');
        expect(query.sources[0].endpointId).to.equal(to.endpoints[0].id);
        expect(query.sources[0].fetch).to.deep.equal({ environmentId: 'v-to', variables: { org: '880' } });
        expect(query.sources[0].lastRun).to.equal(undefined);
        // (old and new are c2 and c1 there)
        expect((query.select as unknown as Array<{ fns: unknown[] }>)[0].fns).to.deep.equal([{ fn: 'translate', table: mine.id, from: 'c2', to: 'c1' }]);
        expect(((await to.lookups.get(mine.id))!).rows).to.have.length(2);
        await to.send('openQuery', { id: query.id });
        expect(to.opened).to.equal(query.id);
    });

    it('an endpoint renamed in the review is still the one the query runs', async () => {
        const { from, uomId } = await sender();
        await from.send('export', { endpoints: ['e-from'], environments: [], queries: ['qry-stock'], lookups: [uomId] });
        const to = install('to-', { environments: [environment('v-to', 'STAGING')] });
        await to.send('file', { name: 'stock.dbmn.zip', data: from.file });
        const review = (await to.send('options', { tags: [], existing: 'update', names: { 'e-from': 'Stock by org' } }))('review');
        await to.send('import', { ids: (review.rows as Item[]).map(r => r.id), reports: ['query:0', 'lookup:uom'] });
        expect(to.endpoints[0].name).to.equal('Stock by org');
        expect(listQueries(to.state)[0].sources[0].endpointId).to.equal(to.endpoints[0].id);
        expect((await to.lookups.list()).map(t => t.name)).to.deep.equal(['uom']);
    });

    it('only what is ticked: a query on its own, and nothing of the lookup table', async () => {
        const { from, uomId } = await sender();
        await from.send('export', { endpoints: [], environments: [], queries: ['qry-stock'], lookups: [uomId] });
        const to = install('to-');
        const review = (await to.send('file', { name: 'q.dbmn.zip', data: from.file }))('review');
        expect((review.reports as Array<{ note: string }>)[0].note).to.contain('Needs an endpoint you don\'t have: Get stock');
        await to.send('import', { ids: [], reports: ['query:0'] });
        expect(listQueries(to.state)).to.have.length(1);
        expect(await to.lookups.list()).to.deep.equal([]);
    });
});
