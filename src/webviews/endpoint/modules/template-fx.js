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
            const r = rules();
            const read = r ? r.readContent(m[1].trim(), null) : null;
            if (!read || read.kind !== 'user' || read.fx || !read.name || read.error) continue;
            const blank = (read.flags || []).filter(f => f === 'opt' || f === 'null')[0] || '';
            out.push({ name: read.name, start: m.index, end: m.index + m[0].length, on: Array.isArray(read.steps) && read.steps.length > 0, chain: (read.steps || []).join(' | '), blank });
        }
        return out;
    }
    function variableNames(text) {
        return Array.from(new Set(placeholders(text).map(p => p.name)));
    }
    /** The placeholder the cursor is in, if any. */
    function atCursor() {
        if (!editor) return null;
        const model = editor.getModel();
        const pos = model.getOffsetAt(editor.getPosition());
        return placeholders(model.getValue()).find(p => pos > p.start && pos < p.end) || null;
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

    /* ---------- The toolbar's fx ---------- */
    function drawButton() {
        const b = document.getElementById('fxTemplateBtn');
        if (!b) return;
        const p = atCursor();
        b.disabled = !p;
        b.classList.toggle('is-on', !!(p && p.on));
        b.title = p ? (p.on ? `Formula on ${p.name}: ${p.chain}` : `Add a formula to ${p.name}`) : 'Place the cursor inside a {{variable}} to give it a formula';
    }
    function openAtCursor() {
        const p = atCursor();
        if (!p) {
            if (typeof window.showFooterNotification === 'function') window.showFooterNotification('warning', 'Place the cursor inside a {{variable}}', { persistent: false });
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
        let fresh = true;
        const made = await window.DbmnFormula.open({
            title: `Functions on ${name}`,
            text: chain,
            tries: true,
            unusedText: 'in the list',
            applyLabel: 'Apply to template',
            blank,
            analyse: question => {
                const first = fresh;
                fresh = false;
                return ask({ type: 'template.fxView', variable: name, ask: question, tests: question.tests || [], variables, fresh: first })
                    .then(m => { if (m.error) throw new Error(m.error); return m.view; });
            },
            onAddLookupRow: add => ask(Object.assign({ type: 'template.fxAddRow' }, add))
                .then(m => (m.ok ? { ok: true } : { ok: false, error: m.error || "It couldn't be added." }))
        });
        if (!made) { editor.focus(); return; }
        const now = editor.getValue();
        const written = String((await ask({ type: 'template.fxWrite', body: now, variable: name, chain: made.text || '', blank: made.blank === undefined ? blank : made.blank })).text || now);
        if (written !== now) replaceChanged(now, written);
        editor.focus();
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

    function attach(ed) {
        if (!ed || editor === ed) return;
        editor = ed;
        editor.updateOptions({ glyphMargin: true });
        editor.onDidChangeModelContent(later);
        editor.onDidChangeCursorPosition(drawButton);
        editor.onMouseDown(e => {
            if (!e.target || e.target.type !== monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN || !e.target.position) return;
            const model = editor.getModel();
            const line = e.target.position.lineNumber;
            const p = placeholders(model.getValue()).find(x => model.getPositionAt(x.start).lineNumber === line);
            if (p) { e.event.preventDefault(); open(p.name); }
        });
        commandId = editor.addCommand(0, () => { dropPipe(); openAtCursor(); });
        const b = document.getElementById('fxTemplateBtn');
        if (b) b.addEventListener('click', openAtCursor);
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
