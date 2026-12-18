// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #65: some APIs send their records as an object keyed by the record's ID (`Items: { "A1": {…}, "A2": {…} }`), not a
 * list. A View could only follow one record (`Items.A1.ShortDescription`). With `keyedRows` it reads the object as a
 * list: one row per key, the key as `@key`, the records' fields as columns, in the Console, its export and Query.
 */
import { expect } from 'chai';
import { buildCompareSide } from '../../../../services/compare/compare-side';
import { ConsoleViewSchema } from '../../../../data-loading/zod-schemas';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { createConsoleTableBuilder } = require('../../../../webviews/shared/console-table-builder');

// The shape James's screenshot showed (2026-12-15): body.data.Items keyed by the item's ID
const response = (items: Record<string, Record<string, unknown>>) => ({
    httpStatus: 200, status: 'completed',
    data: { success: true, data: { Items: items, TotalCount: Object.keys(items).length } }
});
const ONE = response({
    'PUP-A100': { ItemId: 'PUP-A100', ShortDescription: 'Pallet wrap', Uom: 'EA' },
    'PUP-B200': { ItemId: 'PUP-B200', ShortDescription: 'Carton 400', Uom: 'CS' }
});
const TWO = response({ 'PUP-C300': { ItemId: 'PUP-C300', ShortDescription: 'Label roll', Uom: 'EA' } });

const VIEW = {
    name: 'Items', rowBasis: 'data.data.Items', keyedRows: ['data.data.Items'],
    columns: [{
        id: 'data', source: 'nested' as const, groupType: 'object' as const, children: [{
            id: 'data.data', source: 'nested' as const, groupType: 'object' as const, children: [
                { id: 'data.data.TotalCount', source: 'ancestor' as const },
                {
                    id: 'data.data.Items', source: 'nested' as const, groupType: 'array' as const, children: [
                        { id: 'data.data.Items.@key', source: 'current' as const },
                        { id: 'data.data.Items.ShortDescription', source: 'current' as const },
                        { id: 'data.data.Items.Uom', source: 'current' as const }
                    ]
                }
            ]
        }]
    }]
};

describe('#65: records keyed by ID, read as rows', () => {
    const builder = createConsoleTableBuilder();

    it('knows an object of records keyed by ID, and not an object of other things', () => {
        expect(builder.isKeyedRecords(ONE.data.data.Items)).to.equal(true);
        expect(builder.isKeyedRecords({ Items: { a: 1 }, Meta: { b: 2 } }), 'no field in common').to.equal(false);
        expect(builder.isKeyedRecords({ only: { ItemId: 'x' } }), 'one entry').to.equal(false);
        expect(builder.isKeyedRecords({ a: { x: 1 }, b: 'text' }), 'not all records').to.equal(false);
        expect(builder.isKeyedRecords([{ x: 1 }, { x: 2 }]), 'a list already').to.equal(false);
    });

    it('reads the object as a list, key first, and leaves the response itself as it was', () => {
        const before = JSON.stringify(ONE);
        const listed = builder.listKeyedAt(ONE, ['data.data.Items']);
        expect(listed.data.data.Items).to.deep.equal([
            { '@key': 'PUP-A100', ItemId: 'PUP-A100', ShortDescription: 'Pallet wrap', Uom: 'EA' },
            { '@key': 'PUP-B200', ItemId: 'PUP-B200', ShortDescription: 'Carton 400', Uom: 'CS' }
        ]);
        expect(listed.data.data.TotalCount).to.equal(2);
        expect(JSON.stringify(ONE)).to.equal(before);
        expect(builder.listKeyedAt(ONE, ['data.nowhere']), 'a path it does not have: left alone').to.deep.equal(ONE);
    });

    it('one row per key across responses, with the key, its fields and a field from above', () => {
        const rows = builder.extractRowsForView([ONE, TWO], VIEW);
        expect(rows.map((r: Record<string, unknown>) => [r['data.data.Items.@key'], r['data.data.Items.ShortDescription'], r['data.data.Items.Uom'], r['data.data.TotalCount']])).to.deep.equal([
            ['PUP-A100', 'Pallet wrap', 'EA', 2],
            ['PUP-B200', 'Carton 400', 'CS', 2],
            ['PUP-C300', 'Label roll', 'EA', 1]
        ]);
    });

    it('without keyedRows the object is one row, as before: views already saved do not change', () => {
        const { keyedRows: _gone, ...plain } = VIEW;
        const rows = builder.extractRowsForView([ONE], plain);
        expect(rows).to.have.length(1);
        expect(rows[0]['data.data.Items.@key']).to.equal(undefined);
    });

    it('Query and Reporting read it the same (a saved view, through compare-side)', () => {
        const side = buildCompareSide([ONE, TWO], VIEW);
        expect(side.rows).to.have.length(3);
        expect(side.columns.map(c => c.id)).to.include.members(['data.data.Items.@key', 'data.data.Items.ShortDescription']);
    });

    it('is kept when the view is saved', () => {
        const parsed = ConsoleViewSchema.parse(VIEW);
        expect(parsed.keyedRows).to.deep.equal(['data.data.Items']);
    });
});

// James on staging, 2026-12-18: "Rows from its keys" never offered for his API. Each response is one barcode's answer:
// ONE record under Items, keyed by its ID, beside a `"Messages": null` (the same under ItemFacilities). "We can't create
// a report across all the entities that are returned by the API because each one looks like its own separate thing."
describe('#65: one record per response, beside a null', () => {
    const builder = createConsoleTableBuilder();
    const barcode = (id: string) => ({
        httpStatus: 200, status: 'completed',
        data: { success: true, data: {
            Messages: null, RequestedBarcode: `BC-${id}`,
            Items: { Messages: null, [id]: { Messages: null, ProfileId: 'P1', ItemId: id, ItemPackage: [{ Uom: 'EA' }] } },
            FacilityItemIdsByBarcode: [], OrgItemIdsByBarcode: [id]
        } }
    });
    const items = (r: ReturnType<typeof barcode>) => r.data.data.Items;

    it('a null or a plain value beside the records does not stop it', () => {
        expect(builder.isKeyedRecords({ Messages: null, 'PUP-1': { ItemId: 'PUP-1', Uom: 'EA' }, 'PUP-2': { ItemId: 'PUP-2', Uom: 'CS' } })).to.equal(true);
    });

    it('one record keyed by its own ID (ItemId is the key) is keyed records', () => {
        expect(builder.isKeyedRecords(items(barcode('PUP-1')))).to.equal(true);
    });

    it('across responses: one record in each, keyed by a different ID, is keyed records', () => {
        const noIdField = (id: string) => ({ Messages: null, [id]: { Uom: 'EA' } });
        expect(builder.keyedRecordsIn([noIdField('PUP-1'), noIdField('PUP-2')]), 'keys that differ between responses').to.equal(true);
        expect(builder.keyedRecordsIn([noIdField('PUP-1')]), 'one record, no field naming it, one response').to.equal(false);
        expect(builder.keyedRecordsIn([items(barcode('PUP-1')), items(barcode('PUP-2'))])).to.equal(true);
    });

    it('not records: the response\'s own data object, an object of plain values, nothing', () => {
        expect(builder.keyedRecordsIn([barcode('PUP-1').data.data, barcode('PUP-2').data.data]), 'data: Items and ItemFacilities are not one kind').to.equal(false);
        expect(builder.isKeyedRecords({ a: 1, b: 2 })).to.equal(false);
        expect(builder.isKeyedRecords({ Messages: null })).to.equal(false);
        expect(builder.keyedRecordsIn([undefined, null])).to.equal(false);
    });

    it('its rows are the records only: no row for Messages', () => {
        const out = builder.listKeyedAt(barcode('PUP-1'), ['data.data.Items']) as { data: { data: { Items: Array<Record<string, unknown>> } } };
        expect(out.data.data.Items.map(r => r['@key'])).to.deep.equal(['PUP-1']);
        expect(out.data.data.Items[0].ItemId).to.equal('PUP-1');
    });
});

// The tester's neutral copy of James's item lookup (2026-12-18, "this is the JSON that I need it for"): two runs, one
// item each, under data.Items and data.ItemFacilities beside "Messages": null, with lists inside.
describe('#65: the item lookup James needs it for', () => {
    const builder = createConsoleTableBuilder();
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const fixture = require('path').join(__dirname, '../../../../../src/test/fixtures/console/keyed-items-two-responses.json');
    const bodies = JSON.parse(require('fs').readFileSync(fixture, 'utf8')).responses as Array<{ data: Record<string, unknown> }>;
    // (as the Console holds a run's response: its body under `data`)
    const runs = bodies.map(body => ({ httpStatus: 200, status: 'completed', data: body }));
    const at = (r: { data: { data: Record<string, unknown> } }, part: string) => r.data.data[part];

    it('offers Rows from its keys beside Items and ItemFacilities, not beside data', () => {
        expect(builder.keyedRecordsIn(runs.map(r => at(r as never, 'Items')))).to.equal(true);
        expect(builder.keyedRecordsIn(runs.map(r => at(r as never, 'ItemFacilities')))).to.equal(true);
        expect(builder.keyedRecordsIn(runs.map(r => (r.data as { data: unknown }).data))).to.equal(false);
    });

    it('with it on: one row per item, its key and its fields, no Messages row', () => {
        const view = {
            name: 'Items', rowBasis: 'data.data.Items', keyedRows: ['data.data.Items'],
            columns: [{ id: 'data', source: 'nested' as const, groupType: 'object' as const, children: [{
                id: 'data.data', source: 'nested' as const, groupType: 'object' as const, children: [{
                    id: 'data.data.Items', source: 'nested' as const, groupType: 'array' as const, children: [
                        { id: 'data.data.Items.@key', source: 'current' as const },
                        { id: 'data.data.Items.ShortDescription', source: 'current' as const },
                        { id: 'data.data.Items.ProfileId', source: 'current' as const }
                    ]
                }]
            }] }]
        };
        const rows = builder.extractRowsForView(runs, view) as Array<Record<string, unknown>>;
        expect(rows.map(r => r['data.data.Items.@key'])).to.deep.equal(['DBMN-gxmhrr', 'DBMN-rqjjyl']);
        expect(rows[0]['data.data.Items.ShortDescription']).to.equal('REFILL KENNEL WIPER 6MM TWIN 24IN');
        expect(rows.every(r => r['data.data.Items.ProfileId'])).to.equal(true);
    });
});
