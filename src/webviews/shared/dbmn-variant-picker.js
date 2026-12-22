// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * <dbmn-variant-picker>: which of an endpoint's variants a run sends (dobermann#74; the design system:
 * src/webviews/design-system). One small button, the variant's name on it; a click lists the variants, the
 * one picked ticked, each with its tags under it. Run Batch's Step 1 wears it, and the endpoint editor beside
 * Request Body (`editable`, below).
 *
 *   <dbmn-variant-picker id="variant"></dbmn-variant-picker>
 *   picker.items = [{ id: 'a', name: 'Create PO', tags: ['regression'] }, { id: 'b', name: 'All inners' }];   // the first is the default
 *   picker.value = 'b';
 *   picker.addEventListener('dbmn-variant-pick', e => …e.detail.id…);   the screen sets `value` once it has switched
 *
 * Hidden while there is only one variant: there is nothing to pick.
 *
 * `editable` (the endpoint editor, beside Request Body): shown with one variant too, a dot on it while the open
 * one has unsaved edits (`changed` on an item), and under the variants in its menu: New variant, Rename…,
 * Make default and Delete, for the open one:
 *
 *   <dbmn-variant-picker editable></dbmn-variant-picker>
 *   dbmn-variant-new {}   ·   dbmn-variant-action { id, action: 'rename' | 'default' | 'delete' }
 *
 * Draws in the page (no shadow root) and decides nothing. Needs icons.js and dbmn-context-menu.js; styles in
 * shared/dbmn-variants.css.
 */
(function () {
    'use strict';
    if (typeof window === 'undefined' || !window.customElements || customElements.get('dbmn-variant-picker')) return;

    const icon = name => (window.Icons && window.Icons.icon ? window.Icons.icon(name) : '');

    class DbmnVariantPicker extends HTMLElement {
        constructor() {
            super();
            this._items = [];
            this._value = '';
        }

        connectedCallback() {
            this.classList.add('dbmn-variant-picker');
            if (!this._wired) {
                this._wired = true;
                this.addEventListener('click', e => {
                    const button = e.target.closest('.dbmn-variant-picker-btn');
                    if (button) this._open(button);
                });
            }
            this._draw();
        }

        get items() { return this._items; }
        set items(list) { this._items = Array.isArray(list) ? list.filter(v => v && v.id) : []; this._draw(); }
        get value() { return this._current() ? this._current().id : ''; }
        set value(id) { this._value = id || ''; this._draw(); }

        _current() {
            return this._items.find(v => v.id === this._value) || this._items[0];
        }

        _draw() {
            if (!this.isConnected) return;
            this.hidden = this._items.length < (this.hasAttribute('editable') ? 1 : 2);
            const v = this._current();
            this.replaceChildren();
            if (!v) return;
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'dbmn-variant-picker-btn';
            button.setAttribute('aria-haspopup', 'menu');
            button.title = 'The variant this run sends';
            const glyph = document.createElement('span');
            glyph.className = 'dbmn-variant-icon';
            glyph.innerHTML = icon('package-open');
            const name = document.createElement('span');
            name.className = 'dbmn-variant-picker-name';
            name.textContent = v.name;
            if (v.changed) button.title = 'This variant has edits not saved yet';
            const dot = document.createElement('span');
            dot.className = 'dbmn-variant-changed';
            dot.hidden = !v.changed;
            const chevron = document.createElement('span');
            chevron.className = 'dbmn-variant-picker-chevron';
            chevron.innerHTML = icon('chevron-down');
            button.append(glyph, name, dot, chevron);
            this.appendChild(button);
        }

        _open(button) {
            if (!window.DbmnContextMenu) return;
            const current = this._current();
            // (a second line only for tags: the menu makes a row with one bold, so all or none would match)
            const tagged = this._items.some(v => v.tags && v.tags.length);
            const items = this._items.map(v => ({
                id: 'pick:' + v.id,
                label: v.changed ? `${v.name} •` : v.name,
                icon: 'package-open',
                checked: !!current && v.id === current.id,
                ...(tagged ? { detail: (v.tags || []).join(' · ') || 'No tags' } : {})
            }));
            if (this.hasAttribute('editable') && current) {
                const first = this._items[0];
                items.push({ separator: true },
                    { id: 'new', label: 'New variant', icon: 'package-plus' },
                    { id: 'rename', label: `Rename ${current.name}…`, icon: 'pencil' });
                if (current !== first) items.push({ id: 'default', label: 'Make default', icon: 'star' });
                if (this._items.length > 1) items.push({ id: 'delete', label: `Delete ${current.name}`, icon: 'trash-2', danger: true });
            }
            window.DbmnContextMenu.show(button, items, choice => {
                if (!choice) return;
                if (choice.startsWith('pick:')) {
                    const id = choice.slice(5);
                    if (!current || id !== current.id) this.dispatchEvent(new CustomEvent('dbmn-variant-pick', { bubbles: true, detail: { id } }));
                } else if (choice === 'new') {
                    this.dispatchEvent(new CustomEvent('dbmn-variant-new', { bubbles: true, detail: {} }));
                } else {
                    this.dispatchEvent(new CustomEvent('dbmn-variant-action', { bubbles: true, detail: { id: current.id, action: choice } }));
                }
            });
        }
    }

    customElements.define('dbmn-variant-picker', DbmnVariantPicker);
})();
