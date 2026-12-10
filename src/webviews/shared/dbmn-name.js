// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * <dbmn-name>: a report's name on its own screen (the design system: src/webviews/design-system).
 * It sits where the screen's top row starts, quiet, and a click makes it a box to type a new one
 * in: Enter, Tab or clicking elsewhere keeps it; only Esc puts the old one back. A name not yet given shows in
 * italics ("New query"), so it reads as unnamed and can be named from the first step.
 *
 *   <dbmn-name id="name" label="Query name" max="30"></dbmn-name>
 *   name.value = 'Open orders by item';      // what the screen's controller says it is called
 *   name.unnamed = true;                      // the name is still the one it was given by default
 *   name.addEventListener('dbmn-name-change', e => post({ type: 'query.rename', name: e.detail.name }));
 *   <dbmn-name … placeholder="Name this query">   what an empty box says
 *   name.edit();                              // the box, open and focused (a new query: named first. James,
 *                                             // 2026-11-23: "name the query and start off with focus on that").
 *                                             // A name not given yet starts empty, the placeholder showing
 *   name.addEventListener('dbmn-name-done', e => …);   // Enter pressed (renamed or not): the screen may move on
 *       The component only asks: the controller checks the name (unique, not too long) and
 *       answers with the name it kept, which the screen sets as `value` again.
 *
 * A name is cleaned as it is asked for: one line, no control characters, single spaces, at most
 * `max` characters. Renaming elsewhere (the Hub's lists, right-click → Rename) uses the same rules.
 * It draws in the page (no shadow root) and holds no business logic. Needs icons.js; styles in
 * shared/dbmn-name.css.
 */
(function () {
    'use strict';

    if (!window.customElements || customElements.get('dbmn-name')) return;

    const clean = (text, max) => String(text || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();

    class DbmnName extends HTMLElement {
        static get observedAttributes() { return ['value', 'unnamed', 'label', 'placeholder']; }

        constructor() {
            super();
            this._value = '';
            this._editing = false;
        }

        connectedCallback() {
            if (!this._built) this._build();
            this._draw();
        }
        attributeChangedCallback(name, _old, now) {
            if (name === 'value') this._value = now || '';
            if (this._built) this._draw();
        }

        get value() { return this._value; }
        set value(text) { this._value = String(text || ''); if (this._built && !this._editing) this._draw(); }
        get unnamed() { return this.hasAttribute('unnamed'); }
        set unnamed(on) { this.toggleAttribute('unnamed', !!on); }
        get max() { return Number(this.getAttribute('max')) || 30; }
        /** Open the box to type a name in, focused: a name not given yet starts empty (its placeholder shows). */
        edit() {
            if (!this._built) this._build();
            this._draw();
            this._edit();
        }

        _build() {
            this._built = true;
            this._show = document.createElement('button');
            this._show.type = 'button';
            this._show.className = 'dbmn-name-show';
            this._text = document.createElement('span');
            this._text.className = 'dbmn-name-text';
            const pencil = document.createElement('span');
            pencil.className = 'dbmn-name-pencil';
            pencil.setAttribute('aria-hidden', 'true');
            // (a page that loads icons.js after this, Run Batch: the pencil drawn once it has; its room kept meanwhile,
            //  dbmn-name.css, so the name is as wide on every screen and nothing moves as Execute hands Review over)
            if (window.Icons) window.Icons.setIcon(pencil, 'pencil');
            else window.addEventListener('DOMContentLoaded', () => { if (window.Icons && !pencil.firstChild) window.Icons.setIcon(pencil, 'pencil'); }, { once: true });
            this._show.append(this._text, pencil);
            this._input = document.createElement('input');
            this._input.type = 'text';
            this._input.className = 'dbmn-name-input';
            this._input.hidden = true;
            this._input.spellcheck = false;
            // Not a sign-in: password managers stay out (as in every DBMN dialog)
            this._input.setAttribute('autocomplete', 'off');
            this._input.setAttribute('data-1p-ignore', 'true');
            this._input.setAttribute('data-lpignore', 'true');
            this._input.setAttribute('data-bwignore', 'true');
            this._input.setAttribute('data-form-type', 'other');
            this.replaceChildren(this._show, this._input);

            this._show.addEventListener('click', () => this._edit());
            this._input.addEventListener('keydown', event => {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    this._done(true);
                    this.dispatchEvent(new CustomEvent('dbmn-name-done', { bubbles: true, detail: { name: this._value } }));
                }
                else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); this._done(false); }
            });
            // Leaving the box (Tab, a click elsewhere) keeps what was typed: only Esc gives it up
            this._input.addEventListener('blur', () => { if (this._editing) this._done(true, true); });
        }

        _draw() {
            const label = this.getAttribute('label') || 'Name';
            this._text.textContent = this._value;
            this._show.title = `${this._value}\nClick to rename`;
            this._show.setAttribute('aria-label', `${label}: ${this._value}. Rename`);
            this._input.setAttribute('aria-label', label);
            this._input.maxLength = this.max;
            this._input.placeholder = this.getAttribute('placeholder') || '';
        }

        _edit() {
            this._editing = true;
            // (a name not given yet: an empty box, its placeholder showing; leaving it empty keeps the name)
            this._input.value = this.unnamed && this.hasAttribute('placeholder') ? '' : this._value;
            this._show.hidden = true;
            this._input.hidden = false;
            this._input.focus();
            this._input.select();
        }

        /** Enter or leaving asks for the name typed; Esc keeps the one it has. `left`: the focus has gone elsewhere, and stays there. */
        _done(keep, left) {
            if (!this._editing) return;
            this._editing = false;
            const name = clean(this._input.value, this.max);
            this._input.hidden = true;
            this._show.hidden = false;
            if (keep && name && name !== this._value) {
                // Shown at once; the controller's answer (the name it kept) is set as `value`
                this._value = name;
                this.unnamed = false;
                this.dispatchEvent(new CustomEvent('dbmn-name-change', { bubbles: true, detail: { name } }));
            }
            this._draw();
            if (!left) this._show.focus({ preventScroll: true });
        }
    }

    customElements.define('dbmn-name', DbmnName);
})();
