// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Run's table (James, 2026-12-24: "we just go straight to the table"): Run Batch's page opened on Validate's grid, for
 * one row or many, with Review its only other step. The host sends what the environment fills in, what each column was
 * given before in any endpoint, and what this variant (or endpoint) was last run with (run-batch.controller.ts
 * postRunTable). The table always ends in an empty row (dt-data-entry-grid.js keepEmptyRow), which is never sent or
 * counted.
 *
 * Nothing run before is filled in by itself: it is offered (James, 2026-12-24). With several fields the Recent runs
 * list is open, whole records at a time; with one field, that field's own list is.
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

    /** A record in a line: what it is (the values outside its lists), and its lines. */
    function itemOf(record, id) {
        const { heading, lines } = grid().describeRows(record.rows);
        const n = record.rows.length;
        return { id: String(id), title: heading || lines[0] || '', detail: heading ? lines.join(',  ') : '',
            when: `${n > 1 ? `${n} lines · ` : ''}${ago(record.at)}`, fresh: Date.now() - record.at < FRESH };
    }
    function showRecent() { const l = list(); if (l) l.items = recent.map(itemOf); }

    /**
     * The host's runBatch.table: the first time, the row it opens on; again (another variant; `refresh`, back in this
     * tab after a run in another), only what is offered.
     */
    function open(message) {
        offered = message.offered || {};
        recent = Array.isArray(message.recent) ? message.recent : [];
        showRecent();
        if (message.refresh) return;
        grid().showRunRows(opened ? null : message.values || {}, message.timezone);
        if (!opened) {
            opened = true;
            asGiven = JSON.stringify(grid().filledRows());
            window.CSVHandler.enterDataMode();
        }
        grid().holdFirstCell();
        if (touched()) return;
        if (message.open === 'recent' && list()) list().open();
        else if (message.open) grid().offerIn(message.open);
    }

    /** Records into the table: in place of what it opened on or last loaded; after anything typed. */
    function load(ids, instead) {
        const rows = ids.flatMap(id => (recent[Number(id)] ? recent[Number(id)].rows : []));
        if (!rows.length) return;
        const keep = !instead && touched();
        grid().loadRunRows(rows, keep);
        if (!keep) asGiven = JSON.stringify(grid().filledRows());
    }

    /** Run again: the record sent as it was, through Execute, with its checks and the production warning. */
    async function runAgain(id) {
        if (touched()) {
            const sure = await window.DbmnModal.confirm({ title: 'Run again', confirmLabel: 'Run again',
                body: 'Only the recent run is sent. The rows you typed are taken off the table and are not sent.' });
            if (!sure) return;
        }
        load([id], true);
        window.CSVHandler.startDataLoading();
    }

    document.addEventListener('dbmn-recent-load', e => load(e.detail.ids));
    document.addEventListener('dbmn-recent-run', e => { runAgain(e.detail.id); });
    document.addEventListener('dbmn-recent-open', showRecent);   // (how long ago, as it is now)
    // (back in this tab: a run in another one may have given a field a newer value)
    window.addEventListener('focus', () => { if (on() && opened && !(list() && list().isOpen)) window.vscode.postMessage({ type: 'runBatch.memory' }); });

    window.RunTable = {
        on,
        open,
        touched,
        offeredFor: name => (offered[name] || []).map(o => ({ value: o.value, hint: [ago(o.at), o.here ? 'this endpoint' : o.endpoint].filter(Boolean).join(' · ') })),
        rows: () => grid().filledRowCount(),
        canRun: () => grid().filledRowCount() > 0 || grid().runsBlank()
    };
})();
