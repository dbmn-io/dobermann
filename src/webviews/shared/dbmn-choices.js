// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * <dbmn-choices>: the views inside a screen, one of them shown (the design system; issue #46). The Hub's tabs are
 * things you open and close; anything inside a screen that switches what you see is a fixed set, and wears this
 * instead: a recessed track with the open choice raised, so the two never look alike.
 *
 *   <dbmn-choices id="views" label="Show"></dbmn-choices>          (small: <dbmn-choices small>, inside a panel)
 *   views.choices = [{ id: 'requests', label: 'Requests', icon: 'layers', count: 180 },
 *                    { id: 'errors', label: 'Errors', icon: 'circle-x', count: 8 },
 *                    { id: 'raw', label: 'Raw' }];                  // icon and count are optional
 *   views.value = 'errors';
 *   views.setCount('errors', 9);   views.setHidden('links', false);
 *
 *   dbmn-choices-change { id }   a choice was picked (the screen sets `value` when it has moved)
 *
 * When the track doesn't fit, the words go first (each choice keeps its icon, its count and its name in the
 * tooltip), then the counts, leaving the icons: icons stand in for words, nothing stands in for a count (James,
 * 2026-12-08). A choice with no icon keeps its word. Counts are plain numbers, quieter than the word, every figure
 * the same width. No colour: the open choice is raised, the rest are quiet text.
 *
 * Another component may draw the buttons itself and wear the look (the run heading does): DbmnChoices.fit(track).
 *
 * Arrow keys, Home and End move between the choices and pick them. Draws in the page (no shadow root); no business
 * logic. Needs shared/icons.js for icons; styles in shared/tabs.css.
 */
(function () {
    'use strict';
    if (typeof window === 'undefined' || !window.customElements || customElements.get('dbmn-choices')) return;

    // How much it shows, widest first: everything; icons and counts; icons only
    const FITS = ['full', 'counts', 'icons'];

    function make(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    class DbmnChoices extends HTMLElement {
        constructor() {
            super();
            this._choices = [];
            this._value = null;
        }

        connectedCallback() {
            this.setAttribute('role', 'tablist');
            if (this.hasAttribute('label')) this.setAttribute('aria-label', this.getAttribute('label'));
            if (!this._keys) {
                this._keys = event => this._key(event);
                this.addEventListener('keydown', this._keys);
            }
            if (!this._watch && window.ResizeObserver) {
                this._watch = new ResizeObserver(() => this._fitSoon());
            }
            if (this._watch) this._watch.observe(this.parentElement || this);
            this._draw();
        }
        disconnectedCallback() { if (this._watch) this._watch.disconnect(); }

        get choices() { return this._choices.slice(); }
        set choices(list) { this._choices = (list || []).filter(Boolean).map(c => ({ ...c })); this._draw(); }

        get value() { return this._value; }
        set value(id) { this._value = id; this._fill(); }

        /** A choice's count as the run goes (undefined or null: no count). */
        setCount(id, n) {
            const c = this._choices.find(x => x.id === id);
            if (!c || c.count === n) return;
            c.count = n;
            this._fill();
        }
        setHidden(id, hidden) {
            const c = this._choices.find(x => x.id === id);
            if (!c || !!c.hidden === !!hidden) return;
            c.hidden = !!hidden;
            this._fill();
        }
        has(id) { return this._choices.some(x => x.id === id); }

        _draw() {
            if (!this.isConnected) return;
            // (the same choices as drawn: each kept and brought up to date, so a click never lands on a button
            //  being replaced while counts go live)
            const have = [...this.children];
            if (have.length !== this._choices.length || have.some((b, i) => b.dataset.choice !== this._choices[i].id)) {
                this.replaceChildren(...this._choices.map(c => this._button(c)));
            }
            this._fill();
        }
        _button(c) {
            const b = make('button', 'dbmn-choice');
            b.type = 'button';
            b.dataset.choice = c.id;
            b.setAttribute('role', 'tab');
            if (c.icon) {
                const icon = make('span', 'dbmn-choice-icon');
                icon.setAttribute('aria-hidden', 'true');
                if (window.Icons) window.Icons.setIcon(icon, c.icon);
                b.append(icon);
            } else {
                b.classList.add('no-icon');
            }
            b.append(make('span', 'dbmn-choice-label'), make('span', 'dbmn-choice-count'));
            b.addEventListener('click', () => this._pick(c.id));
            return b;
        }
        _fill() {
            if (!this.isConnected) return;
            const shown = this._choices.filter(c => !c.hidden);
            const focusable = shown.some(c => c.id === this._value) ? this._value : (shown[0] && shown[0].id);
            [...this.children].forEach((b, i) => {
                const c = this._choices[i];
                if (!c) return;
                const on = c.id === this._value;
                b.classList.toggle('is-on', on);
                b.setAttribute('aria-selected', String(on));
                b.tabIndex = c.id === focusable ? 0 : -1;
                b.hidden = !!c.hidden;
                const hasCount = c.count !== undefined && c.count !== null;
                b.querySelector('.dbmn-choice-label').textContent = c.label;
                const n = b.querySelector('.dbmn-choice-count');
                const text = hasCount ? String(c.count) : '';
                if (n.textContent !== text) n.textContent = text;
                n.hidden = !hasCount;
                b.classList.toggle('has-count', hasCount);
                // (the name in the tooltip, and for a screen reader, whatever is showing)
                b.title = hasCount ? `${c.label}: ${c.count}` : c.label;
                b.setAttribute('aria-label', b.title);
            });
            this._fitSoon();
        }

        _fitSoon() {
            if (this._fitting) return;
            this._fitting = requestAnimationFrame(() => { this._fitting = 0; this._fit(); });
        }
        /** The widest of FITS that fits the room the track has. */
        _fit() { if (this.isConnected) DbmnChoices.fit(this); }

        /**
         * Fits any track wearing the look (class "dbmn-choices", buttons "dbmn-choice" with a "dbmn-choice-label" and
         * a "dbmn-choice-count"): the run heading draws its own buttons, for the names its screens and tests know them
         * by, and calls this to give way the same.
         */
        static fit(track) {
            for (const fit of FITS) {
                track.dataset.fit = fit;
                if (track.scrollWidth <= track.clientWidth + 1) return fit;
            }
            return FITS[FITS.length - 1];
        }

        _pick(id) {
            this.dispatchEvent(new CustomEvent('dbmn-choices-change', { bubbles: true, detail: { id } }));
        }
        _key(event) {
            const buttons = [...this.children].filter(b => !b.hidden);
            const at = buttons.indexOf(document.activeElement);
            if (at < 0) return;
            const to = event.key === 'ArrowRight' ? at + 1 : event.key === 'ArrowLeft' ? at - 1
                : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : null;
            if (to === null) return;
            event.preventDefault();
            const b = buttons[(to + buttons.length) % buttons.length];
            b.focus();
            this._pick(b.dataset.choice);
        }
    }

    customElements.define('dbmn-choices', DbmnChoices);
    window.DbmnChoices = DbmnChoices;
})();
