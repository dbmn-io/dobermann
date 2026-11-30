// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A column with functions: the file's value (In) kept with the run, beside the value sent (Out). Dobermann issue 18.
 *
 * Run Batch's Map can put functions on a mapped column (trim, upper case, replace…), so what is stored and sent can
 * differ from what the file held. Validate shows the pair under the variable's name. At Execute the file's value goes
 * into the batch's own input file as one more column, named `in:<variable>`, just before the variable's own column:
 *
 *     sku, in:uom, uom, qty
 *     A-1, each,   EA,  4
 *
 * Nothing maps to an `in:` column, so it is never sent; it travels wherever the batch's file does (resume, reprocess,
 * a copy, an export of the workspace). The Console's Input tab reads it back as In, under the variable's name, with the
 * variable's own column as Out; its export and Chain name the two `<variable>.in` and `<variable>` (Out keeps the
 * plain name, so an exported file still maps by name when it is loaded again).
 *
 * One definition of the name, shared by Run Batch (writes it), the Console page (shows it) and its host (exports it).
 */
(function (root, factory) {
    const api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (typeof window !== 'undefined') window.InputInOut = api;
})(this, function () {
    'use strict';

    const PREFIX = 'in:';

    /** The input file's column for a variable's In. */
    function inKey(variable) { return PREFIX + variable; }

    /** The variable an In column belongs to, or null for any other column. */
    function variableOf(key) {
        return typeof key === 'string' && key.length > PREFIX.length && key.indexOf(PREFIX) === 0 ? key.slice(PREFIX.length) : null;
    }

    /** The variables that have both columns among these keys: the ones shown as In and Out. */
    function paired(keys) {
        const all = new Set(keys);
        const out = new Set();
        (keys || []).forEach(key => { const v = variableOf(key); if (v !== null && all.has(v)) out.add(v); });
        return out;
    }

    /** These keys with each In just before its Out; every other key where it was. */
    function ordered(keys) {
        const pairs = paired(keys);
        const out = [];
        (keys || []).forEach(key => {
            const v = variableOf(key);
            if (v !== null && pairs.has(v)) return;          // placed with its Out
            if (pairs.has(key)) out.push(inKey(key));
            out.push(key);
        });
        return out;
    }

    /** A column's name outside the table (an export's heading, Chain, a request's input rows): `uom.in` for In. */
    function label(key, keys) {
        const v = variableOf(key);
        return v !== null && paired(keys || [key, v]).has(v) ? v + '.in' : key;
    }

    /**
     * Rows on their way to the run, each with its In columns added before their Out. `kept` is
     * { variable: [the file's value for each row] }; a list that is not one-for-one with the rows is left out
     * (never a value beside the wrong row).
     */
    function withFileValues(rows, kept) {
        if (!Array.isArray(rows) || !kept) return rows;
        const names = Object.keys(kept).filter(name => Array.isArray(kept[name]) && kept[name].length === rows.length);
        if (!names.length) return rows;
        return rows.map((row, i) => {
            const made = {};
            Object.keys(row).forEach(key => {
                if (names.indexOf(key) >= 0) { const value = kept[key][i]; made[inKey(key)] = value === null || value === undefined ? '' : String(value); }
                made[key] = row[key];
            });
            return made;
        });
    }

    return { PREFIX, inKey, variableOf, paired, ordered, label, withFileValues };
});
