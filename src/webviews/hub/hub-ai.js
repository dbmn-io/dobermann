// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The Hub's AI page: connect Claude or another AI in three steps, see which are connected and what they did here, take
 * one away. Once one has called, the steps fold away behind Connect another AI. What the AI
 * may do is the app's own rule (services/assistant), only told here. A key is never on the page: the host makes it,
 * keeps it until it is copied, and puts it on the clipboard.
 *
 *   HubAi.init({ post })
 *   HubAi.update(assistant, signedIn)   each state: { address, keys } | null (signed out, or not offered here)
 *   HubAi.activity(deeds)               what AIs did here, newest first (services/assistant/assistant-activity.ts)
 *   HubAi.keyMade({ way, ok })          the host's answer to `makeAssistantKey`
 */
(function () {
    'use strict';

    const WAYS = [
        { id: 'claude', label: 'Claude', icon: 'sparkle' },
        { id: 'code', label: 'Claude Code', icon: 'terminal' },
        { id: 'other', label: 'Another AI', icon: 'key-round' }
    ];
    const byId = id => document.getElementById(id);
    let post = () => {};
    let ways = null;
    let table = null;
    let did = null;
    let state = { assistant: null, signedIn: false };
    let deeds = [];
    /** The user asked for the steps, with an AI connected already. */
    let another = false;
    const drawn = {};
    /** An AI calls when it needs something and holds no line open: it is at work for this long after a call. */
    const WORKING_MS = 60_000;

    function show(id) {
        ways.value = id;
        document.querySelectorAll('[data-ai-way]').forEach(pane => { pane.hidden = pane.dataset.aiWay !== id; });
    }

    /** The way's key: Make a key, then Copy (its row says what to do with it). */
    function keyStep(way, ready) {
        const pane = document.querySelector(`[data-ai-way="${way}"]`);
        pane.querySelector('[data-ai-make]').hidden = ready;
        pane.querySelector('[data-ai-copy="key"], [data-ai-copy="command"]').hidden = !ready;
        pane.querySelector('[data-ai-key-help]').textContent = ready ? 'Ready. It can only be copied now, so paste it before you leave this page.' : '';
    }

    function make(button) {
        const way = button.dataset.aiMake;
        const input = way === 'other' ? byId('aiKeyName') : null;
        const name = input ? input.value.trim() : WAYS.find(w => w.id === way).label;
        if (!name) { input.focus(); return; }
        button.disabled = true;
        post({ type: 'makeAssistantKey', way, name });
    }

    function copied(button) {
        const words = button.textContent;
        button.textContent = 'Copied';
        setTimeout(() => { button.textContent = words; }, 1500);
    }

    function init(ports) {
        ({ post } = ports);
        ways = byId('aiWays');
        table = byId('aiTable');
        if (!ways || !table) return;
        const page = document.querySelector('.hub-section[data-section="ai"]');
        ways.choices = WAYS;
        ways.addEventListener('dbmn-choices-change', event => show(event.detail.id));
        show('claude');
        table.columns = [{ id: 'name', name: 'AI' }, { id: 'status', name: 'Status' }, { id: 'made', name: 'Added' }];
        table.rowAction = row => ({ icon: 'trash-2', title: `Remove ${row.name}: it can no longer reach DBMN`, run: () => post({ type: 'removeAssistantKey', id: row.id }) });
        table.rows = [];
        did = byId('aiActivityTable');
        did.columns = [
            { id: 'when', name: 'When', sortable: false }, { id: 'who', name: 'AI', sortable: false }, { id: 'did', name: 'What it did', sortable: false, wrap: true },
            { id: 'result', name: 'Result', sortable: false, wrap: true, cell: (td, value, row) => td.classList.toggle('hub-ai-failed', row.tone === 'error') }
        ];
        did.rowClass = row => (row.run || row.endpointId ? 'hub-ai-opens' : '');
        did.addEventListener('dbmn-table-row', event => {
            const { run, endpointId } = event.detail.row;
            if (run) post({ type: 'openTransaction', id: run.id, isBatch: run.isBatch });
            else if (endpointId) post({ type: 'openEndpointAsTab', endpointId });
        });
        did.rows = [];
        byId('aiAnother').addEventListener('click', () => { another = !another; draw(); if (another) page.querySelector('.hub-settings').scrollTop = 0; });
        // ("2 minutes ago" goes on counting while the page is looked at)
        setInterval(() => { if (!page.hidden) draw(); }, 15_000);
        page.addEventListener('click', event => {
            const button = event.target.closest('button');
            if (!button) return;
            if (button.dataset.aiMake) make(button);
            else if (button.dataset.aiCopy) { post({ type: 'copyAssistant', what: button.dataset.aiCopy, way: ways.value }); copied(button); }
            else if (button.dataset.aiOpen) post({ type: 'openExternalUrl', payload: { url: button.dataset.aiOpen } });
            else if (button.id === 'aiSignIn') post({ type: 'signIn' });
        });
        byId('aiKeyName').addEventListener('keydown', event => { if (event.key === 'Enter') make(document.querySelector('[data-ai-make="other"]')); });
        update(null, false);
    }

    /** Only what changed is drawn again: a row under the pointer stays as it is. */
    function changed(what, value) {
        const now = JSON.stringify(value);
        if (drawn[what] === now) return false;
        drawn[what] = now;
        return true;
    }

    function ago(at) {
        const minutes = Math.floor((Date.now() - at) / 60_000);
        const some = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
        if (minutes < 1) return 'just now';
        if (minutes < 60) return some(minutes, 'minute');
        return minutes < 1440 ? some(Math.floor(minutes / 60), 'hour') : some(Math.floor(minutes / 1440), 'day');
    }

    function when(at) {
        const date = new Date(at);
        const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        return date.toDateString() === new Date().toDateString() ? time : `${date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${time}`;
    }

    /** A key counts as connected once an AI has called with it. */
    function draw() {
        const { assistant, signedIn } = state;
        const keys = (assistant ? assistant.keys : []).map(key => {
            const used = Math.max(key.lastUsedAt ? Date.parse(key.lastUsedAt) : 0, ...deeds.filter(d => d.key === key.id).map(d => d.at));
            return { ...key, used, working: used > 0 && Date.now() - used < WORKING_MS };
        });
        const connected = keys.filter(key => key.used);
        const working = keys.filter(key => key.working);
        if (!connected.length) another = false;

        byId('aiConnect').hidden = !assistant;
        byId('aiSteps').hidden = connected.length > 0 && !another;
        byId('aiAnother').hidden = !connected.length;
        byId('aiAnother').textContent = another ? 'Hide the steps' : 'Connect another AI';
        byId('aiSignedOut').hidden = !!assistant;
        byId('aiSignIn').hidden = !!signedIn;
        byId('aiSignedOutWords').textContent = signedIn ? 'An AI can\'t be connected here yet.' : 'An AI reaches DBMN through your free DBMN account.';
        document.querySelectorAll('[data-ai-address]').forEach(el => { el.textContent = assistant ? assistant.address : ''; });

        byId('aiList').hidden = !keys.length;
        const day = at => (at ? new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
        const rows = keys.map(key => ({
            id: key.id, name: key.name, made: day(key.createdAt),
            status: key.working ? 'Working now' : key.used ? `Connected, last call ${ago(key.used)}` : 'Waiting for its first call'
        }));
        if (changed('keys', rows)) table.rows = rows;

        byId('aiActivity').hidden = !deeds.length;
        const lines = deeds.map(deed => ({ ...deed, when: when(deed.at) }));
        if (changed('deeds', lines)) did.rows = lines;

        const status = byId('aiStatus');
        status.textContent = working.length === 1 ? `${working[0].name} is working` : working.length ? `${working.length} are working`
            : connected.length ? `${connected.length} connected` : keys.length === 1 ? `Waiting for ${keys[0].name}'s first call` : keys.length ? 'Waiting for a first call' : 'Nothing connected';
        status.setAttribute('tone', connected.length ? 'ok' : '');
    }

    function update(assistant, signedIn) {
        if (!table) return;
        state = { assistant, signedIn };
        draw();
    }

    function activity(list) {
        if (!table) return;
        deeds = list;
        draw();
    }

    function keyMade({ way, ok }) {
        const button = document.querySelector(`[data-ai-make="${way}"]`);
        if (!button) return;
        button.disabled = false;
        if (ok) keyStep(way, true);
    }

    window.HubAi = { init, update, activity, keyMade };
})();
