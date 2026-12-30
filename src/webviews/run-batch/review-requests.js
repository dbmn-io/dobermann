// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Run Batch's Review as the Requests table (#466/#470, slice 4; James, 2026-11-24: "When we're in the review we're
 * showing the request tab and then when you start executing you see the same request tab there"): the shared
 * Requests table (shared/dbmn-requests.js, the Console's) on Ready rows, made from the batch plan a page at a time
 * (run-batch.controller.ts handlePlannedRequests → console/requests/planned-batch-requests.ts). It takes the
 * request cards' place in Review's Requests section. Nothing is sent yet: Response, HTTP, Time and Sent are '—';
 * the menu offers View full transaction only; the input rows in the window come from the plan.
 *
 * Arriving at Review opens the first request in the transaction window (James, 2026-12-30: "if we go into review we should
 * probably open up just the first transaction in preview mode anyway"): once each time Review is come to, never as a
 * setting there rebuilds the requests, and not on the way through from Validate's Execute.
 *
 * data-transformer.js calls ReviewRequests.drawn() after Review's plan is drawn, and onStep(n) as the steps change.
 */
(function () {
    'use strict';
    const state = { requests: null, step: 0, openFirst: false };
    const post = message => window.vscode && window.vscode.postMessage(message);

    function section() { return document.querySelector('#csvJsonPreviewStep .review-requests'); }

    function mount() {
        if (state.requests) return state.requests;
        const where = section();
        if (!where || !window.DbmnRequests) return null;
        const box = document.createElement('div');
        box.className = 'review-requests-table';
        where.appendChild(box);
        state.requests = window.DbmnRequests.mount(box, {
            post,
            // (the window's panes in Run Batch's Monaco: JSON coloured and folding, as the Console's)
            editor: window.DbmnCodePane ? window.DbmnCodePane.make : null,
            whenEditorReady: window.DbmnCodePane ? window.DbmnCodePane.whenReady : null,
            // (the run heading's Requests tab counts them: its own count reads Review's totals)
            counts: () => { if (window.RunBatchHeading) window.RunBatchHeading.refresh(); },
            // (the Console's own search line, so nothing moves as Execute hands the table over (James, 2026-12-10): its
            //  Views button, the endpoint's ★ searches and its added columns, kept where the Console keeps them)
            views: true,
            savedSearches: searches => post({ type: 'console.views.searches', tab: 'requests', searches }),
            addedColumns: added => post({ type: 'console.views.added', tab: 'requests', added }),
            // (and its columns' order and widths, kept with the endpoint as the Console keeps them)
            layout: layout => post({ type: 'console.views.layout', tab: 'requests', layout })
        });
        post({ type: 'console.views.list', tab: 'requests' });
        // (the settings that shape the requests: their own line above the table, first to the eye, not on its search
        //  line: James, 2026-12-21, "SIZE is essential. changing the array reps will change the size… THESE are the main
        //  things we want users to actually interact with in this screen". They stay live: a change rebuilds the plan)
        const settings = document.getElementById('reviewSettings');
        if (settings) { settings.classList.add('review-setup'); where.insertBefore(settings, box); }
        return state.requests;
    }

    /** Review's plan was drawn: the table in the cards' place, asked again (other rows, mappings, Reps). */
    function drawn(how) {
        const where = section();
        if (!where) return;
        const first = !state.requests;
        const r = mount();
        if (!r) return;
        where.classList.add('has-requests-table');
        // (every request is in the table, not samples)
        const title = document.getElementById('requestPreviewTitle');
        if (title) title.textContent = 'Requests';
        r.shown(true);
        if (!first) r.reload();
        if (state.openFirst) {
            state.openFirst = false;
            if (!(how && how.running)) openFirst(r);
        }
    }

    /** The first request in the window, unless Review was left meanwhile or something else is being asked. */
    function openFirst(r) {
        const free = () => state.step === 4 && !document.querySelector('.dbmn-modal-backdrop');
        if (free()) r.open(0, free);
    }

    function onStep(n) {
        if (n !== state.step) state.openFirst = n === 4;
        state.step = n;
        if (state.requests) state.requests.shown(n === 4);
    }

    // The endpoint's ★ searches and added columns, as kept (run-batch.controller handleRequestViews)
    window.addEventListener('message', event => {
        const m = event.data;
        if (!m || m.type !== 'console.views' || m.tab !== 'requests' || !state.requests) return;
        const r = state.requests;
        if (Array.isArray(m.searches)) r.savedSearches = m.searches;
        if (Array.isArray(m.added) && JSON.stringify(m.added) !== JSON.stringify(r.addedColumns)) r.addedColumns = m.added;
        if (m.layout && typeof m.layout === 'object') r.layout = m.layout;
    });

    /** What Review shows now, for the Console that takes its place at Execute (review-handoff.ts). */
    function handoff() {
        const r = state.requests;
        if (!r || !r.table) return undefined;
        const t = r.table;
        const scroll = t.querySelector(':scope > .dbmn-table-scroll');
        const layout = t.layout || {};
        return { tab: 'requests', search: t.search || '', scrollTop: scroll ? scroll.scrollTop : 0, sort: layout.sort || null, widths: t.widths || {} };
    }

    window.ReviewRequests = { drawn, onStep, handoff, get mounted() { return !!state.requests; } };
})();
