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
import { BatchInputsHistory, BATCH_INPUT_LONGEST, RunValuesHistory, RUN_VALUES_STORAGE_KEY, RUNS_KEPT, offeredValues, runsForFields } from '../../../services/run-values/run-values-history';
import { RunOrchestrator, type RunOrchestratorDeps } from '../../../services/execution/run-orchestrator';
import type { RequestEnvironment } from '../../../services/execution/request-executor.interface';
import type { DbmnModalSpec } from '../../../screens/modal.types';
import { buildCorePipeline, CorePipeline } from '../fixtures/core-pipeline';
import { startStubServer, StubServer } from '../fixtures/stub-server';
import { createMockLogger } from '../../helpers/logging/mock-logger';
import { memoryStore } from '../fixtures/memory-store';

describe('Run values: the store', () => {
    let clock = 1_000;
    const tick = () => (clock += 1_000);

    it('an endpoint\'s runs, newest first; the same values again move to now, not a second copy', async () => {
        const history = new RunValuesHistory(memoryStore(), tick);
        await history.remember('ep-1', { AsnId: 'A1', Facility: 'DC01' });
        await history.remember('ep-1', { AsnId: 'A2', Facility: 'DC01' });
        await history.remember('ep-1', { AsnId: 'A1', Facility: 'DC01' });
        expect(history.runsOf('ep-1').map(r => r.values.AsnId)).to.deep.equal(['A1', 'A2']);
        expect(history.runsOf('ep-2')).to.deep.equal([]);
    });

    it('keeps the last ten runs; blanks left out; a run given nothing not kept', async () => {
        const history = new RunValuesHistory(memoryStore(), tick);
        for (let i = 1; i <= 12; i++) await history.remember('ep-1', { AsnId: `A${i}`, Note: '' });
        const runs = history.runsOf('ep-1');
        expect(runs).to.have.length(RUNS_KEPT);
        expect(runs[0].values).to.deep.equal({ AsnId: 'A12' });
        expect(runs[RUNS_KEPT - 1].values.AsnId).to.equal('A3');
        await history.remember('ep-2', { AsnId: '' });
        expect(history.runsOf('ep-2')).to.deep.equal([]);
    });

    it('a name\'s values from every endpoint, newest first, each once, whatever its capitals', async () => {
        const history = new RunValuesHistory(memoryStore(), tick);
        await history.remember('asn-by-id', { AsnId: 'A1' });
        await history.remember('asn-lines', { asnid: 'A2' });
        await history.remember('asn-by-id', { AsnId: 'A1' });
        expect(history.valuesOf('ASNID')).to.deep.equal(['A1', 'A2']);
        // (a pasted document is kept with its run, not offered for every field of its name)
        await history.remember('asn-by-id', { AsnId: 'x'.repeat(600) });
        expect(history.valuesOf('AsnId')).to.deep.equal(['A1', 'A2']);
        expect(history.runsOf('asn-by-id')[0].values.AsnId).to.have.length(600);
    });

    it('two over one store never write over each other\'s runs (VS Code makes one per screen)', async () => {
        const store = memoryStore();
        const hub = new RunValuesHistory(store, tick);
        const runBatch = new RunValuesHistory(store, tick);
        await hub.remember('ep-1', { AsnId: 'A1' });
        await runBatch.remember('ep-2', { Order: 'O1' });
        expect(hub.runsOf('ep-2').map(r => r.values.Order)).to.deep.equal(['O1']);
        expect(runBatch.runsOf('ep-1').map(r => r.values.AsnId)).to.deep.equal(['A1']);
    });

    it('a store holding something else is read as nothing kept, and written over cleanly', async () => {
        const store = memoryStore();
        store.data[RUN_VALUES_STORAGE_KEY] = { runs: { 'ep-1': 'not a list', 'ep-2': [{ at: 'soon' }] }, names: { asnid: { at: 1, values: [7, 'A1'] } } };
        const history = new RunValuesHistory(store, tick);
        expect(history.runsOf('ep-1')).to.deep.equal([]);
        expect(history.runsOf('ep-2')).to.deep.equal([]);
        expect(history.valuesOf('AsnId')).to.deep.equal(['A1']);
        await history.remember('ep-1', { AsnId: 'A2' });
        expect(history.runsOf('ep-1').map(r => r.values.AsnId)).to.deep.equal(['A2']);
    });

    it('what the window shows: each run\'s values for the fields it asks for; a field\'s own list keeps only its valid values', async () => {
        const history = new RunValuesHistory(memoryStore(), tick);
        await history.remember('ep-1', { AsnId: 'A1', Old: 'gone' });
        await history.remember('ep-1', { Old: 'only this' });
        expect(runsForFields(history, 'ep-1', ['AsnId']).map(r => r.values)).to.deep.equal([{ AsnId: 'A1' }]);
        expect(runsForFields(undefined, 'ep-1', ['AsnId'])).to.deep.equal([]);
        expect(offeredValues(['EA', 'BOX', 'typo'], ['CS', 'EA', 'BOX'])).to.deep.equal(['EA', 'BOX', 'CS']);
        expect(offeredValues(['A2', 'A1'], undefined)).to.deep.equal(['A2', 'A1']);
        expect(offeredValues([], undefined)).to.equal(undefined);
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
        history = new RunValuesHistory(memoryStore());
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
        const history = new BatchInputsHistory(memoryStore(), tick);
        for (let i = 1; i <= 6; i++) await history.remember('ep-1', input(`order\nO${i}`));
        await history.remember('ep-1', input('order\nO3', 'Pasted rows'));
        expect(history.inputsOf('ep-1').map(i => [i.csv.split('\n')[1], i.source])).to.deep.equal([['O3', 'Pasted rows'], ['O6', 'orders.csv'], ['O5', 'orders.csv'], ['O4', 'orders.csv'], ['O2', 'orders.csv']]);
    });

    it('a batch over 64 KB, or with no rows, is not kept; past 1 MB in all, the oldest go first', async () => {
        const history = new BatchInputsHistory(memoryStore(), tick);
        expect(await history.remember('ep-1', input('order\n' + 'x'.repeat(BATCH_INPUT_LONGEST)))).to.equal(false);
        expect(await history.remember('ep-1', { source: 'empty.csv', csv: 'order', rows: 0, columns: 1 })).to.equal(false);
        expect(history.inputsOf('ep-1')).to.deep.equal([]);
        const big = (n: number) => input(`order\n${String(n).padEnd(60 * 1024, '.')}`);
        for (let e = 1; e <= 5; e++) for (let b = 1; b <= 4; b++) await history.remember(`ep-${e}`, big(e * 10 + b));
        const kept = [1, 2, 3, 4, 5].map(e => history.inputsOf(`ep-${e}`).length);
        expect(kept.reduce((a, b) => a + b, 0), 'about 1 MB of 60 KB batches').to.equal(17);
        expect(kept[4], 'the newest endpoint keeps all its own').to.equal(4);
        expect(kept[0], 'the oldest lose theirs first').to.equal(1);
    });
});
