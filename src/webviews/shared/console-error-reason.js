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

    /** The Error tab's Reason column. Not part of any view; the tab always adds it first. */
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
    function withReasonColumn(rows, columns) {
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
        const column = (id, name) => ({ id, name, type: 'string', sortable: true, filterable: true, parent: null });
        const ours = [column(REASON_COLUMN_ID, 'Reason')].concat(ruled ? [column(SEVERITY_COLUMN_ID, 'Severity'), column(RULE_COLUMN_ID, 'Rule')] : []);
        const mine = new Set([REASON_COLUMN_ID, SEVERITY_COLUMN_ID, RULE_COLUMN_ID]);
        return ours.concat((columns || []).filter(c => !c || !mine.has(c.id)));
    }

    return { REASON_COLUMN_ID, SEVERITY_COLUMN_ID, RULE_COLUMN_ID, isError, ruleOf, severityOf, reasonFor, withReasonColumn };
}));
