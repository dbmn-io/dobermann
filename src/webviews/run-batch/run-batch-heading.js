// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Run Batch's run heading (#470; James, 2026-11-24: "Run Batch builds the Console in one tab"): the same
 * <dbmn-run-heading> as the Console's, so the tab that becomes the run's Console already wears its line. Draws nothing.
 *
 *   the environment   its name and the header values it sends, as the Console's (a click shows "Sending To")
 *   the endpoint      its icon before the name, as the Console's: a click opens it
 *   the name          Review's Name field (#batchNameInput), kept in step both ways
 *   the tabs          Input from Validate on (its rows), Requests on Review (its requests); a tab goes to its step
 *   ⓘ                 Review's "Sending To", where the rows go
 *
 * data-transformer.js's showCSVStep calls RunBatchHeading.onStep(n). Browser: window.RunBatchHeading.
 */
(function () {
    'use strict';
    // (sending: what the host says of where the rows go, before Review shows it: header values, endpoint, URL)
    const state = { step: 1, reviewed: false, environment: null, rows: null, requests: null, sending: null };
    const heading = () => document.getElementById('run-heading');
    const nameBox = () => document.getElementById('batchNameInput');

    function rowCount() {
        const data = window.currentParsedCsvData;
        return Array.isArray(data) ? data.length : null;
    }
    function requestCount() {
        const el = document.getElementById('totalApiCallsDisplay');
        const n = el ? Number(String(el.textContent || '').replace(/[^0-9]/g, '')) : NaN;
        return Number.isFinite(n) && n > 0 ? n : null;
    }

    function draw() {
        const h = heading();
        if (!h) return;
        h.hidden = state.step < 3;
        const tabs = [];
        if (state.step >= 3) tabs.push({ id: 'input', label: 'Input', count: rowCount() === null ? undefined : rowCount() });
        // (Requests stays once Review has made them, Back or not: James, 2026-11-25; a new file starts again)
        if (state.step >= 4 || state.reviewed) tabs.push({ id: 'requests', label: 'Requests', count: requestCount() === null ? undefined : requestCount() });
        h.tabs = tabs;
        h.active = state.step === 4 ? 'requests' : 'input';
        const box = nameBox();
        h.name = box && box.value ? box.value : (box && box.placeholder) || '';
        h.unnamed = !(box && box.value);
        const sending = state.sending || {};
        h.environment = state.environment ? { name: state.environment.name, headers: sending.headers || [] } : null;
        h.endpoint = sending.endpoint || null;
        // (the environment from the moment the heading shows, at Validate: it came with Review's ask, and its link
        //  pushed the name along as Review opened. James, 2026-12-10: "NO SHIFT")
        if (!h.hidden && !state.askedEnvironment && window.vscode) {
            state.askedEnvironment = true;
            window.vscode.postMessage({ type: 'runBatch.environmentName' });
        }
    }

    function wire() {
        const h = heading();
        if (!h || h._runBatchWired) return;
        h._runBatchWired = true;
        // (the Requests tab's count as Review's API calls says it, whenever that is filled in: on a big file it comes
        //  after the step and the table's counts, and the tab showed none until Execute put one there. 2026-12-10)
        const calls = document.getElementById('totalApiCallsDisplay');
        if (calls && window.MutationObserver) new MutationObserver(() => draw()).observe(calls, { childList: true, characterData: true, subtree: true });
        h.addEventListener('dbmn-run-heading-tab', e => {
            const to = e.detail && e.detail.id === 'requests' ? 4 : 3;
            const run = window.CSVHandler;
            if (to !== state.step && run && typeof run.goToStep === 'function') run.goToStep(to);
        });
        h.addEventListener('dbmn-name-change', e => {
            const box = nameBox();
            if (!box || !e.detail) return;
            box.value = e.detail.name || '';
            box.dispatchEvent(new Event('input', { bubbles: true }));
            box.dispatchEvent(new Event('change', { bubbles: true }));
            draw();
        });
        h.addEventListener('dbmn-run-heading-info', openDetails);
        h.addEventListener('dbmn-run-heading-endpoint', () => { if (window.vscode) window.vscode.postMessage({ type: 'runBatch.openEndpoint' }); });
        // (the environment's link: Run Batch's host opens nothing yet, so it shows where the run goes)
        h.addEventListener('dbmn-run-heading-environment', () => h.dispatchEvent(new CustomEvent('dbmn-run-heading-info', { bubbles: true })));
        const box = nameBox();
        if (box) box.addEventListener('input', draw);
        draw();
    }

    /**
     * ⓘ: where the run will go, in the same window as the Console's ⓘ (<dbmn-run-details>; the agreed mock, frame 4:
     * "Sending To is under ⓘ"). Read from what Review shows of it (data-transformer.js fills these on
     * currentEnvironmentData): the environment, the URL, the header values it sends, how many requests.
     */
    function openDetails() {
        const text = id => { const e = document.getElementById(id); return e ? (e.textContent || '').trim() : ''; };
        const warning = document.getElementById('executionWarning');
        const total = Number(text('totalApiCallsDisplay').replace(/[^0-9]/g, '')) || null;
        const sending = state.sending || {};
        const shown = [...document.querySelectorAll('.execution-variable-stat')].map(item => ({
            name: (item.querySelector('.stat-label') || {}).textContent || '',
            value: (item.lastElementChild || {}).textContent || ''
        })).filter(pair => pair.name);
        // (Review's when it has drawn them; before Review, the host's)
        const headers = shown.length ? shown : (sending.headers || []);
        const reviewUrl = text('executionFullUrl');
        const url = reviewUrl && !/Loading/.test(reviewUrl) ? reviewUrl : (sending.url || reviewUrl);
        const box = nameBox();
        const el = document.createElement('dbmn-run-details');
        el.details = {
            name: box ? box.value : '',
            environment: { name: (state.environment && state.environment.name) || text('executionEnvironment'), production: !!warning && !warning.classList.contains('hidden') },
            url,
            kind: 'batch', requests: total, planned: true,
            headers
        };
        if (window.DbmnModal && window.DbmnModal.alert) window.DbmnModal.alert({ title: 'Sending to', body: el, okLabel: 'Close' });
    }

    window.addEventListener('message', event => {
        const m = event.data;
        if (m && m.type === 'currentEnvironmentData' && m.environment) {
            state.environment = m.environment;
            if (Array.isArray(m.headerVariables)) state.sending = Object.assign({}, state.sending, { headers: m.headerVariables.map(v => ({ name: v.name, value: v.value })) });
            draw();
        }
        // (the heading's own ask, heard by nothing else, so Map's date reading is left as it is: the name, the header
        //  values, the endpoint and the URL)
        if (m && m.type === 'runBatch.environmentName') {
            if (m.name && !state.environment) state.environment = { name: m.name };
            state.sending = Object.assign({}, state.sending, { headers: Array.isArray(m.headers) ? m.headers : [], endpoint: m.endpoint || null, url: m.url || '' });
            draw();
        }
    });
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
    else wire();

    window.RunBatchHeading = {
        onStep(n) {
            state.step = n;
            if (n >= 4) state.reviewed = true;
            if (n === 1) state.reviewed = false;
            draw();
        },
        refresh: draw
    };
})();
