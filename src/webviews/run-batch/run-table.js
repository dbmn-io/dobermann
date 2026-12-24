// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Run's table (James, 2026-12-24: "we just go straight to the table"): Run Batch's page opened on Validate's grid, for
 * one row or many, with Review its only other step. The host sends what the first row opens with and what each column
 * was given before (screens/run-batch/run-batch.controller.ts postRunTable). The table always ends in an empty row
 * (dt-data-entry-grid.js keepEmptyRow), which is never sent or counted.
 *
 *   window.RunTable.on()       is this page Run's?
 *   window.RunTable.rows()     the rows with something in them
 *   window.RunTable.canRun()   is there a row to send (with only optional columns, a run with none filled in is one)
 */
(function () {
    'use strict';
    const on = () => !!document.body && document.body.dataset.start === 'table';
    const grid = () => window.DTDataEntryGrid;
    let opened = false;
    let offered = {};

    /** The host's runBatch.table: the first time, the row it opens on; again (another variant), only what is offered. */
    function open(message) {
        offered = message.offered || {};
        grid().showRunRows(opened ? null : message.values || {}, message.timezone);
        if (opened) return;
        opened = true;
        window.CSVHandler.enterDataMode();
        grid().holdFirstCell();
    }

    window.RunTable = {
        on,
        open,
        offeredFor: name => offered[name] || [],
        rows: () => grid().filledRowCount(),
        canRun: () => grid().filledRowCount() > 0 || grid().runsBlank()
    };
})();
