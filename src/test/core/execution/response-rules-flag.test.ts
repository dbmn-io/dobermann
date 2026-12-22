// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #62 (replacing #428's JavaScript tests): a 200 whose body says it failed is flagged by a
 * response rule the moment it finishes: an Error or a Warning, both heard by the Console as
 * errors, with the reason the rule reads from the response, and the rule in the run's log.
 * The rules are the endpoint's and its System's, read from where they are saved.
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { RequestEnvironment } from '../../../services/execution/request-executor.interface';
import { readRunFile } from '../../../services/run-content/run-content-store';
import { responseRulesLookup } from '../../../services/response-rules/response-rules-lookup';
import type { ResponseRule } from '../../../services/response-rules/response-rules';
import { buildCorePipeline, CorePipeline, inventoryEndpoint } from '../fixtures/core-pipeline';
import { startStubServer, StubServer } from '../fixtures/stub-server';

const rows = (skus: string[]): string[][] => [['sku', 'qty'], ...skus.map((sku, i) => [sku, String(i + 1)])];

/** What a bulk import answers: 200 every time, the body saying how it went. */
const answer = (failed: number, message?: { type: string; text: string }) => ({
    success: failed === 0,
    data: { TotalCount: 1, FailedCount: failed, SuccessCount: 1 - failed, FailedRecords: [] },
    messages: { Message: message ? [{ Type: message.type, Description: message.text }] : [] },
    statusCode: 'OK'
});

const SYSTEM_RULE: ResponseRule = { id: 'sys-failed', when: '@data.FailedCount>0, @success=false', reason: '@messages.Message.Description', flag: 'error', enabled: true };
const ENDPOINT_RULE: ResponseRule = { id: 'ep-warn', when: '@messages.Message.Type=WARN', reason: '@messages.Message.Description', flag: 'warning', enabled: true };

describe('Response rules flag a 200 (#62)', function () {
    this.timeout(20000);

    let tempDir: string;
    let server: StubServer;
    let pipeline: CorePipeline;
    let environment: RequestEnvironment;
    let endpointRules: ResponseRule[];
    let systemRules: ResponseRule[];

    beforeEach(async () => {
        tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'dbmn-62-'));
        server = await startStubServer();
        // (each row's SKU says how the API answers it)
        server.on('POST /inventory', request => {
            if (request.body.includes('BAD')) return { status: 200, body: answer(1, { type: 'ERROR', text: 'Not authorized to update this record' }) };
            if (request.body.includes('ODD')) return { status: 200, body: answer(0, { type: 'WARN', text: 'Description cut to 40 characters' }) };
            return { status: 200, body: answer(0) };
        });
        environment = { id: 'env-stub', name: 'Stub API', baseUrl: server.url, authMethod: 'jwt' };
        endpointRules = [ENDPOINT_RULE];
        systemRules = [SYSTEM_RULE];
        // (read as each response arrives, as the apps' lookups read the managers; nothing kept)
        const lookup = responseRulesLookup(
            { getEndpoint: async id => (id === inventoryEndpoint().id ? { systemId: 'sys-1', responseRules: endpointRules } : undefined) },
            { getSystem: async id => (id === 'sys-1' ? { rules: systemRules } : undefined) },
            0
        );
        pipeline = await buildCorePipeline(tempDir, environment, { token: 't', responseRules: lookup });
    });

    afterEach(async () => {
        pipeline?.close();
        await server.close();
        await fs.promises.rm(tempDir, { recursive: true, force: true });
    });

    async function runBatch(skus: string[]) {
        const prepared = await pipeline.preparation.prepareBatchTransactions({
            endpoint: inventoryEndpoint(),
            environment: environment.name,
            environmentId: environment.id,
            workspaceRoot: pipeline.workspaceRoot,
            csvData: rows(skus),
            columnMappings: { sku: 'sku', qty: 'qty' },
            batchConfig: { rowsPerTransaction: 1 },
            batchName: 'Ruled'
        });
        const batchId = prepared.batchId!;
        await pipeline.engine.executeRecord(batchId);
        const members = await pipeline.executionMetadataService.getBatchMemberExecutions(batchId);
        // (in the order the rows were given: each member's request names its SKU)
        const skuOf = (m: { requestFile?: string }) => skus.findIndex(sku => readRunFile(m.requestFile!).includes(sku));
        members.sort((a, b) => skuOf(a) - skuOf(b));
        const results = pipeline.progress.events.filter(e => e.kind === 'memberResult');
        return { members, results, batchId };
    }

    it('an Error and a Warning by rule, the rest Completed, each with its reason', async () => {
        const { members, results } = await runBatch(['SKU-BAD-1', 'SKU-ODD-2', 'SKU-3']);

        expect(members.map(m => [m.status, m.httpStatus, m.testStatus, m.testResults?.rule?.flag])).to.deep.equal([
            ['error', 200, 'failed', 'error'],
            ['error', 200, 'failed', 'warning'],
            ['completed', 200, 'no-tests', undefined]
        ]);
        expect(members[0].testResults.rule).to.deep.equal({ id: 'sys-failed', when: SYSTEM_RULE.when, flag: 'error', savedOn: 'system' });
        expect(members[1].testResults.rule).to.include({ id: 'ep-warn', savedOn: 'endpoint' });
        expect(members[0].errorMessage).to.equal('Not authorized to update this record');
        expect(members[1].errorMessage).to.equal('Description cut to 40 characters');
        expect(members[2].errorMessage).to.equal(undefined);

        const heard = results.map(e => (e as { update: { classification: string } }).update.classification).sort();
        expect(heard, 'straight to the Error tab, never Completed first').to.deep.equal(['errors', 'errors', 'success']);
    });

    it('counts a Warning apart for Requests, and as an error for everyone else', async () => {
        const { batchId } = await runBatch(['SKU-BAD-1', 'SKU-ODD-2', 'SKU-3']);
        const service = pipeline.executionMetadataService;

        expect(await service.countBatchMembersByStatus(batchId, { warnings: true })).to.deep.equal({ error: 1, warning: 1, completed: 1 });
        expect(await service.countBatchMembersByStatus(batchId), 'the engine\'s own count: a Warning is still an error').to.deep.equal({ error: 2, completed: 1 });
    });

    it('writes the rule that matched into the request\'s log', async () => {
        const { members } = await runBatch(['SKU-BAD-1']);
        const events = readRunFile(members[0].logPath!).trim().split('\n').map(line => JSON.parse(line));
        const matched = events.find(e => e.event === 'response_rule_matched');
        expect(matched.data).to.include({
            flag: 'error', rule: SYSTEM_RULE.when, ruleId: 'sys-failed', savedOn: 'system', reason: 'Not authorized to update this record'
        });
    });

    it('an endpoint rule that overrides the System\'s takes its place', async () => {
        endpointRules = [{ id: 'ep-soft', when: '@data.FailedCount>0', flag: 'warning', enabled: true, overrides: 'sys-failed' }];
        const { members } = await runBatch(['SKU-BAD-1']);
        expect(members[0].testResults.rule).to.include({ id: 'ep-soft', flag: 'warning', savedOn: 'endpoint' });
        expect(members[0].errorMessage).to.equal('Matched the rule @data.FailedCount>0');
    });

    it('no rules: every 200 is Completed', async () => {
        endpointRules = [];
        systemRules = [];
        const { members } = await runBatch(['SKU-BAD-1', 'SKU-2']);
        expect(members.map(m => m.status)).to.deep.equal(['completed', 'completed']);
    });
});
