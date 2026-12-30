// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * DbmnRequests: a run's requests as one table, a row per request (#466; James, 2026-11-24: "Requests makes more
 * sense… When we're in the review we're showing the request tab and then when you start executing you see the
 * same request tab there"). The same piece in the Console's Requests tab and in Run Batch's Review (Ready rows
 * from the batch plan). A shared module, not a component: it talks to the host, a page at a time.
 *
 *   const requests = DbmnRequests.mount(container, {
 *       post: message => vscode.postMessage(message),   // to the host (console.controller / run-batch.controller)
 *       input: row => ({ columns, rows }) | null,        // its input rows, when the page holds them (else the detail's)
 *       logs: row => …,  reprocess: (row, editedBody?) => …,  split: row => …,  canSplit: row => bool,            // offered in the menu and the window when given
 *       createRule: (row, { path, name, when, reason }) => …,   // #62: a key right-clicked in the window's response
 *       canReprocess: row => boolean,                    // which rows offer Reprocess (default: a failed one)
 *       counts: ({ total, counts }) => …,                // the host's counts as they come (a tab's count)
 *       statuses: list => …,                             // the Status filter changed (null: every status)
 *       addedColumns: list => …,                         // given: a header or query parameter can be added as a column
 *                                                        //   ([{ from: 'requestHeaders' | 'responseHeaders' | 'query', name }]); told the new list
 *       savedSearches: list => …,                        // given: the box has its ★; told the new list after a save, rename or delete
 *       views: true,                                     // the Views button first in the search line: a few fixed sets of columns
 *       label: 'Requests'
 *   });
 *   held: {                                          // the page holds the run (the Console): every row in memory
 *       of: record => response | null,               //   the page's own response for a request (Completed's)
 *       summary: response => ({ response, responseHeaders }),   // what a row shows of it
 *       text: response => string                     //   its body as text, for the search
 *   },
 *   requests.shown(true | false)   // on screen or not: off screen the host tells no reloads
 *   requests.open(index)           // the request at this place, in the transaction window
 *   requests.savedSearches = [{ name, text }]   // the ★'s list, kept by the screen
 *   requests.statuses = ['error', 'warning']   // the Status filter set by the screen (null: every status)
 *
 * Host messages (src/screens/console/requests):
 *   → console.requests.page { seq, offset, limit, search, sort, columns, statuses }   ← console.requests.rows
 *   → console.requests.records { seq, since }   ← console.requests.records { rows, full, total, counts }   (with `held`)
 * With `held` (James, 2026-12-09: "we could in theory have all of that data in memory and just drive the table draws
 * from that"): every request's record is asked for once and held, then only the ones that changed; the table is given
 * every row, and searches, sorts and scrolls them in the page as Completed's. Without (Run Batch's Review, a plan of
 * any size): a page at a time.
 *   → console.requests.detail { seq, id }                                              ← console.requests.detail
 *   → console.requests.counts {}   ← console.requests.counts { total, counts }   (the Status filter's counts)
 *   → console.requests.shown { shown }      ← console.requests.changed { total, counts }: the table asks again
 * Clicks: any cell of a row opens the shared transaction window (<dbmn-transaction window>); a Request, Response or
 * Input rows cell opens it with that pane marked (James, 2026-12-11: one click, one window, "make it predictable").
 * The whole row has the pointer and says "Open transaction"; no cell opens the cell window here, as the other tables'
 * long values do. Right-click: View full transaction, then what was given.
 * Only what it is given: no ids outside its container, so it moves as one line.
 */
(function () {
    'use strict';
    if (typeof window === 'undefined' || window.DbmnRequests) return;

    const pad = n => String(n ?? '').padStart(3, '0');
    const FAILED = new Set(['error', 'warning', 'cancelled']);
    const STATUS_LABEL = { planned: 'Planned', ready: 'Ready', pending: 'Pending', running: 'Running', completed: 'Completed', fixed: 'Fixed', error: 'Error', warning: 'Warning', cancelled: 'Cancelled', split: 'Split' };
    /** The transaction window's pane a cell's click marks; any other cell opens the window with none marked. */
    const PANES = { request: 'request', response: 'response', rowStart: 'input' };
    /**
     * Every cell of a request's row opens its transaction and says so: never the table's own "Click to see it all"
     * (a long value's cell window), so where the click lands in a row makes no difference. A Planned row opens nothing.
     * A cell of records (headers, query parameters) keeps its own controls.
     */
    function opensTransaction(td, value, row) {
        if (td.classList.contains('has-nested')) return;
        const long = td.classList.contains('cell-expandable');
        td.classList.remove('cell-expandable');
        delete td.dataset.full;
        if (row && row.planned) { if (long) td.removeAttribute('title'); return; }
        td.title = 'Open transaction';
    }

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    }
    /** A request's state as the design system's status pill, the same as Compare's SAME / DIFF (James, 2026-11-25:
        "This should look identical"): its tone from core.css. (raw-status-badge stays for the specs; the solid
        status-… colours of Raw's cards are not used here, so nothing outranks the tone.) */
    const TONE = { planned: 'is-quiet', completed: 'is-ok', error: 'is-bad', warning: 'is-warn', cancelled: 'is-quiet', split: 'is-quiet', ready: 'is-quiet', pending: 'is-quiet', running: 'is-quiet' };
    function badge(status) {
        // (the one status pill, the window's: one rule for every place a request's status shows)
        if (window.DbmnStatusPill) return window.DbmnStatusPill.pill(status || 'pending');
        const b = el('span', `raw-status-badge status-pill-generic ${TONE[status] || 'is-quiet'}`, STATUS_LABEL[status] || status || 'Pending');
        b.dataset.status = String(status || 'pending');
        return b;
    }
    function httpBadge(code) {
        if (code === null || code === undefined || code === '') return el('span', 'requests-none', '—');
        const c = Number(code);
        const tone = !c ? 'http-other' : c < 300 ? 'http-2xx' : c < 400 ? 'http-3xx' : c < 500 ? 'http-4xx' : 'http-5xx';
        return el('span', `raw-http-status ${tone}`, String(code));
    }
    function body(summary, unit) {
        if (!summary) return el('span', 'requests-none', '—');
        // (a planned request past Review's samples: not built yet, and the cell says when it will be)
        if (summary.later) return el('span', 'requests-later', summary.preview);
        const wrap = el('span', 'requests-body');
        wrap.append(el('span', 'requests-preview', summary.preview || '(no body)'));
        const word = unit || 'item';
        if (summary.items !== null && summary.items !== undefined) wrap.append(el('span', 'requests-items', `${summary.items.toLocaleString()} ${word}${summary.items === 1 ? '' : 's'}`));
        return wrap;
    }
    // (one formatter for every Sent cell: toLocaleTimeString with options made one per call, 620 ms of a 45 s run)
    let clock = null;
    const sentAt = iso => {
        if (!iso) return '—';
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return '—';
        if (!clock) clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
        return clock.format(d);
    };
    // (always seconds, to a hundredth: the heading says the unit. It was 450ms under a second and 2.7s over, and a running
    //  request went from one to the other. James, 2026-12-09: "It's confusing… Time (s) then just show numbers"; then "change the label to Seconds")
    const time = ms => (ms === null || ms === undefined ? '—' : (ms / 1000).toFixed(2));
    /** A time as a search reads it: its milliseconds with their unit (search-matcher.js compares a duration: @Time>2s, @Time>500ms). */
    const lasted = ms => (typeof ms !== 'number' ? null : `${Math.round(ms)}ms`);
    /** A request's query parameters as name and value pairs, as its headers are. */
    const pairsOf = (row, from) => (from === 'query' ? Object.entries(row.query || {}).map(([name, value]) => ({ name, value })) : (row[from] || []));
    /** A header's or parameter's value for one request: one cell, so a name sent twice has its values together. */
    const valueOf = (row, from, name) => {
        const want = String(name).toLowerCase();
        const found = pairsOf(row, from).filter(p => String(p.name).toLowerCase() === want).map(p => (Array.isArray(p.value) ? p.value.join(', ') : String(p.value ?? '')));
        return found.length ? found.join(', ') : null;
    };
    const ADDED_FROM = { requestHeaders: 'request header', responseHeaders: 'response header', query: 'query parameter' };
    const addedId = c => `added:${c.from}:${String(c.name).toLowerCase()}`;

    /** A running request's time so far: one clock for every such cell on the page, every frame, so its hundredths run
     *  (James, 2026-12-10: "it should feel ALIVE. its a RUNNING request"); stopped when none is left. Only the rows on
     *  screen are drawn, so it is a handful of cells at most. */
    let ticker = null;
    function tick() {
        const cells = document.querySelectorAll('.requests-elapsed');
        if (!cells.length) { ticker = null; return; }
        const now = Date.now();
        cells.forEach(c => { const ms = now - Number(c.dataset.since); c.textContent = time(Math.max(0, ms)); });
        ticker = requestAnimationFrame(tick);
    }
    function running(sent) {
        const since = Date.parse(sent);
        if (!Number.isFinite(since)) return el('span', 'requests-none', '—');
        const cell = el('span', 'requests-elapsed', time(Math.max(0, Date.now() - since)));
        cell.dataset.since = String(since);
        cell.title = 'Running: its time so far';
        if (!ticker) ticker = requestAnimationFrame(tick);
        return cell;
    }

    /**
     * The Requests views: a few fixed sets of columns, none made or edited here (James, 2026-12-19: "not a view builder,
     * just a few standard views… condensed view, request only view, request response… I don't want people doing too
     * much in here"). Which requests show is the Status column's filter and the search, not a view.
     * `show`: the columns it shows (null: all); a column added by hand shows in every view.
     */
    const STANDARD_VIEWS = [
        { id: 'all', label: 'All columns', about: 'Every column', show: null },
        { id: 'condensed', label: 'Condensed', about: 'Status, why, time and the input rows: no bodies',
            show: ['n', 'status', 'http', 'reason', 'rule', 'timeMs', 'sent', 'rowStart', 'reprocessCount'] },
        { id: 'request', label: 'Request', about: 'What was sent: body, query parameters, headers',
            show: ['n', 'status', 'http', 'request', 'query', 'requestHeaders'] },
        { id: 'exchange', label: 'Request and response', about: 'What was sent and what came back',
            show: ['n', 'status', 'http', 'request', 'response'] }
    ];

    function mount(container, opts) {
        const o = Object.assign({ label: 'Requests', canReprocess: row => FAILED.has(row.status) }, opts || {});
        const post = message => { if (typeof o.post === 'function') o.post(message); };
        const state = {
            shown: false, seq: 0, waiting: new Map(), details: new Map(),
            /** The rows the table has, by their place in its order (for ↑ ↓ in the transaction window). */
            at: new Map(), total: 0, counts: {}, statuses: null, tx: null, txIndex: -1, txRow: null, txSettled: true,
            /** Review's plan, handed over at Execute: its requests not made yet, as Planned rows (setPlan). */
            plan: null, planRows: new Map()
        };

        /* ── Headers and query parameters as columns (James, 2026-12-10: the open-out lists stay as they are, and "a
              button next to which just says add as column… then that's basically saved"; "the only other thing I'd want
              to see here is query parameters"). One value per request, one row per request. The screen keeps the list. ── */
        const canAdd = typeof o.addedColumns === 'function';
        state.added = [];
        const isAdded = (from, name) => state.added.some(c => c.from === from && String(c.name).toLowerCase() === String(name).toLowerCase());
        function setAdded(list, tell) {
            const seen = new Set();
            state.added = (Array.isArray(list) ? list : []).filter(c => c && ADDED_FROM[c.from] && typeof c.name === 'string' && c.name && !seen.has(addedId(c)) && seen.add(addedId(c)))
                .map(c => ({ from: c.from, name: c.name }));
            // (every row made again: its cells for the columns added)
            if (state.made) state.made.clear();
            setColumns();
            if (held) draw(); else table.reload();
            if (tell && canAdd) o.addedColumns(state.added.slice());
        }
        /** The button at the end of a header's (or parameter's) line: add it as a column; said, not offered, once it is one. */
        function addButton(from, pair) {
            const b = el('button', 'requests-add-column icon');
            b.type = 'button';
            const done = isAdded(from, pair.name);
            b.dataset.icon = done ? 'check' : 'plus';
            b.title = done ? `${pair.name} is a column` : `Add ${pair.name} as a column`;
            b.setAttribute('aria-label', b.title);
            b.disabled = done;
            b.addEventListener('click', event => {
                event.stopPropagation();
                if (isAdded(from, pair.name)) return;
                setAdded(state.added.concat({ from, name: pair.name }), true);
                if (state.order) tellLayout();
                if (typeof table.reveal === 'function') requestAnimationFrame(() => table.reveal(addedId({ from, name: pair.name })));
            });
            if (window.Icons && window.Icons.injectIcons) window.Icons.injectIcons(b);
            return b;
        }
        const pairs = (from, noun) => Object.assign({ noun, count: row => pairsOf(row, from).length, rows: row => pairsOf(row, from).map(h => ({ name: h.name, value: h.value })) },
            canAdd ? { action: (row, pair) => addButton(from, pair) } : {});
        /** The columns added: each named as its header or parameter; two alike from different places say which. */
        function addedColumns() {
            const names = state.added.map(c => String(c.name).toLowerCase());
            return state.added.map((c, i) => {
                const twice = names.indexOf(names[i]) !== names.lastIndexOf(names[i]);
                return { id: addedId(c), name: twice ? `${c.name} (${ADDED_FROM[c.from]})` : c.name, title: `A ${ADDED_FROM[c.from]}`, render: v => (v === null || v === undefined || v === '' ? '—' : String(v)) };
            });
        }

        function statusFilter() {
            const items = Object.keys(state.counts).sort().map(status => ({
                value: status, label: STATUS_LABEL[status] || status, count: state.counts[status],
                on: !state.statuses || state.statuses.includes(status)
            }));
            return items.length ? { label: 'Status', items } : undefined;
        }
        /**
         * The Status column as wide as its widest pill (Completed, Test failed…), whatever the rows are now: Review's are
         * all Ready and Planned, and the column cut "Completed" once the run's rows came (James, 2026-12-10: no change at
         * Execute). Measured once, in the table, where its pills are styled; nothing while the table isn't drawn.
         */
        function statusWidth() {
            if (state.statusWidth || !table.isConnected || !table.getClientRects().length) return state.statusWidth || 0;
            const probe = document.createElement('table');
            probe.className = 'data-table dbmn-table-grid dbmn-table-probe';   // (the grid's cells: its padding and font)
            probe.setAttribute('aria-hidden', 'true');
            probe.style.cssText = 'position:absolute;visibility:hidden;left:-9999px;top:0;width:auto;table-layout:auto';
            const row = probe.insertRow();
            Object.keys(STATUS_LABEL).forEach(status => { const td = row.insertCell(); td.append(badge(status)); });
            (table.querySelector(':scope > .dbmn-table-scroll') || table).append(probe);
            let most = 0;
            [...row.cells].forEach(td => { most = Math.max(most, Math.ceil(td.getBoundingClientRect().width)); });
            probe.remove();
            // (and room for its heading's filter arrow, as the table gives a heading)
            if (most > 0) state.statusWidth = most + 24;
            return state.statusWidth || 0;
        }
        function columns() {
            // (with columns added, those can be taken out again by their x; the table's own stay)
            const own = canAdd ? { removable: false } : {};
            return arrange(ownColumns().map(c => Object.assign({}, own, c)), addedColumns()).map(c => Object.assign({}, c, { cell: opensTransaction }));
        }
        /**
         * The columns in their order (James, 2026-12-10: a column added "always goes to the END of the table, and
         * re-ordering it does not save"). An added column starts straight after the list it came from (a request header
         * after Request headers…); once the person has moved columns, their order wins, and a column newer than that
         * order still starts after its list.
         */
        function arrange(own, added) {
            const list = own.slice();
            const last = {};
            added.forEach((column, i) => {
                const from = state.added[i].from;
                const after = last[from] || from;
                const at = list.findIndex(c => c.id === after);
                list.splice(at < 0 ? list.length : at + 1, 0, column);
                last[from] = column.id;
            });
            const order = state.order;
            if (!order || !order.length) return list;
            const known = list.filter(c => order.includes(c.id)).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
            list.forEach((column, i) => {
                if (order.includes(column.id)) return;
                // (new since the order was kept: after the column it follows by default)
                const before = i > 0 ? known.findIndex(c => c.id === list[i - 1].id) : -1;
                known.splice(before + 1, 0, column);
            });
            return known;
        }
        /** The table's layout as kept (order, set widths): told to the screen when a column is moved or resized. */
        const canKeepLayout = typeof o.layout === 'function';
        // (the widths the PERSON set, by a resize here or as kept: not every width the table holds as set. A run started
        //  from Run Batch has Review's drawn widths put on every column at Execute so nothing jumps (console.carryOn);
        //  read back from the table, those would be kept as if each had been set by hand)
        state.widths = {};
        function tellLayout(resized) {
            const l = table.layout || {};
            state.order = Array.isArray(l.order) ? l.order.slice() : null;
            if (resized && resized.id) {
                const width = Number(resized.width) || Number((l.widths || {})[resized.id]);
                if (width > 0) state.widths[resized.id] = Math.round(width);
            }
            // (a column taken out: its width goes with it)
            Object.keys(state.widths).forEach(id => { if (state.order && !state.order.includes(id)) delete state.widths[id]; });
            if (canKeepLayout) o.layout({ order: state.order || [], widths: Object.assign({}, state.widths) });
        }
        function setLayout(saved) {
            const l = saved && typeof saved === 'object' ? saved : {};
            state.order = Array.isArray(l.order) && l.order.length ? l.order.slice() : null;
            state.widths = {};
            Object.keys(l.widths || {}).forEach(id => { const w = Number(l.widths[id]); if (w > 0) state.widths[id] = Math.round(w); });
            setColumns();
            const now = table.layout || {};
            // (the widths go on through the table's own layout; its sort and its records' settings stay as they are)
            if (Object.keys(state.widths).length) table.layout = Object.assign({}, now, { widths: Object.assign({}, now.widths || {}, state.widths) });
            if (held) draw(); else table.reload();
        }
        function ownColumns() {
            return [
                { id: 'n', name: '#', render: v => pad(v) },
                { id: 'status', name: 'Status', render: (v, row) => badge(row && row.fixed && v === 'completed' ? 'fixed' : v), filter: statusFilter(), ...(statusWidth() ? { width: statusWidth() } : {}) },
                // (dobermann#75: a query's run has no HTTP code, no query parameters and no headers: those columns go)
                ...(state.sql ? [] : [{ id: 'http', name: 'HTTP', render: v => httpBadge(v) }]),
                // (#62: why it failed, filtered to errors on Requests rather than on the Error tab (James, 2026-12-15);
                //  Rule only once a response rule has flagged one of the run's requests)
                { id: 'reason', name: 'Reason', render: v => v || '' },
                ...(state.ruled ? [{ id: 'rule', name: 'Rule', render: v => v || '' }] : []),
                // (a request still running: its time so far, counting up until its answer lands; right-aligned like the
                //  finished times, numbers: a running row's value is still empty, so the table can't tell from it)
                { id: 'timeMs', name: 'Seconds', aliases: ['Time'], type: 'duration', numbers: true, render: (v, row) => (row && row.status === 'running' && row.sent && (v === null || v === undefined) ? running(row.sent) : time(v)) },
                { id: 'sent', name: 'Sent', render: v => sentAt(v) },
                ...(state.sql ? [] : [{ id: 'rowStart', name: 'Input rows', render: (v, row) => (v === null || v === undefined ? '—' : v === row.rowEnd ? String(v) : `${v}–${row.rowEnd}`) }]),
                { id: 'request', name: state.sql ? 'Query' : 'Request', render: v => body(v), sortable: false },
                ...(canAdd && !state.sql ? [{ id: 'query', name: 'Query parameters', sortable: false, nested: pairs('query', 'parameter'), render: v => (v && Object.keys(v).length ? undefined : '—') }] : []),
                { id: 'response', name: state.sql ? 'Rows' : 'Response', render: v => body(v, state.sql ? 'row' : 'item'), sortable: false },
                // (no headers yet, a Ready request's response: '—', not the empty list)
                ...(state.sql ? [] : [
                    { id: 'requestHeaders', name: 'Request headers', sortable: false, nested: pairs('requestHeaders', 'header'), render: v => (Array.isArray(v) && v.length ? undefined : '—') },
                    { id: 'responseHeaders', name: 'Response headers', sortable: false, nested: pairs('responseHeaders', 'header'), render: v => (Array.isArray(v) && v.length ? undefined : '—') }
                ]),
                { id: 'reprocessCount', name: 'Reprocessed', render: v => (v ? String(v) : '') }
            ];
        }

        const table = document.createElement('dbmn-table');
        table.id = o.id || 'requests-table';
        table.className = 'requests-table';
        table.setAttribute('label', o.label);
        table.setAttribute('searchable', '');
        // (a row that opens: the pointer on all of it; a Planned one opens nothing)
        table.rowClass = row => (row && row.planned ? 'is-planned' : 'opens-transaction');
        // (the box's ★, where the screen keeps the list: James, 2026-11-25, "saved searches" on Requests as the data tabs have)
        if (typeof o.savedSearches === 'function') {
            table.setAttribute('saved-searches', '');
            table.addEventListener('dbmn-saved-change', event => o.savedSearches((event.detail && event.detail.searches) || []));
        }
        if (canAdd) {
            table.setAttribute('removable', '');
            // (an added column's x: off the list, and the screen told)
            table.addEventListener('dbmn-table-layout', event => {
                const d = event.detail || {};
                if (d.change === 'moved' || d.change === 'resized') { tellLayout(d.change === 'resized' ? d : null); return; }
                if (d.change !== 'removed') return;
                const gone = new Set([d.id].concat(d.ids || []));
                const left = state.added.filter(c => !gone.has(addedId(c)));
                if (left.length !== state.added.length) { setAdded(left, true); if (state.order) tellLayout(); }
            });
        }
        container.appendChild(table);
        if (o.views) viewsButton();
        table.rowKey = row => row.id;
        // (a Status filter, or a standard View, that leaves none: said so, not "yet")
        table.emptyText = ({ searched }) => (searched ? 'No requests match the search.' : state.statuses ? 'No requests with that status.' : 'No requests yet.');
        setColumns();
        const held = o.held && typeof o.held.of === 'function' ? o.held : null;
        if (held) {
            table.rows = [];
            // (what the search reads of the cells that draw a piece: the whole of what was sent and came back, as text)
            table.searchFields = [
                { id: 'request', name: 'Request', get: row => (row.requestText !== null && row.requestText !== undefined ? row.requestText : row.request ? row.request.preview : '') },
                { id: 'response', name: 'Response', get: row => { const from = held.of(row); return from && typeof held.text === 'function' ? held.text(from) : (row.response ? row.response.preview : ''); } },
                { id: 'requestHeaders', name: 'Request headers', get: row => (row.requestHeaders || []).map(h => `${h.name}: ${h.value}`).join('\n') },
                { id: 'responseHeaders', name: 'Response headers', get: row => (row.responseHeaders || []).map(h => `${h.name}: ${h.value}`).join('\n') },
                { id: 'timeMs', name: 'Time', get: row => lasted(row.timeMs) },
                { id: 'rowStart', name: 'Input rows', get: row => (row.rowStart === null || row.rowStart === undefined ? '' : `${row.rowStart}–${row.rowEnd}`) }
            ];
        } else table.source = { total: 0, page: (offset, limit, opt) => askPage(offset, limit, opt) };
        /** The Status filter set: from its heading's menu, or by the screen (a standard View). Null: every status. */
        function setStatuses(values) {
            state.statuses = Array.isArray(values) ? values.slice() : null;
            setColumns();
            // (the Status menu, still open, says what is now shown: its ticks and its one Only. Its columns given again
            //  draw the table, not the open menu. James, 2026-12-19: "this radio button's not working")
            if (typeof table.redrawHeads === 'function') table.redrawHeads();
            if (held) draw(); else table.reload();
            if (typeof o.statuses === 'function') o.statuses(state.statuses);
        }

        /**
         * Views (`views: true`): standard ones only, none made or edited here (James, 2026-12-10: "just standard views
         * and not editable views is probably best"). Each is a set of columns (STANDARD_VIEWS). First in the search line,
         * where every other tab has its Views (James, 2026-12-08), and on Review as on the Console, so the box starts
         * in the same place on both and nothing moves as Execute hands the table over (James, 2026-12-10).
         */
        /** The view picked: its columns shown, the others hidden (every other column, and one added by hand, stays). */
        function applyView() {
            const view = STANDARD_VIEWS.find(v => v.id === state.view) || STANDARD_VIEWS[0];
            const own = ownColumns().map(c => c.id);
            const hidden = view.show ? own.filter(id => !view.show.includes(id)) : [];
            table.layout = Object.assign({}, table.layout || {}, { hidden });
            const label = table.querySelector('.requests-views .requests-view-name');
            if (label) label.textContent = view.label;
        }
        /** The columns drawn again (a filter, a column added): the view picked still holds. */
        function setColumns() {
            table.columns = columns();
            if (state.view && state.view !== 'all') applyView();
        }
        function viewsButton() {
            const tools = table.querySelector(':scope > .dbmn-table-tools');
            if (!tools || tools.querySelector('.requests-views')) return;
            const holder = document.createElement('div');
            holder.className = 'view-selector requests-views';
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'view-path-button';
            button.id = 'requests-view-btn';
            button.title = 'Which columns show';
            button.setAttribute('aria-haspopup', 'listbox');
            const name = document.createElement('span');
            name.className = 'requests-view-name';
            name.textContent = STANDARD_VIEWS[0].label;
            const caret = document.createElement('span');
            caret.className = 'inline-icon';
            caret.dataset.icon = 'chevron-down';
            button.append(name, ' ', caret);
            // (the list drawn as the data tabs' Views list is: each view's name and what it shows)
            const list = document.createElement('div');
            list.className = 'root-dropdown hidden requests-views-list';
            list.setAttribute('role', 'listbox');
            const close = () => { list.classList.add('hidden'); document.removeEventListener('mousedown', outside, true); };
            const outside = e => { if (!holder.contains(e.target)) close(); };
            const draw = () => {
                const rows = document.createElement('div');
                rows.className = 'root-path-list';
                STANDARD_VIEWS.forEach(v => {
                    const item = document.createElement('div');
                    item.className = 'root-path-item' + ((state.view || 'all') === v.id ? ' current' : '');
                    item.setAttribute('role', 'option');
                    item.dataset.view = v.id;
                    item.tabIndex = 0;
                    const info = document.createElement('div');
                    info.className = 'path-info';
                    const title = document.createElement('div');
                    title.className = 'path-name';
                    title.textContent = v.label;
                    const about = document.createElement('div');
                    about.className = 'path-description';
                    about.textContent = v.about;
                    info.append(title, about);
                    item.append(info);
                    const pick = () => { state.view = v.id; applyView(); close(); button.focus(); };
                    item.addEventListener('click', pick);
                    item.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
                    rows.append(item);
                });
                list.replaceChildren(rows);
            };
            button.addEventListener('click', () => {
                if (!list.classList.contains('hidden')) { close(); return; }
                draw();
                const at = button.getBoundingClientRect();
                list.style.setProperty('--views-dropdown-top', `${Math.round(at.bottom + 4)}px`);
                list.style.setProperty('--views-dropdown-left', `${Math.round(at.left)}px`);
                list.classList.remove('hidden');
                document.addEventListener('mousedown', outside, true);
                const first = list.querySelector('.root-path-item.current') || list.querySelector('.root-path-item');
                if (first) first.focus();
            });
            list.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); close(); button.focus(); } });
            holder.append(button, list);
            tools.prepend(holder);
            if (window.Icons && window.Icons.injectIcons) window.Icons.injectIcons(holder);
        }
        table.addEventListener('dbmn-table-filter', event => {
            if (!event.detail || event.detail.id !== 'status') return;
            setStatuses(event.detail.values);
        });
        table.addEventListener('dbmn-table-row', event => onRowClick(event.detail));
        table.addEventListener('dbmn-table-row-menu', event => { event.preventDefault(); onRowMenu(event.detail); });

        function askPage(offset, limit, opt) {
            return new Promise(resolve => {
                const seq = ++state.seq;
                state.waiting.set(seq, { resolve, offset });
                const shownColumns = (Array.isArray(table.columns) ? table.columns : columns()).map(c => ({ id: c.id, name: c.name, hidden: !!c.hidden }));
                post({ type: 'console.requests.page', seq, offset, limit, search: (opt && opt.search) || '', sort: (opt && opt.sort) || null, columns: shownColumns, statuses: state.statuses });
            });
        }
        /** #62: a request a response rule flagged has come: the Rule column from now on. */
        /** dobermann#75: a query's run: its own columns from now on. */
        function noteSql(rows) {
            if (state.sql || !rows.length || !rows.every(r => r && String(r.method || '').toUpperCase() === 'SQL')) return;
            state.sql = true;
            setTimeout(() => { setColumns(); }, 0);
        }
        function noteRules(rows) {
            if (state.ruled || !rows.some(r => r && r.rule)) return;
            state.ruled = true;
            // (after the rows in hand are given to the table: not in the middle of its read)
            setTimeout(() => { setColumns(); }, 0);
        }
        function onRows(message) {
            const asked = state.waiting.get(message.seq);
            if (!asked) return;
            state.waiting.delete(message.seq);
            const rows = Array.isArray(message.rows) ? message.rows : [];
            if (asked.offset === 0) state.at.clear();
            rows.forEach((row, i) => state.at.set(asked.offset + i, row));
            state.total = message.total || 0;
            noteRules(rows);
            noteSql(rows);
            if (message.error && window.DbmnToast) window.DbmnToast.warn(message.error);
            asked.resolve({ rows, total: message.total || 0, of: message.of || 0 });
        }

        /* ── The run held in the page (`held`) ── */

        /** Every request's record, in order (its place is n - 1); and each one's row as drawn, kept while nothing in it changed. */
        state.list = [];
        state.made = new Map();
        state.asking = false;
        state.askAgain = false;
        /** The records, from the host: all of them the first time, then the ones that changed. */
        function askRecords() {
            if (state.asking) { state.askAgain = true; return; }
            state.asking = true;
            const seq = ++state.seq;
            state.waiting.set(seq, { records: true });
            post({ type: 'console.requests.records', seq, since: state.list.length > 0 });
        }
        function onRecords(message) {
            const asked = state.waiting.get(message.seq);
            if (!asked) return;
            state.waiting.delete(message.seq);
            state.asking = false;
            if (message.error && window.DbmnToast) window.DbmnToast.warn(message.error);
            const rows = Array.isArray(message.rows) ? message.rows : [];
            if (message.full) state.list = rows.slice();
            else rows.forEach(r => { if (r && r.n > 0) state.list[r.n - 1] = r; });
            if (typeof message.total === 'number' && state.list.length > message.total) state.list.length = message.total;
            noteRules(rows);
            noteSql(rows);
            // (the counts come with the host's own word, counts and changed; these only when none have come yet)
            if (message.counts && !Object.keys(state.counts).length) setCounts({ total: message.total, counts: message.counts });
            if (state.askAgain) { state.askAgain = false; askRecords(); }
            if (!(state.tx && state.tx.isConnected)) draw();
            else state.staleBehind = true;
        }
        /** A request's row: its record and what the page holds of its response; the same object while neither changed. */
        function rowOf(record) {
            const from = held.of(record);
            const had = state.made.get(record.id);
            if (had && had.record === record && had.from === from) return had.row;
            const row = Object.assign({}, record);
            if (from) {
                const got = held.summary(from) || {};
                row.response = got.response || null;
                row.responseHeaders = got.responseHeaders || [];
                for (const h of row.responseHeaders) row[`response header: ${String(h.name).toLowerCase()}`] = h.value;
            }
            for (const c of state.added) row[addedId(c)] = valueOf(row, c.from, c.name);
            state.made.set(record.id, { record, from, row });
            return row;
        }
        /** The table given every row the Status filter keeps: the ones unchanged are the same objects, so nothing on screen is drawn again for them. */
        function draw() {
            if (!held) return;
            const only = state.statuses ? new Set(state.statuses) : null;
            const rows = [];
            for (const record of state.list) {
                if (!record || (only && !only.has(record.status))) continue;
                rows.push(rowOf(record));
            }
            // (Review's plan, handed over at Execute: the requests not made yet, Planned, where they will be)
            if (state.plan) {
                const made = new Set(state.list.map(r => r && r.n));
                for (let n = 1; n <= state.plan.total; n++) {
                    if (made.has(n)) continue;
                    const row = plannedRow(n);
                    if (!only || only.has(row.status)) rows.push(row);
                }
            }
            // (nothing changed: the table isn't given its rows again at all)
            const had = table.rows;
            if (had.length === rows.length && rows.every((row, i) => row === had[i])) return;
            table.setRows(rows, { kept: true });
        }
        /** A request of Review's plan not made yet: as Review listed it (planned-batch-requests.ts), the same object each draw. */
        function plannedRow(n) {
            let row = state.planRows.get(n);
            if (row) return row;
            const range = state.plan.ranges[n - 1] || [null, null];
            // (Review's samples, built there, were Ready: they stay Ready until the run makes them)
            row = { id: `plan-${n}`, n, status: n <= state.plan.ready ? 'ready' : 'planned', http: null, httpText: null, timeMs: null, sent: null, rowStart: range[0], rowEnd: range[1],
                request: { preview: 'Built when the batch runs', items: null, bytes: null, later: true }, response: null,
                requestHeaders: [], responseHeaders: [], reason: null, rule: null, ruleOn: null, reprocessCount: 0, hasLogs: false, planned: true };
            state.planRows.set(n, row);
            return row;
        }
        /** Review's plan given (requests-tab.js, from the hand-over): its rows until the run makes them; null: none. */
        function setPlan(plan) {
            const ok = plan && Number(plan.total) > 0 && Array.isArray(plan.ranges);
            state.plan = ok ? { total: Number(plan.total), ranges: plan.ranges, ready: Math.max(0, Number(plan.ready) || 0) } : null;
            state.planRows = new Map();
            if (state.lastCounts) setCounts(state.lastCounts);
            draw();
        }
        /** The page's responses changed (results landed): drawn again, at most twice a second, while on screen. */
        let redrawTimer = null;
        function responsesChanged() {
            if (!held || redrawTimer || !state.shown) return;
            redrawTimer = setTimeout(() => { redrawTimer = null; if (!(state.tx && state.tx.isConnected)) draw(); }, 500);
        }

        /** Which column a click was in (every cell names its column). */
        function cellOf(event) {
            const td = event && event.target && event.target.closest ? event.target.closest('td') : null;
            if (!td) return '';
            if (td.dataset.col) return td.dataset.col;
            const order = table.layout && Array.isArray(table.layout.order) ? table.layout.order : [];
            const tds = Array.from(td.parentElement ? td.parentElement.children : []).filter(c => c.tagName === 'TD');
            return order[tds.indexOf(td)] || '';
        }
        function indexOf(row) {
            if (held) return table.shown.findIndex(r => r && r.id === row.id);
            for (const [i, r] of state.at) if (r && r.id === row.id) return i;
            return -1;
        }
        function onRowClick(detail) {
            // (a Planned row of Review's plan: nothing made yet to open; it opens once it is a request)
            if (!detail || !detail.row || detail.row.planned) return;
            openTransaction(detail.row, detail.index ?? indexOf(detail.row), undefined, PANES[cellOf(detail.event)] || null);
        }
        function onRowMenu(detail) {
            if (!detail || !detail.row || detail.row.planned || !window.DbmnContextMenu) return;
            const row = detail.row;
            const items = [{ id: 'open', label: 'View full transaction', icon: 'maximize-2' }];
            if (o.logs) items.push({ id: 'logs', label: 'View logs', icon: 'scroll-text', disabled: !row.hasLogs });
            if (o.reprocess && o.canReprocess(row)) items.push({ separator: true }, { id: 'reprocess', label: 'Reprocess', icon: 'rotate-ccw' });
            window.DbmnContextMenu.show(detail.event, items, id => {
                if (id === 'open') openTransaction(row, detail.index ?? indexOf(row));
                else if (id === 'logs') o.logs(row);
                else if (id === 'reprocess') o.reprocess(row);
            });
        }

        function detailOf(id) {
            return new Promise(resolve => {
                const seq = ++state.seq;
                state.details.set(seq, resolve);
                post({ type: 'console.requests.detail', seq, id });
            });
        }
        function windowFor() {
            if (state.tx && state.tx.isConnected) return state.tx;
            const tx = document.createElement('dbmn-transaction');
            tx.setAttribute('window', '');
            // (in the app's one modal: DbmnModal, headerless; its ✕, Esc and a click outside all close it there)
            tx.addEventListener('dbmn-transaction-close', () => { if (window.DbmnModal && window.DbmnModal.requestDismiss) window.DbmnModal.requestDismiss(); else { tx.remove(); state.tx = null; } });
            tx.addEventListener('dbmn-transaction-move', event => move(event.detail && event.detail.by));
            // (the request the window holds: one opened from another tab has no place in the table, -1)
            tx.addEventListener('dbmn-transaction-logs', () => { const r = state.txRow || rowAtPlace(state.txIndex); if (r && o.logs) o.logs(r); });
            // (#62: "Create a rule for <key>…" in the response pane: the screen's to make)
            tx.ruleMenu = typeof o.createRule === 'function';
            // (#62: the keys the endpoint's rules read, marked in the response; a click on one shows the rules)
            if (typeof o.ruleMarks === 'function') tx.ruleMarks = o.ruleMarks;
            tx.addEventListener('dbmn-transaction-rules', () => { if (o.openRules) o.openRules(); });
            tx.addEventListener('dbmn-transaction-create-rule', event => { const r = state.txRow || rowAtPlace(state.txIndex); if (r && o.createRule) o.createRule(r, event.detail || {}); });
            tx.addEventListener('dbmn-transaction-reprocess', () => { const r = state.txRow || rowAtPlace(state.txIndex); if (r && o.reprocess) { o.reprocess(r); awaitNewSend(); } });
            // (James, 2026-12-19: Split on one request, and its JSON edited and sent again)
            tx.addEventListener('dbmn-transaction-split', () => { const r = state.txRow || rowAtPlace(state.txIndex); if (r && o.split) o.split(r); });
            // (a new version: its body and its Details, sent; Get new token: the environment's sign-in)
            tx.addEventListener('dbmn-transaction-resend', event => { const r = state.txRow || rowAtPlace(state.txIndex); if (r && o.reprocess && event.detail) { o.reprocess(r, event.detail.body, event.detail.details); awaitNewSend(); } });
            tx.addEventListener('dbmn-transaction-token', () => { const r = state.txRow || rowAtPlace(state.txIndex); if (r && o.token) o.token(r); });
            // (the page's code editor in the panes, when it has one: folding and find, as Raw's card did; plain text
            //  until it has loaded, then drawn again in it)
            if (o.editor) tx.editor = o.editor;
            if (typeof o.whenEditorReady === 'function') o.whenEditorReady(() => { if (state.tx === tx && tx.refreshEditors) tx.refreshEditors(); });
            state.tx = tx;
            if (window.DbmnModal && window.DbmnModal.show) {
                Promise.resolve(window.DbmnModal.show({ title: 'Transaction', headerless: true, body: tx, size: 'transaction', actions: [], dismissible: true }))
                    .finally(() => { if (state.tx === tx) state.tx = null; tx.remove(); caughtUp(); });
            } else document.body.appendChild(tx);
            // (focused, so Esc and ↑ ↓ work at once: its keys are its own)
            setTimeout(() => tx.focus(), 0);
            return tx;
        }
        /** The row at this place in the table's order: held, the table's own; else the pages asked for. */
        function rowAtPlace(i) { return held ? table.shown[i] : state.at.get(i); }
        /** How many rows the table shows (↑ ↓ stop at the ends). */
        function placesShown() { return held ? table.shown.length : state.total; }
        /** A request still to settle: not finished, or its response not read yet. */
        const SETTLED = new Set(['completed', 'fixed', 'error', 'warning', 'cancelled', 'split', 'ready', 'planned']);
        /** The run moved on while a window was open: the table behind it, once, now it has closed. */
        function caughtUp() {
            if (!state.staleBehind) return;
            state.staleBehind = false;
            if (state.shown) { if (held) draw(); else table.reload({ keep: true, total: state.total }); }
        }
        /**
         * `given`: its detail already asked (a refresh of the open request): the window drawn once, from the row and the
         * detail together, and only when what it shows has changed. James, 2026-11-25: "a running batch shouldn't
         * interrupt the modal. We shouldn't be refreshing anything".
         */
        async function openTransaction(row, index, given, pane) {
            const tx = windowFor();
            const same = !!given && !!state.txRow && state.txRow.id === row.id;
            // (the pane the click was on, marked; another request, by ↑ ↓ or a click: none unless named. A refresh keeps it)
            if (!same && typeof tx.markPane === 'function') tx.markPane(pane || null);
            state.txIndex = index;
            state.txRow = row;
            state.txSettled = false;
            const base = {
                // (Sent as the table shows it: the window shows what it is given)
                id: row.id, n: row.n, status: row.status, http: row.http, httpText: row.httpText, timeMs: row.timeMs, sent: row.sent ? sentAt(row.sent) : null,
                rowStart: row.rowStart, rowEnd: row.rowEnd, reason: row.reason, rule: row.rule || null, ruleOn: row.ruleOn || null,
                method: row.method, url: row.url, query: Object.entries(row.query || {}).map(([name, value]) => ({ name, value })),
                requestHeaders: row.requestHeaders || [], responseHeaders: row.response ? row.responseHeaders : null,
                contentType: row.response ? row.response.contentType : undefined,
                reprocess: !!o.reprocess && o.canReprocess(row), logs: !!o.logs && !!row.hasLogs, fixed: !!row.fixed,
                previous: index > 0, next: index >= 0 && index < placesShown() - 1
            };
            // (the window opens at once from the row; the bodies follow. A refresh: both at once)
            if (!same) tx.transaction = base;
            const pageInput = !same && typeof o.input === 'function' ? o.input(row) : null;
            if (pageInput) tx.input = pageInput;
            const detail = given || await detailOf(row.id);
            if (!detail || state.txRow !== row || state.tx !== tx) return;
            // (neither the page nor the detail has rows for it, a page of a Fetch All: the window is told there are none,
            // so it stops keeping the Input pane's place and shows no "No rows.")
            if (!same && !pageInput) tx.input = detail.input || { columns: [], rows: [] };
            const full = Object.assign({}, base, {
                requestHeaders: detail.requestHeaders, responseHeaders: row.response || detail.responseBody !== null ? detail.responseHeaders : null,
                requestBody: detail.requestBody, responseBody: detail.responseBody === null ? undefined : detail.responseBody,
                // (each send, v1 first; Split when its body holds several records; Edit where Reprocess is)
                versions: detail.versions || null,
                split: base.reprocess && !!detail.splittable && !!o.split && (typeof o.canSplit !== 'function' || o.canSplit(row)),
                // (a GET has no body to edit, but its Details: a new version of it too)
                edit: base.reprocess
            });
            // (drawn again only when the request shows something new: its status, figures or bodies)
            // (compared with what this window was last given: the component's own copy of it is not the same text)
            const drawn = JSON.stringify(full);
            if (!same || drawn !== state.txDrawn) { tx.transaction = full; state.txDrawn = drawn; }
            // (Ready rows are Review's, never sent from there: settled as they are)
            state.txSettled = row.status === 'ready' || row.status === 'planned' || (SETTLED.has(row.status) && detail.responseBody !== null);
            // (sent again: not settled on the send before it, which the host may still answer with before it has
            //  reset the request; only once it is something else, a new status or a new send)
            if (state.txAwait) {
                if (state.txAwait.id === row.id && state.txAwait.key === sendKey(row)) state.txSettled = false;
                else state.txAwait = null;
            }
            // A finished request whose response isn't in yet (written a moment after it ends): asked again by
            // itself, sooner then slower, for up to ~20 s, as no more word of the run may come
            clearTimeout(state.txRetry);
            if (!state.txSettled && SETTLED.has(row.status) && detail.responseBody === null) {
                const tries = state.txTries = (state.txRowId === row.id ? (state.txTries || 0) : 0) + 1;
                state.txRowId = row.id;
                if (tries <= 6) state.txRetry = setTimeout(() => { refreshing = 0; refreshOpen(); }, Math.min(8000, 500 * 2 ** (tries - 1)));
            } else {
                state.txTries = 0;
            }
        }
        /**
         * The run moved on while a window is open on a request still to settle (a single run's window opens as it
         * starts, before its response is written): that request asked again BY ITS ID (its row now comes with its
         * detail), and its window drawn from it, what it shows kept. Never by its place in the table: the run re-orders
         * and re-pages rows, and the window jumped to whatever request was in that place (James, 2026-11-25: "I had like
         * transaction 300 and something open … then it opened up transaction 10"). At most once a second.
         */
        let refreshing = 0;
        /** The open request was sent again: followed until it settles once more (its new send, its versions). */
        function awaitNewSend() {
            const r = state.txRow;
            state.txAwait = r ? { id: r.id, key: sendKey(r) } : null;
            state.txSettled = false; state.txTries = 0; refreshing = 0; refreshOpen();
        }
        /** What tells one send of a request from the next: its status and how many times it was sent. */
        function sendKey(r) { return `${r.status}|${r.reprocessCount || 0}`; }
        async function refreshOpen() {
            if (!state.tx || !document.body.contains(state.tx) || state.txSettled || !state.txRow) return;
            const now = Date.now();
            if (now - refreshing < 1000) return;
            refreshing = now;
            const asked = state.txRow;
            const detail = await detailOf(asked.id);
            if (!detail || state.txRow !== asked || !state.tx) return;
            const row = detail.row && detail.row.id === asked.id ? detail.row : asked;
            // (its place for ↑ ↓: where the table holds it now, if it does)
            const at = state.txIndex >= 0 ? indexOf(row) : -1;
            await openTransaction(row, at >= 0 ? at : state.txIndex, detail);
        }
        async function move(by) {
            const next = state.txIndex + (by > 0 ? 1 : -1);
            if (next < 0 || next >= placesShown()) return;
            let row = rowAtPlace(next);
            if (!row && !held) row = (await askPage(next, 1, { search: (table.search || '').trim(), sort: null })).rows[0];
            if (row) openTransaction(row, next);
        }

        function setCounts(message) {
            state.lastCounts = message;
            state.total = message.total || 0;
            state.counts = Object.assign({}, message.counts || {});
            // (with Review's plan: every request of it counted, the ones not made yet as Planned)
            if (state.plan && state.total < state.plan.total) {
                const made = new Set(state.list.map(r => r && r.n));
                let ready = 0;
                for (let n = 1; n <= Math.min(state.plan.ready, state.plan.total); n++) if (!made.has(n)) ready++;
                const left = state.plan.total - state.total;
                if (Math.min(ready, left)) state.counts.ready = (state.counts.ready || 0) + Math.min(ready, left);
                if (left - Math.min(ready, left) > 0) state.counts.planned = (state.counts.planned || 0) + left - Math.min(ready, left);
                state.total = state.plan.total;
            }
            if (typeof o.counts === 'function') o.counts({ total: state.total, counts: state.counts });
            // (the Status filter's counts. The heading row is drawn again only when what it shows changed (the statuses, a
            //  filter on or off) or its menu is open, to show the new counts: a live run sends counts up to four times a
            //  second, and a click on a heading whose press and release straddled a redraw was lost. 2026-11-26)
            const status = (table.columns || []).find(c => c.id === 'status');
            if (!status) return;
            status.filter = statusFilter();
            const shows = JSON.stringify((status.filter ? status.filter.items : []).map(i => [i.value, i.on]));
            const menuOpen = !!document.querySelector('.dbmn-filter-menu');
            if (shows !== state.headShows || menuOpen) { state.headShows = shows; table.redrawHeads(); }
        }

        window.addEventListener('message', event => {
            const message = event.data || {};
            switch (message.type) {
                case 'console.requests.rows': onRows(message); break;
                case 'console.requests.records': onRecords(message); break;
                case 'console.requests.detail': {
                    const resolve = state.details.get(message.seq);
                    if (resolve) { state.details.delete(message.seq); resolve(message.detail || null); }
                    break;
                }
                case 'console.requests.counts': setCounts(message); refreshOpen(); break;
                case 'console.requests.changed':
                    setCounts(message);
                    // (a window open over the table: the table waits until it closes, and only the open request is
                    //  followed; nothing behind the window is drawn again while it is up)
                    if (held) { if (state.shown) askRecords(); else state.recordsStale = true; }
                    else if (state.tx && state.tx.isConnected) state.staleBehind = true;
                    else if (state.shown) table.reload({ keep: true, total: message.total });
                    refreshOpen();
                    break;
                default: break;
            }
        });

        return {
            table, state,
            get addedColumns() { return state.added.slice(); },
            set addedColumns(list) { setAdded(list, false); },
            /** The table's layout as the screen keeps it: { order: [column ids], widths: { id: px } }. */
            get layout() { const l = table.layout || {}; return { order: (l.order || []).slice(), widths: Object.assign({}, state.widths) }; },
            set layout(saved) { setLayout(saved); },
            get statuses() { return state.statuses; },
            set statuses(values) { setStatuses(values); },
            set planned(plan) { setPlan(plan); },
            get savedSearches() { return table.savedSearches; },
            set savedSearches(list) { table.savedSearches = list; },
            shown(on) {
                const value = !!on;
                if (state.shown === value) return;
                state.shown = value;
                post({ type: 'console.requests.shown', shown: value });
                // (held: the records the first time it is seen, or what was missed while it was not; drawn from memory meanwhile)
                if (held && value) {
                    if (!state.list.length || state.recordsStale) { state.recordsStale = false; askRecords(); }
                    draw();
                }
            },
            /** The request at this place in its window. `still`: asked once it has come, whether it is still wanted. */
            open(index, still) {
                if (held) { const row = table.shown[index]; if (row) openTransaction(row, index); return Promise.resolve(); }
                return askPage(index, 1, {}).then(got => { if (got.rows[0] && (!still || still())) openTransaction(got.rows[0], index); });
            },
            /** The page's responses changed (held): the rows drawn again from them. */
            responsesChanged,
            /** A row the page already holds (seen on another tab), in the window: its bodies from the host; no ↑ ↓. */
            openRow(row) { return openTransaction(row, -1); },
            /**
             * A live result for the request the window holds (sent again): followed from the host's record of it, its
             * number, place, versions and Fixed kept (a row made from the result alone had none of them). False: the
             * window holds another request, or none. `fallback`: the host's record still the send before it (written a
             * moment behind the result), so the window drawn from the result itself, as before versions were kept.
             */
            follow(id, fallback) {
                if (!state.tx || !state.tx.isConnected || !state.txRow || state.txRow.id !== id) return false;
                if (!state.txAwait || state.txAwait.id !== id) state.txAwait = { id, key: sendKey(state.txRow) };
                state.txSettled = false; state.txTries = 0; refreshing = 0;
                Promise.resolve(refreshOpen()).then(() => {
                    if (state.txAwait && state.txAwait.id === id && typeof fallback === 'function') { state.txAwait = null; fallback(); }
                });
                return true;
            },
            reload() { if (held) askRecords(); else table.reload(); }
        };
    }

    window.DbmnRequests = { mount, STATUS_LABEL };
})();
