// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Run Batch's Object › Variant line (dobermann#74; James, 2026-12-21: the object first, then its variant; the endpoint at
 * Review). Wears <dbmn-object-variant> on every step. The host says what can be sent (runBatch.what); a pick goes to it
 * (runBatch.pick) and it reads the endpoint again (endpointConfigLoaded), and this keeps what was loaded:
 *   a file or a paste: Map again for the new variant (its columns matched again), from Map or a later step
 *   the table: the typed values whose column the new variant also takes; the others set aside, and back on switching back
 * Review's Send by (runBatch.sendBy) keeps the rows as they are: the object and variant are the same.
 */
(function () {
    'use strict';
    const el = () => document.getElementById('runBatchWhat');
    const state = () => (window.CSVHandler && window.CSVHandler.csvState) || {};
    const grid = () => window.DTDataEntryGrid;
    let menu = { objects: [] };
    /** A pick or Send by sent to the host, waiting for its endpointConfigLoaded: what to keep. */
    let pending = null;
    /** the table's values for fields the variant now in use doesn't take, by field name (restored on switching back). */
    let setAside = {};

    function columns() {
        const s = state();
        // (the file's columns once read; typed rows have no file to fit)
        if (s.dataEntryMode || (s.originalSourceType || s.sourceType) === 'grid') return null;
        const h = s.step2State && s.step2State.currentHeaders ? s.step2State.currentHeaders : s.currentHeaders;
        return Array.isArray(h) && h.length ? h : null;
    }
    function refresh() {
        const w = el();
        if (!w) return;
        w.columns = columns();
        // (James, 2026-12-21: changing the variant on Validate went back to Map, which jarred. Past Map with a file or
        // pasted rows, they are shown, not changed: go back to Map for that. the table switches in place, at any step.)
        const s = state();
        w.lockedHint = 'To change it, go back to Map';
        w.locked = (s.modalStep || 1) >= 3 && !s.dataEntryMode;
    }

    function apply(m) {
        menu = { objects: Array.isArray(m.objects) ? m.objects : [], objectId: m.objectId || '', variantId: m.variantId || '', endpointId: m.endpointId || '' };
        const w = el();
        if (!w) return;
        w.objects = menu.objects;
        w.object = menu.objectId;
        w.variant = menu.variantId;
        refresh();
        if (window.ReviewSendBy) window.ReviewSendBy.update(menu);
    }

    /** the table's rows by field name, before the grid is drawn again. */
    function snapshot() {
        const s = state();
        const vars = (s.gridTemplateVariables || []).map(v => v.name);
        const rows = Array.isArray(s.gridDataModel) ? s.gridDataModel.filter(r => r.some(c => c !== '' && c !== null && c !== 'false')) : [];
        return { names: vars, rows: rows.map(r => r.slice()) };
    }

    function pick(detail, sendBy) {
        const s = state();
        // (the grid's rows kept: typed ones always; a file's on Send by, which sends the same rows by another endpoint)
        const keep = s.gridInitialized && (s.dataEntryMode || (sendBy && (s.modalStep || 1) >= 3));
        pending = Object.assign({ step: s.modalStep || 1, typed: !!keep, sendBy: !!sendBy }, keep ? snapshot() : { names: [], rows: null });
        if (sendBy) window.vscode.postMessage({ type: 'runBatch.sendBy', endpointId: detail.endpointId });
        else window.vscode.postMessage({ type: 'runBatch.pick', objectId: detail.objectId, variantId: detail.variantId });
    }

    /** The endpoint is about to be read again (its Reload): the rows typed are put back after it. */
    function keep() { pending = Object.assign({ step: 3, typed: true, sendBy: false }, snapshot()); }

    /** After the endpoint was read again (the grid drawn afresh for the new variant): put back what was loaded. */
    function afterConfig() {
        if (!pending) return;
        const was = pending;
        pending = null;
        const s = state();
        const g = grid();
        if (was.typed && was.rows && g && g.populateGridFromMappedData) {
            const now = (s.gridTemplateVariables || []).map(v => v.name);
            // (every value typed, by field: this variant's and those set aside before)
            const all = {};
            was.names.forEach((n, i) => { all[n] = was.rows.map(r => r[i]); });
            Object.keys(setAside).forEach(n => { if (!(n in all)) all[n] = setAside[n]; });
            setAside = {};
            Object.keys(all).forEach(n => { if (!now.includes(n)) setAside[n] = all[n]; });
            const headers = Object.keys(all);
            const rows = was.rows.map((_, ri) => headers.map(h => (all[h][ri] === undefined || all[h][ri] === null ? '' : all[h][ri])));
            if (rows.length) g.populateGridFromMappedData({ headers, rows }, now.map(n => ({ name: n, mappedTo: n })));
            if (window.CSVHandler.showCSVStep) window.CSVHandler.showCSVStep(Math.max(3, was.step));
            return;
        }
        // A file or a paste past Step 1: its columns matched again for the new variant, on Map
        if (!was.sendBy && was.step >= 2 && (s.rawCSVContent || (s.step2State && s.step2State.rawCSVContent))) {
            const h = window.CSVHandler;
            if (was.step >= 3 && h.goToStep) h.goToStep(2);
            s.templateVariables = null;
            if (h.verifyCSVCompatibility) h.verifyCSVCompatibility();
            return;
        }
    }

    window.addEventListener('message', e => {
        const m = e.data || {};
        if (m.type === 'runBatch.what') apply(m);
        else if (m.type === 'runBatch.showVariant') { if (menu.objectId && m.variantId !== menu.variantId) pick({ objectId: menu.objectId, variantId: m.variantId }, false); }
        else if (m.type === 'runBatch.endpoint') {
            window.currentEndpointId = m.endpointId;
            if (state()) state().endpointId = m.endpointId;
        }
    });
    document.addEventListener('dbmn-object-variant-pick', e => pick(e.detail, false));

    window.RunBatchWhat = {
        onStep: refresh,
        afterConfig,
        keep,
        sendBy: endpointId => pick({ endpointId }, true),
        menu: () => menu
    };
})();

/**
 * Review's Send by (dobermann#74; James, 2026-12-21: "at execute, we select the endpoint, if we have multiple"): the
 * endpoints that send the object, on the settings line above the requests, as a menu (no room taken); named, with no
 * menu, when only one sends it. A pick sends the same rows by that endpoint (runBatch.sendBy).
 */
(function () {
    'use strict';
    const icon = n => (window.Icons && window.Icons.icon ? window.Icons.icon(n) : '');
    let menu = { objects: [] };
    const how = s => (s.list ? 'A list of them in each request' : 'One in each request');

    function senders() {
        const o = (menu.objects || []).find(x => x.id === menu.objectId);
        return o ? o.senders || [] : [];
    }
    function draw() {
        const group = document.getElementById('sendByGroup');
        const button = document.getElementById('sendByButton');
        if (!group || !button) return;
        const all = senders();
        const now = all.find(s => s.id === menu.endpointId);
        group.classList.toggle('hidden', !now);
        if (!now) return;
        button.replaceChildren();
        const name = document.createElement('span');
        name.className = 'dbmn-variant-picker-name';
        name.textContent = now.name;
        button.appendChild(name);
        button.title = `${now.method} ${now.path} · ${how(now)}`;
        button.disabled = all.length < 2;
        if (all.length > 1) {
            const chev = document.createElement('span');
            chev.className = 'dbmn-variant-picker-chevron';
            chev.innerHTML = icon('chevron-down');
            button.appendChild(chev);
        }
        if (!button.dataset.wired) {
            button.dataset.wired = '1';
            button.addEventListener('click', () => {
                const list = senders();
                if (!window.DbmnContextMenu || list.length < 2) return;
                window.DbmnContextMenu.show(button, list.map(s => ({
                    id: s.id, label: s.name, icon: 'send', checked: s.id === menu.endpointId,
                    detail: `${s.method} ${s.path} · ${how(s)}`
                })), id => { if (id && id !== menu.endpointId && window.RunBatchWhat) window.RunBatchWhat.sendBy(id); });
            });
        }
    }
    window.ReviewSendBy = { update(m) { menu = m || { objects: [] }; draw(); } };
})();
