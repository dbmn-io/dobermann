// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Treat as number (James, 2026-12-21): only a plain number counts. Most text is not a number: ids and codes keep their
 * leading zeros, so "007" is refused, as are commas, signs and spaces.
 */
import { expect } from 'chai';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const AsNumber = require('../../../../webviews/shared/as-number');

describe('Treat as number: as-number.js', () => {
    it('reads a plain number written as text, and a number as it is', () => {
        for (const [text, n] of [['5', 5], ['12', 12], ['-3', -3], ['12.50', 12.5], ['0', 0], ['0.5', 0.5], ['-0.25', -0.25]] as [string, number][]) {
            expect(AsNumber.numberOf(text), text).to.equal(n);
        }
        expect(AsNumber.numberOf(7)).to.equal(7);
    });

    it('refuses leading zeros, commas, signs, spaces, words and blanks', () => {
        for (const text of ['007', '0005', '00.5', '1,234', '$5', '+5', ' 5', '5 ', '5 EA', 'N/A', '1e3', '.5', '5.', '', 'true']) {
            expect(AsNumber.numberOf(text), JSON.stringify(text)).to.equal(null);
        }
        expect(AsNumber.numberOf(null)).to.equal(null);
        expect(AsNumber.numberOf(Infinity)).to.equal(null);
        expect(AsNumber.numberOf(true)).to.equal(null);
    });

    it('names the first values that are not numbers, by row from 1, and how many more; blanks are not counted', () => {
        const found = AsNumber.notNumbers(['5', '', 'N/A', null, '007', '3', 'x', 'y'], 3);
        expect(found.count).to.equal(4);
        expect(found.first.map((f: { at: number }) => f.at)).to.deep.equal([2, 4, 6]);
        expect(AsNumber.describe(found)).to.equal('row 3 "N/A", row 5 "007", row 7 "x" and 1 more');
        expect(AsNumber.notNumbers(['1', '', '2.5']).count).to.equal(0);
    });

    it('adds them up with as many decimals as the values have, two at most; counts the ones that are not numbers', () => {
        expect(AsNumber.total(['5', '12', ''])).to.deep.equal({ sum: 17, places: 0, any: true, bad: 0 });
        expect(AsNumber.total(['12.50', '3', 1.255])).to.include({ sum: 16.76, places: 2, any: true });
        expect(AsNumber.total(['0.1', '0.2']).sum).to.equal(0.3);
        expect(AsNumber.total(['5', 'N/A']).bad).to.equal(1);
        expect(AsNumber.total(['', null]).any).to.equal(false);
    });
});
