// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * <dbmn-recent-runs>, on screen "Recent inputs": what was run lately, whole runs at a time (James, 2026-12-24: "the last
 * 10 unique runs"). A button; under it a list, an entry for each different run's input, of one order or a hundred: load
 * it, execute it, tick several and load those, or load them all. Run wears it on its table's toolbar.
 *
 * It is the input that is used again, and new JSON is built from it. The Console's Re-run and Reprocess send the JSON
 * already sent. The two never share a word (James, 2026-12-24: "it's got to be very distinct"): no "again", no "re-run" here.
 *
 *   <dbmn-recent-runs id="recent" hidden></dbmn-recent-runs>
 *   recent.items = [{ id: '0', title: 'Fetch & Co · STORE-118', detail: 'SKU-1 · 12,  SKU-2 · 4', when: '2 lines · 4 min ago', fresh: true }, …];
 *   recent.open();                     // shown; the keys stay where they are, so typing goes on (and closes it)
 *   dbmn-recent-load { ids }           // one clicked, the ticked, or all
 *   dbmn-recent-run  { id }            // Execute: this input, now
 *   dbmn-recent-open                   // about to be shown by its button: the screen may give newer items
 *
 * Hidden with no items. Draws in the page (no shadow root) and reports clicks; what is loaded or run is the screen's.
 * Needs icons.js; styles in shared/dbmn-recent-runs.css.
 */
(function () {
    'use strict';
    if (typeof window === 'undefined' || !window.customElements || customElements.get('dbmn-recent-runs')) return;

    const make = (tag, className, text) => { const e = document.createElement(tag); if (className) e.className = className; if (text !== undefined) e.textContent = text; return e; };
    const button = (className, text) => { const b = make('button', className, text); b.type = 'button'; return b; };

    class DbmnRecentRuns extends HTMLElement {
        constructor() {
            super();
            this._items = [];
            this._ticked = new Set();
            this._list = null;
            this._outside = e => { if (!this.contains(e.target)) this.close(); };
            this._place = () => this._placeList();
            // (typing in the table goes on with the list open; the first key closes it)
            this._keys = e => {
                const inside = this._list && this._list.contains(e.target);
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.close(); if (inside) this._button.focus(); return; }
                if (!inside) { if (e.target !== this._button && !/^(Shift|Control|Alt|Meta)$/.test(e.key)) this.close(); return; }
                if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
                e.preventDefault();
                const all = Array.from(this._list.querySelectorAll('.dbmn-recent-what'));
                const row = document.activeElement.closest('.dbmn-recent-item');
                const at = row ? all.indexOf(row.querySelector('.dbmn-recent-what')) : all.length;
                all[(at + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
            };
        }

        connectedCallback() {
            this.classList.add('dbmn-recent-runs');
            if (!this._button) {
                this._button = button('btn btn-secondary dbmn-recent-btn');
                this._button.setAttribute('aria-haspopup', 'dialog');
                this._button.append(make('span', '', 'Recent inputs'));
                this._chevron = make('span', 'dbmn-recent-chevron');
                this._button.append(this._chevron);
                this._button.addEventListener('click', () => {
                    if (this._list) { this.close(); return; }
                    this.dispatchEvent(new CustomEvent('dbmn-recent-open', { bubbles: true }));
                    this.open();
                    this._list?.querySelector('.dbmn-recent-what')?.focus();
                });
                this.append(this._button);
            }
            this._draw();
        }
        disconnectedCallback() { this.close(); }

        get items() { return this._items; }
        set items(list) {
            this._items = Array.isArray(list) ? list.filter(i => i && i.id !== undefined) : [];
            // (a list open under the pointer keeps its ticks and stays as it is)
            if (!this._list) this._ticked.clear();
            this._draw();
        }
        get isOpen() { return !!this._list; }

        open() {
            if (this._list || !this._items.length || !this.isConnected) return;
            this._ticked.clear();
            this._list = make('div', 'dbmn-recent-list');
            this._list.setAttribute('role', 'dialog');
            this._list.setAttribute('aria-label', 'Recent inputs');
            this._drawList();
            this.append(this._list);
            this._button.setAttribute('aria-expanded', 'true');
            this._placeList();
            document.addEventListener('mousedown', this._outside, true);
            document.addEventListener('keydown', this._keys, true);
            window.addEventListener('resize', this._place);
        }
        close() {
            if (!this._list) return;
            this._list.remove();
            this._list = null;
            this._button.setAttribute('aria-expanded', 'false');
            document.removeEventListener('mousedown', this._outside, true);
            document.removeEventListener('keydown', this._keys, true);
            window.removeEventListener('resize', this._place);
        }

        _draw() {
            this.hidden = !this._items.length;
            if (this._chevron && !this._chevron.innerHTML && window.Icons && window.Icons.icon) this._chevron.innerHTML = window.Icons.icon('chevron-down');
            if (this.hidden) this.close();
        }
        _drawList() {
            const rows = this._items.map(item => {
                const row = make('div', 'dbmn-recent-item' + (item.fresh ? ' is-fresh' : ''));
                const tick = make('input', 'dbmn-recent-tick');
                tick.type = 'checkbox';
                tick.setAttribute('aria-label', `Tick ${item.title}`);
                tick.addEventListener('change', () => { if (tick.checked) this._ticked.add(item.id); else this._ticked.delete(item.id); this._drawFoot(); });
                const what = button('dbmn-recent-what');
                what.title = 'Load into the table';
                what.append(make('span', 'dbmn-recent-title', item.title));
                if (item.detail) what.append(make('span', 'dbmn-recent-detail', item.detail));
                what.addEventListener('click', () => this._load([item.id]));
                const again = button('btn btn-secondary dbmn-recent-execute', 'Execute');
                again.title = 'Build new JSON from this input and send it';
                again.addEventListener('click', () => { this.close(); this.dispatchEvent(new CustomEvent('dbmn-recent-run', { bubbles: true, detail: { id: item.id } })); });
                row.append(tick, what, make('span', 'dbmn-recent-when', item.when || ''), again);
                return row;
            });
            this._foot = make('div', 'dbmn-recent-foot');
            this._list.replaceChildren(make('div', 'dbmn-recent-head', 'What you entered before. New JSON is built from it, with new sequence numbers and dates.'), ...rows, this._foot);
            this._drawFoot();
        }
        _drawFoot() {
            const ticked = this._items.filter(i => this._ticked.has(i.id)).map(i => i.id);
            const n = this._items.length;
            const load = button('btn btn-primary dbmn-recent-load', ticked.length ? `Load ${ticked.length} ticked` : n > 1 ? `Load all ${n}` : 'Load it');
            load.addEventListener('click', () => this._load(ticked.length ? ticked : this._items.map(i => i.id)));
            this._foot.replaceChildren(load);
            if (n > 1) this._foot.append(make('span', 'dbmn-recent-says', 'Or click one to load just that. Tick to choose several.'));
        }
        _load(ids) {
            this.close();
            this.dispatchEvent(new CustomEvent('dbmn-recent-load', { bubbles: true, detail: { ids } }));
        }
        /** Under its button, inside the window. */
        _placeList() {
            if (!this._list) return;
            const r = this._button.getBoundingClientRect();
            const wide = Math.min(720, window.innerWidth - 16);
            this._list.style.width = `${wide}px`;
            this._list.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - wide - 8))}px`;
            this._list.style.top = `${r.bottom + 4}px`;
            this._list.style.maxHeight = `${Math.max(120, window.innerHeight - r.bottom - 16)}px`;
        }
    }
    customElements.define('dbmn-recent-runs', DbmnRecentRuns);
})();
