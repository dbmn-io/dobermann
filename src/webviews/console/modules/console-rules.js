// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #62: the Console footer's Rules: the run's endpoint's rules (its own, its System's, DBMN's) with
 * their count on the button, in a window with the same list as the endpoint editor (<dbmn-rules>),
 * and Check this run: the run's saved responses checked against them now (James, 2026-12-15: "hard
 * to see rules I just created … run the rule against the batch we created the rule against").
 *
 * The host's RulesHost answers `rules.view`; this asks with console.rules.get / act / recheck
 * (the Console's messages carry a payload). Hidden while the run's endpoint isn't saved here.
 */
(function () {
    'use strict';
    const host = () => window.vscode;
    let view = null;
    // The tab open now: Rules shows on Requests and Error only, where the rule-flagged requests and their Reason,
    // Severity and Rule are (James, 2026-12-18: "I just don't want to confuse … people"); Completed keeps Actions
    let tab = null;
    const RULES_TABS = ['requests', 'errors'];

    function send(type, payload) {
        const v = host();
        if (!v) return;
        v.postMessage({ type, correlationId: `${type}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            timestamp: Date.now(), source: 'webview', target: 'extension', payload: payload || {} });
    }
    /** The System page's messages (rules.get / rules.act), carried the Console's way. */
    function relay(m) {
        if (!m || typeof m.type !== 'string') return;
        const { type, ...rest } = m;
        send(type === 'rules.act' ? 'console.rules.act' : 'console.rules.get', rest);
    }

    function button() { return document.getElementById('rules-btn'); }

    function paint() {
        const b = button();
        if (!b) return;
        b.classList.toggle('hidden', !view || !RULES_TABS.includes(tab));
        const on = view ? view.rows.filter(r => r.enabled && !r.overriddenHere).length : 0;
        const count = b.querySelector('.rules-btn-count');
        if (count) count.textContent = String(on);
        b.title = on
            ? `This run's endpoint has ${on} rule${on === 1 ? '' : 's'} on: see them, change them, and check this run against them`
            : 'No rules yet: a rule flags a response that answered 200 but says it failed';
        const list = document.getElementById('console-rules-list');
        if (list) list.view = view;
    }

    /** #62: the rules on now, for the request window to mark the keys they read: [{ when, reason, flag, placeName }]. */
    function marks() {
        return view ? view.rows.filter(r => r.enabled && !r.overriddenHere).map(r => ({ when: r.when, reason: r.reason, flag: r.flag, placeName: r.placeName })) : [];
    }

    /** The rules window; `over`: shown over the request window, which is there again when this closes. */
    function open(opts) {
        if (!view || !window.DbmnModal) return;
        const body = document.createElement('div');
        body.className = 'console-rules';
        const intro = document.createElement('p');
        intro.className = 'dbmn-rules-intro';
        intro.textContent = 'A response that answered 200 but says in its body that it failed is flagged by these, as an Error or a Warning. ' +
            'A new or changed rule flags responses from the next run on; Check this run applies them to this one now.';
        const list = document.createElement('dbmn-rules');
        list.id = 'console-rules-list';
        list.openSystem = true;
        list.view = view;
        list.addEventListener('dbmn-rules-action', e => send('console.rules.act', { action: e.detail.action, id: e.detail.id }));
        list.addEventListener('dbmn-rules-open-system', e => {
            if (e.detail.systemId && window.DbmnSystemPage) window.DbmnSystemPage.open(e.detail.systemId, relay).then(() => send('console.rules.get'));
        });
        body.append(intro, list);
        window.DbmnModal.show({
            title: view.endpoint ? `Rules for ${view.endpoint.name}` : 'Rules',
            body,
            size: 'lg',
            maximisable: true,
            ...(opts && opts.over ? { over: true } : {}),
            help: { doc: 'response-rules', section: 'check-this-run' },
            actions: [
                { id: 'close', label: 'Close', variant: 'secondary' },
                { id: 'check', label: 'Check this run', variant: 'primary' }
            ]
        }).then(result => {
            if (result && result.actionId === 'check') send('console.rules.recheck');
        });
    }

    window.addEventListener('message', event => {
        const m = event.data;
        if (!m || m.type !== 'rules.view' || !m.endpointId) return;
        view = m.view || null;
        paint();
    });

    function start() {
        const b = button();
        if (b) b.addEventListener('click', () => open());
        send('console.rules.get');
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();

    /** Called by the page's switchTab: Rules follows the tab. */
    function onSwitchTab(name) {
        tab = name;
        paint();
    }

    window.ConsoleRules = { open, marks, onSwitchTab };
})();
