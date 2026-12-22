// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The totals row's summaries (James, 2026-12-21: "a key one totals function and then clicking on it gives a lot more
 * information and then clicking further then filters by that"): numbers their sum, and Sum, Average, Min, Max under the
 * pointer; text the values found most, top 5, like Splunk; an id-like column nothing, unless it has blanks.
 */
import { expect } from 'chai';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { counter, present, CAP } = require('../../../../webviews/shared/column-summary');

type Line = { name: string; icon?: string; value: string; pct?: string; pick?: { is?: string; blank?: boolean; filled?: boolean } };
type Shown = { value: string; card: { title: string; lines: Line[]; more?: string } } | null;

function summed(values: unknown[], name = 'col', numbers?: (number | null)[]): Shown {
    const c = counter();
    values.forEach((v, i) => c.add(v, numbers ? numbers[i] : undefined));
    return present(c.stats(), name);
}
const n = (x: number, places = 0) => x.toLocaleString(undefined, { minimumFractionDigits: places, maximumFractionDigits: places });

describe('Totals: a column summed up (column-summary.js)', () => {
    it('numbers: the sum in the row; Sum, Average, Min, Max and Blank in the card', () => {
        const s = summed([3, 4, null, 5.5, ''], 'qty')!;
        expect(s.value).to.equal(n(12.5, 1));
        expect(s.card.title).to.equal('qty · 5 rows');
        expect(s.card.lines.map(l => [l.name, l.value])).to.deep.equal([
            ['Sum', n(12.5, 1)], ['Average', n(12.5 / 3, 2)], ['Min', n(3, 1)], ['Max', n(5.5, 1)], ['Blank', '2']
        ]);
        expect(s.card.lines.map(l => l.icon)).to.deep.equal(['square-sigma', 'divide', 'arrow-down-to-line', 'arrow-up-to-line', 'circle-dot-dashed']);
        expect(s.card.lines.find(l => l.name === 'Blank')!.pick).to.deep.equal({ blank: true });
        expect(s.card.lines.find(l => l.name === 'Sum')!.pick, 'a figure is not a search').to.equal(undefined);
    });

    it('a whole average shows whole; no Blank line when none are blank', () => {
        const s = summed([2, 4, 6])!;
        expect(s.card.lines.map(l => [l.name, l.value])).to.deep.equal([['Sum', '12'], ['Average', '4'], ['Min', '2'], ['Max', '6']]);
    });

    it('digits sent as text are never added up: they are values', () => {
        const s = summed(['5', '5', '7'], 'code')!;
        expect(s.value).to.equal('2 values');
        expect(s.card.lines[0]).to.include({ name: '5', value: '2', pct: '67%' });
        // (unless the user said Treat as number: the numbers given beside them)
        expect(summed(['5', '5', '7'], 'qty', [5, 5, 7])!.value).to.equal('17');
    });

    it('text: the 5 values found most, each with its count and share, the blanks, and how many more', () => {
        const values = [...Array(40).fill('Completed'), ...Array(5).fill('Error'), 'A', 'A', 'B', 'C', 'D', 'E', '', null];
        const s = summed(values, 'status')!;
        expect(s.value).to.equal('7 values');
        expect(s.card.title).to.equal('status · 53 rows');
        expect(s.card.lines.map(l => [l.name, l.value, l.pct])).to.deep.equal([
            ['Completed', '40', '75%'], ['Error', '5', '9%'], ['A', '2', '4%'], ['B', '1', '2%'], ['C', '1', '2%'], ['Blank', '2', '4%']
        ]);
        expect(s.card.lines[1].pick).to.deep.equal({ is: 'Error' });
        expect(s.card.more).to.equal('and 2 more values');
    });

    it('a share under 1% says so, never 0%', () => {
        const s = summed([...Array(300).fill('EA'), 'CS'])!;
        expect(s.card.lines.map(l => l.pct)).to.deep.equal(['100%', '<1%']);
    });

    it('an id-like column (every row filled, every value its own) shows nothing; with blanks, how many', () => {
        expect(summed(['A1', 'A2', 'A3'])).to.equal(null);
        const s = summed(['A1', 'A2', '', 'A3', null], 'ref')!;
        expect(s.value).to.equal('2 blank');
        expect(s.card.lines.map(l => [l.name, l.value, l.pct, l.pick])).to.deep.equal([
            ['Filled', '3', '60%', { filled: true }], ['Blank', '2', '40%', { blank: true }]
        ]);
    });

    it('a column with only blanks, or no rows, says nothing', () => {
        expect(summed([])).to.equal(null);
        expect(summed(['', null])).to.equal(null);
    });

    it(`past ${CAP} different values a column is as good as all different, and memory stays small`, () => {
        const values = Array.from({ length: CAP + 50 }, (_, i) => `v${i % (CAP + 10)}`);
        expect(summed(values)).to.equal(null);
    });
});
