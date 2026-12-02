// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * DbmnFormula: the formula builder (dobermann#30), one window wherever functions are used: Query's Join keys
 * and Columns, calculated columns, and Run Batch's Map. A formula bar you type in, over a table that shows
 * every sample row at every step, beside a searchable list of functions. Built to the agreed mock-up
 * (design/mocks/function-builder.html): its layout, behaviour and words.
 *
 *     @onHand | subtract:@allocated | if:<50 'Reorder' 'OK'
 *
 * It draws and asks; it holds no rules. Every keystroke and cursor move asks the screen (`analyse`), whose
 * host works it out with the one definition (src/services/formula, analyseFormula) on its own rows, and
 * gives back what to draw: the formula's pieces and their kinds (one colour each, from the theme's own
 * names), the mistakes in words, the hint under the cursor, the list at the cursor (each line with what a
 * pick writes and selects), the step table, the list of functions and the highlighted one's detail.
 *
 *   const done = await DbmnFormula.open({
 *       title: 'Functions on sku',          // or 'Calculated column'
 *       text: '@sku | trim',                // the formula as saved ('' to start)
 *       name: 'variance',                   // a calculated column: its Name field (Apply waits for one)
 *       note: 'These steps are being replaced…',   // said above the bar (a saved step that couldn't be converted)
 *       analyse: ask => Promise<FormulaView & { edit? }>,
 *           // ask: { text, pos (null before the bar is clicked), focused, row, preview: { fn, from }, search, eq, add }
 *           // `add`: a function clicked in the list beside the bar; the answer's `edit` { text, select } is the formula then
 *       onAddLookupRow: async ({ table, from, to, value, out }) => ({ ok } | { ok: false, error }),  // "+ Add" on a value
 *                                           // a lookup didn't find (names, as the formula writes them); then asked again.
 *                                           // A list's (a table's column): no `to` or `out`, the value goes in `from` as it is
 *       onNewLookup: () => …,               // "+ New lookup table…" in the list at lookup's table: the window closes first
 *       onOpenLookup: name => …             // "Open" beside the hint in a lookup: the window closes first
 *       tries: true,                        // no file (the template editor): the rows are values typed to try it on,
 *                                           // each in a box, "+ Value to try" adds one; asked as `ask.tests`
 *       unusedText: 'in the list',          // said beside a value a list holds that no row uses (default 'not used')
 *       applyLabel: 'Apply to template',    // the Apply button's words
 *       blank: ''                           // a template's variable: When blank, under the bar (Required, opt, null);
 *                                           // what's chosen comes back as `blank` ('' | 'opt' | 'null')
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
    const plainText = v => (!v || v.blank ? '' : typeof v.number === 'number' ? String(v.number) : String(v.text));

    /** before → after, or "no change", or why it couldn't. */
    function previewNode(before, after, failed, same) {
        const p = el('span', 'dbmn-fx-pv');
        if (failed !== undefined) { p.append(el('span', 'dbmn-fx-err', failed)); return p; }
        p.append(valueNode(before), el('span', 'dbmn-fx-arrow', '→'));
        p.append(same ? el('span', 'dbmn-fx-same', 'no change') : valueNode(after));
        return p;
    }

    async function open(opts) {
        const o = opts || {};
        const calc = typeof o.name === 'string';
        let text = String(o.text || '');
        let touched = false;
        let row = 0;
        const eq = true;  // (each step's result always shown)
        let search = '';
        let hi = 0;              // the line highlighted in the list at the cursor
        let popOpen = false;
        let catHi = null;        // the function pointed at in the list beside the bar
        let view = null;
        let seq = 0;
        let lookupAsked = null, newLookupAsked = false;
        let name = calc ? String(o.name || '') : '';
        const tries = o.tries ? [] : null;   // the values typed to try it on (the template editor), in order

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
        const bar = el('div', 'dbmn-fx-bar');
        bar.append(fx, main);
        const pop = el('div', 'dbmn-fx-pop');
        pop.hidden = true;
        pop.addEventListener('mousedown', e => e.preventDefault());
        const wrap = el('div', 'dbmn-fx-wrap');
        wrap.append(bar, pop);
        const said = el('div', 'dbmn-fx-said');
        said.setAttribute('aria-live', 'polite');
        const keys = el('div', 'dbmn-fx-keys');
        [['@', ' a column'], ['|', ' then the next function: just type'], [':', ' its values, a space between them'], [null, "'text' in single quotes"], ['( )', ' a sum worked out first'], ['Enter', ' takes the highlighted one']]
            .forEach(([k, words]) => { const s = el('span'); if (k) s.append(el('kbd', '', k)); s.append(words); keys.append(s); });
        const left = el('div', 'dbmn-fx-left');
        left.append(wrap, said, keys);
        // When blank (a template's variable: James, 2026-12-02): a setting of the variable, written after its type, not a step
        let blank = typeof o.blank === 'string' ? o.blank : null;
        if (blank !== null) {
            const group = el('div', 'dbmn-fx-blank');
            group.setAttribute('role', 'group');
            group.setAttribute('aria-label', 'When blank');
            group.append(el('span', 'dbmn-fx-blank-said', 'When blank'));
            const seg = el('div', 'dbmn-fx-blank-seg');
            const choices = [['', 'Required', null], ['opt', 'Leave the key out · opt', 'diamond-minus'], ['null', 'Send null · null', 'circle-off']];
            const buttons = choices.map(([value, words, mark]) => {
                const b = el('button', 'dbmn-fx-blank-opt');
                b.type = 'button';
                b.dataset.blank = value;
                if (mark) { const i = el('span', 'dbmn-fx-blank-mark'); i.innerHTML = icon(mark); b.append(i); }
                b.append(words);
                b.addEventListener('click', () => { blank = value; draw(); });
                return b;
            });
            const draw = () => buttons.forEach(b => { const on = b.dataset.blank === blank; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); });
            draw();
            seg.append(...buttons);
            group.append(seg);
            left.append(group);
        }

        // The list of functions beside the bar: searchable, grouped; the one pointed at, in full
        const find = el('input', 'dbmn-modal-input dbmn-fx-search');
        find.type = 'search';
        find.placeholder = 'Search: caps, lookup, decimal…';
        find.autocomplete = 'off';
        find.setAttribute('aria-label', 'Search functions');
        const cat = el('div', 'dbmn-fx-cat');
        cat.setAttribute('role', 'list');
        const detail = el('div', 'dbmn-fx-detail');
        const pick = el('div', 'dbmn-fx-pick');
        pick.append(find, cat);
        const aside = el('aside', 'dbmn-fx-aside');
        aside.append(pick, detail);
        aside.addEventListener('mouseleave', () => { if (catHi && !search.trim()) { catHi = null; ask(); } });
        const top = el('div', 'dbmn-fx-top');
        top.append(left, aside);

        // The table: every sample row at every step
        const summary = el('span', 'dbmn-fx-summary');
        const tablebar = el('div', 'dbmn-fx-tablebar');
        // (no = button, each step's result is always shown; no Row ‹ › either: a row is picked by clicking it.
        // James, 2026-12-02: "the equals can go. Just always do equals", "Row 1 to 5 is just odd")
        tablebar.append(summary);
        // (no file: values typed to try it on, one box each; James, 2026-12-02, the template editor's mock-up)
        let focusTry = -1;
        if (tries) {
            const addTry = el('button', 'btn btn-secondary btn-sm dbmn-fx-addtry', '+ Value to try');
            addTry.type = 'button';
            addTry.addEventListener('click', () => { tries.push(''); focusTry = tries.length - 1; ask(); });
            tablebar.append(addTry);
        }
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
            t.emptyText = () => (tries ? 'Add a value to try it on: + Value to try.' : 'No values to show yet.');
            t.addEventListener('dbmn-table-row', e => { const r = e.detail && e.detail.row; if (r && r.__i !== undefined && r.__i !== row && !(r.__in && r.__in.indexOf(row) >= 0)) { row = r.__i; ask(); } });
            if (table) table.replaceWith(t);
            table = t;
            return t;
        }
        newTable();
        const tbl = el('div', 'dbmn-fx-tbl');
        tbl.append(tablebar, table);
        body.append(top, tbl);

        const okButton = () => { const box = body.closest('.dbmn-modal'); return box && box.querySelector('[data-action-id="ok"]'); };
        function okState() { const b = okButton(); if (b) b.disabled = !view || !view.ok || (calc && !name.trim()); }
        const close = () => { const box = body.closest('.dbmn-modal'); const x = box && box.querySelector('.dbmn-modal-close'); if (x) x.click(); };
        const caret = () => (touched ? ta.selectionStart : ta.value.length);
        const focused = () => document.activeElement === ta;

        /* ---------- Asking ---------- */
        function previewAsked() {
            const items = view ? view.list.items : [];
            const item = popOpen && focused() ? items[Math.min(hi, items.length - 1)] : null;
            if (catHi) return { fn: catHi, from: 'catalogue' };
            if (item && item.kind === 'function') return { fn: item.typed, from: 'list' };
            return undefined;
        }
        function ask(extra) {
            seq += 1;
            const mine = seq;
            if (typeof o.analyse !== 'function') return;
            const question = Object.assign({ text: ta.value, pos: touched ? ta.selectionStart : null, focused: focused() && touched, row, search, eq, preview: previewAsked() }, tries ? { tests: tries.slice() } : {}, extra || {});
            let answer;
            try { answer = o.analyse(question); } catch (error) { answer = Promise.reject(error); }
            Promise.resolve(answer).then(v => {
                if (mine !== seq || !v) return;
                view = v;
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
                // (the preview asked for was the line highlighted in the list before this answer: asked again for this one's)
                const want = previewAsked();
                if ((want && want.fn) !== (question.preview && question.preview.fn)) ask();
            }, error => {
                if (mine !== seq) return;
                said.replaceChildren(el('div', 'dbmn-fx-err', error && error.message ? error.message : String(error)));
            });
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
            (v.oldSpellings || []).forEach(m => lines.push(el('div', 'form-hint', m)));
            said.replaceChildren(...lines);
        }
        function listItem(it, k, onPick, onHover) {
            const b = el('button', 'dbmn-fx-opt' + (k === hi ? ' is-hi' : ''));
            b.type = 'button';
            b.tabIndex = -1;
            b.dataset.key = it.key;
            const top = el('span', 'dbmn-fx-opt-name');
            if (it.kind === 'column') top.append(el('span', 'dbmn-fx-t-column', it.label));
            else if (it.kind === 'function') { top.append(it.label); top.append(el('code', 'dbmn-fx-typed', it.typed)); if (it.why) top.append(el('span', 'dbmn-fx-why', it.why)); }
            else if (it.kind === 'newTable') top.append(it.label);
            else { top.append(el('span', 'dbmn-fx-mono', it.label)); if (it.detail) top.append(el('span', 'dbmn-fx-why', it.detail)); }
            b.append(top);
            if (it.description) b.append(el('span', 'dbmn-fx-desc', it.description));
            if (it.kind === 'column') { const pv = el('span', 'dbmn-fx-pv'); pv.append(valueNode(it.value)); b.append(pv); }
            else if (it.before || it.failed !== undefined) b.append(previewNode(it.before, it.after, it.failed, it.after && it.before && plainText(it.after) === plainText(it.before) && JSON.stringify(it.after) === JSON.stringify(it.before)));
            b.addEventListener('click', onPick);
            if (onHover) b.addEventListener('mouseenter', onHover);
            return b;
        }
        function paintPop() {
            const v = view;
            const show = focused() && touched && popOpen && v && !v.list.inText && (v.list.items.length || (v.hint && v.hint.fn));
            if (!show) { pop.hidden = true; return; }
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
                if (v.list.heading) list.append(el('h3', '', v.list.heading));
                if (v.list.none) list.append(el('div', 'dbmn-fx-none', v.list.none));
                let last = null;
                items.forEach((it, k) => {
                    if (v.list.grouped && it.group !== last) { list.append(el('h3', '', it.group)); last = it.group; }
                    list.append(listItem(it, k, () => accept(it), () => { if (hi !== k) { hi = k; ask(); } }));
                });
                kids.push(list);
            }
            pop.replaceChildren(...kids);
            // (under the cursor, as far left as the formula lets it sit)
            const mark = el('span', '', '​');
            mir.replaceChildren(document.createTextNode(ta.value.slice(0, caret())), mark);
            const width = wrap.clientWidth || 600;
            const popWidth = Math.min(440, width);
            pop.style.top = `${mark.offsetTop + 22 + 8}px`;
            pop.style.left = `${Math.max(0, Math.min(fx.offsetWidth + mark.offsetLeft, width - popWidth))}px`;
            pop.hidden = false;
            const h = pop.querySelector('.dbmn-fx-opt.is-hi');
            if (h && h.scrollIntoView) h.scrollIntoView({ block: 'nearest' });
        }
        function paintCatalogue() {
            const v = view;
            const keep = cat.scrollTop;
            const kids = [];
            if (!v.catalogue.length) kids.push(el('div', 'dbmn-fx-none', `No function matches "${search}". Try another word for it.`));
            v.catalogue.forEach(g => {
                kids.push(el('h3', '', g.group));
                g.functions.forEach(f => {
                    const b = el('button', 'dbmn-fx-opt' + (catHi === f.name ? ' is-hi' : ''));
                    b.type = 'button';
                    b.dataset.fn = f.name;
                    b.setAttribute('role', 'listitem');
                    const n = el('span', 'dbmn-fx-opt-name', f.label);
                    n.append(el('code', 'dbmn-fx-typed', f.name));
                    if (f.why) n.append(el('span', 'dbmn-fx-why', f.why));
                    b.append(n, el('span', 'dbmn-fx-desc', f.description));
                    b.addEventListener('mousedown', e => e.preventDefault());
                    b.addEventListener('click', () => addFromList(f.name));
                    b.addEventListener('mouseenter', () => { if (catHi !== f.name) { catHi = f.name; ask(); } });
                    kids.push(b);
                });
            });
            cat.replaceChildren(...kids);
            cat.scrollTop = keep;
            const d = v.detail;
            if (!d) { detail.replaceChildren(el('span', 'dbmn-fx-same', 'Point at a function to see what it does, and to preview it on every row.')); return; }
            const dl = el('dl');
            const pair = (term, node) => { dl.append(el('dt', '', term)); const dd = el('dd'); dd.append(node); dl.append(dd); };
            pair('You set', document.createTextNode(d.sets));
            pair('Typed', el('code', '', d.typed));
            const eg = el('span');
            eg.append(el('span', 'dbmn-fx-v', d.example.from), ' → ', el('span', 'dbmn-fx-v', d.example.to));
            pair('Example', eg);
            pair(`Row ${v.row + 1}`, d.stopped ? el('span', 'dbmn-fx-same', 'The chain stops before this step on this row.') : previewNode(d.before, d.after, d.failed, d.same));
            const io = el('div', 'dbmn-fx-io');
            const takes = el('span', '', 'Takes '); takes.append(el('b', '', d.takes));
            const gives = el('span', '', 'Gives '); gives.append(el('b', '', d.gives));
            io.append(takes, gives);
            detail.replaceChildren(el('b', '', d.label), el('div', '', d.description), io, dl);
        }
        function cellNode(cell, column) {
            if (!cell) return el('span', '');
            if (tries && column.kind === 'start' && typeof cell.tryAt === 'number') return tryBox(cell.tryAt);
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
        /** A value to try it on, in a box: taken when it is left or Enter is pressed (a box emptied and left goes). */
        function tryBox(k) {
            const box = el('input', 'dbmn-modal-input dbmn-fx-try');
            box.value = tries[k] === undefined ? '' : tries[k];
            box.spellcheck = false;
            box.autocomplete = 'off';
            box.setAttribute('aria-label', 'A value to try it on');
            const take = () => {
                if (box.value === tries[k]) return;
                if (box.value === '' ) tries.splice(k, 1); else tries[k] = box.value;
                ask();
            };
            box.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); take(); } });
            box.addEventListener('change', take);
            box.addEventListener('click', e => e.stopPropagation());
            if (k === focusTry) { focusTry = -1; setTimeout(() => box.focus(), 0); }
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
        function paintTable() {
            const v = view;
            const held = !v.ok && lastGood && ta.value.trim() !== '';
            tbl.classList.toggle('is-held', !!held);
            if (held) return;
            if (v.ok) lastGood = v;
            const t = v.table;
            const columns = t.columns.map(c => {
                const col = {
                    id: c.id, name: c.name, sortable: false, removable: false,
                    className: `dbmn-fx-col-${c.kind}` + (c.kind === 'start' && t.startCur ? ' is-cur' : ''),
                    render: (cell) => cellNode(cell, c)
                };
                if (c.kind === 'start' && c.note) col.head = th => { th.title = c.note; };
                if (c.group) {
                    const g = c.group;
                    col.group = {
                        id: g.id, name: g.fn + g.rest,
                        head: th => {
                            th.classList.add('dbmn-fx-step');
                            if (g.cur) th.classList.add('is-cur');
                            if (g.preview) th.classList.add('is-preview');
                            const code = el('code', 'dbmn-fx-stephead');
                            code.append(el('span', 'dbmn-fx-t-function', g.fn), g.rest);
                            const kids = [code];
                            if (g.remove) {
                                const x = el('button', 'dbmn-fx-x', '×');
                                x.type = 'button';
                                x.setAttribute('aria-label', `Remove ${g.fn}`);
                                x.addEventListener('click', e => { e.stopPropagation(); removeStep(g.remove); });
                                kids.push(x);
                            }
                            if (g.problem) kids.push(el('div', g.preview ? 'dbmn-fx-sum' : 'dbmn-fx-sum dbmn-fx-err', g.problem));
                            th.replaceChildren(...kids);
                            if (!g.preview && g.start !== undefined) {
                                th.title = 'Click to select it in the formula';
                                th.addEventListener('click', () => { touched = true; ta.focus(); ta.setSelectionRange(g.start, g.end); popOpen = false; ask(); });
                            }
                        }
                    };
                }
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
            const rows = t.rows.map((r, i) => Object.assign(t.groups ? { __i: t.groups[i][0], __in: t.groups[i] } : { __i: i }, r));
            table.columns = columns;
            table.rows = rows;
            summary.replaceChildren(document.createTextNode(t.summary));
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
            catHi = null;
            ask({ add: fn });
        }
        function removeStep(span) {
            const t = ta.value;
            ta.value = (t.slice(0, span.start).trimEnd() + ' ' + t.slice(span.end).trimStart()).trim();
            touched = false;
            popOpen = false;
            ask();
        }

        ta.addEventListener('input', () => { hi = 0; edited(); });
        ta.addEventListener('keydown', e => {
            touched = true;
            const items = view && popOpen ? view.list.items.filter(it => it.kind !== 'newTable' || typeof o.onNewLookup === 'function') : [];
            const listOpen = !pop.hidden && items.length > 0;
            if (listOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                e.preventDefault();
                hi = (hi + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
                ask();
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
        find.addEventListener('input', () => { search = find.value; ask(); });
        find.addEventListener('keydown', e => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            const first = view && view.catalogue[0] && view.catalogue[0].functions[0];
            if (!search.trim() || !first) return;
            find.value = '';
            search = '';
            addFromList(first.name);
        });

        ask();
        const answer = await window.DbmnModal.show({
            title: o.title || (calc ? 'Calculated column' : 'Functions'),
            body,
            size: 'formula',
            actions: [
                { id: 'cancel', label: 'Cancel', variant: 'secondary' },
                { id: 'ok', label: o.applyLabel || 'Apply', variant: 'primary' }
            ]
        });
        seq += 1;   // (an answer still on its way is for a window that has gone)
        if (newLookupAsked) { if (typeof o.onNewLookup === 'function') o.onNewLookup(); return null; }
        if (lookupAsked !== null) { if (typeof o.onOpenLookup === 'function') o.onOpenLookup(lookupAsked); return null; }
        if (!answer || answer.actionId !== 'ok') return null;
        const out = { text: ta.value.trim() };
        if (calc) out.name = name.trim();
        if (blank !== null) out.blank = blank;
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
