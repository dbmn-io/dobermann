// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The code editor for a pane of <dbmn-transaction> (its `editor` hook), on every screen that has Monaco: the Console
 * and Run Batch's Review (James, 2026-11-25: "syntax highlighting is needed in JSON"). The same read-only Monaco editor
 * as Raw's card had, so a body folds at the margin arrows, a folded part copies, and the search marks it.
 *
 *   tx.editor = window.DbmnCodePane.make;   // (container, { pane, text, language }) → { search(text), dispose() } | null
 *   window.DbmnCodePane.whenReady(() => tx.refreshEditors());
 *
 * null while Monaco is not loaded (or failed): the window shows the text as it is (JSON coloured), then redraws its
 * panes in Monaco once whenReady() says so (each pane's data-editor says which: "text" or "monaco").
 * Browser: window.DbmnCodePane (window.ConsoleEditor, its old name, too).
 */
(function () {
    'use strict';

    let themed = false;
    function ready() { return !!(window.monaco && window.monaco.editor); }
    /** Monaco loaded (the Console loads it only when asked: Raw did, now the window does), then `then`. */
    function whenReady(then) {
        const go = () => {
            if (!ready()) return;
            if (!themed && typeof window.defineVSCodeTheme === 'function') { try { window.defineVSCodeTheme(); } catch { /* its own theme stays */ } }
            themed = true;
            then();
        };
        if (ready()) { go(); return; }
        // (the Console's own loader when it has one, else Monaco's loader as the page set it up)
        const raw = window.rawTabHandler;
        if (raw && typeof raw.ensureMonaco === 'function') raw.ensureMonaco(go);
        else if (typeof window.require === 'function') window.require(['vs/editor/editor.main'], go);
    }

    /**
     * `menu(offset, event)`: a right-click on the text (#62, the response pane's "Create a rule for…"), with the place
     * in the text it was on; Monaco's own menu stays off.
     */
    /**
     * `editable` (the window's Edit, James 2026-12-19: "we need syntax highlighting on the request body"): the text can
     * be changed; `onChange(text)` on each change, `onSubmit()` on Ctrl+Enter, `onEscape()` on Esc.
     */
    function make(container, { text, language, menu, marks, onMark, editable, onChange, onSubmit, onEscape }) {
        if (!ready() || !container) return null;
        let editor;
        try {
            container.classList.add('dbmn-tx-monaco');
            editor = window.monaco.editor.create(container, {
                value: text || '', language: language || 'plaintext', theme: 'vscode-current',
                readOnly: !editable, minimap: { enabled: false }, scrollBeyondLastLine: false, wordWrap: 'on',
                automaticLayout: true, folding: true, lineNumbers: editable ? 'on' : 'off', renderLineHighlight: editable ? 'line' : 'none', contextmenu: false,
                ...(editable ? { tabSize: 2, formatOnPaste: false } : {}),
                scrollbar: { vertical: 'auto', horizontal: 'auto', verticalScrollbarSize: 10, horizontalScrollbarSize: 10 },
                fontSize: 12, fontFamily: 'Consolas, Monaco, "Courier New", monospace', lineDecorationsWidth: 0,
                lineNumbersMinChars: editable ? 3 : 0, glyphMargin: false, overviewRulerLanes: 0, hideCursorInOverviewRuler: true,
                overviewRulerBorder: false, padding: { top: 8, bottom: 8 }, stickyScroll: window.DBMN_STICKY_SCROLL
            });
        } catch (e) {
            container.classList.remove('dbmn-tx-monaco');
            return null;
        }
        if (typeof menu === 'function') {
            // (the right button kept from Monaco, before it sees it: it focuses its text box, which scrolls, and a scroll
            //  closes the menu)
            for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup']) {
                container.addEventListener(type, event => { if (event.button === 2) event.stopPropagation(); }, true);
            }
            // (the box's own right-click: Monaco reports none with its menu off; it says what is under the pointer)
            container.addEventListener('contextmenu', event => {
                const model = editor.getModel();
                const target = editor.getTargetAtClientPoint(event.clientX, event.clientY);
                if (!model || !target || !target.position) return;
                event.preventDefault();
                event.stopPropagation();
                menu(model.getOffsetAt(target.position), event);
            }, true);
        }
        // #62: the keys a rule reads (marks: [{ start, end, hit, title }]), underlined; a click on one: onMark()
        const model0 = editor.getModel();
        const ruleMarks = model0 && Array.isArray(marks) ? marks.map(m => ({
            range: window.monaco.Range.fromPositions(model0.getPositionAt(m.start), model0.getPositionAt(m.end)),
            options: { inlineClassName: m.hit ? 'dbmn-tx-rule-key dbmn-tx-rule-key-hit' : 'dbmn-tx-rule-key', hoverMessage: { value: String(m.title || '') } }
        })) : [];
        if (ruleMarks.length) {
            editor.deltaDecorations([], ruleMarks);
            editor.onMouseDown(e => {
                const at = e.target && e.target.position;
                if (!at || typeof onMark !== 'function' || (e.event && e.event.rightButton)) return;
                if (ruleMarks.some(m => m.range.containsPosition(at))) onMark();
            });
        }
        if (editable) {
            if (typeof onChange === 'function') editor.onDidChangeModelContent(() => onChange(editor.getValue()));
            const monaco = window.monaco;
            if (typeof onSubmit === 'function') editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => onSubmit());
            // (Esc in the editor: the screen decides, e.g. the window leaves the edit as it is and keeps focus)
            if (typeof onEscape === 'function') container.addEventListener('keydown', event => { if (event.key === 'Escape') onEscape(); });
        }
        let marks_ = [];
        return {
            getText() { return editor.getValue(); },
            setText(value) { editor.setValue(String(value ?? '')); },
            focus() { editor.focus(); },
            search(term) {
                const model = editor.getModel();
                if (!model) return;
                const found = term && term.trim() ? model.findMatches(term.trim(), false, false, false, null, false) : [];
                marks_ = editor.deltaDecorations(marks_, found.map(m => ({ range: m.range, options: { inlineClassName: 'dbmn-tx-hit' } })));
                if (found.length) editor.revealRangeInCenterIfOutsideViewport(found[0].range);
            },
            dispose() { try { editor.dispose(); } catch { /* gone */ } }
        };
    }

    window.DbmnCodePane = { make, ready, whenReady };
    window.ConsoleEditor = window.DbmnCodePane;
})();
