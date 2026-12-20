// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/** dobermann#74: business objects in a shared file, and importing them beside the objects already here. */
import { expect } from 'chai';
import type { BusinessObject } from '../../../data-loading/business-objects';
import { importObjects, objectsFile, readObjectsFile, reviewObjects, sharedKey } from '../../../data-loading/objects-share';

const systems = [{ id: 'sys-a', name: 'wms' }, { id: 'sys-b', name: 'oms' }];
const PO: BusinessObject = {
    id: 'po', name: 'Purchase order', systemId: 'sys-a',
    variants: [{ id: 'v1', name: 'Create PO', body: '{"PO":"{{po}}"}', tags: ['receiving'] }, { id: 'v2', name: 'All inners', body: '{"PO":"{{po}}","Inner":true}' }]
};
let n = 0;
const newId = (p: string) => `${p}-${++n}`;

describe('Business objects in a .dbmn file', () => {
    it('writes objects by their System\'s name, and reads them back (a broken one left out)', () => {
        const file = objectsFile([PO, { ...PO, id: 'x', name: 'Orphan', systemId: 'gone' }], systems);
        expect(file.objects.map(o => [o.name, o.systemName])).to.deep.equal([['Purchase order', 'wms']]);
        expect(JSON.stringify(file)).to.not.contain('sys-a');
        const back = readObjectsFile(JSON.parse(JSON.stringify({ ...file, objects: [...file.objects, { name: 'Bad' }] })));
        expect(back).to.have.length(1);
        expect(back[0].variants[0].tags).to.deep.equal(['receiving']);
        expect(readObjectsFile(undefined)).to.deep.equal([]);
        expect(objectsFile([PO], systems, ['none']).objects).to.deep.equal([]);
    });

    it('a new object is added whole; one here gains only the variants it lacks; a taken name with another body gets (2)', () => {
        const shared = objectsFile([PO], systems).objects;
        const theirs = [{ ...shared[0], variants: [...shared[0].variants, { id: 'v9', name: 'Eaches', body: '{"PO":1}' }, { id: 'v8', name: 'Create PO', body: '{"other":1}' }] }];
        const asn = { name: 'Asn', systemName: 'oms', variants: [{ id: 'a1', name: 'SSCC', body: '{}' }] };
        const idOf = (name: string) => systems.find(s => s.name === name)?.id;
        const rows = reviewObjects([...theirs, asn], [PO], idOf);
        expect(rows.map(r => [r.name, r.status, r.adds])).to.deep.equal([
            ['Purchase order', 'Adds variants', ['Eaches', 'Create PO (2)']],
            ['Asn', 'New', ['SSCC']]
        ]);
        const result = importObjects([...theirs, asn], [PO], idOf, newId);
        expect(result.added).to.equal(1);
        expect(result.variantsAdded).to.equal(3);
        const po = result.objects.find(o => o.id === 'po')!;
        expect(po.variants.map(v => v.name)).to.deep.equal(['Create PO', 'All inners', 'Eaches', 'Create PO (2)']);
        expect(po.variants[0].body, 'what was here is unchanged').to.equal(PO.variants[0].body);
        expect(result.objects.find(o => o.name === 'Asn')!.systemId).to.equal('sys-b');
        // (the same file again: nothing more)
        const again = importObjects([...theirs, asn], result.objects, idOf, newId);
        expect(again.added + again.variantsAdded).to.equal(0);
        expect(reviewObjects([asn], result.objects, idOf)[0].status).to.equal('Already here');
    });

    it('imports only the objects ticked, and says when a System is missing', () => {
        const asn = { name: 'Asn', systemName: 'nowhere', variants: [{ id: 'a1', name: 'SSCC', body: '{}' }] };
        const po = objectsFile([PO], systems).objects[0];
        const idOf = (name: string) => systems.find(s => s.name === name)?.id;
        const none = importObjects([po, asn], [], idOf, newId, [sharedKey(asn)]);
        expect(none.added).to.equal(0);
        expect(none.skipped[0]).to.contain('nowhere');
        expect(importObjects([po, asn], [], idOf, newId, [sharedKey(po)]).objects.map(o => o.name)).to.deep.equal(['Purchase order']);
    });
});
