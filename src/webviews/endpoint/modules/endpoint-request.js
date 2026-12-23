// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The endpoint editor's request (James, 2026-12-23: the endpoint editor on the design system, laid out as Postman
 * lays a request out): one tab each for the query parameters, the headers, the body and the rules
 * (<dbmn-choices>), and the two tables people type in, the query parameters and the endpoint's own headers
 * (<dbmn-table editable>, a row a name and a value, a tick turning it on or off). The environment's headers lead the
 * headers table (James, 2026-12-24: one table), marked "env", never deleted or renamed here; typing a new value in
 * one adds the endpoint a header of that name, which the run sends in its place (the endpoint's wins), and the
 * environment's row is struck through while it is replaced.
 *
 *   EndpointRequest.init({ changed })        // changed(): a row was typed, added, deleted, ticked or pasted
 *   EndpointRequest.set('query', [{ name, value, on }])     // the rows, as loaded ('query' | 'headers')
 *   EndpointRequest.add('headers', name, value, on)        // one row more (a pasted header)
 *   EndpointRequest.collect('query')  → { name: { value, enabled } }   rows with a name, as an endpoint keeps them
 *   EndpointRequest.list('headers')   → [{ name, value, on }]          the same, in order
 *   EndpointRequest.rowCount('headers')                                 every row, a nameless one too
 *   EndpointRequest.setEnvHeaders([{ name, value, title }])            the environment's, first in the headers table
 *   EndpointRequest.tabs({ method, sql, saved })                        which tabs there are, and their counts
 *   EndpointRequest.show('body')  ·  EndpointRequest.current()
 *
 * It draws and reports; what an endpoint is and keeps stays in endpoint.js and the host.
 */
(function () {
    'use strict';

    const $ = id => document.getElementById(id);
    const TABLES = { query: 'queryParamsTable', headers: 'headersTable' };
    const PANES = { query: 'queryParamsSection', headers: 'headersSection', body: 'bodySection', rules: 'rulesSection' };
    const NOUN = { query: 'query parameter', headers: 'header' };

    let changed = () => {};
    let picked = null;          // the tab the user picked (kept while it is there)
    let shown = null;
    let lastMethod = null;
    let state = { method: 'GET', sql: false, saved: false };

    const isOn = row => !(row.on === false || /^(false|no|0)$/i.test(String(row.on == null ? 'true' : row.on).trim()));
    const text = v => (v == null ? '' : String(v));

    /** A {{variable}} in a name or value: coloured as in the path and the body. */
    function withVariables(value) {
        const span = document.createElement('span');
        const s = text(value);
        let at = 0;
        s.replace(/\{\{[^{}]*\}\}/g, (m, i) => {
            if (i > at) span.append(document.createTextNode(s.slice(at, i)));
            const v = document.createElement('span');
            v.className = 'ep-var';
            v.textContent = m;
            span.append(v);
            at = i + m.length;
            return m;
        });
        if (at < s.length) span.append(document.createTextNode(s.slice(at)));
        return span;
    }

    function tick(row) {
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.className = 'ep-tick';
        box.tabIndex = -1;
        box.checked = isOn(row);
        box.setAttribute('aria-label', isOn(row) ? 'On: sent' : 'Off: not sent');
        return box;
    }

    const own = row => !row.env;
    const sameName = (a, b) => text(a).trim().toLowerCase() === text(b).trim().toLowerCase();
    /** An environment's header this endpoint sends one of its own in place of (an on row of the same name). */
    const replaced = row => row.env && table('headers').rows.some(r => own(r) && isOn(r) && sameName(r.name, row.name));
    const envTitle = row => (replaced(row) ? "Replaced by this endpoint's header of the same name" : row.title || 'From the environment: type a new value to replace it for this endpoint');
    const replacing = row => own(row) && isOn(row) && text(row.name).trim() && envRows().some(r => sameName(r.name, row.name));

    /** On a replaced environment row, where its tick would be: one click takes this endpoint's header of that name
     *  away, and the environment's is sent again (James, 2026-12-24). */
    function undoReplace(row) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ep-undo-replace';
        b.title = "Use the environment's value: remove this endpoint's " + text(row.name);
        b.setAttribute('aria-label', b.title);
        if (window.Icons) window.Icons.setIcon(b, 'undo-2'); else b.textContent = '↶';
        // (on the press, as the table's bin: a click would land after the rows are drawn again)
        b.addEventListener('mousedown', e => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            const t = table('headers');
            t.rows = t.rows.filter(r => !(own(r) && sameName(r.name, row.name)));
            refresh();
            changed();
        });
        return b;
    }

    function columns(kind) {
        const titled = (td, _v, row) => {
            if (row.env) td.title = envTitle(row);
            else if (kind === 'headers' && replacing(row)) td.title = "Sent in place of the environment's " + text(row.name);
        };
        return [
            { id: 'on', name: ' ', width: 40, pinned: true, editor: { type: 'checkbox' }, editable: own, render: (_v, row) => (row.env ? (replaced(row) ? undoReplace(row) : '') : tick(row)), className: 'ep-tick-cell', head: th => { th.title = `A tick sends the ${NOUN[kind]}`; } },
            { id: 'name', name: kind === 'headers' ? 'Header' : 'Parameter', editable: own, cell: titled, render: v => withVariables(v) },
            { id: 'value', name: 'Value', cell: titled, render: v => withVariables(v) }
        ];
    }

    const table = kind => $(TABLES[kind]);
    const envRows = () => (table('headers') ? table('headers').rows.filter(r => r.env) : []);
    const ownRows = kind => (table(kind) ? table(kind).rows.filter(own) : []);
    const blank = () => ({ on: true, name: '', value: '' });

    /** Pairs from pasted text: tab between name and value (a spreadsheet), `Name: value` lines (a header copied
     *  from a browser or Postman's bulk edit), `name=value` lines or `?a=1&b=2` (a query string). Null when it is
     *  one plain value, which goes in the cell as typed. */
    function pairsFrom(kind, raw) {
        const s = String(raw || '').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
        if (!s) return null;
        let lines = s.split('\n');
        if (/\t/.test(s)) return lines.map(l => { const [n, ...v] = l.split('\t'); return [n.trim(), v.join('\t').trim()]; });
        if (kind === 'query' && lines.length === 1 && /[?&]/.test(s) && /=/.test(s)) {
            lines = s.replace(/^[^?]*\?/, '').split('&').filter(Boolean);
            return lines.map(part => { const i = part.indexOf('='); return i < 0 ? [part, ''] : [part.slice(0, i), part.slice(i + 1)]; });
        }
        const sep = kind === 'headers' ? ':' : '=';
        if (lines.every(l => !l.trim() || l.indexOf(sep) > 0)) {
            const pairs = lines.filter(l => l.trim()).map(l => { const i = l.indexOf(sep); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; });
            if (pairs.length > 1 || lines.length === 1 && pairs.length === 1 && /^[\w.-]+$/.test(pairs[0][0])) return pairs;
        }
        return lines.length > 1 ? lines.map(l => [l.trim(), '']) : null;
    }

    function wire(kind) {
        const t = table(kind);
        if (!t) return;
        t.columns = columns(kind);
        t.rows = [];
        t.addRowText = `Add ${NOUN[kind] === 'header' ? 'a header' : 'a query parameter'}`;
        t.emptyText = () => (kind === 'query' ? 'No query parameters: add one below, or paste name=value pairs.' : 'No headers: add one below, or paste Name: value lines.');
        t.rowClass = row => (row.env ? (replaced(row) ? 'ep-env ep-replaced' : 'ep-env') : !isOn(row) ? 'ep-off' : kind === 'headers' && replacing(row) ? 'ep-override' : '');
        if (kind === 'headers') {
            t.rowMark = row => (row.env ? 'env' : '');
            // A new value typed in an environment's row: the endpoint gets a header of that name (the one it has
            // already, or a new row), and the environment's row keeps its own value, struck through
            t.addEventListener('dbmn-table-edit', e => {
                const made = [];
                (e.detail && e.detail.changes || []).forEach(ch => {
                    if (!ch.row || !ch.row.env || ch.id !== 'value') return;
                    if (text(ch.value).trim() && text(ch.value) !== text(ch.old)) made.push({ name: ch.row.name, value: text(ch.value) });
                    ch.value = ch.old;
                });
                if (!made.length) return;
                setTimeout(() => {
                    const rows = t.rows.slice();
                    let last = -1;
                    made.forEach(m => {
                        let at = rows.findIndex(r => own(r) && sameName(r.name, m.name));
                        if (at < 0) { rows.push({ on: true, name: m.name, value: m.value }); at = rows.length - 1; }
                        else rows[at] = Object.assign({}, rows[at], { on: true, value: m.value });
                        last = at;
                    });
                    t.rows = rows;
                    refresh();
                    changed();
                    t.select(last, 'value');
                }, 0);
            });
        }
        // (a new row is on, and opens on its name, not its tick)
        t.addEventListener('dbmn-table-add-row', e => {
            if (!e.detail || !e.detail.row) return;
            Object.assign(e.detail.row, blank());
            setTimeout(() => { t.select(t.rows.length - 1, 'name'); t.edit(); }, 0);
        });
        t.addEventListener('dbmn-table-edit', () => setTimeout(() => { refresh(); changed(); }, 0));
        t.addEventListener('dbmn-table-rows', () => setTimeout(() => { refresh(); changed(); }, 0));
        // Pairs pasted from the name (or tick) column: one row each, from the held row down, rows added as needed
        t.addEventListener('dbmn-table-paste', e => {
            const held = t.held;
            const pairs = pairsFrom(kind, e.detail && e.detail.text);
            if (!held || !pairs || (held.id === 'value' && pairs.length === 1)) return;
            e.preventDefault();
            const rows = t.rows.slice();
            let start = rows.indexOf(held.row);
            if (start < 0) start = rows.length;
            // (never among the environment's rows: they lead the table)
            const firstOwn = rows.filter(r => r.env).length;
            if (held.row.env) start = firstOwn - 1;
            // (an empty row where the paste lands is used; otherwise rows go in after the held one)
            const heldEmpty = !held.row.env && !text(held.row.name).trim() && !text(held.row.value).trim();
            if (!heldEmpty) start += 1;
            const made = pairs.filter(([n]) => n).map(([n, v]) => ({ on: true, name: n, value: v }));
            rows.splice(start, heldEmpty ? 1 : 0, ...made);
            t.rows = rows;
            refresh();
            changed();
            setTimeout(() => t.select(start + made.length - 1, 'value'), 0);
        });
    }

    function set(kind, list) {
        const t = table(kind);
        if (!t) return;
        t.rows = (kind === 'headers' ? envRows() : []).concat((list || []).map(r => ({ on: r.on !== false, name: text(r.name), value: text(r.value) })));
        refresh();
    }

    function add(kind, name, value, on) {
        const t = table(kind);
        if (!t) return;
        const rows = t.rows.filter(r => r.env || text(r.name).trim() || text(r.value).trim());
        rows.push({ on: on !== false, name: text(name), value: text(value) });
        t.rows = rows;
        refresh();
    }

    function list(kind) {
        const t = table(kind);
        if (!t) return [];
        return ownRows(kind).map(r => ({ name: text(r.name).trim(), value: text(r.value).trim(), on: isOn(r) })).filter(r => r.name);
    }

    function collect(kind) {
        const out = {};
        list(kind).forEach(r => { out[r.name] = { value: r.value, enabled: r.on }; });
        return out;
    }

    const rowCount = kind => ownRows(kind).length;

    function setEnvHeaders(rows) {
        const t = table('headers');
        const on = $('useEnvironmentHeaders') ? $('useEnvironmentHeaders').checked : true;
        rows = on ? rows || [] : [];
        if (t) t.rows = rows.map(r => ({ env: true, name: text(r.name), value: text(r.value), title: r.title })).concat(ownRows('headers'));
        const note = $('envHeadersNote');
        if (note) note.textContent = !on ? 'not sent with this endpoint' : rows.length ? `${rows.length} sent with every request (env)` : 'none on this environment';
        refresh();
    }

    // ── The tabs ───────────────────────────────────────────

    const has = id => {
        if (id === 'query' || id === 'headers') return !state.sql;
        if (id === 'rules') return state.saved && !state.sql;
        return true;
    };
    /** What opens: a GET (or DELETE) its query parameters, the rest their body; a query its SQL. */
    const opening = () => (state.sql ? 'body' : /^(GET|DELETE)$/.test(state.method) ? 'query' : 'body');

    function choicesEl() { return $('endpointTabs'); }

    function draw() {
        const el = choicesEl();
        if (!el) return;
        // (the headers a request sends: the environment's, less those this endpoint replaces, and its own)
        const counts = { query: list('query').length, headers: envRows().filter(r => !replaced(r)).length + list('headers').length };
        const rules = $('endpointRules');
        const ruleCount = rules && rules.view && Array.isArray(rules.view.rows) ? rules.view.rows.length : undefined;
        // Words only, as Postman's (James, 2026-12-23: the icons "are really not doing much"), and a count only when
        // there is something to count: "Query 2", "Rules", never "Rules 0"
        el.choices = [
            { id: 'query', label: 'Query', count: counts.query },
            { id: 'headers', label: 'Headers', count: counts.headers },
            { id: 'body', label: state.sql ? 'SQL' : 'Body' },
            { id: 'rules', label: 'Rules', count: ruleCount }
        ].filter(c => has(c.id)).map(c => (c.count ? c : (delete c.count, c)));
        el.value = shown;
    }

    function show(id, byUser) {
        if (!has(id)) id = opening();
        if (byUser) picked = id;
        shown = id;
        Object.entries(PANES).forEach(([key, pane]) => { const p = $(pane); if (p) p.hidden = key !== id; });
        document.body.dataset.tab = id;
        draw();
        // (an editor drawn while hidden has no size: it is laid out again once seen)
        if (id === 'body' && window.monacoEditor) requestAnimationFrame(() => { try { window.monacoEditor.layout(); } catch (e) { /* not ready */ } });
        if (id === 'body' && window._toolbarOverflowAdjust) requestAnimationFrame(window._toolbarOverflowAdjust);
    }

    /** Which tabs there are now. A new method opens on its own tab unless one was picked that is still there. */
    function tabs(next) {
        state = Object.assign({}, state, next || {});
        const methodMoved = lastMethod !== null && lastMethod !== state.method;
        lastMethod = state.method;
        let want = shown;
        if (!want) want = opening();
        else if (methodMoved && !picked) want = opening();
        if (!has(want)) want = picked && has(picked) ? picked : opening();
        show(want);
    }

    function refresh() { if (shown) draw(); }

    function init(opts) {
        changed = (opts && opts.changed) || changed;
        wire('query');
        wire('headers');
        const el = choicesEl();
        if (el) el.addEventListener('dbmn-choices-change', e => show(e.detail.id, true));
        const rules = $('endpointRules');
        // (the rules' count follows their view)
        if (rules) new MutationObserver(refresh).observe(rules, { childList: true });
        // Help mode: each tab opens its section of the docs, as the headings they replaced did (a pane is not a
        // target: a click in the body or a table is the work, not a question). A query's Body is the SQL page's.
        if (window.HelpMode) window.HelpMode.register([
            { selector: '#endpointTabs .dbmn-choice[data-choice="query"]', help: 'endpoints#query-parameters' },
            { selector: '#endpointTabs .dbmn-choice[data-choice="headers"]', help: 'endpoints#headers' },
            { selector: 'body:not(.sql-mode) #endpointTabs .dbmn-choice[data-choice="body"]', help: 'endpoints#request-body' },
            { selector: 'body.sql-mode #endpointTabs .dbmn-choice[data-choice="body"]', help: 'sql-endpoints#query' },
            { selector: '#endpointTabs .dbmn-choice[data-choice="rules"]', help: 'response-rules#endpoint-rules' }
        ]);
    }

    window.EndpointRequest = { init, set, add, list, collect, rowCount, setEnvHeaders, tabs, show, current: () => shown, refresh, pairsFrom };
})();
