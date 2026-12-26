// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The store's change signal for the object page's own save is not news: it must not draw the page again, which closed
 * a variant menu opened just after Saved (the signal can come after the save has finished). A change made elsewhere is.
 */
import { expect } from 'chai';
import { ObjectController, type ObjectPorts } from '../../../screens/object/object.controller';
import type { ScreenSession } from '../../../screens/screen-session';
import type { BusinessObject } from '../../../data-loading/business-objects';

const now = '2026-12-24T00:00:00.000Z';
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

function setup() {
    const posted: Array<{ type: string }> = [];
    const objects: BusinessObject[] = [{ id: 'o1', name: 'Order', systemId: 'wms', createdAt: now, updatedAt: now,
        variants: [{ id: 'v1', name: 'Create PO', body: '{"PO":"1"}', tags: [] }] } as BusinessObject];
    let changed: () => void = () => undefined;
    const ports = {
        objects: {
            getObject: async (id: string) => objects.find(o => o.id === id),
            getAllObjects: async () => objects,
            updateObject: async (id: string, updates: Partial<BusinessObject>) => {
                const i = objects.findIndex(o => o.id === id);
                objects[i] = { ...objects[i], ...updates, updatedAt: '2026-12-24T01:00:00.000Z' } as BusinessObject;
                return objects[i];
            },
            onObjectsChanged: (fire: () => void) => { changed = fire; return { dispose() { /* none */ } }; }
        },
        systems: { getSystem: async () => ({ id: 'wms', name: 'WMS' }) },
        endpoints: { getAllEndpoints: async () => [] },
        toast: { info: () => undefined, warn: () => undefined, error: () => undefined }
    } as unknown as ObjectPorts;
    const session = { post: (m: { type: string }) => posted.push(m) } as unknown as ScreenSession;
    return { controller: new ObjectController(session, ports, { id: 'o1' }), posted, objects, change: async () => { changed(); await tick(); await tick(); } };
}

describe('Object page: its own save is not news', () => {
    it('a change signal after object.saved draws nothing again', async () => {
        const s = setup();
        await s.controller.handleMessage({ type: 'object.ready' });
        await s.controller.handleMessage({ type: 'object.save', object: { variants: [{ id: 'v1', name: 'Create PO', body: '{"PO":"2"}', tags: [] }] }, seq: 1 });
        expect(s.posted.map(m => m.type)).to.include('object.saved');
        const loads = s.posted.filter(m => m.type === 'object.load').length;
        await s.change();   // the store's echo of that save, after it finished
        expect(s.posted.filter(m => m.type === 'object.load').length).to.equal(loads);
    });

    it('the echo with its keys in another order (as the account sends it back) draws nothing again', async () => {
        const s = setup();
        await s.controller.handleMessage({ type: 'object.ready' });
        await s.controller.handleMessage({ type: 'object.save', object: { variants: [{ id: 'v1', name: 'Create PO', body: '{"PO":"2"}', tags: [] }] }, seq: 1 });
        const loads = s.posted.filter(m => m.type === 'object.load').length;
        const o = s.objects[0] as unknown as Record<string, unknown>;
        s.objects[0] = Object.fromEntries(Object.keys(o).reverse().map(k => [k, o[k]])) as unknown as BusinessObject;
        await s.change();
        expect(s.posted.filter(m => m.type === 'object.load').length).to.equal(loads);
    });

    it('a change made elsewhere is still shown', async () => {
        const s = setup();
        await s.controller.handleMessage({ type: 'object.ready' });
        const loads = s.posted.filter(m => m.type === 'object.load').length;
        s.objects[0] = { ...s.objects[0], description: 'changed in another tab' } as BusinessObject;
        await s.change();
        expect(s.posted.filter(m => m.type === 'object.load').length).to.equal(loads + 1);
    });
});
