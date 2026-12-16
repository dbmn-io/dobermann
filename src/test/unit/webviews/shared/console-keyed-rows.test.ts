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
    'ACAU-A9278500': { ItemId: 'ACAU-A9278500', ShortDescription: 'Pallet wrap', Uom: 'EA' },
    'ACAU-B1100200': { ItemId: 'ACAU-B1100200', ShortDescription: 'Carton 400', Uom: 'CS' }
});
const TWO = response({ 'ACAU-C7000001': { ItemId: 'ACAU-C7000001', ShortDescription: 'Label roll', Uom: 'EA' } });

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
            { '@key': 'ACAU-A9278500', ItemId: 'ACAU-A9278500', ShortDescription: 'Pallet wrap', Uom: 'EA' },
            { '@key': 'ACAU-B1100200', ItemId: 'ACAU-B1100200', ShortDescription: 'Carton 400', Uom: 'CS' }
        ]);
        expect(listed.data.data.TotalCount).to.equal(2);
        expect(JSON.stringify(ONE)).to.equal(before);
        expect(builder.listKeyedAt(ONE, ['data.nowhere']), 'a path it does not have: left alone').to.deep.equal(ONE);
    });

    it('one row per key across responses, with the key, its fields and a field from above', () => {
        const rows = builder.extractRowsForView([ONE, TWO], VIEW);
        expect(rows.map((r: Record<string, unknown>) => [r['data.data.Items.@key'], r['data.data.Items.ShortDescription'], r['data.data.Items.Uom'], r['data.data.TotalCount']])).to.deep.equal([
            ['ACAU-A9278500', 'Pallet wrap', 'EA', 2],
            ['ACAU-B1100200', 'Carton 400', 'CS', 2],
            ['ACAU-C7000001', 'Label roll', 'EA', 1]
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
