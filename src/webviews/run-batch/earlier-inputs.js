// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Run Batch's Earlier tab: the rows this endpoint's last batches were run with, kept on this device as Execute was
 * clicked (services/run-values, BatchInputsHistory). James, 2026-12-22: "show me the last things that we run the batch
 * for… quite often I might just be reprocessing an order… push it in push it in".
 *
 * The Source step opens on it when there are any. A click on a batch puts its rows in as a paste would, and the run
 * goes on to Map, as a chained Run Batch does (chain-preload.js): the endpoint's own mapping and functions apply as
 * they always do. Execute says where the rows came from again (sourceOf), while the rows loaded are still the input.
 */
(function () {
    'use strict';

    /** { csv, source }: the batch whose rows were loaded */
    let loaded = null;

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    /** When a batch was run: its time today, "yesterday" and its time, else its day and time. */
    function when(at) {
        const d = new Date(at);
        const now = new Date();
        const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
        if (at >= today) return 'Today ' + time;
        if (at >= today - 86400000) return 'Yesterday ' + time;
        return d.toLocaleDateString([], { day: 'numeric', month: 'short' }) + ' ' + time;
    }

    /** The tab and its panel, made once, first among the Source step's tabs. */
    function tabAndPanel() {
        let tab = document.querySelector('#data-input-tabs .tab-item[data-tab="earlier"]');
        let panel = document.getElementById('tabPanelEarlier');
        if (tab && panel) return { tab, panel };
        const tabs = document.getElementById('data-input-tabs');
        const content = document.querySelector('#csvUploadStep .tab-content');
        if (!tabs || !content) return null;
        tab = el('div', 'tab-item');
        tab.dataset.tab = 'earlier';
        tab.appendChild(el('span', 'tab-label', 'Earlier Batches'));
        tab.addEventListener('click', () => { if (window.CSVHandler && window.CSVHandler.switchTab) window.CSVHandler.switchTab('earlier'); });
        tabs.insertBefore(tab, tabs.firstChild);
        panel = el('div', 'tab-panel hidden earlier-inputs');
        panel.id = 'tabPanelEarlier';
        content.insertBefore(panel, content.firstChild);
        return { tab, panel };
    }

    /** A file chosen or rows pasted while the Earlier tab is open: their own tab first, so Import Data reads them. */
    function watchOtherWaysIn() {
        const toTab = name => {
            const h = window.CSVHandler;
            const s = h && (h.csvState || (h.getState && h.getState()));
            if (s && s.activeTab === 'earlier' && h.switchTab) h.switchTab(name);
        };
        const file = document.getElementById('csvModalFileInput');
        // (on the input itself: before the page's own handler, which listens on the document)
        if (file && !file.dataset.earlierWatch) {
            file.dataset.earlierWatch = '1';
            file.addEventListener('change', () => toTab('file'));
        }
        const area = document.getElementById('csvPasteArea');
        if (area && !area.dataset.earlierWatch) {
            area.dataset.earlierWatch = '1';
            area.addEventListener('input', () => toTab('paste'));
        }
    }

    /** This endpoint's earlier batches (newest first): the tab, opened, when there are any; none, no tab. */
    function show(inputs) {
        const list = Array.isArray(inputs) ? inputs.filter(i => i && typeof i.csv === 'string') : [];
        const existing = document.querySelector('#data-input-tabs .tab-item[data-tab="earlier"]');
        if (!list.length) {
            if (existing) existing.remove();
            const panel = document.getElementById('tabPanelEarlier');
            if (panel) panel.remove();
            return;
        }
        const parts = tabAndPanel();
        if (!parts) return;
        watchOtherWaysIn();
        const { panel } = parts;
        panel.textContent = '';
        panel.appendChild(el('p', 'earlier-inputs-says', 'Start from the rows an earlier batch was run with. Map, Validate and Review follow as before.'));
        const table = document.createElement('dbmn-table');
        table.className = 'earlier-inputs-table';
        panel.appendChild(table);
        table.columns = [
            { id: 'when', name: 'Run' },
            { id: 'source', name: 'Rows from' },
            { id: 'rows', name: 'Rows', type: 'number' },
            { id: 'columns', name: 'Columns', type: 'number' }
        ];
        table.rows = list.map((input, index) => ({ index, when: when(input.at), source: input.source, rows: input.rows, columns: input.columns }));
        table.addEventListener('dbmn-table-row', event => {
            const row = event.detail && event.detail.row;
            if (row && list[row.index]) use(list[row.index]);
        });
        // (opened on it: nothing else is in the Source step yet when the page first hears of them)
        const h = window.CSVHandler;
        const state = h && (h.csvState || (h.getState && h.getState()));
        const empty = !state || !state.tabData || (!state.tabData.file.hasData && !state.tabData.paste.hasData);
        if (h && h.switchTab && empty && (!state || state.modalStep === 1)) h.switchTab('earlier');
    }

    /** A batch's rows in, as a paste, and on to Map (as chain-preload.js does). */
    function use(input) {
        const h = window.CSVHandler;
        const area = document.getElementById('csvPasteArea');
        if (!h || !area) return;
        if (h.resetCSVModal) h.resetCSVModal();
        if (h.switchTab) h.switchTab('paste');
        area.value = input.csv;
        loaded = { csv: input.csv.trim(), source: input.source };
        if (h.handlePasteAreaChange) h.handlePasteAreaChange();
        setTimeout(function () {
            const s = h.csvState || (h.getState && h.getState());
            if (s && s.modalStep === 1 && h.goToNextStep) h.goToNextStep();
        }, 0);
    }

    /** Where Execute's rows came from: the earlier batch's own, while its rows are still the input (Validate's fixes or not). */
    function sourceOf() {
        const area = document.getElementById('csvPasteArea');
        if (!loaded || !area) return undefined;
        return area.value.trim() === loaded.csv ? loaded.source : undefined;
    }

    /** What Execute keeps of its rows, when they are small enough (the host keeps up to 64 KB of CSV a batch). */
    function batchInput(csv, rows, columns) {
        const text = String(csv || '').split('\n').filter(line => line.trim()).join('\n');
        if (!text || text.length > 64 * 1024) return undefined;
        const source = sourceOf();
        return source ? { csv: text, rows, columns, source } : { csv: text, rows, columns };
    }

    window.EarlierInputs = { show, use, sourceOf, batchInput };
})();
