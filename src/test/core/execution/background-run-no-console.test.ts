// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A saved query's run never opens a Console (2026-12-27). Run query, walked in the web app, opened a Console tab for
 * each view and the last took the front from the query: a paged GET on a System with a paging rule becomes a batch
 * ("…_paginated"), and the batch engine's progress opened its Console (ensureConsoleOpen) whoever started it. Here, as
 * both hosts run it: the RunOrchestrator, the real preparation and engine, a local server, a System with a paging rule.
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { RunOrchestrator, type RunOrchestratorDeps } from '../../../services/execution/run-orchestrator';
import type { RequestEnvironment } from '../../../services/execution/request-executor.interface';
import { buildCorePipeline, CorePipeline } from '../fixtures/core-pipeline';
import { startStubServer, StubServer } from '../fixtures/stub-server';
import { createMockLogger } from '../../helpers/logging/mock-logger';
import { readsOnly } from '../../../services/query/query-runs';

const RULE = { pageField: 'page', firstPage: 0, sizeField: 'size', totalPath: 'totalCount', sizePath: 'pageSize' };
const products = { id: 'ep-products', name: 'Get products', method: 'GET', path: '/products', headers: {}, queryParams: {}, body: '', systemId: 'sys-1' };

describe('Run query: a saved query\'s run never opens a Console', function () {
    this.timeout(30000);

    let tempDir: string;
    let server: StubServer;
    let pipeline: CorePipeline;
    let environment: RequestEnvironment;

    beforeEach(async () => {
        tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'dbmn-bg-console-'));
        server = await startStubServer();
        // Three pages of two
        server.on('GET /products', request => {
            const page = Number(new URL(request.url, 'http://x').searchParams.get('page') ?? 0);
            return { status: 200, body: { totalCount: 6, pageSize: 2, page, data: [{ gtin: `g${page * 2 + 1}` }, { gtin: `g${page * 2 + 2}` }] } };
        });
        environment = { id: 'env-stub', name: 'Stub API', baseUrl: server.url, authMethod: 'jwt', variables: {} } as RequestEnvironment;
        pipeline = await buildCorePipeline(tempDir, environment, { token: 'core-token' });
    });

    afterEach(async () => {
        pipeline?.close();
        await server.close();
        await fs.promises.rm(tempDir, { recursive: true, force: true });
    });

    it('a paged GET on a System with a paging rule: every page fetched, no Console opened', async () => {
        const deps = {
            logger: createMockLogger(),
            environments: { getActiveEnvironment: async () => environment, getEnvironment: async () => environment },
            endpoints: { getEndpoint: async () => products },
            pipeline: { getTransactionPreparationService: () => pipeline.preparation, getBatchExecutionEngine: () => pipeline.engine },
            individualEngine: () => undefined,
            modal: () => undefined,
            ensureAuthenticated: async () => true,
            isEnvironmentSignedIn: async () => true,
            promptSignIn: async () => undefined,
            confirmProduction: async () => true,
            workspaceRoot: async () => pipeline.workspaceRoot,
            toast: { error: () => undefined },
            records: () => pipeline.executionMetadataService,
            pause: async () => undefined,
            pagingSystem: async (id: string) => (id === 'sys-1' ? { paging: RULE } : undefined)
        } as unknown as RunOrchestratorDeps;
        const result = await new RunOrchestrator(deps).runInBackground({
            endpointId: products.id, environmentId: environment.id,
            startedBy: { queryId: 'qry-1', queryName: 'Products', viewId: 'v1', viewName: 'Products' }
        });
        expect(result.ok, JSON.stringify(result)).to.equal(true);
        expect(server.requests.map(r => new URL(r.url, 'http://x').searchParams.get('page')).sort()).to.deep.equal(['0', '1', '2']);
        expect(pipeline.progress.of('openConsole'), 'no Console opened').to.deep.equal([]);
        // Its batch, as History keeps it, is a paged one: its view runs again next time, not only reads
        const batch = result.ok ? await pipeline.executionMetadataService.getExecution(result.executionId) : null;
        expect(batch?.executionType).to.equal('batch');
        expect(readsOnly({ executionId: result.ok ? result.executionId : '', isBatch: true }, batch as never), 'a paged GET\'s batch runs again').to.equal(false);
    });
});
