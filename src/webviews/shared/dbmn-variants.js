// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * <dbmn-variants>: the variants of one endpoint (or, later, one object), one of them open (dobermann#74; the
 * design system: src/webviews/design-system). A variant is a named body: "Create PO", "All inners",
 * "Unclose PO"… The first is the default: what a run uses when no other is picked.
 *
 * Not <dbmn-choices>: those are a fixed set of views in a screen; these are the person's own, as many as they
 * make, so they run down a list with their tags beside them.
 *
 *   <dbmn-variants id="variants"></dbmn-variants>
 *   variants.items = [{ id: 'a', name: 'Create PO', tags: ['regression'] },
 *                     { id: 'b', name: 'All inners', tags: ['sscc receiving'], changed: true }];   // the first is the default
 *   variants.value = 'b';                 // the open one
 *
 *   dbmn-variants-open   { id }                       one was clicked (the screen sets `value` when it has opened it)
 *   dbmn-variants-new    {}                           "New variant" was clicked
 *   dbmn-variants-action { id, action }               from a row's menu (right-click, or its ⋯): 'rename',
 *                                                     'default' (make it the default) or 'delete'
 *
 * A row shows a variant's name, "default" on the first, its tags as chips, and a dot while it has edits not
 * yet saved (`changed`). Arrow keys move between rows and open them. Draws in the page (no shadow root), keeps
 * nothing and decides nothing: renaming, deleting and saving are the screen's. Needs icons.js and
 * dbmn-context-menu.js; styles in shared/dbmn-variants.css.
 */
(function () {
    'use strict';
    if (typeof window === 'undefined' || !window.customElements || customElements.get('dbmn-variants')) return;

    const icon = name => (window.Icons && window.Icons.icon ? window.Icons.icon(name) : '');
    const make = (tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
    };

    class DbmnVariants extends HTMLElement {
        constructor() {
            super();
            this._items = [];
            this._value = '';
        }

        connectedCallback() {
            this.classList.add('dbmn-variants');
            this.setAttribute('role', 'listbox');
            if (!this.hasAttribute('aria-label')) this.setAttribute('aria-label', 'Variants');
            if (!this._wired) {
                this._wired = true;
                this.addEventListener('click', e => this._onClick(e));
                this.addEventListener('contextmenu', e => this._onMenu(e));
                this.addEventListener('keydown', e => this._onKey(e));
            }
            this._draw();
        }

        get items() { return this._items; }
        set items(list) { this._items = Array.isArray(list) ? list.filter(v => v && v.id) : []; this._draw(); }

        get value() { return this._value; }
        set value(id) { this._value = String(id || ''); this._draw(); }

        _draw() {
            if (!this.isConnected) return;
            const open = this._value || (this._items[0] && this._items[0].id);
            this.textContent = '';
            this._items.forEach((v, i) => {
                const row = make('div', 'dbmn-variant' + (v.id === open ? ' is-open' : ''));
                row.dataset.id = v.id;
                row.setAttribute('role', 'option');
                row.setAttribute('aria-selected', v.id === open ? 'true' : 'false');
                row.tabIndex = v.id === open ? 0 : -1;
                const glyph = make('span', 'dbmn-variant-icon');
                glyph.innerHTML = icon('package-open');
                const name = make('span', 'dbmn-variant-name', v.name);
                name.title = v.name;
                row.append(glyph, name);
                if (v.changed) {
                    const dot = make('span', 'dbmn-variant-changed');
                    dot.title = 'Changed, not yet saved';
                    row.appendChild(dot);
                }
                (v.tags || []).slice(0, 3).forEach(t => row.appendChild(make('span', 'dbmn-variant-tag', t)));
                if ((v.tags || []).length > 3) row.appendChild(make('span', 'dbmn-variant-tag', `+${v.tags.length - 3}`));
                if (i === 0 && String(v.name).toLowerCase() !== 'default') row.appendChild(make('span', 'dbmn-variant-default', 'default'));
                const more = make('button', 'dbmn-variant-more icon');
                more.type = 'button';
                more.title = `${v.name}: rename, make default, delete`;
                more.setAttribute('aria-label', more.title);
                more.innerHTML = icon('ellipsis');
                row.appendChild(more);
                this.appendChild(row);
            });
            const add = make('button', 'dbmn-variant-new');
            add.type = 'button';
            add.innerHTML = icon('package-plus');
            add.appendChild(make('span', '', 'New variant'));
            add.title = 'Save what is shown now as a new variant';
            this.appendChild(add);
        }

        _row(target) { return target && target.closest ? target.closest('.dbmn-variant') : null; }

        _onClick(e) {
            if (e.target.closest('.dbmn-variant-new')) {
                this.dispatchEvent(new CustomEvent('dbmn-variants-new', { bubbles: true, detail: {} }));
                return;
            }
            const row = this._row(e.target);
            if (!row) return;
            const more = e.target.closest('.dbmn-variant-more');
            if (more) { this._openMenu(more, row.dataset.id); return; }
            this.dispatchEvent(new CustomEvent('dbmn-variants-open', { bubbles: true, detail: { id: row.dataset.id } }));
        }

        _onMenu(e) {
            const row = this._row(e.target);
            if (!row) return;
            e.preventDefault();
            this._openMenu(e, row.dataset.id);
        }

        _openMenu(anchor, id) {
            const index = this._items.findIndex(v => v.id === id);
            if (index < 0 || !window.DbmnContextMenu) return;
            const only = this._items.length === 1;
            const items = [
                { id: 'rename', label: 'Rename…', icon: 'package-pen' },
                ...(index > 0 ? [{ id: 'default', label: 'Make default', icon: 'star' }] : []),
                ...(only ? [] : [{ separator: true }, { id: 'delete', label: 'Delete variant', icon: 'trash-2', danger: true }]),
            ];
            window.DbmnContextMenu.show(anchor, items, action => {
                if (!action) return;
                this.dispatchEvent(new CustomEvent('dbmn-variants-action', { bubbles: true, detail: { id, action } }));
            });
        }

        _onKey(e) {
            const rows = Array.from(this.querySelectorAll('.dbmn-variant'));
            const at = rows.indexOf(this._row(document.activeElement));
            if (at < 0) return;
            let to = -1;
            if (e.key === 'ArrowDown') to = Math.min(rows.length - 1, at + 1);
            else if (e.key === 'ArrowUp') to = Math.max(0, at - 1);
            else if (e.key === 'Home') to = 0;
            else if (e.key === 'End') to = rows.length - 1;
            else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); this._openMenu(rows[at].querySelector('.dbmn-variant-more'), rows[at].dataset.id); return; }
            if (to < 0 || to === at) return;
            e.preventDefault();
            const id = rows[to].dataset.id;
            this.dispatchEvent(new CustomEvent('dbmn-variants-open', { bubbles: true, detail: { id } }));
            const next = this.querySelector(`.dbmn-variant[data-id="${CSS.escape(id)}"]`);
            if (next) next.focus();
        }
    }

    customElements.define('dbmn-variants', DbmnVariants);
})();
