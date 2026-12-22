// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { expect } from 'chai';
import { fileFit, objectRunMenu, pickSender, variantFields } from '../../../data-loading/object-run-menu';
import type { BusinessObject } from '../../../data-loading/business-objects';
import type { APIEndpointConfig } from '../../../data-loading/zod-schemas';

const PO: BusinessObject = { id: 'po', name: 'Purchase order', systemId: 'rcv', variants: [
    { id: 'inners', name: 'All inners', tags: ['sscc'], body: '{"Id":"{{PurchaseOrderId}}","Inner":"{{InnerQty:number}}","Org":"{{ENV:org}}"}' },
    { id: 'eaches', name: 'Eaches', tags: [], body: '{"Id":"{{PurchaseOrderId}}","Each":"{{EachQty}}"}' }] };
const ASN: BusinessObject = { id: 'asn', name: 'ASN', systemId: 'rcv', variants: [{ id: 'a1', name: 'Basic', tags: [], body: '{"Asn":"{{AsnId}}"}' }] };
const LONELY: BusinessObject = { id: 'l', name: 'Lonely', systemId: 'rcv', variants: [{ id: 'l1', name: 'x', tags: [], body: '{}' }] };
const OTHER: BusinessObject = { id: 'o', name: 'Order', systemId: 'oms', variants: [{ id: 'o1', name: 'x', tags: [], body: '{}' }] };
const ep = (id: string, name: string, body: string, systemId = 'rcv'): APIEndpointConfig => ({ id, name, method: 'POST', path: `/${id}`, body, systemId } as APIEndpointConfig);

describe('Object run menu (dobermann#74)', () => {
    const save = ep('save', 'Save PO', '"{{object: Purchase order}}"');
    const bulk = ep('bulk', 'PO bulk import', '{"Data":["{{object: purchase order}}"]}');
    const asnSave = ep('asn', 'Save ASN', '"{{object: ASN}}"');
    const plain = ep('plain', 'Close PO', '{"Id":"{{Id}}"}');
    const all = [save, bulk, asnSave, plain, ep('oms', 'Save order', '"{{object: Order}}"', 'oms')];

    it('lists the System\'s objects something sends, with their variants\' fields and their senders', () => {
        const menu = objectRunMenu(save, all, [PO, ASN, LONELY, OTHER], 'eaches');
        expect(menu.objectId).to.equal('po');
        expect(menu.variantId).to.equal('eaches');
        expect(menu.objects.map(o => o.name)).to.deep.equal(['ASN', 'Purchase order']);
        const po = menu.objects.find(o => o.id === 'po')!;
        expect(po.senders.map(s => s.name)).to.deep.equal(['PO bulk import', 'Save PO']);
        expect(po.variants[0].fields).to.deep.equal(['PurchaseOrderId', 'InnerQty']);
    });

    it('an endpoint that sends no object has no menu', () => {
        expect(objectRunMenu(plain, all, [PO]).objects).to.deep.equal([]);
    });

    it('the variant it starts on is the endpoint\'s own when none is asked for', () => {
        expect(objectRunMenu({ ...save, objectVariantId: 'eaches' }, all, [PO]).variantId).to.equal('eaches');
        expect(objectRunMenu(save, all, [PO]).variantId).to.equal('inners');
    });

    it('fit: the fields a file\'s columns fill, matched as Map matches (case and punctuation ignored)', () => {
        expect(variantFields('{"a":"{{Item_Id}}","b":"{{A8:uuid}}"}')).to.deep.equal(['Item_Id']);
        expect(fileFit(['purchase order id', 'Inner-Qty', 'Other'], ['PurchaseOrderId', 'InnerQty', 'QtyUom']))
            .to.deep.equal({ have: 2, of: 3, missing: ['QtyUom'] });
    });
});

describe('pickSender (dobermann#74)', () => {
    const one = { id: 'one', name: 'Save ASN', method: 'POST', path: '/asn/save', body: '"{{object: ASN}}"', systemId: 'rcv' } as APIEndpointConfig;
    const many = { id: 'many', name: 'ASN bulk', method: 'POST', path: '/asn/bulk', body: '{"Data":["{{object: ASN}}"]}', systemId: 'rcv' } as APIEndpointConfig;
    it('goes by the sender most like the current endpoint: a list for a list', () => {
        expect(pickSender({ method: 'POST', body: '{"Data":["{{object: Purchase order}}"]}' }, ASN, [one, many])).to.equal('many');
        expect(pickSender({ method: 'POST', body: '"{{object: Purchase order}}"' }, ASN, [one, many])).to.equal('one');
        expect(pickSender({ method: 'POST', body: '' }, LONELY, [one, many])).to.equal(undefined);
    });
});
