// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Results' totals, one column at a time, as every place that works them out needs them (the engine's own, the pages
 * read out, the rows held here): the numbers' sum, none for a column with any text, as many decimals as its values
 * have (two at most), a blank left out.
 *
 * A column the user treats as numbers ("Treat as number", James 2026-12-21) reads its text as numbers by the shared
 * rule (as-number.js: a plain number only, "007" and "1,234" are not), and one value that is not means no total:
 * `notNumbers` says which, in the words the Console uses.
 *
 * Every column is summed up as well (James, 2026-12-21; column-summary.js): its figures, plain, for the page to put
 * in words: Sum, Average, Min, Max of numbers, the values found most of text. So every value is read, text too.
 */
import * as asNumberScript from '../../webviews/shared/as-number.js';
import * as columnSummaryScript from '../../webviews/shared/column-summary.js';
import type { SummaryCounter, SummaryStats } from '../../webviews/shared/column-summary.js';
import { sharedScript } from '../../utils/shared-script';

type AsNumberApi = typeof asNumberScript;
const asNumber = (): AsNumberApi => sharedScript<AsNumberApi>(asNumberScript, 'AsNumber');
type ColumnSummaryApi = typeof columnSummaryScript;
const columnSummary = (): ColumnSummaryApi => sharedScript<ColumnSummaryApi>(columnSummaryScript, 'ColumnSummary');

export interface ColumnTotals {
    totals: (number | null)[];
    places: number[];
    /** For a column treated as numbers with values that are not: which ("row 3 \"N/A\""), else null. Absent: none. */
    notNumbers?: (string | null)[];
    /** Each column's figures for its summary under the total (column-summary.js), null where it has no rows. */
    summaries?: (SummaryStats | null)[];
}

export class TotalsCounter {
    private readonly sums: number[];
    private readonly any: boolean[];
    private readonly text: boolean[];
    private readonly decimals: number[];
    private readonly bad: { count: number; first: { at: number; value: unknown }[] }[];
    private readonly summaries: SummaryCounter[];

    constructor(private readonly n: number, private readonly asNumbers: readonly boolean[] = []) {
        this.sums = new Array<number>(n).fill(0);
        this.any = new Array<boolean>(n).fill(false);
        this.text = new Array<boolean>(n).fill(false);
        this.decimals = new Array<number>(n).fill(0);
        this.bad = Array.from({ length: n }, () => ({ count: 0, first: [] }));
        this.summaries = Array.from({ length: n }, () => columnSummary().counter());
    }

    /** Column `c`'s value in row `at` (its place among the rows shown: the words count from 1). */
    add(c: number, v: unknown, at: number): void {
        this.summaries[c].add(v, this.asNumbers[c] ? asNumber().numberOf(v) : undefined);
        if (this.text[c] || v === null || v === undefined || v === '') return;
        if (this.asNumbers[c]) {
            const n = asNumber().numberOf(v);
            if (n === null) {
                const bad = this.bad[c];
                bad.count += 1;
                if (bad.first.length < 3) bad.first.push({ at, value: v });
                return;
            }
            this.sums[c] += n;
            this.any[c] = true;
            this.decimals[c] = Math.max(this.decimals[c], asNumber().placesOf(v));
            return;
        }
        if (typeof v !== 'number') { this.text[c] = true; return; }
        this.sums[c] += v;
        this.any[c] = true;
        if (this.decimals[c] < 2 && !Number.isInteger(v)) this.decimals[c] = Math.max(this.decimals[c], Math.min(2, (String(v).split('.')[1] ?? '').length || 2));
    }

    result(): ColumnTotals {
        const places = this.decimals.map((d, c) => (this.text[c] ? 0 : d));
        const totals = this.sums.map((sum, c) => (this.text[c] || !this.any[c] || this.bad[c].count ? null : Math.round(sum * 10 ** places[c]) / 10 ** places[c]));
        const notNumbers = this.bad.map(b => (b.count ? asNumber().describe(b) : null));
        const summaries = this.summaries.map(s => { const stats = s.stats(); return stats.rows ? stats : null; });
        return { totals, places, summaries, ...(notNumbers.some(Boolean) ? { notNumbers } : {}) };
    }
}

/** A column treated as numbers sorts by its numbers (a value that isn't one, as a blank: last). */
export function numberOrder(a: unknown, b: unknown): number {
    const x = asNumber().numberOf(a), y = asNumber().numberOf(b);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return x - y;
}
