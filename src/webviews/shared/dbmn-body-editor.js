// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The Request Body editor (2026-12-22, James: an object's variant body is "gotta be what was in the body"): one piece,
 * used by the endpoint page's Request Body and the object page's variants. Moved here from endpoint/endpoint.js as it
 * was: the toolbar (Variable, Rules, Formula, Line, Undo, Redo, Format, the eye, full window), its keys, the editor's
 * options and right-click menu, the comment colouring, the JSON check and Format.
 *
 *   <div data-dbmn-body-editor></div>            the toolbar and editor are drawn in its place as this script loads
 *   DbmnBodyEditor.create(container, { value, onChange, onSave })   once Monaco is loaded; sets window.monacoEditor
 *
 * The template's own modules read window.monacoEditor (endpoint/modules/template-completions.js, template-fx.js,
 * shared/template-rules.js): one editor to a page. Notices go through window.showFooterNotification and
 * window.clearFooterNotification, which the page provides. What only the endpoint has (a SQL body, Make an object,
 * saving, sticky lines, the page's own height) stays in endpoint.js, after create.
 */
(function () {
    /** The page's choices (create): onSave for Ctrl+S, onChange after each edit. */
    let opts = {};

    function showFooterNotification(type, message, options) {
        if (window.showFooterNotification) window.showFooterNotification(type, message, options || {});
    }
    function clearFooterNotification() {
        if (window.clearFooterNotification) window.clearFooterNotification();
    }

    /** The toolbar and editor, as the endpoint page had them (ids, help and all). */
    const MARKUP = `
    <!-- Editor Toolbar - between header and Monaco container -->
    <div class="editor-toolbar">
        <!-- #30 (James, 2026-12-02): a process, left to right: Variable, then its Rules, then its Formula. Rules and
             Formula are on only while the cursor is in a variable. Variable's menu (built when it opens): insert or
             remove {{ }}, Input › a type, Generated › one, Environment › one of the active environment's
             (greyed with none). Ctrl+M still cycles the line; Ctrl+Shift+M still inserts or removes {{ }}. -->
        <div class="toolbar-dropdown" id="variableDropdown">
            <button id="lineVariableBtn" class="btn btn-secondary toolbar-dropdown-btn" aria-haspopup="true" title="Make the value a variable, or change or remove the one at the cursor (Ctrl+M cycles the line)" data-help="argot-templates">
                <span class="btn-icon icon" data-icon="argot"></span>Variable<span class="dropdown-arrow">▼</span>
            </button>
            <div class="toolbar-dropdown-menu" id="variableDropdownMenu" role="menu">
            </div>
        </div>
        <div class="toolbar-dropdown" id="modifierDropdown">
            <!-- #30 (James, 2026-12-02): Rules, in place of Modifier: the checks, when blank (opt, null) and how it's sent
                 for the variable at the cursor, all written after its type. Its steps are fx's. -->
            <button id="modifierBtn" class="btn btn-secondary toolbar-dropdown-btn" aria-haspopup="true" title="Put the cursor on a line with a variable" disabled data-help="argot-templates">
                <span class="btn-icon icon" data-icon="shield-check"></span><span id="rulesBtnLabel">Rules</span><span class="dropdown-arrow">▼</span>
            </button>
            <div class="toolbar-dropdown-menu" id="modifierDropdownMenu">
            </div>
        </div>
        <!-- #30: fx, the formula builder on the variable the cursor is in (filled while it has a formula); the same
             fx is beside each variable in the editor's margin (modules/template-fx.js) -->
        <button id="fxTemplateBtn" class="btn btn-secondary tmpl-fx-btn" title="Put the cursor on a line with a variable" disabled data-help="argot-templates#modifier-toolbar"><span class="btn-icon icon" data-icon="fx"></span>Formula</button>
        <!-- #30 (James, 2026-12-03): what acts on the line the cursor is on, in one menu after the template's three:
             Comment (a toggle, its icon two slashes, pressed on a line commented out), Encode, Delete line. The same three are in
             the editor's right-click menu. Undo, Redo and Format act on the whole body: on the right. -->
        <div class="toolbar-dropdown" id="lineDropdown">
            <button id="lineMenuBtn" class="btn btn-secondary toolbar-dropdown-btn" title="This line: comment it out, encode its value, or delete it" aria-haspopup="true" data-help="endpoints#editor-toolbar">
                <span class="btn-icon icon" data-icon="square-pen"></span>Line<span class="dropdown-arrow">▼</span>
            </button>
            <div class="toolbar-dropdown-menu" id="lineDropdownMenu" role="menu">
                <button id="commentBtn" class="toolbar-dropdown-item var-item" role="menuitem" data-help="endpoints#editor-toolbar" title="Comment this line (Ctrl+/)" aria-pressed="false"><span class="var-mark icon btn-icon" data-icon="comment-toggle"></span><span class="var-label">Comment</span><span class="var-detail">Ctrl+/</span><span class="var-end"></span></button>
                <button id="encodeBtn" class="toolbar-dropdown-item var-item" role="menuitem" data-help="endpoints#editor-toolbar" title="Encode or decode this line's value as Base64" disabled><span class="var-mark icon btn-icon" data-icon="binary"></span><span class="var-label">Encode (Base64)</span><span class="var-detail"></span><span class="var-end"></span></button>
                <button id="deleteLineBtn" class="toolbar-dropdown-item var-item" role="menuitem" data-help="endpoints#editor-toolbar" title="Delete this line (Ctrl+D)"><span class="var-mark icon btn-icon" data-icon="trash-2"></span><span class="var-label">Delete line</span><span class="var-detail">Ctrl+D</span><span class="var-end"></span></button>
            </div>
        </div>
        <button id="undoBtn" class="btn btn-secondary editor-toolbar-push-right" data-help="endpoints#editor-toolbar" title="Undo (Ctrl+Z)" disabled><span class="btn-icon icon" data-icon="undo-2"></span>Undo</button>
        <button id="redoBtn" class="btn btn-secondary" data-help="endpoints#editor-toolbar" title="Redo (Ctrl+Shift+Z)" disabled><span class="btn-icon icon" data-icon="redo-2"></span>Redo</button>
        <button id="formatJsonBtn" class="btn btn-secondary editor-toolbar-doc-action" data-help="endpoints#editor-toolbar" title="Format JSON"><span class="btn-icon icon" data-icon="wand-sparkles"></span>Format</button>
        <!-- #30 (James, 2026-12-04): the eye, only the lines with a variable and what holds them (modules/template-fx.js) -->
        <button id="varsOnlyBtn" class="btn btn-secondary editor-toolbar-doc-action editor-toolbar-icon-btn" data-help="endpoints#editor-toolbar" title="Show only the lines with a variable" aria-label="Show only the lines with a variable" aria-pressed="false"><span class="btn-icon icon" data-icon="eye"></span></button>
        <!-- Full window, last on the toolbar so it sticks with it (James, 2026-12-04; was an icon over the editor's
             corner, which scrolled away). Not in the More menu's list, so it never leaves the toolbar. The
             convert-JSON button James has planned goes before it. Its icon swaps by #bodySection.editor-fullscreen. -->
        <button id="fullscreenBtn" class="btn btn-secondary editor-toolbar-doc-action editor-toolbar-icon-btn editor-fullscreen-btn" data-help="endpoints#editor-toolbar" title="Toggle full window (Esc to exit)" aria-pressed="false" aria-label="Toggle full window"><span class="btn-icon icon icon-enter" data-icon="maximize-2"></span><span class="btn-icon icon icon-exit" data-icon="minimize-2"></span></button>
    </div>
    <div class="monaco-editor-wrapper">
        <!-- Sticky lines, inline: the lines opening the blocks around the top line in view (endpoint.js drawStickyLines) -->
        <div id="stickyLines" class="sticky-lines" hidden></div>
        <div id="monacoEditorContainer" class="border border-radius-4"></div>
    </div>
    <div id="jsonErrorMessage" class="color-error bg-input p-12 mt-8 font-size-13 font-mono hidden"></div>
`;

    /** Each placeholder replaced by the toolbar and editor (one to a page: the ids are the editor's). */
    function mount(root) {
        (root || document).querySelectorAll('[data-dbmn-body-editor]').forEach(function (holder) {
            holder.outerHTML = MARKUP;
        });
    }
    mount();

    // Undo/Redo state tracking
    let initialVersionId = null;
    let canRedo = false;

    // Global keyboard shortcuts - intercept before VS Code can grab them
    document.addEventListener('keydown', function (e) {
        const isCtrlOrCmd = e.ctrlKey || e.metaKey;

        // Ctrl+S or Cmd+S - Save endpoint
        if (isCtrlOrCmd && e.key === 's') {
            e.preventDefault();
            e.stopPropagation();
            // (the page's own save: the endpoint's, or the object's)
            if (opts.onSave) {
                opts.onSave();
            } else if (window.saveEndpoint) {
                window.saveEndpoint();
            }
            return false;
        }

        // Ctrl+/ or Cmd+/ - Toggle line comment (only when Monaco editor is focused)
        // Check multiple key representations for cross-platform compatibility
        const isSlashKey = e.key === '/' || e.code === 'Slash' || e.keyCode === 191;
        if (isCtrlOrCmd && isSlashKey) {
            if (window.monacoEditor) {
                e.preventDefault();
                e.stopPropagation();

                // Try Monaco's built-in action first
                const action = window.monacoEditor.getAction('editor.action.commentLine');

                if (action) {
                    action.run();
                } else {
                    // Fallback: manually toggle line comment
                    toggleLineComment();
                }
                return false;
            }
        }

        // Ctrl+D or Cmd+D - Delete line
        if (isCtrlOrCmd && (e.key === 'd' || e.key === 'D') && window.monacoEditor) {
            e.preventDefault();
            e.stopPropagation();
            deleteCurrentLine();
            return false;
        }

        // Ctrl+M or Cmd+M - Line Variable action (cycle on key-value lines)
        // Only works on single line (not multi-line selection)
        if (isCtrlOrCmd && !e.shiftKey && (e.key === 'm' || e.key === 'M') && window.monacoEditor) {
            const selection = window.monacoEditor.getSelection();
            const isMultiLine = selection && selection.startLineNumber !== selection.endLineNumber;
            if (!isMultiLine) {
                e.preventDefault();
                e.stopPropagation();
                cycleLineVariable();
                return false;
            }
        }

        // Ctrl+Shift+M or Cmd+Shift+M - Insert/Remove {{}} at cursor
        if (isCtrlOrCmd && e.shiftKey && (e.key === 'm' || e.key === 'M') && window.monacoEditor) {
            e.preventDefault();
            e.stopPropagation();
            toggleInsertVariable();
            return false;
        }
    }, true); // Use capture phase to intercept before bubbling

    // Manual line comment toggle for JSONC (fallback if Monaco action unavailable)
    function toggleLineComment() {
        if (!window.monacoEditor) return;
        // (dobermann#75: a query's comments are --)
        const mark = window.EndpointSql && window.EndpointSql.active() ? '--' : '//';

        const model = window.monacoEditor.getModel();
        const selections = window.monacoEditor.getSelections();
        if (!model || !selections || selections.length === 0) return;

        const edits = [];
        const selection = selections[0];
        const startLine = selection.startLineNumber;
        const endLine = selection.endLineNumber;

        // Check if all selected lines are already commented
        let allCommented = true;
        for (let lineNum = startLine; lineNum <= endLine; lineNum++) {
            const lineContent = model.getLineContent(lineNum);
            const trimmed = lineContent.trimStart();
            if (trimmed && !trimmed.startsWith(mark)) {
                allCommented = false;
                break;
            }
        }

        // Toggle comments
        for (let lineNum = startLine; lineNum <= endLine; lineNum++) {
            const lineContent = model.getLineContent(lineNum);

            if (allCommented) {
                // Remove comment - find first // and remove it
                const commentIndex = lineContent.indexOf(mark);
                if (commentIndex !== -1) {
                    // Remove // and one space after if present
                    const removeLength = lineContent[commentIndex + 2] === ' ' ? 3 : 2;
                    edits.push({
                        range: new monaco.Range(lineNum, commentIndex + 1, lineNum, commentIndex + 1 + removeLength),
                        text: ''
                    });
                }
            } else {
                // Add comment at the start of the line (after leading whitespace)
                const firstNonWhitespace = lineContent.search(/\S/);
                const insertCol = firstNonWhitespace === -1 ? 1 : firstNonWhitespace + 1;
                edits.push({
                    range: new monaco.Range(lineNum, insertCol, lineNum, insertCol),
                    text: mark + ' '
                });
            }
        }

        if (edits.length > 0) {
            window.monacoEditor.executeEdits('toggle-comment', edits);
        }
    }

    // ================================================
    // Editor Toolbar Functions
    // ================================================

    /**
     * Delete the current line(s)
     */
    function deleteCurrentLine() {
        if (!window.monacoEditor) return;
        if (deleteBlockAtCursor()) return;
        const action = window.monacoEditor.getAction('editor.action.deleteLines');
        if (action) action.run();
    }

    /**
     * On a line that opens an object or array (`"buyer": {`), delete the whole
     * block rather than just its first line, and the comma it leaves dangling if
     * it was the last member (see shared/line-block.js). Single-line cursor or
     * selection only — a multi-line selection deletes exactly what's selected.
     * @returns {boolean} true when a block was deleted
     */
    function deleteBlockAtCursor() {
        const editor = window.monacoEditor;
        const model = editor.getModel();
        const sel = editor.getSelection();
        if (!window.LineBlock || !model || !sel || sel.startLineNumber !== sel.endLineNumber) return false;

        const block = window.LineBlock.findBlock(model.getLinesContent(), sel.startLineNumber);
        if (!block) return false;

        const { startLine, endLine, commaAt } = block;
        const lineCount = model.getLineCount();
        const range = endLine < lineCount
            ? new monaco.Range(startLine, 1, endLine + 1, 1)
            : startLine > 1
                ? new monaco.Range(startLine - 1, model.getLineMaxColumn(startLine - 1), endLine, model.getLineMaxColumn(endLine))
                : new monaco.Range(1, 1, endLine, model.getLineMaxColumn(endLine));
        const edits = [{ range, text: '' }];
        if (commaAt) {
            edits.push({ range: new monaco.Range(commaAt.line, commaAt.column, commaAt.line, commaAt.column + 1), text: '' });
        }

        editor.pushUndoStop();
        editor.executeEdits('delete-block', edits);
        editor.pushUndoStop();
        const line = Math.min(startLine, model.getLineCount());
        editor.setPosition({ lineNumber: line, column: model.getLineFirstNonWhitespaceColumn(line) || 1 });
        return true;
    }

    /**
     * Infer the type from a JSON value
     * @param {string} value - The JSON value string
     * @returns {string|null} - The inferred type, or null if cannot infer
     */
    function inferType(value) {
        if (value === 'null') return null; // Cannot infer
        if (value === 'true' || value === 'false') return 'boolean';
        if (/^-?\d+$/.test(value)) return 'number';
        if (/^-?\d+\.\d+$/.test(value)) return 'number';
        if (value.startsWith('"') && value.endsWith('"')) return 'string';
        if (value.startsWith('[')) return 'string'; // Arrays become string by default
        if (value.startsWith('{')) return 'string'; // Objects become string by default
        return 'string'; // Default fallback
    }

    /**
     * Cycle through variable states on current line (4-way toggle with Ctrl+M)
     * 1. Regular value → Input Variable: "key": 123 → "key": "{{key:number}}", //123
     * 2. Input Variable → ENV Variable: "key": "{{key:number}}", //123 → "key": "{{ENV:}}", //123
     * 3. ENV Variable → A8 Variable: "key": "{{ENV:xyz}}", //123 → "key": "{{A8:}}", //123
     * 4. A8 Variable → Restore: "key": "{{A8:xyz}}", //123 → "key": 123
     */
    function cycleLineVariable() {
        if (!window.monacoEditor) return;

        const model = window.monacoEditor.getModel();
        const position = window.monacoEditor.getPosition();
        const lineContent = model.getLineContent(position.lineNumber);

        // Parse JSON key-value pattern with optional trailing comment: "key": value, //comment
        const match = lineContent.match(/^(\s*)"([^"]+)":\s*(.+?)(,?)(\s*)(\/\/(.*))?$/);
        if (!match) {
            showFooterNotification('warning', 'Place cursor on a key-value line', { persistent: false });
            return;
        }

        const [, indent, key, value, comma, whitespace, commentPart, commentValue] = match;
        const trimmedValue = value.trim();

        // Check current state and cycle to next
        const isA8Variable = trimmedValue.includes('{{A8:');
        const isEnvVariable = trimmedValue.includes('{{ENV:') && !isA8Variable;
        const isInputVariable = trimmedValue.includes('{{') && !isEnvVariable && !isA8Variable;

        if (isA8Variable) {
            // State 4 → State 1: A8 Variable → Restore original from comment (or cycle to blank)
            if (commentValue !== undefined && commentValue.trim()) {
                // Restore original value from comment
                const originalValue = commentValue.trim();
                const newLine = `${indent}"${key}": ${originalValue}${comma}`;

                window.monacoEditor.executeEdits('restore-from-variable', [{
                    range: new monaco.Range(position.lineNumber, 1, position.lineNumber, lineContent.length + 1),
                    text: newLine
                }]);

                // Dismiss autocomplete when restoring original value
                window.monacoEditor.trigger('keyboard', 'hideSuggestWidget', {});

                window.TemplateCompletions.updateDecorations();
                return;
            } else {
                // No original to restore - cycle back to blank input variable
                const newLine = `${indent}"${key}": "{{}}"${comma}`;

                window.monacoEditor.executeEdits('cycle-to-blank-variable', [{
                    range: new monaco.Range(position.lineNumber, 1, position.lineNumber, lineContent.length + 1),
                    text: newLine
                }]);

                // Position cursor inside {{}} for typing
                const cursorColumn = indent.length + key.length + 4 + 3; // after "{{
                window.monacoEditor.setPosition({ lineNumber: position.lineNumber, column: cursorColumn });

                window.TemplateCompletions.updateDecorations();
                return;
            }
        } else if (isEnvVariable) {
            // State 3 → State 4: ENV Variable → A8 Variable (keep comment)
            const comment = commentValue !== undefined ? ` //${commentValue}` : '';
            const newLine = `${indent}"${key}": "{{A8:}}"${comma}${comment}`;

            window.monacoEditor.executeEdits('convert-to-a8-variable', [{
                range: new monaco.Range(position.lineNumber, 1, position.lineNumber, lineContent.length + 1),
                text: newLine
            }]);

            // Position cursor after A8: and trigger autocomplete
            const cursorColumn = indent.length + key.length + 4 + 6 + 1; // "{{A8: = 6 chars
            window.monacoEditor.setPosition({ lineNumber: position.lineNumber, column: cursorColumn });
            window.monacoEditor.trigger('keyboard', 'editor.action.triggerSuggest', {});

            window.TemplateCompletions.updateDecorations();
            return;
        } else if (isInputVariable) {
            // State 2 → State 3: Input Variable → ENV Variable (keep comment)
            const comment = commentValue !== undefined ? ` //${commentValue}` : '';
            const newLine = `${indent}"${key}": "{{ENV:}}"${comma}${comment}`;

            window.monacoEditor.executeEdits('convert-to-env-variable', [{
                range: new monaco.Range(position.lineNumber, 1, position.lineNumber, lineContent.length + 1),
                text: newLine
            }]);

            // Position cursor after ENV: and trigger autocomplete
            const cursorColumn = indent.length + key.length + 4 + 7 + 1; // "{{ENV: = 7 chars
            window.monacoEditor.setPosition({ lineNumber: position.lineNumber, column: cursorColumn });
            window.monacoEditor.trigger('keyboard', 'editor.action.triggerSuggest', {});

            window.TemplateCompletions.updateDecorations();
            return;
        } else {
            // State 1 → State 2: Regular value → Input Variable
            const inferredType = inferType(trimmedValue);

            if (inferredType === null) {
                showFooterNotification('info', 'Cannot infer type from null value. Use string, number, or boolean.', { persistent: false });
                return;
            }

            const newValue = `"{{${key}:${inferredType}}}"`;
            const newLine = `${indent}"${key}": ${newValue}${comma} //${trimmedValue}`;

            window.monacoEditor.executeEdits('convert-to-variable', [{
                range: new monaco.Range(position.lineNumber, 1, position.lineNumber, lineContent.length + 1),
                text: newLine
            }]);

            window.TemplateCompletions.updateDecorations();
        }
    }

    /**
     * Check if cursor is inside a template variable {{...}}
     * Returns { inside: boolean, varStart: number, varEnd: number }
     * Handles edge cases like cursor between { and { or between } and }
     */
    function isCursorInsideVariable() {
        if (!window.monacoEditor) return { inside: false };

        const model = window.monacoEditor.getModel();
        const position = window.monacoEditor.getPosition();
        if (!model || !position) return { inside: false };

        const lineContent = model.getLineContent(position.lineNumber);
        const col = position.column - 1; // 0-indexed cursor position

        const textBefore = lineContent.substring(0, col);
        const textAfter = lineContent.substring(col);

        // Find opening {{ before cursor
        let lastOpen = textBefore.lastIndexOf('{{');

        // Edge case: cursor is between { and { (e.g., "{|{...")
        // textBefore ends with { and textAfter starts with {
        if (lastOpen === -1 && textBefore.endsWith('{') && textAfter.startsWith('{')) {
            lastOpen = col - 1; // The { before cursor is start of {{
        }

        if (lastOpen === -1) return { inside: false };

        // Check there's no }} between {{ and cursor (would mean we're outside)
        const betweenOpenAndCursor = lineContent.substring(lastOpen, col);
        if (betweenOpenAndCursor.includes('}}')) {
            return { inside: false };
        }

        // Find closing }} after the opening
        const searchAfterOpen = lineContent.substring(lastOpen + 2);
        let closeIndex = searchAfterOpen.indexOf('}}');

        // Edge case: cursor is between } and }
        if (closeIndex === -1 && textBefore.endsWith('}') && textAfter.startsWith('}')) {
            // Cursor is between }}, calculate relative position
            closeIndex = col - 1 - lastOpen - 2;
        }

        if (closeIndex === -1) {
            // No closing }} found - incomplete variable, still consider inside
            return {
                inside: true,
                varStart: lastOpen,
                varEnd: lineContent.length
            };
        }

        // Calculate absolute position of }} end
        const closeEnd = lastOpen + 2 + closeIndex + 2;

        return {
            inside: true,
            varStart: lastOpen,
            varEnd: closeEnd
        };
    }

    /**
     * GitHub Issue #180: Detect variable type at cursor for modifier insertion
     * Returns the data type of the variable the cursor is inside, or null
     */
    function getVariableTypeAtCursor() {
        if (!window.monacoEditor) return null;

        const model = window.monacoEditor.getModel();
        const position = window.monacoEditor.getPosition();
        if (!model || !position) return null;

        const lineContent = model.getLineContent(position.lineNumber);
        const col = position.column - 1;

        // Find the {{...}} containing the cursor
        const textBefore = lineContent.substring(0, col);
        const lastOpen = textBefore.lastIndexOf('{{');
        if (lastOpen === -1) return null;

        const afterOpen = lineContent.substring(lastOpen + 2);
        const closeIdx = afterOpen.indexOf('}}');
        if (closeIdx === -1) return null;

        const varContent = afterOpen.substring(0, closeIdx);

        // Parse type from variable content: NAME:type or :type or NAME:type|modifiers
        const colonIdx = varContent.indexOf(':');
        if (colonIdx === -1) return null;

        const afterFirstColon = varContent.substring(colonIdx + 1);
        // Type is up to the next : or | or end
        const typeMatch = afterFirstColon.match(/^(string|number|boolean|date|datetime)/i);
        if (typeMatch) return typeMatch[1].toLowerCase();

        return null;
    }

    /**
     * GitHub Issue #180: Get modifier items for a given data type
     */
    function getModifierItemsForType(dataType) {
        // #30 (James, 2026-12-02): Rules, in place of Modifier. Everything here is written after the type and changes
        // nothing about the value: its checks, what's sent when it is blank, and how it's sent. Steps (upper, round…) are fx.
        // (James, 2026-12-03: "show it's to edit": x and y where the numbers go; taken, the item goes in with its number
        // selected, 0 or 3 or 50, to type over; Tab moves to the next. `snippet`: as inserted, a Monaco snippet.)
        const checks = {
            string: [
                { label: 'x..y', detail: 'length from x to y', snippet: '${1:3}..${2:50}' },
                { label: 'x..', detail: 'length x or more', snippet: '${1:3}..' },
                { label: '..y', detail: 'length up to y', snippet: '..${1:50}' },
                { label: 'x', detail: 'length exactly x', snippet: '${1:10}' }
            ],
            number: [
                { label: '>x', detail: 'more than x', snippet: '>${1:0}' },
                { label: '>=x', detail: 'x or more', snippet: '>=${1:0}' },
                { label: '<=y', detail: 'y or less', snippet: '<=${1:100}' },
                { label: 'x..y', detail: 'from x to y', snippet: '${1:1}..${2:999}' },
                { label: 'int', detail: 'a whole number' }
            ],
            date: [
                { label: '+xd', detail: 'x days later (w weeks, M months)', snippet: '+${1:1}d' },
                { label: '-xd', detail: 'x days earlier', snippet: '-${1:1}d' },
                ...(dataType === 'datetime' ? [{ label: '+xh', detail: 'x hours later (m minutes)', snippet: '+${1:1}h' }] : [])
            ]
        };
        const sections = [];
        const own = checks[dataType === 'datetime' ? 'date' : dataType];
        // (help: each section's own docs, so help mode reaches every item: James, 2026-12-05)
        if (own) sections.push({ heading: dataType === 'date' || dataType === 'datetime' ? 'Shift the date' : 'Checks', help: dataType === 'date' || dataType === 'datetime' ? 'argot-templates#date-math-modifiers' : 'argot-templates#validation-behaviour', items: own.map(c => Object.assign({ extra: true }, c)) });
        sections.push({ heading: 'When blank', help: 'argot-templates#empty-value-modifiers', items: [
            { label: 'opt', detail: 'leave the key out', icon: 'diamond-minus', flag: true },
            { label: 'null', detail: 'send null', icon: 'circle-off', flag: true }
        ] });
        sections.push({ heading: 'How it\'s sent', help: 'argot-templates#the-asstring-modifier', items: [
            { label: 'asString', detail: 'send as text', flag: true },
            ...(dataType === 'string' || !dataType ? [{ label: 'noTrim', detail: 'keep spaces', flag: true }] : [])
        ] });
        return sections;
    }

    /**
     * GitHub Issue #180, #30: the Rules menu for the variable at the cursor: its checks, then When blank and How it's
     * sent, each flag ticked while it is set (a click sets it, or takes it off).
     */
    function populateModifierDropdown() {
        const menu = document.getElementById('modifierDropdownMenu');
        if (!menu) return;
        const at = placeholderAtCursor();
        const read = at && at.read;
        const set = (read && read.flags) || [];
        menu.innerHTML = '';
        getModifierItemsForType(read ? read.type : null).forEach(section => {
            const head = document.createElement('div');
            head.className = 'toolbar-dropdown-heading';
            head.textContent = section.heading;
            menu.appendChild(head);
            section.items.forEach(item => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'toolbar-dropdown-item rules-item';
                btn.setAttribute('data-modifier', item.label);
                if (section.help) btn.setAttribute('data-help', section.help);
                const on = item.flag && set.indexOf(item.label) >= 0;
                if (item.flag) btn.setAttribute('aria-pressed', String(on));
                const mark = document.createElement('span');
                mark.className = 'rules-mark icon';
                if (item.icon) mark.innerHTML = window.Icons ? window.Icons.icon(item.icon) : '';
                const word = document.createElement('code');
                word.textContent = item.label;
                const said = document.createElement('span');
                said.className = 'rules-detail';
                said.textContent = item.detail;
                const tick = document.createElement('span');
                tick.className = 'rules-tick icon';
                if (on && window.Icons) tick.innerHTML = window.Icons.icon('check');
                btn.append(mark, word, said, tick);
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (item.flag) toggleFlagAtCursor(item.label);
                    else insertModifierAtCursor(item.snippet || item.label, true, !!item.snippet);
                    document.getElementById('modifierDropdown')?.classList.remove('open');
                });
                menu.appendChild(btn);
            });
        });
    }

    /** The {{…}} the cursor is in: its line, where its content starts and ends (columns), and how it reads. */
    function placeholderAtCursor() {
        if (!window.monacoEditor || !window.TemplateRules) return null;
        const model = window.monacoEditor.getModel();
        const position = window.monacoEditor.getPosition();
        if (!model || !position) return null;
        const line = model.getLineContent(position.lineNumber);
        const col = position.column - 1;
        const open = line.substring(0, col).lastIndexOf('{{');
        if (open === -1) return null;
        const close = line.indexOf('}}', open + 2);
        if (close === -1 || close + 2 < col) return null;
        const content = line.substring(open + 2, close);
        const read = window.TemplateRules.readContent(content.trim(), null);
        if (!read || read.kind !== 'user') return null;
        return { lineNumber: position.lineNumber, from: open + 3, to: close + 1, content, read };
    }

    /**
     * #30 (James, 2026-12-03: "when we have a line that's a variable, Rules and Formula are enabled, and it puts it in the
     * right spot"): the variable they act on is the one the cursor is in, or else the first one on the cursor's line.
     * `lineVariable()` finds that one; `moveIntoLineVariable()` puts the cursor in it (before its }}), so everything
     * after acts on it as if the cursor had been there. Returns false when the line has none.
     */
    function lineVariable() {
        if (!window.monacoEditor || !window.TemplateRules) return null;
        if (placeholderAtCursor()) return { inside: true };
        const model = window.monacoEditor.getModel();
        const position = window.monacoEditor.getPosition();
        if (!model || !position) return null;
        const line = model.getLineContent(position.lineNumber);
        const re = /\{\{([^}]*)\}\}/g;
        let m;
        while ((m = re.exec(line)) !== null) {
            const read = window.TemplateRules.readContent(m[1].trim(), null);
            if (read && read.kind === 'user') return { inside: false, lineNumber: position.lineNumber, column: m.index + m[0].length - 1, name: read.name };
        }
        return null;
    }
    function moveIntoLineVariable() {
        const at = lineVariable();
        if (!at) return false;
        if (!at.inside) window.monacoEditor.setPosition({ lineNumber: at.lineNumber, column: at.column });
        return true;
    }
    window.DbmnLineVariable = { find: lineVariable, moveInto: moveIntoLineVariable };   // (modules/template-fx.js)

    /**
     * #30 (James, 2026-12-02): a flag set or taken off the variable at the cursor, written after its type and checks
     * ({{code:string ..10 opt}}). opt and null are one or the other; a variable with no type is given one ({{sku}} is
     * {{sku:string opt}}).
     */
    function toggleFlagAtCursor(flag) {
        const at = placeholderAtCursor();
        if (!at) { showFooterNotification('warning', 'Place cursor inside a {{variable}}', { persistent: false }); return; }
        const read = at.read;
        if (read.error) { showFooterNotification('warning', `Fix this variable first: ${read.error}`, { persistent: false }); return; }
        let c = at.content.trim();
        const fx = /^FX\s*:/i.test(c) ? 'FX:' : '';
        if (fx) c = c.slice(c.indexOf(':') + 1).trim();
        const colon = window.TemplateRules.indexOfTop(c, ':');
        const pipe = window.TemplateRules.indexOfTop(c, '|');
        const name = c.startsWith(':') ? '' : (colon >= 0 && (pipe < 0 || colon < pipe) ? c.slice(0, colon) : (pipe >= 0 ? c.slice(0, pipe) : c)).trim();
        let flags = (read.flags || []).slice();
        const had = flags.indexOf(flag) >= 0;
        if (flag === 'opt' || flag === 'null') flags = flags.filter(f => f !== 'opt' && f !== 'null');
        else flags = flags.filter(f => f !== flag);
        if (!had) flags.push(flag);
        const head = [read.type || 'string'].concat(read.checks || [], flags).join(' ');
        const now = fx + name + ':' + head + (read.steps || []).map(s => ' | ' + s).join('');
        window.monacoEditor.executeEdits('rules', [{ range: new monaco.Range(at.lineNumber, at.from, at.lineNumber, at.to), text: now }]);
        window.monacoEditor.focus();
        window.TemplateCompletions.updateDecorations();
        updateToolbarButtonStates();
    }

    /**
     * GitHub Issue #180, #30: a type's extra goes after the type with a space (`{{qty:number >0}}`), before any
     * steps; a step or flag goes at the end after a pipe (`{{sku:string | upper}}`).
     */
    function insertModifierAtCursor(modifier, extra, snippet) {
        if (!window.monacoEditor) return;

        const model = window.monacoEditor.getModel();
        const position = window.monacoEditor.getPosition();
        if (!model || !position) return;

        const lineContent = model.getLineContent(position.lineNumber);
        const col = position.column - 1;

        // Find the {{...}} containing the cursor
        const textBefore = lineContent.substring(0, col);
        const lastOpen = textBefore.lastIndexOf('{{');
        if (lastOpen === -1) {
            showFooterNotification('warning', 'Place cursor inside a {{variable}}', { persistent: false });
            return;
        }

        const afterOpen = lineContent.substring(lastOpen + 2);
        const closeIdx = afterOpen.indexOf('}}');
        if (closeIdx === -1) {
            showFooterNotification('warning', 'Incomplete variable — missing }}', { persistent: false });
            return;
        }

        const content = afterOpen.substring(0, closeIdx);
        const pipe = window.TemplateRules ? window.TemplateRules.indexOfTop(content, '|') : content.indexOf('|');
        // An extra: after the type and its extras (before the first pipe); a step or flag: at the end
        let at = extra && pipe !== -1 ? content.substring(0, pipe).replace(/\s+$/, '').length : content.replace(/\s+$/, '').length;
        // (#30: a check goes before the flags written after it: {{q:number >0 opt}}, not {{q:number opt >0}})
        if (extra) {
            const flag = /\s(opt|null|asString|noTrim)\b/i.exec(content.substring(0, at));
            if (flag) at = flag.index;
        }
        let text = extra ? ` ${modifier}` : ` | ${modifier}`;
        const insertCol = lastOpen + 2 + at + 1; // 1-indexed for Monaco

        const snippets = snippet && window.monacoEditor.getContribution && window.monacoEditor.getContribution('snippetController2');
        window.monacoEditor.focus();
        if (snippets) {
            // (its number selected to type over; Tab to the next)
            window.monacoEditor.setPosition({ lineNumber: position.lineNumber, column: insertCol });
            snippets.insert(text);
        } else {
            if (snippet) text = text.replace(/\$\{\d+:([^}]*)\}/g, '$1');
            window.monacoEditor.executeEdits('insert-modifier', [{
                range: new monaco.Range(position.lineNumber, insertCol, position.lineNumber, insertCol),
                text
            }]);
            // Position cursor after the inserted modifier
            window.monacoEditor.setPosition({
                lineNumber: position.lineNumber,
                column: insertCol + text.length
            });
        }

        window.TemplateCompletions.updateDecorations();
        updateToolbarButtonStates();
    }

    /**
     * Toggle {{}} at cursor position - simple insert/remove
     * Insert: adds {{}} at cursor and triggers autocomplete
     * Remove: removes the entire {{...}} variable (including all content)
     */
    function toggleInsertVariable() {
        if (!window.monacoEditor) return;

        const model = window.monacoEditor.getModel();
        const position = window.monacoEditor.getPosition();
        const varInfo = isCursorInsideVariable();

        if (varInfo.inside) {
            // We're inside {{...}} - remove the entire variable
            window.monacoEditor.executeEdits('remove-variable', [{
                range: new monaco.Range(position.lineNumber, varInfo.varStart + 1, position.lineNumber, varInfo.varEnd + 1),
                text: '' // Remove entirely
            }]);

            window.monacoEditor.setPosition({ lineNumber: position.lineNumber, column: varInfo.varStart + 1 });
            window.monacoEditor.trigger('keyboard', 'hideSuggestWidget', {});
            window.TemplateCompletions.updateDecorations();
            updateToolbarButtonStates(); // Update button text
            return;
        }

        // Not inside {{}} - insert it
        window.monacoEditor.executeEdits('insert-variable', [{
            range: new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column),
            text: '{{}}'
        }]);

        window.monacoEditor.setPosition({ lineNumber: position.lineNumber, column: position.column + 2 });
        window.monacoEditor.trigger('keyboard', 'editor.action.triggerSuggest', {});
        window.TemplateCompletions.updateDecorations();
        updateToolbarButtonStates(); // Update button text
    }

    // ================================================
    // #30 (James, 2026-12-02): Variable ▾, the first of Variable, Rules, Formula
    // ================================================
    const VARIABLE_TYPES = [['string', 'Text'], ['number', 'Number'], ['boolean', 'True or false'], ['date', 'Date'], ['datetime', 'Date and time']];
    const GENERATED_VARIABLES = [
        ['A8:sequence', 'Sequence number', 'one more each row'],
        ['A8:date', "Today's date", 'YYYYMMDD'],
        ['A8:datetime', 'Date and time now', 'ISO 8601'],
        ['A8:PAGE:0', 'Page number', 'for paging'],
        ['A8:SIZE:20', 'Page size', 'for paging']
    ];

    /** The key-value line at the cursor: its parts, or null. */
    function keyValueLineAtCursor() {
        const model = window.monacoEditor && window.monacoEditor.getModel();
        const position = window.monacoEditor && window.monacoEditor.getPosition();
        if (!model || !position) return null;
        const lineContent = model.getLineContent(position.lineNumber);
        const m = lineContent.match(/^(\s*)"([^"]+)":\s*(.+?)(,?)(\s*)(\/\/(.*))?$/);
        if (!m || lineContent.trimStart().startsWith('//')) return null;
        return { lineNumber: position.lineNumber, lineContent, indent: m[1], key: m[2], value: m[3].trim(), comma: m[4], comment: m[7] };
    }

    /** What the variable at the cursor is, for the menu's ticks: { kind: 'input'|'env'|'a8', type, name, content } or null. */
    function variableAtCursor() {
        const info = isCursorInsideVariable();
        if (!info.inside || !window.monacoEditor) return null;
        const model = window.monacoEditor.getModel();
        const line = model.getLineContent(window.monacoEditor.getPosition().lineNumber);
        const content = line.substring(info.varStart + 2, Math.max(info.varStart + 2, info.varEnd - 2)).trim();
        if (/^ENV\s*:/i.test(content)) return { kind: 'env', name: content.replace(/^ENV\s*:/i, '').trim(), content, info };
        if (/^A8\s*:/i.test(content)) return { kind: 'a8', name: content, content, info };
        const read = window.TemplateRules ? window.TemplateRules.readContent(content, null) : null;
        return { kind: 'input', type: read && read.type, name: read && read.name, content, info };
    }

    /**
     * The variable chosen from the menu (`inner`, as written inside {{ }}): it takes the place of the one at the cursor;
     * else, on a key-value line whose value isn't one, it becomes the value, the old value kept in a comment (as Ctrl+M
     * does); else it goes in at the cursor.
     */
    function setVariableAtCursor(inner, opts) {
        const editor = window.monacoEditor;
        if (!editor) return;
        const position = editor.getPosition();
        const at = variableAtCursor();
        const line = keyValueLineAtCursor();
        let range, text, caret;
        if (at) {
            range = new monaco.Range(position.lineNumber, at.info.varStart + 1, position.lineNumber, at.info.varEnd + 1);
            text = `{{${inner}}}`;
            caret = at.info.varStart + 1 + 2 + (inner.startsWith(':') ? 0 : inner.length);   // (inside, before the }})
        } else if (line && !line.value.includes('{{')) {
            const comment = line.comment !== undefined && line.comment.trim() ? ` //${line.comment}` : ` //${line.value}`;
            const newLine = `${line.indent}"${line.key}": "{{${inner}}}"${line.comma}${comment}`;
            range = new monaco.Range(line.lineNumber, 1, line.lineNumber, line.lineContent.length + 1);
            text = newLine;
            caret = line.indent.length + line.key.length + 7 + (inner.startsWith(':') ? 0 : inner.length) + 1;
        } else {
            range = new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column);
            text = `{{${inner}}}`;
            caret = position.column + 2 + (inner.startsWith(':') ? 0 : inner.length);
        }
        editor.pushUndoStop();
        editor.executeEdits('variable-menu', [{ range, text }]);
        editor.pushUndoStop();
        editor.setPosition({ lineNumber: position.lineNumber, column: caret });
        editor.focus();
        if (opts && opts.suggest) editor.trigger('keyboard', 'editor.action.triggerSuggest', {});
        window.TemplateCompletions.updateDecorations();
        updateToolbarButtonStates();
    }

    /** Input › a type: the variable at the cursor keeps its name and the rest (checks, flags, formula) and takes the
     *  type; a new one is named after the line's key, or left for a name. */
    function setInputType(type) {
        const at = variableAtCursor();
        if (at && at.kind === 'input' && at.name) {
            const c = at.content;
            const m = /^(\s*[^:|\s]+)\s*(:\s*[A-Za-z]+)?/.exec(c);
            setVariableAtCursor(m ? m[1] + ':' + type + c.slice(m[0].length) : `${at.name}:${type}`);
            return;
        }
        const line = keyValueLineAtCursor();
        setVariableAtCursor(`${line && !at ? line.key : ''}:${type}`);
    }

    /** Remove variable: a line Ctrl+M or this menu made gets its old value back from the comment; else the {{ }} goes. */
    function removeVariableAtCursor() {
        const editor = window.monacoEditor;
        const line = keyValueLineAtCursor();
        if (line && /^"\{\{[^}]*\}\}"$/.test(line.value) && line.comment !== undefined && line.comment.trim()) {
            editor.pushUndoStop();
            editor.executeEdits('remove-variable', [{ range: new monaco.Range(line.lineNumber, 1, line.lineNumber, line.lineContent.length + 1), text: `${line.indent}"${line.key}": ${line.comment.trim()}${line.comma}` }]);
            editor.pushUndoStop();
            editor.focus();
            window.TemplateCompletions.updateDecorations();
            updateToolbarButtonStates();
            return;
        }
        toggleInsertVariable();
    }

    function populateVariableMenu() {
        const menu = document.getElementById('variableDropdownMenu');
        if (!menu) return;
        const sqlMenu = window.EndpointSql && window.EndpointSql.active();   // (dobermann#75: a query's menu is shorter: endpoint-sql.js)
        const at = sqlMenu ? null : variableAtCursor();
        const icon = name => (window.Icons ? window.Icons.icon(name) : '');
        const close = () => document.getElementById('variableDropdown')?.classList.remove('open');
        const row = (o) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'toolbar-dropdown-item var-item' + (o.sub ? ' has-sub' : '');
            b.setAttribute('role', 'menuitem');
            if (o.id) b.setAttribute('data-var', o.id);
            if (o.help) b.setAttribute('data-help', o.help);
            if (o.disabled) b.disabled = true;
            if (o.on) b.setAttribute('aria-checked', 'true');
            b.innerHTML = `<span class="var-mark icon">${o.icon ? icon(o.icon) : ''}</span><span class="var-label"></span><span class="var-detail"></span><span class="var-end icon">${o.sub ? icon('chevron-right') : o.on ? icon('check') : ''}</span>`;
            b.querySelector('.var-label').textContent = o.label;
            b.querySelector('.var-detail').textContent = o.detail || '';
            if (o.run) b.addEventListener('click', (e) => { e.stopPropagation(); close(); window.monacoEditor && window.monacoEditor.focus(); o.run(); });
            return b;
        };
        const sub = (o, items) => {
            const wrap = document.createElement('div');
            wrap.className = 'toolbar-submenu';
            wrap.setAttribute('data-sub', o.id);
            const head = row(Object.assign({}, o, { sub: true, id: undefined }));
            head.setAttribute('aria-haspopup', 'menu');
            head.addEventListener('click', (e) => {
                e.stopPropagation();
                if (head.disabled) return;
                menu.querySelectorAll('.toolbar-submenu.open').forEach(x => { if (x !== wrap) x.classList.remove('open'); });
                wrap.classList.add('open');   // (hover has likely opened it already: a click keeps it open, for touch too)
            });
            head.addEventListener('mouseenter', () => { menu.querySelectorAll('.toolbar-submenu.open').forEach(x => { if (x !== wrap) x.classList.remove('open'); }); if (!head.disabled) wrap.classList.add('open'); });
            const list = document.createElement('div');
            list.className = 'toolbar-dropdown-menu toolbar-submenu-menu';
            list.setAttribute('role', 'menu');
            items.forEach(i => list.appendChild(row(Object.assign({ help: o.help }, i))));
            wrap.append(head, list);
            return wrap;
        };
        if (sqlMenu) {
            window.EndpointSql.populateVariableMenu(menu, row, sub);
            return;
        }
        menu.innerHTML = '';
        menu.appendChild(at
            ? row({ id: 'remove', icon: 'x', label: 'Remove variable', detail: 'Ctrl+Shift+M', help: 'argot-templates#ctrlshiftm--insert-variable-brackets', run: removeVariableAtCursor })
            : row({ id: 'insert', icon: 'braces', label: 'Insert {{ }} here', detail: 'Ctrl+Shift+M', help: 'argot-templates#ctrlshiftm--insert-variable-brackets', run: toggleInsertVariable }));
        const sep = document.createElement('div');
        sep.className = 'toolbar-dropdown-sep';
        menu.appendChild(sep);

        const line = keyValueLineAtCursor();
        const guess = line && !line.value.includes('{{') ? inferType(line.value) : null;
        menu.appendChild(sub({ id: 'input', icon: 'file-spreadsheet', label: 'Input', detail: 'from your file', help: 'argot-templates#data-types' }, VARIABLE_TYPES.map(([type, label]) => ({
            id: 'input:' + type, label, detail: type + (guess === type ? ' · this value' : ''),
            on: !!(at && at.kind === 'input' && at.type === type), run: () => setInputType(type)
        }))));
        menu.appendChild(sub({ id: 'generated', icon: 'sparkle', label: 'Generated', detail: 'made as it runs', help: 'argot-templates#automatic-variables-a8' }, GENERATED_VARIABLES.map(([inner, label, detail]) => ({
            id: inner, label, detail,
            on: !!(at && at.kind === 'a8' && at.content.toLowerCase() === inner.toLowerCase()), run: () => setVariableAtCursor(inner)
        }))));
        const env = (window.currentActiveEnvironment && window.currentActiveEnvironment.variables) || {};
        const names = Object.keys(env);
        menu.appendChild(sub({ id: 'env', icon: 'server', label: 'Environment', detail: names.length ? '' : 'none in this environment', disabled: !names.length, help: 'argot-templates#environment-variables-env' }, names.map(name => ({
            id: 'ENV:' + name, label: name, detail: '',
            on: !!(at && at.kind === 'env' && at.name === name), run: () => setVariableAtCursor('ENV:' + name)
        }))));
    }

    /**
     * Apply specific variable type to current line
     * @param {string} type - 'input', 'env', or 'a8'
     */
    function applyLineVariable(type) {
        if (!window.monacoEditor) return;

        const model = window.monacoEditor.getModel();
        const position = window.monacoEditor.getPosition();
        const lineContent = model.getLineContent(position.lineNumber);

        // Parse JSON key-value pattern with optional trailing comment
        const match = lineContent.match(/^(\s*)"([^"]+)":\s*(.+?)(,?)(\s*)(\/\/(.*))?$/);
        if (!match) {
            showFooterNotification('warning', 'Place cursor on a key-value line', { persistent: false });
            return;
        }

        const [, indent, key, value, comma, whitespace, commentPart, commentValue] = match;
        const trimmedValue = value.trim();

        // Preserve existing comment or use current value
        let comment = '';
        if (commentValue !== undefined && commentValue.trim()) {
            comment = ` //${commentValue}`;
        } else if (!trimmedValue.includes('{{')) {
            comment = ` //${trimmedValue}`;
        }

        let newLine;
        let cursorColumn;

        switch (type) {
            case 'input':
                const inferredType = inferType(trimmedValue.includes('{{') ? 'string' : trimmedValue);
                const typeStr = inferredType || 'string';
                newLine = `${indent}"${key}": "{{${key}:${typeStr}}}"${comma}${comment}`;
                break;
            case 'env':
                newLine = `${indent}"${key}": "{{ENV:}}"${comma}${comment}`;
                cursorColumn = indent.length + key.length + 4 + 7 + 1;
                break;
            case 'a8':
                newLine = `${indent}"${key}": "{{A8:}}"${comma}${comment}`;
                cursorColumn = indent.length + key.length + 4 + 6 + 1;
                break;
            default:
                return;
        }

        window.monacoEditor.executeEdits('apply-line-variable', [{
            range: new monaco.Range(position.lineNumber, 1, position.lineNumber, lineContent.length + 1),
            text: newLine
        }]);

        // Position cursor and trigger autocomplete for env/a8
        if (cursorColumn) {
            window.monacoEditor.setPosition({ lineNumber: position.lineNumber, column: cursorColumn });
            window.monacoEditor.trigger('keyboard', 'editor.action.triggerSuggest', {});
        }

        window.TemplateCompletions.updateDecorations();
    }

    /**
     * Insert specific variable type at cursor position
     * @param {string} type - 'input', 'env', or 'a8'
     */
    function insertVariable(type) {
        if (!window.monacoEditor) return;

        const position = window.monacoEditor.getPosition();
        let textToInsert;
        let cursorOffset;

        switch (type) {
            case 'input':
                textToInsert = '{{}}';
                cursorOffset = 2;
                break;
            case 'env':
                textToInsert = '{{ENV:}}';
                cursorOffset = 6;
                break;
            case 'a8':
                textToInsert = '{{A8:}}';
                cursorOffset = 5;
                break;
            default:
                return;
        }

        window.monacoEditor.executeEdits('insert-variable', [{
            range: new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column),
            text: textToInsert
        }]);

        const cursorColumn = position.column + cursorOffset;
        window.monacoEditor.setPosition({ lineNumber: position.lineNumber, column: cursorColumn });
        window.monacoEditor.trigger('keyboard', 'editor.action.triggerSuggest', {});

        window.TemplateCompletions.updateDecorations();
    }

    // Keep convertToVariable as alias for backward compatibility
    function convertToVariable() {
        cycleLineVariable();
    }

    /**
     * Toggle BASE64 marker on key (toggle)
     * - If no :BASE64: converts "key": value to "key:BASE64": value
     * - If has :BASE64: converts "key:BASE64": value to "key": value
     */
    function encodeKey() {
        if (!window.monacoEditor) return;

        const model = window.monacoEditor.getModel();
        const position = window.monacoEditor.getPosition();
        const lineContent = model.getLineContent(position.lineNumber);

        // Parse JSON key-value pattern with optional comment: "key": value, //comment
        const match = lineContent.match(/^(\s*)"([^"]+)":\s*(.+?)(,?)(\s*)(\/\/(.*))?$/);
        if (!match) {
            showFooterNotification('warning', 'Place cursor on a key-value line', { persistent: false });
            return;
        }

        const [, indent, key, value, comma, whitespace, commentPart] = match;
        let newKey;

        // Toggle BASE64
        if (key.endsWith(':BASE64')) {
            // Remove :BASE64
            newKey = key.slice(0, -7);
        } else {
            // Add :BASE64
            newKey = `${key}:BASE64`;
        }

        // Preserve the comment if it exists
        const commentSuffix = commentPart ? ` ${commentPart}` : '';
        const newLine = `${indent}"${newKey}": ${value}${comma}${commentSuffix}`;

        window.monacoEditor.executeEdits('toggle-encode-key', [{
            range: new monaco.Range(position.lineNumber, 1, position.lineNumber, lineContent.length + 1),
            text: newLine
        }]);

        window.TemplateCompletions.updateDecorations();
    }

    /**
     * Update toolbar button states based on current cursor position
     * Line-specific buttons are enabled only on valid key-value lines
     */
    function updateToolbarButtonStates() {
        if (!window.monacoEditor) return;

        const model = window.monacoEditor.getModel();
        if (!model) return;

        const position = window.monacoEditor.getPosition();
        if (!position) return;

        // Check if multiple lines are selected (disable single-line operations)
        const selection = window.monacoEditor.getSelection();
        const isMultiLineSelection = selection && selection.startLineNumber !== selection.endLineNumber;

        const lineContent = model.getLineContent(position.lineNumber);

        // Check if line is commented
        const trimmed = lineContent.trimStart();
        const isCommented = trimmed.startsWith(window.EndpointSql && window.EndpointSql.active() ? '--' : '//');   // (dobermann#75)


        // Parse key-value pattern with optional comment (ignore commented lines for Variable/Encode)
        const match = lineContent.match(/^(\s*)"([^"]+)":\s*(.+?)(,?)(\s*)(\/\/(.*))?$/);
        const isKeyValueLine = !!match && !isCommented;

        // Check variable state for 4-way cycle (Value → Input → ENV → A8 → Value)
        const trimmedValue = match ? match[3].trim() : '';
        const isA8Variable = trimmedValue.includes('{{A8:');
        const isEnvVariable = trimmedValue.includes('{{ENV:') && !isA8Variable;
        const isInputVariable = trimmedValue.includes('{{') && !isEnvVariable && !isA8Variable;
        const hasCommentToRestore = match && match[7] !== undefined && match[7].trim();

        // Line Variable button: 4-way cycle - enabled for key-value lines
        // Disabled for A8 without comment (nothing to restore)
        const canCycleLineVariable = isKeyValueLine && !isMultiLineSelection &&
            (!isA8Variable || hasCommentToRestore);

        // Insert button: always enabled (can insert anywhere)
        const canInsertVariable = !isMultiLineSelection;

        // #30 (James, 2026-12-02): Variable is on wherever a variable can go (its menu inserts at the cursor off a
        // key-value line); Rules and Formula only once the cursor is in one
        const lineVariableBtn = document.getElementById('lineVariableBtn');
        const encodeBtn = document.getElementById('encodeBtn');
        void canCycleLineVariable;
        if (lineVariableBtn) {
            lineVariableBtn.disabled = !canInsertVariable;
        }
        const varInfo = isCursorInsideVariable();

        // Comment: a toggle per line (James, 2026-12-02): one icon, pressed on a line commented out (2026-12-04)
        const commentBtn = document.getElementById('commentBtn');
        if (commentBtn) {
            const off = !!isCommented;
            if (commentBtn.getAttribute('aria-pressed') !== String(off) || !commentBtn.dataset.drawn) {
                commentBtn.dataset.drawn = '1';
                commentBtn.setAttribute('aria-pressed', String(off));
                commentBtn.title = off ? 'Uncomment this line (Ctrl+/)' : 'Comment this line (Ctrl+/)';
                const lab = commentBtn.querySelector('.var-label');
                if (lab) lab.textContent = off ? 'Uncomment' : 'Comment';   // (James 2026-12-04: Comment and Uncomment)
            }
        }
        if (encodeBtn) {
            // Encode: disabled for multi-line selection (single-line operation only)
            encodeBtn.disabled = !isKeyValueLine || isMultiLineSelection;
            if (window.dbmnEditorKeys) window.dbmnEditorKeys.keyValue.set(!encodeBtn.disabled);
        }

        // GitHub Issue #180: Modifier button - enabled only when cursor is inside a typed {{variable:type}}
        // #30: Rules, for any variable (one with no type is given one when a flag is set); its label says the flag set
        const modifierBtn = document.getElementById('modifierBtn');
        if (modifierBtn) {
            const at = varInfo.inside ? placeholderAtCursor() : null;
            const onLine = at ? null : lineVariable();
            modifierBtn.disabled = !at && !onLine;
            if (window.dbmnEditorKeys) window.dbmnEditorKeys.inVariable.set(!modifierBtn.disabled);
            modifierBtn.title = at ? 'Checks, and what\'s sent when blank, for this variable'
                : onLine ? `Checks, and what's sent when blank, for ${onLine.name}` : 'Put the cursor on a line with a variable';
            const blank = at && (at.read.flags || []).filter(f => f === 'opt' || f === 'null')[0];
            const label = document.getElementById('rulesBtnLabel');
            if (label) label.textContent = blank ? `Rules · ${blank}` : 'Rules';
        }

        // Update Format button state - disabled on single line or empty content
        const formatBtn = document.getElementById('formatJsonBtn');
        if (formatBtn) {
            const content = model.getValue();
            const lineCount = model.getLineCount();
            // Disable if single line (already compact) or empty
            // (#30: or on one line with a variable written the old way: Format writes it the new way)
            const oldSpellings = lineCount <= 1 && window.TemplateCompletions && window.TemplateCompletions.oldSpellings
                ? window.TemplateCompletions.oldSpellings(content).length : 0;
            formatBtn.disabled = !content.trim() || (lineCount <= 1 && !oldSpellings);
        }
    }

    /**
     * #30 (James, 2026-12-03: "one menu, two doors"): a toolbar menu opened where the person is: at the mouse on a
     * right-click, or beside the margin's (x). The same menu as the toolbar's, built the same way; it goes back under its
     * button when it closes. `sub`: a sub-menu to open with it (Input, with the value's type marked).
     */
    function openToolbarMenuAt(which, x, y, sub) {
        const ids = { variable: ['variableDropdown', populateVariableMenu], rules: ['modifierDropdown', populateModifierDropdown], line: ['lineDropdown', null] };
        const [id, populate] = ids[which] || [];
        const dropdown = id && document.getElementById(id);
        if (!dropdown) return;
        ['variableDropdown', 'modifierDropdown', 'lineDropdown'].forEach(d => document.getElementById(d)?.classList.remove('open', 'at-point'));
        updateToolbarButtonStates();
        if (populate) populate();
        const menu = dropdown.querySelector(':scope > .toolbar-dropdown-menu');
        if (!menu) return;
        menu.style.setProperty('--at-x', Math.round(x) + 'px');
        menu.style.setProperty('--at-y', Math.round(y) + 'px');
        dropdown.classList.add('open', 'at-point');
        const subMenu = sub ? menu.querySelector(`[data-sub="${sub}"]`) : null;
        if (subMenu) {
            subMenu.classList.add('open');
            // (the type the value is marked "this value": focused, so Enter takes it)
            const marked = Array.from(subMenu.querySelectorAll('[data-var]')).find(b => /this value/.test(b.textContent || ''));
            if (marked) setTimeout(() => marked.focus(), 0);
        }
        // (kept on screen: moved up or left when it would run off the bottom or the right)
        requestAnimationFrame(() => {
            const r = menu.getBoundingClientRect();
            if (r.bottom > window.innerHeight - 4) menu.style.setProperty('--at-y', Math.max(4, Math.round(y - (r.bottom - window.innerHeight) - 8)) + 'px');
            if (r.right > window.innerWidth - 4) menu.style.setProperty('--at-x', Math.max(4, Math.round(x - (r.right - window.innerWidth) - 8)) + 'px');
        });
    }
    window.DbmnEditorMenus = { openAt: openToolbarMenuAt };   // (modules/template-fx.js: the margin's (x))

    /**
     * Setup toolbar button click handlers and keyboard shortcuts
     */
    function setupToolbarHandlers() {
        // #30: Variable ▾, its menu built as it opens (the cursor's variable, the active environment's names)
        const variableDropdown = document.getElementById('variableDropdown');
        const lineVariableBtn = document.getElementById('lineVariableBtn');
        if (lineVariableBtn && variableDropdown) {
            lineVariableBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                document.getElementById('modifierDropdown')?.classList.remove('open');
                populateVariableMenu();
                variableDropdown.classList.toggle('open');
            });
        }

        // GitHub Issue #180: Modifier Dropdown - toggle open/close with dynamic menu
        const modifierDropdown = document.getElementById('modifierDropdown');
        const modifierBtn = document.getElementById('modifierBtn');
        if (modifierBtn && modifierDropdown) {
            modifierBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                moveIntoLineVariable();
                variableDropdown?.classList.remove('open');
                populateModifierDropdown();
                modifierDropdown.classList.toggle('open');
            });
        }

        // #30: Line ▾ (Comment, Encode, Delete line): its items keep their own handlers, below
        const lineDropdown = document.getElementById('lineDropdown');
        const lineMenuBtn = document.getElementById('lineMenuBtn');
        if (lineMenuBtn && lineDropdown) {
            lineMenuBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                variableDropdown?.classList.remove('open');
                modifierDropdown?.classList.remove('open');
                updateToolbarButtonStates();
                lineDropdown.classList.toggle('open');
            });
        }
        [lineVariableBtn, modifierBtn].forEach(b => b?.addEventListener('click', () => lineDropdown?.classList.remove('open')));

        // (a menu opened at the mouse goes back under its button when its button opens it)
        [variableDropdown, modifierDropdown, lineDropdown].forEach(d => d?.querySelector(':scope > .toolbar-dropdown-btn')
            ?.addEventListener('click', () => d.classList.remove('at-point'), true));

        // Close all dropdowns when clicking outside
        document.addEventListener('click', () => {
            [variableDropdown, modifierDropdown, lineDropdown].forEach(d => d?.classList.remove('open', 'at-point'));
        });

        // Comment button
        const commentBtn = document.getElementById('commentBtn');
        if (commentBtn) {
            commentBtn.addEventListener('click', () => {
                if (window.monacoEditor) {
                    window.monacoEditor.focus();
                    toggleLineComment();
                    updateToolbarButtonStates();
                }
            });
        }

        // Encode button
        const encodeBtn = document.getElementById('encodeBtn');
        if (encodeBtn) {
            encodeBtn.addEventListener('click', () => {
                if (window.monacoEditor) {
                    window.monacoEditor.focus();
                    encodeKey();
                }
            });
        }

        // Delete line button
        const deleteLineBtn = document.getElementById('deleteLineBtn');
        if (deleteLineBtn) {
            deleteLineBtn.addEventListener('click', () => {
                if (window.monacoEditor) {
                    window.monacoEditor.focus();
                    deleteCurrentLine();
                }
            });
        }

        // Undo button
        const undoBtn = document.getElementById('undoBtn');
        if (undoBtn) {
            undoBtn.addEventListener('click', () => {
                if (window.monacoEditor) {
                    window.monacoEditor.focus();
                    window.monacoEditor.trigger('toolbar', 'undo', null);
                    canRedo = true;
                    updateUndoRedoButtons();
                }
            });
        }

        // Redo button
        const redoBtn = document.getElementById('redoBtn');
        if (redoBtn) {
            redoBtn.addEventListener('click', () => {
                if (window.monacoEditor) {
                    window.monacoEditor.focus();
                    window.monacoEditor.trigger('toolbar', 'redo', null);
                    updateUndoRedoButtons();
                }
            });
        }
    }

    /**
     * Update Undo/Redo button states based on editor history
     */
    function updateUndoRedoButtons() {
        if (!window.monacoEditor) return;

        const model = window.monacoEditor.getModel();
        if (!model) return;

        const undoBtn = document.getElementById('undoBtn');
        const redoBtn = document.getElementById('redoBtn');

        const currentVersion = model.getAlternativeVersionId();
        const canUndo = initialVersionId !== null && currentVersion !== initialVersionId;

        if (undoBtn) {
            undoBtn.disabled = !canUndo;
        }
        if (redoBtn) {
            redoBtn.disabled = !canRedo;
        }
    }

    /**
     * Register Monaco editor cursor position listener for toolbar state updates
     */
    function setupToolbarCursorListener() {
        if (!window.monacoEditor) return;

        const model = window.monacoEditor.getModel();

        // Track initial version for undo/redo
        if (model) {
            initialVersionId = model.getAlternativeVersionId();
        }

        window.monacoEditor.onDidChangeCursorPosition(() => {
            updateToolbarButtonStates();
        });

        // Also update on selection change (for multi-line selection detection)
        window.monacoEditor.onDidChangeCursorSelection(() => {
            updateToolbarButtonStates();
        });

        // Track content changes for undo/redo buttons
        window.monacoEditor.onDidChangeModelContent(() => {
            // New edit clears redo stack
            canRedo = false;
            updateUndoRedoButtons();
        });

        // Initial state update
        updateToolbarButtonStates();
        updateUndoRedoButtons();
    }

    // Template variable decoration functions
    function setupTemplateVariableDecorations() {
        // Store current decorations to manage them
        window.templateVariableDecorations = [];
    }

    // Comment decoration functions
    function setupCommentDecorations() {
        // Store current comment decorations to manage them
        window.commentDecorations = [];
    }

    function updateCommentDecorations() {
        if (!window.monacoEditor) return;

        const model = window.monacoEditor.getModel();
        const text = model.getValue();
        const decorations = [];

        // Find single-line comments
        const singleLineRegex = /\/\/.*$/gm;
        let match;

        while ((match = singleLineRegex.exec(text)) !== null) {
            const matchStart = match.index;
            const matchEnd = matchStart + match[0].length;

            decorations.push({
                range: new monaco.Range(
                    model.getPositionAt(matchStart).lineNumber,
                    model.getPositionAt(matchStart).column,
                    model.getPositionAt(matchEnd).lineNumber,
                    model.getPositionAt(matchEnd).column
                ),
                options: {
                    inlineClassName: 'json-comment-single-line',
                    hoverMessage: { value: 'Comment' }
                }
            });
        }

        // Find multi-line comments
        const multiLineRegex = /\/\*[\s\S]*?\*\//g;
        while ((match = multiLineRegex.exec(text)) !== null) {
            const matchStart = match.index;
            const matchEnd = matchStart + match[0].length;

            decorations.push({
                range: new monaco.Range(
                    model.getPositionAt(matchStart).lineNumber,
                    model.getPositionAt(matchStart).column,
                    model.getPositionAt(matchEnd).lineNumber,
                    model.getPositionAt(matchEnd).column
                ),
                options: {
                    inlineClassName: 'json-comment-multi-line',
                    hoverMessage: { value: 'Multi-line comment' }
                }
            });
        }

        // Apply comment decorations (replace previous ones)
        window.commentDecorations = window.monacoEditor.deltaDecorations(
            window.commentDecorations || [],
            decorations
        );
    }

    /**
     * Find duplicate keys in JSON text
     * Returns array of { key, line, column } for each duplicate
     */
    function findDuplicateKeys(text) {
        const duplicates = [];
        const keysByLevel = [{}]; // Stack of key sets for nested objects
        let currentLevel = 0;
        let inString = false;
        let escapeNext = false;
        let currentKey = '';
        let keyStart = -1;
        let collectingKey = false;
        let line = 1;
        let column = 1;
        let keyLine = 1;
        let keyColumn = 1;

        for (let i = 0; i < text.length; i++) {
            const char = text[i];

            // Track line/column
            if (char === '\n') {
                line++;
                column = 1;
            } else {
                column++;
            }

            // Handle escape sequences
            if (escapeNext) {
                escapeNext = false;
                if (collectingKey) currentKey += char;
                continue;
            }

            if (char === '\\' && inString) {
                escapeNext = true;
                if (collectingKey) currentKey += char;
                continue;
            }

            // Handle string boundaries
            if (char === '"' && !escapeNext) {
                if (!inString) {
                    inString = true;
                    // Check if this could be a key (after { or ,)
                    let j = i - 1;
                    while (j >= 0 && /\s/.test(text[j])) j--;
                    if (j >= 0 && (text[j] === '{' || text[j] === ',')) {
                        collectingKey = true;
                        currentKey = '';
                        keyStart = i;
                        keyLine = line;
                        keyColumn = column - 1;
                    }
                } else {
                    inString = false;
                    if (collectingKey) {
                        // Check if followed by colon (confirming it's a key)
                        let j = i + 1;
                        while (j < text.length && /\s/.test(text[j])) j++;
                        if (text[j] === ':') {
                            // This is a key - check for duplicates at current level
                            if (keysByLevel[currentLevel][currentKey]) {
                                duplicates.push({
                                    key: currentKey,
                                    line: keyLine,
                                    column: keyColumn
                                });
                            } else {
                                keysByLevel[currentLevel][currentKey] = true;
                            }
                        }
                        collectingKey = false;
                    }
                }
                continue;
            }

            // Collect key characters
            if (inString && collectingKey) {
                currentKey += char;
                continue;
            }

            // Track nesting level
            if (!inString) {
                if (char === '{') {
                    currentLevel++;
                    keysByLevel[currentLevel] = {};
                } else if (char === '}') {
                    keysByLevel[currentLevel] = {};
                    currentLevel = Math.max(0, currentLevel - 1);
                } else if (char === '[') {
                    // Arrays don't have keys, but can contain objects
                } else if (char === ']') {
                    // End of array
                }
            }
        }

        return duplicates;
    }

    function validateJsonAfterCommentStripping() {
        if (!window.monacoEditor) return;
        // dobermann#75: a query is checked by the host's read-only check instead (endpoint-sql.js)
        if (window.EndpointSql && window.EndpointSql.active()) {
            monaco.editor.setModelMarkers(window.monacoEditor.getModel(), 'json-validation', []);
            window.EndpointSql.check();
            return;
        }

        const model = window.monacoEditor.getModel();
        const text = model.getValue();

        const markers = [];

        // Check for duplicate keys first (JSON.parse doesn't catch these)
        const duplicates = findDuplicateKeys(text);
        duplicates.forEach(dup => {
            markers.push({
                severity: monaco.MarkerSeverity.Error,
                startLineNumber: dup.line,
                startColumn: dup.column,
                endLineNumber: dup.line,
                endColumn: dup.column + dup.key.length + 2, // +2 for quotes
                message: `Duplicate key: "${dup.key}"`
            });
        });

        // The run's verdict (comments stripped, then JSON.parse), placed on the exact character or token in the text
        // as written: an extra comma marks the comma, an unclosed { marks that {, a bare {{placeholder}} marks itself
        // (shared/json-error-locate.js). An empty body is no body, as the run sends none.
        const bodyError = window.JsonErrorLocate
            ? window.JsonErrorLocate.checkJsonBody(text, window.stripJsonComments)
            : null;

        if (bodyError) {
            monaco.editor.setModelMarkers(model, 'json-validation', [{
                severity: monaco.MarkerSeverity.Error,
                startLineNumber: bodyError.line,
                startColumn: bodyError.column,
                endLineNumber: bodyError.endLine,
                endColumn: bodyError.endColumn,
                message: bodyError.message
            }]);
            return;
        }

        monaco.editor.setModelMarkers(model, 'json-validation', markers);
        if (markers.length === 0) {
            // Clear footer notification if it was showing a JSON error
            clearFooterNotification();
        }
    }

    function formatJsonTemplate() {

        if (!window.monacoEditor) {
            console.error('[FormatJSON] Monaco editor not available');
            return;
        }

        try {
            // Get current content
            const currentValue = window.monacoEditor.getValue();

            // Issue #251: Use unsafe stripper so JSON.parse reports the real
            // error location instead of blaming the first `//` comment.
            const stripped = window.stripJsonComments ? window.stripJsonComments(currentValue) : currentValue;

            try {
                // Handle empty body gracefully (common for GET requests with query params)
                if (!stripped || stripped.trim() === '') {
                    console.log('[FormatJSON] Empty body - nothing to format');
                    return;
                }
                JSON.parse(stripped); // This will throw if invalid
            } catch (parseError) {
                console.error('[FormatJSON] JSON parsing failed:', parseError);
                // Show error feedback on button
                const formatJsonBtn = document.getElementById('formatJsonBtn');
                if (formatJsonBtn) {
                    const originalText = formatJsonBtn.textContent;
                    formatJsonBtn.textContent = '❌ Invalid JSON';
                    formatJsonBtn.style.backgroundColor = 'var(--vscode-errorForeground)';
                    setTimeout(() => {
                        formatJsonBtn.textContent = originalText;
                        formatJsonBtn.style.backgroundColor = '';
                    }, 2000);
                }
                // Show error details in footer notification
                // Where it is wrong, in the text as written (the same place the editor underlines)
                const located = window.JsonErrorLocate ? window.JsonErrorLocate.locateJsonError(currentValue) : null;
                const errorMessage = located
                    ? `line ${located.line}, column ${located.column}: ${located.message}`
                    : (parseError.message || 'Invalid JSON syntax');
                showFooterNotification('error', `Format failed: ${errorMessage}`, { persistent: false });
                return;
            }


            if (!window.jsoncParser) {
                console.error('[FormatJSON] JSONC parser not available');
                return;
            }

            const edits = window.jsoncParser.format(currentValue, undefined, {
                tabSize: 2,
                insertSpaces: true,
                eol: '\n'
            });

            // The JSON laid out, then every placeholder in the one spelling, a space either side of each | (James,
            // 2026-12-01: `{{supplierSku:string|opt}}` → `{{supplierSku:string | opt}}`). Spacing only, never what is sent
            const laidOut = edits && edits.length > 0 ? window.jsoncParser.applyEdits(currentValue, edits) : currentValue;
            // (James, 2026-12-03: "for any known issues with syntax, can we FIX it when we press Format?": every
            // placeholder written the old way is written the new way, as its Quick Fix would; Undo takes it back)
            const old = window.TemplateCompletions && window.TemplateCompletions.oldSpellings ? window.TemplateCompletions.oldSpellings(laidOut) : [];
            const converted = old.slice().sort((a, b) => b.start - a.start)
                .reduce((text, o) => text.slice(0, o.start) + o.now + text.slice(o.end), laidOut);
            const formatted = window.TemplateRules && window.TemplateRules.spaceTemplate ? window.TemplateRules.spaceTemplate(converted) : converted;

            if (formatted !== currentValue) {

                // Use executeEdits instead of setValue to preserve undo history
                const model = window.monacoEditor.getModel();
                const fullRange = model.getFullModelRange();
                window.monacoEditor.executeEdits('format', [{
                    range: fullRange,
                    text: formatted
                }]);

                // Refresh decorations after formatting
                updateCommentDecorations();
                window.TemplateCompletions.updateDecorations();
                validateJsonAfterCommentStripping();
                if (old.length) {
                    showFooterNotification('success', `Format wrote ${old.length} variable${old.length === 1 ? '' : 's'} the new way. Undo puts ${old.length === 1 ? 'it' : 'them'} back.`, { persistent: false });
                }
            }

        } catch (error) {
            console.error('[FormatJSON] Error formatting JSON:', error);
        }
    }

    /**
     * The editor in `container` (Monaco loaded): its language, options, right-click menu, Format, the template's
     * suggestions and colouring, and the toolbar wired to it. `value`: the body to start with.
     */
    function create(container, options) {
        opts = options || {};
        // Configure JSON language features - Disable built-in validation
        // We use our own validation that understands template variables like {{VAR}}
        // Monaco's built-in validation would show errors for template syntax
        monaco.languages.json.jsonDefaults.setDiagnosticsOptions({
            validate: false,  // Disable Monaco's JSON validation (conflicts with template syntax)
            allowComments: true,  // Enable JSON comments support
            schemas: [],
            enableSchemaRequest: false,
            schemaRequest: 'ignore',
            schemaValidation: 'ignore'  // Ignore schema validation too
        });

        // Register JSONC language if not already registered
        // Monaco standalone doesn't have JSONC by default, only JSON
        const registeredLanguages = monaco.languages.getLanguages().map(l => l.id);

        if (!registeredLanguages.includes('jsonc')) {
            // Register JSONC as a language
            monaco.languages.register({ id: 'jsonc' });

            // Set language configuration for JSONC (comments, brackets, etc.)
            monaco.languages.setLanguageConfiguration('jsonc', {
                comments: {
                    lineComment: '//',
                    blockComment: ['/*', '*/']
                },
                brackets: [
                    ['{', '}'],
                    ['[', ']']
                ],
                autoClosingPairs: [
                    { open: '{', close: '}' },
                    { open: '[', close: ']' },
                    { open: '"', close: '"', notIn: ['string'] }
                ],
                surroundingPairs: [
                    { open: '{', close: '}' },
                    { open: '[', close: ']' },
                    { open: '"', close: '"' }
                ],
                folding: {
                    markers: {
                        start: /^\s*\/\/\s*#?region\b/,
                        end: /^\s*\/\/\s*#?endregion\b/
                    }
                }
            });
        }

        // Define custom Monaco theme from VS Code CSS variables
        defineVSCodeTheme();

        // Get Monaco Editor container element
        const monacoContainer = container;
        const initialValue = opts.value || '';

        // Create Monaco Editor
        window.monacoEditor = monaco.editor.create(monacoContainer, {
            value: initialValue,
            language: 'jsonc',  // Use JSONC (JSON with Comments) language mode
            theme: 'vscode-current',
            // (inline the page scrolls, so nothing sticks: sticky scroll is on in full window only, James 2026-12-04)
            stickyScroll: Object.assign({}, window.DBMN_STICKY_SCROLL, { enabled: false }),
            automaticLayout: true,
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            wordWrap: 'on',
            lineNumbers: 'on',
            folding: true,
            selectOnLineNumbers: true,
            renderLineHighlight: 'none',
            scrollbar: {
                // Issue #249: enable auto scrollbars so large bodies scroll within the editor
                // (height is capped in updateMonacoEditorHeight) and find-widget reveal works.
                vertical: 'auto',
                horizontal: 'auto',
                alwaysConsumeMouseWheel: false
            },
            overviewRulerLanes: 0,     // Hide overview ruler (right side markers)
            hideCursorInOverviewRuler: true,
            overviewRulerBorder: false,
            fontSize: 14,
            fontFamily: 'Consolas, Monaco, "Courier New", monospace',
            tabSize: 2,
            insertSpaces: true,
            detectIndentation: false,
            // Ensure suggestions work properly - GitHub Issue #128
            quickSuggestions: true,
            suggestOnTriggerCharacters: true,
            wordBasedSuggestions: 'off',  // Disable word-based suggestions to see only our custom ones
            snippetSuggestions: 'none',   // Disable snippet suggestions
            // (#30: the lists and the hint over the cursor drawn over the page, not cut off at the editor's top edge)
            fixedOverflowWidgets: true,
            parameterHints: { enabled: true, cycle: false },
            suggest: {
                showWords: false,          // Don't show word suggestions
                showSnippets: false        // Don't show snippet suggestions
            }
        });

        // Ensure the model language is set to jsonc (Monaco may default to plaintext)
        const model = window.monacoEditor.getModel();
        if (model && model.getLanguageId() !== 'jsonc') {
            monaco.editor.setModelLanguage(model, 'jsonc');
        }

        // Disable Monaco's built-in JSON/JSONC completions - we provide our own
        // This prevents duplicate suggestions from Monaco's language service
        if (monaco.languages.json && monaco.languages.json.jsonDefaults) {
            monaco.languages.json.jsonDefaults.setDiagnosticsOptions({
                validate: true,
                allowComments: true,
                schemas: [],
                enableSchemaRequest: false
            });
            monaco.languages.json.jsonDefaults.setModeConfiguration({
                documentFormattingEdits: true,
                documentRangeFormattingEdits: true,
                completionItems: false,  // Disable built-in completions
                hovers: false,
                documentSymbols: true,
                tokens: true,
                colors: true,
                foldingRanges: true,
                diagnostics: true,
                selectionRanges: true
            });
        }

        // GitHub Issue #175: Register template completion provider for auto-complete
        if (window.TemplateCompletions && window.TemplateCompletions.registerCompletionProvider) {
            window.TemplateCompletions.registerCompletionProvider();
        }

        // Add Ctrl+/ keybinding to toggle line comments (like VS Code)
        // Use addAction for more reliable keybinding support in webviews
        window.monacoEditor.addAction({
            id: 'toggle-line-comment',
            label: 'Toggle Line Comment',
            keybindings: [
                monaco.KeyMod.CtrlCmd | monaco.KeyCode.Slash,
                monaco.KeyMod.CtrlCmd | monaco.KeyCode.US_SLASH
            ],
            run: function (editor) {
                const action = editor.getAction('editor.action.commentLine');
                if (action) {
                    action.run();
                }
            }
        });

        // #30 (James, 2026-12-03): right-click is the toolbar again, where the mouse is: the template's three, the
        // line's three, then Format. The same words, in the same order. Variable and Rules open their menus at the mouse.
        (function addContextMenu(ed) {
            if (!ed.createContextKey) return;
            window.dbmnEditorKeys = { inVariable: ed.createContextKey('dbmnInVariable', false), keyValue: ed.createContextKey('dbmnKeyValueLine', false) };
            let at = { x: 0, y: 0 };
            ed.onContextMenu(e => { const b = e.event.browserEvent; at = { x: b.clientX, y: b.clientY }; updateToolbarButtonStates(); });
            const item = (id, label, group, order, run, precondition) => ed.addAction({
                id: 'dbmn.' + id, label, contextMenuGroupId: group, contextMenuOrder: order, run, ...(precondition ? { precondition } : {})
            });
            item('variable', 'Variable…', '0_dbmn_template', 1, () => setTimeout(() => openToolbarMenuAt('variable', at.x, at.y), 0));
            // (always listed, as on the toolbar: hidden ones can't be learnt; outside a variable, a hint says why not)
            const inVariable = (then) => () => {
                if (window.dbmnEditorKeys.inVariable.get()) return then();
                showFooterNotification('info', 'Put the cursor on a line with a {{variable}}', { persistent: false });
            };
            item('rules', 'Rules…', '0_dbmn_template', 2, inVariable(() => { moveIntoLineVariable(); setTimeout(() => openToolbarMenuAt('rules', at.x, at.y), 0); }));
            item('formula', 'Formula…', '0_dbmn_template', 3, inVariable(() => window.TemplateFx && window.TemplateFx.openAtCursor()));
            item('comment', 'Comment / uncomment', '0_dbmn_x_line', 1, () => { toggleLineComment(); updateToolbarButtonStates(); });
            item('encode', 'Encode (Base64)', '0_dbmn_x_line', 2, () => {
                if (window.dbmnEditorKeys.keyValue.get()) return encodeKey();
                showFooterNotification('info', 'Encode works on a "key": value line', { persistent: false });
            });
            item('delete-line', 'Delete line', '0_dbmn_x_line', 3, () => deleteCurrentLine());
            ed.addAction({ id: 'dbmn.format', label: 'Format', contextMenuGroupId: '0_dbmn_y_body', contextMenuOrder: 1,
                keybindings: [monaco.KeyMod.Shift | monaco.KeyMod.Alt | monaco.KeyCode.KeyF], run: () => formatJsonTemplate() });
        })(window.monacoEditor);

        // Add template variable decorations for {{VARIABLE}} syntax
        setupTemplateVariableDecorations();

        // Add comment decorations
        setupCommentDecorations();

        window.monacoEditor.onDidChangeModelContent(() => {
            // Update template variable decorations
            window.TemplateCompletions.updateDecorations();

            // Update comment decorations
            updateCommentDecorations();

            // Validate JSON after stripping comments
            validateJsonAfterCommentStripping();

            if (opts.onChange) opts.onChange();
        });

        // Setup toolbar button handlers
        setupToolbarHandlers();

        // #30: fx beside each variable, and on the toolbar: the formula builder on a variable (modules/template-fx.js)
        if (window.TemplateFx) window.TemplateFx.attach(window.monacoEditor);

        // Setup cursor position listener for toolbar button state updates
        setupToolbarCursorListener();

    // Handle Format JSON button clicks
    var formatJsonBtn = document.getElementById('formatJsonBtn');
    if (formatJsonBtn) {
        formatJsonBtn.addEventListener('click', function(e) {
            e.preventDefault();
            if (window.EndpointSql && window.EndpointSql.active()) { window.EndpointSql.format(); return; }   // (dobermann#75)
            formatJsonTemplate();
        });
    }

        // Initialize template variable decorations
        window.TemplateCompletions.updateDecorations();
        return window.monacoEditor;
    }

    /**
     * Issue #249: full window for the body editor, on any page that has it (the object page too, James 2026-12-22:
     * "we've lost the maximise button"). Toggles .editor-fullscreen on the section holding it (core.css pins
     * #bodySection to the window) and lays Monaco out again; Esc leaves. `after(on)`: the page's own steps.
     */
    function fullWindow(section, after) {
        const btn = document.getElementById('fullscreenBtn');
        if (!btn || !section) return;
        const setFullscreen = (on) => {
            section.classList.toggle('editor-fullscreen', on);
            // Footer becomes a hover/focus "peek bar" while full-window (core.css).
            document.body.classList.toggle('is-editor-fullscreen', on);
            btn.setAttribute('aria-pressed', on ? 'true' : 'false');
            btn.setAttribute('title', on ? 'Exit full window (Esc)' : 'Toggle full window (Esc to exit)');
            // (sticky scroll only in full window, where the editor scrolls on its own)
            if (window.monacoEditor) window.monacoEditor.updateOptions({ stickyScroll: Object.assign({}, window.DBMN_STICKY_SCROLL, { enabled: on }) });
            requestAnimationFrame(() => {
                if (window.monacoEditor) window.monacoEditor.layout();
                if (after) after(on);
                if (window._toolbarOverflowAdjust) window._toolbarOverflowAdjust();
            });
        };
        btn.addEventListener('click', () => setFullscreen(!section.classList.contains('editor-fullscreen')));
        // Esc exits fullscreen. Skip if Monaco's find widget owns the keystroke.
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && section.classList.contains('editor-fullscreen')) {
                if (section.querySelector('.find-widget.visible')) return;
                setFullscreen(false);
            }
        });
    }

    window.DbmnBodyEditor = {
        fullWindow: fullWindow,
        mount: mount,
        create: create,
        format: formatJsonTemplate,
        validate: validateJsonAfterCommentStripping,
        updateCommentDecorations: updateCommentDecorations,
        findDuplicateKeys: findDuplicateKeys,
        updateToolbarButtonStates: updateToolbarButtonStates
    };
})();
