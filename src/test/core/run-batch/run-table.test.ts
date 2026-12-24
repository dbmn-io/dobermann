// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/** Run on the table: what its first row opens with, and what a run of one row keeps for the next (James, 2026-12-24). */
import { expect } from 'chai';
import { APIEndpointManager } from '../../../apiEndpointManager';
import { EnvironmentManager } from '../../../environmentManager';
import { memoryStoreContext } from '../../../platform/memory/memory-store-context';
import { RunBatchController } from '../../../screens/run-batch/run-batch.controller';
import type { RunBatchPorts } from '../../../screens/run-batch/run-batch.ports';
import { ScreenSession } from '../../../screens/screen-session';
import { memoryRunValues } from '../fixtures/memory-store';

type Message = Record<string, unknown>;

async function setup(on: 'table' | 'file' = 'table') {
    const start = on === 'table' ? on : undefined;
    const context = memoryStoreContext();
    const endpoints = new APIEndpointManager(context);
    const environments = new EnvironmentManager(context);
    const table = memoryRunValues();
    const endpoint = await endpoints.addEndpoint({ name: 'Item', method: 'POST', path: '/{{site}}/items', body: '{"sku":"{{sku}}","qty":"{{qty:number}}"}' });
    const open = async () => {
        const posted: Message[] = [];
        const session = new ScreenSession({ post: m => posted.push(m) }, { openExternal: () => undefined });
        const controller = new RunBatchController(session, {
            endpoints, environments, runValues: () => table,
            toast: { info: () => undefined, warn: () => undefined, error: (m: string) => { throw new Error(m); } },
            executeBulkLoad: async () => ({ success: true, message: '' }),
            host: { close: () => undefined, openConsole: async () => undefined }
        } as unknown as RunBatchPorts, { context: 'runBatch', endpointId: endpoint.id, endpointName: endpoint.name, endpoint, start } as never);
        await controller.handleMessage({ type: 'requestEndpointConfig' } as never);
        const run = (jsonData: Message[]) => controller.handleMessage({ type: 'executeBulkLoadCommand', endpointId: endpoint.id, jsonData, mappings: [] } as never);
        return { controller, run, posted, of: (type: string) => posted.filter(m => m.type === type) };
    };
    return { open, environments };
}

describe('Run on the table', () => {
    it('opens empty the first time, and on the last single row after that; Earlier Batches are Run file\'s', async () => {
        const s = await setup();
        const first = await s.open();
        expect(first.of('runBatch.table')).to.deep.equal([{ type: 'runBatch.table', timezone: 'UTC', values: {}, offered: {} }]);
        expect(first.of('runBatch.earlierInputs')).to.have.length(0);
        expect(first.controller.startedAt).to.equal(undefined);
        await first.run([{ site: 'S1', sku: 'WOOF', qty: '3', 'in:sku': 'woof' }]);
        expect(first.controller.startedAt).to.be.a('number');
        const again = (await s.open()).of('runBatch.table')[0];
        expect(again.values).to.deep.equal({ site: 'S1', sku: 'WOOF', qty: '3' });
        expect(again.offered).to.deep.equal({ site: ['S1'], sku: ['WOOF'], qty: ['3'] });
    });

    it('several rows leave the row it opens on as it was', async () => {
        const s = await setup();
        await (await s.open()).run([{ site: 'S1', sku: 'A', qty: '1' }]);
        await (await s.open()).run([{ site: 'S2', sku: 'B', qty: '2' }, { site: 'S2', sku: 'C', qty: '2' }]);
        expect((await s.open()).of('runBatch.table')[0].values).to.deep.equal({ site: 'S1', sku: 'A', qty: '1' });
    });

    it('a value the environment gives fills its column, over the last run\'s', async () => {
        const s = await setup();
        await (await s.open()).run([{ site: 'S1', sku: 'A', qty: '1' }]);
        const env = await s.environments.addEnvironment({ name: 'Test', baseUrl: 'https://api.example.test', variables: { site: 'S9' } });
        await s.environments.setActiveEnvironment(env.id);
        expect((await s.open()).of('runBatch.table')[0].values).to.deep.equal({ site: 'S9', sku: 'A', qty: '1' });
    });

    it('Run file is told nothing of it, and its one row is not kept for Run', async () => {
        const s = await setup('file');
        const h = await s.open();
        await h.run([{ site: 'S1', sku: 'A', qty: '1' }]);
        expect(h.of('runBatch.table')).to.have.length(0);
        expect(h.of('runBatch.earlierInputs')).to.have.length(1);
    });
});
