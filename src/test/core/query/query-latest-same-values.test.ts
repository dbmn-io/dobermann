// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * "Read the newest result" on a query's view (query.controller.ts useLatest), 2026-12-27: it took the newest run of the
 * view's endpoint in the view's environment, whatever header variable values (the org) that run was sent with. A view
 * reading org 880's items then read org 990's, with nothing said. The newest run must be one sent with the same values
 * as the run the view reads now.
 *   npm run test:core
 */
import * as assert from 'assert';
import { QueryController } from '../../../screens/query/query.controller';
import { ScreenSession } from '../../../screens/screen-session';
import type { SavedQuery } from '../../../services/query/query-store';

type Msg = Record<string, unknown> & { type: string };
const memory = () => { const m = new Map<string, unknown>(); return { get: <T>(k: string) => m.get(k) as T, update: async (k: string, v: unknown) => { m.set(k, v); } }; };
const run = (id: string, at: string, org?: string) => ({
    id, endpointId: 'items', executionType: 'individual', status: 'completed', environment: 'STAGING', environmentId: 'env-stg', createdAt: at,
    ...(org ? { environmentVariables: { org } } : {})
});
const RUNS = [
    run('r880-old', '2026-12-27T01:00:00Z', '880'),
    run('r990-new', '2026-12-27T03:00:00Z', '990'),
    run('r880-new', '2026-12-27T02:00:00Z', '880'),
    run('rnone', '2026-12-27T04:00:00Z')
];
// (org is a header variable of the environment: what tells its runs apart)
const STAGING = { id: 'env-stg', name: 'STAGING', variables: { org: '880' }, variableSettings: { org: { showInHeader: true, options: ['880', '990'] } } };
const QUERY = (executionId: string) => ({
    id: 'qry-l', name: 'Items', reached: 2, createdAt: '2026-12-27T00:00:00Z', updatedAt: '2026-12-27T00:00:00Z',
    sources: [{ id: 'v1', name: 'Items', endpointId: 'items', endpointName: 'Get items', view: '', executionId, isBatch: false, environment: 'STAGING', executedAt: '2026-12-27T01:00:00Z' }],
    joins: []
}) as unknown as SavedQuery;

async function open(executionId: string) {
    const state = memory();
    await state.update('queries', [QUERY(executionId)]);
    const told: string[] = [];
    const session = new ScreenSession({ post: (_m: Msg) => { /* */ } } as never, { openExternal() { /* */ } } as never);
    const byId = (id: string) => RUNS.find(r => r.id === id) ?? null;
    const ports = {
        metadata: { getUnifiedExecutionHistory: async () => RUNS, getExecution: async (id: string) => byId(id), getBatchExecution: async () => null, getExecutionsByEndpoint: async () => RUNS },
        environments: { getEnvironment: async (id: string) => id === 'env-stg' ? STAGING : undefined, getEnvironments: async () => [], listEnvironments: async () => [] },
        endpoints: { getEndpoint: async () => undefined, updateEndpoint: async () => undefined },
        state, toast: { info(t: string) { told.push(t); }, warn(t: string) { told.push(t); }, error() { /* */ } }, logger: { log() { /* */ }, error() { /* */ } },
        host: { close() { /* */ }, openConsole: async () => { /* */ } },
        queryFiles: { read: async () => undefined, save: async () => { /* */ }, remove: async () => { /* */ } }
    };
    const controller = new QueryController(session, ports as never, { queryId: 'qry-l' });
    await controller.handleMessage({ type: 'query.ready' } as never);
    const saved = () => (state.get<SavedQuery[]>('queries') ?? [])[0].sources[0];
    return { controller, told, saved };
}

describe('Query: Read the newest result keeps the run\'s header values', function () {
    this.timeout(20000);

    it('a view reading org 880 moves to org 880\'s newest run, never org 990\'s', async () => {
        const { controller, saved } = await open('r880-old');
        await controller.handleMessage({ type: 'query.latest', id: 'v1' } as never);
        assert.strictEqual(saved().executionId, 'r880-new');
        controller.dispose();
    });

    it('already on its values\' newest: it stays, and says so', async () => {
        const { controller, saved, told } = await open('r880-new');
        await controller.handleMessage({ type: 'query.latest', id: 'v1' } as never);
        assert.strictEqual(saved().executionId, 'r880-new');
        assert.deepStrictEqual(told, ['Items already reads the newest result.']);
        controller.dispose();
    });

    it('a run sent with no header values reads the newest run with none', async () => {
        const { controller, saved } = await open('rnone');
        await controller.handleMessage({ type: 'query.latest', id: 'v1' } as never);
        assert.strictEqual(saved().executionId, 'rnone');
        controller.dispose();
    });
});
