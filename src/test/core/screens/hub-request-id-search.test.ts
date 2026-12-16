// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #67: a request inside a batch, searched for by its ID (exec_…, as logs and files name it). History lists runs, not a
 * batch's requests, so the Hub asks which run each ID belongs to. Real storage.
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
import { APIEndpointManager } from '../../../apiEndpointManager';
import { EnvironmentManager } from '../../../environmentManager';
import { SystemManager } from '../../../systemManager';
import { MemoryKeyValueStore } from '../../../platform/memory/memory-key-value-store';
import { memoryStoreContext } from '../../../platform/memory/memory-store-context';
import { HubPreferencesService } from '../../../services/hub-preferences/hub-preferences.service';
import { RecentEndpointsService } from '../../../services/recent-endpoints/recent-endpoints.service';
import { HubController } from '../../../screens/hub/hub.controller';
import { HubPorts } from '../../../screens/hub/hub.ports';
import { ScreenSession } from '../../../screens/screen-session';

describe('#67: the run a request ID belongs to', function () {
    this.timeout(30_000);
    let tempDir: string;
    let storage: SqlJsExecutionStorage;
    const row = (type: 'individual' | 'batch' | 'batch_member', extra: Partial<ExecutionMetadata> = {}): Omit<ExecutionMetadata, 'id'> => ({
        environment: 'DBMN Local', environmentId: 'env-local', organization: '',
        endpointId: 'endpoint-1', endpointName: 'Stock', endpointMethod: 'POST', endpointPath: '/stock',
        executionType: type, rows: '1', status: 'completed', createdAt: new Date(), ...extra
    });
    beforeEach(async () => { tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'dbmn-hub-ids-')); });
    afterEach(async () => {
        try { storage.close(); } catch { /* closed */ }
        await fs.promises.rm(tempDir, { recursive: true, force: true });
    });

    it('a batch request\'s ID answers with its batch; a run\'s own ID with itself; an unknown ID with nothing', async () => {
        storage = new SqlJsExecutionStorage(tempStorageOptions(tempDir));
        const adapter = new DatabaseAdapter(storage);
        await adapter.initialize();
        const metadata = new ExecutionMetadataService({ executionMetadataManager: adapter, dobermannInstance: {} } as never, createMockLogger());
        const single = await storage.createExecution(row('individual'));
        const batchId = await storage.createExecution(row('batch', { rows: '3' }));
        const members = await storage.createExecutionBatch(Array.from({ length: 3 }, () => row('batch_member', { batchId })));
        const posted: Array<Record<string, unknown>> = [];
        const context = memoryStoreContext();
        const ports = {
            endpoints: new APIEndpointManager(context), environments: new EnvironmentManager(context), systems: new SystemManager(context),
            recent: new RecentEndpointsService(new MemoryKeyValueStore()), preferences: new HubPreferencesService(new MemoryKeyValueStore()),
            settings: { get: <T>(_s: string, _k: string, d: T) => d, update: async () => undefined },
            auth: { isSignedIn: () => true, promptSignIn: async () => undefined },
            confirmDestructive: async () => true,
            toast: { info: () => undefined, warn: () => undefined, error: () => undefined },
            tabs: {}, runApi: async () => undefined,
            executions: { metadata }
        } as unknown as HubPorts;
        const controller = new HubController(new ScreenSession({ post: m => posted.push(m) }, { openExternal: () => undefined }), ports);
        await controller.handle({ type: 'runsForRequestIds', ids: [members[1], single, 'exec_not_here'] });
        const answer = posted.find(m => m.type === 'runsForRequestIdsResult');
        expect(answer, 'answered').to.not.equal(undefined);
        expect(answer!.runsById).to.deep.equal({ [members[1]]: [batchId], [single]: [single] });
    });
});
