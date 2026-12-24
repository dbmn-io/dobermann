// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The endpoint editor's request (James, 2026-12-23: the endpoint editor on the design system, laid out as Postman
 * lays a request out): one tab each for the query parameters, the headers, the body and the rules
 * (<dbmn-choices>), and the two tables people type in, the query parameters and the endpoint's own headers
 * (<dbmn-table editable>, a row a name and a value, a tick turning it on or off), plain rows as the Console's.
 * The headers table (James, 2026-12-24, after three tries: "show Environment row, AND endpoint row BELOW it … the
 * hierarchy"): each of the environment's headers is a row, Source "Environment", with a tick of its own (this endpoint
 * sends it or not), never typed in. Its Override button (on hover, James 2026-12-24: typing over it "not intuitive")
 * adds this endpoint's override, a row right under it (└─ name, Source "Override"), ticked, its value open to type; while that is ticked it is sent and the environment's row is greyed and struck through,
 * "Environment · not sent". Unticked, the environment's is sent again; both unticked, nothing. The override's bin
 * takes it away. The environment's rows are never renamed or deleted here. This endpoint's own headers follow, Source
 * empty. An empty row is always last: typed in, it is a row (add-row="blank"); the bin is at a row's end
 * (row-delete="end").
 *
 *   EndpointRequest.init({ changed })                    // changed(): a row was typed, added, deleted, ticked or pasted
 *   EndpointRequest.set('query', [{ name, value, on }])     // the rows, as loaded ('query' | 'headers')
 *   EndpointRequest.add('headers', name, value, on)        // one row more (a pasted header)
 *   EndpointRequest.collect('query')  → { name: { value, enabled } }   rows with a name, as an endpoint keeps them
 *   EndpointRequest.list('headers')   → [{ name, value, on }]          the same, in order
 *   EndpointRequest.rowCount('headers')      the endpoint's own rows typed in, not those standing in for the env's
 *   EndpointRequest.setEnvHeaders([{ name, value, raw, title }])   the active environment's, leading the headers table
 *   EndpointRequest.setEnvChoice({ useEnvironmentHeaders, environmentHeadersOff })   which of them this endpoint sends
 *   EndpointRequest.envChoice() → { useEnvironmentHeaders, environmentHeadersOff? }  the same, as it keeps them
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
    const filled = row => !!(text(row.name).trim() || text(row.value).trim());
    const sameName = (a, b) => text(a).trim().toLowerCase() === text(b).trim().toLowerCase();
    /** This endpoint's override of an environment header: its own row of that name (under it). */
    const overrideRows = envRow => ownRows('headers').filter(r => text(r.name).trim() && sameName(r.name, envRow.name));
    /** …ticked: sent in the environment's place. */
    const overrideOf = envRow => overrideRows(envRow).find(isOn) || null;
    /** This endpoint's row of an environment header's name: an override, drawn under it. */
    const overriding = row => own(row) && !!text(row.name).trim() && envRows().some(r => sameName(r.name, row.name));
    /** An environment row ticked, and replaced by a ticked override: not sent. */
    const replaced = row => row.env && isOn(row) && !!overrideOf(row);
    /** The empty row's words: what to type in it (as Postman's "Key"). */
    function hint(kind) {
        const span = document.createElement('span');
        span.className = 'ep-hint';
        span.textContent = kind === 'headers' ? 'Add a header' : 'Add a parameter';
        span.title = kind === 'headers' ? 'Type one, or paste Name: value lines' : 'Type one, or paste name=value pairs, or ?a=1&b=2';
        return span;
    }

    /** An override's name: under its environment header's, └─ before it. */
    function underName(v) {
        const span = withVariables(v);
        span.classList.add('ep-under-name');
        span.prepend(document.createTextNode('\u2514\u2500 '));
        return span;
    }

    /** Where a header comes from, said in words: the environment (sent or not), this endpoint's override; nothing for
     *  this endpoint's own (James, 2026-12-24: "be explicit"; "Endpoint is just here"). */
    const source = row => (row.env ? (replaced(row) ? 'Environment \u00b7 not sent' : 'Environment') : overriding(row) ? 'Override' : '');

    function columns(kind) {
        const titled = (td, _v, row) => { if (row.env && row.title) td.title = row.title; };
        // (sized to what is in them, from the left, as the Console's: a value read close beside its name, James
        // 2026-12-24; room to type in an empty one; never sorted or moved: an override sits under its environment row,
        // the empty row is last. No heading over the ticks: as Postman's)
        const cols = [
            { id: 'on', name: ' ', width: 34, pinned: true, sortable: false, editor: { type: 'checkbox' }, editable: filled, render: (_v, row) => (filled(row) ? tick(row) : ''), className: 'ep-tick-cell', head: th => { th.title = `A tick sends the ${NOUN[kind]}`; } },
            // (an environment header's name and value are the environment's: its Override button makes one to change)
            { id: 'name', name: kind === 'headers' ? 'Header' : 'Parameter', minWidth: 160, sortable: false, editable: own, cell: titled, render: (v, row) => (!filled(row) ? hint(kind) : kind === 'headers' && overriding(row) ? underName(v) : withVariables(v)) },
            { id: 'value', name: 'Value', minWidth: 240, sortable: false, editable: own, cell: titled, render: v => withVariables(v) }
        ];
        if (kind === 'headers') cols.push({ id: 'source', name: 'Source', sortable: false, editable: false, render: (_v, row) => source(row) });
        return cols;
    }

    const table = kind => $(TABLES[kind]);
    const envRows = () => (table('headers') ? table('headers').rows.filter(r => r.env) : []);
    const ownRows = kind => (table(kind) ? table(kind).rows.filter(own) : []);
    const blank = () => ({ on: true, name: '', value: '' });

    /** The rows in their places: each environment header, its override(s) right under it, then this endpoint's own. */
    function arrange(rows) {
        const env = rows.filter(r => r.env);
        const mine = rows.filter(own);
        const placed = new Set();
        const out = [];
        env.forEach(e => {
            out.push(e);
            mine.forEach(m => { if (!placed.has(m) && text(m.name).trim() && sameName(m.name, e.name)) { out.push(m); placed.add(m); } });
        });
        mine.forEach(m => { if (!placed.has(m)) out.push(m); });
        return out;
    }

    /** After an edit in the headers table: each row in its place (a row renamed to an environment header's goes under
     *  it, an override renamed away leaves it). An environment row keeps the environment's name and value. */
    function settle() {
        const t = table('headers');
        if (!t) return;
        const rows = t.rows.slice();
        rows.filter(r => r.env).forEach(e => { e.name = e.envName; e.value = e.envValue; });
        const next = arrange(rows);
        if (next.some((r, i) => r !== t.rows[i]) || next.length !== t.rows.length) t.rows = next;
    }

    /** An environment header's {{org}} as this endpoint must write it to mean the same: {{ENV:org}}. */
    function namedFromEnvironment(value) { return String(value).replace(/\{\{\s*([A-Za-z_][\w-]*)\s*\}\}/g, '{{ENV:$1}}'); }

    /** Override: this endpoint's row of an environment header's name, under it, ticked, from the environment's value,
     *  its value open to type in. */
    function override(envRow) {
        const t = table('headers');
        const rows = t.rows.filter(r => r.env || filled(r));
        // (a plain {{org}} in the environment's header reads the environment; moved to this endpoint it says so, {{ENV:org}},
        // since here a plain name is one to fill in: James, 2026-12-24)
        const o = { on: true, name: envRow.envName, value: namedFromEnvironment(text(envRow.raw != null && envRow.raw !== '' ? envRow.raw : envRow.envValue)) };
        rows.push(o);
        t.rows = arrange(rows);
        refresh();
        changed();
        setTimeout(() => { t.select(t.rows.indexOf(o), 'value'); t.edit(); }, 0);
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
        // (what is not sent is greyed and struck through: a row turned off, an environment row its override replaces)
        t.rowClass = row => [
            row.env ? 'ep-env' : '',
            kind === 'headers' && overriding(row) ? 'ep-override' : '',
            filled(row) && (!isOn(row) || replaced(row)) ? 'ep-off' : '',
            replaced(row) ? 'ep-replaced' : ''
        ].filter(Boolean).join(' ');
        if (kind === 'headers') {
            // (the environment's rows are the environment's: no bin; one with no override has an Override button there,
            // on hover)
            t.rowDeletable = row => !row.env;
            t.rowActionWidth = 96;
            t.rowAction = row => (row.env && !overrideRows(row).length
                ? { label: 'Override', title: `Override ${text(row.name)} for this endpoint: a row under it, to change`, run: override }
                : null);
        }
        // (the empty last row, add-row="blank": on, so what is typed in it is sent)
        t.addEventListener('dbmn-table-add-row', e => {
            if (!e.detail || !e.detail.row) return;
            Object.assign(e.detail.row, blank());
            if (!e.detail.blank) setTimeout(() => { t.select(t.rows.length - 1, 'name'); t.edit(); }, 0);
        });
        t.addEventListener('dbmn-table-edit', () => setTimeout(() => {
            if (kind === 'headers') settle();
            refresh();
            changed();
        }, 0));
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
            // (never among the environment's rows: after them; a pasted name of theirs goes under it, an override)
            const lastEnv = rows.reduce((at, r, i) => (r.env || overriding(r) ? i : at), -1);
            if (start <= lastEnv) start = lastEnv;
            // (an empty row where the paste lands is used; otherwise rows go in after the held one)
            const heldEmpty = !held.row.env && !text(held.row.name).trim() && !text(held.row.value).trim();
            if (!heldEmpty) start += 1;
            const made = pairs.filter(([n]) => n).map(([n, v]) => ({ on: true, name: n, value: v }));
            rows.splice(start, heldEmpty ? 1 : 0, ...made);
            t.rows = kind === 'headers' ? arrange(rows) : rows;
            refresh();
            changed();
            setTimeout(() => t.select(start + made.length - 1, 'value'), 0);
        });
    }

    function set(kind, list) {
        const t = table(kind);
        if (!t) return;
        const rows = (kind === 'headers' ? envRows() : []).concat((list || []).map(r => ({ on: r.on !== false, name: text(r.name), value: text(r.value) })));
        t.rows = kind === 'headers' ? arrange(rows) : rows;
        refresh();
    }

    function add(kind, name, value, on) {
        const t = table(kind);
        if (!t) return;
        const rows = t.rows.filter(r => r.env || filled(r));
        rows.push({ on: on !== false, name: text(name), value: text(value) });
        t.rows = kind === 'headers' ? arrange(rows) : rows;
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

    // Which of the environment's headers this endpoint sends: none (useEnvironmentHeaders false, as an endpoint
    // turned them all off before 2026-12-24), or all but those named (any case)
    let choice = { use: true, off: [] };
    const isOffName = name => !choice.use || choice.off.some(n => sameName(n, name));

    function setEnvChoice(c) {
        choice = { use: !(c && c.useEnvironmentHeaders === false), off: (c && Array.isArray(c.environmentHeadersOff) ? c.environmentHeadersOff : []).map(text) };
        const t = table('headers');
        if (t) { t.rows = t.rows.map(r => (r.env ? Object.assign(r, { on: !isOffName(r.name) }) : r)); refresh(); }
    }

    /** As the endpoint keeps it. Turned off by name; one ticked on where none was sent turns the rest off by name. Names
     *  of another environment's headers, not shown now, are kept. */
    function envChoice() {
        const env = envRows();
        const offNow = env.filter(r => !isOn(r)).map(r => text(r.name));
        if (!choice.use && env.every(r => !isOn(r))) return { useEnvironmentHeaders: false };
        const kept = choice.use ? choice.off.filter(n => !env.some(r => sameName(r.name, n))) : [];
        const off = kept.concat(offNow);
        return off.length ? { useEnvironmentHeaders: true, environmentHeadersOff: off } : { useEnvironmentHeaders: true };
    }

    function setEnvHeaders(rows) {
        const t = table('headers');
        if (t) {
            const env = (rows || []).map(r => ({ env: true, on: !isOffName(r.name), name: text(r.name), value: text(r.value), envName: text(r.name), envValue: text(r.value), raw: r.raw, title: r.title }));
            t.rows = arrange(env.concat(ownRows('headers')));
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
        const counts = { query: list('query').filter(r => r.on).length, headers: envRows().filter(r => isOn(r) && !overrideOf(r)).length + list('headers').filter(r => r.on).length };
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

    window.EndpointRequest = { init, set, add, list, collect, rowCount, setEnvHeaders, setEnvChoice, envChoice, tabs, show, current: () => shown, refresh, pairsFrom };
})();
