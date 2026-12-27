// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A saved query runs its own APIs (query-runs.ts, 2026-12-27): each view with a `fetch` runs in the background, one
 * after another, and its new run is written to it by id. A failed run marks its view and it sits out.
 *   npm run test:core
 */
import { expect } from 'chai';
import { getQuery, importQueryCopy, queryForSupport, saveQuery, sitsOut, type SavedQuery } from '../../../services/query/query-store';
import { queryRunning, runQuery, type QueryRunPorts } from '../../../services/query/query-runs';
import type { BackgroundRunRequest, BackgroundRunResult } from '../../../services/execution/run-orchestrator';

const memory = () => { const m = new Map<string, unknown>(); return { get: <T>(k: string) => m.get(k) as T, update: async (k: string, v: unknown) => { m.set(k, v); } }; };

const ENVS = [
    { id: 'env-prod', name: 'PROD', environmentType: 'production' },
    { id: 'env-stg', name: 'STAGING', environmentType: 'test' }
];

const view = (id: string, name: string, environmentId: string, environment: string, variables?: Record<string, string>) => ({
    id, name, endpointId: 'ep-items', endpointName: 'Get items', executionId: `old-${id}`, isBatch: false, environment,
    executedAt: '2026-12-01T00:00:00.000Z', fetch: { environmentId, ...(variables ? { variables } : {}) }
});

function QUERY(): SavedQuery {
    return {
        id: 'qry-1', name: 'Items by org', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
        sources: [
            view('vP', 'Prod', 'env-prod', 'PROD'),
            view('v880', 'Org880', 'env-stg', 'STAGING', { org: '880' }),
            view('v990', 'Org990', 'env-stg', 'STAGING', { org: '990' }),
            { id: 'vF', name: 'Expected', endpointId: '', endpointName: '', executionId: '', file: { name: 'expected.csv' } }
        ],
        joins: []
    } as unknown as SavedQuery;
}

async function world(answer: (r: BackgroundRunRequest) => BackgroundRunResult | Promise<BackgroundRunResult>, confirm: 'yes' | 'no' | 'nowhere' = 'yes') {
    const state = memory();
    await saveQuery(state, QUERY());
    const asked: BackgroundRunRequest[] = [];
    const confirmed: string[][] = [];
    const questions: { production: string[]; others: string[] }[] = [];
    const ports: QueryRunPorts = {
        state,
        environments: async () => ENVS,
        confirmRuns: async ask => { questions.push(ask); confirmed.push([...ask.production, ...ask.others]); return confirm === 'nowhere' ? undefined : confirm === 'yes'; },
        runInBackground: async r => { asked.push(r); return answer(r); },
        getExecution: async id => ({ startedAt: `2026-12-27T01:00:00.000Z#${id}` }),
        now: () => '2026-12-27T02:00:00.000Z'
    };
    return { state, ports, asked, confirmed, questions, query: () => getQuery(state, 'qry-1')! };
}

const ok = (r: BackgroundRunRequest): BackgroundRunResult => ({ ok: true, executionId: `new-${r.startedBy.viewId}`, isBatch: false });

describe('A saved query runs its own APIs', () => {
    it('each view that runs, one after another, in its environment with its values; the file only reads', async () => {
        const w = await world(ok);
        const result = await runQuery(w.ports, 'qry-1');
        expect(result.ran).to.equal(true);
        expect(w.asked.map(a => [a.startedBy.viewId, a.environmentId, a.variables?.org ?? '', a.productionConfirmed])).to.deep.equal([
            ['vP', 'env-prod', '', true], ['v880', 'env-stg', '880', false], ['v990', 'env-stg', '990', false]
        ]);
        expect(w.asked[0].startedBy).to.deep.equal({ queryId: 'qry-1', queryName: 'Items by org', viewId: 'vP', viewName: 'Prod' });
        const v990 = w.query().sources.find(s => s.id === 'v990')!;
        expect(v990.executionId).to.equal('new-v990');
        expect(v990.executedAt).to.equal('2026-12-27T01:00:00.000Z#new-v990');
        expect(v990.lastRun).to.deep.equal({ at: '2026-12-27T02:00:00.000Z', ok: true });
        expect(w.query().sources.find(s => s.id === 'vF')!.lastRun).to.equal(undefined);
    });

    it('production is confirmed once, naming each run; a no, or nowhere to ask, runs nothing', async () => {
        const yes = await world(ok);
        await runQuery(yes.ports, 'qry-1');
        expect(yes.confirmed).to.deep.equal([['Prod: GET Get items on PROD']]);
        for (const said of ['no', 'nowhere'] as const) {
            const w = await world(ok, said);
            const result = await runQuery(w.ports, 'qry-1');
            expect(result.ran).to.equal(false);
            expect(w.asked).to.have.length(0);
            expect(w.query().sources[0].executionId).to.equal('old-vP');
        }
    });

    it('a POST in production is named by its method and path in the one confirm', async () => {
        const w = await world(ok);
        w.ports.endpointOf = async () => ({ method: 'post', path: '/orders' });
        await runQuery(w.ports, 'qry-1');
        // (and the POSTs elsewhere, in the same one question)
        expect(w.questions).to.deep.equal([{ production: ['Prod: POST /orders on PROD'], others: ['Org880: POST /orders on STAGING', 'Org990: POST /orders on STAGING'] }]);
    });

    it('a failed run is never sent again by itself: one try per view per run of the query', async () => {
        const w = await world(r => ({ ok: false, error: 'The API answered HTTP 500.', executionId: `bad-${r.startedBy.viewId}`, httpStatus: 500 }));
        await runQuery(w.ports, 'qry-1');
        expect(w.asked.map(a => a.startedBy.viewId)).to.deep.equal(['vP', 'v880', 'v990']);
    });

    it('a failed run marks its view, which sits out and keeps no new result; the others carry on', async () => {
        const w = await world(r => r.startedBy.viewId === 'v880' ? { ok: false, error: 'The API answered HTTP 500.', executionId: 'bad', httpStatus: 500 } : ok(r));
        const result = await runQuery(w.ports, 'qry-1');
        expect(result.ran && result.views.map(v => [v.viewId, v.ok])).to.deep.equal([['vP', true], ['v880', false], ['v990', true]]);
        const v880 = w.query().sources.find(s => s.id === 'v880')!;
        expect(v880.lastRun).to.deep.equal({ at: '2026-12-27T02:00:00.000Z', ok: false, error: 'The API answered HTTP 500.' });
        expect(sitsOut(v880)).to.equal(true);
        expect(sitsOut(w.query().sources.find(s => s.id === 'v990')!)).to.equal(false);
        // (a later run that works brings it back)
        const again = await world(ok);
        await saveQuery(again.state, w.query());
        await runQuery(again.ports, 'qry-1');
        expect(sitsOut(again.query().sources.find(s => s.id === 'v880')!)).to.equal(false);
    });

    it('written by view id onto the query as it is then: an edit made during the run is kept, a removed view is not brought back', async () => {
        const w = await world(async r => {
            if (r.startedBy.viewId === 'vP') {
                const q = getQuery(w.state, 'qry-1')!;
                q.name = 'Renamed meanwhile';
                q.sources = q.sources.filter(s => s.id !== 'v990');
                await saveQuery(w.state, q);
            }
            return ok(r);
        });
        await runQuery(w.ports, 'qry-1');
        expect(w.query().name).to.equal('Renamed meanwhile');
        expect(w.query().sources.map(s => s.id)).to.deep.equal(['vP', 'v880', 'vF']);
        expect(w.query().sources.find(s => s.id === 'v880')!.executionId).to.equal('new-v880');
    });

    it('one run of a query at a time', async () => {
        let release: () => void = () => undefined;
        const w = await world(r => new Promise(resolve => { release = () => resolve(ok(r)); }));
        const first = runQuery(w.ports, 'qry-1');
        await new Promise(r => setTimeout(r, 0));
        expect(queryRunning('qry-1')).to.equal(true);
        expect(await runQuery(w.ports, 'qry-1')).to.deep.equal({ ran: false, reason: 'Items by org is running already.' });
        for (let i = 0; i < 3; i++) { release(); await new Promise(r => setTimeout(r, 0)); }
        await first;
        expect(queryRunning('qry-1')).to.equal(false);
    });

    it('an environment found by name when its id is not here; two of that name are refused, never guessed', async () => {
        const w = await world(ok);
        const q = w.query();
        q.sources[1].fetch!.environmentId = 'env-elsewhere';
        await saveQuery(w.state, q);
        w.ports.environments = async () => [...ENVS];
        await runQuery(w.ports, 'qry-1');
        expect(w.asked.find(a => a.startedBy.viewId === 'v880')!.environmentId).to.equal('env-stg');

        const two = await world(ok);
        const q2 = two.query();
        q2.sources[1].fetch!.environmentId = 'env-elsewhere';
        await saveQuery(two.state, q2);
        two.ports.environments = async () => [...ENVS, { id: 'env-stg-2', name: 'STAGING', environmentType: 'test' }];
        const result = await runQuery(two.ports, 'qry-1');
        expect(two.asked.some(a => a.startedBy.viewId === 'v880')).to.equal(false);
        expect(result.ran && result.views.find(v => v.viewId === 'v880')).to.deep.include({ ok: false, error: 'Two environments are called STAGING: pick the one it runs in.' });
    });

    it('a query with no view that runs says so', async () => {
        const state = memory();
        const q = QUERY();
        q.sources.forEach(s => delete s.fetch);
        await saveQuery(state, q);
        const result = await runQuery({ state, environments: async () => ENVS, confirmRuns: async () => true, runInBackground: async () => ({ ok: false, error: 'x' }) }, 'qry-1');
        expect(result).to.deep.equal({ ran: false, reason: 'None of its views runs an API.' });
    });
});

describe('What a view runs, in a copy of the query', () => {
    it('Copy the query carries fetch, never how its last run went', () => {
        const q = QUERY();
        q.sources[1].lastRun = { at: 'x', ok: false, error: 'The API answered HTTP 500.' };
        const copy = queryForSupport(q, ENVS);
        expect(copy.query.sources![1].fetch).to.deep.equal({ environmentId: 'env-stg', variables: { org: '880' } });
        expect(copy.query.sources!.some(s => 'lastRun' in s)).to.equal(false);
    });

    describe('never a secret', () => {
        const SECRET = 'S3CR3T-value-9f2';
        const withSecrets = () => {
            const q = QUERY();
            q.sources[1].fetch = { environmentId: 'env-stg', variables: { org: '880', site: SECRET, token: SECRET }, values: { sku: 'A1', password: SECRET } };
            return q;
        };

        it('a variable marked secret after the query was saved is left out of the copy', () => {
            const text = JSON.stringify(queryForSupport(withSecrets(), [...ENVS.filter(e => e.id !== 'env-stg'), { id: 'env-stg', name: 'STAGING', secretVariables: ['site'] }]));
            expect(text).to.not.include(SECRET);
            const fetch = (JSON.parse(text) as { query: SavedQuery }).query.sources[1].fetch;
            expect(fetch).to.deep.equal({ environmentId: 'env-stg', variables: { org: '880' }, values: { sku: 'A1' } });
        });

        it('a name that looks secret (token, password) is left out, marked or not', () => {
            const text = JSON.stringify(queryForSupport(withSecrets(), ENVS));
            expect(text).to.not.include('"token"');
            expect(text).to.not.include('"password"');
        });

        it('its environment not found: none of its header values go, as their secrets can\'t be told', () => {
            for (const environments of [[], ENVS.filter(e => e.id !== 'env-stg')]) {
                const text = JSON.stringify(queryForSupport(withSecrets(), environments));
                expect(text).to.not.include(SECRET);
                expect((JSON.parse(text) as { query: SavedQuery }).query.sources[1].fetch).to.deep.equal({ environmentId: 'env-stg', values: { sku: 'A1' } });
            }
        });

        it('an edited copy with a secret in it: the import leaves it out', async () => {
            const copy = queryForSupport(QUERY(), ENVS);
            copy.query.sources![1].fetch = { environmentId: 'env-stg', variables: { org: '880', site: SECRET }, values: { apiKey: SECRET } };
            const { query } = await importQueryCopy(memory(), JSON.stringify(copy), [{ id: 'my-stg', name: 'STAGING', secretVariables: ['site'] }]);
            expect(JSON.stringify(query)).to.not.include(SECRET);
            expect(query!.sources[1].fetch).to.deep.equal({ environmentId: 'my-stg', variables: { org: '880' } });
        });
    });

    it('on import, the environment is found by its name; two of that name leave it as it came', async () => {
        const q = QUERY();
        q.sources[1].lastRun = { at: 'x', ok: true };
        const text = JSON.stringify(queryForSupport(q, ENVS));
        const here = [{ id: 'my-stg', name: 'STAGING' }, { id: 'my-prod', name: 'PROD' }];
        const { query } = await importQueryCopy(memory(), text, here);
        expect(query!.sources.map(s => s.fetch?.environmentId)).to.deep.equal(['my-prod', 'my-stg', 'my-stg', undefined]);
        expect(query!.sources[1].lastRun).to.equal(undefined);
        const twice = await importQueryCopy(memory(), text, [...here, { id: 'my-stg-2', name: 'STAGING' }]);
        expect(twice.query!.sources[1].fetch!.environmentId).to.equal('env-stg');
    });
});

/**
 * A view of a batch from a file or a table only reads (2026-12-27): Run query would have sent it again as one request
 * (an extra write for a POST) and put that one answer in place of the batch's result. A paged GET is a batch too and
 * keeps running, the second time as well (its view then names a batch). What the run was decides, not isBatch alone.
 */
describe('Run query: a view of a Run file or Run table batch only reads', () => {
    const PAGED_CONFIG = { method: 'GET', path: '/items', queryParams: { page: { value: '{{A8:PAGE:0:totalCount}}', enabled: true } } };
    const FILE_CONFIG = { method: 'POST', path: '/orders', queryParams: {} };
    const RUNS: Record<string, { executionType: string; endpointConfig?: unknown; startedAt: string }> = {
        'old-vP': { executionType: 'individual', startedAt: '2026-12-01T00:00:00.000Z' },
        'old-v880': { executionType: 'batch', endpointConfig: FILE_CONFIG, startedAt: '2026-12-01T00:00:00.000Z' },
        'old-v990': { executionType: 'batch', endpointConfig: PAGED_CONFIG, startedAt: '2026-12-01T00:00:00.000Z' }
    };

    async function batchWorld() {
        const w = await world(ok);
        // (v880 reads a 500-row Run file batch, and already has a fetch: a saved query from before, or one made from it)
        const q = w.query();
        q.sources.forEach(s => { if (s.id === 'v880' || s.id === 'v990') s.isBatch = true; });
        await saveQuery(w.state, q);
        w.ports.getExecution = async id => RUNS[id] ?? { startedAt: `2026-12-27T01:00:00.000Z#${id}`, executionType: 'individual' };
        return w;
    }

    it('nothing is sent for the batch view and its result stays; the other views, the paged GET included, run', async () => {
        const w = await batchWorld();
        const result = await runQuery(w.ports, 'qry-1');
        expect(result.ran).to.equal(true);
        expect(w.asked.map(a => a.startedBy.viewId)).to.deep.equal(['vP', 'v990']);
        const v880 = w.query().sources.find(s => s.id === 'v880')!;
        expect(v880.executionId).to.equal('old-v880');
        expect(v880.lastRun).to.equal(undefined);
        expect(result.ran && result.views.map(v => v.viewId)).to.deep.equal(['vP', 'v990']);
    });

    it('the paged GET runs again the second time, when its view names the batch its first run made', async () => {
        const w = await batchWorld();
        w.ports.runInBackground = async r => { w.asked.push(r); return { ok: true, executionId: `paged-${w.asked.length}`, isBatch: true }; };
        const pagedRun = (id: string) => (id.startsWith('paged-') ? { executionType: 'batch', endpointConfig: PAGED_CONFIG, startedAt: '2026-12-27T01:00:00.000Z' } : RUNS[id]);
        w.ports.getExecution = async id => pagedRun(id) ?? null;
        await runQuery({ ...w.ports, only: ['v990'] }, 'qry-1');
        expect(w.query().sources.find(s => s.id === 'v990')).to.include({ executionId: 'paged-1', isBatch: true });
        await runQuery({ ...w.ports, only: ['v990'] }, 'qry-1');
        expect(w.asked.map(a => a.startedBy.viewId)).to.deep.equal(['v990', 'v990']);
    });

    it('Run it again on the batch view sends nothing and says why; a batch whose run has gone is not guessed at', async () => {
        const w = await batchWorld();
        const one = await runQuery({ ...w.ports, only: ['v880'] }, 'qry-1');
        expect(one.ran).to.equal(false);
        expect(!one.ran && one.reason).to.match(/batch/i);
        expect(w.asked).to.have.length(0);
        // (no record to tell a file batch from a paged one: a batch view only reads)
        w.ports.getExecution = async () => null;
        await runQuery(w.ports, 'qry-1');
        expect(w.asked.map(a => a.startedBy.viewId)).to.deep.equal(['vP']);
    });
});

/**
 * Run query asks before it sends a POST, PUT, PATCH or DELETE outside production too (James, 2026-12-27: "1. yes"):
 * one question a click, listing every production run and every other run that isn't a GET. GETs outside production
 * are never listed; a query of only those asks nothing.
 */
describe('Run query: one question before anything that may change data', () => {
    const ENDPOINTS: Record<string, { method: string; path: string }> = { 'ep-items': { method: 'GET', path: '/items' }, 'ep-orders': { method: 'POST', path: '/orders' } };
    async function changing(posts: string[], answer: 'yes' | 'no' | 'nowhere' = 'yes', noProduction = true) {
        const w = await world(r => ({ ok: true, executionId: `new-${r.startedBy.viewId}`, isBatch: false }), answer);
        const q = w.query();
        if (noProduction) q.sources = q.sources.filter(s => s.id !== 'vP');
        q.sources.forEach(s => { if (posts.includes(s.id)) s.endpointId = 'ep-orders'; });
        await saveQuery(w.state, q);
        w.ports.endpointOf = async id => ENDPOINTS[id];
        return w;
    }

    it('a POST in UAT asks once, listing it; the GETs are not listed; yes sends it, confirmed', async () => {
        const w = await changing(['v880']);
        const result = await runQuery(w.ports, 'qry-1');
        expect(result.ran).to.equal(true);
        expect(w.questions).to.deep.equal([{ production: [], others: ['Org880: POST /orders on STAGING'] }]);
        expect(w.asked.map(a => [a.startedBy.viewId, !!a.sendConfirmed])).to.deep.equal([['v880', true], ['v990', false]]);
    });

    it('Cancel sends nothing at all; nowhere to ask sends nothing and says why', async () => {
        const no = await changing(['v880'], 'no');
        expect(await runQuery(no.ports, 'qry-1')).to.deep.equal({ ran: false, reason: 'Not run: nothing was sent.' });
        expect(no.asked).to.have.length(0);
        const nowhere = await changing(['v880'], 'nowhere');
        expect(await runQuery(nowhere.ports, 'qry-1')).to.deep.equal({ ran: false, reason: 'Items by org sends requests that may change data, and there is nowhere to confirm them.' });
        expect(nowhere.asked).to.have.length(0);
    });

    it('GETs only, outside production: nothing is asked', async () => {
        const w = await changing([]);
        await runQuery(w.ports, 'qry-1');
        expect(w.questions).to.deep.equal([]);
        expect(w.asked.map(a => a.startedBy.viewId)).to.deep.equal(['v880', 'v990']);
    });

    it('production and a POST elsewhere: one question, production first', async () => {
        const w = await changing(['v990'], 'yes', false);
        await runQuery(w.ports, 'qry-1');
        expect(w.questions).to.deep.equal([{ production: ['Prod: GET /items on PROD'], others: ['Org990: POST /orders on STAGING'] }]);
        expect(w.asked.map(a => [a.startedBy.viewId, !!a.productionConfirmed, !!a.sendConfirmed])).to.deep.equal([['vP', true, false], ['v880', false, false], ['v990', false, true]]);
    });

    it('Run it again on a POST asks, for that one view; on a GET it doesn\'t', async () => {
        const w = await changing(['v880']);
        await runQuery({ ...w.ports, only: ['v880'] }, 'qry-1');
        expect(w.questions).to.deep.equal([{ production: [], others: ['Org880: POST /orders on STAGING'] }]);
        await runQuery({ ...w.ports, only: ['v990'] }, 'qry-1');
        expect(w.questions).to.have.length(1);
        expect(w.asked.map(a => a.startedBy.viewId)).to.deep.equal(['v880', 'v990']);
    });
});
