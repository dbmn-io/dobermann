// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * What you can do with a run, in two places (James, 2026-12-26):
 *  - beside the search, what takes the rows away: Copy and Export, each an icon that acts at once (Copy; Export CSV)
 *    and an arrow for its other formats;
 *  - in the footer, what comes next: Open input in Run (a batch's own input, new JSON), Chain (console-chain.js) and
 *    Query (console-compare.js). They stay put on every tab: one that can't act is off, and its hover text says why.
 * The formats are the options kept in the page, unseen (#copy-dropdown, #export-dropdown): each choice presses its
 * option, so every copy and export is the code it always was. Browser: window.ConsoleActions.
 */
(function () {
    'use strict';
    const $ = id => document.getElementById(id);

    /** A run with an input to open in Run: a batch, not a query. */
    const hasInput = () => !!window.currentBatchId && window.currentRequestMethod !== 'SQL';

    // (the first of each is the one its icon does)
    const FORMATS = {
        copy: [['html', false, 'Copy'], ['tsv', true, 'Copy for Excel'], ['csv', false, 'Copy as CSV'], ['csv', true, 'Copy as CSV (Excel)'], ['markdown', false, 'Copy as Markdown']],
        export: [['csv', false, 'Export CSV'], ['csv', true, 'Export CSV (Excel)'], ['excel', false, 'Export Excel']]
    };
    const ICON = { copy: 'copy', export: 'download' };

    /** Copy's or Export's formats as they are now: [{ id, label, icon, disabled, detail?, press() }]. */
    function formats(kind) {
        // (the size limits, worked out as it opens: a choice over its limit is shown off, with why)
        const manager = window.dynamicReportManager;
        try { if (manager) { if (kind === 'copy') manager.updateCopyDropdownLimits(); else manager.updateExportDropdownLimits(); } } catch { /* no table yet */ }
        return FORMATS[kind].map(([format, excel, label]) => {
            const el = document.querySelector(`#${kind}-dropdown .export-option[data-format="${format}"]${excel ? '[data-excel-safe="true"]' : ':not([data-excel-safe="true"])'}`);
            return el && { id: `${kind}-${format}${excel ? '-x' : ''}`, label, icon: ICON[kind], disabled: el.disabled, ...(el.disabled && el.title ? { detail: el.title } : {}), press: () => el.click() };
        }).filter(Boolean);
    }

    function openFormats(kind, button) {
        const list = formats(kind);
        if (!list.length || !window.DbmnContextMenu) return;
        window.DbmnContextMenu.show(button, list.map(({ press, ...item }) => item), id => {
            const chosen = list.find(i => i.id === id);
            if (chosen) chosen.press();
        });
    }

    /** The icon: its first format at once; too many rows for it, and the formats open, saying so. */
    function act(kind, button) {
        const first = formats(kind)[0];
        if (first && !first.disabled) first.press();
        else openFormats(kind, button);
    }

    /** Open input in Run is a batch's: there on every tab of one, and on no other run. */
    function refresh() {
        const button = $('open-input-btn');
        if (button) button.classList.toggle('hidden', !hasInput());
    }

    function wire() {
        for (const kind of ['copy', 'export']) {
            $(`${kind}-btn`)?.addEventListener('click', e => act(kind, e.currentTarget));
            $(`${kind}-more-btn`)?.addEventListener('click', e => openFormats(kind, e.currentTarget));
        }
        $('open-input-btn')?.addEventListener('click', () => window.vscode.postMessage({ type: 'console.openInput' }));
        refresh();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
    else wire();

    window.ConsoleActions = { formats, refresh };
})();
