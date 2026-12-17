// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A Query slot's "Open the endpoint" (James, 2026-12-17: "I need to be able to get to the endpoint really quickly from
 * the query"): the slot's endpoint opens in its tab, through the host. A file's slot has no endpoint, and opens nothing.
 *   npm run test:core
 */
import * as assert from 'assert';
import { QueryController } from '../../../screens/query/query.controller';
import { ScreenSession } from '../../../screens/screen-session';
import type { SavedQuery } from '../../../services/query/query-store';

describe('Query: Open the endpoint', function () {
    this.timeout(20000);

    it('opens the slot\'s endpoint, and nothing for a file\'s slot', async () => {
        const base = { isBatch: false, environment: '', executedAt: '2026-12-17T00:00:00Z', view: '' };
        const query = {
            id: 'qry-open', name: 'Open', reached: 2, createdAt: '2026-12-17T00:00:00Z', updatedAt: '2026-12-17T00:00:00Z',
            sources: [
                { ...base, id: 'vA', name: 'Orders', endpointId: 'ep-orders', endpointName: 'Orders', executionId: 'exec-1' },
                { ...base, id: 'vB', name: 'Sheet', endpointId: '', endpointName: 'sheet.xlsx', executionId: '', file: { name: 'sheet.xlsx' } }
            ],
            joins: [],
            select: [{ view: 'vA', column: 'id' }]
        } as unknown as SavedQuery;
        const store = new Map<string, unknown>([['queries', [query]]]);
        const opened: string[] = [];
        const session = new ScreenSession({ post: () => undefined } as never, { openExternal() { /* */ } } as never);
        const ports = {
            metadata: { getUnifiedExecutionHistory: async () => [], getExecution: async () => undefined },
            environments: { getEnvironment: async () => undefined, getEnvironments: async () => [], listEnvironments: async () => [] },
            endpoints: { getEndpoint: async () => undefined, updateEndpoint: async () => undefined },
            state: { get: (k: string) => store.get(k), update: async (k: string, v: unknown) => { store.set(k, v); } },
            toast: { info() { /* */ }, warn() { /* */ }, error() { /* */ } },
            logger: { log() { /* */ }, error() { /* */ } },
            host: { close() { /* */ }, openConsole: async () => { /* */ }, openEndpoint: async (id: string) => { opened.push(id); } },
            queryFiles: { read: async () => ({ columns: ['id'], rows: [] }), save: async () => { /* */ }, remove: async () => { /* */ } }
        };
        const controller = new QueryController(session, ports as never, { queryId: query.id });
        await controller.handleMessage({ type: 'query.ready' } as never);
        await controller.handleMessage({ type: 'query.openEndpoint', id: 'vA' } as never);
        await controller.handleMessage({ type: 'query.openEndpoint', id: 'vB' } as never);
        assert.deepStrictEqual(opened, ['ep-orders']);
        controller.dispose();
    });
});
