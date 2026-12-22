// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #65: some APIs send their records as an object keyed by the record's ID (`Items: { "A1": { "ItemId": "A1", … } }`),
 * not a list. They are read as a list everywhere, with no switch: one record per key, its key as `@key`, so the View
 * editor lists each field once and the rows follow the row basis (each item, or each package inside one). James,
 * 2026-12-18: "It really needs to be a row per whatever the row basis is."
 */
import { expect } from 'chai';
import { buildCompareSide } from '../../../../services/compare/compare-side';
import { ConsoleViewSchema } from '../../../../data-loading/zod-schemas';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { createConsoleTableBuilder } = require('../../../../webviews/shared/console-table-builder');

const response = (items: Record<string, unknown>) => ({
    httpStatus: 200, status: 'completed',
    data: { success: true, data: { Items: items, TotalCount: Object.keys(items).length } }
});
const ONE = response({
    'PUP-A100': { ItemId: 'PUP-A100', ShortDescription: 'Pallet wrap', Uom: 'EA', Package: [{ Uom: 'EA' }, { Uom: 'CS' }] },
    'PUP-B200': { ItemId: 'PUP-B200', ShortDescription: 'Carton 400', Uom: 'CS', Package: [{ Uom: 'CS' }] }
});
const TWO = response({ Messages: null, 'PUP-C300': { ItemId: 'PUP-C300', ShortDescription: 'Label roll', Uom: 'EA', Package: [] } });

const group = (id: string, groupType: 'object' | 'array', children: unknown[]) => ({ id, source: 'nested' as const, groupType, children });
const VIEW = {
    name: 'Items', rowBasis: 'data.data.Items',
    columns: [group('data', 'object', [group('data.data', 'object', [
        { id: 'data.data.TotalCount', source: 'ancestor' as const },
        group('data.data.Items', 'array', [
            { id: 'data.data.Items.@key', source: 'current' as const },
            { id: 'data.data.Items.ShortDescription', source: 'current' as const },
            { id: 'data.data.Items.Uom', source: 'current' as const }
        ])
    ])])]
};

describe('#65: records keyed by ID, read as a list', () => {
    const builder = createConsoleTableBuilder();

    it('knows records keyed by their own ID, and leaves other objects alone', () => {
        expect(builder.isKeyedRecords(ONE.data.data.Items)).to.equal(true);
        expect(builder.isKeyedRecords({ only: { ItemId: 'only' } }), 'one record holding its key').to.equal(true);
        expect(builder.isKeyedRecords({ Messages: null, 'PUP-1': { ItemId: 'PUP-1' } }), 'a null beside it').to.equal(true);
        expect(builder.isKeyedRecords({ billing: { name: 'A' }, shipping: { name: 'B' } }), 'no field holds its key').to.equal(false);
        expect(builder.isKeyedRecords({ a: { x: 'a' }, b: 'text' }), 'a plain value beside it').to.equal(false);
        expect(builder.isKeyedRecords({ a: 1, b: 2 })).to.equal(false);
        expect(builder.isKeyedRecords({ Messages: null })).to.equal(false);
        expect(builder.isKeyedRecords([{ x: 1 }])).to.equal(false);
    });

    it('reads every keyed object in a response as a list, key first, and leaves the response itself as it was', () => {
        const before = JSON.stringify(TWO);
        const listed = builder.keyedAsLists(TWO);
        expect(listed.data.data.Items).to.deep.equal([{ '@key': 'PUP-C300', ItemId: 'PUP-C300', ShortDescription: 'Label roll', Uom: 'EA', Package: [] }]);
        expect(listed.data.data.TotalCount).to.equal(2);
        expect(JSON.stringify(TWO)).to.equal(before);
        const plain = { data: { a: { name: 'x' } } };
        expect(builder.keyedAsLists(plain), 'nothing keyed: the same object').to.equal(plain);
    });

    it('one row per item across responses, with the key, its fields and a field from above', () => {
        const rows = builder.extractRowsForView([ONE, TWO], VIEW);
        expect(rows.map((r: Record<string, unknown>) => [r['data.data.Items.@key'], r['data.data.Items.ShortDescription'], r['data.data.Items.Uom'], r['data.data.TotalCount']])).to.deep.equal([
            ['PUP-A100', 'Pallet wrap', 'EA', 2],
            ['PUP-B200', 'Carton 400', 'CS', 2],
            ['PUP-C300', 'Label roll', 'EA', 2]
        ]);
    });

    it('rows follow the row basis: one row per package inside an item', () => {
        const view = { name: 'Packages', rowBasis: 'data.data.Items.Package', columns: [group('data', 'object', [group('data.data', 'object', [
            group('data.data.Items', 'array', [
                { id: 'data.data.Items.@key', source: 'ancestor' as const },
                group('data.data.Items.Package', 'array', [{ id: 'data.data.Items.Package.Uom', source: 'current' as const }])
            ])
        ])])] };
        const rows = builder.extractRowsForView([ONE, TWO], view) as Array<Record<string, unknown>>;
        expect(rows.filter(r => r['data.data.Items.Package.Uom']).map(r => [r['data.data.Items.@key'], r['data.data.Items.Package.Uom']])).to.deep.equal([
            ['PUP-A100', 'EA'], ['PUP-A100', 'CS'], ['PUP-B200', 'CS']
        ]);
    });

    it('Query and Reporting read it the same (a saved view, through compare-side)', () => {
        const side = buildCompareSide([ONE, TWO], VIEW);
        expect(side.rows).to.have.length(3);
        expect(side.columns.map(c => c.id)).to.include.members(['data.data.Items.@key', 'data.data.Items.ShortDescription']);
    });

    it('a View saved with the first version\'s keyedRows still loads', () => {
        expect(() => ConsoleViewSchema.parse({ ...VIEW, keyedRows: ['data.data.Items'] })).to.not.throw();
    });
});

// The tester's neutral copy of James's item lookup (2026-12-18, "this is the JSON that I need it for"): two runs, one
// item each, under data.Items and data.ItemFacilities beside "Messages": null, with lists inside.
describe('#65: the item lookup James needs it for', () => {
    const builder = createConsoleTableBuilder();
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const fixture = require('path').join(__dirname, '../../../../../src/test/fixtures/console/keyed-items-two-responses.json');
    const bodies = JSON.parse(require('fs').readFileSync(fixture, 'utf8')).responses as Array<{ data: Record<string, unknown> }>;
    const runs = bodies.map(body => ({ httpStatus: 200, status: 'completed', data: body }));

    it('Items and ItemFacilities become lists; the response\'s own data object does not', () => {
        const listed = builder.keyedAsLists(runs[0]);
        expect(Array.isArray(listed.data.data.Items)).to.equal(true);
        expect(Array.isArray(listed.data.data.ItemFacilities)).to.equal(true);
        expect(Array.isArray(listed.data.data)).to.equal(false);
        expect(listed.data.data.Items.map((r: Record<string, unknown>) => r['@key'])).to.deep.equal(['DBMN-gxmhrr']);
    });

    it('one row per item, its key and its fields, no Messages row', () => {
        const view = { name: 'Items', rowBasis: 'data.data.Items', columns: [group('data', 'object', [group('data.data', 'object', [
            group('data.data.Items', 'array', [
                { id: 'data.data.Items.@key', source: 'current' as const },
                { id: 'data.data.Items.ShortDescription', source: 'current' as const },
                { id: 'data.data.Items.ProfileId', source: 'current' as const }
            ])
        ])])] };
        const rows = builder.extractRowsForView(runs, view) as Array<Record<string, unknown>>;
        expect(rows.map(r => r['data.data.Items.@key'])).to.deep.equal(['DBMN-gxmhrr', 'DBMN-rqjjyl']);
        expect(rows[0]['data.data.Items.ShortDescription']).to.equal('REFILL KENNEL WIPER 6MM TWIN 24IN');
        expect(rows.every(r => r['data.data.Items.ProfileId'])).to.equal(true);
    });
});
