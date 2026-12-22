// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Console error reasons (#428) — why a transaction is on the Error tab, in words.
 *
 * A transaction is an error for one of two kinds of reason, and from the response alone
 * they look nothing alike:
 *
 *   - the server said no (a 4xx / 5xx, or no answer): the response is an error response;
 *   - the server said yes, but a response rule (#62) found the body says it failed: the
 *     response is a perfectly good 200, the same shape as the ones on the Completed tab.
 *
 * The second kind used to show a bare ERROR beside a 200, and a user spent a day hunting
 * for what had "flipped" good transactions (#428). So a rule's flag is named wherever it is
 * seen: the reason and the rule under the request window's header, and on the Error tab a
 * Reason column first, then Severity (Error or Warning) and Rule.
 *
 * The saved status stays 'error' for both an Error and a Warning: Reprocess, Resume, the error
 * limit and the counts all read it. The rule, and which of the two, is `metadata.rule`.
 *
 * Pure — no DOM, no globals — so it loads in the webview (window.ConsoleErrorReason) and
 * in Node for tests (module.exports).
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    }
    if (root && typeof root === 'object') {
        root.ConsoleErrorReason = api;
    }
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    /**
     * The Error tab's Reason column, and Severity and Rule (#62). They start first in a View, and are then the View's
     * own columns: moved, hidden and kept like any other (James, 2026-12-16: "Why can't I move the reason column").
     */
    const REASON_COLUMN_ID = '__reason';
    /** #62: the Error tab's Severity and Rule columns, beside Reason, when a response rule flagged a row. */
    const SEVERITY_COLUMN_ID = '__severity';
    const RULE_COLUMN_ID = '__rule';

    function statusOf(tx) {
        return String((tx && (tx.status || (tx.metadata && tx.metadata.status))) || '').toLowerCase();
    }

    function isError(tx) {
        const status = statusOf(tx);
        return status === 'error' || status === 'failed';
    }

    /** #62: the response rule that flagged this error ({ when, flag, savedOn }), or null. */
    function ruleOf(tx) {
        const rule = isError(tx) && tx.metadata ? tx.metadata.rule : null;
        return rule && typeof rule.when === 'string' ? rule : null;
    }

    /** #62: Error or Warning, for an error a rule flagged; '' for any other. */
    function severityOf(tx) {
        const rule = ruleOf(tx);
        return rule ? (rule.flag === 'warning' ? 'Warning' : 'Error') : '';
    }

    /**
     * Why this transaction is an error, or '' when it is not one. The saved message first
     * (a failed test's says which test, and why); else the HTTP status; else no answer.
     */
    function reasonFor(tx) {
        if (!isError(tx)) return '';
        const message = tx.metadata && tx.metadata.errorMessage;
        if (message) return String(message);
        const http = tx.httpStatus;
        if (typeof http === 'number' && http >= 400) return `HTTP ${http}`;
        if (http === undefined || http === null || http === '-' || http === 'ERROR' || http === 0) return 'No response';
        return 'Error';
    }

    /**
     * The Error tab's rows and columns with the Reason column first. Each row carries the
     * response it came from (`__response`, from extractRowsForView); rows without one get
     * an empty reason. Returns a new column list; the rows gain the `__reason` value.
     */
    const LABELS = { __reason: 'Reason', __severity: 'Severity', __rule: 'Rule' };

    /** The columns the Error tab adds for these rows: Reason, and Severity and Rule when a rule flagged any. */
    function addedFor(rows) {
        const ruled = (rows || []).some(row => row && ruleOf(row.__response));
        return [REASON_COLUMN_ID].concat(ruled ? [SEVERITY_COLUMN_ID, RULE_COLUMN_ID] : []);
    }

    /**
     * Puts the Error tab's columns into a View the first time they apply to it: first, or after the ones it already
     * has. A View remembers which it was given (`errorColumns`), so one moved stays where it was put and one hidden
     * stays hidden. True when the View changed (and should be saved).
     */
    function placeInView(view, rows) {
        if (!view || view.isReadOnly) return false;
        const given = Array.isArray(view.errorColumns) ? view.errorColumns : [];
        const columns = Array.isArray(view.columns) ? view.columns : (view.columns = []);
        const fresh = addedFor(rows).filter(id => !given.includes(id) && !columns.some(c => c && c.id === id));
        if (!fresh.length) return false;
        let at = 0;
        columns.forEach((c, i) => { if (c && LABELS[c.id]) at = i + 1; });
        columns.splice(at, 0, ...fresh.map(id => ({ id, source: 'current' })));
        view.errorColumns = given.concat(fresh.filter(id => !given.includes(id)));
        return true;
    }

    /**
     * The Error tab's rows and columns with Reason, Severity and Rule: each row gains their values (from its
     * `__response`, from extractRowsForView; empty without one). Those the columns hold keep their place and get
     * their names; those `given` doesn't list (a View that never had them, or none) go first. Returns a new list.
     */
    function withReasonColumn(rows, columns, given) {
        let ruled = false;
        for (const row of rows || []) {
            if (!row || typeof row !== 'object') continue;
            row[REASON_COLUMN_ID] = reasonFor(row.__response);
            // #62: Severity and Rule, when a rule flagged any of them
            const rule = ruleOf(row.__response);
            row[SEVERITY_COLUMN_ID] = severityOf(row.__response);
            row[RULE_COLUMN_ID] = rule ? rule.when : '';
            if (rule) ruled = true;
        }
        const column = id => ({ id, name: LABELS[id], type: 'string', sortable: true, filterable: true, parent: null });
        const list = (columns || []).map(c => (c && LABELS[c.id] ? Object.assign({}, c, { name: LABELS[c.id] }) : c));
        const had = Array.isArray(given) ? given : [];
        const ours = [REASON_COLUMN_ID].concat(ruled ? [SEVERITY_COLUMN_ID, RULE_COLUMN_ID] : [])
            .filter(id => !had.includes(id) && !list.some(c => c && c.id === id));
        return ours.map(column).concat(list);
    }

    return { REASON_COLUMN_ID, SEVERITY_COLUMN_ID, RULE_COLUMN_ID, isError, ruleOf, severityOf, reasonFor, placeInView, withReasonColumn };
}));
