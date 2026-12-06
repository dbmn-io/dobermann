// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * `@@word` in History and the universal search reads the runs' request and response bodies
 * (searchExecutionBodies). A batch's bodies are its requests' (batch_member rows), not its own row's: a word
 * inside one of a batch's requests finds the batch. Real storage, real files.
 *   npm run test:core
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SqlJsExecutionStorage } from '../../../services/storage/sqljs-execution-storage.service';
import { ExecutionMetadata } from '../../../storage/execution-metadata';
import { tempStorageOptions } from '../fixtures/temp-storage';

describe('Body search: a word inside a batch\'s requests finds the batch', function () {
    this.timeout(60_000);
    let tempDir: string;
    let storage: SqlJsExecutionStorage;

    const row = (type: 'individual' | 'batch' | 'batch_member', extra: Partial<ExecutionMetadata> = {}): Omit<ExecutionMetadata, 'id'> => ({
        environment: 'PROD', environmentId: 'env-prod', organization: '',
        endpointId: 'endpoint-1', endpointName: 'Update item', endpointMethod: 'POST', endpointPath: '/item',
        executionType: type, rows: '1', status: 'completed', createdAt: new Date(), ...extra
    });
    const file = (name: string, text: string) => { const p = path.join(tempDir, name); fs.writeFileSync(p, text); return p; };

    beforeEach(async () => { tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'dbmn-body-search-')); });
    afterEach(async () => {
        try { storage.close(); } catch { /* closed */ }
        await fs.promises.rm(tempDir, { recursive: true, force: true });
    });

    it('a single run by its own files; a batch by any of its requests; a batch without the word is not found', async () => {
        storage = new SqlJsExecutionStorage(tempStorageOptions(tempDir));
        await storage.initialize();
        const single = await storage.createExecution(row('individual', { requestFile: file('s.req', '{"ItemId":"ITEM-0042"}'), responseFile: file('s.res', '{"ok":true}') }));
        const other = await storage.createExecution(row('individual', { requestFile: file('o.req', '{"ItemId":"ITEM-9999"}') }));
        const batch = await storage.createExecution(row('batch', { rows: '3' }));
        await storage.createExecution(row('batch_member', { batchId: batch, requestFile: file('b1.req', '{"ItemId":"ITEM-0001"}') }));
        await storage.createExecution(row('batch_member', { batchId: batch, requestFile: file('b2.req', '{"ItemId":"ITEM-0042"}'), responseFile: file('b2.res', '{"updated":1}') }));
        await storage.createExecution(row('batch_member', { batchId: batch, requestFile: file('b3.req', '{"ItemId":"ITEM-0003"}') }));
        const quiet = await storage.createExecution(row('batch', { rows: '1' }));
        await storage.createExecution(row('batch_member', { batchId: quiet, requestFile: file('q1.req', '{"ItemId":"ITEM-0007"}') }));

        const found = await storage.searchExecutionBodies([single, other, batch, quiet], 'item-0042');
        expect(found.slice().sort()).to.deep.equal([single, batch].sort());
        expect(await storage.searchExecutionBodies([batch], 'updated'), 'a response counts too').to.deep.equal([batch]);
        expect(await storage.searchExecutionBodies([quiet, other], 'item-0042')).to.deep.equal([]);
    });

    it('how long it takes: one batch of 5,000 requests, and 2,000 single runs (printed, with a generous ceiling)', async () => {
        storage = new SqlJsExecutionStorage(tempStorageOptions(tempDir));
        await storage.initialize();
        const body = (n: number) => JSON.stringify({ ItemId: `ITEM-${String(n).padStart(6, '0')}`, Description: 'x'.repeat(1500), Quantity: n });
        const batch = await storage.createExecution(row('batch', { rows: '5000' }));
        await storage.createExecutionBatch(Array.from({ length: 5000 }, (_, n) => row('batch_member', { batchId: batch, requestFile: file(`m${n}.req`, body(n)), responseFile: file(`m${n}.res`, '{"ok":true}') })));
        const singles: string[] = [];
        for (let n = 0; n < 2000; n++) singles.push(await storage.createExecution(row('individual', { requestFile: file(`i${n}.req`, body(100000 + n)), responseFile: file(`i${n}.res`, '{"ok":true}') })));

        let t = Date.now();
        expect(await storage.searchExecutionBodies([batch], 'item-004999')).to.deep.equal([batch]);
        const lastOfBatch = Date.now() - t;
        t = Date.now();
        expect(await storage.searchExecutionBodies([batch], 'no-such-item')).to.deep.equal([]);
        const wholeBatch = Date.now() - t;
        t = Date.now();
        expect(await storage.searchExecutionBodies(singles, 'item-101999')).to.have.length(1);
        const allSingles = Date.now() - t;
        console.log(`      body search: a batch of 5,000 requests (10,000 files) ${wholeBatch} ms with no match, ${lastOfBatch} ms matching its last; 2,000 single runs (4,000 files) ${allSingles} ms`);
        expect(wholeBatch).to.be.below(20_000);
        expect(allSingles).to.be.below(20_000);
    });
});
