// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A batch started by a caller with no screen of its own: production is asked about or
 * refused, it runs in the environment it was given, its id is known while it runs, and the report on it holds nothing
 * from the data. The real preparation, engine and sql.js history, against a local server.
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { RunOrchestrator, type BulkLoadHooks, type BulkLoadRequest, type RunOrchestratorDeps } from '../../../services/execution/run-orchestrator';
import type { RequestEnvironment } from '../../../services/execution/request-executor.interface';
import { buildSafeRunReport, SAFE_REQUESTS_LISTED } from '../../../services/execution/safe-run-report';
import { type ResponseRule } from '../../../services/response-rules/response-rules';
import { responseRulesLookup } from '../../../services/response-rules/response-rules-lookup';
import { buildCorePipeline, CorePipeline, inventoryEndpoint } from '../fixtures/core-pipeline';
import { startStubServer, StubServer } from '../fixtures/stub-server';
import { createMockLogger } from '../../helpers/logging/mock-logger';

const MARK = 'ZQXMARK';
type Env = RequestEnvironment & { environmentType?: string; variables: Record<string, string> };

describe('A batch with no screen', function () {
    this.timeout(30000);

    let tempDir: string;
    let server: StubServer;
    let pipeline: CorePipeline;
    let uat: Env;
    let prod: Env;
    let active: Env | undefined;
    let asked: string[];

    beforeEach(async () => {
        tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'dbmn-no-screen-'));
        server = await startStubServer();
        uat = { id: 'env-uat', name: 'UAT', baseUrl: server.url, authMethod: 'jwt', variables: { secret: `${MARK}-env` } };
        prod = { id: 'env-prod', name: 'Prod', baseUrl: `${server.url}/prod`, authMethod: 'jwt', environmentType: 'production', variables: {} };
        active = uat;
        asked = [];
        pipeline = await buildCorePipeline(tempDir, uat, { token: `${MARK}-token` });
    });

    afterEach(async () => {
        pipeline?.close();
        await server.close();
        await fs.promises.rm(tempDir, { recursive: true, force: true });
    });

    const rowsOf = (n: number) => Array.from({ length: n }, (_, i) => ({ sku: `${MARK}-${i + 1}`, qty: String(i + 1) }));

    function run(request: Partial<BulkLoadRequest> = {}, hooks?: BulkLoadHooks, confirm = false) {
        const deps = {
            logger: createMockLogger(),
            environments: { getActiveEnvironment: async () => active, getEnvironment: async (id: string) => [uat, prod].find(e => e.id === id) },
            endpoints: { getEndpoint: async () => inventoryEndpoint() },
            pipeline: { getTransactionPreparationService: () => pipeline.preparation, getBatchExecutionEngine: () => pipeline.engine },
            individualEngine: () => undefined,
            modal: () => undefined,
            ensureAuthenticated: async () => true,
            promptSignIn: async () => undefined,
            confirmProduction: async (env: Env) => { if (env.environmentType !== 'production') return true; asked.push(env.name); return confirm; },
            workspaceRoot: async () => pipeline.workspaceRoot,
            toast: { error: () => undefined }
        } as unknown as RunOrchestratorDeps;
        return new RunOrchestrator(deps).executeBulkLoad({
            endpointId: 'endpoint-inventory', jsonData: rowsOf(3), mappings: [{ variable: 'sku', column: 'sku' }, { variable: 'qty', column: 'qty' }],
            batchName: 'No screen', parallelProcessing: { enabled: false, maxConcurrency: 1 }, ...request
        }, hooks);
    }

    it('production, not confirmed: nothing is made or sent', async () => {
        const result = await run({ environmentId: 'env-prod' });
        expect(result).to.include({ success: false, cancelled: true });
        expect(asked).to.deep.equal(['Prod']);
        expect(server.requests).to.have.length(0);
        expect(await pipeline.executionMetadataService.getBatches()).to.have.length(0);
    });

    it('production is asked about when it is only the active environment', async () => {
        active = prod;
        expect((await run()).success).to.equal(false);
        expect(asked).to.deep.equal(['Prod']);
        expect(server.requests).to.have.length(0);
    });

    it('confirmed already (Run Batch\'s own window): not asked twice', async () => {
        active = prod;
        await run({ productionConfirmed: true });
        expect(asked).to.deep.equal([]);
    });

    it('runs in the environment it was given, with another one active', async () => {
        server.on('POST /inventory', () => ({ status: 201, body: { ok: true } }));
        active = prod;
        const result = await run({ environmentId: 'env-uat' });
        expect(result.success, result.message).to.equal(true);
        expect(server.requests.map(r => r.url)).to.deep.equal(['/inventory', '/inventory', '/inventory']);
        expect((await pipeline.executionMetadataService.getExecution(String(result.batchId)))?.environmentId).to.equal('env-uat');
    });

    it('an environment that has gone: refused, never the active one in its place', async () => {
        const result = await run({ environmentId: 'env-deleted' });
        expect(result.success).to.equal(false);
        expect(result.message).to.match(/no longer exists/);
        expect(server.requests).to.have.length(0);
    });

    it('its id is known before the first request, and a caller that throws doesn\'t stop it', async () => {
        server.on('POST /inventory', () => ({ status: 201, body: { ok: true } }));
        const seen: Array<{ id: string; sent: number }> = [];
        const result = await run({}, { onStarted: id => { seen.push({ id, sent: server.requests.length }); throw new Error('caller'); } });
        expect(seen).to.deep.equal([{ id: result.batchId, sent: 0 }]);
        expect(server.requests).to.have.length(3);
    });

    it('the report counts what happened, by status and request, with nothing from the data', async () => {
        pipeline.close();
        const rule: ResponseRule = { id: 'r1', when: '@success=false', reason: '@message', flag: 'error', enabled: true };
        pipeline = await buildCorePipeline(path.join(tempDir, 'rules'), uat, {
            token: `${MARK}-token`,
            responseRules: responseRulesLookup({ getEndpoint: async () => ({ responseRules: [rule] }) }, { getSystem: async () => undefined }, 0)
        });
        // 1: taken; 2: a 422 quoting the row; 3: a 200 a rule calls an error, its reason the row's
        server.on('POST /inventory', req => {
            const { sku } = JSON.parse(req.body) as { sku: string };
            if (sku.endsWith('-2')) return { status: 422, body: { error: `${sku} is not valid` } };
            return { status: 200, body: sku.endsWith('-3') ? { success: false, message: `${sku} refused` } : { success: true } };
        });
        const result = await run({ stopOnFirstError: false });
        const id = String(result.batchId);
        const rows = await pipeline.executionMetadataService.getBatchMemberRequestRows!(id);
        expect(JSON.stringify(rows), 'the history does hold the data').to.contain(MARK);

        const report = (await buildSafeRunReport(pipeline.executionMetadataService, id))!;
        expect(JSON.stringify(report)).to.not.contain(MARK);
        expect(report).to.deep.include({ runId: id, planned: 3, counts: { completed: 1, error: 2 } });
        expect(report.failures).to.have.deep.members([
            { code: 'HTTP_ERROR', httpStatus: 422, count: 1, requests: [2] },
            { code: 'RULE_ERROR', httpStatus: 200, count: 1, requests: [3] }
        ]);
    });
});

describe('The safe report, field by field', () => {
    /** Every field that can hold free text holds the marker. */
    const row = (extra: Record<string, unknown>) => ({
        id: MARK, status: 'error', httpStatusText: MARK, errorMessage: MARK, endpointPath: MARK, endpointMethod: MARK, rows: MARK,
        requestHeaders: { [MARK]: MARK }, requestQueryParams: { [MARK]: MARK }, logPath: MARK, requestFile: MARK, responseFile: MARK, ...extra
    });
    const records = (rows: unknown[], batch: Record<string, unknown>, counts: Record<string, number>) => ({
        getExecution: async () => ({ executionType: 'batch', status: 'completed', rows: String(rows.length), errorMessage: MARK, endpointName: MARK, endpointPath: MARK, environment: MARK, environmentVariables: { a: MARK }, ...batch }),
        countBatchMembersByStatus: async () => counts,
        getBatchMemberRequestRows: async () => rows
    }) as unknown as Parameters<typeof buildSafeRunReport>[0];

    it('no field carries text from the run, even a status it doesn\'t know', async () => {
        const report = await buildSafeRunReport(records(
            [row({ httpStatus: 500 }), row({}), row({ httpStatus: MARK }), row({ httpStatus: 200, rule: { when: `@code=${MARK}`, flag: 'warning' } })],
            { status: MARK, runTime: MARK, startedAt: MARK }, { error: 3, warning: 1, [MARK]: 1 }), 'b1');
        expect(JSON.stringify(report)).to.not.contain(MARK);
        expect(report).to.deep.include({ status: 'other', counts: { error: 3, warning: 1, other: 1 } });
        expect(report!.failures[0]).to.deep.equal({ code: 'NO_RESPONSE', count: 2, requests: [2, 3] });
    });

    it('many failures of one kind: all counted, the first few listed', async () => {
        const report = await buildSafeRunReport(records(Array.from({ length: 500 }, () => row({ httpStatus: 400 })), {}, { error: 500 }), 'b1');
        expect(report!.failures).to.have.length(1);
        expect(report!.failures[0].count).to.equal(500);
        expect(report!.failures[0].requests).to.have.length(SAFE_REQUESTS_LISTED);
    });

    it('no such batch, or one request on its own: no report', async () => {
        expect(await buildSafeRunReport({ ...records([], {}, {}), getExecution: async () => null } as never, 'x')).to.equal(undefined);
        expect(await buildSafeRunReport(records([], { executionType: 'individual' }, {}), 'x')).to.equal(undefined);
    });
});
