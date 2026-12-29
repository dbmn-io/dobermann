// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A copy or export as the table shows it (James, 2026-12-29): a column of records as `# ` and its one field's sum when
 * that is all it shows, else `#` and the records; with Totals on, a Total row. Text is never summed.
 */
import { expect } from 'chai';
import { shapeForExport } from '../../../../services/console/export-totals';
import type { ColumnDefinition } from '../../../../types/console-messages';

const col = (id: string, type: ColumnDefinition['type'] = 'string'): ColumnDefinition => ({ id, name: id, type, sortable: true, filterable: true });
const packed = (...qty: number[]) => qty.map(q => ({ PackedQuantity: q }));

describe('Export as the table shows it', () => {
    const columns = [col('Facility'), col('Shipment'), col('OlpnDetail', 'array')];
    const data = [
        { Facility: '330', Shipment: 'S1', OlpnDetail: packed(1, 1, 1, 1, 1, 1, 1) },
        { Facility: '330', Shipment: 'S1', OlpnDetail: packed(2) },
        { Facility: '325', Shipment: 'S2', OlpnDetail: [] }
    ];

    it('records showing one number field: # and its sum, in place of the JSON', () => {
        const out = shapeForExport(data, columns);
        expect(out.columns.map(c => c.name)).to.deep.equal(['Facility', 'Shipment', 'OlpnDetail #', 'OlpnDetail PackedQuantity']);
        const [count, sum] = [out.columns[2].id, out.columns[3].id];
        expect(out.data.map(r => [r[count], r[sum]])).to.deep.equal([[7, 7], [1, 2], [0, null]]);
        expect(out.data, 'no Total row with Totals off').to.have.length(3);
    });

    it('records showing several fields: # and the records as they were', () => {
        const lines = [{ PO: 'P1', lines: [{ qty: 2, price: 1.5 }, { qty: 3, price: 2 }] }, { PO: 'P2', lines: [{ qty: 1, price: 4 }] }];
        const out = shapeForExport(lines, [col('PO'), col('lines')]);
        expect(out.columns.map(c => c.name)).to.deep.equal(['PO', 'lines #', 'lines']);
        expect(out.data.map(r => r[out.columns[1].id])).to.deep.equal([2, 1]);
        expect(out.data[0].lines).to.deep.equal(lines[0].lines);
    });

    it('one field that is text: # and the records, never a sum', () => {
        const out = shapeForExport([{ id: 'A', tags: [{ code: '0012' }, { code: '0013' }] }], [col('id'), col('tags')]);
        expect(out.columns.map(c => c.name)).to.deep.equal(['id', 'tags #', 'tags']);
    });

    it('Totals on: a Total row, "Total" in the first column; text never summed', () => {
        const out = shapeForExport(data, columns, { totals: true });
        expect(out.data).to.have.length(4);
        const total = out.data[3];
        expect(total.Facility).to.equal('Total');
        expect(total).to.not.have.property('Shipment');
        expect(total[out.columns[2].id]).to.equal(8);
        expect(total[out.columns[3].id]).to.equal(9);
    });

    it('Totals on: a column of numbers is summed; text the user treats as numbers too', () => {
        const out = shapeForExport([{ sku: 'A', qty: 3, price: '1.50' }, { sku: 'B', qty: 4, price: '2.25' }], [col('sku'), col('qty', 'number'), col('price')], { totals: true, numberColumns: ['price'] });
        expect(out.data[2]).to.deep.equal({ sku: 'Total', qty: 7, price: 3.75 });
    });

    it('nothing to add up: the rows as they are, no Total row', () => {
        const rows = [{ sku: 'A' }, { sku: 'B' }];
        const out = shapeForExport(rows, [col('sku')], { totals: true });
        expect(out.data).to.deep.equal(rows);
    });
});
