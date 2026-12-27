// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The Hub's AI page: connect Claude or another AI in three steps, see what is connected, take one away. What the AI
 * may do is the app's own rule (services/assistant), only told here. A key is never on the page: the host makes it,
 * keeps it until it is copied, and puts it on the clipboard.
 *
 *   HubAi.init({ post })
 *   HubAi.update(assistant, signedIn)   each state: { address, keys } | null (signed out, or not offered here)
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
    let drawn = '';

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
        ways.choices = WAYS;
        ways.addEventListener('dbmn-choices-change', event => show(event.detail.id));
        show('claude');
        table.columns = [{ id: 'name', name: 'Connected' }, { id: 'used', name: 'Last used' }, { id: 'made', name: 'Added' }];
        table.rowAction = row => ({ icon: 'trash-2', title: `Remove ${row.name}: it can no longer reach DBMN`, run: () => post({ type: 'removeAssistantKey', id: row.id }) });
        table.rows = [];
        const page = document.querySelector('.hub-section[data-section="ai"]');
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

    function update(assistant, signedIn) {
        if (!table) return;
        const keys = assistant ? assistant.keys : [];
        const now = JSON.stringify([assistant, signedIn]);
        if (now === drawn) return;
        drawn = now;
        byId('aiConnect').hidden = !assistant;
        byId('aiSignedOut').hidden = !!assistant;
        byId('aiSignIn').hidden = !!signedIn;
        byId('aiSignedOutWords').textContent = signedIn ? 'An AI can\'t be connected here yet.' : 'An AI reaches DBMN through your free DBMN account.';
        document.querySelectorAll('[data-ai-address]').forEach(el => { el.textContent = assistant ? assistant.address : ''; });
        byId('aiList').hidden = !keys.length;
        const day = at => (at ? new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
        table.rows = keys.map(key => ({ id: key.id, name: key.name, used: key.lastUsedAt ? new Date(key.lastUsedAt).toLocaleString() : 'Not used yet', made: day(key.createdAt) }));
        const status = byId('aiStatus');
        status.textContent = keys.length ? `${keys.length} connected` : 'Nothing connected';
        status.setAttribute('tone', keys.length ? 'ok' : '');
    }

    function keyMade({ way, ok }) {
        const button = document.querySelector(`[data-ai-make="${way}"]`);
        if (!button) return;
        button.disabled = false;
        if (ok) keyStep(way, true);
    }

    window.HubAi = { init, update, keyMade };
})();
