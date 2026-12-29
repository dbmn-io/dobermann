// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A column of records (James, 2026-12-29: "I ONLY want to show a SUM for a sub-row, if we only show 1 column selected …
 * otherwise, keep as is"): a heading over `#` and the one field's sum when the records show one field only and it is
 * numbers, else `#` and Details. column-summary.js decides; the Console's totals line leaves the records column itself.
 */
import { expect } from 'chai';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { recordsShape, recordsCount, recordsSum } = require('../../../../webviews/shared/column-summary');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { createConsoleTableBuilder } = require('../../../../webviews/shared/console-table-builder');

describe('A column of records: # and a sum, or # and Details', () => {
    it('one field, numbers: that field is summed', () => {
        const shape = recordsShape([[{ PackedQuantity: 1 }, { PackedQuantity: 1 }], [{ PackedQuantity: 2 }], null, []]);
        expect(shape).to.deep.equal({ records: true, keys: ['PackedQuantity'], single: 'PackedQuantity' });
    });

    it('several fields: none summed (Details)', () => {
        const shape = recordsShape([[{ lineNumber: 1, qty: 2, price: 1.5 }]]);
        expect(shape.single).to.equal(null);
        expect(shape.keys).to.deep.equal(['lineNumber', 'qty', 'price']);
    });

    it('one field of digits sent as text: not summed', () => {
        expect(recordsShape([[{ code: '0012' }, { code: 7 }]]).single).to.equal(null);
    });

    it('no records anywhere: no records column', () => {
        expect(recordsShape([[1, 2], 'x', null]).records).to.equal(false);
    });

    it("a row's count and sum; blanks left out, two decimals at most; none for no list", () => {
        expect(recordsCount([{ a: 1 }, { a: 2 }, 3])).to.equal(2);
        expect(recordsCount('x')).to.equal(null);
        expect(recordsSum([{ w: 1.25 }, { w: null }, { w: 2.5 }], 'w')).to.equal(3.75);
        expect(recordsSum([], 'w')).to.equal(null);
        expect(recordsSum(undefined, 'w')).to.equal(null);
    });

    it("the totals line leaves a records column alone (its # and sum are columns), by type or by its cells", () => {
        const builder = createConsoleTableBuilder();
        const rows = [{ id: 'P1', lines: [{ qty: 2 }], 'lines::count': 1, 'lines::sum': 2 }, { id: 'P2', lines: [{ qty: 3 }], 'lines::count': 1, 'lines::sum': 3 }];
        const t = builder.columnTotals(rows, [{ id: 'id', type: 'string' }, { id: 'lines', type: 'string' }, { id: 'lines::count' }, { id: 'lines::sum' }]);
        expect(t).to.not.have.property('lines');
        expect(t['lines::count'].value).to.equal('2');
        expect(t['lines::sum'].value).to.equal('5');
        expect(builder.columnTotals(rows, [{ id: 'id' }, { id: 'lines', nested: {} }])).to.not.have.property('lines');
    });
});
