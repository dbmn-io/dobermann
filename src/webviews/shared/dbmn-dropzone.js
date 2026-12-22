// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * <dbmn-dropzone>: the box a file is dropped on, or clicked to browse for one. Run Batch's (its look and its
 * words' sizes, from modals.css and data-transformer.css `.csv-dropzone`), as a component, so every screen that
 * takes a file looks the same (Import, dbmn-platform#482).
 *
 *   <dbmn-dropzone text="Drag & drop a file here, or click to browse"
 *                  hint="A DBMN export (.dbmn.zip) or a Postman collection (.json)"
 *                  note="…a quieter line under the hint…" accept=".zip,.json"></dbmn-dropzone>
 *   zone.addEventListener('dbmn-dropzone-file', e => read(e.detail.file));
 *   zone.busy = 'Reading orders.json…';   // while the screen reads it; '' when done
 *   zone.browse();                        // the screen's own button opens the same dialog
 *
 * It only draws and reports the file: reading it is the screen's.
 */
(function () {
    'use strict';
    if (customElements.get('dbmn-dropzone')) return;

    const ICON = '<svg width="48" height="48" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">'
        + '<path d="M12 16V8M12 8L9 11M12 8L15 11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>'
        + '<path d="M3 15V16C3 18.2091 4.79086 20 7 20H17C19.2091 20 21 18.2091 21 16V15" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

    class DbmnDropzone extends HTMLElement {
        static get observedAttributes() { return ['text', 'hint', 'note', 'accept']; }

        connectedCallback() {
            if (this._box) return;
            const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
            const box = this._box = el('div', 'csv-dropzone csv-dropzone-clickable');
            box.tabIndex = 0; box.setAttribute('role', 'button');
            const content = el('div', 'dropzone-content');
            const icon = el('div', 'dropzone-icon'); icon.innerHTML = ICON;
            this._text = el('p', 'dropzone-text'); this._hint = el('p', 'dropzone-hint'); this._note = el('p', 'dropzone-hint dropzone-hint-locked');
            content.append(icon, this._text, this._hint, this._note);
            box.appendChild(content);
            const input = this._input = el('input'); input.type = 'file'; input.hidden = true; input.className = 'dbmn-dropzone-input';
            this.append(box, input);

            const give = file => { if (file && !this._busy) this.dispatchEvent(new CustomEvent('dbmn-dropzone-file', { bubbles: true, detail: { file } })); };
            box.addEventListener('click', () => this.browse());
            box.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.browse(); } });
            box.addEventListener('dragover', e => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; box.classList.add('drag-over'); });
            box.addEventListener('dragleave', () => box.classList.remove('drag-over'));
            box.addEventListener('drop', e => { e.preventDefault(); box.classList.remove('drag-over'); give(e.dataTransfer && e.dataTransfer.files[0]); });
            input.addEventListener('change', () => { give(input.files[0]); input.value = ''; });
            this._fill();
        }

        attributeChangedCallback() { this._fill(); }

        /** Open the file dialog (the screen's own button does the same). */
        browse() { if (!this._busy && this._input) this._input.click(); }

        /** What it is doing with the file it was given ('' when done): shown in place of its words. */
        set busy(text) { this._busy = text || ''; this._fill(); }
        get busy() { return this._busy || ''; }

        _fill() {
            if (!this._box) return;
            const busy = this._busy;
            this._box.classList.toggle('processing', !!busy);
            this._box.setAttribute('aria-label', busy || this.getAttribute('text') || 'Choose a file');
            this._text.textContent = busy || this.getAttribute('text') || 'Drag & drop a file here, or click to browse';
            this._hint.textContent = busy ? '' : (this.getAttribute('hint') || '');
            this._note.textContent = busy ? '' : (this.getAttribute('note') || '');
            this._hint.hidden = !this._hint.textContent; this._note.hidden = !this._note.textContent;
            if (this.getAttribute('accept')) this._input.setAttribute('accept', this.getAttribute('accept')); else this._input.removeAttribute('accept');
        }
    }
    customElements.define('dbmn-dropzone', DbmnDropzone);
})();
