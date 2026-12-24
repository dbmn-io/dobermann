// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Run's table (James, 2026-12-24: "we just go straight to the table"): Run Batch's page opened on Validate's grid, for
 * one row or many, with Review its only other step. The host sends what the environment fills in, what each column was
 * given before in any endpoint, then this variant's (or endpoint's) last runs (run-batch.controller.ts postRunTable):
 * the history's own, a run's rows read when it is loaded. The table always ends in an empty row (dt-data-entry-grid.js keepEmptyRow), which is never sent or
 * counted; a first row that opened with values in it is that row until it is changed.
 *
 * Nothing run before is filled in by itself: it is offered (James, 2026-12-24). With several fields the Recent inputs
 * list is open, whole runs at a time; with one field, that field's own list is.
 *
 *   window.RunTable.on()           is this page Run's?
 *   window.RunTable.rows()         the rows with something in them
 *   window.RunTable.canRun()       is there a row to send (with only optional columns, a run with none filled in is one)
 *   window.RunTable.touched()      were rows typed or changed since it opened, or since recent runs were loaded?
 *   window.RunTable.offeredFor(name)   a field's earlier values, each { value, hint: '2 min ago · Item master' }
 */
(function () {
    'use strict';
    const MINUTE = 60000;
    const FRESH = 15 * MINUTE;
    const on = () => !!document.body && document.body.dataset.start === 'table';
    const grid = () => window.DTDataEntryGrid;
    const list = () => document.getElementById('runRecent');
    let opened = false;
    let offered = {};
    let recent = [];
    /** The rows as the table opened, or as recent runs were loaded: the same still, nothing typed is lost by a load. */
    let asGiven = '[]';

    function ago(at) {
        const m = Math.max(0, Math.round((Date.now() - at) / MINUTE));
        if (m < 1) return 'just now';
        if (m < 60) return `${m} min ago`;
        const h = Math.round(m / 60);
        if (h < 24) return h === 1 ? '1 hour ago' : `${h} hours ago`;
        const d = Math.round(h / 24);
        return d === 1 ? 'yesterday' : `${d} days ago`;
    }
    const touched = () => { const now = JSON.stringify(grid().filledRows()); return now !== '[]' && now !== asGiven; };

    const count = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
    /** A run in a line: its first request (the values outside its lists) and how many more, then its lines or the others. */
    function itemOf(run) {
        const { headings, lines } = grid().describeRows(run.head);
        const requests = run.requests || (headings.length > 1 ? 0 : 1);   // (0: how many is not known, but more than one)
        const more = requests > 1 ? ` and ${(requests - 1).toLocaleString()} more` : requests ? '' : ' and more';
        const size = requests > 1 ? [count(requests, 'request'), run.rows !== requests && count(run.rows, 'row')] : [run.rows > 1 && count(run.rows, 'line')];
        return { id: run.id, title: (headings[0] || lines[0] || '') + more,
            detail: requests !== 1 && headings.length > 1 ? headings.slice(1).join(',  ') : headings[0] ? lines.join(',  ') : '',
            when: [...size, ago(run.at)].filter(Boolean).join(' · '), fresh: Date.now() - run.at < FRESH };
    }
    function showRecent() { const l = list(); if (l) l.items = recent.map(itemOf); }

    /**
     * The host's runBatch.table: the first time, the row it opens on; again (another variant; `refresh`, back in this
     * tab after a run in another), only what is offered.
     */
    function open(message) {
        offered = message.offered || {};
        if (message.refresh) return;
        grid().showRunRows(opened ? null : message.values || {}, message.timezone);
        if (!opened) {
            opened = true;
            asGiven = JSON.stringify(grid().filledRows());
            window.CSVHandler.enterDataMode();
        }
        grid().holdFirstCell();
        if (touched()) return;
        if (message.open) grid().offerIn(message.open);
    }

    /** The host's runBatch.recent: the runs, read from the history. The list opens by itself only over an untouched table. */
    function showRuns(message) {
        recent = Array.isArray(message.runs) ? message.runs : [];
        showRecent();
        if (message.open && list() && !touched()) list().open();
    }

    const ask = (ids, again) => window.vscode.postMessage({ type: 'runBatch.loadRecent', ids, again });
    /** The runs' rows, from the host: in place of what the table opened on or last loaded; after anything typed. */
    function loadRows(message) {
        const rows = message.rows || [];
        if (!rows.length) return;
        const keep = !message.again && touched();
        grid().loadRunRows(rows, keep);
        if (!keep) asGiven = JSON.stringify(grid().filledRows());
        if (message.again) window.CSVHandler.startDataLoading();
    }

    /** Execute on one of the list: its rows, new JSON built from them, through Execute with its checks and the production warning. */
    async function executeInput(id) {
        if (touched()) {
            const sure = await window.DbmnModal.confirm({ title: 'Execute this input', confirmLabel: 'Execute',
                body: 'Only the recent input is sent. The rows you typed are taken off the table and are not sent.' });
            if (!sure) return;
        }
        ask([id], true);
    }

    document.addEventListener('dbmn-recent-load', e => ask(e.detail.ids, false));
    document.addEventListener('dbmn-recent-run', e => { executeInput(e.detail.id); });
    document.addEventListener('dbmn-recent-open', showRecent);   // (how long ago, as it is now)
    // (back in this tab: a run in another one may have given a field a newer value)
    window.addEventListener('focus', () => { if (on() && opened && !(list() && list().isOpen)) window.vscode.postMessage({ type: 'runBatch.memory' }); });

    window.RunTable = {
        on,
        open,
        showRuns,
        loadRows,
        touched,
        offeredFor: name => (offered[name] || []).map(o => ({ value: o.value, hint: [ago(o.at), o.here ? 'this endpoint' : o.endpoint].filter(Boolean).join(' · ') })),
        rows: () => grid().filledRowCount(),
        canRun: () => grid().filledRowCount() > 0 || grid().runsBlank()
    };
})();
