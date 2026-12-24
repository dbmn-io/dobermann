// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The values each run was given, kept so they need not be typed again (James, 2026-12-22: "I run the same API over and
 * over again, just changing the parameter… I need to re-enter the same data over and over again").
 *   - The store: an endpoint's last ten runs, newest first; a name's values from every endpoint.
 *   - Run API, through the RunOrchestrator as both hosts run it, with the real preparation and engine against a local
 *     server: the values window opens on the last run's values, holds the earlier runs for ‹ ›, and offers each name's
 *     recent values from any endpoint (AsnId typed for one endpoint, offered for the next).
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BatchInputsHistory, BATCH_INPUT_LONGEST, RunValuesHistory, RUNS_KEPT, offeredValues, runsForFields } from '../../../services/run-values/run-values-history';
import { SqlJsExecutionStorage } from '../../../services/storage/sqljs-execution-storage.service';
import { RunOrchestrator, type RunOrchestratorDeps } from '../../../services/execution/run-orchestrator';
import type { RequestEnvironment } from '../../../services/execution/request-executor.interface';
import type { DbmnModalSpec } from '../../../screens/modal.types';
import { buildCorePipeline, CorePipeline } from '../fixtures/core-pipeline';
import { startStubServer, StubServer } from '../fixtures/stub-server';
import { createMockLogger } from '../../helpers/logging/mock-logger';
import { memoryRunValues } from '../fixtures/memory-store';
import { tempStorageOptions } from '../fixtures/temp-storage';

describe('Run values: kept with the runs', () => {
    let clock = 1_000;
    const tick = () => (clock += 1_000);
    const runsOf = async (history: RunValuesHistory, key: string) => (await history.load()).runsOf(key);
    const valuesOf = async (history: RunValuesHistory, name: string) => (await history.load()).valuesOf(name);

    it('an endpoint\'s runs, newest first; the same values again move to now, not a second copy', async () => {
        const table = memoryRunValues();
        const history = new RunValuesHistory(table, tick);
        await history.remember('ep-1', { AsnId: 'A1', Facility: 'DC01' });
        await history.remember('ep-1', { AsnId: 'A2', Facility: 'DC01' });
        await history.remember('ep-1', { AsnId: 'A1', Facility: 'DC01' });
        expect((await runsOf(history, 'ep-1')).map(r => r.values.AsnId)).to.deep.equal(['A1', 'A2']);
        expect(table.rows, 'the older copy dropped').to.have.length(2);
        expect(await runsOf(history, 'ep-2')).to.deep.equal([]);
    });

    it('offers the last ten runs; blanks left out; a run given nothing not kept', async () => {
        const history = new RunValuesHistory(memoryRunValues(), tick);
        for (let i = 1; i <= 12; i++) await history.remember('ep-1', { AsnId: `A${i}`, Note: '' });
        const runs = await runsOf(history, 'ep-1');
        expect(runs).to.have.length(RUNS_KEPT);
        expect(runs[0].values).to.deep.equal({ AsnId: 'A12' });
        expect(runs[RUNS_KEPT - 1].values.AsnId).to.equal('A3');
        await history.remember('ep-2', { AsnId: '' });
        expect(await runsOf(history, 'ep-2')).to.deep.equal([]);
    });

    it('an endpoint keeps at most thirty entries: the oldest dropped', async () => {
        const table = memoryRunValues();
        const history = new RunValuesHistory(table, tick);
        for (let i = 1; i <= 35; i++) await history.remember('ep-1', { AsnId: `A${i}` });
        expect(table.rows).to.have.length(30);
        expect(table.rows.map(r => JSON.parse(r.data).values.AsnId)).to.not.include('A5');
    });

    it('a name\'s values from every endpoint, newest first, each once, whatever its capitals', async () => {
        const history = new RunValuesHistory(memoryRunValues(), tick);
        await history.remember('asn-by-id', { AsnId: 'A1' });
        await history.remember('asn-lines', { asn_id: 'A2' });
        await history.remember('asn-by-id', { AsnId: 'A1' });
        expect(await valuesOf(history, 'ASNID')).to.deep.equal(['A1', 'A2']);
        // (a pasted document is kept with its run, not offered for every field of its name)
        await history.remember('asn-by-id', { AsnId: 'x'.repeat(600) });
        expect(await valuesOf(history, 'AsnId')).to.deep.equal(['A1', 'A2']);
        expect((await runsOf(history, 'asn-by-id'))[0].values.AsnId).to.have.length(600);
    });

    it('an entry holding something else is passed over', async () => {
        const table = memoryRunValues();
        await table.addRunValues({ endpointId: 'ep-1', kind: 'values', at: 1, data: 'not json' });
        await table.addRunValues({ endpointId: 'ep-1', kind: 'values', at: 2, data: JSON.stringify({ values: { AsnId: 7 } }) });
        await table.addRunValues({ endpointId: 'ep-1', kind: 'batch', at: 3, data: JSON.stringify({ csv: 1 }) });
        const history = new RunValuesHistory(table, tick);
        expect(await runsOf(history, 'ep-1')).to.deep.equal([]);
        expect(await new BatchInputsHistory(table, tick).inputsOf('ep-1')).to.deep.equal([]);
        await history.remember('ep-1', { AsnId: 'A2' });
        expect((await runsOf(history, 'ep-1')).map(r => r.values.AsnId)).to.deep.equal(['A2']);
    });

    it('what the window shows: each run\'s values for the fields it asks for; a field\'s own list keeps only its valid values', async () => {
        const history = new RunValuesHistory(memoryRunValues(), tick);
        await history.remember('ep-1', { AsnId: 'A1', Old: 'gone' });
        await history.remember('ep-1', { Old: 'only this' });
        expect(runsForFields(await history.load(), 'ep-1', ['AsnId']).map(r => r.values)).to.deep.equal([{ AsnId: 'A1' }]);
        expect(runsForFields(undefined, 'ep-1', ['AsnId'])).to.deep.equal([]);
        expect(offeredValues(['EA', 'BOX', 'typo'], ['CS', 'EA', 'BOX'])).to.deep.equal(['EA', 'BOX', 'CS']);
        expect(offeredValues(['A2', 'A1'], undefined)).to.deep.equal(['A2', 'A1']);
        expect(offeredValues([], undefined)).to.equal(undefined);
    });
});

/**
 * The web app and VS Code on one workspace folder: one executions.db, each with its own copy in memory (James,
 * 2026-12-22: "stuff in the web app should be visible in VS Code on the same machine… They are using the same database").
 */
describe('Run values: the web app and VS Code on one workspace folder share them', function () {
    this.timeout(20000);
    let tempDir: string;
    const open: SqlJsExecutionStorage[] = [];
    async function app(): Promise<SqlJsExecutionStorage> {
        const storage = new SqlJsExecutionStorage(tempStorageOptions(tempDir));
        await storage.initialize();
        open.push(storage);
        return storage;
    }
    beforeEach(async () => { tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'dbmn-run-values-shared-')); });
    afterEach(async () => {
        for (const storage of open.splice(0)) { try { storage.close(); } catch { /* closed */ } }
        await fs.promises.rm(tempDir, { recursive: true, force: true });
    });

    it('a run in the web app opens on its values in VS Code, and the other way round; neither writes over the other', async () => {
        const web = await app();
        const vscode = await app();
        await new RunValuesHistory(web).remember('asn-by-id', { AsnId: 'A1' });
        await new BatchInputsHistory(web).remember('orders', { source: 'orders.csv', csv: 'order\nO1', rows: 1, columns: 1 });
        web.saveNow();
        await new RunValuesHistory(vscode).remember('asn-by-id', { AsnId: 'A2' });
        vscode.saveNow();

        const inVsCode = await new RunValuesHistory(vscode).load();
        expect(inVsCode.runsOf('asn-by-id').map(r => r.values.AsnId), 'VS Code: both, its own newest').to.deep.equal(['A2', 'A1']);
        expect((await new BatchInputsHistory(vscode).inputsOf('orders')).map(i => i.source)).to.deep.equal(['orders.csv']);
        const inWeb = await new RunValuesHistory(web).load();
        expect(inWeb.runsOf('asn-by-id').map(r => r.values.AsnId), 'the web app: both').to.deep.equal(['A2', 'A1']);

        // (and after both close, the file has both)
        web.close();
        vscode.close();
        const again = await app();
        expect((await new RunValuesHistory(again).load()).valuesOf('asnid')).to.deep.equal(['A2', 'A1']);
    });

    it('a run dropped as old in one app is not brought back from the other\'s copy', async () => {
        const web = await app();
        const history = new RunValuesHistory(web);
        for (let i = 1; i <= 31; i++) await history.remember('ep-1', { AsnId: `A${i}` });
        web.saveNow();
        const vscode = await app();
        await new RunValuesHistory(vscode).remember('ep-1', { AsnId: 'B1' });
        vscode.saveNow();
        const rows = await web.listRunValues('values', { endpointId: 'ep-1', limit: 100 });
        expect(rows.map(r => JSON.parse(r.data).values.AsnId)).to.include('B1');
        expect(rows.map(r => JSON.parse(r.data).values.AsnId)).to.not.include('A1');
    });
});

describe('Run values: Run API opens on the last run\'s values (James, 2026-12-22)', function () {
    this.timeout(30000);

    let tempDir: string;
    let server: StubServer;
    let pipeline: CorePipeline;
    let environment: RequestEnvironment;
    let history: RunValuesHistory;
    let modals: DbmnModalSpec[];
    let answers: Array<Record<string, string> | 'cancel'>;

    const asnById = { id: 'asn-by-id', name: 'ASN by Id', method: 'GET', path: '/asn/{{AsnId}}', headers: {}, body: '', queryParams: { facility: { value: '{{Facility}}', enabled: true } } };
    const asnLines = { id: 'asn-lines', name: 'ASN lines', method: 'GET', path: '/asn/{{AsnId}}/lines', headers: {}, body: '', queryParams: {} };

    beforeEach(async () => {
        tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'dbmn-run-values-'));
        server = await startStubServer({ status: 200, body: { ok: true } });
        environment = { id: 'env-stub', name: 'Stub API', baseUrl: server.url, authMethod: 'jwt' };
        pipeline = await buildCorePipeline(tempDir, environment, { token: 'core-token' });
        history = new RunValuesHistory(memoryRunValues());
        modals = [];
        answers = [];
    });

    afterEach(async () => {
        pipeline?.close();
        await server.close();
        await fs.promises.rm(tempDir, { recursive: true, force: true });
    });

    function orchestrator(): RunOrchestrator {
        const deps = {
            logger: createMockLogger(),
            environments: { getActiveEnvironment: async () => environment, getEnvironment: async () => environment },
            endpoints: { getEndpoint: async () => undefined },
            pipeline: { getTransactionPreparationService: () => pipeline.preparation, getBatchExecutionEngine: () => pipeline.engine },
            individualEngine: () => ({ executeIndividual: async (id: string) => { const r = await pipeline.executionService.executeRecord(id); return { duration: r.duration ?? 0, success: r.success }; } }),
            modal: () => ({
                showModal: async (spec: DbmnModalSpec) => {
                    modals.push(spec);
                    const answer = answers.shift() ?? 'cancel';
                    return answer === 'cancel' ? { actionId: 'dismiss', fields: {} } : { actionId: 'run', fields: answer };
                }
            }),
            ensureAuthenticated: async () => true,
            promptSignIn: async () => undefined,
            confirmProduction: async () => true,
            workspaceRoot: async () => pipeline.workspaceRoot,
            toast: { error: (m: string) => { throw new Error(`toast: ${m}`); } },
            runValues: () => history
        } as unknown as RunOrchestratorDeps;
        return new RunOrchestrator(deps);
    }

    const valuesShown = (spec: DbmnModalSpec) => Object.fromEntries((spec.fields || []).map(f => [f.id, f.value]));
    const offered = (spec: DbmnModalSpec, id: string) => (spec.fields || []).find(f => f.id === id)?.suggestions;

    it('the first run asks blank; the next opens on its values, and holds every earlier run for ‹ ›', async () => {
        const run = orchestrator();
        answers.push({ AsnId: 'A1', Facility: 'DC01' }, { AsnId: 'A2', Facility: 'DC01' }, 'cancel');
        await run.runApiEndpointCommand(asnById as never);
        await run.runApiEndpointCommand(asnById as never);
        await run.runApiEndpointCommand(asnById as never);

        expect(server.requests.map(r => r.url)).to.deep.equal(['/asn/A1?facility=DC01', '/asn/A2?facility=DC01']);
        expect(valuesShown(modals[0])).to.deep.equal({ AsnId: undefined, Facility: undefined });
        expect(modals[0].history, 'nothing kept yet').to.equal(undefined);

        expect(valuesShown(modals[1])).to.deep.equal({ AsnId: 'A1', Facility: 'DC01' });
        expect(valuesShown(modals[2])).to.deep.equal({ AsnId: 'A2', Facility: 'DC01' });
        expect(modals[2].history!.runs.map(r => r.values)).to.deep.equal([{ AsnId: 'A2', Facility: 'DC01' }, { AsnId: 'A1', Facility: 'DC01' }]);
        expect(offered(modals[2], 'AsnId')).to.deep.equal(['A2', 'A1']);
    });

    it('another endpoint asking for an AsnId offers the ones typed anywhere, but opens blank: it has no runs of its own', async () => {
        const run = orchestrator();
        answers.push({ AsnId: 'A1', Facility: 'DC01' }, { AsnId: 'A7' }, 'cancel');
        await run.runApiEndpointCommand(asnById as never);
        await run.runApiEndpointCommand(asnLines as never);
        await run.runApiEndpointCommand(asnById as never);

        expect(valuesShown(modals[1])).to.deep.equal({ AsnId: undefined });
        expect(modals[1].history).to.equal(undefined);
        expect(offered(modals[1], 'AsnId')).to.deep.equal(['A1']);
        // (and back on the first endpoint: its own last run, A7 offered too)
        expect(valuesShown(modals[2])).to.deep.equal({ AsnId: 'A1', Facility: 'DC01' });
        expect(offered(modals[2], 'AsnId')).to.deep.equal(['A7', 'A1']);
    });

    it('a run closed at the values window is not kept', async () => {
        const run = orchestrator();
        answers.push('cancel', 'cancel');
        await run.runApiEndpointCommand(asnById as never);
        await run.runApiEndpointCommand(asnById as never);
        expect(valuesShown(modals[1])).to.deep.equal({ AsnId: undefined, Facility: undefined });
        expect(server.requests).to.have.length(0);
    });
});

describe('Run values: a batch\'s rows, kept for the next Run Batch', () => {
    let clock = 1_000;
    const tick = () => (clock += 1_000);
    const input = (csv: string, source = 'orders.csv') => ({ source, csv, rows: csv.split('\n').length - 1, columns: 1 });

    it('the last five of an endpoint, newest first; the same rows again move to now', async () => {
        const history = new BatchInputsHistory(memoryRunValues(), tick);
        for (let i = 1; i <= 6; i++) await history.remember('ep-1', input(`order\nO${i}`));
        await history.remember('ep-1', input('order\nO3', 'Pasted rows'));
        expect((await history.inputsOf('ep-1')).map(i => [i.csv.split('\n')[1], i.source])).to.deep.equal([['O3', 'Pasted rows'], ['O6', 'orders.csv'], ['O5', 'orders.csv'], ['O4', 'orders.csv'], ['O2', 'orders.csv']]);
    });

    it('a batch over 64 KB, or with no rows, is not kept; past 1 MB in all, the oldest go first', async () => {
        const history = new BatchInputsHistory(memoryRunValues(), tick);
        expect(await history.remember('ep-1', input('order\n' + 'x'.repeat(BATCH_INPUT_LONGEST)))).to.equal(false);
        expect(await history.remember('ep-1', { source: 'empty.csv', csv: 'order', rows: 0, columns: 1 })).to.equal(false);
        expect(await history.inputsOf('ep-1')).to.deep.equal([]);
        const big = (n: number) => input(`order\n${String(n).padEnd(60 * 1024, '.')}`);
        for (let e = 1; e <= 5; e++) for (let b = 1; b <= 4; b++) await history.remember(`ep-${e}`, big(e * 10 + b));
        const kept = await Promise.all([1, 2, 3, 4, 5].map(async e => (await history.inputsOf(`ep-${e}`)).length));
        expect(kept.reduce((a, b) => a + b, 0), 'about 1 MB of 60 KB batches').to.equal(17);
        expect(kept[4], 'the newest endpoint keeps all its own').to.equal(4);
        expect(kept[0], 'the oldest lose theirs first').to.equal(1);
    });
});
