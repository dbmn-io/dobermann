// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * <dbmn-transaction>: one request in full, the same window wherever a request is opened (design system; James,
 * 2026-11-24, the Console and Run Batch mock, #467). The Console's Requests table opens it on a row (View full
 * transaction); Run Batch's Review opens it on a Ready request, before anything is sent. It replaces the request card
 * that was built twice (the Raw tab's card, Review's preview).
 *
 *   <dbmn-transaction window></dbmn-transaction>     `window`: drawn as a window over the screen, ✕ / Esc close it
 *   tx.transaction = {
 *       id, n,                                // its number: "Transaction #002" ("Request #002" with no response yet)
 *       status, http, httpText, timeMs, sent, // the row's figures, as the Requests rows carry them
 *       rowStart, rowEnd,                     // the input rows behind it (1-based)
 *       reason, rule, ruleOn,                 // why it is an error; #62: the response rule that flagged a 2xx, and where it is saved
 *       method, url, query: [{ name, value }],
 *       requestHeaders: [{ name, value }], responseHeaders: [{ name, value }] | null,
 *       requestBody, responseBody,            // text as sent / received (JSON is shown indented); responseBody
 *                                             // undefined: nothing sent yet (Response greyed out)
 *       contentType,
 *       reprocess: true,                      // offer Reprocess (a failed request that can be tried again)
 *       edit: true,                           // offer Edit: the request alone, its body and Details changed, then Run
 *       fixed: true,                          // Completed after an earlier send failed: the pill says Fixed
 *       versions: [{ version, current, status, http, edited, requestBody, responseBody, responseHeaders,
 *                    requestHeaders, query }],  // each send, v1 first; two or more: the "v2 ▾" menu, Changes on an edited one
 *       logs: true,                           // offer Logs (an icon; a click on a failed request's HTTP code too)
 *       previous: true, next: true            // the ↑ ↓ keys can move
 *   };
 *   tx.input = { columns: ['gtin', …], rows: [['000123…', …], …] };   // its input rows (may come later)
 *   tx.editor = (container, { pane, text, language }) => ({ search(text) {}, dispose() {} }) | null;
 *       // optional: the screen's code editor (Monaco) in a pane (folding, find); null or none: the text as <pre>
 *
 * A response body reads as Raw's card did: JSON Lines as Lines (as received) or Pretty, "RESPONSE (JSONL · n records)";
 * HTML as Raw, Render (its scripts taken out) or Text. A request with no body (a GET) starts with Request off.
 * A request or a response with base64 in it has Encoded | Decoded on its own pane (James, 2026-12-30: "any transaction
 * that has base 64 encoding whether it's in the request or the response"): Encoded as sent / received, Decoded readable
 * (base64-view.js). For looking only: Edit, Reprocess and what is sent always work from the body as it is.
 *
 *   dbmn-transaction-move { by: -1 | 1 }  the ↑ ↓ keys; the screen gives the next transaction
 *   dbmn-transaction-close                ✕ or Esc (window only)
 *   dbmn-transaction-logs { id }          dbmn-transaction-reprocess { id }   (the host asks: send it again, or Split)
 *   dbmn-transaction-resend { id, body?, details: { headers, query } }   Run on an edit (the body checked as JSON)
 *   dbmn-transaction-token { id }         Get new token: the environment's own sign-in
 *   dbmn-transaction-copied { what, ok }  Copy All / a pane's copy (it copies itself, through dbmn-clipboard.js)
 *
 * Every part there is shows side by side (its input rows, the request, the response once sent); ⤢ fills the window
 * with one, and that is how one is looked at alone (James, 2026-11-25: no Show buttons, no Copy All; one line across
 * the top with the search). The panes slide to their new places. Each pane's mode (Body / Details, Body / Headers)
 * and the search stay as they were when it moves to another transaction; Esc puts a filled pane back.
 * Draws in the page (no shadow root); no business logic, no messages. Needs icons.js and dbmn-table.js
 * (dbmn-clipboard.js to copy); styles in transaction-card.css (dbmn-transaction).
 */
(function () {
    'use strict';
    if (typeof window === 'undefined' || !window.customElements || customElements.get('dbmn-transaction')) return;

    function make(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    }
    /**
     * The panes minimised (James, 2026-12-19: "the ability to sort of minimize the input… all 3"): kept while the page
     * is open, for every request the window shows, never saved. A minimised pane shows only its heading.
     */
    const MINIMISED = { input: false, request: false, response: false };
    /** Encoded or Decoded, for each pane that has base64: kept for every request while the page is open, never saved. */
    const DECODED = { request: false, response: false };

    function iconButton(className, icon, title, text) {
        const b = make('button', className);
        b.type = 'button';
        b.title = title;
        b.setAttribute('aria-label', title);
        if (icon) {
            const glyph = make('span', 'dbmn-tx-glyph');
            glyph.setAttribute('aria-hidden', 'true');
            if (window.Icons) window.Icons.setIcon(glyph, icon);
            b.append(glyph);
        }
        if (text) b.append(make('span', '', text));
        return b;
    }
    const pad = n => String(n ?? '').padStart(3, '0');
    /** The place in a <pre>'s text under the pointer (the text as shown, before Monaco loads), or null. */
    function textOffset(pre, event) {
        let node = null;
        let at = 0;
        if (document.caretPositionFromPoint) { const p = document.caretPositionFromPoint(event.clientX, event.clientY); if (p) { node = p.offsetNode; at = p.offset; } }
        else if (document.caretRangeFromPoint) { const r = document.caretRangeFromPoint(event.clientX, event.clientY); if (r) { node = r.startContainer; at = r.startOffset; } }
        if (!node || !pre.contains(node)) return null;
        const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
        let total = 0;
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            if (n === node) return total + at;
            total += n.textContent.length;
        }
        return null;
    }
    /** #62: where the rule that flagged a request is saved, as the note under its reason says it. */
    const RULE_ON = { system: "the System's rule", endpoint: "this endpoint's rule", dbmn: 'a rule from DBMN' };
    /** A status as the word is written everywhere, Title case (James, 2026-11-25): Ready, Planned, Warning… */
    function statusWord(st) {
        const w = String(st || '').replace(/_/g, ' ');
        return w.charAt(0).toUpperCase() + w.slice(1);
    }
    /** A status as the shared pill (core.css .status-pill-generic and its tone), the same in this window's top line and
        in every Requests table (dbmn-requests.js uses this one): Ready and Planned quiet, Completed green, Error red. */
    const TONE = { planned: 'is-quiet', ready: 'is-quiet', pending: 'is-quiet', running: 'is-quiet', cancelled: 'is-quiet', split: 'is-quiet',
        completed: 'is-ok', fixed: 'is-ok', error: 'is-bad', failed: 'is-bad', warning: 'is-warn' };
    function statusPill(st) {
        const pill = make('span', `raw-status-badge status-pill-generic ${TONE[st] || 'is-quiet'}`, statusWord(st));
        pill.dataset.status = String(st || 'ready');
        return pill;
    }
    const httpClass = code => {
        const c = Number(code);
        if (!c) return 'http-other';
        return c < 300 ? 'http-2xx' : c < 400 ? 'http-3xx' : c < 500 ? 'http-4xx' : 'http-5xx';
    };
    /** JSON shown indented, anything else as it came. */
    function shown(text) {
        if (text === undefined || text === null) return { text: '', language: 'plaintext' };
        const raw = String(text);
        try { return { text: JSON.stringify(JSON.parse(raw), null, 2), language: 'json' }; }
        catch { return { text: raw, language: /^\s*</.test(raw) ? 'html' : 'plaintext' }; }
    }
    /** The last few bodies decoded: a pane is drawn again often (a click, a search), a body is long. */
    const readBefore = new Map();
    function readable(text, indent) {
        if (!window.Base64View || !text) return null;
        const key = `${indent}|${text}`;
        if (!readBefore.has(key)) {
            if (readBefore.size > 3) readBefore.delete(readBefore.keys().next().value);
            readBefore.set(key, window.Base64View.decoded(text, indent));
        }
        return readBefore.get(key);
    }
    /**
     * A pane's body, with Encoded | Decoded when it has base64 in it (`body.encoding`, the pane draws the choice), and
     * decoded when that is picked. `byLine`: JSON Lines as received, each line on its own.
     */
    function withEncoding(part, body, byLine) {
        let text;
        if (byLine) {
            let any = false;
            text = body.text.split('\n').map(line => {
                const got = window.Base64View ? window.Base64View.decoded(line, 0) : null;
                if (got !== null) any = true;
                return got === null ? line : got;
            }).join('\n');
            if (!any) return body;
        } else {
            text = readable(body.text, 2);
            if (text === null) return body;
        }
        if (!DECODED[part]) return Object.assign({}, body, { encoding: 'encoded' });
        return Object.assign({ encoding: 'decoded' }, byLine ? { text, language: body.language } : shown(text));
    }
    /** What a response body is: JSON Lines (its records, its lines), HTML, or anything else; and the ways it reads. */
    function bodyKind(t) {
        const raw = t && t.responseBody !== undefined && t.responseBody !== null ? String(t.responseBody) : '';
        const type = String((t && t.contentType) || '').toLowerCase();
        if (/html/.test(type) || /^\s*<(!doctype|html)/i.test(raw)) return { kind: 'html', formats: [['raw', 'Raw'], ['render', 'Render'], ['text', 'Text']] };
        let whole = true;
        try { JSON.parse(raw); } catch { whole = false; }
        const rows = raw.split(/\r?\n/).filter(l => l.trim());
        if (!whole && rows.length > 1 || /ndjson|jsonl|json-seq/.test(type)) {
            const records = []; let bad = 0;
            rows.forEach(l => { try { records.push(JSON.parse(l)); } catch { bad++; } });
            if (records.length) return { kind: 'jsonl', lines: rows, records, bad, formats: [['lines', 'Lines', 'One record per line, as received'], ['pretty', 'Pretty', 'The records as one indented JSON array']] };
        }
        return { kind: 'other', formats: [] };
    }
    function htmlText(html) { const d = document.createElement('div'); d.innerHTML = html; d.querySelectorAll('script,style').forEach(n => n.remove()); return (d.textContent || '').replace(/\n\s*\n+/g, '\n\n').trim(); }
    /** JSON coloured as the editor colours it while Monaco is not there (the cell window's painter: one look). */
    function paint(pre, text, language) {
        if (!text) { pre.textContent = '—'; return; }
        if (window.CellDetail && typeof window.CellDetail.paint === 'function') window.CellDetail.paint(pre, text, language);
        else pre.textContent = text;
    }
    /**
     * #62: the keys a rule reads, marked in plain text (when there is no code editor): each [start, end) of the text
     * wrapped, as the editor underlines them. A click on one: onMark().
     */
    function markText(pre, marks, onMark) {
        const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
        const nodes = [];
        let at = 0;
        for (let n = walker.nextNode(); n; n = walker.nextNode()) { nodes.push({ n, from: at }); at += n.nodeValue.length; }
        for (const mark of marks.slice().sort((a, b) => b.start - a.start)) {
            const hit = nodes.find(x => mark.start >= x.from && mark.end <= x.from + x.n.nodeValue.length);
            if (!hit) continue;
            const range = document.createRange();
            range.setStart(hit.n, mark.start - hit.from);
            range.setEnd(hit.n, mark.end - hit.from);
            const span = document.createElement('span');
            span.className = mark.hit ? 'dbmn-tx-rule-key dbmn-tx-rule-key-hit' : 'dbmn-tx-rule-key';
            span.title = mark.title || '';
            span.addEventListener('click', () => onMark());
            try { range.surroundContents(span); } catch { /* across painted parts: left plain */ }
        }
    }
    const lines = list => (Array.isArray(list) ? list : []).map(h => `${h.name}: ${h.value}`).join('\n');
    /** A list of name / value rows from what a request carries: [{name, value}] or { name: value }. */
    function pairs(list) {
        if (Array.isArray(list)) return list.map(r => ({ name: String(r.name ?? ''), value: String(r.value ?? '') }));
        return Object.entries(list || {}).map(([name, value]) => ({ name, value: String(value ?? '') }));
    }
    /**
     * What changed from one version to the next (James, 2026-12-19: "some way to easily see what changed"): the lines
     * of the two bodies, laid out, matched by their longest common run; each kept, taken out or put in.
     */
    const MAX_DIFF_LINES = 3000;
    function lineChanges(before, after) {
        const a = before.split('\n');
        const b = after.split('\n');
        if (a.length > MAX_DIFF_LINES || b.length > MAX_DIFF_LINES) return null;
        // (the ends the same are kept aside: an edit is usually a few lines in a long body)
        let start = 0;
        while (start < a.length && start < b.length && a[start] === b[start]) start++;
        let endA = a.length, endB = b.length;
        while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
        const midA = a.slice(start, endA), midB = b.slice(start, endB);
        const n = midA.length, m = midB.length;
        const run = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
        for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
            run[i][j] = midA[i] === midB[j] ? run[i + 1][j + 1] + 1 : Math.max(run[i + 1][j], run[i][j + 1]);
        }
        const out = a.slice(0, start).map(text => ({ op: 'same', text }));
        let i = 0, j = 0;
        while (i < n || j < m) {
            if (i < n && j < m && midA[i] === midB[j]) { out.push({ op: 'same', text: midA[i] }); i++; j++; }
            else if (i < n && (j >= m || run[i + 1][j] >= run[i][j + 1])) { out.push({ op: 'del', text: midA[i] }); i++; }
            else { out.push({ op: 'add', text: midB[j] }); j++; }
        }
        // (a changed line reads as the old one taken out, then the new one put in below it)
        return out.concat(a.slice(endA).map(text => ({ op: 'same', text })));
    }
    /** Headers or parameters, one version to the next: each added, taken out or given a new value. */
    function pairChanges(before, after, caseless) {
        const key = name => (caseless ? name.toLowerCase() : name);
        const was = new Map(before.map(r => [key(r.name), r]));
        const now = new Map(after.map(r => [key(r.name), r]));
        const out = [];
        before.forEach(r => {
            const next = now.get(key(r.name));
            if (!next) out.push({ op: 'del', text: `${r.name}: ${r.value}` });
            else if (next.value !== r.value) out.push({ op: 'del', text: `${r.name}: ${r.value}` }, { op: 'add', text: `${next.name}: ${next.value}` });
        });
        after.forEach(r => { if (!was.has(key(r.name))) out.push({ op: 'add', text: `${r.name}: ${r.value}` }); });
        return out;
    }

    /** A header whose value is a secret: shown masked until asked for. */
    const SECRET = /auth|token|key|secret|password|cookie|session/i;

    // ── dobermann#75: a query's request is { sql, values }, its response's headers are what came back ──────────────
    const SQL_COLUMN = 'column:';
    /** The query and its values, when this request is an SQL endpoint's and its body has come. */
    function sqlOf(t) {
        if (!t || String(t.method || '').toUpperCase() !== 'SQL' || !t.requestBody) return null;
        try {
            const parsed = JSON.parse(t.requestBody);
            return parsed && typeof parsed.sql === 'string' ? { sql: parsed.sql, values: parsed.values || {} } : null;
        } catch { return null; }
    }
    function isSql(t) { return !!t && String(t.method || '').toUpperCase() === 'SQL'; }
    /** The rows a query gave back, or null before its response has come. */
    function sqlRowCount(t) {
        if (!t || t.responseBody === undefined || t.responseBody === null || t.responseBody === '') return null;
        try { const rows = JSON.parse(t.responseBody); return Array.isArray(rows) ? rows.length : null; } catch { return null; }
    }
    /** A query response's facts: Rows, Time, Database; and its columns with their types. */
    function sqlFacts(t) {
        const all = pairs(t.responseHeaders);
        return {
            result: all.filter(h => !h.name.startsWith(SQL_COLUMN)),
            columns: all.filter(h => h.name.startsWith(SQL_COLUMN)).map(h => ({ name: h.name.slice(SQL_COLUMN.length), value: h.value }))
        };
    }
    function sqlDatabase(t) {
        const db = pairs(t.responseHeaders).find(h => h.name === 'Database');
        return db ? db.value : '';
    }

    function detailsText(t) {
        const query = Array.isArray(t.query) ? t.query : [];
        const parts = [`${t.method || ''} ${t.url || ''}`.trim()];
        if (query.length) parts.push('', 'Query parameters', ...query.map(q => `  ${q.name} = ${q.value}`));
        const headers = (Array.isArray(t.requestHeaders) ? t.requestHeaders : []).filter(h => h.name || h.value);
        if (headers.length) parts.push('', 'Headers', ...headers.map(h => `  ${h.name}: ${h.value}`));
        return parts.join('\n');
    }

    class DbmnTransaction extends HTMLElement {
        constructor() {
            super();
            this._tx = null;
            this._full = null;
            this._editing = null;   // { id, text, error }: the request's JSON being edited
            this._version = null;   // an earlier version shown (its number); null: as it stands
            this._input = null;
            this._editor = null;
            this._mode = { request: 'body', response: 'body', format: null };   // format: lines/pretty (JSONL), raw/render/text (HTML)
            this._search = '';
            this._max = null;
            this._marked = null;
            this._editors = [];
            this._onKey = e => this._key(e);
            this._onPageKey = e => this._pageKey(e);
        }
        set transaction(t) {
            const prev = this._full;
            this._full = t || null;
            const same = !!prev && !!t && prev.id === t.id;
            // (another request: its own edit and version; a new send of this one: its newest version shown)
            if (!same) { this._editing = null; this._version = null; }
            else if (((t && t.versions) || []).length !== ((prev && prev.versions) || []).length) this._version = null;
            if (this._editing && !(t && t.edit)) this._editing = null;
            this._tx = this._viewOf(this._full);
            this._max = null;
            this._draw();
        }
        get transaction() { return this._full; }
        /** The transaction as the window shows it: as it stands, or an earlier version picked in the top line. */
        _viewOf(t) {
            const versions = t && Array.isArray(t.versions) ? t.versions : [];
            const v = this._version ? versions.find(x => x.version === this._version) : null;
            if (!t || !v || v.current) return t;
            // (the same controls drawn, Reprocess and Edit not working, so nothing moves as the versions are picked:
            // James, 2026-12-19, "awful content shift when I hit V one and then V two")
            return Object.assign({}, t, {
                status: v.status, fixed: false, http: v.http, httpText: null,
                reason: v.http && (v.http < 200 || v.http >= 300) ? `HTTP ${v.http}` : null, rule: null,
                requestBody: v.requestBody === null ? '' : v.requestBody,
                responseBody: v.responseBody === null ? '' : v.responseBody,
                responseHeaders: v.responseHeaders || [],
                ...(v.requestHeaders ? { requestHeaders: v.requestHeaders } : {}),
                ...(v.query ? { query: pairs(v.query) } : {}),
                split: false, earlier: true
            });
        }
        _pickVersion(n) {
            const versions = (this._full && this._full.versions) || [];
            const v = versions.find(x => x.version === n);
            this._version = v && !v.current ? n : null;
            this._editing = null;
            this._tx = this._viewOf(this._full);
            this._draw();
        }
        /**
         * A new version of the request (James, 2026-12-19: from the versions menu, "New version"): the version shown, its
         * body and its Details, to change; Run sends it, Discard drops it. The body must be JSON; the Details are
         * the headers and query parameters (the method and URL are not edited).
         */
        _startEdit() {
            const t = this._tx;
            if (!t || !t.edit) return;
            const versions = (this._full && this._full.versions) || [];
            // (Edit: the request as last sent, the one that failed. James, 2026-12-19: "we're editing the request and
            // resending it")
            const from = (versions.find(v => v.current) || { version: versions.length || 1 }).version;
            const query = pairs(t.query);
            const headers = pairs(t.requestHeaders);
            this._editShift(() => {
                this._editing = {
                    id: t.id, from, next: Math.max(versions.length, 1) + 1,
                    text: t.requestBody ? shown(t.requestBody).text : null,
                    query, headers, was: { query: query.map(r => ({ ...r })), headers: headers.map(r => ({ ...r })) },
                    error: ''
                };
                this._version = null;
                this._tx = this._viewOf(this._full);
                if (this._editing.text === null) this._mode.request = 'details';
            }, ['input', 'response'], () => {
                const code = this.querySelector('.dbmn-tx-edit-code');
                if (code && code._dbmnEditor) { code._dbmnEditor.focus(); return; }
                const box = this.querySelector('textarea.dbmn-tx-edit') || this.querySelector('.dbmn-tx-details input');
                if (box) box.focus();
            });
        }
        _cancelEdit() { this._editShift(() => { this._editing = null; }, [], () => this.focus({ preventScroll: true })); }

        /**
         * Into Edit and out of it, moving, not jumping (James, 2026-12-19: "animate it just a little bit… subtle… when I
         * discard it should sort of do the reverse"). In: the input lifts away, the response slides off to the right,
         * the request grows into the room. Out (Discard, Run): the request shrinks back and the others come back in.
         * `leaving`: the panes the change takes away; `after`: once drawn. Sent (Run): the request gives a short pulse
         * first, as it goes.
         */
        _editShift(change, leaving, after, sent) {
            if (this._shifting) return;
            const reduce = !this._panesEl || typeof Element.prototype.animate !== 'function'
                || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
            const panes = () => (this._panesEl ? [...this._panesEl.querySelectorAll('.dbmn-tx-pane:not([hidden])')] : []);
            const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
            const AWAY = { input: 'translateY(-10px)', response: 'translateX(16px)', request: 'translateY(6px)' };
            const done = () => {
                this._shifting = false;
                const before = new Map(panes().map(el => [el.dataset.part, el.getBoundingClientRect()]));
                change();
                this._draw();
                if (after) after();
                if (reduce) return;
                panes().forEach(el => {
                    const was = before.get(el.dataset.part);
                    const now = el.getBoundingClientRect();
                    if (!now.width || !now.height) return;
                    if (!was) {
                        el.animate([{ opacity: 0, transform: AWAY[el.dataset.part] || 'none' }, { opacity: 1, transform: 'none' }],
                            { duration: 220, delay: 60, easing: EASE, fill: 'backwards' });
                        return;
                    }
                    const dx = was.left - now.left, dy = was.top - now.top, sx = was.width / now.width, sy = was.height / now.height;
                    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < 0.01 && Math.abs(sy - 1) < 0.01) return;
                    el.animate([
                        { transformOrigin: 'top left', transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: 0.85 },
                        { transformOrigin: 'top left', transform: 'none', opacity: 1 }
                    ], { duration: 240, easing: EASE });
                });
            };
            if (reduce) { done(); return; }
            this._shifting = true;
            const going = panes().filter(el => leaving.includes(el.dataset.part));
            going.forEach(el => el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: AWAY[el.dataset.part] }],
                { duration: 140, easing: 'ease-in', fill: 'forwards' }));
            const pane = sent ? this.querySelector('.dbmn-tx-pane.is-editing') : null;
            if (pane) pane.animate([{ transform: 'none' }, { transform: 'scale(0.992)' }, { transform: 'none' }], { duration: 160, easing: 'ease-out' });
            setTimeout(done, going.length || pane ? 150 : 0);
        }
        _sendEdit() {
            const e = this._editing;
            if (!e || !this._tx) return;
            if (e.text !== null) {
                try { JSON.parse(e.text); }
                catch (err) {
                    e.error = `Not valid JSON: ${err && err.message ? err.message : err}`;
                    this._mode.request = 'body';
                    this._drawPanes();
                    return;
                }
            }
            const clean = rows => rows.filter(r => r.name.trim() || r.value.trim()).map(r => ({ name: r.name.trim(), value: r.value }));
            const id = this._tx.id;
            // (sent: the request pulses as it goes, then the window goes back as Discard does)
            this._say('dbmn-transaction-resend', { id, ...(e.text !== null ? { body: e.text } : {}), details: { headers: clean(e.headers), query: clean(e.query) } });
            this._editShift(() => { if (this._editing === e) this._editing = null; }, [], () => this.focus({ preventScroll: true }), true);
        }
        set input(i) {
            const had = !!this._inputTable;
            this._input = i || null;
            // (the pane drawn, and still to be shown: its rows filled in; shown or gone: the panes drawn again)
            if (had && this._showing('input')) this._fillInput(); else this._drawPanes();
        }
        get input() { return this._input; }
        /**
         * One pane marked (the Requests table: the cell clicked, 'input' | 'request' | 'response'; null: none), until
         * told otherwise. Kept as the panes are drawn again; a pane not shown (a response not in yet) is marked when it is.
         */
        markPane(part) {
            this._marked = part || null;
            if (this._panesEl) this._panesEl.querySelectorAll('.dbmn-tx-pane').forEach(p => p.classList.toggle('is-marked', p.dataset.part === this._marked));
        }
        set editor(fn) { this._editor = typeof fn === 'function' ? fn : null; this._draw(); }
        /** #62: a right-click on a key in a JSON response offers "Create a rule for <key>…" (dbmn-transaction-create-rule). */
        set ruleMenu(on) { this._ruleMenu = !!on; }
        /**
         * #62: the rules on this request's endpoint ([{ when, reason?, flag, placeName }], or a function giving them when
         * the response is drawn): the keys they read are marked in the response, and a click on one asks for the rules
         * (dbmn-transaction-rules).
         */
        set ruleMarks(rules) { this._ruleMarks = rules || null; }
        /** The screen's editor has become ready: the panes drawn again in it (what is shown and the search kept). */
        refreshEditors() { this._drawPanes(); }

        connectedCallback() {
            this.setAttribute('role', this.hasAttribute('window') ? 'dialog' : 'region');
            this.setAttribute('aria-label', 'Transaction');
            if (!this.hasAttribute('tabindex')) this.tabIndex = -1;
            this.addEventListener('keydown', this._onKey);
            // As a window, Esc from anywhere on the page: focus is often left on the row clicked to open it, or on the
            // page after a redraw, and the window's own keydown never heard it (Esc failed 18 times in 20, 2026-11-25)
            if (this.hasAttribute('window')) document.addEventListener('keydown', this._onPageKey, true);
            this._draw();
        }
        disconnectedCallback() {
            this.removeEventListener('keydown', this._onKey);
            document.removeEventListener('keydown', this._onPageKey, true);
            this._dropEditors();
        }

        /*
         * As a window it is shown in the app's one modal (DbmnModal, headerless: James, 2026-11-25: "you built a custom
         * modal, and did NOT create a modal component!… Or use existing one!"). The modal owns the backdrop, the click
         * outside, Tab and focus; this keeps its own top line, Esc's first job (a full-window pane back) and its keys.
         */

        /** Focus inside the window (a button about to be drawn again)? Then it stays in the window, so Esc and ↑ ↓
            still reach it (a redrawn button takes focus away to the page: Esc did nothing after a Show toggle). */
        _holdsFocus() { const a = document.activeElement; return !!a && a !== this && this.contains(a); }
        _keepFocus(had) { if (had && !this.contains(document.activeElement)) this.focus({ preventScroll: true }); }
        /** #62: the menu for the key at this place in the response's text, if it is on one. */
        _keyMenu(text, offset, event) {
            const keys = window.ResponseKeyAt;
            const hit = keys ? keys.keyAt(text, offset) : null;
            if (!hit || !window.DbmnContextMenu || !event) return;
            let body = null;
            try { body = JSON.parse(text); } catch { /* keyAt read it */ }
            window.DbmnContextMenu.show(event, [{ id: 'rule', label: `Create a rule for ${hit.name}…`, icon: 'triangle-alert' }], id => {
                if (id !== 'rule') return;
                this._say('dbmn-transaction-create-rule', { path: hit.path, name: hit.name, when: keys.ruleLine(hit.path, hit.value), reason: keys.reasonPath(body) });
            });
        }
        _say(type, detail) { this.dispatchEvent(new CustomEvent(type, { bubbles: true, detail: detail || {} })); }
        get _sent() { return !!this._tx && this._tx.responseBody !== undefined; }
        /** Every part there is, side by side (James, 2026-11-25: no Show buttons; ⤢ zooms one, and that hides the
            others): its input rows when it has any, the request, the response once it is sent. */
        _editingNow() {
            return !!(this._editing && this._tx && this._editing.id === this._tx.id);
        }

        _showing(part) {
            if (!this._tx) return false;
            // (a new version has no response yet: none is shown, and none can be opened. James, 2026-12-19)
            if (part === 'response') return this._sent && !this._editingNow();
            // Input: when it has rows (James, 2026-11-25: "When there's no input we've got to hide the input section. So for a
            // get, this is showing."). Before its rows have come, a request that reads rows keeps the pane's place
            // (editing: the request alone. Its JSON is what is sent, not made again from the input rows)
            if (part === 'input' && this._editingNow()) return false;
            if (part === 'input') return this._input ? Array.isArray(this._input.rows) && this._input.rows.length > 0 : !!this._tx.rowStart;
            return true;
        }

        /**
         * Esc, heard on the page before anything else while this is a window: a full-window pane goes back first (the
         * docs say so), then the window closes. Not when a window opened over this one has it (a modal, a cell's detail:
         * Esc closes the one on top), nor in the editor's own find box (Esc closes that first).
         */
        _pageKey(e) {
            if (e.key !== 'Escape' || !this.isConnected || !this.hasAttribute('window')) return;
            const at = e.target && e.target.closest ? e.target : null;
            if (at && at.closest('.find-widget')) return;
            // (in the request's edit box: Esc leaves the edit as it is; Cancel puts it back)
            if (at && at.closest('textarea.dbmn-tx-edit, .dbmn-tx-edit-code')) {
                e.preventDefault(); e.stopPropagation();
                if (at.blur) at.blur();
                this.focus({ preventScroll: true });
                return;
            }
            // (the logs window opened from this one is on top: Esc closes that, and this stays)
            const logs = document.querySelector('.raw-logs-modal-overlay');
            if (logs) {
                e.preventDefault(); e.stopPropagation();
                if (window.rawTabHandler && window.rawTabHandler.closeLogsModal) window.rawTabHandler.closeLogsModal(); else logs.remove();
                return;
            }
            // (a window opened over this one, a cell's value: Esc closes that one, on top; this one's own modal holds it)
            if ([...document.querySelectorAll('[aria-modal="true"]')].some(m => !m.contains(this) && m !== this)) return;
            e.preventDefault();
            e.stopPropagation();
            if (this._max) { this._zoom(null); return; }
            this._say('dbmn-transaction-close');
        }

        _key(e) {
            const typing = e.target && (e.target.closest('input, textarea, select, [contenteditable="true"]') || e.target.closest('.dbmn-tx-editor'));
            if (e.key === 'Escape') {
                // (a window hears Esc on the page: _pageKey)
                if (this.hasAttribute('window')) return;
                if (this._max) { this._zoom(null); e.stopPropagation(); }
                return;
            }
            if (typing) return;
            if (e.key === 'ArrowUp' && this._tx && this._tx.previous) { e.preventDefault(); this._say('dbmn-transaction-move', { by: -1 }); }
            if (e.key === 'ArrowDown' && this._tx && this._tx.next) { e.preventDefault(); this._say('dbmn-transaction-move', { by: 1 }); }
        }

        _draw() {
            if (!this.isConnected) return;
            const had = this._holdsFocus() || document.activeElement === this;
            this._dropEditors();
            this.replaceChildren();
            const t = this._tx;
            if (!t) return;
            this.append(this._header(t));
            // (#62: a response a rule flagged (a 200 that failed) keeps its line: nothing else says why. A plain HTTP
            // error has none: its code says why when pointed at, and the response shows it. James, 2026-12-19)
            if (t.reason && t.rule) {
                const why = make('div', 'raw-card-reason dbmn-tx-reason raw-card-reason-test');
                const mark = make('span', 'dbmn-tx-glyph');
                if (window.Icons) window.Icons.setIcon(mark, 'triangle-alert');
                why.append(mark, make('span', 'raw-card-reason-text', t.reason));
                const note = make('span', 'raw-card-reason-note');
                const on = RULE_ON[t.ruleOn] ? ` (${RULE_ON[t.ruleOn]})` : '';
                note.append(`${t.http ? `The server answered ${t.http}; ` : ''}a rule flagged it: `, make('code', 'dbmn-tx-rule', t.rule), on);
                why.append(note);
                this.append(why);
            }
            this._panesEl = make('div', 'dbmn-tx-panes');
            this.append(this._panesEl);
            this._drawPanes();
            this._keepFocus(had);
        }

        _header(t) {
            const head = make('div', 'dbmn-tx-head');
            head.append(make('b', 'dbmn-tx-title', `${this._sent ? 'Transaction' : 'Request'} #${pad(t.n)}`));
            // (the versions next: where they are never moves, whichever is picked)
            const versionsAt = make('span', 'dbmn-tx-versions-at');
            head.append(versionsAt);
            const st = t.status || 'ready';
            const making = this._editingNow();
            if (!making) head.append(statusPill(t.fixed && st === 'completed' ? 'fixed' : st));
            // (why it failed is said when the HTTP code is pointed at, never a line that pushes the panes down; a click
            // opens the request's log. James, 2026-12-19: hitting the 400 to show a line, "I hate it… its Jaring too")
            const why = t.reason ? `${t.reason}${t.rule ? `. A rule flagged it: ${t.rule}${RULE_ON[t.ruleOn] ? ` (${RULE_ON[t.ruleOn]})` : ''}` : ''}` : '';
            const toLogs = () => this._say('dbmn-transaction-logs', { id: t.id });
            if (making) {
                // (a new version has not been sent: no status, code or times of its own)
            } else if (t.http) {
                const http = make(t.logs ? 'button' : 'span', `raw-http-status ${httpClass(t.http)}` + (t.logs ? ' dbmn-tx-http-logs' : ''), String(t.http));
                http.title = [why || t.httpText, t.logs ? 'Click for its log' : ''].filter(Boolean).join('\n');
                if (t.logs) { http.type = 'button'; http.addEventListener('click', toLogs); }
                head.append(http);
            } else if (why) {
                const info = iconButton('dbmn-tx-btn dbmn-tx-why', 'info', why + (t.logs ? '\nClick for its log' : ''));
                if (t.logs) info.addEventListener('click', toLogs); else info.disabled = true;
                head.append(info);
            }
            const facts = [];
            const rowsBack = isSql(t) ? sqlRowCount(t) : null;
            if (rowsBack !== null) facts.push(`${rowsBack.toLocaleString()} row${rowsBack === 1 ? '' : 's'}`);
            if (t.timeMs !== undefined && t.timeMs !== null) facts.push(`${t.timeMs}ms`);
            if (t.sent) facts.push(t.sent);
            if (t.rowStart) facts.push(`input rows ${Number(t.rowStart).toLocaleString()}–${Number(t.rowEnd || t.rowStart).toLocaleString()}`);
            if (!this._sent && t.method) facts.push(`${t.method} ${t.url || ''}`.trim());
            const said = make('span', 'dbmn-tx-facts', making ? '' : facts.join(' · '));
            said.title = making ? '' : facts.join(' · ');
            head.append(said);
            // (the versions, a menu: a request worked at may have a hundred. Each send, newest first, and New version from the
            // one shown. James, 2026-12-19: "just show it as a drop down… from that drop down you can go new")
            const versions = Array.isArray(this._full && this._full.versions) ? this._full.versions : [];
            const editing = this._editing && this._editing.id === t.id ? this._editing : null;
            if (versions.length > 1 && !editing) {
                const showing = this._version || (versions.find(v => v.current) || versions[versions.length - 1] || { version: 1 }).version;
                // (just the version: no count, no pencil. James, 2026-12-19; the menu says which were edited)
                const label = `v${showing}`;
                const pick = make('button', 'raw-view-mode-group dbmn-tx-versions');
                pick.type = 'button';
                pick.setAttribute('aria-haspopup', 'menu');
                pick.title = 'Versions: each time it was sent';
                pick.append(make('span', '', label));
                const caret = make('span', 'dbmn-tx-glyph');
                if (window.Icons) window.Icons.setIcon(caret, 'chevron-down');
                pick.append(caret);
                pick.addEventListener('click', () => {
                    if (!window.DbmnContextMenu) return;
                    const items = versions.slice().reverse().map(v => ({
                        id: `v${v.version}`, label: `v${v.version}${v.current ? ' · now' : ''}`,
                        detail: `${statusWord(v.fixed ? 'fixed' : v.status)}${v.http ? ` ${v.http}` : ''}${v.edited ? ' · edited' : ''}`,
                        checked: v.version === showing
                    }));
                    window.DbmnContextMenu.show(pick, items, id => {
                        const n = Number(String(id).slice(1));
                        if (n) { this._editing = null; this._pickVersion(n); }
                    });
                });
                versionsAt.append(pick);
            }
            head.append(make('span', 'dbmn-tx-spacer'));
            // Fewer buttons (James, 2026-12-19: "too many buttons"): no ↑ ↓ (the arrow keys move, as the tooltip says on
            // the rows), Logs an icon, and while a new version is made only what finishes it: Discard and Run
            if (editing) return this._closeButton(head);
            // (the search, on the same one line: what it finds is marked in every pane)
            const find = make('input', 'dbmn-modal-input dbmn-tx-search');
            find.type = 'search';
            find.placeholder = 'Search this transaction…';
            find.setAttribute('aria-label', 'Search this transaction');
            find.value = this._search;
            find.addEventListener('input', () => { this._search = find.value; this._searchPanes(); });
            // (Enter searches on, it never submits: in the modal's form it would close the window)
            find.addEventListener('keydown', e => { if (e.key === 'Enter') e.preventDefault(); });
            this._foundEl = make('span', 'dbmn-tx-found');
            this._foundEl.setAttribute('role', 'status');
            head.append(find, this._foundEl);
            // (Split is asked after Reprocess, by the host, as the batch's Reprocess asks it. James, 2026-12-19: "that
            // button should just come up AFTER we hit reprocess. Same modal as the other one")
            // (sign-in refused: a new token in one click, by the environment's own sign-in)
            if ((t.http === 401 || t.http === 403) && t.reprocess && !t.earlier) head.append(this._tokenButton(t));
            if (t.edit && this._sent && !isSql(t)) {
                const e = iconButton('btn btn-secondary dbmn-tx-action dbmn-tx-edit', 'pencil', t.earlier ? 'Showing an earlier version: pick the newest to edit' : 'Edit the request and send it again', 'Edit');
                e.disabled = !!t.earlier;
                e.addEventListener('click', () => this._startEdit());
                head.append(e);
            }
            if (t.reprocess) {
                const b = iconButton('btn btn-secondary dbmn-tx-action dbmn-tx-reprocess', 'refresh-cw', t.earlier ? 'Showing an earlier version: pick the newest to reprocess' : 'Reprocess this request', 'Reprocess');
                b.disabled = !!t.earlier;
                b.addEventListener('click', () => this._say('dbmn-transaction-reprocess', { id: t.id }));
                head.append(b);
            }
            if (t.logs) {
                const b = iconButton('dbmn-tx-btn dbmn-tx-logs', 'scroll-text', 'This request\'s logs');
                b.addEventListener('click', () => this._say('dbmn-transaction-logs', { id: t.id }));
                head.append(b);
            }
            return this._closeButton(head);
        }

        _closeButton(head) {
            if (this.hasAttribute('window')) {
                const x = iconButton('dbmn-tx-btn dbmn-tx-close', 'x', 'Close (Esc)');
                x.addEventListener('click', () => this._say('dbmn-transaction-close'));
                head.append(x);
            }
            return head;
        }

        _drawPanes() {
            const box = this._panesEl;
            if (!box || !this._tx) return;
            const had = this._holdsFocus();
            this._dropEditors();
            box.replaceChildren();
            box.classList.toggle('has-max', !!this._max);
            const t = this._tx;
            // (how the panes stand: the input rows across the top, the request and the response below; or two side by
            // side. A minimised pane shows only its heading: a bar, or, beside one still open, a strip at its side)
            const parts = ['input', 'request', 'response'].filter(part => this._showing(part));
            // (making a new version: the input above, the request the whole width below it, never minimised)
            const editingNow = this._editingNow();
            const stack = !this._max && (parts.length === 3 || (editingNow && parts.length === 2));
            const pair = this._max || editingNow ? [] : stack ? ['request', 'response'] : parts.length === 2 ? parts : [];
            box.classList.toggle('is-editing', editingNow);
            this._minAs = {};
            parts.forEach(part => {
                if (this._max || !MINIMISED[part] || (editingNow && part === 'request')) return;
                const other = pair.length === 2 && pair.includes(part) ? pair.find(x => x !== part) : null;
                this._minAs[part] = other && !MINIMISED[other] ? 'strip' : 'bar';
            });
            box.classList.toggle('is-stack', stack);
            box.classList.toggle('is-pair', !stack && pair.length === 2);
            box.classList.toggle('min-top', stack && !!this._minAs.input);
            box.classList.toggle('min-a', pair.length === 2 && !!this._minAs[pair[0]]);
            box.classList.toggle('min-b', pair.length === 2 && !!this._minAs[pair[1]]);
            if (this._showing('input') && this._minAs.input) {
                this._inputTable = null;
                box.append(this._pane('input', 'INPUT', null));
            } else if (this._showing('input')) {
                const pane = this._pane('input', 'INPUT', null);
                const table = document.createElement('dbmn-table');
                table.className = 'dbmn-tx-input';
                table.setAttribute('label', 'Input rows');
                pane.append(table);
                box.append(pane);
                this._inputTable = table;
                this._fillInput();
            } else {
                this._inputTable = null;
            }
            if (this._showing('request') && this._minAs.request) {
                box.append(this._pane('request', 'REQUEST', null));
            } else if (this._showing('request') && sqlOf(t)) {
                // (a query: the query as SQL, and its Details: the database and each {{variable}}'s value)
                const sql = sqlOf(t);
                const details = this._mode.request === 'details';
                const body = details ? { node: this._sqlRequestView(t, sql), text: this._sqlRequestText(t, sql) } : { text: sql.sql, language: 'sql' };
                box.append(this._pane('request', 'REQUEST', [['body', 'Query'], ['details', 'Details']], body, null, null));
            } else if (this._showing('request')) {
                const editing = this._editing && this._editing.id === t.id ? this._editing : null;
                const hasBody = editing ? editing.text !== null : !!t.requestBody;
                const details = this._mode.request === 'details' || (!hasBody && this._mode.request !== 'changes');
                const body = editing && !details ? null
                    : details ? { node: this._detailsView(t, editing), text: detailsText(editing ? Object.assign({}, t, { query: editing.query, requestHeaders: editing.headers }) : t) }
                    : withEncoding('request', shown(t.requestBody));
                const title = editing ? 'EDIT REQUEST' : t.earlier && t.requestBody === '' ? 'REQUEST (NOT KEPT)' : 'REQUEST';
                const changes = editing ? null : this._changesOf(t);
                const modes = hasBody || changes ? [['body', 'Body'], ['details', 'Details']].filter(([m]) => m === 'details' || hasBody) : null;
                if (modes && changes) modes.push(['changes', 'Changes']);
                const pane = this._pane('request', title, modes,
                    changes && this._mode.request === 'changes' ? { node: this._changesView(changes), text: changes.text } : body, null, null);
                if (editing && !details) pane.append(this._editBox(editing));
                if (editing) {
                    pane.classList.add('is-editing');
                    const warn = make('p', 'dbmn-tx-edit-warn');
                    warn.setAttribute('role', 'status');
                    const glyph = make('span', 'dbmn-tx-glyph');
                    if (window.Icons) window.Icons.setIcon(glyph, 'triangle-alert');
                    warn.append(glyph, make('span', 'dbmn-tx-edit-warn-text'));
                    pane.append(warn);
                    this._warnEl = warn;
                    this._checkTemplates();
                } else {
                    this._warnEl = null;
                }
                box.append(pane);
            }
            if (this._showing('response') && this._minAs.response) {
                box.append(this._pane('response', 'RESPONSE', null));
            } else if (this._showing('response')) {
                const sqlRows = isSql(t) ? sqlRowCount(t) : null;
                if (isSql(t) && sqlRows !== null) {
                    // (a query: its rows as JSON, and its Details: rows, time, the database, each column's type)
                    const details = this._mode.response === 'details';
                    const body = details ? { node: this._sqlResultView(t), text: lines(t.responseHeaders) } : withEncoding('response', shown(t.responseBody));
                    const title = `RESPONSE (${sqlRows.toLocaleString()} ROW${sqlRows === 1 ? '' : 'S'})`;
                    box.append(this._pane('response', title, [['body', 'Rows'], ['details', 'Details']], body, null, null));
                    if (!box.children.length) box.append(make('p', 'dbmn-tx-none', 'Nothing shown: pick Input, Request or Response above.'));
                    this._searchPanes();
                    this._keepFocus(had);
                    return;
                }
                const headers = this._mode.response === 'headers';
                const kind = bodyKind(t);
                const fmt = this._mode.format && kind.formats.some(f => f[0] === this._mode.format) ? this._mode.format : (kind.formats[0] || [])[0];
                let body;
                if (headers) body = { node: this._headersTable(pairs(t.responseHeaders), null), text: lines(t.responseHeaders) };
                else if (kind.kind === 'jsonl') body = fmt === 'pretty' ? withEncoding('response', { text: JSON.stringify(kind.records, null, 2), language: 'json' }) : withEncoding('response', { text: kind.lines.join('\n'), language: 'plaintext' }, true);
                else if (kind.kind === 'html') body = fmt === 'render' ? { html: String(t.responseBody), text: String(t.responseBody) } : fmt === 'text' ? { text: htmlText(String(t.responseBody)), language: 'plaintext' } : { text: String(t.responseBody), language: 'html' };
                else body = withEncoding('response', shown(t.responseBody));
                const modes = Array.isArray(t.responseHeaders) && t.responseHeaders.length ? [['body', 'Body'], ['headers', `Headers (${t.responseHeaders.length})`]] : null;
                const title = kind.kind === 'jsonl' ? `RESPONSE (JSONL · ${kind.records.length.toLocaleString()} record${kind.records.length === 1 ? '' : 's'}${kind.bad ? ` · ${kind.bad.toLocaleString()} line${kind.bad === 1 ? '' : 's'} not JSON` : ''})` : 'RESPONSE';
                box.append(this._pane('response', title, modes, body, headers ? null : kind.formats, fmt));
            }
            if (!box.children.length) box.append(make('p', 'dbmn-tx-none', 'Nothing shown: pick Input, Request or Response above.'));
            this._searchPanes();
            this._keepFocus(had);
        }

        _pane(part, title, modes, body, formats, format) {
            const min = this._minAs && this._minAs[part];
            const pane = make('section', 'dbmn-tx-pane' + (this._max === part ? ' is-max' : '') + (this._marked === part ? ' is-marked' : '') + (min ? ` is-min is-${min}` : ''));
            pane.dataset.part = part;
            if (this._max && this._max !== part) pane.hidden = true;
            const head = make('div', 'dbmn-tx-pane-head');
            head.append(make('b', 'dbmn-tx-pane-title', title));
            if (part === 'input') {
                const n = this._input && Array.isArray(this._input.rows) ? this._input.rows.length : null;
                if (n !== null) head.append(make('span', 'dbmn-tx-pane-note', `${n.toLocaleString()} row${n === 1 ? '' : 's'}`));
            }
            if (min) {
                // (only its heading; a click anywhere on it opens it again)
                head.append(make('span', 'dbmn-tx-spacer'));
                head.append(iconButton('dbmn-tx-btn dbmn-tx-restore', 'plus', `Show the ${part} again`));
                head.addEventListener('click', () => this._minimise(part, false));
                pane.append(head);
                return pane;
            }
            if (modes) {
                const seg = make('span', 'raw-view-mode-group dbmn-tx-modes');
                modes.forEach(([mode, label]) => {
                    const b = make('button', 'raw-view-mode-btn' + (this._mode[part] === mode ? ' active' : ''), label);
                    b.type = 'button';
                    b.dataset.mode = mode;
                    b.setAttribute('aria-pressed', String(this._mode[part] === mode));
                    b.addEventListener('click', () => { this._mode[part] = mode; this._drawPanes(); });
                    seg.append(b);
                });
                head.append(seg);
            }
            // (how the body reads: Lines / Pretty for JSON Lines, Raw / Render / Text for HTML, as Raw's card)
            if (formats && formats.length) {
                const seg = make('span', 'raw-view-mode-group dbmn-tx-formats');
                formats.forEach(([id, label, hint]) => {
                    const b = make('button', 'raw-view-mode-btn' + (format === id ? ' active' : ''), label);
                    b.type = 'button';
                    b.dataset.format = id;
                    if (hint) b.title = hint;
                    b.setAttribute('aria-pressed', String(format === id));
                    b.addEventListener('click', () => { this._mode.format = id; this._drawPanes(); });
                    seg.append(b);
                });
                head.append(seg);
            }
            if (body && body.encoding) {
                const seg = make('span', 'raw-view-mode-group dbmn-tx-encoding');
                const as = part === 'request' ? (this._sent ? 'as sent' : 'as it will be sent') : 'as received';
                [['encoded', 'Encoded', `The base64, ${as}`], ['decoded', 'Decoded', 'The base64 made readable, to look at: what is sent does not change']].forEach(([id, label, hint]) => {
                    const b = make('button', 'raw-view-mode-btn' + (body.encoding === id ? ' active' : ''), label);
                    b.type = 'button';
                    b.dataset.encoding = id;
                    b.title = hint;
                    b.setAttribute('aria-pressed', String(body.encoding === id));
                    b.addEventListener('click', () => { DECODED[part] = id === 'decoded'; this._drawPanes(); });
                    seg.append(b);
                });
                head.append(seg);
            }
            head.append(make('span', 'dbmn-tx-spacer'));
            // (a new version: what finishes it is on its own pane. James, 2026-12-19: "maybe they don't need to be at the top")
            const making = part === 'request' && this._editingNow() ? this._editing : null;
            if (making) {
                const discard = iconButton('btn btn-secondary dbmn-tx-action dbmn-tx-edit-cancel', null, 'Drop this new version', 'Discard');
                discard.addEventListener('click', () => this._cancelEdit());
                const run = iconButton('btn btn-primary dbmn-tx-action dbmn-tx-edit-send', 'play', 'Send the edited request (Ctrl+Enter)', 'Run');
                run.addEventListener('click', () => this._sendEdit());
                head.append(discard, run);
            }
            if (body && !making) {
                const copy = iconButton('dbmn-tx-btn dbmn-tx-copy', 'copy', `Copy the ${title.toLowerCase()}`);
                copy.addEventListener('click', () => this._copy(part, body.text));
                head.append(copy);
            }
            if (making) { /* (no copy, minimise or fill: Discard and Run) */ } else if (this._max !== part) {
                const shrink = iconButton('dbmn-tx-btn dbmn-tx-min', 'minus', `Minimise the ${part}`);
                shrink.addEventListener('click', () => this._minimise(part, true));
                head.append(shrink);
                // (anywhere on its heading minimises it too, as anywhere on a minimised one opens it; never its own
                //  controls. James, 2026-12-19: "I've got to click on the very special specific button")
                head.classList.add('is-foldable');
                head.title = `Click to minimise the ${part}`;
                head.addEventListener('click', event => {
                    if (event.target.closest('button, input, label, select, a, .raw-view-mode-group')) return;
                    this._minimise(part, true);
                });
            }
            const max = iconButton('dbmn-tx-btn dbmn-tx-max', this._max === part ? 'minimize-2' : 'maximize-2', this._max === part ? 'Put it back (Esc)' : 'Fill the window');
            max.setAttribute('aria-pressed', String(this._max === part));
            // (focus kept on the window: the panes are drawn again, and Esc must still reach it)
            max.addEventListener('click', () => this._zoom(this._max === part ? null : part));
            if (!making) head.append(max);
            pane.append(head);
            if (body) {
                const holder = make('div', 'dbmn-tx-editor');
                // (#62: the response's keys, right-clicked, make a rule)
                // (decoded: not the text a rule reads, so no rule is made or marked from it)
                const asReceived = body.encoding !== 'decoded';
                const menu = part === 'response' && asReceived && this._ruleMenu && body.language === 'json' ? (offset, event) => this._keyMenu(body.text, offset, event) : undefined;
                const keys = window.ResponseKeyAt;
                const rules = typeof this._ruleMarks === 'function' ? this._ruleMarks() : this._ruleMarks;
                const marks = part === 'response' && asReceived && body.language === 'json' && keys && keys.marksFor
                    ? keys.marksFor(body.text, rules, this._tx && this._tx.rule).map(m => Object.assign(m, { title: keys.markTitle(m) }))
                    : [];
                const onMark = () => this._say('dbmn-transaction-rules');
                const ed = !body.html && !body.node && this._editor ? this._editor(holder, { pane: part, text: body.text, language: body.language, menu, marks, onMark }) : null;
                if (body.node) {
                    holder.dataset.editor = 'node';
                    holder.append(body.node);
                } else if (body.html) {
                    // (rendered as the page would show it, its scripts taken out, in its own shadow root)
                    const view = make('div', 'dbmn-tx-render');
                    const shadow = view.attachShadow({ mode: 'open' });
                    shadow.innerHTML = '<style>:host{display:block;padding:12px;color:inherit}*{background:transparent!important;color:inherit!important}img{max-width:100%}table{border-collapse:collapse}th,td{border:1px solid rgba(128,128,128,.4);padding:4px 8px}</style>' + body.html;
                    shadow.querySelectorAll('script').forEach(n => n.remove());
                    holder.append(view);
                } else if (ed) {
                    this._editors.push(ed);
                    holder._dbmnEditor = ed;
                    holder.dataset.editor = 'monaco';
                } else {
                    holder.dataset.editor = 'text';
                    const pre = make('pre', 'dbmn-tx-code');
                    pre.dataset.language = body.language;
                    pre._dbmnText = body.text;
                    paint(pre, body.text, body.language);
                    if (marks.length) markText(pre, marks, onMark);
                    if (menu) pre.addEventListener('contextmenu', event => { const at = textOffset(pre, event); if (at !== null) { event.preventDefault(); menu(at, event); } });
                    holder.append(pre);
                }
                pane.append(holder);
            }
            return pane;
        }

        /**
         * The version shown against the one before it, when the shown one was edited: its body's lines, its headers and
         * its query parameters, each kept, taken out or put in. Null when there is nothing to compare.
         */
        _changesOf(t) {
            const versions = (this._full && Array.isArray(this._full.versions)) ? this._full.versions : [];
            if (versions.length < 2) return null;
            const showing = this._version || (versions.find(v => v.current) || versions[versions.length - 1]).version;
            const cur = versions.find(v => v.version === showing);
            const prev = versions.find(v => v.version === showing - 1);
            if (!cur || !prev || !cur.edited) return null;
            const full = this._full;
            const bodyOf = v => (v.current ? full.requestBody : v.requestBody);
            const before = bodyOf(prev), after = bodyOf(cur);
            const lines = before === null || after === null || before === undefined || after === undefined ? null
                : lineChanges(shown(before).text, shown(after).text);
            const headersOf = v => (v.current ? pairs(full.requestHeaders) : v.requestHeaders ? pairs(v.requestHeaders) : null);
            const queryOf = v => (v.current ? pairs(full.query) : v.query ? pairs(v.query) : null);
            const hb = headersOf(prev), ha = headersOf(cur), qb = queryOf(prev), qa = queryOf(cur);
            const headers = hb && ha ? pairChanges(hb, ha, true) : [];
            const query = qb && qa ? pairChanges(qb, qa, false) : [];
            const sign = { add: '+ ', del: '- ', same: '  ' };
            const text = [
                ...(query.length ? ['Query parameters', ...query.map(c => sign[c.op] + c.text), ''] : []),
                ...(headers.length ? ['Headers', ...headers.map(c => sign[c.op] + c.text), ''] : []),
                ...(lines ? lines.map(c => sign[c.op] + c.text) : [])
            ].join('\n');
            return { from: prev.version, to: cur.version, lines, headers, query, text };
        }

        /** The Changes view: what was taken out (red) and put in (green); long runs the same folded to a line. */
        _changesView(c) {
            const view = make('div', 'dbmn-tx-changes');
            view.append(make('div', 'dbmn-tx-changes-note', `What changed from v${c.from} to v${c.to}`));
            const row = (op, text) => {
                const line = make('div', `dbmn-tx-chg is-${op}`);
                line.append(make('span', 'dbmn-tx-chg-sign', op === 'add' ? '+' : op === 'del' ? '−' : ''), make('span', 'dbmn-tx-chg-text', text));
                return line;
            };
            const group = (title, list) => {
                if (!list.length) return;
                view.append(make('div', 'dbmn-tx-details-head', title.toUpperCase()));
                list.forEach(ch => view.append(row(ch.op, ch.text)));
            };
            group('Query parameters', c.query);
            group('Headers', c.headers);
            if (c.lines) {
                if (c.query.length || c.headers.length) view.append(make('div', 'dbmn-tx-details-head', 'BODY'));
                const CONTEXT = 3;
                const near = c.lines.map((l, i) => l.op !== 'same' || c.lines.slice(Math.max(0, i - CONTEXT), i + CONTEXT + 1).some(x => x.op !== 'same'));
                let folded = 0;
                const fold = () => { if (folded) view.append(make('div', 'dbmn-tx-chg is-fold', `… ${folded.toLocaleString()} line${folded === 1 ? '' : 's'} the same`)); folded = 0; };
                c.lines.forEach((l, i) => { if (near[i]) { fold(); view.append(row(l.op, l.text)); } else folded++; });
                fold();
                if (!c.lines.some(l => l.op !== 'same')) view.append(make('div', 'dbmn-tx-chg is-fold', 'The body is the same'));
            } else {
                view.append(make('div', 'dbmn-tx-chg is-fold', 'The body is too long to compare here'));
            }
            return view;
        }

        /** Get new token: the environment's own sign-in, for the environment this request went to. */
        _tokenButton(t, inRow) {
            // (in the header a button; on the Authorization row a link, on its one line. James, 2026-12-19)
            const b = iconButton(inRow ? 'dbmn-tx-link dbmn-tx-token' : 'btn btn-secondary dbmn-tx-action dbmn-tx-token', 'key-round', 'A new token for the environment, by its own sign-in; then Reprocess', 'Get new token');
            b.addEventListener('click', () => this._say('dbmn-transaction-token', { id: t.id }));
            return b;
        }

        /**
         * The request's Details as tables (James, 2026-12-19, from the mock): the method and URL, read only; the query
         * parameters; the headers, the sign-in one first, added when sent by the environment. Edited (a new version):
         * names and values in boxes, a row removed with its bin, one added below.
         */
        _detailsView(t, editing) {
            const view = make('div', 'dbmn-tx-details');
            const line = make('div', 'dbmn-tx-details-line');
            line.append(make('b', 'dbmn-tx-details-method', t.method || ''), make('span', 'dbmn-tx-details-url', t.url ? String(t.url).split('?')[0] : ''));
            const lock = make('span', 'dbmn-tx-details-lock');
            const glyph = make('span', 'dbmn-tx-glyph');
            if (window.Icons) window.Icons.setIcon(glyph, 'lock');
            lock.append(glyph, make('span', '', 'from the endpoint'));
            line.append(lock);
            view.append(line);
            const query = editing ? editing.query : pairs(t.query);
            const headers = editing ? editing.headers : pairs(t.requestHeaders);
            // (none: no section. James, 2026-12-19: "way too much space". Edited by value only: the endpoint names them)
            if (query.length) view.append(this._section('Query parameters', query, editing ? { rows: query, was: editing.was.query, valuesOnly: true } : null));
            const sign = make('tr', 'is-locked');
            const name = make('td', 'dbmn-tx-details-name', 'Authorization');
            const value = make('td', 'dbmn-tx-details-from');
            const lock2 = make('span', 'dbmn-tx-glyph');
            if (window.Icons) window.Icons.setIcon(lock2, 'lock');
            const from = make('span', 'dbmn-tx-details-fromtext', 'From the environment');
            value.title = 'Added when sent, by the environment\'s sign-in';
            value.append(lock2, from);
            // (only while editing: a run looked back at needs no new token. James, 2026-12-19)
            if (editing && this._sent) value.append(this._tokenButton(t, true));
            sign.append(name, value, make('td', 'dbmn-tx-details-act'));
            view.append(this._section('Headers', headers, editing ? { rows: headers, was: editing.was.headers, blank: true } : null, sign));
            return view;
        }

        /** One of the Details' tables: read, or (edit given) its rows in boxes. `first`: a row drawn before them. */
        /** A query's request Details: where it ran (from the environment), and each {{variable}}'s value as sent. */
        _sqlRequestView(t, sql) {
            const view = make('div', 'dbmn-tx-details');
            const line = make('div', 'dbmn-tx-details-line');
            line.append(make('b', 'dbmn-tx-details-method', 'SQL'), make('span', 'dbmn-tx-details-url', sqlDatabase(t)));
            const lock = make('span', 'dbmn-tx-details-lock');
            const glyph = make('span', 'dbmn-tx-glyph');
            if (window.Icons) window.Icons.setIcon(glyph, 'lock');
            lock.append(glyph, make('span', '', 'read only'));
            lock.title = 'Run read only: one SELECT, in a read-only transaction';
            line.append(lock);
            view.append(line);
            const values = Object.entries(sql.values).map(([name, value]) => ({ name, value: String(value) }));
            if (values.length) view.append(this._section('Values', values, null));
            return view;
        }
        _sqlRequestText(t, sql) {
            const values = Object.entries(sql.values);
            return [`SQL ${sqlDatabase(t)}`.trim(), ...(values.length ? ['', 'Values', ...values.map(([k, v]) => `  ${k} = ${v}`)] : [])].join('\n');
        }
        /** A query's response Details: rows, time and the database; then its columns, each with its type. */
        _sqlResultView(t) {
            const view = make('div', 'dbmn-tx-details');
            const { result, columns } = sqlFacts(t);
            if (result.length) view.append(this._section('Result', result, null));
            if (columns.length) {
                const sect = this._section('Columns', columns, null);
                const ths = sect.querySelectorAll('th');
                if (ths[0]) ths[0].textContent = 'Column';
                if (ths[1]) ths[1].textContent = 'Type';
                view.append(sect);
            }
            return view;
        }

        _section(title, rows, edit, first) {
            const sect = make('div', 'dbmn-tx-details-section');
            const head = make('div', 'dbmn-tx-details-head');
            head.append(make('b', '', title.toUpperCase()));
            if (!edit) head.append(make('span', 'dbmn-tx-pane-note', String(rows.length)));
            sect.append(head);
            const table = make('table', 'dbmn-tx-kv');
            const top = make('tr');
            top.append(make('th', '', 'Name'), make('th', '', 'Value'), make('th', 'dbmn-tx-details-act', ''));
            table.append(top);
            if (first) table.append(first);
            // (edited headers: an empty row always last, never an Add button; typed in, another follows. One left empty is
            // not sent)
            const empty = row => !!row && !String(row.name || '').trim() && !String(row.value || '').trim();
            const spare = () => {
                if (!edit || !edit.blank || empty(rows[rows.length - 1])) return false;
                rows.push({ name: '', value: '' });
                edit.was.push(null);
                return true;
            };
            spare();
            const draw = (row, i) => {
                const tr = make('tr');
                if (edit) {
                    const was = edit.was[i];
                    const mark = () => tr.classList.toggle('is-changed', !was ? !empty(row) : was.name !== row.name || was.value !== row.value);
                    const cell = (key, label) => {
                        const td = make('td');
                        const input = make('input', 'dbmn-modal-input dbmn-tx-kv-input');
                        input.value = row[key];
                        input.spellcheck = false;
                        input.setAttribute('aria-label', `${title}: ${label}`);
                        input.addEventListener('input', () => { row[key] = input.value; mark(); bin.hidden = last(); if (spare()) draw(rows[rows.length - 1], rows.length - 1); this._checkTemplates(); });
                        input.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); this._sendEdit(); } });
                        td.append(input);
                        return td;
                    };
                    const act = make('td', 'dbmn-tx-details-act');
                    const bin = iconButton('dbmn-tx-btn dbmn-tx-kv-remove', 'trash-2', `Remove ${row.name || 'this row'}`);
                    // (the empty last row: nothing to remove)
                    const last = () => !!edit.blank && row === rows[rows.length - 1] && empty(row);
                    bin.hidden = last();
                    if (edit.valuesOnly) {
                        tr.append(make('td', 'dbmn-tx-details-name', row.name), cell('value', 'value'), act);
                    } else {
                        bin.addEventListener('click', () => { edit.rows.splice(i, 1); edit.was.splice(i, 1); this._drawPanes(); });
                        act.append(bin);
                        tr.append(cell('name', 'name'), cell('value', 'value'), act);
                    }
                    mark();
                } else {
                    const secret = SECRET.test(row.name);
                    const value = make('td', '');
                    if (secret) {
                        const masked = make('span', 'dbmn-tx-kv-mask', '••••••••');
                        const show = iconButton('dbmn-tx-btn dbmn-tx-kv-show', 'eye', 'Show the value');
                        show.addEventListener('click', () => { value.replaceChildren(make('span', '', row.value)); });
                        value.append(masked, show);
                    } else {
                        value.textContent = row.value;
                        value.title = row.value;
                    }
                    tr.append(make('td', 'dbmn-tx-details-name', row.name), value, make('td', 'dbmn-tx-details-act'));
                }
                table.append(tr);
            };
            rows.forEach(draw);
            if (!rows.length && !first && !edit) {
                const none = make('tr');
                const td = make('td', 'dbmn-tx-kv-none', 'None');
                td.colSpan = 3;
                none.append(td);
                table.append(none);
            }
            sect.append(table);
            return sect;
        }

        /** Response headers, the same table as the request's, read only. */
        _headersTable(rows) {
            const view = make('div', 'dbmn-tx-details');
            view.append(this._section('Headers', rows, null));
            return view;
        }

        /** The request's JSON in a box to edit; what is wrong with it, under it, once Send has found it isn't JSON. */
        _editBox(editing) {
            const holder = make('div', 'dbmn-tx-editor dbmn-tx-edit-holder');
            const changed = text => {
                editing.text = text;
                if (editing.error) { editing.error = ''; const n = holder.querySelector('.dbmn-tx-edit-error'); if (n) n.remove(); }
                this._checkTemplates();
            };
            // (the read view's editor, editable: the JSON coloured as it is typed. James, 2026-12-19: "We need syntax
            // highlighting on the request body". A plain box while Monaco is not loaded)
            const code = make('div', 'dbmn-tx-edit-code');
            const ed = this._editor ? this._editor(code, {
                pane: 'request', text: editing.text, language: 'json', editable: true,
                onChange: changed, onSubmit: () => this._sendEdit(), onEscape: () => this.focus({ preventScroll: true })
            }) : null;
            if (ed) {
                this._editors.push(ed);
                code._dbmnEditor = ed;
                holder.dataset.editor = 'monaco';
                holder.append(code);
            } else {
                const area = make('textarea', 'dbmn-modal-input dbmn-tx-edit');
                area.value = editing.text;
                area.spellcheck = false;
                area.setAttribute('aria-label', 'The request\'s JSON');
                area.addEventListener('input', () => changed(area.value));
                area.addEventListener('keydown', e => {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); this._sendEdit(); }
                });
                holder.append(area);
            }
            if (editing.error) {
                const err = make('p', 'dbmn-tx-edit-error', editing.error);
                err.setAttribute('role', 'alert');
                holder.append(err);
            }
            return holder;
        }

        /**
         * A template's {{ … }} in the edit: said, not refused (James, 2026-12-19: "we just send the literal… warn them hey
         * template shouldn't be used here"). An edited request is sent as typed; nothing in it is filled in.
         */
        _checkTemplates() {
            const line = this._warnEl;
            const e = this._editing;
            if (!line || !e) return;
            const TAG = /\{\{[^{}]*\}\}/;
            const texts = [e.text || ''].concat((e.headers || []).concat(e.query || []).flatMap(r => [r.name, r.value]));
            const found = texts.map(t => TAG.exec(String(t || ''))).find(Boolean);
            line.hidden = !found;
            const said = line.querySelector('.dbmn-tx-edit-warn-text');
            if (found && said) said.textContent = `${found[0].length > 40 ? found[0].slice(0, 37) + '…}}' : found[0]} is sent as typed: templates aren't filled in here. Put in the value itself.`;
        }

        /**
         * One part fills the window (⤢), or they go back side by side: the panes move to their new places, not jump
         * (James, 2026-11-25: "animate that at least a little bit"). Each pane slides and grows from where it was.
         */
        _zoom(part) { this._moving(() => { this._max = part; }); }

        /**
         * A pane minimised to its heading, or opened again (James, 2026-12-19): the Request folds away to the left, the
         * Response to the right, the Input up; the others grow into the room, all moving, not jumping.
         */
        _minimise(part, on) { this._moving(() => { MINIMISED[part] = !!on; }); }

        /** The panes laid out again by `change`, each moving from where it was to where it is now. */
        _moving(change) {
            const before = new Map();
            (this._panesEl ? [...this._panesEl.querySelectorAll('.dbmn-tx-pane:not([hidden])')] : []).forEach(el => before.set(el.dataset.part, { rect: el.getBoundingClientRect(), min: el.classList.contains('is-min') }));
            change();
            this._drawPanes();
            this.focus({ preventScroll: true });
            if (!this._panesEl || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
            this._panesEl.querySelectorAll('.dbmn-tx-pane:not([hidden])').forEach(el => {
                const was = before.get(el.dataset.part);
                const now = el.getBoundingClientRect();
                if (!was || !now.width || !now.height || typeof el.animate !== 'function') return;
                const r = was.rect;
                const dx = r.left - now.left, dy = r.top - now.top, sx = r.width / now.width, sy = r.height / now.height;
                if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < 0.01 && Math.abs(sy - 1) < 0.01) return;
                // (a pane that has just changed shape, opened or minimised, fades in as it arrives)
                const changed = was.min !== el.classList.contains('is-min');
                el.animate([
                    { transformOrigin: 'top left', transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: changed ? 0.25 : 0.85 },
                    { transformOrigin: 'top left', transform: 'none', opacity: 1 }
                ], { duration: 240, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
            });
        }

        _fillInput() {
            const table = this._inputTable;
            const got = this._input;
            if (!table || !got) return;
            const columns = Array.isArray(got.columns) ? got.columns : [];
            table.columns = columns.map((name, i) => ({ id: String(i), name: String(name) }));
            table.rows = (got.rows || []).map(row => columns.map((c, i) => String(row[i] ?? '')));
            if (this._search) table.search = this._search;
        }

        /** The search marked in each pane (or given to the screen's editor), and how many it found. */
        _searchPanes() {
            const needle = this._search.trim().toLowerCase();
            let found = 0;
            (this._panesEl ? this._panesEl.querySelectorAll('.dbmn-tx-editor') : []).forEach(holder => {
                if (holder._dbmnEditor) { if (holder._dbmnEditor.search) holder._dbmnEditor.search(this._search); return; }
                const pre = holder.querySelector('pre');
                if (!pre) return;
                const text = pre._dbmnText || '';
                if (!needle) { paint(pre, text, pre.dataset.language); return; }
                const low = text.toLowerCase();
                const parts = [];
                let at = 0;
                for (let i = low.indexOf(needle); i !== -1 && found < 5000; i = low.indexOf(needle, i + needle.length)) {
                    parts.push(document.createTextNode(text.slice(at, i)), make('mark', 'dbmn-tx-hit', text.slice(i, i + needle.length)));
                    at = i + needle.length;
                    found++;
                }
                parts.push(document.createTextNode(text.slice(at)));
                pre.replaceChildren(...parts);
            });
            if (this._inputTable) this._inputTable.search = this._search;
            if (this._foundEl) this._foundEl.textContent = needle && !this._editor ? `${found.toLocaleString()} found` : '';
            const first = this._panesEl && this._panesEl.querySelector('mark.dbmn-tx-hit');
            if (first && first.scrollIntoView) first.scrollIntoView({ block: 'nearest' });
        }

        _copy(what, text) {
            const t = this._tx;
            if (what === 'all') {
                const req = t.requestBody ? shown(t.requestBody).text : '';
                text = [detailsText(t), req, this._sent ? `\nResponse ${t.http || ''}\n${lines(t.responseHeaders)}\n\n${shown(t.responseBody).text}` : ''].filter(Boolean).join('\n\n');
            }
            const done = ok => this._say('dbmn-transaction-copied', { what, ok: !!ok });
            if (window.DbmnClipboard && window.DbmnClipboard.writeText) Promise.resolve(window.DbmnClipboard.writeText(text)).then(done, () => done(false));
            else done(false);
        }

        _dropEditors() {
            this._editors.forEach(ed => { try { if (ed && ed.dispose) ed.dispose(); } catch { /* the editor is gone */ } });
            this._editors = [];
        }
    }
    customElements.define('dbmn-transaction', DbmnTransaction);
    window.DbmnStatusPill = { pill: statusPill, word: statusWord };
})();
