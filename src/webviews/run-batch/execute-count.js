// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Validate's Execute says how many requests it sends: "Execute 12 requests" (James, 2026-12-24). Going past Review,
 * the count is the one sign that rows are grouped into requests as meant. The host counts them (runBatch.count, the
 * same plan as Review's) after each change; past MOST_ROWS the button says Execute, so a large file is never slowed.
 *
 *   window.ExecuteCount.changed()   // Validate's rows were loaded or edited (dt-data-entry-grid.js refreshGridIssues)
 *   window.ExecuteCount.label()     // what Execute says on Validate now
 */
(function () {
    'use strict';
    const MOST_ROWS = 5000;
    let asked = 0;
    let requests = null;
    let timer = null;

    const label = () => (requests ? `Execute ${requests.toLocaleString()} request${requests === 1 ? '' : 's'}` : 'Execute');

    function set(count) {
        requests = count;
        if (window.CSVHandler && window.CSVHandler.updateCSVNavigationButtons) window.CSVHandler.updateCSVNavigationButtons();
    }

    function ask() {
        const state = window.CSVHandler && window.CSVHandler.csvState;
        const grid = window.DTDataEntryGrid;
        if (!state || state.modalStep !== 3 || !grid) return;
        asked += 1;   // (an answer to an earlier question is out of date)
        const csv = (state.gridDataModel || []).length <= MOST_ROWS ? grid.getGridDataAsCSV() : null;
        if (!csv) { set(null); return; }
        const lines = csv.split('\n').filter(line => line.trim()).map(line => window.DTTypeCoercion.parseCSVLine(line));
        window.vscode.postMessage({
            type: 'runBatch.count',
            ask: asked,
            parsedData: { headers: lines[0], rows: lines.slice(1) },
            mappings: (state.gridTemplateVariables || []).map(v => ({ variable: v.name, column: v.name, dataType: v.dataType || 'string' })),
            // (Rows per request as Review has it now, when it was changed there)
            uiArrayConfig: state.selectedArrayPath && state.arrayRepetition ? { arrayPath: state.selectedArrayPath, maxRepetitions: state.arrayRepetition } : null,
            queryParamRepetition: window.DTDataPreview.getQueryRepetitionForBackend()
        });
    }

    function changed() {
        if (window.TableTarget && window.TableTarget.on()) return;   // (into a table: nothing is sent)
        clearTimeout(timer);
        timer = setTimeout(ask, 250);
    }

    window.addEventListener('message', event => {
        const m = event.data || {};
        if (m.type === 'runBatch.count' && m.ask === asked) set(m.requests || null);
    });

    window.ExecuteCount = { changed, label };
})();
