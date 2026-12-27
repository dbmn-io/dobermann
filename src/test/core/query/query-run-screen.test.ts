// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Run query on the Query screen (2026-12-27): the footer's Run query runs each view's API in the background, one after
 * another, saying which is running and which waits; a failed run is said on its view (left out, no older result read);
 * Run it again runs that view only; Runs in changes where a view runs; a view added from History takes its fetch from
 * its run. The engine itself is query-runs.test.ts and run-in-background.test.ts.
 *   npm run test:core
 */
import * as assert from 'assert';
import { QueryController } from '../../../screens/query/query.controller';
import { ScreenSession } from '../../../screens/screen-session';
import { fetchFromRun } from '../../../services/query/query-runs';
import { importQueryCopy } from '../../../services/query/query-store';
import type { SavedQuery } from '../../../services/query/query-store';
import type { BackgroundRunRequest, BackgroundRunResult } from '../../../services/execution/run-orchestrator';

type Msg = Record<string, unknown> & { type: string };

const ENVS = [
    {
        id: 'env-s', name: 'STAGING', environmentType: 'development', variables: { org: '880', token: 'x' }, secretVariables: ['token'],
        variableSettings: { org: { showInHeader: true, options: ['880', '990', '770'], labels: { 880: 'Brisbane', 990: 'Melbourne', 770: 'Sydney' } }, token: { showInHeader: true, options: ['x', 'y'] } }
    },
    { id: 'env-t', name: 'TEST', environmentType: 'development' }
];

function view(id: string, name: string, extra: Record<string, unknown> = {}) {
    return { id, name, endpointId: 'ep-1', endpointName: 'Get items', view: '', executionId: `old-${id}`, isBatch: false, environment: 'STAGING', executedAt: '2026-12-01T00:00:00Z', ...extra };
}

function world(answer: (r: BackgroundRunRequest) => BackgroundRunResult, sources = [view('v1', 'Brisbane', { fetch: { environmentId: 'env-s', variables: { org: '880' } } }), view('v2', 'Melbourne', { fetch: { environmentId: 'env-s', variables: { org: '990' } } })]) {
    const query = { id: 'qry-1', name: 'Items', reached: 1, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', sources, joins: [] } as unknown as SavedQuery;
    const store = new Map<string, unknown>([['queries', [query]]]);
    const seen: Msg[] = [];
    const toasts: string[] = [];
    const asked: BackgroundRunRequest[] = [];
    const runs: Record<string, { id: string; environmentId?: string; environmentVariables?: Record<string, string>; startedAt: string; status: string; endpointName: string; executionType?: string; endpointConfig?: unknown }> = {
        'old-v3': { id: 'old-v3', environmentId: 'env-t', environmentVariables: { org: '770' }, startedAt: '2026-12-01T00:00:00Z', status: 'completed', endpointName: 'Get items' },
        // A Run file batch of 500 rows, and a paged GET's batch of its pages
        'old-vFile': { id: 'old-vFile', environmentId: 'env-s', startedAt: '2026-12-01T00:00:00Z', status: 'completed', endpointName: 'Get items', executionType: 'batch', endpointConfig: { method: 'POST', path: '/items', queryParams: {} } },
        'old-vFile2': { id: 'old-vFile2', environmentId: 'env-s', startedAt: '2026-12-01T00:00:00Z', status: 'completed', endpointName: 'Get items', executionType: 'batch', endpointConfig: { method: 'POST', path: '/items', queryParams: {} } },
        'old-vPaged': { id: 'old-vPaged', environmentId: 'env-s', startedAt: '2026-12-01T00:00:00Z', status: 'completed', endpointName: 'Get items', executionType: 'batch', endpointConfig: { method: 'GET', path: '/items', queryParams: { page: { value: '{{A8:PAGE:0:totalCount}}', enabled: true } } } }
    };
    // (a question is answered with modal.answer: as the user's click comes back to the screen)
    const modal: { answer: string; asked: Msg[] } = { answer: '', asked: [] };
    const session = new ScreenSession({ post: (m: Msg) => {
        seen.push(m);
        if (m.type === 'dbmnModalRequest') {
            modal.asked.push(m);
            setTimeout(() => { void controller.handleMessage({ type: 'dbmnModalResult', requestId: m.requestId, result: { actionId: modal.answer, fields: {} } } as never); }, 0);
        }
    } } as never, { openExternal() { /* */ } } as never);
    const ports = {
        metadata: { getUnifiedExecutionHistory: async () => [], getExecution: async (id: string) => runs[id] ?? { id, startedAt: '2026-12-27T01:00:00Z', status: 'completed', endpointName: 'Get items' }, getBatchExecution: async () => null },
        environments: { getEnvironment: async (id: string) => ENVS.find(e => e.id === id), getAllEnvironments: async () => ENVS },
        endpoints: { getEndpoint: async (id: string) => (id === 'ep-post' ? { id, name: 'Send order', method: 'POST', path: '/orders' } : { id: 'ep-1', name: 'Get items', method: 'GET', path: '/items' }), updateEndpoint: async () => undefined },
        state: { get: (k: string) => store.get(k), update: async (k: string, v: unknown) => { store.set(k, v); } },
        toast: { info: (m: string) => toasts.push(m), warn: (m: string) => toasts.push(m), error: (m: string) => toasts.push(m) },
        logger: { log() { /* */ }, error() { /* */ } },
        host: { close() { /* */ }, openConsole: async () => { /* */ } },
        runInBackground: async (r: BackgroundRunRequest) => { asked.push(r); return answer(r); },
        runValues: async () => ({ runsOf: () => [{ at: Date.parse('2026-11-30T23:59:00Z'), values: { sku: 'A1' } }], valuesOf: () => [], givenTo: () => [] })
    };
    const controller = new QueryController(session, ports as never, { queryId: query.id });
    const saved = () => (store.get('queries') as SavedQuery[])[0];
    const lastState = () => [...seen].reverse().find(m => m.type === 'query.state') as Msg & { views: Array<Record<string, unknown>>; running: boolean; runEnvironments: unknown[] };
    return { controller, seen, toasts, asked, saved, lastState, modal };
}

const ok = (r: BackgroundRunRequest): BackgroundRunResult => ({ ok: true, executionId: `new-${r.startedBy.viewId}`, isBatch: false });

describe('Query: Run query on the screen', function () {
    this.timeout(20000);

    it('runs each view one after another, saying which runs and which waits, then reads the new results', async () => {
        const w = world(ok);
        await w.controller.handleMessage({ type: 'query.ready' } as never);
        await w.controller.handleMessage({ type: 'query.run' } as never);
        assert.deepStrictEqual(w.asked.map(a => [a.startedBy.viewId, a.environmentId, a.variables?.org]), [['v1', 'env-s', '880'], ['v2', 'env-s', '990']]);
        const phases = w.seen.filter(m => m.type === 'query.runs').map(m => JSON.stringify(m.phases));
        // (no bars until the first run starts: never behind the production question)
        assert.deepStrictEqual(phases.slice(0, 3), ['{}', '{"v1":"run","v2":"wait"}', '{"v2":"wait"}']);
        // (then on to Results)
        assert.deepStrictEqual(w.seen.filter(m => m.type === 'query.ran').map(m => m.ok), [true]);
        assert.strictEqual((w.seen.filter(m => m.type === 'query.runs').pop() as Msg).running, false);
        assert.deepStrictEqual(w.saved().sources.map(s => s.executionId), ['new-v1', 'new-v2']);
        const state = w.lastState();
        assert.deepStrictEqual(state.views.map(v => [v.canRun, v.runsIn, v.failed]), [[true, 'STAGING', ''], [true, 'STAGING', '']]);
        assert.strictEqual(state.runEnvironments.length, 2);
        w.controller.dispose();
    });

    it('a failed run is said on its view and in a toast, its old result not read; Run it again runs only it', async () => {
        let fail = true;
        const w = world(r => (r.startedBy.viewId === 'v2' && fail ? { ok: false, error: 'The API answered HTTP 503.', httpStatus: 503 } : ok(r)));
        await w.controller.handleMessage({ type: 'query.ready' } as never);
        await w.controller.handleMessage({ type: 'query.run' } as never);
        const v2 = w.lastState().views.find(v => v.id === 'v2')!;
        assert.strictEqual(v2.failed, 'The API answered HTTP 503.');
        assert.ok(w.toasts.some(t => t === '1 of 2 runs failed. Melbourne: The API answered HTTP 503. It is left out of the results.'), w.toasts.join(' | '));
        fail = false;
        w.asked.length = 0;
        await w.controller.handleMessage({ type: 'query.run', only: 'v2' } as never);
        assert.deepStrictEqual(w.asked.map(a => a.startedBy.viewId), ['v2']);
        assert.strictEqual(w.lastState().views.find(v => v.id === 'v2')!.failed, '');
        assert.strictEqual(w.saved().sources[1].executionId, 'new-v2');
        w.controller.dispose();
    });

    it('Runs in changes where a view runs next time; nothing runs now', async () => {
        const w = world(ok);
        await w.controller.handleMessage({ type: 'query.ready' } as never);
        await w.controller.handleMessage({ type: 'query.runsIn', id: 'v1', environmentId: 'env-t' } as never);
        assert.strictEqual(w.asked.length, 0);
        assert.deepStrictEqual(w.saved().sources[0].fetch, { environmentId: 'env-t', variables: { org: '880' } });
        assert.strictEqual(w.lastState().views[0].runsIn, 'TEST');
        w.controller.dispose();
    });

    it('Runs in offers each header variable with options (never a secret), and a pick saves the value it runs with', async () => {
        const w = world(ok);
        await w.controller.handleMessage({ type: 'query.ready' } as never);
        const state = w.lastState() as unknown as { runEnvironments: Array<{ name: string; headers: Array<{ name: string; options: Array<{ value: string; label: string }> }> }>; views: Array<{ runsWith: Record<string, string> }> };
        assert.deepStrictEqual(state.runEnvironments[0].headers.map(h => [h.name, h.options.map(o => o.label)]), [['org', ['Brisbane', 'Melbourne', 'Sydney']]]);
        assert.deepStrictEqual(state.views.map(v => v.runsWith), [{ org: '880' }, { org: '990' }]);
        await w.controller.handleMessage({ type: 'query.runsWith', id: 'v2', name: 'org', value: '770' } as never);
        await w.controller.handleMessage({ type: 'query.runsWith', id: 'v2', name: 'token', value: 'y' } as never);
        await w.controller.handleMessage({ type: 'query.runsWith', id: 'v2', name: 'org', value: '123' } as never);
        assert.deepStrictEqual(w.saved().sources[1].fetch, { environmentId: 'env-s', variables: { org: '770' } });
        await w.controller.handleMessage({ type: 'query.run', only: 'v2' } as never);
        assert.deepStrictEqual(w.asked.map(a => a.variables), [{ org: '770' }]);
        w.controller.dispose();
    });

    it('a view added from History runs where its run ran, with its header values and the inputs it was given', async () => {
        const w = world(ok, [view('v3', 'Sydney', { executionId: 'old-v3', environment: 'TEST' })]);
        await w.controller.handleMessage({ type: 'query.ready' } as never);
        await w.controller.handleMessage({ type: 'query.run' } as never);
        assert.deepStrictEqual(w.asked.map(a => [a.environmentId, a.variables, a.values]), [['env-t', { org: '770' }, { sku: 'A1' }]]);
        w.controller.dispose();
    });

    it('a query handed over with fetch and no runs: imported, its endpoint found by name, "Not run yet", then Run query fills it', async () => {
        // (the endpoint came in a .dbmn.zip, so it has a new id here; the environment too)
        const copy = { kind: 'dbmn.query', version: 1, copiedAt: '2026-12-27T00:00:00Z', query: { name: 'Handed over', joins: [], sources: [
            { id: 'v1', name: 'Brisbane', endpointId: 'their-ep', endpointName: 'Get items', request: 'GET /items', view: '', executionId: '', isBatch: false, environment: 'STAGING', executedAt: '', fetch: { environmentId: 'their-env', variables: { org: '880' } } }
        ] } };
        const store = new Map<string, unknown>();
        const state = { get: (k: string) => store.get(k), update: async (k: string, v: unknown) => { store.set(k, v); } };
        const made = await importQueryCopy(state as never, JSON.stringify(copy), [{ id: 'env-s', name: 'STAGING' }], [{ id: 'ep-1', name: 'Get items', method: 'GET', path: '/items' }, { id: 'ep-2', name: 'Get orders', method: 'GET', path: '/orders' }]);
        const source = made.query!.sources[0];
        assert.deepStrictEqual([source.endpointId, source.fetch?.environmentId], ['ep-1', 'env-s']);

        const w = world(ok, [{ ...source }] as never);
        await w.controller.handleMessage({ type: 'query.ready' } as never);
        assert.deepStrictEqual(w.lastState().views.map(v => [v.canRun, v.error]), [[true, 'Not run yet: click Run query.']]);
        await w.controller.handleMessage({ type: 'query.run' } as never);
        assert.deepStrictEqual(w.asked.map(a => [a.endpointId, a.environmentId, a.variables]), [['ep-1', 'env-s', { org: '880' }]]);
        assert.strictEqual(w.saved().sources[0].executionId, 'new-v1');
        w.controller.dispose();
    });

    it('a view of a Run file batch only reads: no fetch, no Runs in or org pick, not run; the paged GET\'s batch runs (2026-12-27)', async () => {
        const w = world(ok, [
            view('v1', 'Brisbane', { fetch: { environmentId: 'env-s', variables: { org: '880' } } }),
            // (a fetch saved before: it still never runs)
            view('vFile', 'Orders', { isBatch: true, fetch: { environmentId: 'env-s', variables: { org: '880' } } }),
            view('vFile2', 'Orders2', { isBatch: true }),
            view('vPaged', 'All items', { isBatch: true })
        ]);
        await w.controller.handleMessage({ type: 'query.ready' } as never);
        const can = () => Object.fromEntries(w.lastState().views.map(v => [v.id, v.canRun]));
        assert.deepStrictEqual(can(), { v1: true, vFile: false, vFile2: false, vPaged: true });
        assert.strictEqual(w.saved().sources.find(s => s.id === 'vFile2')!.fetch, undefined, 'no fetch made for it');
        assert.strictEqual(w.saved().sources.find(s => s.id === 'vPaged')!.fetch?.environmentId, 'env-s');
        // Runs in and an org pick change nothing on it
        await w.controller.handleMessage({ type: 'query.runsIn', id: 'vFile2', environmentId: 'env-t' } as never);
        await w.controller.handleMessage({ type: 'query.runsWith', id: 'vFile', name: 'org', value: '990' } as never);
        assert.strictEqual(w.saved().sources.find(s => s.id === 'vFile2')!.fetch, undefined);
        assert.strictEqual(w.saved().sources.find(s => s.id === 'vFile')!.fetch?.variables?.org, '880');
        // Run this one on it: nothing sent, and why
        await w.controller.handleMessage({ type: 'query.run', only: 'vFile' } as never);
        assert.strictEqual(w.asked.length, 0);
        assert.match(w.toasts.pop() ?? '', /batch/);
        // Run query: the others run, its result stays
        await w.controller.handleMessage({ type: 'query.run' } as never);
        assert.deepStrictEqual(w.asked.map(a => a.startedBy.viewId), ['v1', 'vPaged']);
        assert.deepStrictEqual(w.saved().sources.map(s => s.executionId), ['new-v1', 'old-vFile', 'old-vFile2', 'new-vPaged']);
    });

    it('a POST outside production asks first, once, as "Send these requests?"; Cancel sends nothing (2026-12-27)', async () => {
        const w = world(ok, [
            view('v1', 'Brisbane', { fetch: { environmentId: 'env-s', variables: { org: '880' } } }),
            view('v2', 'Orders', { endpointId: 'ep-post', fetch: { environmentId: 'env-s', variables: { org: '990' } } })
        ]);
        await w.controller.handleMessage({ type: 'query.ready' } as never);
        w.modal.answer = 'cancel';
        await w.controller.handleMessage({ type: 'query.run' } as never);
        assert.strictEqual(w.asked.length, 0, 'Cancel: nothing at all is sent');
        const spec = (w.modal.asked[0] as Msg & { spec: { title: string; body: string; actions: Array<{ label: string }> } }).spec;
        assert.strictEqual(spec.title, 'Send these requests?');
        assert.strictEqual(spec.body, 'Run query sends these again, and they may change data:\n• Orders: POST /orders on STAGING');
        assert.deepStrictEqual(spec.actions.map(a => a.label), ['Cancel', 'Run query']);
        w.modal.answer = 'run';
        await w.controller.handleMessage({ type: 'query.run' } as never);
        assert.strictEqual(w.modal.asked.length, 2, 'one question a click');
        assert.deepStrictEqual(w.asked.map(a => [a.startedBy.viewId, !!a.sendConfirmed]), [['v1', false], ['v2', true]]);
        // Run it again on the GET: nothing asked
        await w.controller.handleMessage({ type: 'query.run', only: 'v1' } as never);
        assert.strictEqual(w.modal.asked.length, 2);
    });

    it('fetchFromRun: the values given nearest before it ran; none without the environment it ran in', () => {
        const remembered = [{ at: Date.parse('2026-12-02T00:00:00Z'), values: { sku: 'later' } }, { at: Date.parse('2026-11-30T00:00:00Z'), values: { sku: 'before' } }];
        assert.deepStrictEqual(fetchFromRun({ environmentId: 'e', startedAt: '2026-12-01T00:00:00Z' }, remembered), { environmentId: 'e', values: { sku: 'before' } });
        assert.strictEqual(fetchFromRun({ startedAt: '2026-12-01T00:00:00Z' }, remembered), undefined);
    });
});
