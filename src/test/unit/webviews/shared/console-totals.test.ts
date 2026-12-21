// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The Console's Totals (James, 2026-12-17: "Totals function in Console Completed tab and error tab too"), as Query's:
 * a total under each column of numbers, over the rows the search leaves; every other column summed up (James,
 * 2026-12-21; column-summary.js: the values found most).
 */
import { expect } from 'chai';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { createConsoleTableBuilder } = require('../../../../webviews/shared/console-table-builder');

describe('Console Totals: columnTotals', () => {
    const builder = createConsoleTableBuilder();
    const columns = [
        { id: 'item', type: 'string' }, { id: 'qty', type: 'number' }, { id: 'price', type: 'string' },
        { id: 'code', type: 'string' }, { id: 'lines', type: 'array' }
    ];
    const rows = [
        { item: 'A', qty: 3, price: '1.5', code: '0012', lines: [1, 2] },
        { item: 'B', qty: 4, price: '2.25', code: 'X9', lines: [3] },
        { item: 'C', qty: null, price: '', code: '7', lines: [] }
    ];

    it('adds up each column of numbers, blanks left out', () => {
        const t = builder.columnTotals(rows, columns);
        expect(t.qty.value).to.equal((7).toLocaleString());
    });

    it('never adds up numbers sent as text: a GTIN or an id is text', () => {
        const t = builder.columnTotals(rows, columns);
        expect(t.price.value, 'a summary of its values, not a sum').to.equal('1 blank');
        const gln = builder.columnTotals([{ gln: '0614141000050' }, { gln: '0614141000098' }], [{ id: 'name' }, { id: 'gln' }]);
        expect(gln).to.not.have.property('gln');
        expect(builder.columnTotals([{ n: 2 }, { n: '3' }], [{ id: 'x' }, { id: 'n' }])).to.not.have.property('n');
    });

    it('no total for a column with any value that is not a number, or for a list column', () => {
        const t = builder.columnTotals(rows, columns);
        expect(t).to.not.have.property('code');
        expect(t).to.not.have.property('lines');
    });

    it('the first column says Total when it has none of its own', () => {
        expect(builder.columnTotals(rows, columns).item).to.equal('Total');
        expect(builder.columnTotals([{ n: 2 }, { n: 3 }], [{ id: 'n' }]).n.value).to.equal((5).toLocaleString());
    });

    it('as many decimals as the values have, two at most', () => {
        const t = builder.columnTotals([{ v: 1.125 }, { v: 2 }], [{ id: 'label' }, { id: 'v' }]);
        expect(t.v.value).to.equal((3.125).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
        expect(builder.columnTotals([], [{ id: 'v' }])).to.deep.equal({ v: 'Total' });
    });

    it('a column of text with values that repeat: how many, and the values found most under the pointer', () => {
        const t = builder.columnTotals(
            [{ s: 'Completed' }, { s: 'Completed' }, { s: 'Error' }, { s: '' }],
            [{ id: 'x' }, { id: 's', name: 'status', type: 'string' }]
        );
        expect(t.s.value).to.equal('2 values');
        expect(t.s.card.title).to.equal('status · 4 rows');
        expect(t.s.card.lines.map((l: { name: string; value: string }) => `${l.name} ${l.value}`)).to.deep.equal(['Completed 2', 'Error 1', 'Blank 1']);
    });

    describe('Treat as number (James, 2026-12-21)', () => {
        it('totals a column of text the user said is numbers, with its decimals', () => {
            const t = builder.columnTotals([{ q: '5' }, { q: '12.5' }, { q: '' }], [{ id: 'x' }, { id: 'q', asNumber: true }]);
            expect(t.q.value).to.equal((17.5).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
        });

        it('no total once a value is not a plain number: a mark, and the reason under the pointer', () => {
            const t = builder.columnTotals([{ q: '5' }, { q: '007' }, { q: 'N/A' }], [{ id: 'x' }, { id: 'q', asNumber: true }]);
            expect(t.q).to.deep.equal({ value: '!', className: 'dbmn-total-bad', title: 'No total: not numbers, row 2 "007", row 3 "N/A"' });
        });

        it('a column of text not treated as number still has no total', () => {
            expect(builder.columnTotals([{ q: '5' }, { q: '7' }], [{ id: 'x' }, { id: 'q' }])).to.not.have.property('q');
        });
    });
});
