// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Dobermann issue 18: a column with functions keeps the file's value with the run, as an `in:<variable>` column in the
 * batch's own input file (input-in-out.js). It is never sent: the request holds the variable's own value (Out), in the
 * first chunk (built at Execute) and past it (built by the engine's refills, from the batch's file), and the batch's
 * file holds both, so the Console's Input tab can show In beside Out.
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { RequestEnvironment } from '../../../services/execution/request-executor.interface';
import { APIEndpointConfig } from '../../../apiConfigManager';
import { buildCorePipeline, CorePipeline } from '../fixtures/core-pipeline';
import { startStubServer, StubServer } from '../fixtures/stub-server';
import * as InputInOut from '../../../webviews/shared/input-in-out.js';

describe('A column with functions: the file\'s value is kept in the batch\'s file and never sent (#18)', function () {
    this.timeout(60_000);
    let tempDir: string;
    let server: StubServer;
    let pipeline: CorePipeline;
    let environment: RequestEnvironment;

    beforeEach(async () => {
        tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'dbmn-in-out-'));
        server = await startStubServer({ status: 200, body: { ok: true } });
        environment = { id: 'env-stub', name: 'Stub API', baseUrl: server.url, authMethod: 'jwt' };
        pipeline = await buildCorePipeline(tempDir, environment, { token: 't' });
    });
    afterEach(async () => {
        pipeline?.close();
        await server.close();
        await fs.promises.rm(tempDir, { recursive: true, force: true });
    });

    const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true })
        .flatMap(e => (e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]));

    for (const [shape, body, config] of [
        ['one row a request', '{ "sku": "{{sku}}", "uom": "{{uom}}", "qty": "{{qty}}" }', undefined],
        ['five rows a request', '{ "items": [ { "sku": "{{sku}}", "uom": "{{uom}}", "qty": "{{qty}}" } ] }', { repeatableArrays: [{ arrayPath: 'items', enabled: true, maxRepetitions: 5 }] }]
    ] as Array<[string, string, unknown]>) {
        it(`${shape}: every request holds Out only; the batch's file holds In beside Out`, async () => {
            const endpoint = { id: 'endpoint-io', name: 'In Out', path: '/io', method: 'POST', headers: {}, queryParams: {}, body, ...(config ? { dataLoadingConfig: config } : {}) } as unknown as APIEndpointConfig;
            const rows = Array.from({ length: 30 }, (_, i) => ({ sku: `A-${i + 1}`, uom: 'EA', qty: String(i + 1) }));
            // (the file wrote units its own way, a comma in one: Map's functions made every one EA)
            const made = InputInOut.withFileValues(rows, { uom: rows.map((_, i) => (i % 2 ? ' each ' : 'Each, single')) });
            const header = Object.keys(made[0]);
            expect(header).to.deep.equal(['sku', 'in:uom', 'uom', 'qty']);
            const prepared = await pipeline.preparation.prepareBatchTransactions({
                endpoint, environment: environment.name, environmentId: environment.id, workspaceRoot: pipeline.workspaceRoot,
                csvData: [header, ...made.map(row => header.map(h => String((row as Record<string, unknown>)[h])))],
                columnMappings: { sku: 'sku', uom: 'uom', qty: 'qty' },
                batchConfig: { parallelProcessing: { enabled: true, maxConcurrency: 2 } }, batchName: 'in-out'
            });
            await pipeline.engine.executeRecord(prepared.batchId!);

            const sent = server.requests.map(r => JSON.parse(r.body)).flatMap(b => (b.items ? b.items : [b])) as Array<Record<string, string>>;
            expect(sent.length, 'every row sent').to.equal(30);
            expect(sent.every(s => s.uom === 'EA'), 'Out is what is sent').to.equal(true);
            expect(server.requests.some(r => /each/i.test(r.body) || r.body.includes('in:uom')), 'the file\'s value is never sent').to.equal(false);
            expect(sent.map(s => Number(s.qty)).sort((a, b) => a - b), 'each row once, its own values').to.deep.equal(rows.map((_, i) => i + 1));

            const input = files(tempDir).find(f => path.basename(f) === 'in-out.csv');
            expect(input, 'the batch\'s input file').to.not.equal(undefined);
            const lines = fs.readFileSync(input!, 'utf8').trim().split('\n');
            expect(lines[0].trim()).to.equal('sku,in:uom,uom,qty');
            expect(lines[1].trim()).to.equal('A-1,"Each, single",EA,1');
            expect(lines.length).to.equal(31);
        });
    }
});
