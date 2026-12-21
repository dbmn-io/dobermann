// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { expect } from 'chai';
import { describe, it, beforeEach } from 'mocha';
import * as vscode from 'vscode';
import { APIEndpointManager } from '../../../apiEndpointManager';
import { APIEndpointConfig, APIEndpointCollection } from '../../../apiConfigManager';

/**
 * James, 2026-12-21: two endpoints with one name (kept by two devices' moves into the account); Run Batch's
 * Rows per request saved on Execute and was refused, "there's a duplicate". Saves go by id: a save that keeps the
 * name never fails on it. A name is refused only when it changes to one another endpoint has, case aside.
 */
describe('Endpoint names: checked only when they change', () => {
    let stored: APIEndpointCollection | undefined;
    let manager: APIEndpointManager;
    const ep = (id: string, name: string): APIEndpointConfig =>
        ({ id, name, method: 'POST', path: '/receipts/send', systemId: 'wms' } as unknown as APIEndpointConfig);

    beforeEach(() => {
        // Two endpoints already sharing a name, as the account had them
        stored = { endpoints: [ep('ep-a', 'Send Receipt'), ep('ep-b', 'Send Receipt'), ep('ep-c', 'Get Carriers')], folders: [], version: '1.1.0' } as APIEndpointCollection;
        const context = {
            globalState: {
                get: () => stored,
                update: async (_key: string, value: APIEndpointCollection) => { stored = value; }
            }
        } as unknown as vscode.ExtensionContext;
        manager = new APIEndpointManager(context);
    });

    it('a save that keeps a shared name goes through, on that endpoint only (by id)', async () => {
        const saved = await manager.updateEndpoint('ep-a', { tags: ['receipts'] });
        expect(saved.tags).to.deep.equal(['receipts']);
        const b = stored!.endpoints.find(e => e.id === 'ep-b')!;
        expect(b.tags ?? [], 'the other copy is left alone').to.deep.equal([]);
    });

    it('several saves at once that keep shared names go through', async () => {
        const { updated, skipped } = await manager.updateEndpoints([{ id: 'ep-a', updates: { tags: ['x'] } }, { id: 'ep-b', updates: { tags: ['y'] } }]);
        expect(skipped).to.deep.equal([]);
        expect(updated.map(e => e.id)).to.deep.equal(['ep-a', 'ep-b']);
    });

    it('a rename into a name another endpoint has is refused, whatever its case', async () => {
        let error: unknown;
        try { await manager.updateEndpoint('ep-a', { name: 'get carriers ' }); } catch (e) { error = e; }
        expect(String(error)).to.contain('An endpoint with the name "get carriers" already exists');
        const { skipped } = await manager.updateEndpoints([{ id: 'ep-b', updates: { name: 'GET CARRIERS' } }]);
        expect(skipped.map(s => s.id)).to.deep.equal(['ep-b']);
    });

    it('a rename to a free name goes through; a change of case only is the same name', async () => {
        expect((await manager.updateEndpoint('ep-a', { name: 'Inbound Send Receipt' })).name).to.equal('Inbound Send Receipt');
        expect((await manager.updateEndpoint('ep-c', { name: 'GET Carriers' })).name).to.equal('GET Carriers');
    });

    it('a new endpoint may not take a name already here, whatever its case', async () => {
        let error: unknown;
        try { await manager.addEndpoint({ name: 'send receipt', method: 'GET', path: '/x' }); } catch (e) { error = e; }
        expect(String(error)).to.contain('already exists');
    });
});
