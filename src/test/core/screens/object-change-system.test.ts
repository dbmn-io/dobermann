// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * An object moved to another System (2026-12-22): its variants go with it, the endpoints that send it move too when
 * chosen (they find an object in their own System), and a name already on that System is refused.
 */
import { expect } from 'chai';
import { ObjectController, type ObjectPorts } from '../../../screens/object/object.controller';
import type { ScreenSession } from '../../../screens/screen-session';
import type { DbmnModalSpec } from '../../../screens/modal.types';
import type { BusinessObject } from '../../../data-loading/business-objects';
import type { APIEndpointConfig } from '../../../data-loading/zod-schemas';

const now = '2026-12-22T00:00:00.000Z';
const order = (systemId: string, id = 'o1', name = 'Order'): BusinessObject => ({
    id, name, systemId, createdAt: now, updatedAt: now,
    variants: [{ id: 'v1', name: 'Standard', body: '{"OrderId":"1"}', tags: [] }, { id: 'v2', name: 'Rush', body: '{"OrderId":"2"}', tags: [] }]
} as BusinessObject);
const endpoint = (id: string, systemId: string, body = '"{{object: Order}}"'): APIEndpointConfig => ({ id, name: id, method: 'POST', path: '/order', systemId, body } as APIEndpointConfig);

function setup(objects: BusinessObject[], endpoints: APIEndpointConfig[], answer: { actionId: string; fields?: Record<string, unknown> }) {
    const modals: DbmnModalSpec[] = [];
    const toasts: string[] = [];
    const session = { post: () => undefined, showModal: async (spec: DbmnModalSpec) => { modals.push(spec); return answer; } } as unknown as ScreenSession;
    const ports: ObjectPorts = {
        objects: {
            getObject: async id => objects.find(o => o.id === id),
            getAllObjects: async () => objects,
            updateObject: async (id, updates) => { const i = objects.findIndex(o => o.id === id); objects[i] = { ...objects[i], ...updates } as BusinessObject; return objects[i]; },
            onObjectsChanged: () => ({ dispose() { /* none */ } })
        },
        systems: {
            getSystem: async id => [{ id: 'wrong', name: 'Other' }, { id: 'warehouse', name: 'Warehouse' }].find(s => s.id === id),
            getAllSystems: async () => [{ id: 'wrong', name: 'Other' }, { id: 'warehouse', name: 'Warehouse' }]
        },
        endpoints: {
            getAllEndpoints: async () => endpoints,
            updateEndpoints: async changes => {
                for (const c of changes) { const i = endpoints.findIndex(e => e.id === c.id); endpoints[i] = { ...endpoints[i], ...c.updates }; }
                return { updated: [], skipped: [] };
            }
        },
        toast: { info: m => toasts.push(m), warn: m => toasts.push(m), error: m => toasts.push(m) }
    };
    return { controller: new ObjectController(session, ports, { id: 'o1' }), modals, toasts };
}

describe('Object: change its System', () => {
    it('moves the object with its variants, and the endpoints that send it when chosen', async () => {
        const objects = [order('wrong')];
        const endpoints = [endpoint('send-order', 'wrong'), endpoint('unrelated', 'wrong', '{"x":1}')];
        const { controller, modals, toasts } = setup(objects, endpoints, { actionId: 'move', fields: { endpoints: 'move' } });
        await controller.handleMessage({ type: 'object.changeSystem', systemId: 'warehouse' });
        expect(modals[0].title).to.equal('Move Order to Warehouse?');
        expect(objects[0].systemId).to.equal('warehouse');
        expect(objects[0].variants.map(v => v.name)).to.deep.equal(['Standard', 'Rush']);
        expect(endpoints.map(e => e.systemId)).to.deep.equal(['warehouse', 'wrong']);
        expect(toasts).to.deep.equal(['Order is on Warehouse, with the endpoint that sends it.']);
    });

    it('leaves the endpoints where they are when asked', async () => {
        const objects = [order('wrong')];
        const endpoints = [endpoint('send-order', 'wrong')];
        const { controller } = setup(objects, endpoints, { actionId: 'move', fields: { endpoints: 'stay' } });
        await controller.handleMessage({ type: 'object.changeSystem', systemId: 'warehouse' });
        expect(objects[0].systemId).to.equal('warehouse');
        expect(endpoints[0].systemId).to.equal('wrong');
    });

    it('changes nothing on Cancel, with unsaved edits, or when that System has an object of its name', async () => {
        const a = setup([order('wrong')], [endpoint('e', 'wrong')], { actionId: 'cancel' });
        await a.controller.handleMessage({ type: 'object.changeSystem', systemId: 'warehouse' });
        const dirty = setup([order('wrong')], [], { actionId: 'move' });
        await dirty.controller.handleMessage({ type: 'object.changeSystem', systemId: 'warehouse', dirty: true });
        expect(dirty.modals).to.have.length(0);
        expect(dirty.toasts[0]).to.match(/Save the object first/);
        const clashObjects = [order('wrong'), order('warehouse', 'o2')];
        const clash = setup(clashObjects, [], { actionId: 'move' });
        await clash.controller.handleMessage({ type: 'object.changeSystem', systemId: 'warehouse' });
        expect(clashObjects[0].systemId).to.equal('wrong');
        expect(clash.modals).to.have.length(0);
        expect(clash.toasts).to.deep.equal(['Warehouse already has an object called Order.']);
    });
});
