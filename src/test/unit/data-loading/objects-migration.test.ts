// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * dobermann#74: moving endpoints to business objects. A suggestion per System, and nothing sent changes.
 */
import { expect } from 'chai';
import { applyFold, applyMigration, cutDocument, documentPath, foldGroups, humanName, objectPathAt, objectifyCandidates, objectifyStart, pathEntity, planMigration, planObjectify, sendsTheSame, similarObjects, spansOf, suggestSystems } from '../../../data-loading/objects-migration';
import type { BusinessObject } from '../../../data-loading/business-objects';
import type { APIEndpointConfig } from '../../../data-loading/zod-schemas';

const ep = (id: string, name: string, path: string, body: string, extra: Partial<APIEndpointConfig> = {}): APIEndpointConfig =>
    ({ id, name, method: 'POST', path, headers: {}, queryParams: {}, body, systemId: 'wms', ...extra } as APIEndpointConfig);

const PO = (id: string, extra = '') => `{
  "PurchaseOrderId": "${id}",
  "Vendor": "{{vendor}}"${extra}
}`;

describe('Moving endpoints to business objects (dobermann#74)', () => {
    it('finds the document inside the wrapper it is sent in', () => {
        const path = (t: string) => documentPath(spansOf(t)!);
        expect(path('{"PurchaseOrderId":"1"}')).to.deep.equal([]);
        expect(path('{"Data":[{"PurchaseOrderId":"1"}]}')).to.deep.equal(['Data', 0]);
        expect(path('[{"PurchaseOrderId":"1"}]')).to.deep.equal([0]);
        expect(path('{"StopOnFirstError":true,"Data":[{"A":"1"}]}')).to.deep.equal(['Data', 0]);
        expect(path('{"messages":[{"attributes":{"t":"x"},"data:BASE64":{"A":"1"}}]}')).to.deep.equal(['messages', 0, 'data:BASE64']);
        // (a document with one line in a list is the document, not a wrapper)
        expect(path('{"OrderId":"1","Lines":[{"Item":"a"}]}')).to.deep.equal([]);
    });

    it('cuts it out as written, comments and all, so placing it back gives the same text', () => {
        const text = '{\n  // the list\n  "Data": [\n    {\n      "A": "{{a}}", // a\n      "B": 1\n    }\n  ]\n}';
        const cut = cutDocument(text, ['Data', 0], 'Thing')!;
        expect(cut.wrapper).to.equal('{\n  // the list\n  "Data": [\n    "{{object: Thing}}"\n  ]\n}');
        expect(cut.document).to.equal('{\n  "A": "{{a}}", // a\n  "B": 1\n}');
    });

    it('names a kind from its path and its id field', () => {
        expect(pathEntity('/receiving/api/receiving/purchaseOrder/save')).to.equal('purchaseOrder');
        expect(pathEntity('/item-master/api/item-master/itemFacility/quickSearch')).to.equal('itemFacility');
        expect(pathEntity('/pix/api/async/outbound/send?messageType=PIX_XIN_Receipt')).to.equal('PIX_XIN_Receipt');
        expect(humanName('purchaseOrder')).to.equal('Purchase order');
        expect(humanName('ORIGINAL_ORDER')).to.equal('Original order');
    });

    it('suggests one object per kind, a variant per different document, and leaves what it can\'t move with why', () => {
        const endpoints = [
            ep('e1', 'Create PO', '/receiving/api/receiving/purchaseOrder/save', PO('{{po}}'), { tags: ['sscc'] }),
            ep('e2', 'PO all inners', '/receiving/api/receiving/purchaseOrder/save', PO('{{po}}', ',\n  "Inner": true')),
            ep('e3', 'PO bulk', '/receiving/api/receiving/purchaseOrder/bulkimport', `{\n  "Data": [\n    ${PO('{{po}}').split('\n').join('\n    ')}\n  ]\n}`),
            ep('e4', 'Search', '/x/search', '', { method: 'GET' }),
            ep('e5', 'No system', '/a/b', '{"A":"1"}', { systemId: undefined }),
            ep('e6', 'One of a kind', '/asn/save', '{"AsnId":"1"}')
        ];
        const plan = planMigration(endpoints, []);
        expect(plan.objects.map(o => o.name)).to.deep.equal(['Purchase order']);
        const po = plan.objects[0];
        // e3's document is e1's: one variant, sent by both
        expect(po.variants.map(v => [v.name, v.endpointIds])).to.deep.equal([['Create PO', ['e1', 'e3']], ['PO all inners', ['e2']]]);
        expect(po.variants[0].tags).to.deep.equal(['sscc']);
        expect(plan.left.map(l => l.id).sort()).to.deep.equal(['e4', 'e5', 'e6']);
        expect(plan.endpoints.find(p => p.id === 'e3')!.body).to.equal('{\n  "Data": [\n    "{{object: Purchase order}}"\n  ]\n}');

        const after = applyMigration(plan, endpoints, []);
        for (const p of plan.endpoints) {
            const before = endpoints.find(e => e.id === p.id)!;
            expect(sendsTheSame(before, after.endpoints.find(e => e.id === p.id)!, after.objects), p.name).to.equal(true);
        }
        // each keeps the variant it sends
        expect(after.endpoints.find(e => e.id === 'e2')!.objectVariantId).to.equal(po.variants[1].id);
        // nothing else touched
        expect(after.endpoints.find(e => e.id === 'e6')).to.equal(endpoints.find(e => e.id === 'e6'));
    });

    it('adds to an object the System already has, and only the objects kept', () => {
        const existing: BusinessObject = { id: 'o1', name: 'Purchase order', systemId: 'wms', variants: [{ id: 'v1', name: 'Default', body: PO('{{po}}') }] };
        const endpoints = [
            ep('e1', 'Create PO', '/receiving/api/receiving/purchaseOrder/save', PO('{{po}}')),
            ep('e2', 'Unclose PO', '/receiving/api/receiving/purchaseOrder/save', PO('{{po}}', ',\n  "Closed": false'))
        ];
        const plan = planMigration(endpoints, [existing]);
        expect(plan.objects).to.have.length(1);
        expect(plan.objects[0]).to.include({ id: 'o1', existing: true });
        // e1 sends the Default it already has; Unclose PO is new
        expect(plan.objects[0].variants.map(v => v.name)).to.deep.equal(['Default', 'Unclose PO']);
        const after = applyMigration(plan, endpoints, [existing]);
        expect(after.objects).to.have.length(1);
        expect(after.objects[0].variants.map(v => v.name)).to.deep.equal(['Default', 'Unclose PO']);
        const none = applyMigration(plan, endpoints, [existing], new Set());
        expect(none.endpoints).to.deep.equal(endpoints);
        expect(none.objects).to.deep.equal([existing]);
    });

    it('folds endpoints that now differ only in the variant they send; not ones with other headers', () => {
        const endpoints = [
            ep('e1', 'Create PO', '/po/save', PO('1')),
            ep('e2', 'Unclose PO', '/po/save', PO('2'), { tags: ['undo'] }),
            ep('e3', 'PO other header', '/po/save', PO('3'), { headers: { X: '1' } }),
            // (a URL differing only in its capitals is another URL)
            ep('e4', 'PO capitals', '/PO/save', PO('4'))
        ];
        const plan = planMigration(endpoints, []);
        const after = applyMigration(plan, endpoints, []);
        const groups = foldGroups(after.endpoints);
        expect(groups).to.deep.equal([{ keep: { id: 'e1', name: 'Create PO' }, remove: [{ id: 'e2', name: 'Unclose PO' }] }]);
        const folded = applyFold(after.endpoints, groups);
        expect(folded.map(e => e.id)).to.deep.equal(['e1', 'e3', 'e4']);
        expect(folded[0].tags).to.deep.equal(['undo']);
    });

    it('suggests a System for an endpoint with none, from the same URL or service elsewhere', () => {
        const endpoints = [
            ep('a', 'A', '/receiving/api/asn', '{}', { systemId: 'wms' }),
            ep('b', 'B', '/receiving/api/asn', '{}', { systemId: undefined }),
            ep('c', 'C', '/receiving/api/other', '{}', { systemId: undefined }),
            ep('d', 'D', '/x/y', '{}', { systemId: 'one' }),
            ep('e', 'E', '/x/y', '{}', { systemId: 'two' }),
            ep('f', 'F', '/x/y', '{}', { systemId: undefined })
        ];
        const s = suggestSystems(endpoints);
        expect(s.get('b')).to.deep.equal({ systemId: 'wms', candidates: ['wms'] });
        expect(s.get('c')).to.deep.equal({ systemId: 'wms', candidates: ['wms'] });
        expect(s.get('f')).to.deep.equal({ candidates: ['one', 'two'] });
    });

    it('Make an object: finds the object around the cursor, and the System\'s objects most like it', () => {
        const text = '{\n  "Data": [\n    {\n      "PurchaseOrderId": "{{po}}",\n      "Vendor": "x"\n    }\n  ]\n}';
        expect(objectPathAt(text, text.indexOf('Vendor'))).to.deep.equal(['Data', 0]);
        expect(objectPathAt(text, 1)).to.deep.equal([]);
        expect(objectPathAt('not json', 2)).to.equal(undefined);
        const objects: BusinessObject[] = [
            { id: 'a', name: 'Purchase order', systemId: 'wms', variants: [{ id: 'v', name: 'D', body: '{"PurchaseOrderId":"1","Lines":[]}' }] },
            { id: 'b', name: 'Asn', systemId: 'wms', variants: [{ id: 'w', name: 'D', body: '{"AsnId":"1"}' }] },
            { id: 'c', name: 'Other', systemId: 'wms', variants: [{ id: 'x', name: 'D', body: '{"PurchaseOrderId":"1","Vendor":"v"}' }] }
        ];
        const found = similarObjects('{"PurchaseOrderId":"1","Vendor":"x"}', '/receiving/api/receiving/purchaseOrder/save', objects);
        // (by name first, then by the fields they share)
        expect(found.map(f => f.object.id)).to.deep.equal(['a', 'c']);
        expect(found[1].alike).to.equal(1);
    });
});

describe('Objectify: one endpoint into an object, others as its variants (dobermann#74)', () => {
    const URL = '/receiving/api/receiving/purchaseOrder/save';
    const inners = ep('a', 'Save PO All inners', URL, PO('{{po}}', ',\n  "InnerQty": "{{inner}}"'));
    const eaches = ep('b', 'Save PO Eaches', URL, PO('{{po}}'));
    const store = ep('c', 'Save PO Store', URL, PO('{{po}}', ',\n  "Store": "{{store}}"'));
    const bulk = ep('d', 'PO bulk', '/receiving/api/receiving/purchaseOrder/bulkImport', `{ "Data": [ ${PO('{{po}}')} ] }`);
    const asn = ep('e', 'Save ASN', '/receiving/api/receiving/asn/save', '{ "AsnId": "{{asn}}", "Carrier": "{{c}}" }');
    const all = [inners, eaches, store, bulk, asn];
    const ids = (kind: 'object' | 'variant') => { let n = 0; return () => `${kind}_${++n}`; };

    it('the start: its System, its fields, a name from its path; the System\'s look-alike objects', () => {
        const po: BusinessObject = { id: 'po', name: 'Purchase order', systemId: 'wms', variants: [{ id: 'v', name: 'Basic', body: PO('{{x}}') }] } as BusinessObject;
        const s = objectifyStart(inners, [po]);
        expect(s.ok).to.equal(true);
        if (!s.ok) return;
        expect(s.systemId).to.equal('wms');
        expect(s.fields).to.include.members(['PurchaseOrderId', 'Vendor', 'InnerQty']);
        expect(s.objects.map(o => o.name)).to.deep.equal(['Purchase order']);
        expect(objectifyStart({ ...inners, systemId: undefined }, []).ok).to.equal(false);
        expect(objectifyStart({ ...inners, body: '"{{object: Purchase order}}"' }, []).ok).to.equal(false);
    });

    it('candidates: the same URL first, then alike on another URL; not another kind', () => {
        const c = objectifyCandidates(inners, all, ['PurchaseOrderId', 'Vendor', 'InnerQty']);
        expect(c.map(x => x.id)).to.deep.equal(['b', 'c', 'd']);
        expect(c.filter(x => x.sameUrl).map(x => x.id)).to.deep.equal(['b', 'c']);
    });

    it('a new object: each body a variant, named as chosen; every endpoint sends what it did; those on its URL can fold into it', () => {
        let n = 0;
        const r = planObjectify(all, [], { startId: 'a', endpointIds: ['b', 'c', 'd'], target: { name: 'Purchase order' }, names: { a: 'All inners', c: 'Store' }, newId: k => `${k}_${++n}` });
        expect(r.plan.objects).to.have.length(1);
        const o = r.plan.objects[0];
        expect(o.name).to.equal('Purchase order');
        expect(o.variants.map(v => v.name)).to.deep.equal(['All inners', 'Save PO Eaches', 'Store']);
        expect(r.plan.endpoints.map(p => p.id).sort()).to.deep.equal(['a', 'b', 'c', 'd']);
        for (const e of all.filter(x => x.id !== 'e')) {
            expect(sendsTheSame(e, r.after.endpoints.find(x => x.id === e.id)!, r.after.objects), e.name).to.equal(true);
        }
        // (bulk sends it in a list: another wrapper, so it stays its own endpoint)
        expect(r.fold?.keep.id).to.equal('a');
        expect(r.fold?.remove.map(x => x.id).sort()).to.deep.equal(['b', 'c']);
        void ids;
    });

    it('those on its URL fold when what they send matches, whatever their Run Batch settings; other headers stay apart, said why', () => {
        const mapped = ep('b', 'Save PO Eaches', URL, PO('{{po}}'), { dataLoadingConfig: { columnMappings: { po: 'PO number' }, errorHandling: { stopOnError: true } } as unknown as APIEndpointConfig['dataLoadingConfig'] });
        const headed = ep('c', 'Save PO Store', URL, PO('{{po}}', ',\n  "Store": "{{store}}"'), { headers: { 'X-Facility': 'DC2' } });
        const r = planObjectify([inners, mapped, headed, bulk], [], { startId: 'a', endpointIds: ['b', 'c', 'd'], target: { name: 'Purchase order' } });
        expect(r.fold?.remove.map(x => x.id)).to.deep.equal(['b']);
        expect(r.apart).to.deep.equal([{ id: 'c', name: 'Save PO Store', reason: 'It sends different headers.' }]);
    });

    it('an object the System has: its variants kept, the same body not added twice', () => {
        const po: BusinessObject = { id: 'po', name: 'Purchase order', systemId: 'wms', variants: [{ id: 'v1', name: 'Eaches', body: PO('{{po}}') }] } as BusinessObject;
        const r = planObjectify(all, [po], { startId: 'a', endpointIds: ['b'], target: { objectId: 'po' } });
        const o = r.plan.objects[0];
        expect(o.existing).to.equal(true);
        expect(o.variants.map(v => v.name).sort()).to.deep.equal(['Eaches', 'Save PO All inners']);
        expect(r.plan.endpoints.find(p => p.id === 'b')?.variantId).to.equal('v1');
    });
});
