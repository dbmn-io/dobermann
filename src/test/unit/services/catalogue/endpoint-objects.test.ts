// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { expect } from 'chai';
import { endpointObjectNames, objectPath } from '../../../../services/catalogue/endpoint-objects';

// The Hub's Endpoints list, grouped by tag: an endpoint with no tag goes under the object its path names
const names = (...paths: string[]) => Object.values(endpointObjectNames(paths.map((path, i) => ({ id: 'e' + i, path }))));

describe('The object an endpoint\'s path names', () => {
    it('is the same for an object, its search, its save and one of them by key', () => {
        expect(names('/api/purchaseOrder', '/api/purchaseOrder/save', '/api/purchaseOrder/search?size=50', '/api/purchaseOrder/{{pk}}', '/api/purchaseOrder/123123'))
            .to.deep.equal(['Purchase order', 'Purchase order', 'Purchase order', 'Purchase order', 'Purchase order']);
    });

    it('stops at the first variable or id, skipping the ones a path starts with', () => {
        expect(objectPath('/inventory/{{pk}}/lines')).to.deep.equal(['inventory']);
        expect(objectPath('https://host.example/orders/123/lines?x=1')).to.deep.equal(['orders']);
        expect(names('/{{ENV:region}}/purchaseOrders', '/sorting/x/lpnCurrentStatus/{PK}')).to.deep.equal(['Purchase orders', 'Lpn current status']);
    });

    it('…/api/<component>/<object>/…: the object, whatever follows it', () => {
        expect(names(
            '/dcinventory/api/dcinventory/inventory/absoluteAdjustInventory',
            '/dcinventory/api/dcinventory/location/{{pk}}',
            '/dcinventory/api/dcinventory/location/bulkImport',
            '/sorting/api/stagingLocationAssignment/dedicatedBy/search',
            '/sorting/api/stagingLocationAssignment/dedicatedBy/{{pk}}',
            '/receiving/api/receiving/asn'
        )).to.deep.equal(['Inventory', 'Location', 'Location', 'Dedicated by', 'Dedicated by', 'Asn']);
        // no component after api: the action is not the object
        expect(names('/api/purchaseOrder/save', '/pix/api/async/outbound/send')).to.deep.equal(['Purchase order', 'Outbound']);
    });

    it('drops action words at the end, a camel-case one by its first word', () => {
        expect(names('/orders/search', '/location/bulkImport', '/shipments/close', '/reference/trading-partners')).to.deep.equal(['Orders', 'Location', 'Shipments', 'Trading partners']);
    });

    it('a path that carries on from another endpoint\'s object belongs to that object', () => {
        expect(names('/dcinventory/dc/inventory', '/dcinventory/dc/inventory/search', '/dcinventory/dc/inventory/black', '/dcinventory/dc/inventory/black/deep'))
            .to.deep.equal(['Inventory', 'Inventory', 'Inventory', 'Inventory']);
        // …but nothing gathers under a part that is no object (api, v1), and siblings stay apart
        expect(names('/api', '/api/carriers', '/reference/carriers', '/reference/products')).to.deep.equal(['Api', 'Carriers', 'Carriers', 'Products']);
    });

    it('a path that names nothing has no object', () => {
        expect(names('', '/{{anything}}')).to.deep.equal(['', '']);
    });
});
