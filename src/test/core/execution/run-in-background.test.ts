// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A saved query's view runs its API in the background (RunOrchestrator.runInBackground, 2026-12-27): the environment
 * named by id with the view's header values laid over a copy, nothing asked, no Console, reads only, every page.
 *   npm run test:core
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { RunOrchestrator, type RunOrchestratorDeps, type BackgroundRunRequest } from '../../../services/execution/run-orchestrator';
import { createMockLogger } from '../../helpers/logging/mock-logger';

type Rec = Record<string, unknown> & { id: string; status: string };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbmn-bg-'));
const answer = (name: string, data: unknown, httpStatus = 200) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, JSON.stringify({ httpStatus, data }));
    return file;
};

const STAGING = () => ({
    id: 'env-stg', name: 'STAGING', baseUrl: 'https://{{org}}.api.test', authMethod: 'none', environmentType: 'test',
    variables: { org: '880', token: 'sekret' }, secretVariables: ['token'],
    variableSettings: { org: { showInHeader: true, options: ['880', '990'] } },
    headers: { org: { value: '{{org}}', enabled: true } }
});

function world(opts: {
    endpoint?: Record<string, unknown>;
    environment?: Record<string, unknown>;
    signedIn?: boolean | 'none';
    single?: { status: string; httpStatus?: number };
    system?: Record<string, unknown>;
    pages?: Array<{ status: string; httpStatus?: number; data?: unknown }>;
} = {}) {
    const environment = opts.environment ?? STAGING();
    const stored = JSON.stringify(environment);
    const endpoint = { id: 'ep-items', name: 'Get items', method: 'GET', path: '/items', ...(opts.system ? { systemId: 'sys-1' } : {}), ...(opts.endpoint ?? {}) };
    const runs = new Map<string, Rec>();
    const members = new Map<string, Rec[]>();
    const seen = { prepared: [] as Record<string, unknown>[], paged: [] as Record<string, unknown>[], ranges: [] as Array<[string, number, number | undefined]>, asked: 0, consoles: 0, toasts: [] as string[] };
    const pageAnswers = opts.pages ?? [];
    let made = 0;
    const deps = {
        logger: createMockLogger(),
        environments: {
            getActiveEnvironment: async () => { throw new Error('the header\'s pick is never read'); },
            getEnvironment: async (id: string) => id === environment.id ? JSON.parse(stored) : undefined,
            getVariableOptions: async () => ['880', '990']
        },
        endpoints: { getEndpoint: async (id: string) => id === endpoint.id ? endpoint : undefined },
        pagingSystem: async () => opts.system,
        ensureAuthenticated: async () => { seen.asked++; return true; },
        ...(opts.signedIn === 'none' ? {} : { isEnvironmentSignedIn: async () => opts.signedIn !== false }),
        confirmProduction: async () => { seen.asked++; return true; },
        modal: () => ({ showModal: async () => { seen.asked++; return { cancelled: true }; } }),
        workspaceRoot: async () => dir,
        toast: { error: (m: string) => seen.toasts.push(m) },
        pause: async () => undefined,
        individualEngine: () => ({
            executeIndividual: async (id: string) => {
                const single = opts.single ?? { status: 'completed', httpStatus: 200 };
                runs.set(id, { ...runs.get(id)!, ...single });
                return { duration: 1, success: single.status === 'completed', httpStatus: single.httpStatus };
            }
        }),
        records: () => ({
            getExecution: async (id: string) => runs.get(id) ?? null,
            getBatchMemberExecutions: async (id: string) => members.get(id) ?? []
        }),
        pipeline: {
            getTransactionPreparationService: () => ({
                prepareIndividualTransaction: async (input: Record<string, unknown>) => {
                    seen.prepared.push(input);
                    const id = `run-${++made}`;
                    runs.set(id, { id, status: 'pending' });
                    return { executionId: id };
                },
                preparePaginatedBatch: async (input: Record<string, unknown>) => {
                    seen.paged.push(input);
                    const id = `batch-${++made}`;
                    runs.set(id, { id, status: 'pending', endpointConfig: input.endpoint });
                    members.set(id, []);
                    return { batchId: id };
                },
                preparePageRange: async (batchId: string, count: number, size?: number) => {
                    seen.ranges.push([batchId, count, size]);
                    return { fromPage: 1, toPage: count, memberIds: [] };
                }
            }),
            getBatchExecutionEngine: () => ({
                // Each call sends the pages still to send: the first call page 1, the next the rest
                executeRecord: async (batchId: string) => {
                    const list = members.get(batchId)!;
                    const upTo = list.length === 0 ? 1 : pageAnswers.length;
                    for (let i = list.length; i < upTo; i++) {
                        const p = pageAnswers[i];
                        list.push({ id: `${batchId}-p${i}`, status: p.status, httpStatus: p.httpStatus, rowStart: i + 1, createdAt: new Date(2026, 11, 27, 0, 0, i).toISOString(), responseFile: p.data !== undefined ? answer(`${batchId}-${i}.json`, p.data, p.httpStatus ?? 200) : undefined });
                    }
                    const bad = list.some(m => m.status !== 'completed');
                    runs.set(batchId, { ...runs.get(batchId)!, status: bad ? 'completed_with_errors' : 'completed' });
                    return {};
                },
                updateBatchErrorMode: async () => undefined
            })
        },
        progressSink: { openConsole: async () => { seen.consoles++; } }
    } as unknown as RunOrchestratorDeps;
    const ask = (more: Partial<BackgroundRunRequest> = {}): BackgroundRunRequest => ({
        endpointId: 'ep-items', environmentId: 'env-stg',
        startedBy: { queryId: 'qry-1', queryName: 'Items by org', viewId: 'v990', viewName: 'Org990' }, ...more
    });
    return { run: new RunOrchestrator(deps), ask, seen, runs, environment, stored };
}

describe('A saved query\'s view runs its API in the background', function () {
    this.timeout(20000);

    it('a GET: the environment by id with the view\'s org laid over it, marked with the query; nothing asked', async () => {
        const w = world();
        const result = await w.run.runInBackground(w.ask({ variables: { org: '990' } }));
        expect(result).to.deep.equal({ ok: true, executionId: 'run-1', isBatch: false });
        const input = w.seen.prepared[0] as { environmentId: string; environmentVariables: unknown; startedBy: unknown; baseUrl: string; endpoint: { headers: Record<string, unknown> } };
        expect(input.environmentId).to.equal('env-stg');
        expect(input.environmentVariables).to.deep.equal({ org: '990' });
        expect(input.baseUrl).to.equal('https://990.api.test');
        expect(input.startedBy).to.deep.equal({ queryId: 'qry-1', queryName: 'Items by org', viewId: 'v990', viewName: 'Org990' });
        expect(JSON.stringify(input.endpoint.headers)).to.include('990').and.not.include('880');
        expect(w.seen.asked).to.equal(0);
        // (the stored environment is as it was)
        expect(JSON.stringify(w.environment)).to.equal(w.stored);
    });

    it('any method: a POST runs, its body made from its template and the view\'s inputs', async () => {
        const w = world({ endpoint: { method: 'POST', path: '/orders', body: '{ "sku": "{{sku}}", "qty": "{{qty:number}}" }' } });
        const result = await w.run.runInBackground(w.ask({ values: { sku: 'A1', qty: '3' }, sendConfirmed: true }));
        expect(result).to.deep.equal({ ok: true, executionId: 'run-1', isBatch: false });
        const input = w.seen.prepared[0] as { endpoint: { method: string; body: string }; userParameters: Record<string, string> };
        expect(input.endpoint.method).to.equal('POST');
        expect(input.userParameters).to.deep.include({ sku: 'A1', qty: '3' });
    });

    it('a POST with an input of its body missing fails, naming it, before anything is made', async () => {
        const w = world({ endpoint: { method: 'POST', path: '/orders', body: '{ "sku": "{{sku}}", "qty": "{{qty:number}}", "at": "{{A8:datetime}}", "org": "{{ENV:org}}" }' } });
        expect(await w.run.runInBackground(w.ask({ values: { sku: 'A1' }, sendConfirmed: true }))).to.deep.equal({ ok: false, error: 'It needs a value for qty.' });
        expect(w.seen.prepared).to.have.length(0);
    });

    it('the endpoint\'s own value fills an input the view doesn\'t give', async () => {
        const w = world({ endpoint: { method: 'POST', path: '/orders', body: '{ "sku": "{{sku}}" }', variables: { sku: 'own' } } });
        expect((await w.run.runInBackground(w.ask({ sendConfirmed: true }))).ok).to.equal(true);
        expect((w.seen.prepared[0] as { userParameters: Record<string, string> }).userParameters.sku).to.equal('own');
    });


    it('a secret variable can\'t be set by a query', async () => {
        const w = world();
        expect(await w.run.runInBackground(w.ask({ variables: { token: 'x' } }))).to.deep.equal({ ok: false, error: 'token is secret: a query can\'t set it.' });
    });

    it('production runs only when the caller confirmed it; nothing is asked here', async () => {
        const w = world({ environment: { ...STAGING(), environmentType: 'production' } });
        expect(await w.run.runInBackground(w.ask())).to.deep.equal({ ok: false, error: 'STAGING is production: it runs only once confirmed.' });
        expect((await w.run.runInBackground(w.ask({ productionConfirmed: true }))).ok).to.equal(true);
        expect(w.seen.asked).to.equal(0);
    });

    it('a POST, PUT, PATCH or DELETE runs only when the caller confirmed it, in any environment; nothing is asked here', async () => {
        for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
            const w = world({ endpoint: { method, path: '/orders', body: '{ "sku": "{{sku}}" }', variables: { sku: 'own' } } });
            expect(await w.run.runInBackground(w.ask()), method).to.deep.equal({ ok: false, error: `Not sent: a ${method} is sent only once confirmed.` });
            expect(w.seen.prepared, method).to.have.length(0);
            expect((await w.run.runInBackground(w.ask({ sendConfirmed: true }))).ok, method).to.equal(true);
            expect(w.seen.asked).to.equal(0);
        }
    });

    it('a word in one brace is not sent, saying where (James, 2026-12-27)', async () => {
        const w = world({ endpoint: { method: 'POST', path: '/orders', body: '{ "sku": "{sku}" }' } });
        expect(await w.run.runInBackground(w.ask({ sendConfirmed: true }))).to.deep.equal({ ok: false, error: 'Not sent: {sku} in the body has one brace: write {{sku}}.' });
        expect(w.seen.prepared).to.have.length(0);
    });

    it('a header variable with no value fails, in words, never asked', async () => {
        const env = { ...STAGING(), variables: {} };
        const w = world({ environment: env });
        expect(await w.run.runInBackground(w.ask())).to.deep.equal({ ok: false, error: 'STAGING: org needs a value.' });
        expect(w.seen.asked).to.equal(0);
    });

    it('not signed in, or no way to look without asking: it fails', async () => {
        for (const signedIn of [false, 'none'] as const) {
            const w = world({ signedIn });
            expect(await w.run.runInBackground(w.ask())).to.deep.equal({ ok: false, error: 'STAGING: sign in first.' });
            expect(w.seen.asked).to.equal(0);
        }
    });

    it('its own inputs come from the view; one missing fails, naming it', async () => {
        const w = world({ endpoint: { path: '/items/{{sku}}' } });
        expect(await w.run.runInBackground(w.ask())).to.deep.equal({ ok: false, error: 'It needs a value for sku.' });
        const ok = await w.run.runInBackground(w.ask({ values: { sku: 'A1' } }));
        expect(ok.ok).to.equal(true);
        expect((w.seen.prepared[0] as { endpoint: { path: string } }).endpoint.path).to.equal('/items/A1');
    });

    it('a run the API refused fails with its HTTP status only', async () => {
        const w = world({ single: { status: 'error', httpStatus: 500 } });
        expect(await w.run.runInBackground(w.ask())).to.deep.equal({ ok: false, error: 'The API answered HTTP 500.', executionId: 'run-1', httpStatus: 500 });
    });

    describe('every page, on a System with a paging rule', () => {
        const SYSTEM = { paging: { pageField: 'page', firstPage: 0, sizeField: 'size', totalPath: 'header.totalCount' } };
        const page = (n: number) => ({ header: { totalCount: 25 }, data: Array.from({ length: n }, (_, i) => ({ id: i })) });

        it('page 1, then the rest into the same batch: the batch is what the view reads', async () => {
            const w = world({ system: SYSTEM, pages: [{ status: 'completed', data: page(10) }, { status: 'completed', data: page(10) }, { status: 'completed', data: page(5) }] });
            const result = await w.run.runInBackground(w.ask());
            expect(result).to.deep.equal({ ok: true, executionId: 'batch-1', isBatch: true });
            expect(w.seen.prepared).to.have.length(0);
            const paged = w.seen.paged[0] as { startedBy: unknown; endpoint: { queryParams: Record<string, string> } };
            expect(paged.startedBy).to.not.equal(undefined);
            expect(paged.endpoint.queryParams.page).to.equal('{{A8:PAGE:0:header.totalCount}}');
            expect(w.seen.ranges).to.deep.equal([['batch-1', 2, undefined]]);
        });

        it('all on one page: no more are fetched', async () => {
            const w = world({ system: SYSTEM, pages: [{ status: 'completed', data: { header: { totalCount: 3 }, data: [1, 2, 3] } }] });
            expect(await w.run.runInBackground(w.ask())).to.deep.equal({ ok: true, executionId: 'batch-1', isBatch: true });
            expect(w.seen.ranges).to.deep.equal([]);
        });

        it('a page that fails fails the run, saying which', async () => {
            const w = world({ system: SYSTEM, pages: [{ status: 'completed', data: page(10) }, { status: 'error', httpStatus: 500 }, { status: 'completed', data: page(5) }] });
            expect(await w.run.runInBackground(w.ask())).to.deep.equal({ ok: false, error: 'Page 2 of 3: HTTP 500.', executionId: 'batch-1', httpStatus: 500 });
        });

        it('the first page failing: the run fails there', async () => {
            const w = world({ system: SYSTEM, pages: [{ status: 'error', httpStatus: 401 }] });
            expect(await w.run.runInBackground(w.ask())).to.deep.equal({ ok: false, error: 'Page 1 of 1: HTTP 401.', executionId: 'batch-1', httpStatus: 401 });
            expect(w.seen.ranges).to.deep.equal([]);
        });
    });
});
