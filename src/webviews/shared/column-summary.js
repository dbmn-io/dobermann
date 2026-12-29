// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The totals row's summary of a column (James, 2026-12-21: "a key one totals function and then clicking on it gives a
 * lot more information and then clicking further then filters by that"), over the rows the search leaves:
 *
 *   numbers   the row shows the sum; its card: Sum, Average, Min, Max, Blank
 *   text      an id-like column (every row filled, every value different) shows nothing; blanks only: "59 blank";
 *             values that repeat: "4 values", the card the top 5 with count and %, Blank, "and N more values"
 *             (as Splunk's field summary: "we don't need to go beyond, people can do searches")
 *
 * A card's line names what a click puts in the search box (the search box is the whole search: no filter of its own).
 * Counted where the rows are: the Console's page, Query's host (engine-totals.ts); the words here, in the page.
 * Shared by both (window.ColumnSummary; import + sharedScript on the host).
 */
(function () {
    /** Values listed in a card. */
    const TOP = 5;
    /** Different values counted at most: past it a column is as good as all different (ids), and memory stays small. */
    const CAP = 10000;

    const blank = value => value === null || value === undefined || value === '';
    const textOf = value => (typeof value === 'string' ? value : typeof value === 'object' ? JSON.stringify(value) : String(value));

    /** One column's counter: `add` every row's value (blanks too), `stats` for the plain figures (sent from the host). */
    function counter() {
        let rows = 0, blanks = 0, nums = 0, sum = 0, min = Infinity, max = -Infinity, places = 0, other = false, many = false;
        const seen = new Map();
        return {
            /** A value; `n` the number it is read as (Treat as number), else a number value is its own. */
            add(value, n) {
                rows += 1;
                if (blank(value)) { blanks += 1; return; }
                const number = typeof n === 'number' ? n : typeof value === 'number' && Number.isFinite(value) ? value : null;
                if (number === null) other = true;
                else {
                    nums += 1; sum += number;
                    if (number < min) min = number;
                    if (number > max) max = number;
                    const text = String(value), dot = text.indexOf('.');
                    if (dot >= 0 && !/e/i.test(text)) places = Math.max(places, Math.min(2, text.length - dot - 1));
                }
                const key = textOf(value);
                const had = seen.get(key);
                if (had !== undefined) seen.set(key, had + 1);
                else if (seen.size < CAP) seen.set(key, 1);
                else many = true;
            },
            /** The figures, plain (JSON): { rows, blanks, numbers?: {...}, values?: {...} }. */
            stats() {
                const out = { rows, blanks };
                if (nums && !other) {
                    const unit = 10 ** places;
                    out.numbers = { count: nums, sum: Math.round(sum * unit) / unit, min, max, places };
                } else if (rows > blanks) {
                    const top = [...seen.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).slice(0, TOP);
                    out.values = { distinct: seen.size, many, top };
                }
                return out;
            }
        };
    }

    const fmt = (n, places) => Number(n).toLocaleString(undefined, { minimumFractionDigits: places, maximumFractionDigits: places });
    const pct = (part, whole) => { if (!whole) return ''; const p = (part / whole) * 100; return p > 0 && p < 1 ? '<1%' : `${Math.round(p)}%`; };
    const plural = (n, one, many) => `${fmt(n, 0)} ${n === 1 ? one : many}`;

    /**
     * What the totals row shows for a column, from its figures: { value, card } (the table's total), or null for
     * nothing. `name` the column's heading. A card line: { name, icon?, value, pct?, pick? } where pick is { is } (a value),
     * { blank: true } or { filled: true }: the table writes the search for it.
     */
    function present(stats, name) {
        if (!stats || !stats.rows) return null;
        const title = `${name} · ${plural(stats.rows, 'row', 'rows')}`;
        const blankLine = { name: 'Blank', icon: 'circle-dot-dashed', value: fmt(stats.blanks, 0), pct: pct(stats.blanks, stats.rows), pick: { blank: true } };
        if (stats.numbers) {
            const n = stats.numbers, p = n.places;
            const lines = [
                { name: 'Sum', icon: 'square-sigma', value: fmt(n.sum, p) },
                // (whole when it comes out whole, else two places)
                { name: 'Average', icon: 'divide', value: fmt(n.sum / n.count, Number.isInteger(n.sum / n.count) ? p : 2) },
                { name: 'Min', icon: 'arrow-down-to-line', value: fmt(n.min, p) },
                { name: 'Max', icon: 'arrow-up-to-line', value: fmt(n.max, p) }
            ];
            if (stats.blanks) lines.push(blankLine);
            return { value: fmt(n.sum, p), card: { title, lines } };
        }
        const v = stats.values;
        if (!v) return null;
        const filled = stats.rows - stats.blanks;
        // (every row's value its own: an id. Past CAP different values: as good as)
        const allDifferent = v.many || v.distinct === filled;
        if (allDifferent) {
            if (!stats.blanks) return null;
            return {
                value: plural(stats.blanks, 'blank', 'blank'),
                card: { title, lines: [{ name: 'Filled', icon: 'circle-check', value: fmt(filled, 0), pct: pct(filled, stats.rows), pick: { filled: true } }, blankLine] }
            };
        }
        const lines = v.top.map(([text, count]) => ({ name: text, value: fmt(count, 0), pct: pct(count, stats.rows), pick: { is: text } }));
        if (stats.blanks) lines.push(blankLine);
        const more = v.distinct - v.top.length;
        return {
            value: plural(v.distinct, 'value', 'values'),
            card: { title, lines, ...(more > 0 ? { more: `and ${plural(more, 'more value', 'more values')}` } : {}) }
        };
    }

    const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);

    /**
     * A column of records (each row's value a list of them, as a shipment's lines), shown as a heading over two columns
     * (James, 2026-12-29: "I ONLY want to show a SUM for a sub-row, if we only show 1 column selected … then that row
     * becomes a column of the Heading. otherwise, keep as is"): `#`, how many records, and either the one field's sum,
     * when the records show one field only and it is a number, or Details, the records themselves.
     *
     * recordsShape(values): over the column's values (every row's): { records, keys, single } — records: any row has
     * one; keys: the fields they show, as first seen; single: that one field when it is all and is numbers (blanks
     * aside; digits sent as text are text, as everywhere), else null.
     */
    function recordsShape(values) {
        const keys = [];
        let records = false, numbers = 0, other = false;
        for (const value of values || []) {
            if (!Array.isArray(value)) continue;
            for (const record of value) {
                if (!isRecord(record)) continue;
                records = true;
                for (const key of Object.keys(record)) {
                    if (!keys.includes(key)) keys.push(key);
                    const v = record[key];
                    if (blank(v)) continue;
                    if (typeof v === 'number' && Number.isFinite(v)) numbers += 1; else other = true;
                }
            }
        }
        return { records, keys, single: keys.length === 1 && numbers > 0 && !other ? keys[0] : null };
    }

    /** How many records a row's value holds; null when it is no list. */
    function recordsCount(value) {
        return Array.isArray(value) ? value.filter(isRecord).length : null;
    }

    /** The sum of one field over a row's records (two decimals at most); null when it is no list or has none of it. */
    function recordsSum(value, key) {
        if (!Array.isArray(value)) return null;
        let sum = 0, places = 0, any = false;
        for (const record of value) {
            const v = isRecord(record) ? record[key] : undefined;
            if (typeof v !== 'number' || !Number.isFinite(v)) continue;
            sum += v; any = true;
            const text = String(v), dot = text.indexOf('.');
            if (dot >= 0 && !/e/i.test(text)) places = Math.max(places, Math.min(2, text.length - dot - 1));
        }
        if (!any) return null;
        const unit = 10 ** places;
        return Math.round(sum * unit) / unit;
    }

    const api = { counter, present, recordsShape, recordsCount, recordsSum, TOP, CAP };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (typeof window !== 'undefined') window.ColumnSummary = api;
})();
