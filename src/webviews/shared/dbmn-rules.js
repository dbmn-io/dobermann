// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * <dbmn-rules>: a list of response rules (#62), one component for every screen that shows them: the
 * endpoint editor (its own rules, its System's and DBMN's), the environment editor (a System's and
 * DBMN's) and the Console's Rules window. No System page: a System's rules are edited where they're listed
 * (James, 2026-12-20: "it's very wordy … It's got to be very intuitive and easy to understand quickly"). A rule flags a response that answered 200 but says in its body
 * that it failed: an Error or a Warning.
 *
 *   <dbmn-rules></dbmn-rules>
 *   list.view = { scope: 'endpoint' | 'system', endpoint?, system?: { id, name }, rows: [RuleRow] }
 *     (rules-host.ts sends it as `rules.view`; RuleRow is rule-rows.ts's)
 *
 * A System's list (the environment's Rules tab) also has its paging rule, as fields under the rules (James,
 * 2026-12-20: paging and the 200-error rules are "both just rules and we configure them in that one spot"):
 *   list.view.paging = { rule?: { pageField, firstPage, sizeField, totalPath, sizePath?, pageSize? }, own, dbmn }
 *
 *   Paging · GET                                    From DBMN
 *   Page field [page    ] first [0]   Size field [size    ]
 *   Total at   [totalCount        ]   Size at    [pageSize]
 *   Page size  [500     ] empty: the API's own, no size sent
 *   [Save]  [Use DBMN's]
 *
 * Events (bubbling): 'dbmn-rules-action' { action: 'new'|'change'|'toggle'|'delete'|'override', id? },
 * and { action: 'pagingSave', fields } | { action: 'pagingReset' } for the paging rule.
 * It draws only; the screen posts `rules.act` to its host.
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
        }
        set view(v) { this._view = v || null; this._draw(); }
        get view() { return this._view; }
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
            if (rows.length) {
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
            // (no rules: the line says so, beside New rule)
            if (!rows.length) foot.append(make('span', 'dbmn-rules-empty', 'No rules yet.'));
            foot.append(add, make('span', 'dbmn-rules-hint', 'or right-click a key in a response'));
            this.append(foot);
            if (v.paging && v.scope === 'system') this.append(this._paging(v.paging));
        }

        /** The System's paging rule, as fields: Save keeps them as the user's own; Use DBMN's / Remove takes them away. */
        _paging(paging) {
            const rule = paging.rule || { pageField: 'page', firstPage: 0, sizeField: 'size', totalPath: '' };
            const box = make('section', 'dbmn-rules-paging');
            box.dataset.help = 'pagination#paging-rule';
            const head = make('div', 'dbmn-rules-paging-head');
            head.append(make('h3', '', 'Paging · GET'),
                make('span', 'dbmn-rules-hint', paging.own ? 'Yours' : paging.dbmn ? 'From DBMN' : 'Not set: a GET comes back one page at a time'));
            const grid = make('div', 'dbmn-rules-paging-fields');
            const field = (id, label, value, placeholder, narrow) => {
                const name = make('label', '', label);
                name.htmlFor = 'dbmn-paging-' + id;
                const input = make('input');
                input.type = 'text';
                input.id = 'dbmn-paging-' + id;
                input.name = id;
                input.value = value === undefined || value === null ? '' : String(value);
                if (placeholder) input.placeholder = placeholder;
                if (narrow) input.className = 'is-narrow';
                input.spellcheck = false;
                return [name, input];
            };
            const pair = (...parts) => { const cell = make('span', 'dbmn-rules-paging-pair'); cell.append(...parts); return cell; };
            const [pageLabel, pageInput] = field('pageField', 'Page field', rule.pageField, 'page');
            const [firstLabel, firstInput] = field('firstPage', 'first', rule.firstPage, '0', true);
            const [sizeLabel, sizeInput] = field('sizeField', 'Size field', rule.sizeField, 'size');
            const [totalLabel, totalInput] = field('totalPath', 'Total at', rule.totalPath, 'header.totalCount');
            const [sizeAtLabel, sizeAtInput] = field('sizePath', 'Size at', rule.sizePath, 'header.size');
            const [pageSizeLabel, pageSizeInput] = field('pageSize', 'Page size', rule.pageSize, '', true);
            grid.append(
                pageLabel, pair(pageInput, firstLabel, firstInput), sizeLabel, sizeInput,
                totalLabel, totalInput, sizeAtLabel, sizeAtInput,
                pageSizeLabel, pair(pageSizeInput, make('span', 'dbmn-rules-hint', 'empty: the API\'s own, no size sent'))
            );
            const foot = make('div', 'dbmn-rules-foot');
            const save = make('button', 'btn btn-primary', 'Save');
            save.type = 'button';
            save.addEventListener('click', () => {
                const fields = {};
                grid.querySelectorAll('input').forEach(input => { fields[input.name] = input.value; });
                this._emit('dbmn-rules-action', { action: 'pagingSave', fields });
            });
            foot.append(save);
            if (paging.own) {
                const reset = make('button', 'btn ' + (paging.dbmn ? 'btn-secondary' : 'btn-danger'), paging.dbmn ? 'Use DBMN\'s' : 'Remove');
                reset.type = 'button';
                reset.setAttribute('data-rule-action', 'pagingReset');
                foot.append(reset);
            }
            box.append(head, grid, foot);
            return box;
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
