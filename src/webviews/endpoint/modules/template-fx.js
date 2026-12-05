// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * TemplateFx: fx in the endpoint's Request Body (dobermann#30, the agreed mock-up, James 2026-12-02):
 *
 *   - beside each line with a variable, in the editor's margin, the fx button: filled while the variable has a formula,
 *     quiet without one; pointing at it says which; a click opens the formula builder on that variable;
 *   - on the toolbar, fx in place of Modifier: the builder on the variable the cursor is in;
 *   - typing | inside a placeholder: "Open the formula builder…" first among the suggestions (template-completions.js
 *     asks for `commandId`).
 *
 * The builder is the same window as Map's (DbmnFormula). There is no file here, so it is tried on values typed into it,
 * and a list or lookup shows the values it holds. Apply writes the formula into the variable's placeholders, as an edit
 * Undo takes back. The host works everything out (src/screens/endpoint/template-fx.ts): this draws and asks.
 *
 *   TemplateFx.attach(editor)   // once Monaco is made
 *   TemplateFx.arrived(message) // endpoint.js: a host answer (template.fx…)
 */
(function () {
    'use strict';

    let editor = null;
    let decorations = [];
    let timer = 0;
    let seq = 0;
    const waiting = new Map();

    function rules() { return window.TemplateRules; }

    /** Ask the host; the answer comes back through arrived(). */
    function ask(message) {
        seq += 1;
        const mine = seq;
        return new Promise(resolve => {
            waiting.set(mine, resolve);
            (window.vscode || { postMessage() {} }).postMessage(Object.assign({}, message, { seq: mine }));
        });
    }
    function arrived(message) {
        const done = waiting.get(message && message.seq);
        if (!done) return;
        waiting.delete(message.seq);
        done(message);
    }

    /** Each variable placeholder of the body: its name, where it is, and whether it has a formula. */
    function placeholders(text) {
        const out = [];
        const re = /\{\{([^}]*)\}\}/g;
        let m;
        while ((m = re.exec(text))) {
            // (a line commented out is not sent: no fx on it; James 2026-12-04)
            const lineStart = text.lastIndexOf('\n', m.index - 1) + 1;
            if (text.slice(lineStart, m.index).trimStart().startsWith('//')) continue;
            const r = rules();
            const read = r ? r.readContent(m[1].trim(), null) : null;
            if (!read || read.kind !== 'user' || read.fx || !read.name || read.error) continue;
            const blank = (read.flags || []).filter(f => f === 'opt' || f === 'null')[0] || '';
            out.push({ name: read.name, start: m.index, end: m.index + m[0].length, on: Array.isArray(read.steps) && read.steps.length > 0, chain: (read.steps || []).join(' | '), blank, dataType: read.dataType || 'string', checks: read.checks || [] });
        }
        return out;
    }
    function variableNames(text) {
        return Array.from(new Set(placeholders(text).map(p => p.name)));
    }
    /** The placeholder the cursor is in; or else the first on the cursor's line (#30, James 2026-12-03: Formula on for a
     *  line with a variable, wherever the cursor is on it). */
    function atCursor() {
        if (!editor) return null;
        const model = editor.getModel();
        const position = editor.getPosition();
        const pos = model.getOffsetAt(position);
        const all = placeholders(model.getValue());
        return all.find(p => pos > p.start && pos < p.end)
            || all.find(p => model.getPositionAt(p.start).lineNumber === position.lineNumber) || null;
    }

    /* ---------- The margin ---------- */
    function draw() {
        if (!editor || !window.monaco) return;
        const model = editor.getModel();
        const seen = new Set();
        const marks = [];
        placeholders(model.getValue()).forEach(p => {
            const line = model.getPositionAt(p.start).lineNumber;
            if (seen.has(line)) return;   // (one per line: the line's first variable)
            seen.add(line);
            marks.push({
                range: new monaco.Range(line, 1, line, 1),
                options: {
                    glyphMarginClassName: 'tmpl-fx-glyph' + (p.on ? ' is-on' : ''),
                    glyphMarginHoverMessage: { value: p.on ? `Formula on **${p.name}**: \`${p.chain}\`. Click to open fx` : `Add a formula to **${p.name}**` }
                }
            });
        });
        decorations = editor.deltaDecorations(decorations, marks);
        drawButton();
    }
    function later() { clearTimeout(timer); timer = setTimeout(draw, 120); }

    /* ---------- The margin's (x): a plain value made a variable (James, 2026-12-03) ----------
     * Shown only on the line the mouse is over and the cursor's line, where the value is a plain one (text, a number,
     * true, false or null) and there is no variable yet: as a code editor's breakpoint dot. A click opens Variable's own
     * menu there, Input open with the value's type marked: the same menu as the toolbar's, one more door to it. */
    const PLAIN_VALUE = /^\s*"[^"]+"\s*:\s*("(?:[^"\\]|\\.)*"|-?\d[\d.eE+-]*|true|false|null)\s*,?\s*(\/\/.*)?$/;
    let hoverLine = 0;
    let varDecorations = [];
    function plainLine(line) {
        const model = editor && editor.getModel();
        if (!model || line < 1 || line > model.getLineCount()) return false;
        const text = model.getLineContent(line);
        return !/\{\{/.test(text) && !/^\s*\/\//.test(text) && PLAIN_VALUE.test(text);
    }
    function drawVar() {
        if (!editor || !window.monaco) return;
        const lines = Array.from(new Set([hoverLine, editor.getPosition() ? editor.getPosition().lineNumber : 0])).filter(plainLine);
        varDecorations = editor.deltaDecorations(varDecorations, lines.map(line => ({
            range: new monaco.Range(line, 1, line, 1),
            options: { glyphMarginClassName: 'tmpl-var-glyph', glyphMarginHoverMessage: { value: 'Make this value a variable' } }
        })));
    }

    // (drawn after the event that asked for it, never inside it: Monaco raises the cursor's and the content's events while
    // it is still setting its own decorations, and a deltaDecorations from there is "invoked recursively" and can leave
    // an old (x) behind: James saw a third one after pasting a template, 2026-12-05)
    let varPending = false;
    function drawVarSoon() {
        if (varPending) return;
        varPending = true;
        queueMicrotask(() => { varPending = false; drawVar(); });
    }

    /* ---------- The toolbar's fx ---------- */
    function drawButton() {
        const b = document.getElementById('fxTemplateBtn');
        if (!b) return;
        const p = atCursor();
        b.disabled = !p;
        b.classList.toggle('is-on', !!(p && p.on));
        b.title = p ? (p.on ? `Formula on ${p.name}: ${p.chain}` : `Add a formula to ${p.name}`) : 'Put the cursor on a line with a variable';
    }
    function openAtCursor() {
        const p = atCursor();
        if (!p) {
            if (typeof window.showFooterNotification === 'function') window.showFooterNotification('warning', 'Put the cursor on a line with a {{variable}}', { persistent: false });
            return;
        }
        open(p.name);
    }

    /* ---------- The builder ---------- */
    async function open(name) {
        if (!editor || !window.DbmnFormula) return;
        const body = editor.getValue();
        const chain = String((await ask({ type: 'template.fxChain', body, variable: name })).chain || '');
        const variables = variableNames(body);
        const mine = placeholders(body).find(p => p.name === name);
        const blank = mine ? mine.blank : '';
        // (the value in the line's comment, as a value made a variable leaves it, `"qty": "{{qty}}", //12`: the first sample)
        const note = mine ? commentValue(body, mine.end) : null;
        let fresh = true;
        const made = await window.DbmnFormula.open({
            title: `Functions on ${name}`,
            text: chain,
            tries: true,
            // (the comment's value, or one made up for the type, in the field to change: James, 2026-12-04, "Just put the
            // sample value in the field and let people edit it… if there's no sample data, infer [it] based on the data type")
            samples: [{ value: note === null ? sampleFor(mine) : note }],
            unusedText: 'in the list',
            // (Generate: samples for its type, rules and the formula as it stands. James, 2026-12-04)
            generate: (text, have) => ask({ type: 'template.fxSamples', dataType: mine ? mine.dataType : 'string', checks: mine ? mine.checks : [], chain: text, have })
                .then(m => (Array.isArray(m.values) ? m.values : [])),
            applyLabel: 'Apply to template',
            analyse: question => {
                const first = fresh;
                fresh = false;
                return ask({ type: 'template.fxView', variable: name, dataType: mine ? mine.dataType : undefined, ask: question, tests: question.tests || [], variables, fresh: first })
                    .then(m => { if (m.error) throw new Error(m.error); return m.view; });
            },
            onAddLookupRow: add => ask(Object.assign({ type: 'template.fxAddRow' }, add))
                .then(m => (m.ok ? { ok: true } : { ok: false, error: m.error || "It couldn't be added." }))
        });
        if (!made) { editor.focus(); return; }
        const now = editor.getValue();
        const written = String((await ask({ type: 'template.fxWrite', body: now, variable: name, chain: made.text || '', blank })).text || now);
        if (written !== now) replaceChanged(now, written);
        editor.focus();
    }
    /** A value to try, made up for a variable with none in its comment: of its type, and meeting its length or number rule. */
    function sampleFor(p) {
        const type = p ? p.dataType : 'string';
        const checks = p ? p.checks : [];
        const pad = n => String(n).padStart(2, '0');
        const now = new Date();
        const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
        if (type === 'number') {
            const int = checks.includes('int');
            const floor = checks.map(c => /^>=?(-?\d+(?:\.\d+)?)$/.exec(c)).filter(Boolean).map(m => Number(m[1]))[0];
            const base = int ? 12 : 12.5;
            return String(floor !== undefined && base <= floor ? (int ? Math.floor(floor) + 1 : floor + 1) : base);
        }
        if (type === 'date') return day;
        if (type === 'datetime') return `${day}T${pad(now.getHours())}:${pad(now.getMinutes())}:00`;
        if (type === 'boolean') return 'true';
        // (text: a length rule, 3..10 or 3, is met)
        const len = checks.map(c => /^(\d+)(?:\.\.(\d+)?)?$/.exec(c)).filter(Boolean)[0];
        const word = 'ABC123';
        if (!len) return word;
        const min = Number(len[1]);
        const max = len[2] !== undefined ? Number(len[2]) : (/\.\./.test(len[0]) ? Infinity : min);
        const want = Math.max(min, Math.min(word.length, max));
        return word.repeat(Math.ceil(want / word.length)).slice(0, want);
    }
    /** The value in the comment after a placeholder, on its line (`//12`, `// "A1"`: its quotes taken off); null with none. */
    function commentValue(text, from) {
        const eol = text.indexOf('\n', from);
        const rest = text.slice(from, eol < 0 ? text.length : eol);
        const m = /\/\/\s*(.*?)\s*$/.exec(rest);
        if (!m || m[1] === '') return null;
        const q = /^"(.*)"$/.exec(m[1]);
        return q ? q[1] : m[1];
    }
    /** The body becomes `after`: only the part that changed is replaced, as one edit Undo takes back. */
    function replaceChanged(before, after) {
        const model = editor.getModel();
        let a = 0;
        while (a < before.length && a < after.length && before[a] === after[a]) a++;
        let b = 0;
        while (b < before.length - a && b < after.length - a && before[before.length - 1 - b] === after[after.length - 1 - b]) b++;
        const from = model.getPositionAt(a);
        const to = model.getPositionAt(before.length - b);
        editor.pushUndoStop();
        editor.executeEdits('fx', [{ range: new monaco.Range(from.lineNumber, from.column, to.lineNumber, to.column), text: after.slice(a, after.length - b) }]);
        editor.pushUndoStop();
    }

    /** The | just typed to get the suggestion is taken out first: the builder writes the chain, pipes and all. */
    function dropPipe() {
        const model = editor.getModel();
        const pos = editor.getPosition();
        const before = model.getValueInRange(new monaco.Range(pos.lineNumber, 1, pos.lineNumber, pos.column));
        const open = before.lastIndexOf('{{');
        if (open < 0 || before.lastIndexOf('}}') > open) return;
        const m = /\s*\|\s*$/.exec(before);
        if (!m) return;
        editor.executeEdits('fx', [{ range: new monaco.Range(pos.lineNumber, m.index + 1, pos.lineNumber, pos.column), text: '' }]);
    }
    /** The command "Open the formula builder…" runs (a suggestion on `|`): the variable the cursor is in. */
    let commandId = null;

    /* ---------- The eye: only the lines with a variable (James, 2026-12-04) ----------
     * Closed, it hides every line with no {{…}} (generated ones and ENV count: a line with any variable stays) unless it
     * opens or closes an object or array that holds one, so where the variables sit can still be read. The line numbers
     * stay as they are, so a gap shows where lines are hidden; a ⋯ after the line before it shows them on hover. Still edited as
     * ever; worked out again as it changes. Not kept: every editor opens with every line shown.
     */
    let varsOnly = false;
    let hiddenMarks = [];
    let hideTimer = null;
    /** The lines (1-based) to keep: each with a {{…}}, and both ends of every object or array with one inside it. */
    function keptLines(text) {
        const lines = text.split('\n');
        const has = new Set();
        lines.forEach((l, k) => { if (l.indexOf('{{') >= 0) has.add(k + 1); });
        const keep = new Set(has);
        const stack = [];
        let line = 1, inString = false;
        for (let i = 0; i < text.length; i++) {
            const c = text[i];
            if (c === '\n') { line++; inString = false; continue; }
            if (inString) { if (c === '\\') i++; else if (c === '"') inString = false; continue; }
            if (c === '"') { inString = true; continue; }
            if (c === '/' && text[i + 1] === '/') { const e = text.indexOf('\n', i); i = (e < 0 ? text.length : e) - 1; continue; }
            if (c === '{' && text[i + 1] === '{') { const e = text.indexOf('}}', i); i = e < 0 ? text.length : e + 1; continue; }
            if (c === '{' || c === '[') stack.push(line);
            else if ((c === '}' || c === ']') && stack.length) {
                const open = stack.pop();
                for (const v of has) if (v >= open && v <= line) { keep.add(open); keep.add(line); break; }
            }
        }
        return keep;
    }
    function hideLines() {
        if (!editor || typeof editor.setHiddenAreas !== 'function') return;
        const model = editor.getModel();
        const ranges = [];
        const marks = [];
        if (varsOnly) {
            const keep = keptLines(model.getValue());
            const count = model.getLineCount();
            // (no variable at all: nothing is hidden, rather than every line)
            if (keep.size) {
                let from = 0;
                for (let n = 1; n <= count + 1; n++) {
                    const hide = n <= count && !keep.has(n);
                    if (hide && !from) from = n;
                    if (!hide && from) {
                        const to = n - 1;
                        ranges.push(new monaco.Range(from, 1, to, model.getLineMaxColumn(to)));
                        // (a ⋯ after the line before the gap, the hidden lines on hover: James, 2026-12-04, "or something
                        // a bit shorter… a mouse over shows the hidden values"; a gap at the top, before the line after it)
                        const lines = [];
                        for (let h = from; h <= to; h++) lines.push(model.getLineContent(h));
                        const fence = '`'.repeat(Math.max(3, ...lines.map(l => ((l.match(/`+/g) || []).reduce((m, x) => Math.max(m, x.length + 1), 0)))));
                        const hover = { value: `${to - from + 1} line${to === from ? '' : 's'} hidden\n\n${fence}jsonc\n${lines.join('\n')}\n${fence}` };
                        if (from > 1) marks.push({ range: new monaco.Range(from - 1, model.getLineMaxColumn(from - 1), from - 1, model.getLineMaxColumn(from - 1)), options: { showIfCollapsed: true, hoverMessage: hover, after: { content: ' ⋯', inlineClassName: 'tmpl-hidden-note' } } });
                        else if (n <= count) marks.push({ range: new monaco.Range(n, 1, n, 1), options: { showIfCollapsed: true, hoverMessage: hover, before: { content: '⋯ ', inlineClassName: 'tmpl-hidden-note' } } });
                        from = 0;
                    }
                }
            }
        }
        editor.setHiddenAreas(ranges, 'dbmn-vars-only');
        hiddenMarks = editor.deltaDecorations(hiddenMarks, marks);
    }
    function drawEye() {
        const b = document.getElementById('varsOnlyBtn');
        if (!b) return;
        b.setAttribute('aria-pressed', String(varsOnly));
        const words = varsOnly ? 'Show every line' : 'Show only the lines with a variable';
        b.title = words;
        b.setAttribute('aria-label', words);
        const ic = b.querySelector('.btn-icon');
        if (ic && window.Icons) { ic.setAttribute('data-icon', varsOnly ? 'eye-closed' : 'eye'); ic.innerHTML = window.Icons.icon(varsOnly ? 'eye-closed' : 'eye'); }
    }
    function toggleVarsOnly() {
        varsOnly = !varsOnly;
        drawEye();
        hideLines();
        if (editor) editor.focus();
    }

    /** Runs `fn` once the press on the margin is over: on the mouse's release, after the click that
     *  follows it, which the page uses to close its menus (opening on the press, the release closed it). */
    function afterClick(fn) {
        window.addEventListener('mouseup', () => setTimeout(fn, 0), { once: true, capture: true });
    }

    function attach(ed) {
        if (!ed || editor === ed) return;
        editor = ed;
        editor.updateOptions({ glyphMargin: true });
        editor.onDidChangeModelContent(() => {
            later();
            drawVarSoon();
            if (varsOnly) { clearTimeout(hideTimer); hideTimer = setTimeout(hideLines, 150); }
        });
        editor.onDidChangeCursorPosition(() => { drawButton(); drawVarSoon(); });
        editor.onMouseMove(e => {
            const line = e.target && e.target.position ? e.target.position.lineNumber : 0;
            if (line !== hoverLine) { hoverLine = line; drawVarSoon(); }
        });
        editor.onMouseLeave(() => { if (hoverLine) { hoverLine = 0; drawVarSoon(); } });
        editor.onMouseDown(e => {
            if (!e.target || e.target.type !== monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN || !e.target.position) return;
            const model = editor.getModel();
            const line = e.target.position.lineNumber;
            const p = placeholders(model.getValue()).find(x => model.getPositionAt(x.start).lineNumber === line);
            // (help mode, James 2026-12-05: the margin's buttons open their docs, not the builder or the menu. Monaco acts
            // on the press, before help mode's click sees anything: so here)
            if (window.HelpMode && window.HelpMode.isOn()) {
                e.event.preventDefault();
                e.event.stopPropagation();
                if (p) window.HelpMode.open('argot-templates#modifier-toolbar');
                else if (plainLine(line)) window.HelpMode.open('endpoints#editor-toolbar');
                return;
            }
            if (p) { e.event.preventDefault(); afterClick(() => open(p.name)); return; }
            if (plainLine(line) && window.DbmnEditorMenus) {
                e.event.preventDefault();
                e.event.stopPropagation();
                // (pressed again while its menu is open: the page's click closes it, as Variable ▾ does)
                const d = document.getElementById('variableDropdown');
                if (d && d.classList.contains('open') && d.classList.contains('at-point')) return;
                editor.setPosition({ lineNumber: line, column: model.getLineMaxColumn(line) });
                const b = e.event.browserEvent;
                const r = b.target && b.target.getBoundingClientRect ? b.target.getBoundingClientRect() : { right: b.clientX, top: b.clientY };
                afterClick(() => window.DbmnEditorMenus.openAt('variable', r.right + 4, r.top, 'input'));
            }
        });
        commandId = editor.addCommand(0, () => { dropPipe(); openAtCursor(); });
        const b = document.getElementById('fxTemplateBtn');
        if (b) b.addEventListener('click', openAtCursor);
        const eye = document.getElementById('varsOnlyBtn');
        if (eye) eye.addEventListener('click', toggleVarsOnly);
        drawEye();
        draw();
    }

    window.TemplateFx = {
        attach,
        arrived,
        open,
        openAtCursor,
        get commandId() { return commandId; },
        // (tests: what the margin marks, read from a body)
        placeholders
    };
})();
