// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Query's Columns step: what the report is made of, on the slots' grid (dbmn-lanes: a gutter, a
 * lane per view with a cell per run, an end column; the cells are .dbmn-cells).
 *
 * "In the report", in Results' order: first the Key (the columns the views are matched on, its
 * value in every run and view it joins), then the report's columns. A report column is its name
 * and its cells, each cell a view's column under that view's slot (a run's under its run): one
 * cell and the column is shown, two or more and they are compared (a value that differs from the
 * first cell's, after its functions, in amber). An empty place where a view can take part has a +
 * (that view's or that run's columns to put in it); a right-click on a cell gives its functions or
 * takes it out of the column; × takes the whole column back below. A row is dragged to another
 * place, or onto another row to compare them as one column. Calculated columns sit among them,
 * made in the shared Functions window (calculated columns as steps). With none yet: "Nothing here yet".
 *
 * Below the line, every column not used (never a key), a row per name across the views, like a
 * spreadsheet: a click on a cell brings it up, shown (a run's is named "sku (C1)"); the Compare
 * icon beside a name, where two or more cells are free and one is in the compare, brings the row
 * up, compared. Whatever comes up is lit for a moment; rows that move slide to their new place.
 *
 * Every column taken out of a report with no key leaves the step empty, "Nothing here yet", and
 * sends nothing: isEmpty() says so, and the page refuses Results until a column is put back.
 *
 * Runs are grouped where they are drawn (each run is still its own view underneath: its own
 * entries in what is sent). The page hands its helpers in (ctx). Styles: shared/query-columns.css.
 */
(function () {
    'use strict';

    /**
     * ctx: { el, at, line, views, view, viewAt, colour, post, setBusy, count, state, injectIcons,
     *        openCalc(calc|null), pickFns(ref, done), CALC_VIEW, stepsChanged?() }
     *   stepsChanged(): the step is empty, or not, with no answer from the host (the page's steps redraw)
     *   line(className, cells, says, lead): a .dbmn-lanes-row; cells by view id (or { __span }), a cell each
     *   at(viewId, className): a run's cell in that view's colours
     */
    function create(ctx) {
        const { el, at, line, views, view } = ctx;
        let dragFrom = -1;
        // A row of "Not used" being dragged up into the report: what it would add, or null
        let dragFree = null;
        let lastAdded = '';
        // A row was just let go by hand: the rows have already made room and it lands in the place shown, so the next
        // drawing puts every row where it belongs with no slide and no light (James, 2026-12-18: "I've already moved
        // things, I just need it to land"; it had replayed the button's rise from "Not used")
        let landed = false;
        /**
         * A row dragged, on the step's box (James, 2026-12-17: "the smoothness of the transition as we're dragging other
         * elements moving around the page"): the other rows make room as it is carried, so what is seen while dragging is
         * what there will be once it is let go; no line to read. A column of the report moves among the others; a row of
         * "Not used" opens a place for itself in the report, everything under it moving down a row; a column of the
         * report carried under the report's line is over "Drag here to remove".
         *
         * Where each row was when the drag began is what the pointer is read against: the rows move under it, and read
         * where they are now they would flicker to and fro.
         */
        let cur = null;
        let geo = null;
        // (how many times the step has been drawn: a drag reads rows that are still on the page)
        let drawn = 0;
        function dragBegan(box, source, removable) {
            const shown = Array.from(box.querySelectorAll(':scope > .query-rep-row:not(.query-rep-key)'));
            const kids = Array.from(box.children);
            const rule = box.querySelector(':scope > .query-rep-rule');
            // Where each row is laid out, not where it is drawn this instant: a row still sliding into place from the last
            // change (slide) would be read part-way there, and the drop land in the wrong place (the tester's run, 2026-12-17)
            const rects = shown.map(x => ({ top: x.offsetTop, height: x.offsetHeight }));
            const one = source || box.querySelector(':scope > .query-free-row.is-dragging') || shown[0];
            // The line that says where it will land: one line, from the rows' first cell to their last (James, 2026-12-17:
            // "I just want the line")
            const boxAt = box.getBoundingClientRect();
            const lead = one && one.querySelector(':scope > .dbmn-lanes-gutter');
            const lanes = one ? Array.from(one.querySelectorAll(':scope > .dbmn-lane')) : [];
            const line = el('div', 'query-drop-line');
            if (lead && lanes.length) {
                const x0 = lead.getBoundingClientRect().left, x1 = lanes[lanes.length - 1].getBoundingClientRect().right;
                line.style.left = `${Math.round(x0 - boxAt.left)}px`;
                line.style.width = `${Math.round(x1 - x0)}px`;
            }
            geo = {
                box, shown, removable, drawn,
                below: rule ? kids.slice(kids.indexOf(rule)) : [],
                mids: rects.map(r => r.top + r.height / 2),
                tops: rects.map(r => r.top),
                ruleTop: rule ? rule.offsetTop : 0,
                line,
                pitch: rects.length > 1 ? rects[1].top - rects[0].top : (one ? one.offsetHeight + 6 : 40),
                under: rule ? rule.offsetTop + rule.offsetHeight : Infinity,
                from: source ? shown.indexOf(source) : -1,
                to: -1, removing: false, dropped: false
            };
            // (after the drag has begun: a change to the page inside dragstart can end it)
            setTimeout(() => { if (geo) { box.classList.add('is-sorting'); box.classList.toggle('is-removable', removable); } }, 0);
        }
        function dragShown(y) {
            const g = geo;
            // (the box is what scrolls: the rows' places are measured in it, so how far it has scrolled is added; without
            // it a drag in a long list scrolled down landed that far above the pointer: James, 2026-12-18)
            const at = y - g.box.getBoundingClientRect().top - g.box.clientTop + g.box.scrollTop;
            const free = g.from < 0;
            const under = at > g.under;
            g.removing = under && !free && g.removable;
            g.box.classList.toggle('is-removing', g.removing);
            // Its place among the report's columns (the one dragged not counted), or none: over "Not used"
            g.to = under && (free || g.removing) ? -1 : g.mids.filter((m, i) => i !== g.from && m < at).length;
            g.shown.forEach((row, i) => {
                let by = 0;
                if (g.to >= 0 && free) by = i >= g.to ? 1 : 0;
                else if (g.to >= 0 && i === g.from) by = g.to - g.from;
                else if (g.to >= 0) { const j = i > g.from ? i - 1 : i; by = (j >= g.to ? j + 1 : j) - i; }
                row.style.transform = by ? `translateY(${by * g.pitch}px)` : '';
            });
            // The line, on top of the place it will take
            if (g.to < 0) g.line.remove();
            else {
                const n = g.tops.length;
                const y = g.to < n ? g.tops[g.to] : n ? g.tops[n - 1] + g.pitch : g.ruleTop;
                g.line.style.top = `${Math.round(y) - 4}px`;
                if (!g.line.isConnected) g.box.append(g.line);
            }
            const push = free && g.to >= 0 ? g.pitch : 0;
            g.below.forEach(x => { x.style.transform = push ? `translateY(${push}px)` : ''; });
        }
        /** The drag is over. Let go on the step, the rows stay where they were shown until the query answers and draws them there. */
        function dragOver() {
            const g = geo;
            geo = null;
            if (!g) return;
            g.box.classList.remove('is-removable', 'is-removing');
            g.line.remove();
            if (g.dropped) { setTimeout(() => g.box.classList.remove('is-sorting'), 400); return; }
            [...g.shown, ...g.below].forEach(x => { x.style.transform = ''; });
            setTimeout(() => g.box.classList.remove('is-sorting'), 200);
        }
        function bind(box) {
            if (box.dataset.dragBound) return;
            box.dataset.dragBound = '1';
            // (a drop ends the drag here: the row it began on is drawn again, and may never hear its own dragend)
            const done = () => { dragFrom = -1; dragFree = null; dragOver(); };
            // The step drawn again under a drag (the query's answer to the change before it, come late): a row of "Not
            // used" is read again from the rows there are now; a column of the report was one of the rows that went, so
            // that drag does nothing
            const fresh = () => {
                if (!geo || geo.drawn === drawn) return !!geo;
                geo.line.remove();
                if (dragFree) { dragBegan(box, null, false); return true; }
                geo = null;
                return false;
            };
            box.addEventListener('dragover', e => {
                if (!fresh() || (dragFrom < 0 && !dragFree)) return;
                e.preventDefault();
                dragShown(e.clientY);
            });
            box.addEventListener('drop', e => {
                const g = fresh() ? geo : null;
                if (!g || !cur || (dragFrom < 0 && !dragFree)) return;
                e.preventDefault();
                dragShown(e.clientY);
                const { rows, list } = cur;
                const from = rows[dragFrom];
                if (g.removing) {
                    if (!from || from.kind !== 'cells') return;
                    g.dropped = true; landed = true;
                    send(flatten(rows.filter(x => x !== from), list));
                    done();
                    return;
                }
                if (g.to < 0) return;
                if (dragFree) { g.dropped = true; landed = true; cur.addFree(dragFree, g.to); done(); return; }
                if (!from || from.kind === 'key' || g.to === g.from) return;
                const next = rows.filter(x => x !== from);
                const at = next.filter(x => x.kind !== 'key')[g.to];
                if (at) next.splice(next.indexOf(at), 0, from); else next.push(from);
                g.dropped = true; landed = true;
                send(flatten(next, list));
                done();
            });
        }
        /**
         * Every column taken out of a report with no key: the step is empty on the page and nothing
         * is sent (an empty select is "every column" to the host). Held as the host's columns at
         * that moment: once the host has others (a column put back), it is over. The page asks
         * isEmpty() before Results.
         */
        let emptied = null;
        const hostColumns = () => JSON.stringify(ctx.state().columns || []);
        const isEmpty = () => emptied !== null && emptied === hostColumns();

        const id = c => `${c.view}\u0000${c.column}`;
        /** A value of a view's column: from the report's sample row (the first where every view matched), else the view's own first. */
        function sample(viewId, column) {
            const s = ctx.state();
            const hit = (s.sampleRow || []).find(c => c.view === viewId && c.column === column);
            if (hit) return hit.value;
            const v = view(viewId);
            const c = v && v.columns.find(x => x.name === column);
            return c ? c.sample || '' : '';
        }
        /** The views a column can come from: read, shown, not failed. */
        function liveViews() { return views().filter(v => !v.waiting && !v.off && !v.error); }
        /** A view's place among its lane's runs: 'BL', 'C1'… when its lane has several, else ''. */
        function runOf(v) {
            if (!v) return '';
            const head = v.runOf || v.id;
            const lane = views().filter(x => (x.runOf || x.id) === head);
            return lane.length > 1 ? (v.run || 'BL') : '';
        }
        /** Whose columns these are, for a menu's heading: "C1's columns", "Counts' columns". */
        function whose(v) {
            const who = runOf(v) || v.name;
            return `${who}${/s$/i.test(who) ? '’' : '’s'} columns`;
        }

        /* ---------- The key: what the views are matched on ---------- */

        /**
         * The key's columns, by view: a compare's (its Baseline's and each view's in it, the runs
         * sharing BL's), else the plain joins' (each join's two sides). { name, byView: Map, refs: Set }.
         */
        function keyOf() {
            const s = ctx.state();
            const byView = new Map();
            const names = [];
            const add = (viewId, column) => {
                if (!viewId || !column) return;
                if (!byView.has(viewId)) byView.set(viewId, column);
            };
            const compareJoins = (s.joins || []).filter(j => j.kind === 'compare');
            if (s.compare && compareJoins.length) {
                const first = compareJoins[0];
                (first.on || []).forEach((p, i) => {
                    if (p.left && p.left.column) names.push(p.left.column);
                    if (i === 0) add(p.left && p.left.view, p.left && p.left.column);
                });
                compareJoins.forEach(j => add(j.view, j.on && j.on[0] && j.on[0].right && j.on[0].right.column));
            } else {
                (s.keyColumns || []).forEach(k => {
                    add(k.sameView, k.sameColumn);
                    add(k.view, k.column);
                    if (k.sameColumn && !names.includes(k.sameColumn)) names.push(k.sameColumn);
                });
            }
            const refs = new Set();
            (s.joins || []).forEach(j => (j.on || []).forEach(p => {
                if (p.left && p.left.column) refs.add(`${p.left.view}\u0000${p.left.column}`);
                if (p.right && p.right.column) refs.add(`${j.view}\u0000${p.right.column}`);
            }));
            (s.keyColumns || []).forEach(k => { refs.add(`${k.view}\u0000${k.column}`); refs.add(`${k.sameView}\u0000${k.sameColumn}`); });
            return { name: names.join(', '), byView, refs, lines: keyLines(s, compareJoins) };
        }

        /**
         * The Key's lines: one for each pair of columns the views are matched on, its column under each view it
         * links (James, 2026-12-16, three views joined on two keys showed one: "I want to see each row"). A compare's
         * key column is one line across its views; a plain join's pair is a line of its own, or goes on the line
         * that already has one of its two columns (Stock.sku = Counts.sku = Prices.sku: one line).
         */
        function keyLines(s, compareJoins) {
            const lines = [];
            if (s.compare && compareJoins.length) {
                const first = compareJoins[0];
                (first.on || []).forEach((p, i) => {
                    if (!p.left || !p.left.column) return;
                    const byView = new Map([[p.left.view, p.left.column]]);
                    compareJoins.forEach(j => { const r = j.on && j.on[i] && j.on[i].right && j.on[i].right.column; if (r) byView.set(j.view, r); });
                    lines.push({ name: p.left.column, byView });
                });
            }
            (s.joins || []).filter(j => j.kind !== 'compare').forEach(j => (j.on || []).forEach(p => {
                const l = p.left || {}, r = p.right || {};
                if (!l.view || !l.column || !r.column) return;
                const has = (line, v, c) => line.byView.get(v) === c;
                const on = lines.find(line => (has(line, l.view, l.column) && !line.byView.has(j.view)) || (has(line, j.view, r.column) && !line.byView.has(l.view)));
                if (on) { on.byView.set(l.view, l.column); on.byView.set(j.view, r.column); }
                else lines.push({ name: l.column, byView: new Map([[l.view, l.column], [j.view, r.column]]) });
            }));
            return lines;
        }

        /* ---------- The report's columns, as the host has them ---------- */

        /** The report's columns as the host has them, every entry a copy. */
        function entries() {
            if (isEmpty()) return [];
            // (a column put back: the page's steps hear that Results can be reached again)
            if (emptied !== null) { emptied = null; if (ctx.stepsChanged) ctx.stepsChanged(); }
            return (ctx.state().columns || []).map(c => Object.assign({}, c, { fns: (c.fns || []).slice() }, c.chain ? { chain: c.chain } : {}));
        }
        /** Entries as report columns: a compared column is the entries side by side with one group. The key's entries are the Key row's. */
        function reportRows(list, key) {
            const rows = [];
            list.forEach((c, index) => {
                if (c.view === ctx.CALC_VIEW) {
                    const calc = (ctx.state().calc || []).find(x => x.name === c.column);
                    rows.push({ kind: 'calc', name: c.column, calc, entries: [index] });
                    return;
                }
                if (!c.group && key.refs.has(id(c))) { rows.push({ kind: 'key', name: c.column, entries: [index] }); return; }
                const last = rows[rows.length - 1];
                if (c.group && last && last.kind === 'cells' && last.group === c.group) { last.entries.push(index); return; }
                rows.push({ kind: 'cells', group: c.group || '', name: c.group || c.column, entries: [index] });
            });
            rows.forEach(r => { r.key = r.kind === 'calc' ? `calc\u0000${r.name}` : r.entries.map(i => id(list[i])).join('\u0001'); });
            return rows;
        }
        /**
         * Send the report's columns (as entries, in order: the key's first). With nothing but the
         * key it is the key alone; with nothing at all, the key's own columns go (an empty select
         * is "every column" to the host, never an empty report).
         */
        function send(list) {
            const key = keyOf();
            const keys = list.filter(c => !c.group && key.refs.has(id(c)));
            let out = keys.concat(list.filter(c => !keys.includes(c)));
            if (!out.length) {
                const first = [...key.byView.entries()][0];
                // No key either: empty here, nothing sent (Results is refused until a column is put back)
                if (!first) { emptied = hostColumns(); render(); if (ctx.stepsChanged) ctx.stepsChanged(); return; }
                out = [{ view: first[0], column: first[1], fns: [] }];
            }
            ctx.setBusy('Updating…');
            ctx.post({ type: 'query.setSelect', select: out.map(c => Object.assign({ view: c.view, column: c.column }, ctx.ownFns(c), c.group ? { group: c.group } : {})) });
        }
        /** Entries rebuilt from report rows (after a move, a merge or a removal). */
        function flatten(rows, list) {
            return rows.flatMap(r => r.entries.map(i => {
                const c = Object.assign({}, list[i]);
                if (r.kind === 'cells' && r.entries.length > 1) c.group = r.name;
                else if (r.kind === 'cells' && r.group) c.group = r.group;
                else delete c.group;
                return c;
            }));
        }

        /* ---------- Cells ---------- */

        /** A run's cell on a row: the view's colours, the spreadsheet's look. */
        function cellOf(viewId, more) {
            const cell = at(viewId, `dbmn-cell${more ? ' ' + more : ''}`);
            return cell;
        }
        /** A calculated column in words: its formula; else its 0.5.0 steps being replaced, or a typed formula from before. */
        function calcWords(calc) {
            if (!calc) return '';
            if (calc.chain) return calc.chain;
            if (calc.start) return 'Its steps are being replaced. They still run: open to write them as a formula.';
            return calc.formula || calc.expr || '';
        }
        /** The fx on a cell: on the cell's hover, or yellow where a function is on. Its click opens the functions. */
        function fxButton(entry, list) {
            // The shared fx: white to add, yellow with steps, which ones on hover (James, 2026-11-25: one fx everywhere).
            // Its place on the cell stays this step's (shown on the cell's hover while it has none)
            const words = ctx.fnWords ? ctx.fnWords(entry) : '';
            const has = !!words;
            const b = window.DbmnFormula.button({ formula: words, label: `Functions on ${entry.column}`, onClick: () => functions(entry, list) });
            if (!has) b.title = 'Functions on this cell';
            b.classList.add('dbmn-cell-fx', 'query-rep-fx', has ? 'is-on' : 'is-quiet');
            return b;
        }
        function functions(entry, list) {
            ctx.pickFns(entry, () => send(list));
        }
        /** Whether a view can take a cell in a row: in the compare (a plain query: every view), or the row has its cell already. */
        function canTakePart(v, row, list) {
            const compare = ctx.state().compare;
            if (!compare) return true;
            return (compare.views || []).includes(v.id) || row.entries.some(i => list[i].view === v.id);
        }

        /** An empty place on a report row: a + (on the row's hover) that lists the view's (the run's) columns to put in it. */
        function emptyPlace(v, row, rows, list, key) {
            if (!canTakePart(v, row, list)) return cellOf(v.id, 'is-blank');
            const add = cellOf(v.id, 'is-add query-rep-add');
            const cell = el('button', add.className);
            cell.type = 'button';
            cell.title = `Put one of ${whose(v).replace(/ columns$/, '')} columns in ${row.name}`;
            cell.setAttribute('aria-label', `Add a column of ${runOf(v) || v.name} to ${row.name}`);
            cell.addEventListener('click', e => {
                e.stopPropagation();
                // Its columns but the key's, and none this row has already
                const inRow = new Set(row.entries.map(i => id(list[i])));
                const columns = v.columns.filter(c => !key.refs.has(`${v.id}\u0000${c.name}`) && !inRow.has(`${v.id}\u0000${c.name}`));
                const items = [{ id: '\u0000head', label: whose(v), disabled: true }]
                    .concat(columns.map(c => ({ id: c.name, label: c.name, detail: sample(v.id, c.name) || ' ', help: 'query#columns' })));
                if (!columns.length) items.push({ id: '\u0000none', label: 'Every column is in use', disabled: true });
                window.DbmnContextMenu.show(cell, items, column => {
                    if (!column || column.charAt(0) === '\u0000') return;
                    // Put in the row: it is one column now, compared under the row's name
                    const list2 = list.slice();
                    list2.push({ view: v.id, column, fns: [] });
                    row.entries = row.entries.concat(list2.length - 1);
                    row.group = row.name.replace(/ \([^)]*\)$/, '');
                    row.name = row.group;
                    lastAdded = `${v.id}\u0000${column}`;
                    send(flatten(rows, list2));
                });
            });
            return cell;
        }
        /** A compared row whose cells are columns of different names (BL's isSeed against C2's status). */
        function mixedRow(row, list) {
            if (!row.entries || row.entries.length < 2) return false;
            const first = list[row.entries[0]].column;
            return row.entries.some(i => list[i].column !== first);
        }
        /** Another of the cell's view's columns in its place (not the key's, nor one the row has already). */
        function changeColumn(anchor, entry, index, row, list) {
            const v = view(entry.view);
            if (!v || !window.DbmnContextMenu) return;
            const key = keyOf();
            const inRow = new Set(row.entries.map(i => id(list[i])));
            const columns = v.columns.filter(c => !key.refs.has(`${v.id}\u0000${c.name}`) && (c.name === entry.column || !inRow.has(`${v.id}\u0000${c.name}`)));
            window.DbmnContextMenu.show(anchor, [{ id: '\u0000head', label: whose(v), disabled: true }].concat(columns.map(c => ({ id: c.name, label: c.name, detail: sample(v.id, c.name) || ' ', checked: c.name === entry.column, help: 'query#columns' }))), column => {
                if (!column || column.charAt(0) === '\u0000' || column === entry.column) return;
                lastAdded = `${v.id}\u0000${column}`;
                send(list.map((e, i) => (i === index ? Object.assign({}, e, { column, fns: [] }) : e)));
            });
        }
        /** A cell of a report row: its value after its functions and amber where it differs from the
         * first cell in slot order (both the host's, columnCells), ƒ, and a right-click menu. */
        function reportCell(entry, index, row, list) {
            const said = (ctx.state().columnCells || [])[index];
            const value = said ? said.value : sample(entry.view, entry.column);
            const differs = row.entries.length > 1 && !!(said && said.differs);
            const cell = cellOf(entry.view, 'query-rep-cell' + (differs ? ' is-diff' : ''));
            cell.dataset.entry = String(index);
            const v = view(entry.view);
            const who = v ? (runOf(v) ? `${runOf(v)} · ${v.name}` : v.name) : '';
            // (a cell that differs only by characters you can't see says how, the host's words: James, 2026-11-23, "YES!")
            const hidden = differs && said && said.hidden ? said.hidden : '';
            cell.title = `${who} · ${entry.column}${hidden ? `: ${hidden}` : value !== '' ? `: ${value}` : ''}${entry.chain ? ` · ${entry.chain}` : (entry.fns || []).length ? ` · ${(entry.fns || []).length} function${entry.fns.length === 1 ? '' : 's'}` : ''}. Right-click for its functions, or to take it out`;
            // Columns of different names compared under one (James, 2026-11-22): each cell says its column, in grey over
            // its value, and a click on it changes the column; the row is taller for it
            if (mixedRow(row, list)) {
                const named = el('button', 'query-rep-colname', entry.column);
                named.type = 'button';
                named.title = `${who}'s ${entry.column}: click to compare another of its columns here`;
                named.addEventListener('click', e => { e.stopPropagation(); changeColumn(named, entry, index, row, list); });
                cell.classList.add('has-colname');
                cell.append(named);
            }
            const shown = el('span', 'dbmn-cell-value', value === '' ? ' ' : value);
            // (and its characters marked, as Results' ¶ marks them: the design system's DbmnTable.showSpecial)
            if (hidden && window.DbmnTable && window.DbmnTable.showSpecial) shown.replaceChildren(window.DbmnTable.showSpecial(value));
            cell.append(shown, fxButton(entry, list));
            cell.addEventListener('contextmenu', e => {
                e.preventDefault();
                window.DbmnContextMenu.show(e, [
                    { id: 'fx', label: 'Functions…', icon: 'variable', help: 'query#functions' },
                    ...(row.entries.length > 1 ? [{ id: 'column', label: 'Change the column…', icon: 'compare-columns', help: 'query#columns' }] : []),
                    { id: 'remove', label: row.entries.length > 1 ? 'Remove from this column' : 'Take it out of the report', icon: 'x', help: 'query#columns' }
                ], choice => {
                    if (choice === 'column') changeColumn(cell, entry, index, row, list);
                    if (choice === 'fx') functions(entry, list);
                    if (choice === 'remove') {
                        const out = list.filter((_, i) => i !== index);
                        // One cell left: shown, under the column's name still; none: back below
                        send(out);
                    }
                });
            });
            return cell;
        }
        /** Every lane of a line drawn as spreadsheet cells (lines that only head or divide keep plain lanes). */
        function asCells(made) {
            made.querySelectorAll('.dbmn-lane').forEach(lane => lane.classList.add('dbmn-cells'));
            return made;
        }

        /**
         * Rows that moved slide from where they were; what just came up is lit (nothing moves for a user who asks for less
         * motion). A column brought up from "Not used" (compared or shown) slides up from its own row there, lifted over the
         * others as it goes: it is the same row, moving (James, 2026-11-22).
         */
        function slide(box, before) {
            const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            if (landed) return;
            box.querySelectorAll('[data-rep-key]').forEach(row => {
                let was = before.get(row.dataset.repKey);
                const isNew = !!lastAdded && row.dataset.repKey.split('\u0001').includes(lastAdded);
                if (isNew) row.classList.add('is-new');
                // (new up here: where it was below the line, by its column's name)
                const rising = was === undefined && isNew;
                if (rising) was = before.get(`free\u0000${lastAdded.split('\u0000')[1]}`);
                // (and the other way: a column taken out of the report comes down from its row there to "Not used")
                if (was === undefined && row.dataset.repKey.indexOf('free\u0000') === 0) {
                    const name = row.dataset.repKey.slice(5);
                    for (const [k, top] of before) {
                        if (!/^(free|line|calc|key)(\u0000|$)/.test(k) && k.split('\u0001').some(part => part.split('\u0000')[1] === name)) { was = top; break; }
                    }
                }
                if (was === undefined || reduce) return;
                const delta = was - row.getBoundingClientRect().top;
                if (Math.abs(delta) < 1) return;
                row.style.transform = `translateY(${delta}px)`;
                row.style.transition = 'none';
                if (rising) row.classList.add('is-rising');
                requestAnimationFrame(() => requestAnimationFrame(() => {
                    row.style.transition = `transform ${rising ? 520 : 320}ms cubic-bezier(0.2, 0.8, 0.2, 1)`;
                    row.style.transform = '';
                }));
                row.addEventListener('transitionend', () => { row.style.transition = ''; row.classList.remove('is-rising'); }, { once: true });
            });
        }

        /** The Compare icon: the Hub's scale (RelationGlyph), one colour wherever it is. */
        function scale() {
            if (window.RelationGlyph && window.RelationGlyph.join) return window.RelationGlyph.join('compare');
            const i = el('span', 'icon');
            i.dataset.icon = 'scale';
            return i;
        }

        function render() {
            const box = document.getElementById('queryColumns');
            const s = ctx.state && ctx.state();
            if (!box || !s) return;
            const before = new Map();
            box.querySelectorAll('[data-rep-key]').forEach(row => before.set(row.dataset.repKey, row.getBoundingClientRect().top));
            const key = keyOf();
            const list = entries();
            const rows = reportRows(list, key);
            const used = new Set(list.filter(c => c.view !== ctx.CALC_VIEW).map(id));
            const compare = s.compare;
            const lines = [];

            /**
             * What follows the pointer while a row is dragged: the row's name and its cells, small, held by its left end.
             * The row itself is as wide as the screen (its tracks are centred in it), and the browser's own picture of it
             * sat far to the right of the pointer (James, 2026-12-17: "everything moves across to the right like miles").
             */
            const ghostFor = (e, made, name) => {
                document.querySelectorAll('.query-drag-ghost').forEach(g => g.remove());
                const ghost = el('div', 'query-drag-ghost query-cols');
                ghost.append(el('span', 'query-drag-ghost-name', name));
                made.querySelectorAll(':scope > .dbmn-lane').forEach(lane => {
                    const copy = lane.cloneNode(true);
                    copy.style.width = `${Math.round(lane.getBoundingClientRect().width)}px`;
                    ghost.append(copy);
                });
                document.body.append(ghost);
                if (e.dataTransfer && e.dataTransfer.setDragImage) e.dataTransfer.setDragImage(ghost, 12, Math.round(ghost.getBoundingClientRect().height / 2));
                // (the browser has taken its picture by the next turn)
                setTimeout(() => ghost.remove(), 0);
            };
            /** A row of "Not used" into the report, at place `to` among its columns (past the last: last). */
            const addFree = (what, to) => {
                const list2 = entries();
                const first = list2.length;
                what.cells.forEach(v => {
                    const shownName = runOf(view(v)) ? `${what.name} (${runOf(view(v))})` : what.name;
                    list2.push(Object.assign({ view: v, column: what.name, fns: [] }, what.compared ? { group: what.name } : runOf(view(v)) ? { group: shownName } : {}));
                });
                lastAdded = `${what.cells[0]}\u0000${what.name}`;
                const rows2 = reportRows(list2, keyOf());
                const fresh = rows2.filter(x => x.entries.some(i => i >= first));
                const rest = rows2.filter(x => !fresh.includes(x));
                const at = rest.filter(x => x.kind !== 'key')[to];
                if (at) rest.splice(rest.indexOf(at), 0, ...fresh); else rest.push(...fresh);
                send(flatten(rest, list2));
            };
            // What the drag (bound once, on the step's box) reads of this drawing
            cur = { rows, list, addFree };
            drawn++;
            bind(box);

            // (no heading over the report's columns: it is plain what they are; James, 2026-11-22)
            // A calculated column whose columns are gone (its View changed): left out of Results, said here, with Change and Delete
            (s.brokenCalcs || []).forEach(b => {
                const said = document.createElement('dbmn-status');
                said.setAttribute('inline', '');
                said.setAttribute('tone', 'warn');
                said.className = 'query-calc-broken';
                // (a typed formula from before steps: its text, so it can be rebuilt by hand; James, 2026-11-25)
                const was = (s.calc || []).find(c => c.name === b.name) || null;
                const typed = was && !was.start ? (was.formula || was.expr || '') : '';
                said.append(`${b.name} is left out of Results. ${b.error}${typed ? ` It was: ${typed}` : ''} `);
                const change = el('button', 'text-link query-calc-broken-act', typed || (was && !was.start) ? 'Rebuild it' : 'Change it');
                change.type = 'button';
                change.addEventListener('click', () => ctx.openCalc(was));
                const drop = el('button', 'text-link query-calc-broken-act', 'Delete it');
                drop.type = 'button';
                drop.addEventListener('click', () => { ctx.setBusy('Updating…'); ctx.post({ type: 'query.removeCalc', name: b.name }); });
                said.append(change, ' · ', drop);
                lines.push(line('query-rep-broken', { __span: said }, [], []));
            });

            // The key first: a line for each pair of columns the views are matched on, its value in every run and view it joins
            (key.byView.size ? key.lines : []).forEach((k, n) => {
                const cells = {};
                liveViews().forEach(v => {
                    const column = k.byView.get(v.id) || (v.runOf && k.byView.get(v.runOf));
                    if (!column) { cells[v.id] = cellOf(v.id, 'is-blank'); return; }
                    const value = sample(v.id, column);
                    const c = cellOf(v.id, 'query-key-cell');
                    c.title = `${runOf(v) ? runOf(v) + ' · ' : ''}${v.name} · ${column}: the key (set on Join)`;
                    c.append(el('span', 'dbmn-cell-value', value === '' ? ' ' : value));
                    cells[v.id] = c;
                });
                const badge = el('span', 'query-rep-what is-key', 'Key');
                const name = el('span', 'query-rep-label', k.name);
                const others = [...new Set([...k.byView.values()])].filter(c => c !== k.name);
                name.title = `${k.name}${others.length ? ` = ${others.join(' = ')}` : ''}: what the views are matched on (Join). Always first in Results`;
                const made = asCells(line('query-rep-row query-rep-key', cells, [], [badge, name, el('span', 'query-rep-icon-space')]));
                made.dataset.repKey = n ? `key\u0000${n}` : 'key';
                lines.push(made);
            });

            const shown = rows.filter(r => r.kind !== 'key');
            shown.forEach(row => {
                const r = rows.indexOf(row);
                const lead = [];
                const grip = el('span', 'query-rep-grip', '⋮⋮');
                grip.title = 'Drag to another place, or onto another column to compare them as one';
                lead.push(grip);
                // (a calculated column: the yellow fx, its steps on hover; a click opens them)
                if (row.kind === 'calc') {
                    const fx = window.DbmnFormula.button({ formula: calcWords(row.calc) || row.name, label: `${row.name}: its formula`, onClick: () => ctx.openCalc(row.calc || null) });
                    fx.classList.add('query-rep-what', 'is-calc');
                    lead.push(fx);
                }
                const name = el('input', 'query-rep-name');
                name.value = row.name;
                name.title = row.name;
                name.setAttribute('aria-label', `${row.name}: its heading in Results`);
                name.spellcheck = false;
                name.addEventListener('change', () => {
                    const heading = name.value.trim();
                    if (!heading || heading === row.name) { name.value = row.name; return; }
                    if (row.kind === 'calc') {
                        // (renamed as steps; a typed one isn't run, so it keeps its name until it is rebuilt)
                        if (!row.calc || !row.calc.start) { name.value = row.name; return; }
                        ctx.post({ type: 'query.setCalcSteps', name: heading, was: row.name, start: row.calc.start, steps: row.calc.steps || [] });
                        return;
                    }
                    row.name = heading;
                    row.group = heading;
                    send(flatten(rows, list));
                });
                lead.push(name, el('span', 'query-rep-icon-space'));
                const cells = {};
                if (row.kind === 'calc') {
                    // The calculation, across the lanes: a click opens it in the builder
                    const calc = el('button', 'dbmn-cell is-calc query-rep-calc');
                    calc.type = 'button';
                    calc.title = 'Click to change the calculation';
                    calc.append(el('span', 'dbmn-cell-value', calcWords(row.calc)));
                    calc.addEventListener('click', () => ctx.openCalc(row.calc || null));
                    cells.__span = calc;
                } else {
                    liveViews().forEach(v => {
                        const index = row.entries.find(i => list[i].view === v.id);
                        cells[v.id] = index !== undefined ? reportCell(list[index], index, row, list) : emptyPlace(v, row, rows, list, key);
                    });
                }
                const out = el('button', 'compare-tool-btn icon');
                out.type = 'button';
                out.dataset.icon = 'x';
                out.title = row.kind === 'calc' ? 'Delete this calculated column' : 'Take the whole column out of the report: back below the line';
                out.setAttribute('aria-label', `Take ${row.name} out of the report`);
                out.addEventListener('click', () => {
                    if (row.kind === 'calc') { ctx.setBusy('Updating…'); ctx.post({ type: 'query.removeCalc', name: row.name }); return; }
                    send(flatten(rows.filter(x => x !== row), list));
                });
                const made = asCells(line('query-rep-row' + (row.kind === 'calc' ? ' is-calc' : row.entries.length > 1 ? ' is-compared' : '') + (mixedRow(row, list) ? ' is-mixed' : ''), cells, [out], lead));
                made.dataset.repKey = row.key;
                // Drag: to another place, a line where it will land (above or below the row under the pointer; the last place
                // too). Only the line: no dropping onto a row (James, 2026-11-22: "unpredictable")
                made.draggable = true;
                made.addEventListener('dragstart', e => { if (e.target.closest('input, button, select')) { e.preventDefault(); return; } dragFrom = r; made.classList.add('is-dragging'); ghostFor(e, made, row.name); dragBegan(box, made, row.kind !== 'calc'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', row.name); });
                made.addEventListener('dragend', () => { dragFrom = -1; made.classList.remove('is-dragging'); dragOver(); });
                lines.push(made);
            });
            if (!shown.length) {
                const none = el('div', 'query-rep-none', compare ? 'Nothing to compare yet' : 'Nothing here yet');
                none.title = compare ? 'Click a cell below to show it, or the Compare icon beside a row’s name to compare the row.' : 'Click a cell below to show it.';
                const empty = line('query-rep-empty', { __span: none }, [], []);
                empty.dataset.repKey = 'line\u0000empty';
                lines.push(empty);
            }

            // + fx (a calculated column) on a bold line right across; "Not used" just under it, at the left (James, 2026-11-22)
            const calcBtn = el('button', 'query-calc-add', '+ fx');
            calcBtn.type = 'button';
            calcBtn.id = 'queryCalcBtn';
            calcBtn.title = 'Add a calculated column: a column or value, then steps';
            calcBtn.setAttribute('aria-label', 'Add a calculated column');
            calcBtn.addEventListener('click', () => ctx.openCalc(null));
            const rule = line('query-rep-rule query-rep-rule-full', { __span: el('div', 'dbmn-lanes-rule') }, [], [calcBtn]);
            // (the rule, "Not used" and the last line slide to their new places as the rows do: James, 2026-12-17, "the
            // way other elements move on the page after a drag… a bit smoother")
            rule.dataset.repKey = 'line\u0000rule';
            lines.push(rule);
            // "Not used": while a column of the report is dragged it says "Drag here to remove", and it, and every line
            // under it, takes the drop (James, 2026-12-17: "show a drag here to remove… just at the top of not used")
            const unused = line('query-unused-line', { __span: el('span', 'query-remove-here', 'Drag here to remove') }, [], [el('span', 'query-unused-title', 'Not used')]);
            unused.dataset.repKey = 'line\u0000unused';
            lines.push(unused);

            // Below: every column not used (never a key's), a row per name across the views, like a spreadsheet
            const names = [];
            const byName = new Map();
            liveViews().forEach(v => v.columns.forEach(c => {
                if (key.refs.has(`${v.id}\u0000${c.name}`)) return;
                if (!byName.has(c.name)) { byName.set(c.name, {}); names.push(c.name); }
                byName.get(c.name)[v.id] = c.name;
            }));
            let firstFree = true;
            names.forEach(name => {
                const has = byName.get(name);
                const free = Object.keys(has).filter(v => !used.has(`${v}\u0000${name}`));
                if (!free.length) return;
                const cells = {};
                liveViews().forEach(v => {
                    if (!free.includes(v.id)) { cells[v.id] = cellOf(v.id, 'is-blank'); return; }
                    const shownName = runOf(v) ? `${name} (${runOf(v)})` : name;
                    const b = el('button', cellOf(v.id, 'query-free-cell').className);
                    b.type = 'button';
                    b.append(el('span', 'dbmn-cell-value', sample(v.id, name) || ' '));
                    b.title = `${runOf(v) ? runOf(v) + ' · ' : ''}${v.name} · ${name}: click to show it in the report${runOf(v) ? `, as ${shownName}` : ''}`;
                    b.dataset.freeKey = `${v.id}\u0000${name}`;
                    b.setAttribute('aria-label', `Show ${runOf(v) || v.name}'s ${name}`);
                    b.addEventListener('click', () => {
                        const list2 = entries();
                        // A run's cell is named for its run: two runs' sku shown apart read "sku (BL)", "sku (C1)"
                        list2.push(Object.assign({ view: v.id, column: name, fns: [] }, runOf(v) ? { group: shownName } : {}));
                        lastAdded = `${v.id}\u0000${name}`;
                        send(list2);
                    });
                    cells[v.id] = b;
                });
                const lead = [];
                const grip = el('span', 'query-rep-grip', '⋮⋮');
                grip.title = 'Drag up into the report';
                lead.push(grip);
                const label = el('span', 'query-rep-label', name);
                label.title = name;
                lead.push(label);
                // Compare: two or more free cells, one of them in the compare (a plain query compares by + or a drag)
                const inCompare = compare && free.some(v => (compare.views || []).includes(v));
                if (free.length > 1 && inCompare) {
                    const cmp = el('button', 'query-free-compare');
                    cmp.type = 'button';
                    cmp.append(scale());
                    const where = free.map(v => runOf(view(v)) || (view(v) || {}).name);
                    cmp.title = `Compare ${name} across ${where.join(', ')}: one column in the report`;
                    cmp.setAttribute('aria-label', `Compare ${name}`);
                    cmp.addEventListener('click', () => {
                        const list2 = entries();
                        free.forEach(v => list2.push({ view: v, column: name, fns: [], group: name }));
                        lastAdded = `${free[0]}\u0000${name}`;
                        send(list2);
                    });
                    lead.push(cmp);
                } else lead.push(el('span', 'query-rep-icon-space'));
                const row = asCells(line('query-free-row' + (firstFree ? ' is-first' : ''), cells, [], lead));
                row.dataset.repKey = `free\u0000${name}`;
                // Dragged up into the report (James, 2026-12-17: "drag columns up and include them in the results"): what
                // its Compare icon would add where it has one (one compared column), else each of its cells, shown
                row.draggable = true;
                row.addEventListener('dragstart', e => {
                    dragFree = { name, cells: free.slice(), compared: free.length > 1 && !!inCompare };
                    row.classList.add('is-dragging');
                    ghostFor(e, row, name);
                    dragBegan(box, null, false);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', name);
                });
                row.addEventListener('dragend', () => { dragFree = null; row.classList.remove('is-dragging'); dragOver(); });
                lines.push(row);
                firstFree = false;
            });
            if (firstFree) { const none = line('query-free-none', { __span: el('span', 'form-hint', 'Every column is in the report.') }, [], []); none.dataset.repKey = 'line\u0000none'; lines.push(none); }
            box.replaceChildren(...lines);
            ctx.injectIcons(box);
            slide(box, before);
            lastAdded = '';
            landed = false;
        }

        return { render, isEmpty };
    }

    window.QueryColumns = { create };
})();
