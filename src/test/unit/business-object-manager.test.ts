// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { expect } from 'chai';
import { BusinessObjectManager } from '../../businessObjectManager';
import type { StoreContext } from '../../platform/interfaces/store-context.interface';

function store(): StoreContext {
    const data = new Map<string, unknown>();
    return {
        globalState: {
            get: <T>(key: string, fallback?: T) => (data.has(key) ? data.get(key) as T : fallback as T),
            update: async (key: string, value: unknown) => { data.set(key, JSON.parse(JSON.stringify(value))); }
        },
        secrets: { get: async () => undefined, store: async () => undefined, delete: async () => undefined }
    } as unknown as StoreContext;
}

describe('BusinessObjectManager (dobermann#74)', () => {
    it('adds, reads, updates and deletes an object, and says when they change', async () => {
        const objects = new BusinessObjectManager(store());
        let changes = 0;
        objects.onObjectsChanged(() => { changes++; });
        const po = await objects.addObject({ name: ' Purchase order ', systemId: 'erp', body: '{"PurchaseOrderId":"{{po}}"}' });
        expect(po.name).to.equal('Purchase order');
        expect(po.variants.map(v => v.name)).to.deep.equal(['Default']);
        expect((await objects.getObject(po.id))?.variants[0].body).to.equal('{"PurchaseOrderId":"{{po}}"}');
        const updated = await objects.updateObject(po.id, { variants: [...po.variants, { id: 'v2', name: 'All inners', body: '{"Inner":true}', tags: ['sscc'] }] });
        expect(updated.variants).to.have.length(2);
        // its name is fixed: endpoints place it by name (James, 2026-12-20)
        const tried = await objects.updateObject(po.id, { name: 'PO', systemId: 'other' } as unknown as Parameters<typeof objects.updateObject>[1]);
        // (the name is fixed: endpoints place it by name; the System can change, 2026-12-22)
        expect([tried.name, tried.systemId]).to.deep.equal(['Purchase order', 'other']);
        expect(await objects.deleteObject(po.id)).to.equal(true);
        expect(await objects.getAllObjects()).to.deep.equal([]);
        expect(changes).to.equal(4);
    });

    it('refuses a second object of the same name in one System; another System may have one', async () => {
        const objects = new BusinessObjectManager(store());
        await objects.addObject({ name: 'ASN', systemId: 'erp' });
        let refused = '';
        try { await objects.addObject({ name: 'asn', systemId: 'erp' }); } catch (e) { refused = (e as Error).message; }
        expect(refused).to.contain('already has an object called ASN');
        await objects.addObject({ name: 'ASN', systemId: 'wms' });
        expect(await objects.getAllObjects()).to.have.length(2);
    });

    it('refuses an object with no System, or a variant whose body is not JSON', async () => {
        const objects = new BusinessObjectManager(store());
        let errors = 0;
        try { await objects.addObject({ name: 'X', systemId: '' }); } catch { errors++; }
        try { await objects.addObject({ name: 'Y', systemId: 'erp', body: '{ not json' }); } catch { errors++; }
        expect(errors).to.equal(2);
    });
});
