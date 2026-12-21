// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * "Treat as number" (James, 2026-12-21): a column whose values came as text ("5", "12.50") read as numbers, for its
 * total and its sort, when the user says so on its heading. Most text is not a number (GTINs, ids, codes keep their
 * leading zeros), so only a plain number counts: an optional minus, digits with no leading zero, an optional decimal
 * part. "007", "1,234", "$5", " 5" and "5 EA" are not numbers. A blank is no value: left out. The values themselves
 * never change: they show and export as they came.
 *
 * Shared by the Console page (window.AsNumber) and the host (Query's totals and sort: import, sharedScript).
 */
(function () {
    const PLAIN = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;

    /** A blank: no value at all. */
    const blank = value => value === null || value === undefined || value === '';

    /** The number a value is, or null when it is not one (a blank is null too). */
    function numberOf(value) {
        if (typeof value === 'number') return Number.isFinite(value) ? value : null;
        if (typeof value === 'string' && PLAIN.test(value)) return Number(value);
        return null;
    }

    /** Decimals a value is written with, two at most (prices read 12.50, counts read whole). */
    function placesOf(value) {
        const text = String(value);
        const dot = text.indexOf('.');
        return dot < 0 || /e/i.test(text) ? 0 : Math.min(2, text.length - dot - 1);
    }

    /**
     * The values that are not numbers, first `max` of them, with where they are (their place in the list given) and
     * how many there are in all: { count, first: [{ at, value }] }. Blanks are not counted.
     */
    function notNumbers(values, max) {
        const first = [];
        let count = 0;
        let at = 0;
        for (const value of values) {
            if (!blank(value) && numberOf(value) === null) {
                count += 1;
                if (first.length < (max || 3)) first.push({ at, value });
            }
            at += 1;
        }
        return { count, first };
    }

    /** The words for values that are not numbers: `row 12 "N/A", row 40 "5 EA"` and how many more. Rows count from 1. */
    function describe(found) {
        const list = found.first.map(f => `row ${f.at + 1} "${String(f.value).length > 24 ? String(f.value).slice(0, 24) + '…' : String(f.value)}"`).join(', ');
        const more = found.count - found.first.length;
        return more > 0 ? `${list} and ${more.toLocaleString('en')} more` : list;
    }

    /**
     * The values added up: { sum, places, any, bad }. `bad` counts the values that are not numbers; a total with any
     * is not a total (the caller shows why, never a sum of the rest).
     */
    function total(values) {
        let sum = 0, places = 0, any = false, bad = 0;
        for (const value of values) {
            if (blank(value)) continue;
            const n = numberOf(value);
            if (n === null) { bad += 1; continue; }
            sum += n;
            any = true;
            places = Math.max(places, placesOf(value));
        }
        const unit = 10 ** places;
        return { sum: Math.round(sum * unit) / unit, places, any, bad };
    }

    const api = { numberOf, notNumbers, describe, total, placesOf };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (typeof window !== 'undefined') window.AsNumber = api;
})();
