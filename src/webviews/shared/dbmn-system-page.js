// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The System page (#62): a System's rules and what it holds, opened from the endpoint editor and
 * the environment editor (not from the Hub). It opens in the app's one dialog, maximisable, over
 * the screen it came from; its rules list is <dbmn-rules>, served by the host's RulesHost
 * (rules-host.ts) like every other.
 *
 *   DbmnSystemPage.open(systemId, post)   // post: the screen's postMessage; resolves when closed
 *
 * Needs dbmn-modal.js and dbmn-rules.js loaded; styles in dbmn-rules.css.
 */
(function (root) {
    'use strict';

    function make(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    }

    function open(systemId, post) {
        if (!systemId || !root.DbmnModal) return Promise.resolve();
        const page = make('div', 'dbmn-system-page');
        const counts = make('div', 'dbmn-system-counts');
        const rulesHead = make('section');
        rulesHead.append(make('h3', '', 'Rules'));
        const intro = make('p', 'dbmn-rules-intro', 'How this System says something failed when the HTTP status says it worked. ' +
            'Every endpoint in it checks every response against these, in every environment.');
        const list = document.createElement('dbmn-rules');
        rulesHead.append(intro, list);
        const about = make('section');
        about.append(make('h3', '', 'About'));
        const dl = make('dl', 'dbmn-system-about');
        about.append(dl);
        page.append(counts, rulesHead, about);

        const paint = (view) => {
            list.view = view;
            const s = view.system || {};
            const title = page.closest('.dbmn-modal')?.querySelector('.dbmn-modal-title');
            if (title && s.name) title.textContent = s.name;
            intro.textContent = `How ${s.name || 'this System'} says something failed when the HTTP status says it worked. ` +
                `Every endpoint in ${s.name || 'it'} checks every response against these, in every environment.`;
            const parts = [];
            if (typeof s.endpoints === 'number') parts.push(s.endpoints === 1 ? '1 endpoint' : `${s.endpoints} endpoints`);
            if (typeof s.environments === 'number') parts.push(s.environments === 1 ? '1 environment' : `${s.environments} environments`);
            if (s.standard) parts.push('a Standard System');
            counts.textContent = parts.join(' · ');
            dl.replaceChildren();
            const item = (label, value) => { if (!value) return; dl.append(make('dt', '', label), make('dd', '', value)); };
            item('Name', s.name);
            item('Description', s.description);
            item('Default environment', s.defaultEnvironment);
            item('Trim from the tree', s.treeTrimPrefix);
        };
        const onMessage = (event) => {
            const m = event.data;
            if (!m || m.type !== 'rules.view' || m.systemId !== systemId || m.endpointId) return;
            if (m.view) paint(m.view);
        };
        const onAction = (event) => post({ type: 'rules.act', systemId, action: event.detail.action, id: event.detail.id });
        window.addEventListener('message', onMessage);
        list.addEventListener('dbmn-rules-action', onAction);
        post({ type: 'rules.get', systemId });
        return root.DbmnModal.show({
            title: 'System',
            body: page,
            actions: [{ id: 'close', label: 'Close', variant: 'primary' }],
            size: 'lg',
            maximisable: true,
            help: { doc: 'response-rules', section: 'system-page' }
        }).finally(() => {
            window.removeEventListener('message', onMessage);
        });
    }

    root.DbmnSystemPage = { open };
})(typeof window !== 'undefined' ? window : this);
