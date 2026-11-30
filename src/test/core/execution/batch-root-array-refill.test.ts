// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A list-shaped body (the request is `[ { … } ]`), one row a request, one thread: the first chunk is 2 requests and the
 * rest come from the engine's refills, which read the batch's file back. Every row sent once, with its values, plain
 * and with a quoted comma (2026-11-25: a browser run sent 2 of 8).
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { RequestEnvironment } from '../../../services/execution/request-executor.interface';
import { APIEndpointConfig } from '../../../apiConfigManager';
import { ROOT_ARRAY_PATH } from '../../../data-loading/template-parser';
import { buildCorePipeline, CorePipeline } from '../fixtures/core-pipeline';
import { startStubServer, StubServer } from '../fixtures/stub-server';

const HEADER = ['gtin', 'sku', 'description', 'locationGln', 'locationName', 'quantityOnHand', 'uom', 'status'];
// Lesson 2's body, as the browser run sends it: quantityOnHand typed and checked
const body = '[\n  {\n' + HEADER.map(h => `    "${h}": "{{${h === 'quantityOnHand' ? 'quantityOnHand:number|>=0' : h}}}"`).join(',\n') + '\n  }\n]';
const endpoint = {
    id: 'endpoint-list', name: 'List', path: '/inventory', method: 'POST', headers: {}, queryParams: {}, body,
    dataLoadingConfig: { repeatableArrays: [{ arrayPath: ROOT_ARRAY_PATH, enabled: true, maxRepetitions: 1 }] }
} as unknown as APIEndpointConfig;

const rows = (description: (i: number) => string) => Array.from({ length: 8 }, (_, i) =>
    [`000123456000${i}`, `SKU-${i + 1}`, description(i), `06141410000${i}`, `Hub ${i + 1}`, String(100 + i), 'EA', 'active']);

describe('A list-shaped body, one row a request, one thread: every row sent once, past the first chunk', function () {
    this.timeout(60_000);
    let tempDir: string; let server: StubServer; let pipeline: CorePipeline; let environment: RequestEnvironment;
    beforeEach(async () => {
        tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'dbmn-list-'));
        server = await startStubServer({ status: 200, body: { ok: true } });
        environment = { id: 'env-stub', name: 'Stub API', baseUrl: server.url, authMethod: 'jwt' };
        pipeline = await buildCorePipeline(tempDir, environment, { token: 't' });
    });
    afterEach(async () => { pipeline?.close(); await server.close(); await fs.promises.rm(tempDir, { recursive: true, force: true }); });

    for (const [what, description] of [['plain values', (i: number) => `Plain ${i + 1}`], ['a quoted comma on every other row', (i: number) => (i % 2 ? 'BOX, 12' : 'Plain control row')]] as const) {
        it(what, async () => {
            const data = rows(description);
            const prepared = await pipeline.preparation.prepareBatchTransactions({
                endpoint, environment: environment.name, environmentId: environment.id, workspaceRoot: pipeline.workspaceRoot,
                csvData: [HEADER, ...data], columnMappings: Object.fromEntries(HEADER.map(h => [h, h])),
                batchConfig: { rowsPerTransaction: 1, parallelProcessing: { enabled: false, maxConcurrency: 1 } }, batchName: 'list', preCalculatedTransactions: 8
            });
            await pipeline.engine.executeRecord(prepared.batchId!);
            const sent = server.requests.flatMap(r => JSON.parse(r.body) as Array<Record<string, string>>);
            expect(server.requests.length, 'requests').to.equal(8);
            expect(sent.map(s => [s.sku, s.description, s.status])).to.deep.equal(data.map(r => [r[1], r[2], r[7]]));
        });
    }
});
