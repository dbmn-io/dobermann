// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Paging a single GET by its System's rule (James, 2026-12-19; host: screens/console/console-paging.ts).
 *
 * The GET ran as written. When its response says there are more rows than it sent, the host says
 * so (`pagingOffer`) and the footer offers them: the box reads "More to get · 50 of 75,874 rows",
 * with Next page and Get pages…: how many pages, all of them to start with, at the API's own page size or
 * the System's override (never asked, never set otherwise: James, 2026-12-20, "people need to
 * know the impact they are having on the system: the number of calls, and the potential size of each
 * response"), the size of each in the warning colour when it is large. Either sends `getPages`; the
 * run becomes a paged batch from the first page, whose Console takes this tab.
 *
 * A paged batch (Completed, more to get) has the same Get pages… in place of the old Pagination
 * window: its facts are asked for as it opens (`pagingFacts`); at the batch's own page size, the next
 * pages, or all still to get.
 *
 * A Run Batch of a GET whose requests got fewer rows than their responses say (James, 2026-12-22: three items of 50
 * at a page of 20 gave 60 rows of 150, and nothing said so): the host says so when it ends (`rowsPagingOffer`), the
 * box reads "More to get · 3 requests · 60 of 150 rows", and Get the rest… asks for those pages, one call each, into
 * the batch. Nothing is fetched until asked.
 */
(function () {
    'use strict';
    /** A page over this many bytes is large: its weight is shown in the warning colour. */
    const LARGE_PAGE = 10 * 1024 * 1024;
    let offer = null;
    /** A Run Batch's requests with pages still to get (RowsPagingOffer), or null. */
    let rows = null;
    let busy = false;
    /** Get pages… clicked on a batch: its offer is on the way. */
    let askedBatch = false;

    function send(type, payload) {
        const v = window.vscode;
        if (!v) return;
        v.postMessage({ type, correlationId: `${type}_${Date.now()}`, timestamp: Date.now(), source: 'webview', target: 'extension', payload: payload || {} });
    }
    const executionId = () => window.currentExecutionId || (window.CONSOLE_PAGE && CONSOLE_PAGE.EXECUTION_ID);
    const n = (value) => Number(value).toLocaleString();
    const nextBtn = () => document.getElementById('next-page-btn');
    const pagesBtn = () => document.getElementById('get-pages-btn');
    const restBtn = () => document.getElementById('get-rest-btn');

    /** "about 4 MB each" (KB under a megabyte). */
    function weight(bytes) {
        if (!bytes) return '';
        if (bytes < 1024 * 1024) return `about ${Math.max(1, Math.round(bytes / 1024)).toLocaleString()} KB each`;
        const mb = bytes / (1024 * 1024);
        return `about ${mb < 10 ? mb.toFixed(1).replace(/\.0$/, '') : Math.round(mb).toLocaleString()} MB each`;
    }

    /**
     * What Get pages would do: the page size pages come at (the System's override, or the API's own), the
     * most pages there are to get (a single run: all of them again from the first; a batch: those still to
     * get), and what one response weighs (large: over the limit).
     */
    function plan(o) {
        const size = o.fetched !== undefined ? o.pageSize : (o.askSize || o.pageSize);
        const most = o.fetched !== undefined ? Math.max(0, o.pages - o.fetched) : (size > 0 ? Math.ceil(o.total / size) : 0);
        const bytes = o.bytesPerRow ? o.bytesPerRow * Math.min(size, o.total) : 0;
        return { size, most, weight: weight(bytes), large: bytes > LARGE_PAGE };
    }
    const pagesWord = (count) => `${n(count)} page${count === 1 ? '' : 's'}`;

    function paint() {
        const on = !!offer && !busy;
        const next = nextBtn();
        const pages = pagesBtn();
        if (next) {
            next.classList.toggle('hidden', !offer);
            next.disabled = !on;
        }
        if (pages) {
            pages.classList.toggle('hidden', !offer);
            pages.disabled = !on;
        }
        const rest = restBtn();
        if (rest) {
            rest.classList.toggle('hidden', !rows);
            rest.disabled = !rows || busy;
        }
        const shown = offer || rows;
        if (shown && window.ConsoleProgress) {
            ConsoleProgress.show();
            ConsoleProgress.state('');
            ConsoleProgress.phase(MORE);
            ConsoleProgress.count(shownCount());
            ConsoleProgress.fill(shown.total ? (shown.rows / shown.total) * 100 : 0);
        }
    }

    /**
     * Get the rest…: the pages the batch's short requests still have, one call each, and roughly how big each is.
     *
     *   3 requests have more pages · 60 of 150 rows
     *   6 calls · about 4 KB each
     */
    function getRest() {
        if (!rows || busy || !window.DbmnModal || !window.currentBatchId) return;
        const o = rows;
        const batchId = window.currentBatchId;
        const bytes = o.bytesPerRow ? o.bytesPerRow * o.pageSize : 0;
        const each = weight(bytes);
        const calls = `${n(o.pages)} call${o.pages === 1 ? '' : 's'}`;
        const body = document.createElement('div');
        const said = document.createElement('p');
        said.textContent = `${requestsWord(o.requests)} ${o.requests === 1 ? 'has' : 'have'} more pages · ${n(o.rows)} of ${n(o.total)} rows`;
        const cost = document.createElement('p');
        cost.className = 'dbmn-modal-field-note is-plain';
        cost.append(calls);
        if (each) {
            cost.append(' · ');
            const w = document.createElement('span');
            w.textContent = each;
            if (bytes > LARGE_PAGE) w.className = 'dbmn-modal-note-warn';
            cost.append(w);
        }
        body.append(said, cost);
        window.DbmnModal.show({
            title: 'Get the rest',
            body,
            actions: [{ id: 'cancel', label: 'Cancel', variant: 'secondary' }, { id: 'go', label: `Get ${pagesWord(o.pages)}`, variant: 'primary' }]
        }).then((result) => {
            if (!result || result.actionId !== 'go') return;
            busy = true;
            paint();
            send('getPages', { batchId, rest: true });
        });
    }
    const requestsWord = (count) => `${n(count)} request${count === 1 ? '' : 's'}`;

    /** A single run: the host sends the System's page size override, or none. A batch: its own size. */
    function start(pages, batchId, size) {
        busy = true;
        paint();
        send('getPages', batchId ? { batchId, size, pages } : { executionId: executionId(), pages });
    }

    /** Next page: the page after this one (page 1 again, then 2: one batch). */
    function nextPage() {
        if (!offer || busy) return;
        start(2);
    }

    /** Get pages…: on a single run, its offer; on a batch, its facts first (they come back as `pagingOffer`). */
    function getPages() {
        if (busy || !window.DbmnModal) return;
        if (window.currentBatchId) {
            askedBatch = true;
            send('pagingFacts', { batchId: window.currentBatchId });
            return;
        }
        if (offer) openDialog(offer);
    }

    /**
     * The dialog: how many pages, all of them to start with; each is one call, and roughly how big each
     * response is follows (James, 2026-12-20: the impact on the system, not an abstraction of it).
     *
     *   6,988 rows · 14 pages of 500
     *   Pages  [ 14 ]
     *   14 calls · about 415 KB each
     */
    function openDialog(o) {
        const batchId = o.fetched !== undefined ? window.currentBatchId : null;
        const p = plan(o);
        const shown = window.DbmnModal.show({
            title: 'Get pages',
            body: `${n(o.total)} rows · ${pagesWord(p.most)}${batchId ? ' left' : ''} of ${n(p.size)}`,
            fields: [{ id: 'pages', type: 'number', label: 'Pages', value: String(p.most), note: ' ',
                validate: { required: true, integer: true, min: 1, max: p.most, message: `A whole number from 1 to ${n(p.most)}` } }],
            actions: [{ id: 'cancel', label: 'Cancel', variant: 'secondary' }, { id: 'go', label: `Get ${pagesWord(p.most)}`, variant: 'primary' }]
        });
        const input = document.getElementById('dbmn-modal-field-pages');
        const note = input && input.closest('.dbmn-modal-field') && input.closest('.dbmn-modal-field').querySelector('.dbmn-modal-field-note');
        const go = document.querySelector('.dbmn-modal [data-action-id="go"]');
        const count = () => {
            const value = Math.floor(Number(input.value));
            return Number.isInteger(value) && value > 0 ? Math.min(value, p.most) : 0;
        };
        const update = () => {
            const pages = count();
            if (note) {
                note.classList.add('is-plain');
                note.textContent = '';
                if (pages) {
                    note.append(`${n(pages)} call${pages === 1 ? '' : 's'}`);
                    if (p.weight) {
                        note.append(' · ');
                        const w = document.createElement('span');
                        w.textContent = p.weight;
                        if (p.large) w.className = 'dbmn-modal-note-warn';
                        note.append(w);
                    }
                }
            }
            if (go) go.textContent = pages ? `Get ${pagesWord(pages)}` : 'Get pages';
        };
        if (input) {
            input.addEventListener('input', update);
            update();
        }
        shown.then((result) => {
            if (!result || result.actionId !== 'go') return;
            const pages = Math.floor(Number(result.fields.pages));
            if (!Number.isInteger(pages) || pages < 1) return;
            start(Math.min(pages, p.most), batchId, p.size);
        });
    }

    window.addEventListener('message', (event) => {
        const m = event.data;
        if (!m || typeof m.type !== 'string') return;
        if (m.type === 'rowsPagingOffer') {
            if (m.batchId !== window.currentBatchId) return;
            rows = m.offer && m.offer.pages > 0 ? m.offer : null;
            busy = false;
            paint();
            return;
        }
        if (m.type === 'pagingOffer' && m.batchId) {
            if (!askedBatch || m.batchId !== window.currentBatchId) return;
            askedBatch = false;
            if (m.offer) openDialog(m.offer);
            else if (window.DbmnModal) window.DbmnModal.alert({ title: 'Get pages', body: 'This batch\'s pages can\'t be told from its first page.' });
        } else if (m.type === 'pagingOffer') {
            const mine = !m.executionId || m.executionId === executionId();
            if (!mine) return;
            offer = m.offer && m.offer.total > 0 ? m.offer : null;
            busy = false;
            paint();
        } else if (m.type === 'getPagesFailed') {
            busy = false;
            paint();
        }
    });

    if (window.DbmnActions) {
        window.DbmnActions.register({
            pagingNextPage: nextPage,
            pagingGetPages: getPages,
            pagingGetRest: getRest
        });
    }
    /**
     * Others paint the box too: the run's end ("Execution Complete"), the load of its rows putting back what it
     * showed before, the saved body's "Processing data"; any of them may come after the offer. While a single run
     * has an offer the box says so: whatever else writes its phase, the offer is drawn again, except while rows
     * are still coming in (their own progress shows then, and the offer returns when it ends).
     */
    const MORE = 'More to get';
    const shownCount = () => rows && !offer
        ? `${requestsWord(rows.requests)} · ${n(rows.rows)} of ${n(rows.total)} rows`
        : `${n(offer.rows)} of ${n(offer.total)} rows`;
    function reassert() {
        if (busy || !window.ConsolePaging) return;
        if (!(offer && !window.currentBatchId) && !(rows && window.currentBatchId)) return;
        const box = document.getElementById('progress-display');
        if (!box) return;
        const phase = box.getAttribute('phase') || '';
        if ((window.progressHandler && window.progressHandler.loading) || /^(Loading|Receiving)\b/.test(phase)) return;
        if (phase === MORE && box.getAttribute('count') === shownCount() && !box.dataset.state) return;
        paint();
    }
    /** Watches the box from when it exists (the module may load before the footer is parsed). */
    function watchBox() {
        const box = document.getElementById('progress-display');
        if (!box || typeof MutationObserver === 'undefined') return false;
        new MutationObserver(reassert).observe(box, { attributes: true, attributeFilter: ['phase', 'count', 'data-state'] });
        return true;
    }
    if (!watchBox()) document.addEventListener('DOMContentLoaded', watchBox, { once: true });
    window.ConsolePaging = { nextPage, getPages, getRest, weight, plan, offer: () => offer, rows: () => rows, reassert };
})();
