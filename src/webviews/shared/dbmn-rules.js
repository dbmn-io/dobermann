// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * <dbmn-rules>: a list of response rules (#62), one component for every screen that shows them: the
 * endpoint editor (its own rules, its System's and DBMN's), the System page and the environment
 * editor (a System's and DBMN's). A rule flags a response that answered 200 but says in its body
 * that it failed: an Error or a Warning.
 *
 *   <dbmn-rules></dbmn-rules>
 *   list.view = { scope: 'endpoint' | 'system', endpoint?, system?: { id, name }, rows: [RuleRow] }
 *     (rules-host.ts sends it as `rules.view`; RuleRow is rule-rows.ts's)
 *   list.openSystem = true     // an "Open <System>" button (not on the System page itself)
 *
 * Events (bubbling): 'dbmn-rules-action' { action: 'new'|'change'|'toggle'|'delete'|'override', id? },
 * 'dbmn-rules-open-system' { systemId }. It draws only; the screen posts `rules.act` to its host.
 * A rule saved here can be changed, turned off and deleted; one from above (the System's, DBMN's)
 * turned off here or overridden here; the System's can also be changed, which changes it for the
 * System. In the page (no shadow root); styles in dbmn-rules.css.
 */
(function () {
    'use strict';
    if (typeof window === 'undefined' || !window.customElements || customElements.get('dbmn-rules')) return;

    function make(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    }
    function icon(name) {
        const span = make('span', 'btn-icon icon');
        span.setAttribute('aria-hidden', 'true');
        if (window.Icons && typeof window.Icons.icon === 'function') span.innerHTML = window.Icons.icon(name);
        return span;
    }

    class DbmnRules extends HTMLElement {
        constructor() {
            super();
            this._view = null;
            this._openSystem = false;
        }
        set view(v) { this._view = v || null; this._draw(); }
        get view() { return this._view; }
        set openSystem(on) { this._openSystem = !!on; this._draw(); }
        connectedCallback() {
            if (!this._wired) {
                this._wired = true;
                this.addEventListener('click', e => this._click(e));
                this.addEventListener('change', e => this._click(e));
            }
            this._draw();
        }

        _emit(name, detail) {
            this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true }));
        }

        _click(event) {
            const target = event.target instanceof Element ? event.target.closest('[data-rule-action]') : null;
            if (!target || !this.contains(target)) return;
            if (event.type === 'click' && target.tagName === 'INPUT') return; // a toggle reports on change
            const action = target.getAttribute('data-rule-action');
            if (action === 'open-system') {
                this._emit('dbmn-rules-open-system', { systemId: this._view && this._view.system ? this._view.system.id : '' });
                return;
            }
            this._emit('dbmn-rules-action', { action, id: target.getAttribute('data-rule-id') || undefined });
        }

        _draw() {
            if (!this.isConnected) return;
            const v = this._view;
            this.replaceChildren();
            this.classList.add('dbmn-rules');
            if (!v) {
                this.append(make('p', 'dbmn-rules-empty', 'Loading rules…'));
                return;
            }
            const rows = Array.isArray(v.rows) ? v.rows : [];
            const scopeEndpoint = v.scope === 'endpoint';
            if (!rows.length) {
                this.append(make('p', 'dbmn-rules-empty', scopeEndpoint
                    ? 'No rules. Every response that answers 200 is Completed.'
                    : 'No rules yet. Every response that answers 200 is Completed.'));
            } else {
                const list = make('div', 'dbmn-rules-list');
                list.setAttribute('role', 'table');
                list.setAttribute('aria-label', 'Rules');
                const head = make('div', 'dbmn-rules-row dbmn-rules-head');
                head.setAttribute('role', 'row');
                ['On', scopeEndpoint ? 'Saved on' : 'From', 'A response matches when', 'Flags', 'Reason shown', ''].forEach(text => {
                    const cell = make('span', 'dbmn-rules-cell', text);
                    cell.setAttribute('role', 'columnheader');
                    head.append(cell);
                });
                list.append(head);
                rows.forEach(row => list.append(this._row(row, v)));
                this.append(list);
            }
            const foot = make('div', 'dbmn-rules-foot');
            const add = make('button', 'btn btn-secondary');
            add.type = 'button';
            add.setAttribute('data-rule-action', 'new');
            add.append(icon('plus'), document.createTextNode('New rule'));
            foot.append(add, make('span', 'dbmn-rules-hint', 'or right-click a key in any response in the Console'));
            if (this._openSystem && v.system) {
                const open = make('button', 'btn btn-secondary dbmn-rules-open');
                open.type = 'button';
                open.setAttribute('data-rule-action', 'open-system');
                open.append(icon('external-link'), document.createTextNode(`Open ${v.system.name}`));
                foot.append(open);
            }
            this.append(foot);
        }

        _row(row, v) {
            const line = make('div', 'dbmn-rules-row' + (row.enabled ? '' : ' is-off') + (row.overriddenHere ? ' is-overridden' : ''));
            line.setAttribute('role', 'row');
            line.setAttribute('data-rule-id', row.id);
            const cell = (className) => { const c = make('span', 'dbmn-rules-cell ' + (className || '')); c.setAttribute('role', 'cell'); return c; };

            const on = cell('dbmn-rules-on');
            const toggle = make('input');
            toggle.type = 'checkbox';
            toggle.checked = !!row.enabled;
            toggle.disabled = !!row.overriddenHere;
            toggle.setAttribute('data-rule-action', 'toggle');
            toggle.setAttribute('data-rule-id', row.id);
            toggle.setAttribute('aria-label', (row.enabled ? 'Turn off: ' : 'Turn on: ') + row.when);
            on.append(toggle);

            const place = cell('dbmn-rules-place');
            place.append(make('span', 'dbmn-rules-place-name', row.own && v.scope === 'endpoint' ? 'This endpoint' : row.placeName));
            if (row.place === 'dbmn') place.append(make('span', 'status-pill-generic is-quiet dbmn-rules-tag', 'from DBMN'));

            const when = cell('dbmn-rules-when');
            when.append(make('code', '', row.when));
            if (row.overridesWhen !== undefined) when.append(make('span', 'dbmn-rules-note', 'overrides ' + row.overridesWhen));
            if (row.overriddenHere) when.append(make('span', 'dbmn-rules-note', 'overridden here'));
            else if (!row.enabled && !row.own) when.append(make('span', 'dbmn-rules-note', 'off here'));

            const flag = cell('dbmn-rules-flag');
            flag.append(make('span', 'status-pill-generic ' + (row.flag === 'warning' ? 'is-warn' : 'is-bad'), row.flag === 'warning' ? 'Warning' : 'Error'));

            const reason = cell('dbmn-rules-reason');
            if (row.reason) reason.append(make('code', '', row.reason));

            const acts = cell('dbmn-rules-acts');
            const button = (action, label, title) => {
                const b = make('button', 'btn btn-secondary', label);
                b.type = 'button';
                b.setAttribute('data-rule-action', action);
                b.setAttribute('data-rule-id', row.id);
                if (title) b.title = title;
                return b;
            };
            if (row.own) {
                acts.append(button('change', 'Change'), button('delete', 'Delete', 'Delete this rule'));
            } else {
                if (row.place === 'system') acts.append(button('change', 'Change', `Change it on ${row.placeName}: every endpoint of it`));
                if (!row.overriddenHere) acts.append(button('override', 'Override', 'Save a rule here that is checked in its place'));
            }
            line.append(on, place, when, flag, reason, acts);
            return line;
        }
    }
    customElements.define('dbmn-rules', DbmnRules);
})();
