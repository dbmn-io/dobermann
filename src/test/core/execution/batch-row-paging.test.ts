// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A batch row is one request, never paged. James's Run Batch of an "ASN by Id" GET (2026-12-22, three rows) stopped
 * at row 1 with "Not sent: {{A8:PAGE:0:header.totalCount}}, {{A8:SIZE:20:header.size}} not filled in": the GET still
 * had its own page and size query parameters, which Run API leaves out on a System with a paging rule, and Run Batch
 * never did. Now Run Batch's Execute, through the RunOrchestrator as both hosts run it, with the real preparation and
 * engine, against a local server:
 *   - on a System with a paging rule, the row's GET goes without them (as Run API sends it);
 *   - on a System without one, they ask for the first page at their size (page=0, size=20);
 *   - every other query parameter, and each row's own value, as before.
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { RunOrchestrator, type RunOrchestratorDeps } from '../../../services/execution/run-orchestrator';
import type { RequestEnvironment } from '../../../services/execution/request-executor.interface';
import type { PagingSystem } from '../../../services/pagination/paging-rule';
import { buildCorePipeline, CorePipeline } from '../fixtures/core-pipeline';
import { startStubServer, StubServer } from '../fixtures/stub-server';
import { createMockLogger } from '../../helpers/logging/mock-logger';

const ROWS = [{ AsnId: 'ASN-1' }, { AsnId: 'ASN-2' }, { AsnId: 'ASN-3' }];
const RULE = { pageField: 'page', firstPage: 0, sizeField: 'size', totalPath: 'header.totalCount', sizePath: 'header.size' };
/** As James's endpoint has them: each parameter's value and its tick */
const asnById = (queryParams: Record<string, unknown>) => ({
    id: 'asn-by-id', name: 'ASN by Id', method: 'GET', path: '/asn/{{AsnId}}', headers: {}, body: '', systemId: 'sys-1', queryParams
});
const PAGED = {
    page: { value: '{{A8:PAGE:0:header.totalCount}}', enabled: true },
    size: { value: '{{A8:SIZE:20:header.size}}', enabled: true },
    view: { value: 'full', enabled: true }
};

describe('Run Batch: a GET\'s own page and size templates, one request a row (James, 2026-12-22)', function () {
    this.timeout(30000);

    let tempDir: string;
    let server: StubServer;
    let pipeline: CorePipeline;
    let environment: RequestEnvironment;

    beforeEach(async () => {
        tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'dbmn-batch-paging-'));
        server = await startStubServer();
        ROWS.forEach(r => server.on(`GET /asn/${r.AsnId}`, () => ({ status: 200, body: { header: { totalCount: 1, size: 20 }, data: [{ asnId: r.AsnId }] } })));
        environment = { id: 'env-stub', name: 'Stub API', baseUrl: server.url, authMethod: 'jwt' };
        pipeline = await buildCorePipeline(tempDir, environment, { token: 'core-token' });
    });

    afterEach(async () => {
        pipeline?.close();
        await server.close();
        await fs.promises.rm(tempDir, { recursive: true, force: true });
    });

    async function execute(queryParams: Record<string, unknown>, system: PagingSystem | undefined | 'no-host') {
        const endpoint = asnById(queryParams);
        const deps = {
            logger: createMockLogger(),
            environments: { getActiveEnvironment: async () => environment, getEnvironment: async () => environment },
            endpoints: { getEndpoint: async () => endpoint },
            pipeline: { getTransactionPreparationService: () => pipeline.preparation, getBatchExecutionEngine: () => pipeline.engine },
            individualEngine: () => undefined,
            modal: () => undefined,
            ensureAuthenticated: async () => true,
            promptSignIn: async () => undefined,
            confirmProduction: async () => true,
            workspaceRoot: async () => pipeline.workspaceRoot,
            toast: { error: () => undefined },
            // (a host that gives no Systems: as a System with no rule)
            ...(system === 'no-host' ? {} : { pagingSystem: async (id: string) => (id === 'sys-1' ? system : undefined) })
        } as unknown as RunOrchestratorDeps;
        const result = await new RunOrchestrator(deps).executeBulkLoad({
            endpointId: endpoint.id, jsonData: ROWS, mappings: [{ variable: 'AsnId', column: 'AsnId' }],
            batchName: 'ASN by Id', parallelProcessing: { enabled: false, maxConcurrency: 1 }
        });
        return { result, sent: server.requests.map(r => r.url).sort() };
    }

    it('on a System with a paging rule: each row\'s GET without them, as Run API sends it; the other parameters kept', async () => {
        const { result, sent } = await execute(PAGED, { paging: RULE });
        expect(result.success, JSON.stringify(result)).to.equal(true);
        expect(sent).to.deep.equal(['/asn/ASN-1?view=full', '/asn/ASN-2?view=full', '/asn/ASN-3?view=full']);
    });

    it('on a Standard System whose rule is DBMN\'s: the same', async () => {
        const { sent } = await execute(PAGED, { scope: 'global', config: { paging: RULE } });
        expect(sent).to.deep.equal(['/asn/ASN-1?view=full', '/asn/ASN-2?view=full', '/asn/ASN-3?view=full']);
    });

    it('on a System without a rule: the first page at the size they name, never the template', async () => {
        const { result, sent } = await execute(PAGED, {});
        expect(result.success, JSON.stringify(result)).to.equal(true);
        expect(sent).to.deep.equal(['/asn/ASN-1?page=0&size=20&view=full', '/asn/ASN-2?page=0&size=20&view=full', '/asn/ASN-3?page=0&size=20&view=full']);
        expect(sent.join(' ')).not.to.contain('A8');
    });

    it('a host that gives no Systems, written as text, a size naming none: the first page, no size', async () => {
        const { sent } = await execute({ page: '{{A8:PAGE:1}}', size: '{{A8:SIZE}}' }, 'no-host');
        expect(sent).to.deep.equal(['/asn/ASN-1?page=1', '/asn/ASN-2?page=1', '/asn/ASN-3?page=1']);
    });

    it('a GET with no page templates is sent exactly as before', async () => {
        const { sent } = await execute({ view: { value: 'full', enabled: true } }, { paging: RULE });
        expect(sent).to.deep.equal(['/asn/ASN-1?view=full', '/asn/ASN-2?view=full', '/asn/ASN-3?view=full']);
    });
});
