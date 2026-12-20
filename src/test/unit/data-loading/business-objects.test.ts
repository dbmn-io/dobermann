// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { expect } from 'chai';
import { createDefaultDataLoadingConfig, type APIEndpointConfig } from '../../../data-loading/zod-schemas';
import {
    BusinessObjectSchema, objectsPlaced, objectSlot, placeObjects, findObject, objectOf, objectVariant, runOfObject, runChoices, runOf, missingObjectsMessage,
    type BusinessObject
} from '../../../data-loading/business-objects';
import { returnsSuggestion, returnedBy } from '../../../data-loading/business-objects';

const po: BusinessObject = {
    id: 'o1', name: 'Purchase order', systemId: 'erp',
    variants: [
        { id: 'v1', name: 'Create PO', body: '{\n  "PurchaseOrderId": "{{po}}",\n  "Lines": []\n}' },
        { id: 'v2', name: 'All inners', body: '{\n  "PurchaseOrderId": "{{po}}",\n  "Inner": true\n}', tags: ['sscc receiving'] }
    ]
};
const asn: BusinessObject = { id: 'o2', name: 'ASN', systemId: 'erp', variants: [{ id: 'a1', name: 'SSCC ASN', body: '{"AsnId":"{{asn}}"}' }] };

function ep(body: string, over: Partial<APIEndpointConfig> = {}): APIEndpointConfig {
    return { id: 'e1', name: 'Save PO', path: '/po/save', method: 'POST', queryParams: {}, headers: {}, systemId: 'erp', body, ...over } as APIEndpointConfig;
}

describe('business objects (dobermann#74)', () => {
    it('a valid object: a System, a name, at least one variant with a JSON body', () => {
        expect(BusinessObjectSchema.safeParse(po).success).to.equal(true);
        expect(BusinessObjectSchema.safeParse({ ...po, systemId: '' }).success).to.equal(false);
        expect(BusinessObjectSchema.safeParse({ ...po, variants: [] }).success).to.equal(false);
        expect(BusinessObjectSchema.safeParse({ ...po, variants: [{ id: 'x', name: 'x', body: '{ not json' }] }).success).to.equal(false);
        expect(BusinessObjectSchema.safeParse({ ...po, variants: [{ id: 'x', name: 'x', body: '{\n // a note\n "a": 1\n}' }] }).success).to.equal(true);
    });

    it('finds the objects a body places, each once, whatever the spacing and case', () => {
        expect(objectsPlaced('"{{object: Purchase order}}"')).to.deep.equal(['Purchase order']);
        expect(objectsPlaced('{"Data":["{{ object:Purchase order }}"],"x":"{{object: purchase order}}","y":"{{object: ASN}}"}'))
            .to.deep.equal(['Purchase order', 'ASN']);
        expect(objectsPlaced('{"a":"{{po}}"}')).to.deep.equal([]);
        expect(objectsPlaced(undefined)).to.deep.equal([]);
        expect(objectSlot(' ASN ')).to.equal('"{{object: ASN}}"');
    });

    it('places a body in the slot, its later lines indented as the slot\'s line', () => {
        const { text, missing } = placeObjects('{\n  "Data": [\n    "{{object: Purchase order}}"\n  ]\n}', () => '{\n  "a": 1\n}');
        expect(missing).to.deep.equal([]);
        expect(text).to.equal('{\n  "Data": [\n    {\n      "a": 1\n    }\n  ]\n}');
        expect(JSON.parse(text)).to.deep.equal({ Data: [{ a: 1 }] });
    });

    it('leaves a slot whose object is unknown, and says which', () => {
        const { text, missing } = placeObjects('{"a":"{{object: Nothing}}"}', () => undefined);
        expect(text).to.equal('{"a":"{{object: Nothing}}"}');
        expect(missing).to.deep.equal(['Nothing']);
    });

    it('finds an object in the endpoint\'s System, by name', () => {
        const other = { ...po, id: 'o9', systemId: 'wms' };
        expect(findObject([other, po], 'purchase order', 'erp')).to.equal(po);
        expect(findObject([other], 'Purchase order', 'erp')).to.equal(undefined);
        expect(findObject([other], 'Purchase order')).to.equal(other);
        expect(objectOf(ep('"{{object: Purchase order}}"'), [asn, po])).to.equal(po);
        expect(objectOf(ep('{"a":1}'), [po])).to.equal(undefined);
        expect(objectVariant(po, 'v2').name).to.equal('All inners');
        expect(objectVariant(po, 'nope').name).to.equal('Create PO');
    });

    it('a run sends the variant picked, named "Endpoint · Variant"; the default as the endpoint', () => {
        const save = ep('"{{object: Purchase order}}"');
        const def = runOfObject(save, [po]);
        expect(def.endpoint.name).to.equal('Save PO');
        expect(JSON.parse(def.endpoint.body!)).to.deep.equal({ PurchaseOrderId: '{{po}}', Lines: [] });
        const inners = runOfObject(save, [po], 'v2');
        expect(inners.endpoint.name).to.equal('Save PO · All inners');
        expect(JSON.parse(inners.endpoint.body!).Inner).to.equal(true);
        expect(save.body).to.equal('"{{object: Purchase order}}"');   // the endpoint itself unchanged
    });

    it('an envelope keeps its own fields; a list of the object repeats as any array element does', () => {
        const bulk = ep('{\n  "Data": [\n    "{{object: Purchase order}}"\n  ]\n}', { name: 'Bulk PO' });
        const run = runOfObject(bulk, [po], 'v2').endpoint;
        expect(JSON.parse(run.body!)).to.deep.equal({ Data: [{ PurchaseOrderId: '{{po}}', Inner: true }] });
        const queue = ep('{\n  "MessageType": "PO",\n  "data:BASE64": "{{object: Purchase order}}"\n}', { name: 'PO queue' });
        expect(JSON.parse(runOfObject(queue, [po]).endpoint.body!)['data:BASE64'].PurchaseOrderId).to.equal('{{po}}');
    });

    it('a second object in the same body gets its default; with comments, the variant\'s commented body', () => {
        const both = ep('{"po":"{{object: Purchase order}}","asn":"{{object: ASN}}"}', { bodyWithComments: '{\n// both\n"po":"{{object: Purchase order}}"}' });
        const withNote = { ...po, variants: [po.variants[0], { ...po.variants[1], bodyWithComments: '{\n// inner packs\n"Inner": true}' }] };
        const run = runOfObject(both, [withNote, asn], 'v2').endpoint;
        expect(JSON.parse(run.body!)).to.deep.equal({ po: { PurchaseOrderId: '{{po}}', Inner: true }, asn: { AsnId: '{{asn}}' } });
        expect(run.bodyWithComments).to.contain('// inner packs');
    });

    it('Run Batch\'s template is placed too; an endpoint with no object is untouched; an unknown object is reported', () => {
        const dlc = { ...createDefaultDataLoadingConfig(), jsonTemplate: '{"Data":["{{object: Purchase order}}"]}' };
        const run = runOfObject(ep(dlc.jsonTemplate, { dataLoadingConfig: dlc }), [po], 'v2').endpoint;
        expect(JSON.parse(run.dataLoadingConfig!.jsonTemplate!).Data[0].Inner).to.equal(true);
        const plain = ep('{"a":"{{a}}"}');
        expect(runOfObject(plain, [po]).endpoint).to.equal(plain);
        expect(runOfObject(ep('"{{object: Invoice}}"'), [po]).missing).to.deep.equal(['Invoice']);
    });

    describe('runs (runChoices, runOf)', () => {
        it('an endpoint that sends no object has nothing to pick, and runs as it is', () => {
            const plain = ep('{"q":"{{a}}"}');
            expect(runChoices(plain, [po]).items).to.deep.equal([]);
            expect(runOf(plain, [po]).endpoint).to.equal(plain);
        });

        it('an endpoint that sends an object picks from the object\'s variants', () => {
            const choices = runChoices(ep('{"Data":["{{object: Purchase order}}"]}'), [po, asn]);
            expect(choices.object).to.deep.equal({ id: 'o1', name: 'Purchase order' });
            expect(choices.items.map(i => i.name)).to.deep.equal(['Create PO', 'All inners']);
            expect(choices.items[1].tags).to.deep.equal(['sscc receiving']);
        });

        it('runs the object\'s variant in the envelope, named for History', () => {
            const run = runOf(ep('{"Data":["{{object: Purchase order}}"]}'), [po], 'v2');
            expect(run.missing).to.deep.equal([]);
            expect(JSON.parse(run.endpoint.body || '')).to.deep.equal({ Data: [{ PurchaseOrderId: '{{po}}', Inner: true }] });
            expect(run.endpoint.name).to.equal('Save PO · All inners');
            // (what it sent, kept with the run for the Console and History)
            expect((run.endpoint as { sentObject?: unknown }).sentObject).to.deep.equal({ objectId: po.id, objectName: 'Purchase order', variantId: 'v2', variantName: 'All inners' });
        });

        it('an object its System does not have is named, and the run cannot go', () => {
            const run = runOf(ep('"{{object: Purchase order}}"', { systemId: 'other' }), [po]);
            expect(run.missing).to.deep.equal(['Purchase order']);
            expect(missingObjectsMessage(run.missing)).to.contain('"Purchase order"');
        });
    });
});

describe('A GET that returns an object (dobermann#74)', () => {
    const po: BusinessObject = { id: 'po', name: 'Purchase order', systemId: 's', variants: [{ id: 'd', name: 'Default', tags: [], body: '{"Sku":"{{sku}}"}' }] } as BusinessObject;
    const asn: BusinessObject = { id: 'asn', name: 'ASN', systemId: 's', variants: [{ id: 'a', name: 'Default', tags: [], body: '{"Id":"{{id}}"}' }] } as BusinessObject;
    const save = { id: 'save', name: 'Save PO', path: '/api/purchaseOrder/save', body: '"{{object: Purchase order}}"', systemId: 's' };
    const search = { id: 'search', method: 'GET', path: '/api/purchaseOrder/search?size=10', systemId: 's' };

    it('its path names the same resource as an endpoint of the System that sends one object: that object, and by which', () => {
        expect(returnsSuggestion(search, [save], [po])).to.deep.equal({ object: { id: 'po', name: 'Purchase order' }, via: 'Save PO' });
    });
    it('nothing once you have said yes or no, for another method, another System, another resource, or two objects', () => {
        expect(returnsSuggestion({ ...search, returnsObjectId: 'po' }, [save], [po])).to.equal(null);
        expect(returnsSuggestion({ ...search, returnsObjectId: '' }, [save], [po])).to.equal(null);
        expect(returnsSuggestion({ ...search, method: 'POST' }, [save], [po])).to.equal(null);
        expect(returnsSuggestion({ ...search, systemId: 'other' }, [save], [po])).to.equal(null);
        expect(returnsSuggestion({ ...search, path: '/api/asn/search' }, [save], [po])).to.equal(null);
        const both = { ...save, id: 'b', name: 'Bulk', body: '{"a":"{{object: Purchase order}}","b":"{{object: ASN}}"}' };
        expect(returnsSuggestion(search, [both], [po, asn])).to.equal(null);
    });
    it('Returned by: the GETs marked as returning it, by name', () => {
        const eps = [{ name: 'Z search', returnsObjectId: 'po' }, { name: 'A search', returnsObjectId: 'po' }, { name: 'Other', returnsObjectId: '' }];
        expect(returnedBy(po, eps).map(e => e.name)).to.deep.equal(['A search', 'Z search']);
    });
});
