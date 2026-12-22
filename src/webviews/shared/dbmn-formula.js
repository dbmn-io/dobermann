// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * DbmnFormula: the formula builder (dobermann#30), one window wherever functions are used: Query's Join keys
 * and Columns, calculated columns, Run Batch's Map and the endpoint's template. A formula bar you type in, and
 * straight under it a table of the samples, typed into as a spreadsheet: a sample's value is changed in its cell,
 * and the line under the rows adds one (James, 2026-12-04, design/mocks/formula-builder-samples.html). Functions come from the list at the cursor
 * (type |) or from Functions ▾ at the bar's end; nothing is previewed: the table shows only what the bar holds
 * (James, 2026-12-03, design/mocks/formula-builder-b.html).
 *
 *     @onHand | subtract:@allocated | if:<50 'Reorder' 'OK'
 *
 * It draws and asks; it holds no rules. Every keystroke and cursor move asks the screen (`analyse`), whose
 * host works it out with the one definition (src/services/formula, analyseFormula) on its own rows, and
 * gives back what to draw: the formula's pieces and their kinds (one colour each, from the theme's own
 * names), the mistakes in words, the hint under the cursor, the list at the cursor (each line with what a
 * pick writes and selects), the step table and the list of functions (Functions ▾).
 *
 *   const done = await DbmnFormula.open({
 *       title: 'Functions on sku',          // or 'Calculated column'
 *       text: '@sku | trim',                // the formula as saved ('' to start)
 *       name: 'variance',                   // a calculated column: its Name field (Apply waits for one)
 *       note: 'These steps are being replaced…',   // said above the bar (a saved step that couldn't be converted)
 *       analyse: ask => Promise<FormulaView & { edit? }>,
 *           // ask: { text, pos (null before the bar is clicked), focused, row, search, eq, add }
 *           // `add`: a function picked under Functions ▾; the answer's `edit` { text, select } is the formula then
 *       onAddLookupRow: async ({ table, from, to, value, out }) => ({ ok } | { ok: false, error }),  // "+ Add" on a value
 *                                           // a lookup didn't find (names, as the formula writes them); then asked again.
 *                                           // A list's (a table's column): no `to` or `out`, the value goes in `from` as it is
 *       onNewLookup: () => …,               // "+ New lookup table…" in the list at lookup's table: the window closes first
 *       onOpenLookup: name => …             // "Open" beside the hint in a lookup: the window closes first
 *       tries: true,                        // no file (the template editor): the rows are samples typed to try it on,
 *                                           // asked as `ask.tests`
 *       samples: [{ value }],               // with tries: the samples to start with (the template's comment, or one for its type)
 *       ownSamples: true,                   // with a file (Map): its rows' values can be changed here and rows added,
 *                                           // as samples only (the file is never changed); asked as
 *                                           // `ask.samples` { edits: [{ index, column, value }], added: [{ column, value }] }
 *       unusedText: 'in the list',          // said beside a value a list holds that no row uses (default 'not used')
 *       applyLabel: 'Apply to template'     // the Apply button's words
 *   });
 *   // { text, name? } on Apply, or null
 *
 *   DbmnFormula.button({ formula, words, onClick, label })   // the fx button: quiet with no formula, coloured with one
 *
 * Needs dbmn-modal.js, dbmn-table.js and icons.js. Styles: shared/dbmn-formula.css.
 */
(function () {
    'use strict';
    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }
    const icon = name => (window.Icons && window.Icons.icon ? window.Icons.icon(name) : '');

    /** A value drawn the same everywhere: blank and empty said in words, a number as it is, text with its spaces and breaks shown. */
    function valueNode(v) {
        if (!v || v.blank) return el('span', 'dbmn-fx-v is-blank', 'blank');
        if (typeof v.number === 'number') return el('span', 'dbmn-fx-v is-num', String(v.number));
        const text = String(v.text);
        if (text === '') return el('span', 'dbmn-fx-v is-blank', 'empty');
        const span = el('span', 'dbmn-fx-v is-str');
        const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
        const ws = s => { if (s) span.append(el('span', 'dbmn-fx-ws', s.replace(/ /g, '·').replace(/\r?\n/g, '↵'))); };
        ws(m[1]);
        m[2].split(/\r?\n/).forEach((part, i) => { if (i) span.append(el('span', 'dbmn-fx-ws', '↵')); span.append(part); });
        ws(m[3]);
        span.title = text;
        return span;
    }
    // Help mode in the builder (James, 2026-12-05: "one thing that is missing in the new stuff is context help"): its
    // parts open their docs. The builder is the same on Map, Query and the template: one place documents it, Query's
    // Functions on a column; Generate samples is the template's own. Registered once, as the builder first opens
    // (help-mode.js may load after this file).
    let helpRegistered = false;
    function registerHelp() {
        if (helpRegistered || !window.HelpMode) return;
        helpRegistered = true;
        window.HelpMode.register([
            { selector: '.dbmn-fx-builder .dbmn-fx-main', help: 'query#functions' },
            { selector: '.dbmn-fx-builder .dbmn-fx-fnbtn', help: 'query#functions' },
            { selector: '.dbmn-fx-builder .dbmn-fx-opt', help: 'query#functions' },   // (Functions ▾ opens in help mode: each in it)
            { selector: '.dbmn-fx-builder .dbmn-fx-tbl', help: 'query#functions' },
            { selector: '.dbmn-fx-builder .dbmn-fx-generate', help: 'argot-templates#modifier-toolbar' },
            { selector: '.dbmn-fx-builder .dbmn-fx-open', help: 'query#lookup', first: true },
            { selector: '.dbmn-fx-builder .dbmn-fx-calc-name', help: 'query#calculated' },
            { selector: '.dbmn-modal:has(.dbmn-fx-builder) .dbmn-modal-footer .btn', help: 'query#functions' }
        ]);
    }
    async function open(opts) {
        registerHelp();
        const o = opts || {};
        const calc = typeof o.name === 'string';
        let text = String(o.text || '');
        let touched = false;
        let row = 0;
        const eq = true;  // (each step's result always shown)
        let search = '';
        let hi = 0;              // the line highlighted in the list at the cursor
        let keyMoved = false;    // (the highlight moved by the keys: the list scrolls to it)
        let popOpen = false;
        let catHi = null;        // the function highlighted under Functions ▾ (its example shown; never previewed)
        let catOpen = false;
        let view = null;
        let seq = 0;
        let lookupAsked = null, newLookupAsked = false;
        let name = calc ? String(o.name || '') : '';
        // The values typed to try it on (the template editor), in order, and what is said beside each (the template's)
        const tries = o.tries ? (Array.isArray(o.samples) ? o.samples.map(x => String(x && x.value !== undefined ? x.value : x)) : []) : null;
        // Map's: the file's values changed here, and rows added (samples only: the file is never changed)
        const own = o.ownSamples && !tries ? { edits: [], added: [] } : null;
        let fileRows = 0;        // (Map: how many of the rows shown are the file's; the ones after are added here)
        // The table always ends in a blank row to type a sample into: typed in, it is a sample, and a new blank row comes
        // under it (James, 2026-12-04: "just show the table ALWAYS… just always have a new row shown"). Never tried nor
        // counted. Was an Add a sample button under the table, and a "No samples yet" line.
        let typedNew = false;     // (a sample just typed into the blank row: the next blank row is opened, while typing goes on)

        const body = el('div', 'dbmn-modal-field dbmn-fx-builder');
        if (calc) {
            const field = el('label', 'dbmn-fx-name-field');
            const box = el('input', 'dbmn-modal-input dbmn-fx-calc-name');
            box.value = name;
            box.placeholder = 'e.g. variance';
            box.spellcheck = false;
            box.autocomplete = 'off';
            box.addEventListener('input', () => { name = box.value; okState(); });
            field.append(el('span', '', 'Name'), box);
            body.append(field);
        }
        if (o.note) body.append(el('p', 'form-hint dbmn-fx-note', o.note));

        // The formula bar: the fx mark, the coloured text under a transparent text box, the list at the cursor under it
        const hl = el('pre', 'dbmn-fx-hl');
        hl.setAttribute('aria-hidden', 'true');
        const mir = el('pre', 'dbmn-fx-hl dbmn-fx-mir');
        mir.setAttribute('aria-hidden', 'true');
        const ta = el('textarea', 'dbmn-fx-input');
        ta.rows = 1;
        ta.spellcheck = false;
        ta.autocomplete = 'off';
        ta.setAttribute('autocapitalize', 'off');
        ta.setAttribute('aria-label', 'The formula');
        ta.value = text;
        const fx = el('span', 'dbmn-fx-mark');
        fx.setAttribute('aria-hidden', 'true');
        fx.innerHTML = icon('fx');
        const main = el('div', 'dbmn-fx-main');
        main.append(hl, mir, ta);
        // Functions ▾ at the bar's end: the list of every function, searchable, dropped from the bar (James, 2026-12-03)
        const fnBtn = el('button', 'dbmn-fx-fnbtn');
        fnBtn.type = 'button';
        fnBtn.setAttribute('aria-expanded', 'false');
        fnBtn.setAttribute('aria-haspopup', 'true');
        fnBtn.append('Functions');
        const chev = el('span', 'dbmn-fx-chev');
        chev.innerHTML = icon('chevron-down') || '▾';
        fnBtn.append(chev);
        const bar = el('div', 'dbmn-fx-bar');
        bar.append(fx, main, fnBtn);
        const pop = el('div', 'dbmn-fx-pop');
        pop.hidden = true;
        pop.addEventListener('mousedown', e => e.preventDefault());
        /** Where the mouse was last seen, and where it was when the list was last drawn (markHi). */
        let pointer = null;
        let drawnUnder = null;
        body.addEventListener('mousemove', e => { pointer = { x: e.screenX, y: e.screenY }; }, { capture: true, passive: true });
        const find = el('input', 'dbmn-modal-input dbmn-fx-search');
        find.type = 'search';
        find.placeholder = 'Search: caps, lookup, decimal…';
        find.autocomplete = 'off';
        find.setAttribute('aria-label', 'Search functions');
        const cat = el('div', 'dbmn-fx-cat');
        cat.setAttribute('role', 'list');
        const catPop = el('div', 'dbmn-fx-catpop');
        catPop.hidden = true;
        catPop.append(find, cat);
        const wrap = el('div', 'dbmn-fx-wrap');
        wrap.append(bar, pop, catPop);
        const said = el('div', 'dbmn-fx-said');
        said.setAttribute('aria-live', 'polite');
        const keys = el('div', 'dbmn-fx-keys');
        [['|', 'next function'], [':', 'its values'], ['@', 'a column'], ["'…'", 'text'], ['( )', 'a sum first'], ['Enter', 'takes the highlighted one']]
            .forEach(([k, words]) => { const s = el('span'); s.append(el('kbd', '', k), ' ' + words); keys.append(s); });
        // (no When blank here: it is a flag of the variable, set in Rules; no list beside the bar: Functions ▾. James, 2026-12-03)
        // Generate (the template editor's samples): values made up for the variable's type, rules and the formula as it
        // stands, added at the end of the table (James, 2026-12-04: "have a generate sample data… based on the data type
        // and the functions that are being used"). At the right of the keys line, over the table.
        if (tries && typeof o.generate === 'function') {
            const gen = el('button', 'btn btn-secondary dbmn-fx-generate');
            gen.type = 'button';
            gen.title = 'Add samples made up for this variable: ordinary values, then the awkward ones (blank, spaces, too long)';
            gen.innerHTML = icon('flask-conical');
            gen.append(' Generate samples');
            gen.addEventListener('click', async () => {
                gen.disabled = true;
                try {
                    const values = await o.generate(ta.value, tries.slice());
                    (values || []).forEach(v => { if (!tries.includes(String(v))) tries.push(String(v)); });
                    ask();
                } finally { gen.disabled = false; }
            });
            keys.append(gen);
        }

        // The table: every sample, typed into as a spreadsheet. What it sends is said in the window's footer, on the left
        // (no + Sample button: the line under the rows adds one; no step headings over it. James, 2026-12-04)
        const summary = el('span', 'dbmn-fx-summary');
        /** The table, made again when its columns change: it measures them afresh (a column added is never pushed off its edge). */
        let table = null;
        let tableKey = '';
        function newTable() {
            const t = document.createElement('dbmn-table');
            t.setAttribute('locked', '');
            t.setAttribute('label', 'Each sample row at each step');
            t.className = 'dbmn-fx-table';
            // (a line of distinct values stands for its rows: it is the selected one when the selected row is among them)
            t.rowClass = r => ((r.__in ? r.__in.indexOf(row) >= 0 : r.__i === row) ? 'is-selected' : '');
            t.emptyText = () => 'No values to show yet.';
            t.rowDeletable = r => !!r && !r.__new && (!!tries || (own && r.__i >= fileRows));
            // (typed into, a click opens the cell: the rows are not drawn again under it)
            t.addEventListener('dbmn-table-row', e => { const r = e.detail && e.detail.row; if (t.hasAttribute('editable')) return; if (r && r.__i !== undefined && r.__i !== row && !(r.__in && r.__in.indexOf(row) >= 0)) { row = r.__i; ask(); } });
            // A sample typed: the table shows it at once; it is kept here, and the rows worked out again
            t.addEventListener('dbmn-table-edit', e => {
                (e.detail.changes || []).forEach(c => { if (c.id === 'start' && c.row) setSample(c.row, c.value === null || c.value === undefined ? '' : String(c.value)); });
                ask();
            });
            t.addEventListener('dbmn-table-delete-row', e => { e.preventDefault(); if (e.detail && e.detail.row) removeSample(e.detail.row); });
            if (table) table.replaceWith(t);
            table = t;
            return t;
        }
        newTable();
        const tbl = el('div', 'dbmn-fx-tbl');
        tbl.append(table);
        // (what is said takes the keys line's place, never a line of its own that pushes the table down: James,
        // 2026-12-11, "when I've got no error and I press space and get an error, the content moves")
        const under = el('div', 'dbmn-fx-under');
        under.append(said, keys);
        body.append(wrap, under, tbl);

        const okButton = () => { const box = body.closest('.dbmn-modal'); return box && box.querySelector('[data-action-id="ok"]'); };
        // (an emptied box is "no functions": Apply takes it, James 2026-12-16, "delete a function, press apply, and it
        // removes the function". A calculated column is nothing without its formula, so it still waits)
        const emptied = () => !calc && ta.value.trim() === '';
        function okState() { const b = okButton(); if (b) b.disabled = emptied() ? false : (!view || !view.ok || (calc && !name.trim())); }
        const close = () => { const box = body.closest('.dbmn-modal'); const x = box && box.querySelector('.dbmn-modal-close'); if (x) x.click(); };
        const caret = () => (touched ? ta.selectionStart : ta.value.length);
        const focused = () => document.activeElement === ta;

        /* ---------- The samples ---------- */
        /** The start column's name, as the table shows it: what a typed value is a value of. */
        const startName = () => { const c = view && view.table.columns.find(x => x.kind === 'start'); return c ? c.name : ''; };
        function setSample(r, value) {
            const k = r.__i;
            if (r.__new) {
                if (value === '') return;
                if (tries) tries.push(value);
                else if (own) own.added.push({ column: startName(), value });
                else return;
                // (typing on in the table: the new blank row is opened for the next one; a click away is left alone)
                typedNew = !!(table && table.contains(document.activeElement));
                nextBlank(table, r);
                return;
            }
            if (tries) { tries[k] = value; return; }
            if (!own) return;
            const column = startName();
            if (k >= fileRows) { const a = own.added[k - fileRows]; if (a) { a.value = value; a.column = column; } return; }
            own.edits = own.edits.filter(x => !(x.index === k && x.column === column)).concat([{ index: k, column, value }]);
        }
        /**
         * The blank row after a sample just typed: there at once, its box open while typing goes on. It waited for the
         * rows to be worked out again, and what was typed on before they were was lost (James, 2026-12-11).
         */
        function nextBlank(t, r) {
            delete r.__new;
            const blank = { __i: r.__i + 1, __new: true, start: '' };
            const open = typedNew;
            typedNew = false;
            // (once the table has finished keeping the cell just typed: it is in the middle of that now)
            queueMicrotask(() => {
                if (table !== t || t.rows.indexOf(r) < 0) return;
                t.rows = t.rows.concat([blank]);
                if (open) { t.select(t.rows.length - 1, 'start'); t.edit(); }
            });
        }
        function removeSample(r) {
            const k = r.__i;
            if (tries) tries.splice(k, 1);
            else if (own && k >= fileRows) own.added.splice(k - fileRows, 1);
            else return;
            ask();
        }

        /* ---------- Asking ---------- */
        /** Settles once the answer to the latest question is drawn (or was overtaken, or failed). */
        let answered = Promise.resolve();
        /** The text the answer in hand (`view`) was worked out for. */
        let viewOf = null;
        function ask(extra) {
            seq += 1;
            const mine = seq;
            if (typeof o.analyse !== 'function') return;
            let settle = () => {};
            answered = new Promise(resolve => { settle = resolve; });
            const question = Object.assign({ text: ta.value, pos: touched ? ta.selectionStart : null, focused: focused() && touched, row, search, eq }, tries ? { tests: tries.slice() } : {}, own ? { samples: { edits: own.edits.slice(), added: own.added.map(a => Object.assign({}, a)) } } : {}, extra || {});
            let answer;
            try { answer = o.analyse(question); } catch (error) { answer = Promise.reject(error); }
            const asked = ta.value;
            Promise.resolve(answer).then(v => {
                if (mine !== seq || !v) return;
                view = v;
                viewOf = v.edit ? v.edit.text : asked;
                if (v.edit) {
                    ta.value = v.edit.text;
                    touched = true;
                    ta.focus();
                    ta.setSelectionRange(v.edit.select[0], v.edit.select[1]);
                    popOpen = true;
                    hi = 0;
                }
                text = ta.value;
                row = typeof v.row === 'number' ? v.row : row;
                paint();
            }, error => {
                if (mine !== seq) return;
                said.replaceChildren(el('div', 'dbmn-fx-err', error && error.message ? error.message : String(error)));
            }).then(settle, settle);
        }

        /* ---------- Drawing ---------- */
        function paintBar() {
            const v = view;
            const t = ta.value;
            const out = [];
            let p = 0;
            (v ? v.tokens : []).forEach(tok => {
                if (tok.start < p || tok.end > t.length) return;
                if (tok.start > p) out.push(document.createTextNode(t.slice(p, tok.start)));
                const span = el('span', `dbmn-fx-t-${tok.kind}` + (tok.error ? ' is-bad' : ''), t.slice(tok.start, tok.end));
                if (tok.error) span.title = tok.error;
                out.push(span);
                p = tok.end;
            });
            out.push(document.createTextNode(t.slice(p) + '\n'));
            hl.replaceChildren(...out);
        }
        function paintSaid() {
            const v = view;
            const lines = [];
            (v.problems || []).forEach(m => lines.push(el('div', 'dbmn-fx-err', m)));
            // Unfinished, and not what is being typed now (a formula opened with a name that is no longer there:
            // James, 2026-12-17, "the apply button's not working"): said quietly, so Apply being off has a reason
            if (!(v.problems || []).length && v.incomplete) lines.push(el('div', 'form-hint dbmn-fx-unfinished', v.incomplete));
            (v.oldSpellings || []).forEach(m => lines.push(el('div', 'form-hint', m)));
            said.replaceChildren(...lines);
        }
        function listItem(it, k, onPick, onHover) {
            const b = el('button', 'dbmn-fx-opt' + (k === hi ? ' is-hi' : ''));
            b.type = 'button';
            b.tabIndex = -1;
            b.dataset.key = it.key;
            const top = el('span', 'dbmn-fx-opt-name');
            if (it.kind === 'column') { top.append(el('span', 'dbmn-fx-t-column', it.label)); if (it.detail) top.append(el('span', 'dbmn-fx-why', it.detail)); }
            else if (it.kind === 'function') { top.append(it.label); top.append(el('code', 'dbmn-fx-typed', it.typed)); if (it.why) top.append(el('span', 'dbmn-fx-why', it.why)); }
            else if (it.kind === 'newTable') top.append(it.label);
            else { top.append(el('span', 'dbmn-fx-mono', it.label)); if (it.detail) top.append(el('span', 'dbmn-fx-why', it.detail)); }
            b.append(top);
            if (it.description) b.append(el('span', 'dbmn-fx-desc', it.description));
            if (it.kind === 'column') { const pv = el('span', 'dbmn-fx-pv'); pv.append(valueNode(it.value)); b.append(pv); }
            b.addEventListener('click', onPick);
            // (moved over by the mouse, not drawn under a mouse at rest: see markHi)
            if (onHover) b.addEventListener('mousemove', onHover);
            return b;
        }
        /**
         * The two drop-downs sit over the page, placed from where the bar is on the screen: the window never grows to
         * make room for them ("it shouldn't grow, it's very off-putting": James, 2026-12-11), and its edge doesn't cut
         * them off. Their lists take what height the screen has left under them.
         */
        let caretAt = { top: 0, left: 0 };
        function placePops() {
            if (pop.hidden && catPop.hidden) return;
            const at = wrap.getBoundingClientRect();
            const width = at.width || 600;
            const room = top => window.innerHeight - top - 12;
            if (!pop.hidden) {
                const popWidth = Math.min(440, width);
                pop.style.width = `${popWidth}px`;
                pop.style.top = `${at.top + caretAt.top + 22 + 8}px`;
                pop.style.left = `${at.left + Math.max(0, Math.min(fx.offsetWidth + caretAt.left, width - popWidth))}px`;
                const list = pop.querySelector('.dbmn-fx-opts');
                if (list) list.style.maxHeight = `${Math.max(96, Math.min(280, room(list.getBoundingClientRect().top)))}px`;
            }
            if (!catPop.hidden) {
                const catWidth = Math.min(460, width);
                const top = at.top + bar.offsetHeight + 4;
                catPop.style.width = `${catWidth}px`;
                catPop.style.top = `${top}px`;
                catPop.style.left = `${at.right - catWidth}px`;
                catPop.style.maxHeight = `${Math.max(160, Math.min(360, room(top)))}px`;
            }
        }
        function paintPop() {
            const v = view;
            const show = !catOpen && focused() && touched && popOpen && v && !v.list.inText && (v.list.items.length || (v.hint && v.hint.fn));
            if (!show) { pop.hidden = true; return; }
            // (the list keeps where it was scrolled to when it is drawn again with the same lines: James, 2026-12-04, "when
            // you stop scrolling it always goes back to the top of the list")
            const oldList = pop.querySelector('.dbmn-fx-opts');
            const oldTop = oldList ? oldList.scrollTop : 0;
            const oldKeys = oldList ? oldList.dataset.keys : '';
            const kids = [];
            if (v.hint) {
                const sig = el('div', 'dbmn-fx-sig');
                if (v.hint.fn) {
                    sig.append(`${v.hint.fn}:`);
                    (v.hint.args || []).forEach((a, k) => { sig.append(k ? ' ' : ''); sig.append(k === v.hint.at ? el('b', '', a) : a); });
                }
                sig.append(el('span', 'dbmn-fx-hint', v.hint.text));
                if (v.lookup && typeof o.onOpenLookup === 'function') {
                    const go = el('button', 'dbmn-fx-open', `Open ${v.lookup}`);
                    go.type = 'button';
                    go.title = 'Open this lookup table';
                    go.addEventListener('click', () => { lookupAsked = v.lookup; close(); });
                    sig.append(go);
                }
                kids.push(sig);
            }
            const items = v.list.items.filter(it => it.kind !== 'newTable' || typeof o.onNewLookup === 'function');
            hi = Math.max(0, Math.min(hi, items.length - 1));
            if (items.length || v.list.none) {
                const list = el('div', 'dbmn-fx-opts');
                list.dataset.keys = items.map(it => it.key).join('\u0001');
                if (v.list.heading) list.append(el('h3', '', v.list.heading));
                if (v.list.none) list.append(el('div', 'dbmn-fx-none', v.list.none));
                let last = null;
                items.forEach((it, k) => {
                    if (v.list.grouped && it.group !== last) { list.append(el('h3', '', it.group)); last = it.group; }
                    list.append(listItem(it, k, () => accept(it), event => markHi(k, event)));
                });
                kids.push(list);
            }
            pop.replaceChildren(...kids);
            drawnUnder = pointer ? { x: pointer.x, y: pointer.y } : null;
            // (under the cursor, as far left as the formula lets it sit)
            const mark = el('span', '', '​');
            mir.replaceChildren(document.createTextNode(ta.value.slice(0, caret())), mark);
            caretAt = { top: mark.offsetTop, left: mark.offsetLeft };
            pop.hidden = false;
            placePops();
            const newList = pop.querySelector('.dbmn-fx-opts');
            if (newList && newList.dataset.keys === oldKeys) newList.scrollTop = oldTop;
            // (only the keys move the list to the highlighted line; the mouse never does)
            if (keyMoved) { keyMoved = false; const h = pop.querySelector('.dbmn-fx-opt.is-hi'); if (h && h.scrollIntoView) h.scrollIntoView({ block: 'nearest' }); }
        }
        /**
         * The mouse over a line: it is the highlighted one, the list not drawn again (that scrolled it back to the top).
         * Only when the mouse moved there: a list drawn again under a mouse at rest put whatever line was under it in
         * the highlight, and Enter took that line, not the one the keys meant ("+ New lookup table…", which closed the
         * builder: the webview spec's lookup test, 2026-12-08).
         */
        function markHi(k, event) {
            if (event && drawnUnder && event.screenX === drawnUnder.x && event.screenY === drawnUnder.y) return;
            if (hi === k) return;
            hi = k;
            pop.querySelectorAll('.dbmn-fx-opts .dbmn-fx-opt').forEach((b, i) => b.classList.toggle('is-hi', i === k));
        }
        /** Functions ▾: every function, grouped (the ones suggested for these values first), the highlighted one's example shown. */
        function catFunctions() { return view ? [].concat(...view.catalogue.map(g => g.functions)) : []; }
        function paintCatalogue() {
            const v = view;
            catPop.hidden = !catOpen;
            placePops();
            fnBtn.setAttribute('aria-expanded', String(catOpen));
            fnBtn.classList.toggle('is-open', catOpen);
            if (!catOpen || !v) return;
            const all = catFunctions();
            if (!all.some(f => f.name === catHi)) catHi = all.length ? all[0].name : null;
            const keep = cat.scrollTop;
            const kids = [];
            if (!v.catalogue.length) kids.push(el('div', 'dbmn-fx-none', `No function matches "${search}". Try another word for it.`));
            v.catalogue.forEach(g => {
                kids.push(el('h3', '', g.group));
                g.functions.forEach(f => {
                    const b = el('button', 'dbmn-fx-opt' + (catHi === f.name ? ' is-hi' : ''));
                    b.type = 'button';
                    b.tabIndex = -1;
                    b.dataset.fn = f.name;
                    b.setAttribute('role', 'listitem');
                    const n = el('span', 'dbmn-fx-opt-name', f.label);
                    n.append(el('code', 'dbmn-fx-typed', f.name));
                    if (f.why) n.append(el('span', 'dbmn-fx-why', f.why));
                    b.append(n, el('span', 'dbmn-fx-desc', f.description));
                    const eg = el('span', 'dbmn-fx-eg');
                    eg.append(el('span', 'dbmn-fx-v', f.example.from), el('span', 'dbmn-fx-arrow', ' → '), el('span', 'dbmn-fx-v', f.example.to));
                    b.append(eg);
                    b.addEventListener('mousedown', e => e.preventDefault());
                    b.addEventListener('click', () => addFromList(f.name));
                    b.addEventListener('mouseenter', () => { if (catHi !== f.name) { catHi = f.name; paintCatalogue(); } });
                    kids.push(b);
                });
            });
            cat.replaceChildren(...kids);
            cat.scrollTop = keep;
        }
        function openCatalogue(on) {
            catOpen = on;
            catHi = null;
            if (on) { popOpen = false; pop.hidden = true; paintCatalogue(); find.focus(); return; }
            const searched = search !== '';
            search = '';
            find.value = '';
            paintCatalogue();
            if (searched) ask();
        }
        function cellNode(cell, column) {
            if (!cell) return el('span', '');
            if (cell.stopped) return el('span', 'dbmn-fx-same', column.kind === 'in' || column.kind === 'test' ? '' : 'not reached');
            if (cell.failed !== undefined) return el('span', 'dbmn-fx-err', cell.failed);
            if (cell.same) return el('span', 'dbmn-fx-same', 'no change');
            if (cell.test !== undefined) return el('span', 'dbmn-fx-tf ' + (cell.test ? 'is-yes' : 'is-no'), cell.test ? 'True' : 'False');
            const box = el('span', 'dbmn-fx-cell' + (cell.unused ? ' is-unused' : ''));
            box.append(valueNode(cell.value));
            // (a value the list holds that no row uses: shown so a replace can be pointed at it)
            if (cell.unused) box.append(el('span', 'dbmn-fx-same', o.unusedText || 'not used'));
            // (a lookup's miss: + Add asks what it becomes)
            if (cell.miss && cell.miss.to) {
                box.append(el('span', 'dbmn-fx-miss', `not in ${cell.miss.from}`));
                if (typeof o.onAddLookupRow === 'function') box.append(addButton(box, cell.miss));
            }
            if (cell.twice) box.append(el('span', 'dbmn-fx-twice', cell.twice));
            if (cell.notIn) box.append(el('span', 'dbmn-fx-miss', cell.notIn));
            // (a list's: + Add puts it in the list as it is, the table's column or the formula's own values)
            if (cell.miss && !cell.miss.to && (cell.miss.insert || typeof o.onAddLookupRow === 'function')) box.append(addToList(box, cell.miss));
            return box;
        }
        /** "+ Add" on a value a lookup didn't find: a box for what it becomes; Enter or Add puts the row in the table, then the rows are asked again. */
        function addButton(cell, miss) {
            const b = el('button', 'btn btn-secondary btn-sm dbmn-fx-add', '+ Add');
            b.type = 'button';
            b.title = `Add ${miss.value} to ${miss.table}, and say what it becomes in ${miss.to}`;
            b.addEventListener('click', e => {
                e.stopPropagation();
                const was = Array.from(cell.childNodes);
                const box = el('input', 'dbmn-modal-input dbmn-fx-add-box');
                box.placeholder = `${miss.to} for ${miss.value}`;
                box.setAttribute('aria-label', `What ${miss.value} becomes in ${miss.to}`);
                box.spellcheck = false;
                box.autocomplete = 'off';
                const go = el('button', 'btn btn-primary btn-sm', `Add to ${miss.table}`);
                go.type = 'button';
                const note = el('span', 'form-hint', '');
                cell.replaceChildren(el('span', '', `${miss.value} → `), box, go, note);
                box.addEventListener('click', ev => ev.stopPropagation());
                box.focus();
                const add = async () => {
                    const out = box.value.trim();
                    if (!out) { box.focus(); return; }
                    go.disabled = true;
                    let answer;
                    try { answer = await o.onAddLookupRow({ table: miss.table, from: miss.from, to: miss.to, value: miss.value, out }); } catch (error) { answer = { ok: false, error: error && error.message ? error.message : String(error) }; }
                    if (answer && answer.ok) { ask(); return; }
                    go.disabled = false;
                    note.textContent = (answer && answer.error) || "It couldn't be added.";
                };
                go.addEventListener('click', ev => { ev.stopPropagation(); add(); });
                box.addEventListener('keydown', event => {
                    if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); add(); }
                    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cell.replaceChildren(...was); }
                });
            });
            return b;
        }
        /**
         * "+ Add" on a value a list doesn't have (James, 2026-12-01): one click. A typed list gets it in the formula's
         * text (`list:'EA' 'CS'` becomes `list:'EA' 'CS' 'BX'`), a table's list a row with it in its column.
         */
        function addToList(cell, miss) {
            const b = el('button', 'btn btn-secondary btn-sm dbmn-fx-add', '+ Add');
            b.type = 'button';
            b.title = miss.insert ? `Add '${miss.value}' to the list's values` : `Add ${miss.value} to ${miss.table}'s ${miss.from}`;
            b.addEventListener('click', async e => {
                e.stopPropagation();
                if (miss.insert) {
                    touched = true;
                    ta.setRangeText(miss.insert.text, miss.insert.at, miss.insert.at, 'end');
                    ask();
                    return;
                }
                b.disabled = true;
                let answer;
                try { answer = await o.onAddLookupRow({ table: miss.table, from: miss.from, value: miss.value }); } catch (error) { answer = { ok: false, error: error && error.message ? error.message : String(error) }; }
                if (answer && answer.ok) { ask(); return; }
                b.disabled = false;
                cell.append(el('span', 'form-hint', (answer && answer.error) || "It couldn't be added."));
            });
            return b;
        }
        // The last table drawn from a formula that read whole: kept, dimmed, while the formula is half typed (an
        // open quote drops every step after it), so the table doesn't jump on each key (James, 2026-12-02: "smooth please")
        let lastGood = null;
        let tableWords = '';
        let remeasure = 0;
        /** A sample's value as text, to type over: the one typed (the template's), or the file's. */
        function startText(r) {
            if (!r) return '';
            if (typeof r.start === 'string') return r.start;
            if (tries) return tries[r.__i] === undefined ? '' : tries[r.__i];
            const c = r.__cell || r.start;
            const v = c && c.value;
            if (!v || v.blank) return '';
            return typeof v.number === 'number' ? String(v.number) : String(v.text === undefined ? '' : v.text);
        }
        function paintTable() {
            const v = view;
            const held = !v.ok && lastGood && ta.value.trim() !== '';
            tbl.classList.toggle('is-held', !!held);
            if (held) return;
            if (v.ok) lastGood = v;
            const t = v.table;
            // (Map: the rows after the file's are the ones added here; a list or lookup's distinct values are not typed into)
            if (own) fileRows = Math.max(0, t.rows.length - own.added.length);
            const typing = !!tries || (!!own && !t.groups && typeof o.ownSamples === 'object' && typeof o.ownSamples.canEdit === 'function' ? o.ownSamples.canEdit(startName()) : !!own && !t.groups);
            // (no step headings over the table: an in-between step's column is named by the step, the last one by what it
            // sends. James, 2026-12-04: the purple line and round:2 × over Sends were odd)
            const columns = t.columns.map(c => {
                const g = c.group;
                const col = {
                    id: c.id, name: c.kind === 'result' && g ? g.fn + g.rest : c.name, sortable: false, removable: false,
                    editable: typing && c.kind === 'start',
                    // (the value typed: a set width, so what it sends has the rest of the room)
                    ...(typing && c.kind === 'start' ? { width: 240 } : {}),
                    className: `dbmn-fx-col-${c.kind}`,
                    render: (cell, r) => (typing && c.kind === 'start' ? startText(r) : cellNode(cell, c))
                };
                if (c.kind === 'start' && c.note) col.head = th => { th.title = c.note; };
                return col;
            });
            // (made again at once only when a column comes or goes: a step's words changing keep its widths while the
            // keys go, and it is measured afresh once the typing stops, so a step's header fits its words)
            const key = columns.map(c => c.id).join('\u0002');
            const words = columns.map(c => `${c.name}\u0001${c.group ? c.group.name : ''}`).join('\u0002');
            clearTimeout(remeasure);
            if (key !== tableKey) { tableKey = key; tableWords = words; newTable(); }
            else if (words !== tableWords) {
                remeasure = setTimeout(() => { if (view === v) { tableWords = words; newTable(); table.columns = columns; table.rows = rows; } }, 500);
            }
            // (typed into: a sample's row is the same row after each answer, and so is the blank one. The table keeps
            // an open box by the row it is in: a new row for each answer dropped the box, and with it what was being typed)
            const was = typing && !t.groups && Array.isArray(table.rows) ? table.rows : [];
            const keptRow = new Map();
            was.forEach(r => { if (r && !r.__new && r.__i !== undefined) keptRow.set(r.__i, r); });
            const rows = t.rows.map((r, i) => Object.assign(t.groups ? { __i: t.groups[i][0], __in: t.groups[i] } : (keptRow.get(i) || { __i: i }), r));
            // (typed into: the start cell holds the sample's text, as the table edits it)
            if (typing) rows.forEach(r => { r.__cell = r.start; r.start = startText(r); });
            if (typing) rows.push(Object.assign(was.find(r => r && r.__new) || { start: '' }, { __i: tries ? tries.length : fileRows + own.added.length, __new: true }));
            ['editable', 'row-delete'].forEach(a => table.toggleAttribute(a, typing));
            table.removeAttribute('add-row');
            table.columns = columns;
            table.rows = rows;
            // (no sideways scrollbar for a few pixels over: a desktop browser drew one as a grey line under the table,
            // James 2026-12-04. A table of many steps, wider than the window, still scrolls)
            requestAnimationFrame(() => {
                const box = table.querySelector('.dbmn-table-scroll');
                if (box) box.classList.toggle('is-flush', box.scrollWidth - box.clientWidth <= 24);
            });
            // (no rows yet: nothing said about them; said in the footer, on the left)
            summary.replaceChildren(document.createTextNode(t.rows.length ? t.summary : ''));
            const foot = body.closest('.dbmn-modal') && body.closest('.dbmn-modal').querySelector('.dbmn-modal-footer');
            if (foot && summary.parentNode !== foot) foot.insertBefore(summary, foot.firstChild);
        }
        function paint() {
            if (!view) return;
            paintBar();
            paintSaid();
            paintCatalogue();
            paintTable();
            paintPop();
            okState();
        }

        /* ---------- Editing ---------- */
        function edited() { touched = true; popOpen = true; ask(); }
        function wordEnd(t, from) { let end = from; while (end < t.length && /[^\s|:,'()]/.test(t[end])) end++; return end; }
        /** A line of the list at the cursor taken: it replaces the word being typed; a function's first value is selected. */
        function accept(it) {
            if (it.kind === 'newTable') { newLookupAsked = true; close(); return; }
            const t = ta.value;
            const from = view.list.from;
            const at = caret();
            let end = wordEnd(t, at);
            // Typed in front of a step that is there (`repl|list:uom wms`): the new one goes in before it, never over it
            // (James, 2026-12-02: "it overwrote the existing formula.. did not ADD function and | to separate")
            const after = t.slice(at, end).toLowerCase();
            const before = it.kind === 'function' && at < end && (view.names || []).indexOf(after) >= 0;
            if (before) end = at;
            let ins = it.insert;
            let sel = null;
            if (it.kind === 'function' && !before && t[end] === ':') ins = it.name;
            else if (it.select) sel = [from + it.select[0], from + it.select[1]];
            if (it.kind === 'function' && !(ins === it.name && t[end] === ':')) {
                // (more of the formula after it: a | between them; nothing after a function with no values: | to go on)
                const tail = t.slice(end);
                if (tail.trim() !== '' && !/^\s*[|)]/.test(tail)) { ins += ' | '; end += tail.length - tail.trimStart().length; }
                else if (it.pipe && tail.trim() === '') ins += ' | ';
            } else if (it.pipe && t.slice(end).trim() === '') ins += ' | ';
            ta.setRangeText(ins, from, end, 'end');
            if (sel) ta.setSelectionRange(sel[0], sel[1]);
            hi = 0;
            edited();
        }
        /** A click in the list beside the bar: the function goes in after the cursor's step (the host writes it). */
        function addFromList(fn) {
            catOpen = false;
            search = '';
            find.value = '';
            catHi = null;
            paintCatalogue();
            ask({ add: fn });
        }
        ta.addEventListener('input', e => {
            hi = 0;
            okState();
            // A function's name and its colon typed out: written as it is when taken from the list (`| join:@ ''` with
            // the cursor in the quotes, `| first:4` with the 4 selected), and the | before it when it was left out.
            // Every function the same way (James, 2026-12-11: "all functions MUST act the same! join is NOT special")
            const at = ta.selectionStart;
            const m = e && e.data === ':' && at === ta.selectionEnd && view && view.starters ? /(^|[\s|])([a-z][a-z0-9]*):$/i.exec(ta.value.slice(0, at)) : null;
            const starter = m ? view.starters[m[2].toLowerCase()] : null;
            // (not inside text: 'see first:' is words, not a function)
            const inText = !!starter && ta.value.slice(0, at).split("'").length % 2 === 0;
            if (starter && !inText && /^\s*(\||$)/.test(ta.value.slice(at))) {
                // (written here, at once: an answer from the host a moment later landed in the middle of what was typed next)
                const from = at - m[2].length - 1;
                const before = ta.value.slice(0, from).trimEnd();
                const lead = before === '' || /[|(]$/.test(before) ? '' : '| ';
                // (a function with no values, `upper:`, has nothing to write: it stays as typed, with its | when left out)
                const written = lead + (starter.select ? starter.insert : `${starter.insert}:`);
                ta.value = ta.value.slice(0, from) + written + ta.value.slice(at);
                const base = from + lead.length;
                if (starter.select) ta.setSelectionRange(base + starter.select[0], base + starter.select[1]);
                else ta.setSelectionRange(from + written.length, from + written.length);
                touched = true;
            } else if (e && e.data === ' ' && at === ta.selectionEnd && ta.value[at - 2] === "'" && ta.value.slice(at, at + 3) === " ''" && ta.value.slice(0, at).split("'").length % 2 === 1) {
                // (a space typed on to the next value, where an empty pair was written for it, `replace:'-'| ''`: the
                // space written is used, not doubled, so the quote typed next opens that pair)
                ta.value = ta.value.slice(0, at - 1) + ta.value.slice(at);
                ta.setSelectionRange(at, at);
            } else if (e && e.data === "'" && at === ta.selectionEnd && ta.value[at] === "'") {
                // (a quote typed where one already is: the pair written for them is used, not doubled. In an empty pair
                // it is the opening one, the cursor stays inside; at the end of text it is the closing one, stepped over)
                const empty = ta.value[at - 2] === "'" && !/[^\s:(]/.test(ta.value[at - 3] || ' ');
                ta.value = ta.value.slice(0, at - 1) + ta.value.slice(at);
                const to = empty ? at - 1 : at;
                ta.setSelectionRange(to, to);
            }
            edited();
        });
        ta.addEventListener('keydown', e => {
            touched = true;
            const items = view && popOpen ? view.list.items.filter(it => it.kind !== 'newTable' || typeof o.onNewLookup === 'function') : [];
            const listOpen = !pop.hidden && items.length > 0;
            if (listOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                e.preventDefault();
                hi = (hi + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
                keyMoved = true;
                ask();
            } else if (listOpen && (e.key === 'Enter' || e.key === 'Tab') && ta.value !== text) {
                // The list on screen is for what was there before the last keys (its answer is still coming): Enter
                // takes from the list for what is typed now, once it is here. It took from the old one and wrote the
                // old pick back over the typing ("lookup:Na" became "lookup:table from to" again;
                // 2026-12-08, with the host busy)
                e.preventDefault();
                const typed = ta.value;
                const waitFor = answered;
                waitFor.then(() => {
                    if (ta.value !== typed || text !== typed || !view || !popOpen) return;
                    const now = view.list.items.filter(it => it.kind !== 'newTable' || typeof o.onNewLookup === 'function');
                    if (!pop.hidden && now.length) accept(now[Math.min(hi, now.length - 1)]);
                });
            } else if (listOpen && (e.key === 'Enter' || e.key === 'Tab')) {
                e.preventDefault();
                accept(items[Math.min(hi, items.length - 1)]);
            } else if (e.key === 'Enter') {
                e.preventDefault();
            } else if (e.key === 'Escape' && !pop.hidden) {
                e.preventDefault();
                e.stopPropagation();
                popOpen = false;
                paint();
            } else if (e.key === ' ' && e.ctrlKey) {
                e.preventDefault();
                popOpen = true;
                ask();
            }
        });
        ta.addEventListener('keyup', e => { if (/^(Arrow(Left|Right)|Home|End)$/.test(e.key)) { hi = 0; ask(); } });
        ta.addEventListener('click', () => { touched = true; popOpen = true; hi = 0; ask(); });
        ta.addEventListener('focus', () => ask());
        // (leaving the bar closes its list; the table is left alone, so a click that opened + Add's box keeps it: the
        // tester's round, 2026-12-01, where the blur's repaint took the box away straight after the click)
        ta.addEventListener('blur', () => setTimeout(() => { if (!focused() && view) { paintPop(); okState(); } }, 0));
        ta.addEventListener('scroll', () => { hl.scrollTop = ta.scrollTop; });
        // (the drop-downs follow the bar when the window's body scrolls or the screen changes size)
        // (both listeners take themselves away once the builder has left the page)
        const onScroll = e => {
            if (!wrap.isConnected) { document.removeEventListener('scroll', onScroll, true); return; }
            if (!pop.contains(e.target) && !catPop.contains(e.target) && e.target !== ta) placePops();
        };
        document.addEventListener('scroll', onScroll, { capture: true, passive: true });
        const onResize = () => { if (wrap.isConnected) placePops(); else window.removeEventListener('resize', onResize); };
        window.addEventListener('resize', onResize);
        find.addEventListener('input', () => { search = find.value; catHi = null; ask(); });
        find.addEventListener('keydown', e => {
            const all = catFunctions();
            const k = all.findIndex(f => f.name === catHi);
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                if (!all.length) return;
                catHi = all[(k + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length].name;
                paintCatalogue();
                const h = cat.querySelector('.dbmn-fx-opt.is-hi');
                if (h && h.scrollIntoView) h.scrollIntoView({ block: 'nearest' });
            } else if (e.key === 'Enter') {
                e.preventDefault();
                if (catHi) addFromList(catHi);
            } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                openCatalogue(false);
                ta.focus();
            }
        });
        fnBtn.addEventListener('click', () => openCatalogue(!catOpen));
        // (a click anywhere else in the window closes it)
        body.addEventListener('mousedown', e => { if (catOpen && !catPop.contains(e.target) && !fnBtn.contains(e.target)) openCatalogue(false); });

        // Functions to take off: a formula with more in it than its column alone (`@sku`, or nothing)
        const hadFunctions = !calc && !/^(@[^|\s]*)?$/.test(String(o.text || '').trim());
        ask();
        const answer = await window.DbmnModal.show({
            title: o.title || (calc ? 'Calculated column' : 'Functions'),
            body,
            size: 'formula',
            actions: [
                // (a column that came with functions: one click takes them all off, as an emptied box and Apply does)
                ...(hadFunctions ? [{ id: 'remove', label: 'Remove functions', variant: 'secondary' }] : []),
                { id: 'cancel', label: 'Cancel', variant: 'secondary' },
                { id: 'ok', label: o.applyLabel || 'Apply', variant: 'primary' }
            ]
        });
        seq += 1;   // (an answer still on its way is for a window that has gone)
        if (newLookupAsked) { if (typeof o.onNewLookup === 'function') o.onNewLookup(); return null; }
        if (lookupAsked !== null) { if (typeof o.onOpenLookup === 'function') o.onOpenLookup(lookupAsked); return null; }
        if (answer && answer.actionId === 'remove') return { text: '' };
        if (!answer || answer.actionId !== 'ok') return null;
        // (a colon left out while typing, `join '-' '11'`, is written in what is kept: the answer's `tidy`, when it is
        // the answer for this text)
        const out = { text: (view && typeof view.tidy === 'string' && viewOf === ta.value ? view.tidy : ta.value).trim() };
        if (calc) out.name = name.trim();
        return out;
    }

    /**
     * The fx button, everywhere a value can have a formula (Map's columns, the Join's, Columns' cells): quiet to add one,
     * coloured while it has one, which on hover.
     */
    function button(opts) {
        const b = opts || {};
        const on = !!b.formula;
        const fx = el('button', 'dbmn-fx-btn' + (on ? ' is-on' : ''));
        fx.innerHTML = icon('fx') || 'fx';
        fx.type = 'button';
        fx.title = on ? (b.words || b.formula) : 'Add a function';
        fx.setAttribute('aria-label', b.label || (on ? 'Functions on this column' : 'Add a function to this column'));
        if (typeof b.onClick === 'function') fx.addEventListener('click', event => { event.stopPropagation(); b.onClick(event); });
        return fx;
    }

    window.DbmnFormula = { open, button, valueNode };
})();
