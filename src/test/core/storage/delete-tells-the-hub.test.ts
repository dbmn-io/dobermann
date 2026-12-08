// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A run deleted anywhere tells whoever is listening (the Hub: History, the header's activity chip). James, 2026-12-07:
 * a paused batch deleted from its Console left the header saying "1 paused" until something else changed. The Hub
 * only hears about runs through `onExecutionChanged`; a delete fired nothing (its own History delete refreshed itself),
 * nor did the batch-level writes (a batch made, or marked failed when its run threw: the header could stay "running").
 *   npm run test:core
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SqlJsExecutionStorage } from '../../../services/storage/sqljs-execution-storage.service';
import { DatabaseAdapter } from '../../../services/storage/database-adapter';
import { ExecutionMetadataService } from '../../../services/execution/execution-metadata.service';
import { ExecutionMetadata } from '../../../storage/execution-metadata';
import { tempStorageOptions } from '../fixtures/temp-storage';
import { createMockLogger } from '../../helpers/logging/mock-logger';

describe('Every write of a run tells the Hub (deletes, and the batch-level writes)', () => {
    let tempDir: string;
    let storage: SqlJsExecutionStorage;
    let metadata: ExecutionMetadataService;
    const heard: Array<{ id: string; executionType?: string }> = [];

    const run = (type: 'individual' | 'batch' | 'batch_member', extra: Partial<ExecutionMetadata> = {}): Omit<ExecutionMetadata, 'id'> => ({
        environment: 'DBMN Local', environmentId: 'env-local', organization: '', endpointId: 'endpoint-1', endpointName: 'Bulk Inventory Upload',
        endpointMethod: 'POST', endpointPath: '/inventory', executionType: type, rows: '1', status: 'paused', createdAt: new Date(), ...extra
    });

    beforeEach(async () => {
        tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'dbmn-delete-hub-'));
        storage = new SqlJsExecutionStorage(tempStorageOptions(tempDir));
        const adapter = new DatabaseAdapter(storage);
        await adapter.initialize();
        metadata = new ExecutionMetadataService({ executionMetadataManager: adapter, dobermannInstance: {} } as never, createMockLogger());
        heard.length = 0;
        metadata.onExecutionChanged.event((e: ExecutionMetadata) => heard.push({ id: e.id, executionType: e.executionType }));
    });
    afterEach(async () => {
        try { storage.close(); } catch { /* closed */ }
        await fs.promises.rm(tempDir, { recursive: true, force: true });
    });

    it('a paused batch deleted from its Console', async () => {
        const batch = await storage.createExecution(run('batch'));
        await storage.createExecution(run('batch_member', { batchId: batch }));
        heard.length = 0;
        expect(await metadata.deleteBatch(batch)).to.equal(true);
        expect(heard).to.deep.equal([{ id: batch, executionType: 'batch' }]);
        expect((await metadata.getExecution(batch)), 'gone').to.equal(null);
    });

    it('a single run deleted from its Console', async () => {
        const id = await storage.createExecution(run('individual', { status: 'completed' }));
        heard.length = 0;
        expect(await metadata.deleteExecution(id)).to.equal(true);
        expect(heard).to.deep.equal([{ id, executionType: 'individual' }]);
    });

    it('History\'s delete of several runs', async () => {
        const a = await storage.createExecution(run('individual', { status: 'completed' }));
        const b = await storage.createExecution(run('individual', { status: 'completed' }));
        heard.length = 0;
        await metadata.deleteExecutions([a, b]);
        expect(heard.map(h => h.id).sort()).to.deep.equal([a, b].sort());
    });

    it('a batch made, and stopped, by the batch-level writes', async () => {
        const batch = await metadata.createBatch(run('batch', { status: 'running' }) as never);
        expect(heard.map(h => h.id), 'made').to.include(batch);
        heard.length = 0;
        await metadata.updateBatchExecution(batch, { status: 'stopped', completedAt: new Date() });
        expect(heard, 'stopped').to.deep.equal([{ id: batch, executionType: 'batch' }]);
    });
});
