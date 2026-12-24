// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The Console's footer Actions menu (B20; James's agreed footer: "Back, then Actions (Chain, Export, Copy…), then the
 * status"): what you can do with the rows the tab shows, in one menu under the footer's Actions button
 * (DbmnContextMenu, the same as Query's Actions). The controls it stands for stay in the page, unseen (the toolbar's
 * Copy, Export, Chain and database buttons): each item presses its control, so every copy and export is the code it
 * always was. Each item only while its control is offered: on the data tabs. Open input in Run is the run's, not a tab's,
 * so a batch has the button on every tab (a batch opens on Requests, which has none of the others).
 * Browser: window.ConsoleActions.
 */
(function () {
    'use strict';
    const $ = id => document.getElementById(id);

    /** The rows' controls are here: a data tab is shown. */
    const onRows = () => { const bar = $('report-toolbar'); return !!bar && bar.style.display !== 'none' && !!document.querySelector('#copy-btn, #export-btn'); };
    /** A run with an input to open in Run: a batch, not a query. */
    const hasInput = () => !!window.currentBatchId && window.currentRequestMethod !== 'SQL';

    /** The items, read from the controls as they are now: [{ id, label, icon, press() }, { separator }]. */
    function items() {
        // (the size limits, worked out as the old drop-downs did on opening: a choice over its limit is shown off, with why)
        const manager = window.dynamicReportManager;
        try { if (manager) { manager.updateCopyDropdownLimits(); manager.updateExportDropdownLimits(); } } catch { /* no table yet */ }
        const out = [];
        const group = list => { const shown = list.filter(Boolean); if (shown.length) { if (out.length) out.push({ separator: true }); out.push(...shown); } };
        const option = (menu, format, excel) => {
            const el = document.querySelector(`#${menu} .export-option[data-format="${format}"]${excel ? '[data-excel-safe="true"]' : ':not([data-excel-safe="true"])'}`);
            return el || null;
        };
        const rows = onRows();
        const copy = rows && $('copy-btn');
        if (copy && !copy.disabled) {
            group([
                ['html', false, 'Copy', 'copy'], ['tsv', true, 'Copy for Excel', 'copy'], ['csv', false, 'Copy as CSV', 'copy'],
                ['csv', true, 'Copy as CSV (Excel)', 'copy'], ['markdown', false, 'Copy as Markdown', 'copy']
            ].map(([format, excel, label, icon]) => { const el = option('copy-dropdown', format, excel); return el && { id: `copy-${format}${excel ? '-x' : ''}`, label, icon, disabled: el.disabled, ...(el.disabled && el.title ? { detail: el.title } : {}), press: () => el.click() }; }));
        }
        const exp = rows && $('export-btn');
        if (exp && !exp.disabled) {
            group([['csv', false, 'Export CSV'], ['csv', true, 'Export CSV (Excel)'], ['excel', false, 'Export Excel']]
                .map(([format, excel, label]) => { const el = option('export-dropdown', format, excel); return el && { id: `export-${format}${excel ? '-x' : ''}`, label, icon: 'download', disabled: el.disabled, ...(el.disabled && el.title ? { detail: el.title } : {}), press: () => el.click() }; }));
        }
        // (the run's own input, whatever the tab shows: new JSON from it. Re-run and Reprocess, in the footer, send the same JSON)
        group([
            hasInput() && { id: 'open-input', label: 'Open input in Run', detail: 'New JSON from these rows, in the active environment', icon: 'play', press: () => window.vscode.postMessage({ type: 'console.openInput' }) }
        ]);
        const chain = rows && $('chain-btn');
        const compare = rows && $('compare-btn');
        group([
            chain && !chain.classList.contains('hidden') && { id: 'chain', label: 'Chain: these rows to another API', icon: 'link', disabled: chain.disabled, press: () => chain.click() },
            compare && !compare.classList.contains('hidden') && { id: 'query', label: 'Query or compare…', icon: 'database', disabled: compare.disabled, press: anchor => window.ConsoleCompare && window.ConsoleCompare.openFrom ? window.ConsoleCompare.openFrom(anchor) : compare.click() }
        ]);
        return out;
    }

    function open(button) {
        const list = items();
        if (!list.length || !window.DbmnContextMenu) return;
        window.DbmnContextMenu.show(button, list.map(({ press, ...item }) => item), id => {
            const chosen = list.find(i => i.id === id);
            // (after this menu has closed: a choice may open a menu of its own)
            if (chosen && chosen.press) setTimeout(() => chosen.press(button), 0);
        });
    }

    /** Shown where there is something in it: the data tabs, and every tab of a batch. */
    function follow() {
        const button = $('console-actions-btn');
        if (!button) return;
        const rows = onRows();
        button.classList.toggle('hidden', !rows && !hasInput());
        button.title = rows ? 'Copy, export, chain or query these rows' : 'Open this run\'s input in Run';
    }

    function wire() {
        const button = $('console-actions-btn');
        if (!button || button._wired) return;
        button._wired = true;
        button.addEventListener('click', () => open(button));
        const toolbar = $('report-toolbar');
        if (toolbar) new MutationObserver(follow).observe(toolbar, { attributes: true, attributeFilter: ['style', 'class'] });
        follow();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
    else wire();

    window.ConsoleActions = { items, open };
})();
