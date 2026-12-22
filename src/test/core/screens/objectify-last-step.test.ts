// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Objectify's last step (2026-12-22): after the object is made, the other endpoints are listed (those sending just
 * what the kept one now does ticked, the rest with why not) and deleted only when chosen; Undo puts all of it back.
 */
import { expect } from 'chai';
import { ObjectsMoveController, type ObjectsMovePorts, type MoveUndo } from '../../../screens/objects-move/objects-move.controller';
import type { ScreenSession } from '../../../screens/screen-session';
import type { BusinessObject } from '../../../data-loading/business-objects';
import type { APIEndpointConfig } from '../../../data-loading/zod-schemas';

const URL = '/receiving/api/receiving/purchaseOrder/save';
const PO = (extra = '') => `{\n  "PurchaseOrderId": "{{po}}",\n  "Lines": [ { "Item": "{{item}}", "Qty": "{{qty}}" } ]${extra}\n}`;
const ep = (id: string, name: string, path: string, body: string, extra: Partial<APIEndpointConfig> = {}): APIEndpointConfig =>
    ({ id, name, method: 'POST', path, body, systemId: 'wms', ...extra } as APIEndpointConfig);

function setup() {
    let endpoints: APIEndpointConfig[] = [
        ep('a', 'Save PO All inners', URL, PO(',\n  "InnerQty": "{{inner}}"')),
        ep('b', 'Save PO Eaches', URL, PO(), { dataLoadingConfig: { columnMappings: { po: 'PO' } } as unknown as APIEndpointConfig['dataLoadingConfig'] }),
        ep('c', 'Save PO Store', URL, PO(',\n  "Store": "{{store}}"'), { headers: { 'X-Facility': 'DC2' } }),
        ep('d', 'PO bulk', '/receiving/api/receiving/purchaseOrder/bulkImport', `{ "Data": [ ${PO()} ] }`)
    ];
    let objects: BusinessObject[] = [];
    let undo: MoveUndo | undefined;
    const posts: Array<Record<string, unknown>> = [];
    const session = { post: (m: Record<string, unknown>) => posts.push(m) } as unknown as ScreenSession;
    const ports: ObjectsMovePorts = {
        endpoints: {
            getAllEndpoints: async () => endpoints,
            updateEndpoints: async changes => {
                endpoints = endpoints.map(e => { const c = changes.find(x => x.id === e.id); return c ? { ...e, ...c.updates } as APIEndpointConfig : e; });
                return { updated: [], skipped: [] };
            },
            deleteEndpoints: async ids => { endpoints = endpoints.filter(e => !ids.includes(e.id)); },
            importEndpoints: async (list) => { endpoints = list; return list.length; }
        },
        objects: { getAllObjects: async () => objects, setObjects: async list => { objects = [...list]; } },
        systems: { getAllSystems: async () => [{ id: 'wms', name: 'WMS' }] },
        undo: { get: async () => undo, set: async v => { undo = v; } },
        toast: { info: () => undefined, warn: () => undefined, error: () => undefined }
    };
    const controller = new ObjectsMoveController(session, ports, { startId: 'a' });
    return { controller, posts, endpoints: () => endpoints, objects: () => objects };
}

describe('Objectify: the last step', () => {
    it('keeps every endpoint at first, then offers the others: the one sending the same ticked, the rest with why not', async () => {
        const s = setup();
        await s.controller.handleMessage({ type: 'obj.apply', target: { name: 'Purchase order' }, endpointIds: ['b', 'c', 'd'], names: {} });
        expect(s.endpoints().map(e => e.id)).to.deep.equal(['a', 'b', 'c', 'd']);
        expect(s.objects()).to.have.length(1);
        const done = s.posts.find(p => p.type === 'obj.done') as { others: Array<{ id: string; notNeeded: boolean; reason: string }> };
        expect(done.others).to.deep.equal([
            { id: 'b', name: 'Save PO Eaches', notNeeded: true, reason: '' },
            { id: 'c', name: 'Save PO Store', notNeeded: false, reason: 'It sends different headers.' },
            { id: 'd', name: 'PO bulk', notNeeded: false, reason: 'It\'s on another URL: it sends the object a different way.' }
        ].map(({ id, notNeeded, reason }) => ({ id, name: s.endpoints().find(e => e.id === id)!.name, notNeeded, reason })));
    });

    it('deletes only those chosen, and Undo puts them back as they were before Objectify', async () => {
        const s = setup();
        const before = s.endpoints().map(e => ({ id: e.id, body: e.body }));
        await s.controller.handleMessage({ type: 'obj.apply', target: { name: 'Purchase order' }, endpointIds: ['b', 'c', 'd'], names: {} });
        await s.controller.handleMessage({ type: 'obj.deleteOthers', ids: ['b', 'not-from-this-objectify'] });
        expect(s.endpoints().map(e => e.id)).to.deep.equal(['a', 'c', 'd']);
        expect(s.posts.find(p => p.type === 'obj.deleted')).to.deep.equal({ type: 'obj.deleted', count: 1 });
        await s.controller.handleMessage({ type: 'obj.undo' });
        expect(s.endpoints().map(e => ({ id: e.id, body: e.body })).sort((x, y) => x.id.localeCompare(y.id))).to.deep.equal(before);
        expect(s.objects()).to.deep.equal([]);
    });
});
