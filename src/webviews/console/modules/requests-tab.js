// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The Console's Requests tab (#466): the shared Requests table (shared/dbmn-requests.js, the same one Run Batch's
 * Review shows) on the stored run (console.controller.ts handleRequests). What is the Console's own is here: the
 * tab (createDynamicTabs lists it, switchTab → onSwitchTab), its count on the heading, the logs window (the Raw
 * tab's), Reprocess, the input rows from the Input tab's data. A Run API opens nothing by itself: its request opens when clicked.
 * Raw stays beside it until the transaction window has its card's views.
 */
(function () {
    'use strict';
    // (a Run API just opens the Console: nothing opens over it by itself. The window opens when a request is clicked,
    //  on Review or the Requests tab. James, 2026-11-25: "Run API is different to Batch. Run API should just open
    //  console." The auto-open was ours, copied from Raw's card, never his)

    const post = message => window.vscode && window.vscode.postMessage(message);
    const pad = n => String(n ?? '').padStart(3, '0');
    const state = { requests: null, total: 0, onTab: false };

    function panel() {
        let node = document.getElementById('requests-tab-content');
        if (!node) {
            const host = document.querySelector('#report-container .tab-content');
            if (!host) return null;
            node = document.createElement('div');
            node.className = 'requests-tab-content hidden';
            node.id = 'requests-tab-content';
            host.appendChild(node);
        }
        return node;
    }

    /** Its input rows, from the Input tab's data: columns and values. */
    function inputOf(row) {
        const data = window.dynamicReportManager && window.dynamicReportManager.rawData && window.dynamicReportManager.rawData.inputData;
        if (!Array.isArray(data) || row.rowStart === null || row.rowStart === undefined) return null;
        const slice = data.slice(row.rowStart - 1, (row.rowEnd ?? row.rowStart));
        if (!slice.length) return null;
        const first = slice[0];
        if (Array.isArray(first)) return { columns: first.map((_, i) => `Column ${i + 1}`), rows: slice };
        const names = Object.keys(first || {});
        // (a column with functions: its file value is named name.in. input-in-out.js)
        const label = name => (window.InputInOut ? window.InputInOut.label(name, names) : name);
        return { columns: names.map(label), rows: slice.map(r => names.map(n => (r && r[n] !== undefined && r[n] !== null ? String(r[n]) : ''))) };
    }

    /* ── The run as the page holds it: each request's response is the one Completed and Errors are made from ── */

    /**
     * Where each request's response sits in the page's list: by its id, and by its file's name. A response loaded from
     * storage (the run's first load, a reload) is named after its file (response-data-extractor.ts), not the request's
     * id; one told live carries the id. Made again when the list is new or its length changed.
     */
    const place = { list: null, length: -1, at: new Map(), byFile: new Map() };
    const idOf = response => response && response.metadata ? response.metadata.executionId : undefined;
    const fileOf = response => response && response.metadata ? response.metadata.sourceFile : undefined;
    function placeOf(list, record) {
        const at = place.at.get(record.id);
        if (at !== undefined && idOf(list[at]) === record.id) return at;
        const byFile = record.responseName ? place.byFile.get(record.responseName) : undefined;
        if (byFile !== undefined && fileOf(list[byFile]) === record.responseName) return byFile;
        return undefined;
    }
    function responseOf(record) {
        const m = window.dynamicReportManager;
        const list = m && m.rawData && Array.isArray(m.rawData.responses) ? m.rawData.responses : null;
        if (!list || !record) return null;
        // (made again only when the list is another or its length changed: a result replacing a request's stub keeps its
        //  place and its id, and a request not in the list yet must not cost a walk of the list each time it is drawn)
        if (place.list !== list || place.length !== list.length) {
            place.list = list;
            place.length = list.length;
            place.at = new Map();
            place.byFile = new Map();
            list.forEach((r, i) => {
                const id = idOf(r), file = fileOf(r);
                if (id !== undefined && id !== null) place.at.set(id, i);
                if (file) place.byFile.set(file, i);
            });
        }
        const at = placeOf(list, record);
        const found = at === undefined ? null : list[at];
        // (a request not answered yet: the page's stub for it has no body)
        return found && found.data !== null && found.data !== undefined ? found : null;
    }

    /** Headers never shown as they are (request-rows.ts SECRET_HEADERS). */
    const SECRET = new Set(['authorization', 'proxy-authorization', 'cookie', 'set-cookie', 'x-api-key', 'api-key', 'apikey']);
    const PREVIEW = 200;
    /** A response's body as the host gives it as text: a JSON Lines body as its lines, else its JSON (stored-run-requests.ts). */
    function bodyText(response) {
        const data = response.data;
        const format = response.format;
        if (format && format.kind === 'jsonl' && Array.isArray(data)) {
            const lines = data.map(record => JSON.stringify(record));
            (format.invalid || []).slice().sort((a, b) => a.line - b.line).forEach(bad => lines.splice(Math.min(Math.max(0, bad.line - 1), lines.length), 0, String(bad.text ?? '')));
            return lines.join('\n');
        }
        return typeof data === 'string' ? data : JSON.stringify(data);
    }
    /**
     * The start of a value written as JSON, no longer than `limit`: walked only as far as it needs, so a response of
     * thousands of records costs what its first few do.
     */
    function jsonStart(value, limit) {
        let out = '';
        const add = text => { out += text; return out.length < limit; };
        const walk = v => {
            if (v === null || typeof v !== 'object') return add(v === undefined ? 'null' : JSON.stringify(v));
            if (Array.isArray(v)) {
                if (!add('[')) return false;
                for (let i = 0; i < v.length; i++) { if ((i && !add(',')) || !walk(v[i])) return false; }
                return add(']');
            }
            if (!add('{')) return false;
            let first = true;
            for (const key of Object.keys(v)) {
                if (v[key] === undefined || typeof v[key] === 'function') continue;
                if ((!first && !add(',')) || !add(JSON.stringify(key) + ':') || !walk(v[key])) return false;
                first = false;
            }
            return add('}');
        };
        walk(value);
        return out;
    }
    /**
     * A response's body as text for the search: made the first time a search reaches it and kept with it, so the next
     * keystroke doesn't write every body out again (a smooth screen first, memory after: James, 2026-12-09).
     */
    const searched = new WeakMap();
    function searchText(response) {
        let text = searched.get(response);
        if (text === undefined) { text = bodyText(response); searched.set(response, text); }
        return text;
    }
    /** What the Response cell shows: the start of the body on one line, its records counted, its content type. */
    function summaryOf(response) {
        const headers = response.headers && typeof response.headers === 'object' ? response.headers : {};
        const responseHeaders = Object.entries(headers).map(([name, value]) => ({
            name, value: SECRET.has(name.toLowerCase()) ? '••••' : (Array.isArray(value) ? value.join(', ') : String(value ?? ''))
        }));
        const typeHeader = responseHeaders.find(h => h.name.toLowerCase() === 'content-type');
        const data = response.data;
        const jsonl = response.format && response.format.kind === 'jsonl';
        const head = (jsonl || typeof data === 'string' ? bodyText(response).slice(0, PREVIEW * 4) : jsonStart(data, PREVIEW + 1)).replace(/\s+/g, ' ').trim();
        return {
            response: {
                preview: head.length > PREVIEW ? head.slice(0, PREVIEW) + '…' : head,
                items: !jsonl && Array.isArray(data) ? data.length : null,
                bytes: null,
                contentType: typeHeader ? typeHeader.value : null
            },
            responseHeaders
        };
    }

    function viewLogs(row) {
        post({ type: 'console.get_transaction_log', correlationId: `log_${Date.now()}`, timestamp: Date.now(), source: 'webview', target: 'extension',
            payload: { logFilePath: null, executionId: row.id, transactionIndex: row.n } });
        // (the Raw tab's logs window shows the answer: console-page.js routes console.transaction_log_response to it)
        if (window.rawTabHandler && window.rawTabHandler.showLogsModal) window.rawTabHandler.showLogsModal(`Request #${pad(row.n)}`, '// Loading logs...');
    }
    /**
     * Send one request again: in a batch, in place (the host keeps what it had as the version before); a single run (no
     * batch) on its own. `body`: its JSON edited in the transaction window, sent in place of what was sent (James,
     * 2026-12-19).
     */
    function reprocess(row, body, details) {
        // (one that holds several records: the host asks first, sent again or split, as the batch's Reprocess asks)
        const edited = typeof body === 'string' || !!details;
        post({ type: 'retryMember', correlationId: `retry_${Date.now()}`, timestamp: Date.now(), source: 'webview', target: 'extension',
            payload: { executionId: row.id, batchId: window.currentBatchId || '', n: row.n, ...(typeof body === 'string' ? { body } : {}), ...(details ? { details } : {}) } });
        // (Reprocessing, or Splitting, is said by the host once it knows which)
        if (edited && window.DbmnToast) window.DbmnToast.info(`Sending a new version of request #${pad(row.n)}`);
    }
    /** Get new token: the environment the request went to signs in again, as its own page does (James, 2026-12-19). */
    function token(row) {
        post({ type: 'getNewToken', correlationId: `token_${Date.now()}`, timestamp: Date.now(), source: 'webview', target: 'extension',
            payload: { executionId: row.id, batchId: window.currentBatchId || '' } });
    }
    /** One request split into a request per record, and sent (no confirm: James, 2026-12-19). */
    function split(row) {
        post({ type: 'splitMember', correlationId: `split_${Date.now()}`, timestamp: Date.now(), source: 'webview', target: 'extension',
            payload: { executionId: row.id, batchId: window.currentBatchId || '' } });
        if (window.DbmnToast) window.DbmnToast.info(`Splitting request #${pad(row.n)}`);
    }

    function onCounts({ total }) {
        state.total = total;
        const heading = document.getElementById('run-heading');
        if (heading && heading.has && heading.has('requests') && heading.setCount) heading.setCount('requests', total);
    }

    /** The table: made the first time it is needed (the tab), inside the tab's panel. */
    function requests() {
        if (state.requests) return state.requests;
        const node = panel();
        if (!node || !window.DbmnRequests) return null;
        state.requests = window.DbmnRequests.mount(node, {
            post, input: inputOf, logs: viewLogs, counts: onCounts,
            // (the ★ by the box: the tab's saved searches, kept with the endpoint's Views by the host)
            savedSearches: searches => post({ type: 'console.views.searches', tab: 'requests', searches }),
            // (a header or query parameter added as a column, or taken out: kept with the endpoint's Views by the host)
            addedColumns: added => post({ type: 'console.views.added', tab: 'requests', added }),
            // (the Views button: standard Views, each a Status filter; drawn by DbmnRequests, as on Review)
            views: true,
            // (a column moved or resized: the table's order and set widths, kept the same way)
            layout: layout => post({ type: 'console.views.layout', tab: 'requests', layout }),
            // (the run held in the page: every request's row in memory, its response the page's own, as Completed's)
            held: { of: responseOf, summary: summaryOf, text: searchText },
            // (the Console's Monaco in the window's panes: it loads it itself, design system)
            editor: window.ConsoleEditor ? window.ConsoleEditor.make : null,
            whenEditorReady: window.ConsoleEditor ? window.ConsoleEditor.whenReady : null,
            // (#62: a key right-clicked in a response: the host asks how the rule reads and where it is saved)
            createRule: (row, key) => post({ type: 'console.rules.create', correlationId: `rule_${Date.now()}`, timestamp: Date.now(), source: 'webview', target: 'extension',
                payload: { executionId: row.id, path: key.path, name: key.name, when: key.when, reason: key.reason } }),
            // (#62: the rules on the run's endpoint, their keys marked in a response; a click on one opens them over it)
            ruleMarks: () => (window.ConsoleRules ? window.ConsoleRules.marks() : []),
            openRules: () => { if (window.ConsoleRules) window.ConsoleRules.open({ over: true }); },
            // (a single run's request too: it is sent again on its own. James, 2026-12-19)
            reprocess: (row, body, details) => reprocess(row, body, details), token: row => token(row), canReprocess: row => ['error', 'warning', 'cancelled'].includes(row.status),
            // (a single run's request too: its records sent one by one. James, 2026-12-19)
            split: row => split(row), canSplit: () => true
        });
        carryOn();
        return state.requests;
    }

    /** switchTab: the Requests tab is this module's; any other hides it. */
    function onSwitchTab(tabName) {
        const node = panel();
        state.onTab = tabName === 'requests';
        if (!state.onTab) {
            if (node) node.classList.add('hidden');
            if (state.requests) state.requests.shown(false);
            return false;
        }
        const heading = document.getElementById('run-heading');
        if (heading) heading.active = 'requests';
        const toolbar = document.getElementById('report-toolbar');
        if (toolbar) toolbar.style.display = 'none';
        document.getElementById('table-container')?.classList.add('hidden');
        document.getElementById('console-table')?.classList.add('hidden');
        document.getElementById('info-tab-content')?.classList.add('hidden');
        document.getElementById('links-tab-content')?.classList.add('hidden');
        document.getElementById('empty-state')?.classList.add('hidden');
        const r = requests();
        if (node) node.classList.remove('hidden');
        if (r) r.shown(true);
        return true;
    }

    // The Console hidden (another Hub tab, a minimised window): no reloads until it is seen again
    document.addEventListener('visibilitychange', () => {
        if (state.requests) state.requests.shown(document.visibilityState === 'visible' && state.onTab);
    });

    // The tab's count from the start, and live from then on: the table is made (unseen) to hear it.
    // On load: this script comes before console-page.js, which holds the host's messenger (window.vscode)
    window.addEventListener('load', () => { requests(); post({ type: 'console.requests.counts' }); });

    // The tab's saved searches: asked for once the endpoint is known (its settings have come), and whenever the host
    // says the list again (after a save here)
    window.addEventListener('message', event => {
        const m = event.data;
        if (!m) return;
        if (m.type === 'REPORT_SETTINGS_LOADED' && m.endpointId) post({ type: 'console.views.list', tab: 'requests' });
        else if (m.type === 'console.views' && m.tab === 'requests') {
            const r = requests();
            if (r && Array.isArray(m.searches)) r.savedSearches = m.searches;
            // (the list as kept; the same as the table has after its own change, so nothing is drawn again for that)
            if (r && Array.isArray(m.added) && JSON.stringify(m.added) !== JSON.stringify(r.addedColumns)) r.addedColumns = m.added;
            // (after the added columns, so each has its place and its width)
            if (r && m.layout && typeof m.layout === 'object') r.layout = m.layout;
            // (added columns build the columns again: Review's widths and sort put back on them)
            if (Array.isArray(m.added)) carryOn();
        } else if (m.type === 'console.carryOn') {
            // (this script comes before console-page.js, whose listener keeps it: kept here first)
            window.consoleCarryOn = m.payload || null;
            carryOn();
        }
    });

    /**
     * #470: this Console took its Run Batch tab's place at Execute. What Review showed (window.consoleCarryOn: its search,
     * scroll, sort and every column's width as drawn) is put on this table, so the swap shows no jump (James, 2026-12-10:
     * "after hitting execute the screen should NOT CHANGE AT ALL"). Applied as each piece is ready (the table, then the
     * endpoint's added columns, which build the columns again), and let go after the first rows: a later read of the run
     * (console.report_refreshed) doesn't put the search or the scroll back.
     */
    function carryOn() {
        const c = window.consoleCarryOn;
        const r = state.requests;
        if (!c || !r || !r.table) return;
        const t = r.table;
        if (c.widths || c.sort) {
            const layout = t.layout || {};
            t.layout = Object.assign({}, layout, { widths: Object.assign({}, layout.widths, c.widths || {}), sort: c.sort || layout.sort || null });
        }
        // (Review's plan: the requests not made yet stay listed, Planned, until the run makes each)
        if (c.plan && !state.planGiven) { state.planGiven = true; r.planned = c.plan; }
        if (typeof c.search === 'string' && c.search && t.search !== c.search) t.search = c.search;
        if (c.scrollTop > 0) {
            const scroll = t.querySelector(':scope > .dbmn-table-scroll');
            if (scroll) scroll.scrollTop = c.scrollTop;
        }
        if (!state.carryTimer) state.carryTimer = setTimeout(() => { window.consoleCarryOn = null; }, 3000);
    }
    window.addEventListener('message', event => {
        const m = event.data;
        // (the run over, made or not: Review's plan goes, and with it any request the run never made (stopped, cancelled))
        if (m && m.type === 'status_update' && m.payload && state.planGiven && state.requests
            && /^(completed|cancelled|canceled|stopped|failed|error)/i.test(String(m.payload.status || ''))) state.requests.planned = null;
        // (the first rows: the scroll can only be put back once there is something to scroll)
        if (m && m.type === 'console.requests.records' && window.consoleCarryOn) requestAnimationFrame(carryOn);
    });

    /**
     * The full transaction for a request seen on another tab (an Input, Completed or Error row's right-click, "View
     * full transaction"): its window from the Console's own record of it, the bodies from the host. No ↑ ↓ there.
     * (design system, for Raw's retirement, B22)
     */
    function openFor(response) {
        const meta = (response && response.metadata) || {};
        const id = meta.executionId;
        const r = requests();
        if (!id || !r) return false;
        const status = String(response.status || meta.status || '').toLowerCase();
        // (its input rows: where the Console's record of the run puts them, as Raw's window found them)
        const raw = window.rawTabHandler;
        const info = raw && raw.execIdToRowInfo && raw.execIdToRowInfo.get(id);
        const start = info && info.rowStart !== undefined ? Number(info.rowStart) : (meta.rowStart !== undefined ? Number(meta.rowStart) : null);
        const count_ = info && info.rows !== undefined ? parseInt(info.rows, 10) || 1 : (meta.rows !== undefined ? parseInt(meta.rows, 10) || 1 : 1);
        const reasons = window.ConsoleErrorReason;
        // #62: an error a response rule flagged as a Warning shows as one
        const rule = reasons && reasons.ruleOf ? reasons.ruleOf(response) : null;
        r.openRow({
            id, n: (meta.memberIndex !== undefined ? meta.memberIndex : 0), status: rule && rule.flag === 'warning' ? 'warning' : status === 'success' ? 'completed' : status,
            http: typeof response.httpStatus === 'number' ? response.httpStatus : null, httpText: response.httpStatusText || '',
            timeMs: meta.responseTime !== undefined ? meta.responseTime : null, sent: meta.timestamp || null,
            rowStart: start, rowEnd: start === null ? null : start + count_ - 1,
            reason: status === 'error' && reasons && reasons.reasonFor ? reasons.reasonFor(response) : null,
            rule: rule ? rule.when : null, ruleOn: rule && rule.savedOn ? rule.savedOn : null,
            method: null, url: null, query: {}, requestHeaders: [], response: { contentType: '' }, responseHeaders: [], hasLogs: true
        });
        return true;
    }

    // The open window follows a live result for its request (a reprocess coming back, a running one finishing), as Raw's
    // card did: drawn again from the new result, what it shows kept
    // (what brings responses into the page: Requests drawn again from them a moment later, once the page has them)
    const BRINGS_RESPONSES = new Set(['batch_member_result_update', 'console.table_data_response', 'console.report_refreshed', 'console.raw_chunk']);
    window.addEventListener('message', event => { const m = event.data; if (m && BRINGS_RESPONSES.has(m.type)) responsesChanged(); });

    window.addEventListener('message', event => {
        const m = event.data;
        if (!m || m.type !== 'batch_member_result_update' || !m.payload || !m.payload.result) return;
        const tx = document.querySelector('dbmn-transaction[window]');
        const id = m.payload.result.metadata && m.payload.result.metadata.executionId;
        // (from the host's record when the table can: its number, place, versions and Fixed; else from the result)
        const result = m.payload.result;
        if (tx && id && tx.transaction && tx.transaction.id === id && !(state.requests && state.requests.follow && state.requests.follow(id, () => openFor(result)))) openFor(result);
    });

    /** The page's responses changed (a result landed, a large batch's next part): Requests drawn again from them. */
    function responsesChanged() { if (state.requests && state.requests.responsesChanged) state.requests.responsesChanged(); }

    window.ConsoleRequests = { onSwitchTab, openFor, responsesChanged, get state() { return { total: state.total, shown: !!(state.requests && state.requests.state.shown) }; } };
})();
