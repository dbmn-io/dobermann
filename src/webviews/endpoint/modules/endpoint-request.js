// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The endpoint editor's request (James, 2026-12-23: the endpoint editor on the design system, laid out as Postman
 * lays a request out): one tab each for the query parameters, the headers, the body and the rules
 * (<dbmn-choices>), and the two tables people type in, the query parameters and the endpoint's own headers
 * (<dbmn-table editable>, a row a name and a value, a tick turning it on or off). The environment's headers lead the
 * headers table (James, 2026-12-24: one table, kept simple), "env" after their names, with no tick, never typed in,
 * deleted or renamed here. Override (their button) adds the endpoint a header of that name to type its value in: the
 * run sends it in their place, and the environment's row is struck through while it is ticked; the button then
 * takes it away again. An empty row is always last: typed in, it is a row (add-row="blank"); the bin is at a row's
 * end (row-delete="end").
 *
 *   EndpointRequest.init({ changed, openEnvironment })   // changed(): a row was typed, added, deleted, ticked or
 *                                                        // pasted; openEnvironment(): its name in the line clicked
 *   EndpointRequest.set('query', [{ name, value, on }])     // the rows, as loaded ('query' | 'headers')
 *   EndpointRequest.add('headers', name, value, on)        // one row more (a pasted header)
 *   EndpointRequest.collect('query')  → { name: { value, enabled } }   rows with a name, as an endpoint keeps them
 *   EndpointRequest.list('headers')   → [{ name, value, on }]          the same, in order
 *   EndpointRequest.rowCount('headers')      the endpoint's own rows typed in, not those standing in for the env's
 *   EndpointRequest.setEnvHeaders([{ name, value, raw, title }], envName)   the environment's, first in the headers table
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
    let openEnvironment = null;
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
    const filled = row => !!(text(row.name).trim() || text(row.value).trim());
    const sameName = (a, b) => text(a).trim().toLowerCase() === text(b).trim().toLowerCase();
    /** This endpoint's header of an environment header's name, ticked: the run sends it in the environment's place.
     *  (Unticked it is any row turned off: nothing, and the environment's is sent.) */
    const overrideOf = envRow => ownRows('headers').find(r => isOn(r) && text(r.name).trim() && sameName(r.name, envRow.name)) || null;
    const overriding = row => own(row) && isOn(row) && text(row.name).trim() && envRows().some(r => sameName(r.name, row.name));
    const envTitle = row => (overrideOf(row) ? `Replaced by this endpoint's ${text(row.name)}` : row.title || 'From the environment');

    /** The empty row's words: what to type in it (as Postman's "Key"). */
    function hint(kind) {
        const span = document.createElement('span');
        span.className = 'ep-hint';
        span.textContent = kind === 'headers' ? 'Add a header' : 'Add a parameter';
        span.title = kind === 'headers' ? 'Type one, or paste Name: value lines' : 'Type one, or paste name=value pairs, or ?a=1&b=2';
        return span;
    }

    /** An environment row's name: the name, and "env" after it. */
    function envName(v) {
        const span = withVariables(v);
        const pill = document.createElement('span');
        pill.className = 'ep-env-pill';
        pill.textContent = 'env';
        span.append(' ', pill);
        return span;
    }

    function columns(kind) {
        const titled = (td, _v, row) => {
            if (row.env) td.title = envTitle(row);
            else if (kind === 'headers' && overriding(row)) td.title = `Sent in place of the environment's ${text(row.name)}`;
        };
        // (no tick for an environment row, nor the empty last row)
        const ticked = row => (!row.env && filled(row) ? tick(row) : '');
        return [
            // (sized to what is in them, from the left, as the Console's: a value read close beside its name, James
            // 2026-12-24; room to type in an empty one; never sorted or moved, the environment's rows lead and the
            // empty row is last)
            { id: 'on', name: 'Send', width: 52, pinned: true, sortable: false, editor: { type: 'checkbox' }, editable: row => own(row) && filled(row), render: (_v, row) => ticked(row), className: 'ep-tick-cell', head: th => { th.title = `A tick sends the ${NOUN[kind]}`; } },
            { id: 'name', name: kind === 'headers' ? 'Header' : 'Parameter', minWidth: 180, sortable: false, editable: own, cell: titled, render: (v, row) => (row.env ? envName(v) : filled(row) ? withVariables(v) : hint(kind)) },
            { id: 'value', name: 'Value', minWidth: 260, sortable: false, editable: own, cell: titled, render: v => withVariables(v) }
        ];
    }

    const table = kind => $(TABLES[kind]);
    const envRows = () => (table('headers') ? table('headers').rows.filter(r => r.env) : []);
    const ownRows = kind => (table(kind) ? table(kind).rows.filter(own) : []);
    const blank = () => ({ on: true, name: '', value: '' });

    /** The endpoint's own header for an environment's (James, 2026-12-24: "an override icon which creates the new
     *  row"): the environment's value to start from, open to type in (one turned off of that name is ticked again). */
    function override(envRow) {
        const t = table('headers');
        const rows = t.rows.filter(r => r.env || filled(r));
        let at = rows.findIndex(r => own(r) && text(r.name).trim() && sameName(r.name, envRow.name));
        if (at < 0) { rows.push({ on: true, name: text(envRow.name), value: text(envRow.raw != null ? envRow.raw : envRow.value) }); at = rows.length - 1; }
        else rows[at] = Object.assign({}, rows[at], { on: true });
        t.rows = rows;
        refresh();
        changed();
        setTimeout(() => { t.select(at, 'value'); t.edit(); }, 0);
    }
    /** The environment's header sent again: this endpoint's of that name goes. */
    function unoverride(envRow) {
        const t = table('headers');
        t.rows = t.rows.filter(r => r.env || !(text(r.name).trim() && sameName(r.name, envRow.name)));
        refresh();
        changed();
    }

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
        t.emptyText = () => (kind === 'query' ? 'No query parameters: type one, or paste name=value pairs.' : 'No headers: type one, or paste Name: value lines.');
        t.rowClass = row => {
            if (row.env) return overrideOf(row) ? 'ep-env ep-replaced' : 'ep-env';
            const mark = kind === 'headers' && overriding(row) ? ' ep-override' : '';
            return (isOn(row) || !filled(row) ? '' : 'ep-off') + mark;
        };
        if (kind === 'headers') {
            // An environment row's own button, where an endpoint row's bin is: Override, or (overridden) back to the
            // environment's
            t.rowAction = row => (!row.env ? null : overrideOf(row)
                ? { icon: 'undo-2', title: `Use the environment's ${text(row.name)} again: remove this endpoint's`, run: unoverride }
                : { icon: 'copy-plus', title: `Override ${text(row.name)} for this endpoint: a row of its own to change`, run: override });
        }
        // (the empty last row, add-row="blank": on, so what is typed in it is sent)
        t.addEventListener('dbmn-table-add-row', e => {
            if (!e.detail || !e.detail.row) return;
            Object.assign(e.detail.row, blank());
            if (!e.detail.blank) setTimeout(() => { t.select(t.rows.length - 1, 'name'); t.edit(); }, 0);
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
        const rows = t.rows.filter(r => r.env || filled(r));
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

    /** The endpoint's own rows with something in them; for headers, not those standing in for an environment's. */
    const rowCount = kind => ownRows(kind).filter(r => filled(r) && !(kind === 'headers' && overriding(r))).length;

    let envLabel = '';
    function setEnvHeaders(rows, name) {
        const t = table('headers');
        const on = $('useEnvironmentHeaders') ? $('useEnvironmentHeaders').checked : true;
        if (name !== undefined) envLabel = text(name);
        rows = on ? rows || [] : [];
        if (t) t.rows = rows.map(r => ({ env: true, name: text(r.name), value: text(r.value), raw: r.raw, title: r.title })).concat(ownRows('headers'));
        // "2 from Local": the environment's name opens it, to change its headers there (James, 2026-12-24: a subtler
        // way there than a link at the far right)
        const note = $('envHeadersNote');
        if (note) {
            const lead = !on ? 'not sent with this endpoint' : rows.length ? `${rows.length} from` : 'none on';
            note.replaceChildren(document.createTextNode(lead));
            if (on && envLabel) {
                const link = document.createElement('button');
                link.type = 'button';
                link.className = 'ep-env-link';
                link.textContent = envLabel;
                link.title = `Open ${envLabel}: its headers are changed there`;
                link.addEventListener('click', () => { if (openEnvironment) openEnvironment(); });
                note.append(' ', link);
            }
        }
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
        // (what a request sends: the parameters ticked; the environment's headers this endpoint leaves alone, and its own ticked)
        const counts = { query: list('query').filter(r => r.on).length, headers: envRows().filter(r => !overrideOf(r)).length + list('headers').filter(r => r.on).length };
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
        openEnvironment = (opts && opts.openEnvironment) || openEnvironment;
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
