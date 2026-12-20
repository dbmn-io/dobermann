// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * <dbmn-tags>: a field of tags (the design system: src/webviews/design-system). Typed and Enter (or a comma)
 * makes a chip; × or Backspace takes one away; the tags already in use are offered as you type (tag-suggest.js,
 * when the page has it). The look of the endpoint editor's Tags field (core.css .tag-chip-input), which moves
 * onto this as it is worked on. A business object's variant keeps its tags with it (dobermann#74).
 *
 *   <dbmn-tags id="tags" placeholder="Add tag, press Enter"></dbmn-tags>
 *   tags.value = ['sscc receiving'];      // the tags shown
 *   tags.known = ['regression', …];       // offered as you type
 *   tags.addEventListener('dbmn-tags-change', e => …e.detail.value…);
 *
 * Tags are kept as they are written, trimmed, lower case, each once. Draws in the page (no shadow root).
 */
(function () {
    'use strict';
    if (typeof window === 'undefined' || !window.customElements || customElements.get('dbmn-tags')) return;

    const clean = tag => String(tag || '').trim().replace(/\s+/g, ' ').toLowerCase();

    class DbmnTags extends HTMLElement {
        constructor() {
            super();
            this._value = [];
            this._known = [];
        }

        connectedCallback() {
            this.classList.add('tag-chip-input', 'dbmn-tags');
            if (!this._input) {
                const input = document.createElement('input');
                input.type = 'text';
                input.className = 'tag-chip-textinput';
                input.placeholder = this.getAttribute('placeholder') || 'Add tag, press Enter';
                input.setAttribute('autocomplete', 'off');
                input.setAttribute('aria-label', this.getAttribute('aria-label') || 'Tags');
                this._input = input;
                this.appendChild(input);
                if (window.TagSuggest) {
                    window.TagSuggest.attach(input, {
                        getKnown: () => this._known,
                        getCurrent: () => this._value,
                        onPick: tag => { input.value = ''; this._add(tag); input.focus(); }
                    });
                }
                input.addEventListener('keydown', e => {
                    if (e.key === 'Enter' || e.key === ',') {
                        e.preventDefault();
                        this._commit();
                    } else if (e.key === 'Backspace' && !input.value && this._value.length) {
                        this._set(this._value.slice(0, -1), true);
                    }
                });
                input.addEventListener('blur', () => this._commit());
                this.addEventListener('click', e => {
                    const remove = e.target.closest('.tag-chip-remove');
                    if (remove) {
                        this._set(this._value.filter(t => t !== remove.dataset.tag), true);
                        input.focus();
                    } else if (e.target === this) input.focus();
                });
            }
            this._draw();
        }

        get value() { return this._value.slice(); }
        set value(list) { this._set(list, false); }
        get known() { return this._known.slice(); }
        set known(list) { this._known = Array.isArray(list) ? list.map(clean).filter(Boolean) : []; }

        _commit() {
            const text = this._input ? this._input.value : '';
            if (!text.trim()) return;
            this._input.value = '';
            text.split(',').forEach(t => this._add(t));
        }

        _add(tag) {
            const t = clean(tag);
            if (t && !this._value.includes(t)) this._set([...this._value, t], true);
        }

        _set(list, tell) {
            const next = [];
            (Array.isArray(list) ? list : []).map(clean).forEach(t => { if (t && !next.includes(t)) next.push(t); });
            this._value = next;
            this._draw();
            if (tell) this.dispatchEvent(new CustomEvent('dbmn-tags-change', { bubbles: true, detail: { value: next.slice() } }));
        }

        _draw() {
            if (!this._input) return;
            this.querySelectorAll('.tag-chip').forEach(el => el.remove());
            this._value.forEach(tag => {
                const chip = document.createElement('span');
                chip.className = 'tag-chip';
                chip.dataset.tag = tag;
                const label = document.createElement('span');
                label.className = 'tag-chip-label';
                label.textContent = tag;
                const remove = document.createElement('button');
                remove.type = 'button';
                remove.className = 'tag-chip-remove';
                remove.dataset.tag = tag;
                remove.setAttribute('aria-label', `Remove tag ${tag}`);
                remove.textContent = '×';
                chip.append(label, remove);
                this.insertBefore(chip, this._input);
            });
        }
    }

    customElements.define('dbmn-tags', DbmnTags);
})();
