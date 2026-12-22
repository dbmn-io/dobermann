// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #63: a request that finishes while its batch runs is told to the Console with all its response file holds, as a
 * reopened Console reads it. It was told with only its status and body: Completed showed no duration, status text or
 * response headers for those rows, and Requests no Response headers, until the Console was opened again.
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { RequestEnvironment } from '../../../services/execution/request-executor.interface';
import { readRunFile } from '../../../services/run-content/run-content-store';
import { buildCorePipeline, CorePipeline, inventoryEndpoint } from '../fixtures/core-pipeline';
import { startStubServer, StubServer } from '../fixtures/stub-server';

describe('A request told to the Console as it finishes (#63)', function () {
    this.timeout(20000);

    let tempDir: string;
    let server: StubServer;
    let pipeline: CorePipeline;
    let environment: RequestEnvironment;

    beforeEach(async () => {
        tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'dbmn-63-'));
        server = await startStubServer();
        server.on('POST /inventory', { status: 200, body: { success: true, data: { saved: 1 } }, headers: { 'x-request-id': 'abc-123', 'cache-control': 'no-store' } });
        environment = { id: 'env-stub', name: 'Stub API', baseUrl: server.url, authMethod: 'jwt' };
        pipeline = await buildCorePipeline(tempDir, environment, { token: 't' });
    });

    afterEach(async () => {
        pipeline?.close();
        await server.close();
        await fs.promises.rm(tempDir, { recursive: true, force: true });
    });

    it('carries the response file\'s duration, status text and headers, as a reopened Console reads them', async () => {
        const prepared = await pipeline.preparation.prepareBatchTransactions({
            endpoint: inventoryEndpoint(),
            environment: environment.name,
            environmentId: environment.id,
            workspaceRoot: pipeline.workspaceRoot,
            csvData: [['sku', 'qty'], ['SKU-1', '1'], ['SKU-2', '2']],
            columnMappings: { sku: 'sku', qty: 'qty' },
            batchConfig: { rowsPerTransaction: 1 },
            batchName: 'Live'
        });
        await pipeline.engine.executeRecord(prepared.batchId!);
        const members = await pipeline.executionMetadataService.getBatchMemberExecutions(prepared.batchId!);

        const told = pipeline.progress.events.filter(e => e.kind === 'memberResult')
            .map(e => (e as unknown as { update: { result: Record<string, unknown> } }).update.result);
        expect(told).to.have.length(2);
        for (const result of told) {
            const id = (result.metadata as { executionId: string }).executionId;
            const file = JSON.parse(readRunFile(members.find(m => m.id === id)!.responseFile!));
            expect(result.httpStatus).to.equal(200);
            expect(result.httpStatusText).to.equal(file.httpStatusText);
            expect(result.duration).to.equal(file.duration);
            expect(result.headers).to.deep.equal(file.headers);
            expect((result.headers as Record<string, string>)['x-request-id']).to.equal('abc-123');
            expect(result.data).to.deep.equal({ success: true, data: { saved: 1 } });
            expect(result.status).to.equal('completed');
        }
    });
});
