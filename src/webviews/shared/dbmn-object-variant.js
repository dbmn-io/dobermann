// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * <dbmn-object-variant>: what a run sends, chosen as the person thinks of it (dobermann#74; James, 2026-12-21: the
 * object first, then its variant; the endpoint at Review). Two boxes of one size side by side, Object and Variant,
 * each a menu (DbmnContextMenu). Given the file's columns, the variant's box says how well the file fits it
 * ("14 of 14"), and turns amber when another variant fits better ("10 of 14 · Eaches fits better"); both menus give
 * each choice's fit and what is missing. It never switches by itself. Run Batch wears it on every step.
 *
 *   <dbmn-object-variant id="what"></dbmn-object-variant>
 *   what.objects = [{ id: 'po', name: 'Purchase order',
 *                     variants: [{ id: 'v1', name: 'All inners', tags: ['sscc'], fields: ['PurchaseOrderId', …] }, …] }, …];
 *   what.object = 'po';  what.variant = 'v1';
 *   what.columns = ['PO Number', …];      // the file's, once there is one (null: none yet)
 *   dbmn-object-variant-pick { objectId, variantId }   an object or a variant was picked (the screen sets them once it has
 *                                                      switched); a new object starts on its first variant
 *
 * Hidden with no objects. Draws in the page (no shadow root) and decides nothing beyond the fit's arithmetic (a field
 * matches a column by its name, case and punctuation ignored, as Map's own first match). Needs icons.js and
 * dbmn-context-menu.js; styles in shared/dbmn-variants.css.
 */
(function () {
    'use strict';
    if (typeof window === 'undefined' || !window.customElements || customElements.get('dbmn-object-variant')) return;

    const icon = name => (window.Icons && window.Icons.icon ? window.Icons.icon(name) : '');
    const loose = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

    /** How many of `fields` the columns fill; the rest by name. */
    function fit(columns, fields) {
        const names = new Set((columns || []).map(loose));
        const missing = (fields || []).filter(f => !names.has(loose(f)));
        return { have: (fields || []).length - missing.length, of: (fields || []).length, missing };
    }
    /** Better: every field filled beats not; then the larger share; then more fields filled. */
    function better(a, b) {
        const full = f => f.of > 0 && f.have === f.of;
        if (full(a) !== full(b)) return full(a);
        const ra = a.of ? a.have / a.of : 0, rb = b.of ? b.have / b.of : 0;
        if (Math.abs(ra - rb) > 1e-9) return ra > rb;
        return a.have > b.have;
    }

    class DbmnObjectVariant extends HTMLElement {
        constructor() {
            super();
            this._objects = [];
            this._object = '';
            this._variant = '';
            this._columns = null;
        }

        connectedCallback() {
            this.classList.add('dbmn-object-variant');
            if (!this._wired) {
                this._wired = true;
                this.addEventListener('click', e => {
                    const box = e.target.closest('.dbmn-ov-box');
                    if (box && !this._locked) this._open(box);
                });
            }
            this._draw();
        }

        get objects() { return this._objects; }
        set objects(list) { this._objects = Array.isArray(list) ? list.filter(o => o && o.id) : []; this._draw(); }
        get object() { return this._currentObject() ? this._currentObject().id : ''; }
        set object(id) { this._object = id || ''; this._draw(); }
        get variant() { return this._currentVariant() ? this._currentVariant().id : ''; }
        set variant(id) { this._variant = id || ''; this._draw(); }
        get columns() { return this._columns; }
        set columns(list) { this._columns = Array.isArray(list) ? list.slice() : null; this._draw(); }
        /** Shown, not changed (James, 2026-12-21: past Map a change means going back to Map; say so, don't jump there). */
        get locked() { return !!this._locked; }
        set locked(on) { on = !!on; if (on === !!this._locked) return; this._locked = on; this._draw(); }
        /** The words on a locked box, when it is hovered. */
        set lockedHint(text) { this._lockedHint = text || ''; if (this._locked) this._draw(); }

        _currentObject() { return this._objects.find(o => o.id === this._object) || this._objects[0]; }
        _currentVariant() {
            const o = this._currentObject();
            return o ? (o.variants.find(v => v.id === this._variant) || o.variants[0]) : undefined;
        }
        /** The variant of `object` the columns fit best, and every variant's fit. */
        _fits(object) {
            const fits = (object.variants || []).map(v => ({ v, f: fit(this._columns, v.fields) }));
            let best = fits[0];
            fits.forEach(x => { if (best && better(x.f, best.f)) best = x; });
            return { fits, best };
        }
        /** The variant box's badge: the fit, amber when another variant fits better. */
        fitNow() {
            const o = this._currentObject(), v = this._currentVariant();
            if (!o || !v || !this._columns) return null;
            const { fits, best } = this._fits(o);
            const mine = fits.find(x => x.v === v).f;
            const other = best && best.v !== v && better(best.f, mine) ? best.v : null;
            return { fit: mine, better: other };
        }

        _box(kind, label, name, glyph) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'dbmn-ov-box';
            b.dataset.kind = kind;
            b.setAttribute('aria-haspopup', 'menu');
            const lab = document.createElement('span'); lab.className = 'dbmn-ov-label'; lab.textContent = label;
            const ic = document.createElement('span'); ic.className = 'dbmn-ov-icon'; ic.innerHTML = icon(glyph);
            const nm = document.createElement('span'); nm.className = 'dbmn-ov-name'; nm.textContent = name;
            const grow = document.createElement('span'); grow.className = 'dbmn-ov-grow';
            const chev = document.createElement('span'); chev.className = 'dbmn-ov-chevron'; chev.innerHTML = icon('chevron-down');
            b.append(lab, ic, nm, grow, chev);
            return b;
        }

        _draw() {
            if (!this.isConnected) return;
            this.hidden = !this._objects.length;
            this.replaceChildren();
            const o = this._currentObject(), v = this._currentVariant();
            if (!o || !v) return;
            const objectBox = this._box('object', 'Object', o.name, 'package');
            objectBox.title = `The object this run sends: ${o.name}`;
            const variantBox = this._box('variant', 'Variant', v.name, 'package-open');
            variantBox.title = `The variant of ${o.name} this run sends`;
            const now = this.fitNow();
            if (now) {
                const pill = document.createElement('span');
                pill.className = 'status-pill-generic dbmn-ov-fit ' + (now.better ? 'is-warn' : now.fit.have === now.fit.of ? 'is-ok' : 'is-warn');
                pill.textContent = `${now.fit.have} of ${now.fit.of}` + (now.better ? ` · ${now.better.name} fits better` : '');
                pill.title = now.fit.missing.length ? `No column for ${now.fit.missing.join(', ')}` : 'Every field has a column';
                variantBox.insertBefore(pill, variantBox.querySelector('.dbmn-ov-chevron'));
            }
            if (this._locked) {
                [objectBox, variantBox].forEach(b => {
                    b.classList.add('is-locked');
                    b.setAttribute('aria-disabled', 'true');
                    b.removeAttribute('aria-haspopup');
                    b.querySelector('.dbmn-ov-chevron').remove();
                    b.title = this._lockedHint || 'Chosen for this run';
                });
            }
            const arrow = document.createElement('span'); arrow.className = 'dbmn-ov-arrow'; arrow.innerHTML = icon('chevron-right');
            this.append(objectBox, arrow, variantBox);
        }

        _open(box) {
            if (!window.DbmnContextMenu) return;
            const o = this._currentObject(), v = this._currentVariant();
            const missingText = f => f.missing.length ? 'no ' + f.missing.slice(0, 4).join(', ') + (f.missing.length > 4 ? ` and ${f.missing.length - 4} more` : '') : 'every field has a column';
            let items;
            if (box.dataset.kind === 'object') {
                items = this._objects.map(x => {
                    let detail = plural(x.variants.length, 'variant');
                    if (this._columns) { const { best } = this._fits(x); if (best) detail += ` · the file fills ${best.f.have} of ${best.f.of} of ${best.v.name}'s fields`; }
                    return { id: 'object:' + x.id, label: x.name, icon: 'package', checked: x === o, detail };
                });
            } else {
                const { best } = this._columns ? this._fits(o) : { best: null };
                items = o.variants.map(x => {
                    let detail;
                    if (this._columns) {
                        const f = fit(this._columns, x.fields);
                        detail = `${f.have} of ${f.of} · ${missingText(f)}` + (best && best.v === x && o.variants.length > 1 ? ' · fits best' : '');
                    } else {
                        detail = [plural((x.fields || []).length, 'field')].concat(x.tags || []).join(' · ');
                    }
                    return { id: 'variant:' + x.id, label: x.name, icon: 'package-open', checked: x === v, detail };
                });
            }
            window.DbmnContextMenu.show(box, items, choice => {
                if (!choice) return;
                const [kind, id] = [choice.slice(0, choice.indexOf(':')), choice.slice(choice.indexOf(':') + 1)];
                if (kind === 'object' && id !== o.id) {
                    const next = this._objects.find(x => x.id === id);
                    this.dispatchEvent(new CustomEvent('dbmn-object-variant-pick', { bubbles: true, detail: { objectId: id, variantId: next && next.variants[0] ? next.variants[0].id : '' } }));
                } else if (kind === 'variant' && id !== v.id) {
                    this.dispatchEvent(new CustomEvent('dbmn-object-variant-pick', { bubbles: true, detail: { objectId: o.id, variantId: id } }));
                }
            });
        }
    }

    customElements.define('dbmn-object-variant', DbmnObjectVariant);
})();
