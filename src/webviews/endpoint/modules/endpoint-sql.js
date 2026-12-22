// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * SQL endpoints (dobermann#75): the endpoint editor with method SQL. The body is the query: no path, headers, query
 * parameters, objects, Rules, Formula or batch. It is highlighted as SQL, commented with --, formatted by the host
 * (services/sql/sql-format.ts), and checked by the host's read-only check as it is typed, the refusal marked on its
 * line. The Variable menu offers only what a query can use: Input (asked at Run), Generated (today, yesterday, now)
 * and the environment's variables. Only database Systems are offered for it, and only API Systems for the others.
 *
 * endpoint.js calls this at a few marked places (dobermann#75); everything else here is the module's own.
 */
(function () {
    'use strict';

    const INPUTS = [['', 'Text', 'text'], ['number', 'Number', 'number'], ['date', 'Date', 'YYYY-MM-DD'], ['datetime', 'Date and time', 'YYYY-MM-DDThh:mm']];
    const GENERATED = [['A8:date', 'Today', 'date'], ['A8:yesterday', 'Yesterday', 'date'], ['A8:datetime', 'Now', 'date and time']];

    let allSystems = [];
    let selectedSystemId;
    let checkTimer = null;
    let checkSeq = 0;
    let wasSql = null;

    const post = (msg) => window.vscode && window.vscode.postMessage(msg);
    const methodSelect = () => document.getElementById('endpointMethod');

    function active() {
        const m = methodSelect();
        return !!m && m.value === 'SQL';
    }

    /** The page in or out of SQL mode: called whenever the method may have changed (and once the editor is made). */
    function apply() {
        const sql = active();
        document.body.classList.toggle('sql-mode', sql);
        const heading = document.querySelector('#bodySection h2');
        if (heading && heading.firstChild && heading.firstChild.nodeType === Node.TEXT_NODE) {
            heading.firstChild.textContent = sql ? 'Query ' : 'Request Body ';
        }
        if (sql) document.getElementById('bodySection')?.classList.remove('hidden');
        const editor = window.monacoEditor;
        const model = editor && editor.getModel();
        if (model && window.monaco) {
            const want = sql ? 'sql' : 'jsonc';
            if (model.getLanguageId() !== want) window.monaco.editor.setModelLanguage(model, want);
            if (!sql) window.monaco.editor.setModelMarkers(model, 'sql-check', []);
        }
        const fmt = document.getElementById('formatJsonBtn');
        if (fmt) fmt.title = sql ? 'Format the query' : 'Format JSON';
        helpLinks(sql);
        if (wasSql !== sql) {
            wasSql = sql;
            drawSystems();
            if (sql) check();
            // (a query's variables are coloured, not checked as JSON's: template-completions.js)
            if (window.TemplateCompletions && window.TemplateCompletions.updateDecorations) window.TemplateCompletions.updateDecorations();
        }
    }

    // ── Help mode: in SQL mode the request's controls open the SQL Endpoints page ──────────────────

    /** [selector, its help in SQL mode]; the markup's own link is kept in data-help-api and put back for an API. */
    const SQL_HELP = [
        ['label[for="endpointMethod"]', 'sql-endpoints#query'],
        ['#bodySection h2', 'sql-endpoints#query'],
        ['#lineVariableBtn', 'sql-endpoints#variables'],
        ['#formatJsonBtn', 'sql-endpoints#query'],
        ['#commentBtn', 'sql-endpoints#query'],
    ];
    function helpLinks(sql) {
        for (const [selector, help] of SQL_HELP) {
            const el = document.querySelector(selector);
            if (!el) continue;
            if (!el.hasAttribute('data-help-api')) el.setAttribute('data-help-api', el.getAttribute('data-help') || '');
            el.setAttribute('data-help', sql ? help : el.getAttribute('data-help-api'));
        }
    }

    // ── Systems: a query's are the database ones ──────────────────────────────

    /** endpoint.js's systemsList: kept, and given to the picker for the method. */
    function systems(list, selected) {
        allSystems = Array.isArray(list) ? list : [];
        selectedSystemId = selected;
        return shown();
    }
    function shown() {
        const sql = active();
        return allSystems.filter(s => (s.kind === 'database') === sql);
    }
    function drawSystems() {
        const picker = window.__endpointSystemPicker;
        if (!picker || !allSystems.length) return;
        const current = picker.getSelected ? picker.getSelected() : selectedSystemId;
        const list = shown();
        picker.setSystems(list, list.some(s => s.id === current) ? current : undefined);
    }

    // ── Format ────────────────────────────────────────────────────────────────

    function format() {
        const editor = window.monacoEditor;
        if (!editor) return;
        post({ type: 'formatSql', sql: editor.getValue() });
    }
    function formatted(msg) {
        const editor = window.monacoEditor;
        if (!editor || !active()) return;
        if (msg.error) {
            if (window.showFooterNotification) window.showFooterNotification('error', msg.error, { persistent: false });
            return;
        }
        if (typeof msg.sql !== 'string' || msg.sql === editor.getValue()) return;
        const model = editor.getModel();
        editor.pushUndoStop();
        editor.executeEdits('format-sql', [{ range: model.getFullModelRange(), text: msg.sql }]);
        editor.pushUndoStop();
    }

    // ── The read-only check, as it is typed ───────────────────────────────────

    function check() {
        if (!active()) return;
        clearTimeout(checkTimer);
        checkTimer = setTimeout(() => {
            const editor = window.monacoEditor;
            if (!editor) return;
            post({ type: 'checkSql', sql: editor.getValue(), seq: ++checkSeq });
        }, 300);
    }
    function checked(msg) {
        const editor = window.monacoEditor;
        const model = editor && editor.getModel();
        if (!model || !window.monaco || msg.seq !== checkSeq) return;
        if (!active() || msg.ok || !model.getValue().trim()) {
            window.monaco.editor.setModelMarkers(model, 'sql-check', []);
            return;
        }
        const line = Math.min(Math.max(1, msg.line || 1), model.getLineCount());
        window.monaco.editor.setModelMarkers(model, 'sql-check', [{
            severity: window.monaco.MarkerSeverity.Error,
            startLineNumber: line, startColumn: model.getLineFirstNonWhitespaceColumn(line) || 1,
            endLineNumber: line, endColumn: model.getLineMaxColumn(line),
            message: msg.reason
        }]);
    }

    // ── Variable: Input, Generated, Environment ───────────────────────────────

    /** The {{…}} the cursor is in, as a range and its inside, or null. */
    function variableAtCursor() {
        const editor = window.monacoEditor;
        const model = editor.getModel();
        const pos = editor.getPosition();
        const text = model.getLineContent(pos.lineNumber);
        const re = /\{\{([^{}]*)\}\}/g;
        let m;
        while ((m = re.exec(text))) {
            if (pos.column >= m.index + 1 && pos.column <= m.index + m[0].length + 1) {
                return { inner: m[1].trim(), range: new window.monaco.Range(pos.lineNumber, m.index + 1, pos.lineNumber, m.index + m[0].length + 1) };
            }
        }
        return null;
    }

    /** Puts {{inner}} at the cursor, or in place of the variable the cursor is in; selects the name when asked. */
    function put(inner, selectName) {
        const editor = window.monacoEditor;
        if (!editor) return;
        const at = variableAtCursor();
        const sel = editor.getSelection();
        const range = at ? at.range : sel;
        editor.pushUndoStop();
        editor.executeEdits('sql-variable', [{ range, text: '{{' + inner + '}}' }]);
        editor.pushUndoStop();
        if (selectName) {
            const name = inner.split(':')[0];
            const start = range.startColumn + 2;
            editor.setSelection(new window.monaco.Range(range.startLineNumber, start, range.startLineNumber, start + name.length));
        }
        editor.focus();
    }

    /** endpoint.js's populateVariableMenu, for a query: the same rows and submenus, fewer of them. */
    function populateVariableMenu(menu, row, sub) {
        const at = window.monacoEditor ? variableAtCursor() : null;
        const inner = at ? at.inner : '';
        const name = at && !/^(ENV|A8):/i.test(inner) ? inner.split(':')[0] : '';
        const type = at && name ? (inner.split(':')[1] || '').toLowerCase() : null;
        menu.innerHTML = '';
        menu.appendChild(sub({ id: 'input', icon: 'pencil', label: 'Input', detail: 'asked at Run', help: 'sql-endpoints#variables' }, INPUTS.map(([t, label, detail]) => ({
            id: 'input:' + (t || 'text'), label, detail,
            on: type !== null && (type === t || (t === '' && (type === 'text' || type === 'string'))),
            run: () => put((name || 'Name') + (t ? ':' + t : ''), !name)
        }))));
        menu.appendChild(sub({ id: 'generated', icon: 'sparkle', label: 'Generated', detail: 'made as it runs', help: 'sql-endpoints#variables' }, GENERATED.map(([v, label, detail]) => ({
            id: v, label, detail, on: inner.toLowerCase() === v.toLowerCase(), run: () => put(v, false)
        }))));
        const env = (window.currentActiveEnvironment && window.currentActiveEnvironment.variables) || {};
        const names = Object.keys(env);
        menu.appendChild(sub({ id: 'env', icon: 'server', label: 'Environment', detail: names.length ? '' : 'none in this environment', disabled: !names.length, help: 'sql-endpoints#variables' }, names.map(n => ({
            id: 'ENV:' + n, label: n, detail: '', on: inner === 'ENV:' + n, run: () => put('ENV:' + n, false)
        }))));
    }

    // ── Run: on a database environment only ───────────────────────────────────

    /** Whether Run can go on the environment in the header: a query on a database, anything else on an API. */
    function runFits() {
        const env = window.currentActiveEnvironment;
        if (!env || !env.id || typeof env.database !== 'boolean') return true;   // (none chosen, or not known yet: Run says so itself)
        return !!env.database === active();
    }
    function runTitle() {
        const env = window.currentActiveEnvironment;
        if (runFits()) return active() ? 'Run the query' : null;
        return active() ? `${env.name} is not a database` : `${env.name} is a database: choose an API environment`;
    }

    window.EndpointSql = { active, apply, systems, format, formatted, check, checked, populateVariableMenu, runFits, runTitle };
})();
