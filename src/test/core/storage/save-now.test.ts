// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A change is on disk at once when the app asks (#57): the web app saves History when its tab is hidden, closed or
 * reloaded, not 2 s later, so a run deleted just before a reload stays deleted.
 *   npm run test:core
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SqlJsExecutionStorage } from '../../../services/storage/sqljs-execution-storage.service';
import { DatabaseAdapter } from '../../../services/storage/database-adapter';
import { tempStorageOptions } from '../fixtures/temp-storage';

describe('History saved at once when the app asks (saveNow)', () => {
    let tempDir: string;
    const open: SqlJsExecutionStorage[] = [];

    async function app() {
        const storage = new SqlJsExecutionStorage(tempStorageOptions(tempDir));
        await new DatabaseAdapter(storage).initialize();
        open.push(storage);
        return storage;
    }
    const run = () => ({
        environment: 'DBMN Local', environmentId: 'env-local', organization: '',
        endpointId: 'endpoint-1', endpointName: 'Stock', endpointMethod: 'GET', endpointPath: '/inventory',
        executionType: 'individual' as const, rows: '1', status: 'completed' as const, createdAt: new Date()
    });
    /** What a fresh start would see: the file on disk, read by a second storage. */
    async function onDisk(): Promise<string[]> {
        const other = await app();
        return (await other.getAllTransactions()).map(e => e.id);
    }

    beforeEach(async () => { tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'dbmn-save-now-')); });
    afterEach(async () => {
        for (const storage of open.splice(0)) { try { storage.close(); } catch { /* already closed */ } }
        await fs.promises.rm(tempDir, { recursive: true, force: true });
    });

    it('a run deleted is gone from the file straight away, not 2 s on', async () => {
        const a = await app();
        const id = await a.createExecution(run());
        a.saveNow();
        expect(await onDisk(), 'the run saved').to.include(id);
        await a.deleteExecution(id);
        expect(await onDisk(), 'still there before saveNow: the save waits 2 s').to.include(id);
        a.saveNow();
        expect(await onDisk(), 'gone once saved now').to.not.include(id);
    });

    it('nothing waiting: saveNow does nothing', async () => {
        const a = await app();
        a.saveNow();
        a.saveNow();
        expect(await onDisk()).to.deep.equal([]);
    });
});
