// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Template Completions Module
 * GitHub Issue #128: Template Variable Syntax Highlighting & Validation
 * GitHub Issue #175: String and Number Type Modifiers
 *
 * Provides Monaco editor auto-complete and syntax highlighting for:
 * - A8 system variables ({{A8:sequence}}, {{A8:date}}, {{A8:datetime}})
 * - Type modifiers (string, number, boolean, date, datetime)
 * - Date/datetime format specifiers (iso, YYYY-MM-DD, etc.)
 * - ENV variables ({{ENV:varName}})
 * - User variables with modifiers:
 *   - {{varName:string|modifier}} - String modifiers (upper, lower, 3-50, etc.)
 *   - {{varName:number|modifier}} - Number modifiers (int, >0, rnd(2), etc.)
 *   - {{varName:date:format}} - Date format (iso, YYYY-MM-DD, etc.)
 *   - {{varName:date:format|+2d}} - Date format + date math modifier
 *
 * Syntax:
 * - Colon (:) after type = FORMAT (dates only)
 * - Pipe (|) after type or format = MODIFIER (all types)
 */
(function() {
    'use strict';

    // =============================================================================
    // Template Variable Validation Constants
    // =============================================================================
    // (list and lookup are steps since #30, offered after a pipe whatever the type: `| list:uom wms`)
    const VALID_TYPES = ['string', 'number', 'boolean', 'date', 'datetime'];
    // GitHub Issue #245: 'page' and 'size' drive pagination (also valid in the request body)
    const VALID_A8_VARS = ['sequence', 'date', 'datetime', 'page', 'size'];
    const VALID_SEQUENCE_MODIFIERS = ['local', 'global', 'parent'];
    const VALID_DATE_FORMATS = ['iso', 'yyyy-mm-dd', 'dd-mm-yyyy', 'mm/dd/yyyy', 'yyyymmdd', 'excel', 'dd/mm/yyyy hh:mm:ss', 'date', 'time', 'hh:mm', 'hh:mm:ss'];

    // GitHub Issue #175: String and Number Modifiers
    const VALID_STRING_MODIFIERS = ['upper', 'lower', 'notrim', 'opt', 'null', 'asstring'];
    const VALID_NUMBER_MODIFIERS = ['int', 'floor', 'ceil', 'opt', 'null', 'asstring'];
    // Pattern-based modifiers: n for exact length, n-, -n, n-m for length constraints
    // Pattern-based modifiers: n-, -n, n-m for length; >n, >=n, <n, <=n for comparisons; rnd(n) for rounding
    // d=days, w=weeks, M=months, y=years, h=hours, m=minutes
    // Case-sensitive: M (months) vs m (minutes)
    const DATE_MATH_PATTERN = /^[+-]\d+[dwMyhm]$/; // +2d, -1w, +2M, +1y, +4h, +30m

    // =============================================================================
    // Helper Functions
    // =============================================================================

    /**
     * Get description for A8 variable
     */
    function getA8Description(varName) {
        const descriptions = {
            'sequence': 'Auto-incrementing number for each transaction',
            'date': 'Current date (default: YYYYMMDD)',
            'datetime': 'Current date and time (default: ISO 8601)',
            // GitHub Issue #245: pagination drivers (work in query params or the body)
            'page': 'Pagination page number — {{A8:PAGE:start:totalCountPath}}',
            'size': 'Pagination page size — {{A8:SIZE:value:sizePath}}'
        };
        return descriptions[varName.toLowerCase()] || varName;
    }

    /**
     * Get CSS class for a modifier based on its type
     */
    function getModifierClass(modifier, dataType, hasError) {
        if (hasError) return 'tmpl-error';

        const modLower = modifier.toLowerCase();

        // Empty value modifiers - special color
        if (modLower === 'opt' || modLower === 'null') {
            return 'tmpl-modifier-empty';
        }

        // Validation modifiers - use a distinct color
        if (dataType === 'string') {
            // Exact length or length ranges
            if (/^\d+$/.test(modifier) || /^\d+-\d*$/.test(modifier) || /^-\d+$/.test(modifier)) {
                return 'tmpl-modifier-validation';
            }
        }
        if (dataType === 'number') {
            if (modLower === 'int' || /^[><]=?/.test(modifier)) {
                return 'tmpl-modifier-validation';
            }
        }

        // Transform modifiers
        if (['upper', 'lower', 'notrim', 'floor', 'ceil'].includes(modLower) ||
            /^rnd\(\d+\)$/i.test(modifier)) {
            return 'tmpl-modifier-transform';
        }

        // Date math
        if (DATE_MATH_PATTERN.test(modifier)) {
            return 'tmpl-modifier-transform';
        }

        // Format strings
        return 'tmpl-format';
    }

    /**
     * GitHub Issue #175: Tokenize template variable content for syntax highlighting
     *
     * Parses content like:
     * - "Name" → user variable
     * - "Name:string" → user variable + type
     * - "Name:string|upper" → user variable + type + modifier
     * - ":string|3-50" → inferred name + type + modifier
     * - "A8:datetime:iso|+2d" → A8 prefix + A8 type + format + modifier
     * - "ENV:host" → ENV prefix + ENV name
     *
     * @param {string} content - The content inside {{ }}
     * @param {boolean} isA8 - Whether this is an A8 variable
     * @param {boolean} isENV - Whether this is an ENV variable
     * @returns {Array<{text: string, type: string, dataType?: string, hover?: string}>}
     */
    function tokenizeTemplateContent(content, isA8, isENV) {
        const tokens = [];

        if (!content) return tokens;

        // Find position of first colon and first pipe
        const firstColonIdx = content.indexOf(':');
        const firstPipeIdx = content.indexOf('|');

        if (/^FX:/i.test(content)) {
            // A calculated value: FX:name:type | @x | … (James, 2026-12-01)
            tokens.push({ text: content.substring(0, 2), type: 'fx-prefix' });
            tokens.push({ text: ':', type: 'separator' });
            return tokens.concat(tokenizeTemplateContent(content.substring(3), false, false));
        } else if (isA8) {
            // A8 variable: A8:type[:format][|modifier]
            // First part is "A8"
            tokens.push({ text: 'A8', type: 'a8-prefix' });
            tokens.push({ text: ':', type: 'separator' });

            const afterA8 = content.substring(3); // After "A8:"
            tokenizeA8Content(afterA8, tokens);
        } else if (isENV) {
            // ENV variable: ENV:name
            tokens.push({ text: 'ENV', type: 'env-prefix' });
            tokens.push({ text: ':', type: 'separator' });

            const envName = content.substring(4); // After "ENV:"
            if (envName) {
                tokens.push({ text: envName, type: 'env-value' });
            }
        } else if (firstColonIdx === 0) {
            // Inferred variable: :type or :type|modifier
            tokens.push({ text: ':', type: 'separator' });
            const afterColon = content.substring(1);
            tokenizeTypeAndModifiers(afterColon, tokens);
        } else if (firstColonIdx > 0) {
            // Named variable: Name:type or Name:type|modifier
            const varName = content.substring(0, firstColonIdx);
            tokens.push({ text: varName, type: 'user-var' });
            tokens.push({ text: ':', type: 'separator' });
            const afterColon = content.substring(firstColonIdx + 1);
            tokenizeTypeAndModifiers(afterColon, tokens);
        } else {
            // Just a variable name (no type)
            tokens.push({ text: content, type: 'user-var' });
        }

        return tokens;
    }

    /**
     * Tokenize A8 variable content (after "A8:")
     * Format: type[:format][|modifier]
     */
    function tokenizeA8Content(content, tokens) {
        // Check for pipe (modifier)
        const pipeIdx = content.indexOf('|');
        const beforePipe = pipeIdx !== -1 ? content.substring(0, pipeIdx) : content;
        const afterPipe = pipeIdx !== -1 ? content.substring(pipeIdx + 1) : '';

        // The A8 type (sequence, date, datetime), then its format and shift: after a colon (old) or a space (#30)
        const a8Type = (/^[A-Za-z]*/.exec(beforePipe) || [''])[0];
        tokens.push({ text: a8Type, type: 'a8-value' });
        const rest = beforePipe.substring(a8Type.length);
        if (rest.startsWith(':')) {
            tokens.push({ text: ':', type: 'separator' });
            tokens.push({ text: rest.substring(1), type: 'format' });
        } else {
            pushWords(rest, tokens, a8Type.toLowerCase(), 'format');
        }

        // Modifiers (after pipe)
        if (afterPipe) {
            tokens.push({ text: '|', type: 'separator' });
            tokenizeModifiers(afterPipe, tokens, a8Type.toLowerCase());
        }
    }

    /**
     * The words after a type, as written (#30: `number >0 int`, `list uom wms`): spaces as separators, each word
     * a token. The texts add up to `text` exactly, so the decorations sit where they belong.
     */
    function pushWords(text, tokens, dataType, fallback) {
        const re = /(\s+|'[^']*'?|[^\s']+)/g;
        let m;
        while ((m = re.exec(text)) !== null) {
            const piece = m[0];
            if (/^\s+$/.test(piece)) tokens.push({ text: piece, type: 'separator' });
            else if (dataType === 'list' || dataType === 'lookup') tokens.push({ text: piece, type: 'format', dataType });
            else {
                const type = getModifierTokenType(piece, dataType);
                tokens.push({ text: piece, type: type === 'format' && fallback ? fallback : type, dataType });
            }
        }
    }

    /**
     * Tokenize type and modifiers
     * Format: type[ extras][|step|flag] (#30), or the old type[:format][|modifier]
     */
    function tokenizeTypeAndModifiers(content, tokens) {
        // (a pipe inside single quotes is text: if:blank 'a|b')
        const pipeIdx = rules() ? rules().indexOfTop(content, '|') : content.indexOf('|');
        const beforePipe = pipeIdx !== -1 ? content.substring(0, pipeIdx) : content;
        const afterPipe = pipeIdx !== -1 ? content.substring(pipeIdx + 1) : '';

        const lead = (/^\s*/.exec(beforePipe) || [''])[0];
        if (lead) tokens.push({ text: lead, type: 'separator' });
        const head = beforePipe.substring(lead.length);
        const word = (/^[A-Za-z]*/.exec(head) || [''])[0];
        const after = head.substring(word.length);
        // An unknown type is one piece, as written (it is underlined whole)
        const isType = !word || VALID_TYPES.includes(word.toLowerCase());
        const dataType = isType ? word : head;
        if (dataType) tokens.push({ text: dataType, type: 'type' });
        if (isType && after.startsWith(':')) {
            // The old way: the format or rule after the type's colon
            tokens.push({ text: ':', type: 'separator' });
            tokens.push({ text: after.substring(1), type: 'format' });
        } else if (isType && after) {
            pushWords(after, tokens, word.toLowerCase());
        }

        // Steps and flags (after pipe)
        if (afterPipe) {
            tokens.push({ text: '|', type: 'separator' });
            tokenizeModifiers(afterPipe, tokens, word.toLowerCase());
        }
    }

    /**
     * Tokenize pipe-delimited modifiers
     */
    function tokenizeModifiers(modifierStr, tokens, dataType) {
        const parts = rules() ? rules().splitTop(modifierStr, '|') : modifierStr.split('|');

        for (let i = 0; i < parts.length; i++) {
            const mod = parts[i];
            const modType = getModifierTokenType(mod, dataType);

            tokens.push({
                text: mod,
                type: modType,
                dataType: dataType
            });

            // Add pipe separator between modifiers
            if (i < parts.length - 1) {
                tokens.push({ text: '|', type: 'separator' });
            }
        }
    }

    /**
     * Determine the token type for a modifier
     */
    /** The formula's functions and the template's own words: a bare name that is none of them is an input (#30). */
    const STEP_WORDS = ['trim', 'upper', 'lower', 'dropzeros', 'first', 'last', 'replace', 'oneline', 'join', 'text', 'length', 'number', 'add', 'subtract',
        'multiply', 'divide', 'pctfrom', 'round', 'floor', 'ceil', 'if', 'lookup', 'list', 'readnum', 'readdate', 'ifblank', 'opt', 'null', 'asstring', 'notrim', 'int'];
    /** A step that is a bare name (`description`, `weight:number`): an input the chain declares and starts from (#30). */
    function isInputStep(modifier) {
        const m = /^([A-Za-z_][\w.]*)(:[A-Za-z]+)?$/.exec(String(modifier).trim());
        return !!m && STEP_WORDS.indexOf(m[1].toLowerCase()) < 0;
    }

    /** Is `word` a date format, written with the format's letters only (YYYY MM DD HH hh mm ss A) and marks? */
    function isDateFormatWord(word) {
        const w = String(word).replace(/^'|'$/g, '');
        return /^[YMDHhmsA\-\/:. T,]+$/.test(w) && /(YY|MM|DD|HH|hh|mm|ss)/.test(w);
    }

    function getModifierTokenType(written, dataType) {
        const modifier = String(written).trim();
        const modLower = modifier.toLowerCase();

        // A date's format (YYYYMMDDHHmmss, 'DD/MM/YYYY'): its letters, not an input's name (James, 2026-12-17)
        if ((dataType === 'date' || dataType === 'datetime') && isDateFormatWord(modifier)) return 'format';
        // #30: a bare name declares an input (James, 2026-12-01): Run Batch and Run API ask for it
        if (isInputStep(modifier)) return 'input';

        // #30's steps (round:2, if:blank 'x', lookup:uom tms wms, trim) and ranges with .. (3..10, 1..999)
        if (/^(round|if|lookup|trim):?/i.test(modifier) || /^rnd\(/i.test(modifier)) {
            return 'modifier-transform';
        }
        if (/^-?[\d.]*\.\.-?[\d.]*$/.test(modifier) && /\d/.test(modifier)) {
            return 'modifier-validation';
        }

        // Empty value modifiers (all types) - special handling
        if (modLower === 'opt' || modLower === 'null') {
            return 'modifier-empty-behavior';
        }
        // Output format directive (all types)
        if (modLower === 'asstring') {
            return 'modifier-transform';
        }

        // String modifiers
        if (dataType === 'string') {
            // Validation: exact length, length constraints
            if (/^\d+$/.test(modifier) || /^\d+-\d*$/.test(modifier) || /^-\d+$/.test(modifier)) {
                return 'modifier-validation';
            }
            // Transform: upper, lower, noTrim
            if (['upper', 'lower', 'notrim'].includes(modLower)) {
                return 'modifier-transform';
            }
        }

        // Number modifiers
        if (dataType === 'number') {
            // Validation: comparisons, int
            if (modLower === 'int' || /^[><]=?-?\d+/.test(modifier)) {
                return 'modifier-validation';
            }
            // Transform: rnd, floor, ceil
            if (/^rnd\(\d+\)$/i.test(modifier) || ['floor', 'ceil'].includes(modLower)) {
                return 'modifier-transform';
            }
        }

        // Date/datetime modifiers
        if (dataType === 'date' || dataType === 'datetime') {
            // Date math is a transform
            if (DATE_MATH_PATTERN.test(modifier)) {
                return 'modifier-transform';
            }
            // Format strings
            return 'format';
        }

        // Default
        return 'format';
    }

    /** The one reader of a template's spelling (template-rules.js, the run's own and Validate's: dobermann#29). */
    function rules() { return window.TemplateRules; }

    /** The template's variables, in the order written (what `@` names in a step, #30): never A8: or ENV:. */
    function templateVariableNames(text) {
        const names = [];
        const re = /\{\{([^}]*)\}\}/g;
        let m;
        while ((m = re.exec(String(text || ''))) !== null) {
            const content = m[1].trim();
            let name = '';
            if (content === '' || content.startsWith(':')) {
                const key = /"([^"]+)"\s*:\s*"[^"]*$/.exec(String(text).slice(0, m.index));
                name = key ? key[1] : '';
            } else if (rules()) {
                const read = rules().readContent(content);
                name = read.kind === 'user' ? read.name : '';
            }
            if (name && names.indexOf(name) < 0) names.push(name);
        }
        return names;
    }

    /**
     * Validate a template variable and return error info if invalid. Read by the run's reader, so the editor marks
     * what the run refuses and nothing it reads (#29). Besides an error:
     *  - `hint`: something unfinished, said, not marked as a mistake (`{{uom:list }}`: now the table)
     *  - `convert`: an old spelling (#30), and the whole content written now: `{ now, converts: [{ old, now }] }`
     * @param {string} innerContent - The content inside {{ }}
     * @returns {{ valid: boolean, error?: string, errorPart?: string, isWarning?: boolean, hint?: string, convert?: Object }}
     */
    function validateTemplateVariable(innerContent) {
        // Empty variables {{}} are valid placeholders - user will fill them in
        if (!innerContent || innerContent.trim() === '') {
            return { valid: true, isEmpty: true };
        }
        const read = rules().readContent(innerContent.trim(), 'key');
        const convert = read.converts && read.converts.length ? { now: read.newContent, converts: read.converts } : undefined;
        const withConvert = result => (convert && result.valid ? Object.assign(result, { convert }) : result);

        // A8 variables: read as the run names them ({{A8:sequence local}} is A8:sequence:local), then checked
        // (#484: a shift with no unit or a format it can't read is marked with how to write it)
        if (read.kind === 'a8') {
            if (read.error) return { valid: false, error: read.error, errorPart: 'format' };
            if (read.a8 && read.a8.warning) return { valid: false, error: read.a8.warning, errorPart: 'format', isWarning: true };
            return withConvert(validateA8(read.name));
        }

        // ENV variables: {{ENV:varName}}
        if (read.kind === 'env') {
            if (!read.envName) {
                return { valid: false, error: 'ENV variable requires variable name', errorPart: 'all' };
            }
            const envVars = window.currentActiveEnvironment?.variables || {};
            // (`env:` written in capitals by Format and Save, warning or not: readContent's convert)
            const caps = r => (convert ? Object.assign(r, { convert }) : r);
            if (!envVars[read.envName]) {
                return caps({ valid: false, error: `ENV variable '${read.envName}' not found in environment`, errorPart: 'value', isWarning: true });
            }
            return caps({ valid: true, envValue: envVars[read.envName] });
        }

        // A `list ` or `lookup ` with nothing after it yet: a hint, not a mistake
        if (read.unfinished) return { valid: true, hint: read.unfinished };
        // (an old list or lookup type, #30: a mistake, and Quick Fix writes it as the step)
        if (read.error) return Object.assign({ valid: false, error: read.error, errorPart: read.badType !== undefined ? 'type' : 'format' }, convert ? { convert } : {});

        // The rules as the run reads them: a rule written wrong is said here (the run leaves it out)
        const parsed = rules().extractModifiersFromFormat(read.chain, read.dataType).modifiers;
        // (a syntax error names its part as written: the editor marks exactly it, James 2026-12-01)
        if (parsed.errors.length) return Object.assign({ valid: false, error: parsed.errors[0], errorPart: 'format' }, parsed.syntaxParts ? { errorText: parsed.syntaxParts[0] } : {});

        // The steps, as the app reads them (template.checkSteps): a step it can't read, a loop, a check on a calculated value
        const note = stepNotes[innerContent.trim()];
        // (a note that names its wrong text, `@ordered_quantity`, marks only that; James 2026-12-17)
        if (note) return note.part && wholeWordAt(innerContent, note.part) >= 0
            ? { valid: false, error: note.message, errorPart: 'part', errorText: note.part, isWarning: !!note.isWarning }
            : { valid: false, error: note.message, errorPart: 'format', isWarning: !!note.isWarning };

        // A list or lookup step's table and columns, against the tables (a warning: the tables may change before a run)
        const table = (parsed.steps ? rules().splitTop(parsed.steps, '|') : []).map(s => rules().listOffer([s.trim()])).filter(o => o && !o.values);
        for (const lu of table) {
            const problem = lookupProblem(lu);
            if (problem) return { valid: false, error: problem, errorPart: 'format', isWarning: true };
        }
        return withConvert({ valid: true });
    }

    /** What is wrong with a list or lookup's table and columns, or '' (only when the host has said what tables there are). */
    function lookupProblem(lu) {
        if (!window.dbmnLookupTables) return '';
        const table = lookupTableNamed(lu.table);
        if (!table) return `No lookup table called ${lu.table}`;
        if (!lu.from && !lu.filled && (table.columns || []).length !== 1) {
            return `${table.name} has ${(table.columns || []).length} columns: name one, list:${lu.table} ${String(table.columns[0] || 'column')}`;
        }
        const missing = (lu.keys || [lu.from]).concat(lu.to).filter(c => c && !lookupColumnNamed(table, c));
        return missing.length ? `${table.name} has no column called ${missing[0]}` : '';
    }

    /** An A8 variable, as the run names it: `A8:sequence:local`, `A8:datetime:iso|+2d`, `A8:PAGE:0`. */
    function validateA8(name) {
        const parts = name.split(':');
        if (parts.length < 2 || !parts[1]) {
            return { valid: false, error: 'A8 variable requires type (sequence, date, datetime, page, size)', errorPart: 'all' };
        }
        const a8Part = parts[1];
        const pipeIdx = a8Part.indexOf('|');
        const a8Var = (pipeIdx !== -1 ? a8Part.substring(0, pipeIdx) : a8Part).trim().toLowerCase();
        if (!VALID_A8_VARS.includes(a8Var)) {
            return { valid: false, error: `Invalid A8 variable: ${a8Var}. Use: sequence, date, datetime, page, size`, errorPart: 'value' };
        }
        // GitHub Issue #245: pagination variables — {{A8:PAGE[:start[:totalCountPath]]}} / {{A8:SIZE:value[:sizePath]}}
        // isBlocking: pagination syntax errors must prevent saving (GitHub Issue #245).
        if (a8Var === 'page') {
            if (parts.length > 2 && parts[2] !== '' && parts[2] !== '0' && parts[2] !== '1') {
                return { valid: false, error: `Invalid page start value: ${parts[2]}. Use 0 or 1`, errorPart: 'value', isBlocking: true };
            }
            return { valid: true };
        }
        if (a8Var === 'size') {
            if (parts.length < 3 || parts[2] === '') {
                return { valid: false, error: 'A8:SIZE requires a page size, e.g. {{A8:SIZE:20}}', errorPart: 'value', isBlocking: true };
            }
            if (!/^\d+$/.test(parts[2]) || parseInt(parts[2], 10) <= 0) {
                return { valid: false, error: `Invalid page size: ${parts[2]}. Use any whole number greater than 0`, errorPart: 'value', isBlocking: true };
            }
            return { valid: true };
        }
        // (steps after a `|` are not the sequence's: `A8:sequence:local | pad:6`)
        const seqParts = name.split('|')[0].split(':').map(p => p.trim());
        if (a8Var === 'sequence' && seqParts.length > 2) {
            const modifier = seqParts[2].toLowerCase();
            if (modifier && !VALID_SEQUENCE_MODIFIERS.includes(modifier)) {
                return { valid: false, error: `Invalid sequence modifier: ${seqParts[2]}. Use: local, global, parent`, errorPart: 'modifier' };
            }
        }
        if (a8Var === 'date' || a8Var === 'datetime') {
            const modifierAfterPipe = pipeIdx !== -1 ? a8Part.substring(pipeIdx + 1) : '';
            if (parts.length > 2) {
                const formatPart = parts.slice(2).join(':');
                const formatPipeIdx = formatPart.indexOf('|');
                const format = (formatPipeIdx !== -1 ? formatPart.substring(0, formatPipeIdx) : formatPart).toLowerCase();
                if (format && !VALID_DATE_FORMATS.includes(format) && !format.match(/^[ymdhs\/\-\s:]+$/i)) {
                    return { valid: false, error: `Invalid date format: ${format}`, errorPart: 'modifier' };
                }
            }
            const shifts = (modifierAfterPipe || (name.indexOf('|') >= 0 ? name.slice(name.indexOf('|') + 1) : '')).split('|').map(x => x.trim()).filter(Boolean);
            for (const mod of shifts.slice(0, (i => (i < 0 ? shifts.length : i))(shifts.findIndex(x => /^\s*[a-z]+:/i.test(x))))) {
                if (!DATE_MATH_PATTERN.test(mod) && !VALID_DATE_FORMATS.includes(mod.toLowerCase())) {
                    return { valid: false, error: `Invalid date modifier: ${mod}. Use: +2d, -1d, +4h, +30m`, errorPart: 'format' };
                }
            }
        }
        return { valid: true };
    }

    /**
     * #30: the app reads a template's steps (the formula engine is its, not this page's): the body's text is sent when it
     * changes, and what comes back marks each placeholder by its content.
     */
    let stepNotes = {};
    let stepNotesAsked = null;
    function askStepNotes(text) {
        if (text === stepNotesAsked || !/\{\{[^}]*\|/.test(text)) {
            if (!/\{\{[^}]*\|/.test(text)) stepNotes = {};
            return;
        }
        stepNotesAsked = text;
        const vscode = window.vscode;
        if (vscode && typeof vscode.postMessage === 'function') vscode.postMessage({ type: 'template.checkSteps', text });
    }
    function stepNotesArrived(message) {
        if (!message || message.text !== stepNotesAsked) return;
        stepNotes = {};
        (message.notes || []).forEach(n => { stepNotes[n.content] = n; });
        updateTemplateVariableDecorations();
    }

    /** The lookup tables the editor's host gave ({ name, columns: [names], samples? }), by name any case. */
    function lookupTableNamed(name) {
        const want = String(name || '').trim().toLowerCase();
        return (window.dbmnLookupTables || []).find(t => String(t.name).trim().toLowerCase() === want);
    }
    function lookupColumnNamed(table, name) {
        const want = String(name || '').trim().toLowerCase();
        return (table.columns || []).find(c => String(c).toLowerCase() === want);
    }

    /**
     * GitHub Issue #175: a chain of modifiers, as the run reads it.
     * @param {string} modifierStr - The modifier string (pipe-delimited)
     * @param {string} dataType - The data type (string, number, date, datetime)
     * @returns {{ valid: boolean, error?: string }}
     */
    function validateModifiers(modifierStr, dataType) {
        if (!modifierStr) return { valid: true };
        const type = dataType === 'list' || dataType === 'lookup' ? 'string' : dataType;
        const errors = rules().extractModifiersFromFormat(modifierStr, type || 'string').modifiers.errors;
        return errors.length ? { valid: false, error: errors[0] } : { valid: true };
    }

    /**
     * Find the extent of a JSON value starting at the given position.
     * Handles objects, arrays, strings, numbers, booleans, and null.
     * @param {string} text - The full text to search
     * @param {number} startPos - Position after the colon (value starts here or after whitespace)
     * @returns {{start: number, end: number}|null} - Start and end positions of the value, or null if not found
     */
    function findJsonValueExtent(text, startPos) {
        // Skip whitespace
        let pos = startPos;
        while (pos < text.length && /\s/.test(text[pos])) {
            pos++;
        }

        if (pos >= text.length) return null;

        const valueStart = pos;
        const char = text[pos];

        // Object or Array - use bracket matching
        if (char === '{' || char === '[') {
            const openBracket = char;
            const closeBracket = char === '{' ? '}' : ']';
            let depth = 1;
            let inString = false;
            let escaped = false;
            pos++;

            while (pos < text.length && depth > 0) {
                const c = text[pos];

                if (escaped) {
                    escaped = false;
                } else if (c === '\\' && inString) {
                    escaped = true;
                } else if (c === '"') {
                    inString = !inString;
                } else if (!inString) {
                    if (c === openBracket) {
                        depth++;
                    } else if (c === closeBracket) {
                        depth--;
                    }
                }
                pos++;
            }

            return depth === 0 ? { start: valueStart, end: pos } : null;
        }

        // String value
        if (char === '"') {
            let escaped = false;
            pos++;
            while (pos < text.length) {
                const c = text[pos];
                if (escaped) {
                    escaped = false;
                } else if (c === '\\') {
                    escaped = true;
                } else if (c === '"') {
                    return { start: valueStart, end: pos + 1 };
                }
                pos++;
            }
            return null;
        }

        // Number, boolean, null - read until delimiter
        while (pos < text.length && /[^\s,\}\]]/.test(text[pos])) {
            pos++;
        }
        return { start: valueStart, end: pos };
    }

    // =============================================================================
    // Syntax Highlighting (Monaco Decorations)
    // =============================================================================

    /**
     * Update template variable decorations in the Monaco editor
     * Applies syntax highlighting for template variables, ENV variables, and BASE64 markers
     *
     * GitHub Issue #175: Updated to handle pipe-delimited modifiers
     * Color scheme:
     * - Brackets {{ }} : Dim gray
     * - User variable name : Cyan/blue
     * - A8/ENV prefix : Green
     * - Types (string, number, etc.) : Blue
     * - Date formats (iso, YYYY-MM-DD) : Orange
     * - Validation modifiers (>0, 3-50, int) : Yellow/gold
     * - Transform modifiers (upper, rnd, +2d) : Purple
     * - Separators (: |) : Dim gray
     * - Errors : Red
     */
    // Guard to prevent recursive deltaDecorations calls
    let decorationUpdatePending = false;

    function updateTemplateVariableDecorations() {
        if (!window.monacoEditor) return;

        // Prevent recursive calls by deferring with setTimeout
        // This breaks the synchronous call chain that causes "deltaDecorations recursively" error
        if (decorationUpdatePending) {
            return;
        }
        decorationUpdatePending = true;

        // Defer the actual update to break the recursive chain
        setTimeout(() => {
            decorationUpdatePending = false;
            doUpdateDecorations();
        }, 0);
    }

    /**
     * Whether the placeholder at `start` sits inside a JSON string: back to its opening quote, stepping over any
     * placeholder before it in the same string whole (`"DBMN{{ENV:user}} {{A8:sequence}}"`: the colon in ENV:user is
     * not the key's).
     */
    function insideQuotes(text, start) {
        let i = start - 1;
        while (i >= 0) {
            const c = text[i];
            if (c === '"') return true;
            if (c === '}' && i > 0 && text[i - 1] === '}') {
                const open = text.lastIndexOf('{{', i - 2);
                if (open < 0) return false;
                i = open - 1;
                continue;
            }
            if (c === ':' || c === ',' || c === '{' || c === '[' || c === '\n') return false;
            i--;
        }
        return false;
    }

    /**
     * Braces that don't pair up round a variable (James, 2026-12-24: "if we add three brackets or … don't have equal
     * numbers, it should be highlighted as an error"): { start, end, message, marks: [[from, to]], fix: { title, start,
     * end, text } }, in the text as written. Read a JSON string at a time, comments left out. A string that holds JSON of
     * its own (an escaped quote in it) is left alone, as is a plain `{id}`: their braces are text.
     */
    function braceProblems(text) {
        const out = [];
        const s = String(text || '');
        const add = (start, end, message, marks, title, from, to, put) => out.push({ start, end, message, marks, fix: { title, start: from, end: to, text: put } });
        const read = (from, to, quoted) => {
            const part = s.slice(from, to);
            if (quoted && part.includes('\\"')) return;
            const re = /\{\{+|\}\}+/g;
            let open = -1;       // where the variable being read opened
            let since = 0;       // where the last one ended
            const unclosed = until => {
                const body = part.slice(open + 2, until);
                const one = body.indexOf('}');
                if (one >= 0) add(from + open, from + open + 2 + one + 1, 'A } is missing: a variable ends with }}', [[from + open, from + open + 2], [from + open + 2 + one, from + open + 3 + one]], 'Add the missing }', from + open + 3 + one, from + open + 3 + one, '}');
                else {
                    const end = open + 2 + body.replace(/[\s,]+$/, '').length;
                    add(from + open, from + end, 'This variable is not closed: it ends with }}', [[from + open, from + open + 2]], 'Close it with }}', from + end, from + end, '}}');
                }
            };
            let m;
            while ((m = re.exec(part)) !== null) {
                const at = m.index;
                const n = m[0].length;
                const opens = m[0][0] === '{';
                if (!quoted && open < 0 && !opens) continue;   // (outside a string: the JSON's own closing braces)
                if (opens) {
                    if (open >= 0) unclosed(at);
                    if (quoted && n > 2) add(from + at, from + at + n, `${n} { here: a variable starts with two, {{`, [[from + at, from + at + n]], 'Leave two {{', from + at, from + at + n, '{{');
                    open = at + n - 2;
                    continue;
                }
                if (open >= 0) {
                    // (outside a string a third } is the JSON's own)
                    if (quoted && n > 2) add(from + at, from + at + n, `${n} } here: a variable ends with two, }}`, [[from + at, from + at + n]], 'Leave two }}', from + at, from + at + n, '}}');
                } else {
                    const one = part.slice(since, at).lastIndexOf('{');
                    if (one >= 0) add(from + since + one, from + at + n, 'A { is missing: a variable starts with {{', [[from + since + one, from + since + one + 1], [from + at, from + at + n]], 'Add the missing {', from + since + one, from + since + one, '{');
                    else add(from + at, from + at + n, 'These }} close nothing: a variable starts with {{', [[from + at, from + at + n]], 'Take them out', from + at, from + at + n, '');
                }
                open = -1;
                since = at + n;
            }
            if (open >= 0) unclosed(part.length);
        };
        let i = 0;
        let plain = 0;   // where the text outside strings began, on this line
        while (i < s.length) {
            const c = s[i];
            if (c === '"') {
                read(plain, i, false);
                let j = i + 1;
                while (j < s.length && s[j] !== '"' && s[j] !== '\n') j += s[j] === '\\' ? 2 : 1;
                read(i + 1, Math.min(j, s.length), true);
                i = s[j] === '"' ? j + 1 : j;
                plain = i;
            } else if (c === '/' && s[i + 1] === '/') {
                read(plain, i, false);
                const nl = s.indexOf('\n', i);
                i = plain = nl < 0 ? s.length : nl;
            } else if (c === '/' && s[i + 1] === '*') {
                read(plain, i, false);
                const shut = s.indexOf('*/', i + 2);
                i = plain = shut < 0 ? s.length : shut + 2;
            } else if (c === '\n') {
                read(plain, i, false);
                i = plain = i + 1;
            } else i++;
        }
        read(plain, s.length, false);
        return out;
    }

    /** Those braces marked: the braces in red, the variable underlined with why, and in the editor's list of problems. */
    function markBraces(model, text, decorations) {
        const sql = !!(window.EndpointSql && window.EndpointSql.active());
        const found = sql ? [] : braceProblems(text);
        const span = (a, b) => monaco.Range.fromPositions(model.getPositionAt(a), model.getPositionAt(b));
        found.forEach(p => p.marks.forEach(([a, b]) => decorations.push({ range: span(a, b), options: { inlineClassName: 'tmpl-error-bracket tmpl-brace-wrong' } })));
        if (monaco.editor.setModelMarkers) {
            monaco.editor.setModelMarkers(model, 'template-braces', found.map(p => Object.assign({ severity: monaco.MarkerSeverity.Error, message: `${p.message}. Quick Fix (Ctrl+.): ${p.fix.title}` }, span(p.start, p.end))));
        }
    }

    function doUpdateDecorations() {
        if (!window.monacoEditor) return;

        const model = window.monacoEditor.getModel();
        const text = model.getValue();
        const decorations = [];
        askStepNotes(text);

        // Find all template variables {{...}}
        const regex = /\{\{([^}]*)\}\}/g;
        let match;

        while ((match = regex.exec(text)) !== null) {
            const fullMatch = match[0];
            const innerContent = match[1];
            const matchStart = match.index;

            // Validate the template variable (dobermann#75: a query's are checked by the host, endpoint-sql.js; here only coloured)
            const sqlQuery = !!(window.EndpointSql && window.EndpointSql.active());
            const validation = sqlQuery ? { valid: true } : validateTemplateVariable(innerContent);
            const hasError = !validation.valid;
            const isWarning = validation.isWarning;

            // Check for A8/ENV prefix
            const firstColonIdx = innerContent.indexOf(':');
            const prefix = firstColonIdx !== -1 ? innerContent.substring(0, firstColonIdx).toUpperCase() : '';
            const isA8 = prefix === 'A8';
            const isENV = prefix === 'ENV';

            // Determine bracket class based on type and error state
            // (in the colour of the name they hold, so a variable reads as one thing: James, 2026-12-24, "more prominent")
            let bracketClass = 'tmpl-bracket ' + (isA8 ? 'tmpl-var-a8' : isENV ? 'tmpl-var-env' : 'tmpl-var-user');
            if (hasError && !isWarning) bracketClass = 'tmpl-error-bracket';

            // Special case: Empty variable {{}} - highlight as placeholder (valid, just unfilled)
            if (!innerContent || innerContent.trim() === '') {
                decorations.push({
                    range: new monaco.Range(
                        model.getPositionAt(matchStart).lineNumber,
                        model.getPositionAt(matchStart).column,
                        model.getPositionAt(matchStart + fullMatch.length).lineNumber,
                        model.getPositionAt(matchStart + fullMatch.length).column
                    ),
                    options: {
                        inlineClassName: 'tmpl-error-empty',
                        hoverMessage: { value: '📝 Empty placeholder - add a variable name' }
                    }
                });
                continue; // Skip normal decoration for empty variables
            }

            // Special case: Template variable not inside quotes (invalid JSON)
            if (!sqlQuery && !insideQuotes(text, matchStart)) {
                decorations.push({
                    range: new monaco.Range(
                        model.getPositionAt(matchStart).lineNumber,
                        model.getPositionAt(matchStart).column,
                        model.getPositionAt(matchStart + fullMatch.length).lineNumber,
                        model.getPositionAt(matchStart + fullMatch.length).column
                    ),
                    options: {
                        inlineClassName: 'tmpl-error-empty',
                        hoverMessage: { value: '❌ Template variable must be inside quotes\n\nChange to: "' + fullMatch + '"' }
                    }
                });
                continue;
            }

            // #30: an old spelling, and how it is written now (Quick Fix applies it: registerConvertActions);
            // something unfinished (`list ` with no table yet) is said, not marked as a mistake
            if (validation.convert || validation.hint) {
                const say = validation.convert
                    ? `Written the old way. Now: \`{{${validation.convert.now}}}\`\n\n` + validation.convert.converts.map(c => `\`${c.old}\` → \`${c.now}\``).join('\n\n') + '\n\nQuick Fix (Ctrl+.) writes it the new way.'
                    : `Now ${validation.hint.replace(/^now /, '')}`;
                decorations.push({
                    range: new monaco.Range(
                        model.getPositionAt(matchStart).lineNumber, model.getPositionAt(matchStart).column,
                        model.getPositionAt(matchStart + fullMatch.length).lineNumber, model.getPositionAt(matchStart + fullMatch.length).column
                    ),
                    options: { inlineClassName: validation.convert ? 'tmpl-convert' : 'tmpl-hint', hoverMessage: { value: say } }
                });
            }

            // 1. Opening bracket {{
            decorations.push({
                range: new monaco.Range(
                    model.getPositionAt(matchStart).lineNumber,
                    model.getPositionAt(matchStart).column,
                    model.getPositionAt(matchStart + 2).lineNumber,
                    model.getPositionAt(matchStart + 2).column
                ),
                options: {
                    inlineClassName: bracketClass,
                    hoverMessage: hasError ? { value: `⚠️ ${validation.error}` } : null
                }
            });

            // 2. Inner content - parse and decorate using tokenizer
            const tokens = tokenizeTemplateContent(innerContent, isA8, isENV);
            let currentPos = matchStart + 2;

            for (const token of tokens) {
                const tokenStart = currentPos;
                const tokenEnd = currentPos + token.text.length;

                // Determine class based on token type
                let tokenClass = 'tmpl-var-user';
                let hoverText = token.hover || '';

                switch (token.type) {
                    case 'a8-prefix':
                        tokenClass = 'tmpl-var-a8';
                        hoverText = '🔧 A8 System Variable';
                        break;
                    case 'fx-prefix':
                        tokenClass = 'tmpl-var-a8';
                        hoverText = 'ƒ Calculated value: worked out from other variables (@name), never mapped';
                        break;
                    case 'env-prefix':
                        tokenClass = 'tmpl-var-env';
                        hoverText = '🌐 Environment Variable';
                        break;
                    case 'a8-value':
                        tokenClass = hasError && validation.errorPart === 'value' ? 'tmpl-error' : 'tmpl-var-a8-value';
                        // (dobermann#75: a query's are today, yesterday and now, said as such)
                        hoverText = sqlQuery
                            ? ({ date: "🔧 Today's date", yesterday: "🔧 Yesterday's date", datetime: '🔧 The date and time now' })[token.text.toLowerCase()] || `❌ Not in a query: today, yesterday and now are`
                            : VALID_A8_VARS.includes(token.text.toLowerCase())
                            ? `🔧 ${token.text} - ${getA8Description(token.text)}`
                            : `❌ Invalid A8 variable: ${token.text}`;
                        break;
                    case 'env-value':
                        const envValue = window.currentActiveEnvironment?.variables?.[token.text];
                        tokenClass = hasError && validation.errorPart === 'value' ? 'tmpl-warning' : 'tmpl-var-env-value';
                        hoverText = envValue ? `🌐 Value: "${envValue}"` : `⚠️ ENV '${token.text}' not found`;
                        break;
                    case 'user-var':
                        tokenClass = 'tmpl-var-user';
                        hoverText = sqlQuery ? `📌 ${token.text}: asked for at Run` : `📌 User Variable: ${token.text}\n_Provided at runtime_`;
                        break;
                    case 'type':
                        tokenClass = hasError && validation.errorPart === 'type' ? 'tmpl-error' : 'tmpl-type';
                        hoverText = VALID_TYPES.includes(token.text.toLowerCase())
                            ? `📋 Type: ${token.text}`
                            : `❌ Invalid type: ${token.text}`;
                        break;
                    case 'format':
                        tokenClass = 'tmpl-format';
                        hoverText = `📅 Format: ${token.text}`;
                        break;
                    case 'modifier-validation':
                        tokenClass = hasError && validation.errorPart === 'format' ? 'tmpl-error' : 'tmpl-modifier-validation';
                        // (no hover: the hint strip and the list on space explain a check; James 2026-12-04)
                        break;
                    case 'modifier-transform':
                        tokenClass = hasError && validation.errorPart === 'format' ? 'tmpl-error' : 'tmpl-modifier-transform';
                        break;
                    case 'input':
                        // #30: a bare name in a step declares an input (James, 2026-12-01)
                        tokenClass = 'tmpl-var-input';
                        hoverText = `✎ Input: ${token.text.trim().split(':')[0]}\n_A value this step uses: Run file maps it to a column and Run gives it one to fill in. It is never sent on its own. Text unless typed: \`${token.text.trim().split(':')[0]}:number\`. Another variable is \`@name\`._`;
                        break;
                    case 'separator':
                        tokenClass = token.text === '|' ? 'tmpl-pipe' : 'tmpl-separator';
                        break;
                    case 'error':
                        tokenClass = 'tmpl-error';
                        hoverText = `❌ ${token.hover || 'Invalid'}`;
                        break;
                }

                // Add decoration for this token
                if (token.text.length > 0) {
                    decorations.push({
                        range: new monaco.Range(
                            model.getPositionAt(tokenStart).lineNumber,
                            model.getPositionAt(tokenStart).column,
                            model.getPositionAt(tokenEnd).lineNumber,
                            model.getPositionAt(tokenEnd).column
                        ),
                        options: {
                            inlineClassName: tokenClass,
                            hoverMessage: hoverText ? { value: hoverText } : null
                        }
                    });
                }

                currentPos = tokenEnd;
            }

            // The exact part in error (`list 'EA' 'CH'`, its colon missing): marked over the tokens, with the message
            if (hasError && validation.errorText) {
                const at = validation.errorPart === 'part' ? wholeWordAt(innerContent, validation.errorText) : innerContent.indexOf(validation.errorText);
                if (at >= 0) {
                    const from = matchStart + 2 + at;
                    const to = from + validation.errorText.length;
                    decorations.push({
                        range: new monaco.Range(model.getPositionAt(from).lineNumber, model.getPositionAt(from).column, model.getPositionAt(to).lineNumber, model.getPositionAt(to).column),
                        options: { inlineClassName: validation.isWarning ? 'tmpl-warning' : 'tmpl-error', hoverMessage: { value: `❌ ${validation.error}` } }
                    });
                }
            }

            // 3. Closing bracket }}
            const closingStart = matchStart + fullMatch.length - 2;
            decorations.push({
                range: new monaco.Range(
                    model.getPositionAt(closingStart).lineNumber,
                    model.getPositionAt(closingStart).column,
                    model.getPositionAt(closingStart + 2).lineNumber,
                    model.getPositionAt(closingStart + 2).column
                ),
                options: {
                    inlineClassName: bracketClass,
                    hoverMessage: hasError ? { value: `⚠️ ${validation.error}` } : null
                }
            });
        }

        // Find BASE64 keys: "keyName:BASE64"
        const base64Regex = /"([^"]+):BASE64"\s*:/g;
        while ((match = base64Regex.exec(text)) !== null) {
            const fullMatch = match[0];
            const keyName = match[1];
            const matchStart = match.index;

            // Position of "BASE64" text within the key (after "keyName:")
            // Format: "keyName:BASE64": value
            //         ^       ^      ^
            //         |       |      +-- colonPos (end of key, before ": value")
            //         |       +-- base64TextStart
            //         +-- matchStart + 1 (after opening quote)
            const base64TextStart = matchStart + 1 + keyName.length + 1; // +1 for quote, +1 for colon
            const base64TextEnd = base64TextStart + 6; // "BASE64" is 6 chars

            // 1. Decoration for just "BASE64" text (inverted colors)
            decorations.push({
                range: new monaco.Range(
                    model.getPositionAt(base64TextStart).lineNumber,
                    model.getPositionAt(base64TextStart).column,
                    model.getPositionAt(base64TextEnd).lineNumber,
                    model.getPositionAt(base64TextEnd).column
                ),
                options: {
                    inlineClassName: 'tmpl-base64-marker',
                    hoverMessage: { value: `🔐 BASE64 Encoding\nThe value of "${keyName}" will be BASE64 encoded` }
                }
            });

            // 2. Find and decorate the value (object/array/string) with italics
            const colonAfterKey = matchStart + fullMatch.length - 1; // Position of the colon after the key
            const valueExtent = findJsonValueExtent(text, colonAfterKey + 1);

            if (valueExtent) {
                decorations.push({
                    range: new monaco.Range(
                        model.getPositionAt(valueExtent.start).lineNumber,
                        model.getPositionAt(valueExtent.start).column,
                        model.getPositionAt(valueExtent.end).lineNumber,
                        model.getPositionAt(valueExtent.end).column
                    ),
                    options: {
                        inlineClassName: 'tmpl-base64-value',
                        hoverMessage: { value: `📦 This content will be BASE64 encoded` }
                    }
                });
            }
        }

        markBraces(model, text, decorations);

        // Apply decorations (replace previous ones)
        window.templateVariableDecorations = window.monacoEditor.deltaDecorations(
            window.templateVariableDecorations || [],
            decorations
        );
    }

    // =============================================================================
    // Auto-Complete Provider
    // =============================================================================

    /**
     * Register the completion provider for template variables
     * Should be called after Monaco editor is initialized
     */
    function registerCompletionProvider() {
        if (typeof monaco === 'undefined') {
            console.warn('[TemplateCompletions] Monaco not available');
            return;
        }

        // Check if already registered using a flag on Monaco itself
        // This persists across webview JS context reloads
        if (monaco._templateCompletionsRegistered) {
            return;
        }

        // Mark as registered
        monaco._templateCompletionsRegistered = true;
        registerConvertActions();
        if (monaco.languages.registerSignatureHelpProvider) {
            monaco.languages.registerSignatureHelpProvider('jsonc', {
                signatureHelpTriggerCharacters: [':', ' ', '|'],
                signatureHelpRetriggerCharacters: [' ', "'"],
                provideSignatureHelp: function (model, position) {
                    const text = model.getValueInRange({ startLineNumber: position.lineNumber, startColumn: 1, endLineNumber: position.lineNumber, endColumn: position.column });
                    const open = text.lastIndexOf('{{');
                    if (open < 0 || text.lastIndexOf('}}') > open) return null;
                    const value = signatureAt(text.slice(open + 2), position);
                    return value ? { value, dispose: function () { /* nothing held */ } } : null;
                }
            });
        }

        monaco.languages.registerCompletionItemProvider('jsonc', {
                triggerCharacters: ['{', ':', '|', '>', ' ', '@', '=', '}'],
                // The closing braces a variable at the cursor is short of, after whatever else goes there
                provideCompletionItems: function(model, position, context) {
                    const close = closeSuggestion(model, position);
                    if (context.triggerCharacter === '}') return { suggestions: close };
                    const withClose = r => (close.length ? Object.assign({}, r, { suggestions: ((r && r.suggestions) || []).concat(close) }) : r);
                    const given = this.itemsAt(model, position, context);
                    return given && typeof given.then === 'function' ? given.then(withClose) : withClose(given);
                },
                itemsAt: function(model, position, context) {
                    const triggerChar = context.triggerCharacter;

                    // Get text until cursor
                    const textUntilPosition = model.getValueInRange({
                        startLineNumber: position.lineNumber,
                        startColumn: 1,
                        endLineNumber: position.lineNumber,
                        endColumn: position.column
                    });

                    // Check if we're inside {{ }}
                    const lastOpenBraces = textUntilPosition.lastIndexOf('{{');
                    const lastCloseBraces = textUntilPosition.lastIndexOf('}}');
                    if (lastOpenBraces === -1 || lastCloseBraces > lastOpenBraces) {
                        return { suggestions: [] };
                    }

                    const afterBraces = textUntilPosition.substring(lastOpenBraces + 2);
                    const afterBracesLower = afterBraces.toLowerCase();

                    // Get word at cursor position for range calculation
                    const word = model.getWordUntilPosition(position);

                    // Use word-based range if there's a word being typed, otherwise use cursor position
                    // This ensures suggestions work correctly when triggered by : or |
                    const range = {
                        startLineNumber: position.lineNumber,
                        endLineNumber: position.lineNumber,
                        startColumn: word.word ? word.startColumn : position.column,
                        endColumn: position.column
                    };

                    // dobermann#74: {{object: and any part of a name (spaces too): the System's objects, what is typed replaced
                    const objectTyped = /^\s*object:\s*([^}|]*)$/i.exec(afterBraces);
                    if (objectTyped) {
                        const named = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: position.column - objectTyped[1].length, endColumn: position.column };
                        return { suggestions: getObjectSuggestions(named) };
                    }

                    // A lookup past its table: its keys (`order_type=@orderType`) and the column it sends, written for you
                    const luTyped = lookupTyped(afterBraces);
                    if (luTyped) {
                        return refreshLookupTables().then(() => {
                            const items = lookupSuggestions(luTyped, templateFields(model.getValue()), ownName(afterBraces), position);
                            if (items) return { suggestions: items };
                            return { suggestions: /\s$/.test(afterBraces) ? pipeSuggestion(afterBraces, (l => { const c = l.indexOf('}}'); return c < 0 ? l : l.slice(0, c); })(model.getLineContent(position.lineNumber).slice(position.column - 1)), position) : [] };
                        });
                    }

                    // #30: `@` in a step, or in a check that compares with another variable (`<=@ordered`): the
                    // template's variables (a bare name is an input, declared there)
                    const typed = variableRefTyped(afterBraces);
                    if (typed !== null) {
                        const own = ownName(afterBraces);
                        const names = templateVariableNames(model.getValue()).filter(n => n !== own);
                        return { suggestions: names.map((name, i) => ({
                            label: '@' + name,
                            kind: monaco.languages.CompletionItemKind.Variable,
                            insertText: name,
                            // (matched on the name: the @ is before the range, so '@uom' never matched what was typed)
                            filterText: name,
                            detail: 'another variable of this template',
                            range: { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: position.column - typed.length, endColumn: position.column },
                            sortText: String(i).padStart(4, '0')
                        })) };
                    }

                    // ============================================================
                    // PIPE TRIGGER (|) = MODIFIERS ONLY
                    // ============================================================
                    // list / lookup: the table after the first pipe, its columns after the table's colon,
                    // the other column after '>', and the modifiers after a further pipe
                    // #30: `| list:` and `| lookup:` steps: the tables, then the table's columns with samples (read fresh each time)
                    const lineText = model.getLineContent(position.lineNumber);
                    const afterCursor = (() => { const a = lineText.slice(position.column - 1); const c = a.indexOf('}}'); return c < 0 ? a : a.slice(0, c); })();
                    const listCtx = /\|\s*(list|lookup):([^|]*)$/i.exec(afterBraces);
                    if (listCtx) {
                        return refreshLookupTables().then(() => {
                            const listSuggestions = getListSuggestions(listCtx[1].toLowerCase(), ' ' + listCtx[2], range);
                            // (its table and columns all named, a space: the next function)
                            if ((!listSuggestions || !listSuggestions.length) && /\s$/.test(afterBraces) && listCtx[2].trim()) {
                                return { suggestions: pipeSuggestion(afterBraces, afterCursor, position) };
                            }
                            return { suggestions: listSuggestions || [] };
                        });
                    }
                    // #30 (James, 2026-12-02: "with a SPACE, offer the options for the function we are in … then | when
                    // there are no parameters required"): after the type, its checks and flags; in a step, its values.
                    // (A8:datetime and a space: its format, the few ever used; James 2026-12-17)
                    const a8Date = a8DateHere(afterBraces);
                    if (a8Date) return { suggestions: typeExtraSuggestions(a8Date, afterBraces, afterCursor, position) };
                    if (!/^\s*(A8|ENV|FX):/i.test(afterBraces)) {
                        const here = cursorInVariable(afterBraces);
                        if (here && here.place === 'type') return { suggestions: typeExtraSuggestions(here, afterBraces, afterCursor, position) };
                        if (here && here.place === 'step') return { suggestions: stepValueSuggestions(here, afterBraces, afterCursor, position, model) };
                    }
                    // #30 (James, 2026-12-02, "auto complete needs to be fixed"): after a pipe, a step: fx's functions, as
                    // fx's Tab writes them (replace:'' '' with the cursor in the first quotes), "Open the formula builder…"
                    // first. The flags and checks are written after the type now (Rules), so they're not offered here.
                    // Typed or after a space too, not only on the | itself; a step after the cursor is kept: ` | ` between.
                    const stepWord = /\|\s*([A-Za-z]*)$/.exec(afterBraces);
                    if (stepWord && !/^A8:|^ENV:/i.test(afterBraces)) {
                        const after = lineText.slice(position.column - 1);
                        const close = after.indexOf('}}');
                        const rest = (close < 0 ? after : after.slice(0, close)).replace(/^[A-Za-z]*/, '').trim();
                        // (`|upper` typed straight after the pipe goes in as `| upper`: the spacing the template is written in)
                        const tight = /\|$/.test(afterBraces.slice(0, afterBraces.length - stepWord[1].length));
                        return { suggestions: openFx(range).concat(fxFunctionSuggestions(range, rest !== '' && !rest.startsWith('|'), tight)) };
                    }
                    if (triggerChar === '|') return { suggestions: [] };

                    // ============================================================
                    // COLON TRIGGER (:) = TYPES or DATE FORMATS (never modifiers)
                    // ============================================================
                    if (triggerChar === ':') {
                        const colonCount = (afterBraces.match(/:/g) || []).length;

                        // After A8: -> A8 variables
                        if (afterBracesLower === 'a8:' || afterBraces.match(/^A8:$/i)) {
                            return { suggestions: getA8VariableSuggestions(range) };
                        }

                        // After ENV: -> environment variables (not data types)
                        if (afterBracesLower === 'env:' || afterBraces.match(/^ENV:$/i)) {
                            return { suggestions: getEnvVariableSuggestions(range) };
                        }

                        // GitHub Issue #153: After A8:sequence: -> sequence modifiers
                        if (afterBracesLower.match(/^a8:sequence:$/)) {
                            return { suggestions: getSequenceModifierSuggestions(range) };
                        }

                        // GitHub Issue #245: After A8:PAGE: -> start value 0 or 1 (only valid options)
                        if (afterBracesLower.match(/^a8:page:$/)) {
                            return { suggestions: getPageStartSuggestions(range) };
                        }

                        // GitHub Issue #245: After A8:SIZE: -> common sizes (any positive integer allowed)
                        if (afterBracesLower.match(/^a8:size:$/)) {
                            return { suggestions: getSizeSuggestions(range) };
                        }

                        // After :date: or :datetime: -> date formats
                        if (afterBracesLower.endsWith(':date:') || afterBracesLower.endsWith(':datetime:')) {
                            return { suggestions: getDateFormatSuggestions(range) };
                        }

                        // After A8:date: or A8:datetime: -> date formats
                        if (afterBracesLower.match(/a8:date:$/) || afterBracesLower.match(/a8:datetime:$/)) {
                            return { suggestions: getDateFormatSuggestions(range) };
                        }

                        // GitHub Issue #175: After :string:, :number:, :boolean:, :int: -> NO suggestions
                        // These types don't have format specifiers after colon - user must type | for modifiers
                        if (afterBracesLower.match(/:string:$/) ||
                            afterBracesLower.match(/:number:$/) ||
                            afterBracesLower.match(/:boolean:$/) ||
                            afterBracesLower.match(/:bool:$/) ||
                            afterBracesLower.match(/:int:$/) ||
                            afterBracesLower.match(/:integer:$/)) {
                            return { suggestions: [], incomplete: false };
                        }

                        // First colon after variable name -> types (string, number, etc.)
                        if (colonCount === 1) {
                            return { suggestions: getTypeSuggestions(range) };
                        }

                        // Multiple colons for non-date types -> no suggestions
                        return { suggestions: [], incomplete: false };
                    }

                    // ============================================================
                    // BRACE TRIGGER ({) = Initial (A8:, ENV:)
                    // ============================================================
                    if (triggerChar === '{') {
                        if (afterBraces === '' || afterBraces === '{') {
                            return { suggestions: getInitialSuggestions(range) };
                        }
                    }

                    // Manual trigger or other
                    if (afterBraces.match(/^A8:sequence:\w*$/i)) {
                        return { suggestions: getSequenceModifierSuggestions(range) };
                    }
                    if (afterBraces.match(/^A8:$/i) || afterBraces.match(/^A8:\w*$/i)) {
                        return { suggestions: getA8VariableSuggestions(range) };
                    }
                    if (afterBraces.match(/^ENV:$/i) || afterBraces.match(/^ENV:\w*$/i)) {
                        return { suggestions: getEnvVariableSuggestions(range) };
                    }

                    return { suggestions: [] };
                }
            });
    }

    /**
     * #30: every variable written the old way in `text`, where it is, and its content written now:
     * [{ start, end, old, now }] (start and end: the content between the braces).
     */
    function oldSpellings(text) {
        const found = [];
        const regex = /\{\{([^}]*)\}\}/g;
        let match;
        while ((match = regex.exec(String(text || ''))) !== null) {
            const inner = match[1];
            const result = validateTemplateVariable(inner);
            if (!result.convert) continue;
            const lead = (/^\s*/.exec(inner) || [''])[0].length;
            const trail = (/\s*$/.exec(inner) || [''])[0].length;
            const start = match.index + 2 + lead;
            found.push({ start, end: match.index + 2 + inner.length - trail, old: inner.trim(), now: result.convert.now });
        }
        return found;
    }

    /**
     * Quick Fix (Ctrl+., or the light bulb) on a variable written the old way: write it the new way; and one for every
     * old spelling in the body at once. Nothing changes until it is chosen (templates aren't beta: old spellings run).
     */
    function registerConvertActions() {
        if (!monaco.languages.registerCodeActionProvider) return;
        monaco.languages.registerCodeActionProvider('jsonc', {
            provideCodeActions: function (model, range) {
                const all = oldSpellings(model.getValue());
                const edit = o => ({
                    resource: model.uri,
                    versionId: model.getVersionId(),
                    textEdit: {
                        range: monaco.Range.fromPositions(model.getPositionAt(o.start), model.getPositionAt(o.end)),
                        text: o.now
                    }
                });
                const here = all.filter(o => {
                    const r = monaco.Range.fromPositions(model.getPositionAt(o.start - 2), model.getPositionAt(o.end + 2));
                    return monaco.Range.areIntersectingOrTouching(r, range);
                });
                const wrong = braceProblems(model.getValue()).filter(p => monaco.Range.areIntersectingOrTouching(monaco.Range.fromPositions(model.getPositionAt(p.start), model.getPositionAt(p.end)), range))
                    .map(p => ({ title: p.fix.title, kind: 'quickfix', isPreferred: true, edit: { edits: [edit({ start: p.fix.start, end: p.fix.end, now: p.fix.text })] } }));
                const actions = wrong.concat(here.map(o => ({ title: `Write it the new way: {{${o.now}}}`, kind: 'quickfix', isPreferred: true, edit: { edits: [edit(o)] } })));
                if (all.length > 1 || (all.length === 1 && !here.length)) {
                    actions.push({ title: `Write every old spelling the new way (${all.length})`, kind: 'quickfix', edit: { edits: all.map(edit) } });
                }
                return { actions, dispose: function () { /* nothing held */ } };
            }
        });
    }

    // =====================================================================================================
    // #30 (James, 2026-12-02): "with a SPACE, offer the options for the function we are in. {{uom:string␠ → the
    // modifiers and options available here. Same for all other functions, then | for add function when we press
    // space and there are no parameters required." As a code editor does: each list is what can go at the cursor,
    // the value's name on the right, what it does under it; a list ends with | when nothing more is needed.
    // =====================================================================================================

    const TEST_OP = /^(!==|==|!=|>=|<=|!~|=|>|<|~)/;

    /** `text`'s words (split on spaces outside 'quotes' and (brackets)), where each starts, and whether a quote is open. */
    function splitWords(text) {
        const words = [];
        let cur = null;
        let quoted = false;
        let depth = 0;
        const s = String(text);
        for (let i = 0; i < s.length; i++) {
            const ch = s[i];
            if (!quoted && depth === 0 && /\s/.test(ch)) { if (cur) { words.push(cur); cur = null; } continue; }
            if (!cur) cur = { text: '', start: i };
            cur.text += ch;
            if (ch === "'") quoted = !quoted;
            else if (!quoted && ch === '(') depth++;
            else if (!quoted && ch === ')') depth = Math.max(0, depth - 1);
        }
        if (cur) words.push(cur);
        return { words, open: quoted || depth > 0 };
    }

    /** Where the last `|` outside quotes and brackets is; -1 with none. */
    function lastTopPipe(text) {
        let at = -1;
        let quoted = false;
        let depth = 0;
        for (let i = 0; i < text.length; i++) {
            const ch = text[i];
            if (ch === "'") quoted = !quoted;
            else if (!quoted && ch === '(') depth++;
            else if (!quoted && ch === ')') depth = Math.max(0, depth - 1);
            else if (ch === '|' && !quoted && depth === 0) at = i;
        }
        return at;
    }

    /**
     * What the cursor is on in a variable (`afterBraces`: its text up to the cursor): after the type and a space
     * ({ place: 'type', type, extras }), or in a step past its name ({ place: 'step', name, fn, rest }). null while the
     * type or a function's name is being typed (the lists for those are the types' and the functions').
     */
    function cursorInVariable(afterBraces) {
        const pipe = lastTopPipe(afterBraces);
        if (pipe < 0) {
            const m = /^\s*([^:|{}]*?)\s*:\s*([A-Za-z]+)(\s[\s\S]*)?$/.exec(afterBraces);
            if (!m || m[3] === undefined) return null;
            const type = m[2].toLowerCase();
            if (VALID_TYPES.indexOf(type) < 0) return null;
            return { place: 'type', type, extras: m[3] };
        }
        const step = /^\s*([A-Za-z]+)([\s\S]*)$/.exec(afterBraces.slice(pipe + 1));
        if (!step || step[2] === '') return null;
        const name = step[1].toLowerCase();
        if ((name === 'list' || name === 'lookup') && step[2].startsWith(':')) return null;   // (its tables: listCtx)
        const fns = Array.isArray(window.dbmnFxFunctions) ? window.dbmnFxFunctions : [];
        return { place: 'step', name, fn: fns.find(f => f.name === name) || null, rest: step[2] };
    }

    /** The item that ends a list: | for the next function (its list opens straight away). None when one follows already. */
    function pipeSuggestion(afterBraces, afterCursor, position) {
        if (/^\s*\|/.test(afterCursor)) return [];
        return [{
            label: { label: '|', detail: '  Add a function', description: 'next step' },
            kind: monaco.languages.CompletionItemKind.Operator,
            insertText: (/\s$/.test(afterBraces) ? '' : ' ') + '| ',
            filterText: '|',
            detail: 'Then a function: upper, round, if, lookup…',
            documentation: 'Each function takes the value from the one before it.',
            sortText: 'z9',
            range: { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: position.column, endColumn: position.column },
            command: { id: 'editor.action.triggerSuggest', title: 'Functions' }
        }];
    }

    /** One item of these lists: `insert` as a snippet when it has a $, `side` on the right, `what` under it. */
    function valueItem(label, insert, side, what, sort, range, extra) {
        const kind = monaco.languages.CompletionItemKind;
        return Object.assign({
            label: { label, description: side },
            kind: kind.Value,
            insertText: insert,
            ...(/\$/.test(insert) ? { insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet } : {}),
            filterText: label,
            detail: what,
            sortText: sort,
            range
        }, extra || {});
    }

    /**
     * The few date formats ever used (James, 2026-12-17: "only 3-4 that will ever be used"), with what each sends.
     * Leaving the format out sends 2026-12-02T09:30:00 (a datetime) or 20261202 (a date).
     */
    function dateFormatChoices(type) {
        return type === 'datetime' ? [
            { label: "'YYYY-MM-DD HH:mm:ss'", sent: '2026-12-02 09:30:00' },
            { label: 'YYYYMMDDHHmmss', sent: '20261202093000' },
            { label: 'iso', sent: '2026-12-02T09:30:00.000Z (UTC, as ISO 8601)' },
            { label: "'DD/MM/YYYY HH:mm'", sent: '02/12/2026 09:30' }
        ] : [
            { label: 'YYYY-MM-DD', sent: '2026-12-02' },
            { label: "'DD/MM/YYYY'", sent: '02/12/2026' },
            { label: 'YYYYMMDD', sent: '20261202' }
        ];
    }

    /** `A8:date ` or `A8:datetime ` and what follows, up to a pipe: where its format goes. null elsewhere. */
    function a8DateHere(afterBraces) {
        const m = /^\s*A8:(date|datetime)(\s[^|]*)$/i.exec(afterBraces);
        return m ? { place: 'type', type: m[1].toLowerCase(), extras: m[2], a8: true } : null;
    }

    /** After the type and a space: its checks (once each), then its flags, then |. */
    function typeExtraSuggestions(here, afterBraces, afterCursor, position) {
        const t = splitWords(here.extras);
        if (t.open) return [];
        const ends = /\s$/.test(here.extras);
        const done = (ends ? t.words : t.words.slice(0, -1)).map(w => w.text.toLowerCase());
        const partial = ends ? '' : t.words[t.words.length - 1].text;
        const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: position.column - partial.length, endColumn: position.column };
        const kind = monaco.languages.CompletionItemKind;
        const has = re => done.some(w => re.test(w));
        const items = [];
        // (x and y where the numbers go, as Rules shows them, James 2026-12-03; taken, the number is selected to type over.
        // Matched on what's typed after the first mark too: `>5` still finds >x)
        const check = (label, insert, what, sort) => items.push(valueItem(label, insert, 'check', what, 'a' + sort, range, { kind: kind.Constant, filterText: label.replace(/[xy]/g, '') || label }));
        const type = here.type;
        if (type === 'string' && !has(/^\d*(\.\.)?\d*$/)) {
            check('..y', '..${1:50}', 'Length up to y: a longer value stops its row', '1');
            check('x..', '${1:3}..', 'Length x or more', '2');
            check('x..y', '${1:3}..${2:50}', 'Length from x to y', '3');
            check('x', '${1:10}', 'Length exactly x', '4');
        }
        if (type === 'number') {
            const min = has(/^>|^-?[\d.]+\.\./), max = has(/^</) || has(/\.\.-?\d/);
            if (!min) {
                check('>x', '>${1:0}', 'More than x', '1');
                check('>=x', '>=${1:0}', 'x or more', '2');
            }
            if (!max) check('<=y', '<=${1:100}', 'y or less', '3');
            if (!min && !max) check('x..y', '${1:1}..${2:999}', 'From x to y', '4');
            if (!has(/^int$/)) check('int', 'int', 'A whole number: no decimals', '5');
        }
        if (type === 'date' || type === 'datetime') {
            const formatted = done.some(w => !/^[+-]\d+[dwmyh]$/i.test(w));
            if (!formatted) dateFormatChoices(type).forEach((f, i) => check(f.label, f.label, 'Sent as ' + f.sent, String(i + 1)));
            check('+xd', '+${1:1}d', 'x days later (w weeks, M months, y years)', '6');
            check('-xd', '-${1:1}d', 'x days earlier', '7');
            if (type === 'datetime') check('+xh', '+${1:1}h', 'x hours later (m minutes)', '8');
        }
        const flag = (word, what, sort) => items.push(valueItem(word, word, 'when sent', what, 'b' + sort, range, { kind: kind.Keyword }));
        // (a generated value is never blank, and is text already: no flags)
        if (here.a8) return partial ? items : items.concat(pipeSuggestion(afterBraces, afterCursor, position));
        if (!has(/^(opt|null)$/)) {
            flag('opt', 'Blank: the key is left out', '1');
            flag('null', 'Blank: sent as null', '2');
        }
        if (type === 'string' && !has(/^notrim$/)) flag('noTrim', 'Spaces at the ends are kept (they are trimmed otherwise)', '3');
        if (type !== 'string' && !has(/^asstring$/)) flag('asString', `Sent in quotes: "1", not 1`, '4');
        return partial ? items : items.concat(pipeSuggestion(afterBraces, afterCursor, position));
    }

    /** In a step past its name: the value the cursor is on (its choices, the template's variables, text…), then |. */
    /**
     * In a step past its name: the function, which of its values the cursor is on (`idx`; past the last: none), whether
     * on if's compared-with value, the word being typed, and the colon to put in when a space was typed in its place.
     * null when nothing can be said (in 'text' being typed, or something other than a space after the name).
     */
    function stepCursor(here, position) {
        const fn = here.fn;
        if (!fn) return null;
        const args = fn.args || [];
        const line = position.lineNumber;
        let argText;
        let colonFix = null;
        if (here.rest.startsWith(':')) argText = here.rest.slice(1);
        else {
            // (`| round ` — a space where the colon goes: the values are offered, the colon put in with the one taken)
            if (!/^\s+$/.test(here.rest)) return null;
            if (args.some(a => !a.optional)) {
                colonFix = [{ range: { startLineNumber: line, endLineNumber: line, startColumn: position.column - here.rest.length, endColumn: position.column }, text: ':' }];
            }
            argText = args.some(a => !a.optional) ? '' : null;
        }
        if (argText === null) return { fn, args, idx: args.length, afterTest: false, partial: '', colonFix: null };
        const t = splitWords(argText);
        if (t.open) return null;
        const ends = argText === '' || /\s$/.test(argText);
        const complete = ends ? t.words : t.words.slice(0, -1);
        let partial = ends ? '' : t.words[t.words.length - 1].text;
        let idx = 0;
        let afterTest = false;
        for (const w of complete) {
            const spec = args[idx];
            if (spec && spec.kind === 'test' && !afterTest && TEST_OP.exec(w.text) && TEST_OP.exec(w.text)[0] === w.text) { afterTest = true; continue; }
            afterTest = false;
            idx++;
        }
        // (a comparison and its value are one word, `>=5`: past the comparison, the list is the value's)
        if (partial && args[idx] && args[idx].kind === 'test' && !afterTest && !/^!?blank/i.test(partial)) {
            const op = TEST_OP.exec(partial);
            if (op) { afterTest = true; partial = partial.slice(op[0].length); }
        }
        return { fn, args, idx, afterTest, partial, colonFix };
    }

    /** In a step past its name: the value the cursor is on (its choices, the template's variables, text…), then |. */
    function stepValueSuggestions(here, afterBraces, afterCursor, position, model) {
        const c = stepCursor(here, position);
        if (!c) return !here.fn && /\s$/.test(afterBraces) ? pipeSuggestion(afterBraces, afterCursor, position) : [];
        if (c.fn.tables && c.idx < c.args.length) return [];   // (list and lookup: their tables, from listCtx)
        const line = position.lineNumber;
        const range = { startLineNumber: line, endLineNumber: line, startColumn: position.column - c.partial.length, endColumn: position.column };
        const spec = c.args[c.idx];
        let items = spec ? argValueItems(c.fn, spec, c.afterTest, range, model, afterBraces) : [];
        if (c.colonFix) items = items.map(i => Object.assign(i, { additionalTextEdits: c.colonFix }));
        const finished = !spec || (spec.optional && !c.afterTest);
        return finished && !c.partial && !c.colonFix ? items.concat(pipeSuggestion(afterBraces, afterCursor, position)) : items;
    }

    /**
     * The hint over the cursor, as a code editor's parameter hints: the function as it is typed, the value the cursor
     * is on in bold, what goes there under it. After the type: the type, its checks and its flags.
     */
    function signatureAt(afterBraces, position) {
        if (/^\s*(A8|ENV|FX):/i.test(afterBraces)) return null;
        const here = cursorInVariable(afterBraces);
        if (!here) return null;
        if (here.place === 'type') {
            const parts = {
                string: [['<length>', 'Its length: 3 exactly, 3.. at least, ..50 at most, 3..50'], ['<opt | null>', 'When blank: left out, or sent as null'], ['<noTrim>', 'Spaces at the ends kept']],
                number: [['<checks>', '>0, >=0, <=100, 1..999, int'], ['<opt | null>', 'When blank: left out, or sent as null'], ['<asString>', 'Sent in quotes']],
                boolean: [['<opt | null>', 'When blank: left out, or sent as null'], ['<asString>', 'Sent in quotes']],
                date: [['<format>', "iso, YYYY-MM-DD, 'DD/MM/YYYY'…"], ['<shift>', '+1d, -2w, +1M'], ['<opt | null>', 'When blank: left out, or sent as null']],
                datetime: [['<format>', "iso, 'YYYY-MM-DD HH:mm:ss'…"], ['<shift>', '+1d, +4h, +30m'], ['<opt | null>', 'When blank: left out, or sent as null']]
            }[here.type] || [];
            return signatureOf(here.type, parts, -1, 'Each optional, in any order; then | for a function');
        }
        const c = stepCursor(here, position);
        if (!c || c.fn.tables && !c.args.length) return null;
        const parts = c.args.map(a => [a.optional ? `[${a.label.toLowerCase()}]` : `<${a.label.toLowerCase()}>`, a.what]);
        return signatureOf(c.fn.name + (parts.length ? ':' : ''), parts, c.idx < parts.length ? c.idx : -1,
            c.fn.description + (c.idx >= parts.length ? '\n\nNothing more to give: | for the next function.' : ''), ' ');
    }

    function signatureOf(head, parts, active, doc, firstSep) {
        let label = head;
        const parameters = parts.map(([p, what], i) => {
            label += i === 0 ? (firstSep !== undefined && head.endsWith(':') ? '' : ' ') : ' ';
            const start = label.length;
            label += p;
            return { label: [start, label.length], documentation: what };
        });
        return { signatures: [{ label, documentation: doc, parameters }], activeSignature: 0, activeParameter: active < 0 ? parameters.length : active };
    }

    /** The choices for one value of a function. */
    function argValueItems(fn, spec, afterTest, range, model, afterBraces) {
        const kind = monaco.languages.CompletionItemKind;
        const side = afterTest ? 'compared with' : spec.label + (spec.optional ? ' (or leave out)' : '');
        const what = afterTest ? "What it's compared with" : spec.label + ': ' + spec.what;
        const doc = fn.example ? { documentation: fn.typed + '\n\n' + fn.example } : {};
        const item = (label, insert, sort, extra) => valueItem(label, insert, side, what, sort, range, Object.assign({}, doc, extra || {}));
        if (spec.kind === 'test' && !afterTest) {
            return (spec.options || []).map((o, i) => item(o.typed, o.typed, 'a' + String(i).padStart(2, '0'), {
                kind: kind.Operator, detail: 'Test: ' + o.label,
                ...(/blank/.test(o.typed) ? {} : { command: { id: 'editor.action.triggerSuggest', title: 'Compared with' } })
            }));
        }
        if (spec.kind === 'choice') return (spec.options || []).map((o, i) => item(o.typed, o.typed, 'a' + i, { kind: kind.EnumMember, detail: o.label }));
        if (spec.kind === 'count') return ['1', '2', '3', '4', '5', '10'].map((n, i) => item(n, n, 'a' + i, { detail: `${spec.label}: ${n} character${n === '1' ? '' : 's'}` }));
        if (spec.kind === 'places') {
            const shown = { 0: '13.756 → 14', 1: '13.756 → 13.8', 2: '13.756 → 13.76', 3: '13.756 → 13.756', 4: '13.75612 → 13.7561' };
            return ['2', '0', '1', '3', '4'].map((n, i) => item(n, n, 'a' + i, { detail: `${n} decimal place${n === '1' ? '' : 's'}: ${shown[n]}` }));
        }
        const out = [];
        if (spec.kind === 'text') {
            const texts = fn.name === 'join' ? [["' '", 'a space'], ["'-'", 'a dash'], ["', '", 'a comma and a space'], ["''", 'nothing']]
                : spec.optional ? [["''", 'nothing: it is taken out']] : [];
            texts.forEach(([t, w], i) => out.push(item(t, t, 'a' + i, { kind: kind.Value, detail: `${spec.label}: ${w}` })));
            out.push(item("'…'", "'$1'", 'b', { kind: kind.Value, filterText: "'", detail: `${spec.label}: text, in 'single quotes'` }));
            return out;
        }
        // An operand: a number, text, blank or another variable
        const numeric = /^-?\d+(\.\d+)?$/.test(spec.starting);
        if (numeric && !afterTest) out.push(item(spec.starting, '${1:' + spec.starting + '}', 'a0', { kind: kind.Value, detail: `${spec.label}: a number` }));
        if (afterTest || fn.name === 'if') out.push(item("''", "''", 'a1', { kind: kind.Value, detail: `${afterTest ? 'Compared with' : spec.label}: blank` }));
        out.push(item("'…'", "'$1'", 'a2', { kind: kind.Value, filterText: "'", detail: `${afterTest ? 'Compared with' : spec.label}: text, in 'single quotes'` }));
        if (afterTest) out.push(item('0', '${1:0}', 'a3', { detail: 'Compared with: a number' }));
        const own = (rules() ? rules().readContent(afterBraces.split('|')[0].trim()).name : '') || '';
        templateVariableNames(model.getValue()).filter(n => n !== own).forEach((n, i) => out.push(item('@' + n, '@' + n, 'b' + String(i).padStart(3, '0'), {
            kind: kind.Variable, detail: `${afterTest ? 'Compared with' : spec.label}: the value of ${n}, another variable of this template`
        })));
        return out;
    }

    /**
     * #30: typing | inside a placeholder: "Open the formula builder…" first (the agreed mock-up, James 2026-12-02); Enter
     * opens fx on that variable (modules/template-fx.js), the | just typed taken out (the builder writes the chain).
     */
    function openFx(range) {
        const fx = window.TemplateFx;
        if (!fx || !fx.commandId) return [];
        return [{
            label: 'Open the formula builder…',
            kind: monaco.languages.CompletionItemKind.Unit,
            detail: 'fx: build it with a preview',
            insertText: '',
            range: { startLineNumber: range.startLineNumber, endLineNumber: range.endLineNumber, startColumn: range.endColumn, endColumn: range.endColumn },
            sortText: '!0000',
            preselect: true,
            command: { id: fx.commandId, title: 'Open the formula builder' }
        }];
    }

    function getInitialSuggestions(range) {
        return [
            {
                label: 'A8:',
                kind: monaco.languages.CompletionItemKind.Module,
                insertText: 'A8:',
                detail: 'System variables',
                documentation: 'A8 system variables: sequence, date, datetime',
                range: range
            },
            {
                // (DBMN's own icons in the list, James 2026-12-24: fx here, an object's package below; the two kinds
                // no other item uses, Unit and Struct, are drawn with them: dbmn-formula.css)
                label: 'FX:',
                kind: monaco.languages.CompletionItemKind.Unit,
                insertText: 'FX:',
                detail: 'A calculated value',
                documentation: 'Worked out from other variables, never mapped: {{FX:totalCost:number | @qty | multiply:@unitPrice}}. Others name it @totalCost.',
                range: range
            },
            {
                label: 'ENV:',
                kind: monaco.languages.CompletionItemKind.Reference,
                insertText: 'ENV:',
                detail: 'Environment variables',
                documentation: 'Reference an environment variable by name',
                range: range
            },
            {
                // dobermann#74: a business object's place; its variants are picked beside Request Body
                label: 'object:',
                kind: monaco.languages.CompletionItemKind.Struct,
                insertText: 'object: ',
                detail: 'A business object',
                documentation: 'Where a business object goes: {{object: Purchase order}}. Run and Run file put the variant picked beside Request Body here.',
                range: range,
                command: { id: 'editor.action.triggerSuggest', title: 'Its objects' }
            }
        ];
    }

    /** dobermann#74: the business objects the endpoint's System has, after {{object: */
    function getObjectSuggestions(range) {
        const objects = window.EndpointObjectRun ? window.EndpointObjectRun.names() : [];
        if (!objects.length) {
            return [{
                label: 'No objects in this System yet',
                kind: monaco.languages.CompletionItemKind.Struct,
                insertText: '',
                detail: 'Make one under Objects',
                filterText: '',
                sortText: '',
                range: range
            }];
        }
        return objects.map(function (o) {
            return {
                label: o.name,
                kind: monaco.languages.CompletionItemKind.Struct,
                insertText: o.name,
                filterText: o.name,
                detail: o.variants + ' variant' + (o.variants === 1 ? '' : 's'),
                documentation: o.description || 'A business object',
                range: range
            };
        });
    }

    /**
     * Get A8 system variable suggestions
     */
    function getA8VariableSuggestions(range) {
        return [
            {
                label: 'sequence',
                kind: monaco.languages.CompletionItemKind.Variable,
                insertText: 'sequence',
                detail: 'Auto-incrementing sequence number',
                documentation: 'Generates a unique sequence number for each transaction',
                range: range
            },
            // GitHub Issue #153: surface the sequence modifiers up front so they're discoverable from A8:
            // (written as they are now, the extra after a space: {{A8:sequence local}}, dobermann#30; the list offered
            //  and wrote the spelling from before 0.5.1, which the editor then marked as old)
            ...getSequenceModifierSuggestions(range).map(function(item) {
                return Object.assign({}, item, { label: 'sequence ' + item.label, insertText: 'sequence ' + item.insertText });
            }),
            {
                label: 'date',
                kind: monaco.languages.CompletionItemKind.Variable,
                insertText: 'date',
                detail: 'Current date (YYYYMMDD)',
                documentation: 'Inserts current date in YYYYMMDD format',
                range: range
            },
            {
                label: 'datetime',
                kind: monaco.languages.CompletionItemKind.Variable,
                insertText: 'datetime',
                detail: 'Current datetime (ISO 8601)',
                documentation: 'Inserts current datetime in ISO 8601 format',
                range: range
            },
            // GitHub Issue #245: pagination drivers — work in query params AND the request body.
            // Plain insertText (no snippet) to match the entries above and avoid any
            // dependency on monaco.languages.CompletionItemInsertTextRules.
            {
                label: 'PAGE',
                kind: monaco.languages.CompletionItemKind.Variable,
                insertText: 'PAGE:0',
                detail: 'Pagination page number',
                documentation: 'Drives pagination. Basic form A8:PAGE:startValue (e.g. {{A8:PAGE:0}}) — fetch pages one at a time. Add a total-count path (A8:PAGE:0:header.totalCount) to enable Fetch All; the console "Configure Pagination" step can fill this in for you from the response.',
                range: range
            },
            {
                label: 'SIZE',
                kind: monaco.languages.CompletionItemKind.Variable,
                insertText: 'SIZE:20',
                detail: 'Pagination page size',
                documentation: 'Page size for pagination. Format: A8:SIZE:value (e.g. {{A8:SIZE:20}}). Optionally A8:SIZE:value:sizePath to read the size back from the response.',
                range: range
            }
        ];
    }

    /**
     * GitHub Issue #153: sequence modifiers for {{A8:sequence:...}} (nested arrays)
     */
    function getSequenceModifierSuggestions(range) {
        return [
            {
                label: 'local',
                kind: monaco.languages.CompletionItemKind.EnumMember,
                insertText: 'local',
                detail: 'Sequence restarts in each array',
                documentation: 'Unique within the array, resets for each array instance (not persisted)',
                range: range
            },
            {
                label: 'global',
                kind: monaco.languages.CompletionItemKind.EnumMember,
                insertText: 'global',
                detail: 'Sequence persisted per array path',
                documentation: 'Unique per item, continues across runs for the same array path',
                range: range
            },
            {
                label: 'parent',
                kind: monaco.languages.CompletionItemKind.EnumMember,
                insertText: 'parent',
                detail: "Reuse the parent element's sequence",
                documentation: "Inherits the sequence value of the enclosing array element",
                range: range
            }
        ];
    }

    /**
     * Get environment variable suggestions for {{ENV:...}}.
     * Reads the active environment's variables (same source the validator uses).
     */
    function getEnvVariableSuggestions(range) {
        const envVars = (window.currentActiveEnvironment && window.currentActiveEnvironment.variables) || {};
        const names = Object.keys(envVars);
        if (names.length === 0) {
            // Don't fall through to data-type suggestions — tell the user there's nothing to pick.
            return [{
                label: 'No environment variables defined',
                kind: monaco.languages.CompletionItemKind.Reference,
                insertText: '',
                detail: 'Add variables in the active environment',
                filterText: '',
                sortText: '',
                range: range
            }];
        }
        return names.map(function(name) {
            return {
                label: name,
                kind: monaco.languages.CompletionItemKind.Variable,
                insertText: name,
                detail: 'Environment variable',
                documentation: 'Value: ' + String(envVars[name]),
                range: range
            };
        });
    }

    /**
     * GitHub Issue #245: page start value — only 0 or 1 are valid.
     */
    function getPageStartSuggestions(range) {
        return [
            { label: '0', kind: monaco.languages.CompletionItemKind.Value, insertText: '0', detail: '0-based pagination', sortText: '0', range: range },
            { label: '1', kind: monaco.languages.CompletionItemKind.Value, insertText: '1', detail: '1-based pagination', sortText: '1', range: range }
        ];
    }

    /**
     * GitHub Issue #245: common page sizes — any positive integer is allowed,
     * these are just quick picks.
     */
    function getSizeSuggestions(range) {
        return [
            { label: '20', kind: monaco.languages.CompletionItemKind.Value, insertText: '20', detail: 'Page size', sortText: '0', range: range },
            { label: '100', kind: monaco.languages.CompletionItemKind.Value, insertText: '100', detail: 'Page size', sortText: '1', range: range },
            { label: '1000', kind: monaco.languages.CompletionItemKind.Value, insertText: '1000', detail: 'Page size', sortText: '2', range: range }
        ];
    }

    /**
     * Get type modifier suggestions
     */
    /**
     * The lookup tables, read again from the host each time the list opens (a table made after the endpoint was
     * opened is offered: #30). Answers with the tables as last read when the host doesn't answer in a moment.
     */
    let tableWaiters = [];
    function refreshLookupTables() {
        const vscode = window.vscode;
        if (!vscode || typeof vscode.postMessage !== 'function') return Promise.resolve(window.dbmnLookupTables || []);
        return new Promise(resolve => {
            const done = () => resolve(window.dbmnLookupTables || []);
            const timer = setTimeout(() => { tableWaiters = tableWaiters.filter(w => w !== done); done(); }, 800);
            tableWaiters.push(() => { clearTimeout(timer); done(); });
            vscode.postMessage({ type: 'getLookupTables' });
        });
    }
    /** The host has sent the tables (endpoint.js): whoever was waiting for them gets them. */
    function lookupTablesArrived() {
        const waiting = tableWaiters;
        tableWaiters = [];
        waiting.forEach(w => w());
    }

    /** A column's sample values, as the host sent them: "EA, SE, CA". */
    function samplesOf(table, column) {
        const samples = (table.samples || {})[column] || [];
        return samples.length ? samples.slice(0, 5).join(', ') : '';
    }

    /**
     * A list or lookup's table and columns, as they are typed. `typed`: what follows the type.
     *  - #30: `list ` then the tables; `list uom ` that table's columns; `lookup uom tms ` the other columns
     *  - the old way: `list|` the tables; `uom:` its columns; `uom:tms>` the other columns; a further `|` the modifiers
     * Each with sample values. With no tables, the list says so and where to make one.
     */
    function getListSuggestions(type, typed, range) {
        const tables = window.dbmnLookupTables || [];
        const kind = monaco.languages.CompletionItemKind;
        // (the new way always starts with the space after the type; the old with its pipe, or straight after it)
        const old = !/^\s/.test(typed);
        const text = old ? typed.replace(/^\|/, '') : typed;
        if (old && text.split('|').length > 1) return getStringModifierSuggestions(range);
        if (!old && /\|/.test(text)) return null;
        if (!old && /'/.test(text)) return [];   // (a list of its own: values in quotes)
        // The words typed so far, and whether the last is finished (a space after it)
        const parts = old ? text.split(/[:>]/) : text.split(/\s+/);
        const done = parts.slice(0, -1).map(w => w.trim()).filter(Boolean);
        const noTables = [{ label: 'No lookup tables yet', kind: kind.Reference, insertText: '', detail: 'Make one in the Hub: Reporting › + New lookup table', range: range }];
        // (#30, James 2026-12-01: a list's own values are offered beside the tables, first: `list:'EA' 'CH' 'BOX'`)
        // (not kind Text or Snippet: the editor hides those, showWords and showSnippets off)
        const ownValues = !old && type === 'list' ? [{
            label: "'…' Type the values", kind: kind.Value, sortText: '0',
            // (empty quotes, not sample values: James 2026-12-05, "it should populate 3 '' '' ''")
            insertText: "'$1' '$2' '$3'",
            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            detail: 'Values of its own, in single quotes',
            documentation: "| list:'EA' 'CS' 'BOX': the value must be one of these. Tab moves to the next value.",
            range: range
        }] : [];
        if (!done.length) {
            if (!tables.length) return ownValues.concat(noTables);
            return ownValues.concat(tables.map(t => ({
                label: t.name, kind: kind.Module, insertText: String(t.name).toLowerCase() + (old ? '' : ' '),
                detail: `Lookup table · ${t.columns.length} column${t.columns.length === 1 ? '' : 's'}`,
                documentation: t.columns.map(c => samplesOf(t, c) ? `${c}: ${samplesOf(t, c)}` : String(c)).join('\n')
                    + (type === 'list' && t.columns.length === 1 ? `\nOne column: | list:${String(t.name).toLowerCase()} needs none named` : ''),
                command: old ? undefined : { id: 'editor.action.triggerSuggest', title: 'Columns' },
                range: range
            })));
        }
        const table = lookupTableNamed(done[0]);
        if (!table) return tables.length ? [] : noTables;
        // (a lookup's keys, `type=@orderType`, are lookupSuggestions')
        const used = done.slice(1).map(c => c.split('=')[0].toLowerCase());
        if (done.length > (type === 'lookup' ? 2 : 1)) return [];
        const second = done.length === 2;
        return table.columns.filter(c => !used.includes(String(c).toLowerCase())).map(c => ({
            label: String(c), kind: kind.Field, insertText: String(c).toLowerCase() + (!old && type === 'lookup' && !second ? ' ' : ''),
            detail: (second ? `${table.name}: the column sent` : type === 'lookup' ? `${table.name}: the column the value is in` : `${table.name}: the column the value must be in`)
                + (samplesOf(table, c) ? ` · ${samplesOf(table, c)}` : ''),
            command: !old && type === 'lookup' && !second ? { id: 'editor.action.triggerSuggest', title: 'The column sent' } : undefined,
            range: range
        }));
    }

    /** `}` or `}}`, when the variable at the cursor is short of them right here. */
    function closeSuggestion(model, position) {
        const at = model.getOffsetAt(position);
        const text = model.getValue();
        const p = braceProblems(text).find(x => /^\}+$/.test(x.fix.text) && x.fix.start === x.fix.end && x.fix.start <= at && !text.slice(x.fix.start, at).trim());
        if (!p) return [];
        return [{
            label: p.fix.text, insertText: p.fix.text, filterText: p.fix.text, kind: monaco.languages.CompletionItemKind.Operator,
            detail: p.fix.text.length > 1 ? 'Close the variable' : 'The } it is missing', sortText: 'zz',
            range: { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: position.column, endColumn: position.column }
        }];
    }

    /** The variable the cursor is in, by name. */
    function ownName(afterBraces) {
        return (rules() ? rules().readContent(afterBraces.split('|')[0].trim()).name : '') || '';
    }

    /** The template's variables, each with the table column its own `list:` checks it against, if it has one. */
    function templateFields(text) {
        const fields = templateVariableNames(text).map(name => ({ name }));
        const re = /\{\{([^}|]*)\|([^}]*)\}\}/g;
        let m;
        while ((m = re.exec(String(text || ''))) !== null) {
            const list = /(?:^|\|)\s*list:\s*("[^"]*"|[^\s|'"]+)(?:\s+("[^"]*"|[^\s|'"]+))?/i.exec(m[2]);
            const field = list && fields.find(f => f.name === ownName(m[1]));
            if (field) field.list = { table: bare(list[1]), column: bare(list[2] || '') };
        }
        return fields;
    }

    const bare = word => String(word || '').replace(/^"|"$/g, '');
    /** A table's or a column's name as a step writes it: in double quotes when it has a space. */
    const written = name => (/[\s="|]/.test(String(name)) ? `"${name}"` : String(name).toLowerCase());

    /**
     * A lookup typed past its table: { table, words (finished), last (being typed) }, or null. Words are split on
     * spaces outside quotes.
     */
    function lookupTyped(afterBraces) {
        const step = /\|\s*lookup:([^|]*)$/i.exec(afterBraces);
        if (!step) return null;
        const words = step[1].match(/(?:"[^"]*"?|'[^']*'?|[^\s"'])+/g) || [];
        const last = /\s$/.test(step[1]) || !words.length ? '' : words.pop();
        // (a space inside open quotes: still that word)
        if (!last && words.length && ((words[words.length - 1].match(/["']/g) || []).length % 2)) return null;
        return words.length ? { table: bare(words[0]), words: words.slice(1), last } : null;
    }

    /** How well a field fits a column: its own list is on it (3), the same name but for case and marks (2), one name in the other (1). */
    function fieldFits(table, column, field) {
        const plain = x => String(x).split('.').pop().toLowerCase().replace(/[^a-z0-9]/g, '');
        if (field.list && field.list.table.toLowerCase() === String(table.name).toLowerCase() && field.list.column.toLowerCase() === String(column).toLowerCase()) return 3;
        const a = plain(column), b = plain(field.name);
        if (!a || !b) return 0;
        return a === b ? 2 : Math.min(a.length, b.length) >= 3 && (a.includes(b) || b.includes(a)) ? 1 : 0;
    }

    /**
     * What goes next in a lookup (James, 2026-12-24: "auto-complete needs to help a lot here"):
     *  - at a new word: the whole of it when the template's fields fit the table (`order_type=@orderType
     *    store_code=@store ship_code`), then each key with its field, the column to send, and each column with `=`;
     *  - after `column=`: this value (`@`), then the template's fields, the one that fits first;
     *  - a field typed first (`@orderType` or `@orderType=`): the columns, written the right way round.
     * null when the lookup is finished (or is written the short way, `uom tms wms`): the caller offers what follows.
     */
    function lookupSuggestions(typed, fields, own, position) {
        const kind = monaco.languages.CompletionItemKind;
        const table = lookupTableNamed(typed.table);
        const line = position.lineNumber;
        const over = n => ({ startLineNumber: line, endLineNumber: line, startColumn: position.column - n, endColumn: position.column });
        const next = { id: 'editor.action.triggerSuggest', title: 'Next' };
        if (!table) {
            return [{ label: (window.dbmnLookupTables || []).length ? `No lookup table called ${typed.table}` : 'No lookup tables yet', kind: kind.Reference, insertText: typed.last, filterText: typed.last, detail: 'Make one in the Hub: Reporting › + New lookup table', range: over(typed.last.length) }];
        }
        const columns = (table.columns || []).map(String);
        const keyed = typed.words.filter(w => w.includes('='));
        const used = typed.words.map(w => bare(w.split('=')[0]).toLowerCase());
        // (a column on its own: the one it sends, so the lookup is finished; or the short way's first, then the one sent)
        const alone = typed.words.filter(w => !w.includes('='));
        if (alone.length > 1 || (alone.length && keyed.length)) return null;
        const free = columns.filter(c => !used.includes(c.toLowerCase()));
        const others = fields.filter(f => f.name !== own);
        const samples = c => (samplesOf(table, c) ? ` · ${samplesOf(table, c)}` : '');
        const out = [];
        const put = (label, insert, detail, more) => out.push(Object.assign({
            label, insertText: insert, detail, kind: kind.Field, range: over(typed.last.length),
            // (always listed for what is typed so far, best first)
            filterText: typed.last.startsWith('@') ? typed.last : label, sortText: String(out.length).padStart(4, '0')
        }, more || {}));
        const best = (column, from) => from.map(f => ({ f, fit: fieldFits(table, column, f) })).filter(x => x.fit).sort((a, b) => b.fit - a.fit)[0];

        if (alone.length) {   // the short way, `uom tms `: the column sent
            free.forEach(c => put(c, written(c), `Sends ${table.name}'s ${c}${samples(c)}`));
            return out;
        }

        // The wrong way round: a field first
        const turned = /^@([\w.]*)(=?)/.exec(typed.last);
        if (turned) {
            const named = turned[2] ? [{ name: turned[1] }].map(f => fields.find(x => x.name === f.name) || f)
                : others.filter(f => f.name.toLowerCase().startsWith(turned[1].toLowerCase()));
            const pairs = [];
            named.forEach(f => free.forEach(c => pairs.push({ f, c, fit: fieldFits(table, c, f) })));
            pairs.sort((a, b) => b.fit - a.fit).forEach(({ f, c }) => put(`${written(c)}=@${f.name}`, `${written(c)}=@${f.name} `, `${table.name}'s ${c} is this row's ${f.name}${samples(c)}`, { command: next }));
            return out;
        }

        // After `column=`: what it must hold
        const eq = typed.last.indexOf('=');
        if (eq >= 0) {
            const column = columns.find(c => c.toLowerCase() === bare(typed.last.slice(0, eq)).toLowerCase());
            if (!column) return [];
            const value = typed.last.slice(eq + 1);
            if (/^['"]/.test(value)) return [];
            const val = (label, insert, detail, more) => put(label, insert, detail, Object.assign({ kind: kind.Variable, range: over(value.length), filterText: label, command: next }, more || {}));
            const fits = others.map(f => ({ f, fit: fieldFits(table, column, f) })).sort((a, b) => b.fit - a.fit);
            const mine = () => val('@', '@ ', `${own || 'This field'}'s own value`);
            const self = fieldFits(table, column, { name: own });
            const lead = fits.length && fits[0].fit > self;
            if (!lead) mine();
            fits.forEach(({ f }) => val('@' + f.name, `@${f.name} `, `This row's ${f.name}`));
            if (lead) mine();
            val("'…'", "'$1' ", 'The same text every time, in single quotes', { kind: kind.Value, insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet, command: undefined });
            // (what is typed without its @ still finds the field)
            if (!value.startsWith('@')) out.forEach(i => { i.filterText = i.filterText.replace(/^@(?=.)/, ''); });
            return out;
        }

        // A new word: the whole lookup, when fields fit it and one column is left to send
        const taken = new Set(keyed.map(w => w.slice(w.indexOf('=') + 1).replace(/^@/, '')));
        const keys = [];
        free.forEach(c => { if (String(c).toLowerCase() === written(own)) return; const b = best(c, others.filter(f => !taken.has(f.name))); if (b) { keys.push({ c, f: b.f, fit: b.fit }); taken.add(b.f.name); } });
        const left = free.filter(c => !keys.some(k => k.c === c));
        const pair = k => `${written(k.c)}=@${k.f.name}`;
        const send = left.slice().sort((a, b) => fieldFits(table, b, { name: own }) - fieldFits(table, a, { name: own }));
        if (keys.length && (left.length === 1 || (left.length && fieldFits(table, send[0], { name: own })))) {
            const all = keys.map(pair).concat(written(send[0])).join(' ');
            put(all, all, `Finds the row by ${keys.map(k => k.c).join(' and ')}, sends its ${send[0]}`, { kind: kind.Snippet === undefined ? kind.Field : kind.Function });
        }
        keys.forEach(k => put(pair(k), pair(k) + ' ', `${k.c} is this row's ${k.f.name}${samples(k.c)}`, { command: next }));
        // (something to find the row by first: with none yet, no column can be sent)
        if (keyed.length) (left.length ? send : free).forEach(c => put(written(c), written(c), `Sends ${table.name}'s ${c}${samples(c)}`));
        // (never the last column: one is left to send)
        if (free.length > 1) free.forEach(c => put(`${written(c)}=`, `${written(c)}=`, `Find the row by ${c}: then what it must be${samples(c)}`, { command: next }));
        return out;
    }

    /** #30: fx's functions after a pipe (the host sends them: endpoint-editor.controller, template-fx.ts), grouped as fx
     *  groups them. `pipeAfter`: a step follows the cursor, so ` | ` goes between. Until they arrive, list and lookup. */
    function fxFunctionSuggestions(range, pipeAfter, tight) {
        const fns = Array.isArray(window.dbmnFxFunctions) ? window.dbmnFxFunctions : [];
        if (!fns.length) return listStepSuggestions(range);
        const kind = monaco.languages.CompletionItemKind;
        const groups = [];
        fns.forEach(f => { if (groups.indexOf(f.group) < 0) groups.push(f.group); });
        return fns.map((f, i) => ({
            label: { label: f.name, detail: '  ' + f.label, description: f.group },
            kind: kind.Function,
            insertText: (tight ? ' ' : '') + f.snippet + (pipeAfter ? '$0 | ' : ''),
            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            filterText: f.name,
            detail: f.typed,
            documentation: f.description,
            sortText: 'f' + String(groups.indexOf(f.group)).padStart(2, '0') + String(i).padStart(3, '0'),
            range: range,
            ...(f.tables ? { command: { id: 'editor.action.triggerSuggest', title: 'Tables' } } : {})
        }));
    }

    /** #30: list and lookup, steps offered after a pipe whatever the type; the tables follow. */
    function listStepSuggestions(range) {
        const kind = monaco.languages.CompletionItemKind;
        return [
            { label: 'list:', kind: kind.Function, insertText: 'list:', detail: "The value must be in a lookup table's column, or one of some values",
                documentation: "| list:uom wms checks the value is in table uom's wms column, and sends it as it is. A table of one column needs none named: | list:sites. Or values of its own: | list:'EA' 'SET' 'BOX'",
                sortText: 'y1', command: { id: 'editor.action.triggerSuggest', title: 'Tables' }, range: range },
            { label: 'lookup:', kind: kind.Function, insertText: 'lookup:', detail: 'Swap the value for another column of a lookup table',
                documentation: "| lookup:uom tms wms finds the value in uom's tms column and sends that row's wms. A value not there stops the row. From other fields: | lookup:shipcodes type=@orderType store=@store code",
                sortText: 'y2', command: { id: 'editor.action.triggerSuggest', title: 'Tables' }, range: range }
        ];
    }

    function getTypeSuggestions(range) {
        return [
            {
                label: 'string',
                kind: monaco.languages.CompletionItemKind.TypeParameter,
                insertText: 'string',
                detail: 'String type (default)',
                documentation: 'Value will be treated as a string',
                range: range
            },
            {
                label: 'number',
                kind: monaco.languages.CompletionItemKind.TypeParameter,
                insertText: 'number',
                detail: 'Number type',
                documentation: 'Value will be converted to a number (no quotes in JSON)',
                range: range
            },
            {
                label: 'boolean',
                kind: monaco.languages.CompletionItemKind.TypeParameter,
                insertText: 'boolean',
                detail: 'Boolean type',
                documentation: 'Value will be converted to true/false',
                range: range
            },
            {
                label: 'date',
                kind: monaco.languages.CompletionItemKind.TypeParameter,
                insertText: 'date',
                detail: 'Date type',
                documentation: 'Value will be parsed and formatted as a date. Add a format after a space (e.g., date iso)',
                range: range
            },
            {
                label: 'datetime',
                kind: monaco.languages.CompletionItemKind.TypeParameter,
                insertText: 'datetime',
                detail: 'DateTime type',
                documentation: 'Value will be parsed and formatted as datetime. Add a format after a space (e.g., datetime iso)',
                range: range
            }
        ];
    }

    /**
     * Get date/datetime format suggestions
     */
    function getDateFormatSuggestions(range) {
        return [
            {
                label: 'iso',
                kind: monaco.languages.CompletionItemKind.Constant,
                insertText: 'iso',
                detail: 'ISO 8601 format',
                documentation: 'Full ISO 8601 format (e.g., 2024-01-04T14:30:00.000Z)',
                range: range
            },
            {
                label: 'YYYY-MM-DD',
                kind: monaco.languages.CompletionItemKind.Constant,
                insertText: 'YYYY-MM-DD',
                detail: 'Year-Month-Day',
                documentation: 'Format: 2024-01-04',
                range: range
            },
            {
                label: 'DD-MM-YYYY',
                kind: monaco.languages.CompletionItemKind.Constant,
                insertText: 'DD-MM-YYYY',
                detail: 'Day-Month-Year',
                documentation: 'Format: 04-01-2024',
                range: range
            },
            {
                label: 'MM/DD/YYYY',
                kind: monaco.languages.CompletionItemKind.Constant,
                insertText: 'MM/DD/YYYY',
                detail: 'US format',
                documentation: 'Format: 01/04/2024',
                range: range
            },
            {
                label: 'YYYYMMDD',
                kind: monaco.languages.CompletionItemKind.Constant,
                insertText: 'YYYYMMDD',
                detail: 'Compact date',
                documentation: 'Format: 20240104',
                range: range
            },
            {
                label: 'DD/MM/YYYY HH:mm:ss',
                kind: monaco.languages.CompletionItemKind.Constant,
                insertText: 'DD/MM/YYYY HH:mm:ss',
                detail: 'Date with time',
                documentation: 'Format: 04/01/2024 14:30:00',
                range: range
            }
        ];
    }

    /**
     * GitHub Issue #175: Get string modifier suggestions
     */
    function getStringModifierSuggestions(range) {
        return [
            {
                label: "ifblank:''",
                kind: monaco.languages.CompletionItemKind.Keyword,
                // (the caret between the quotes, ready for the text)
                insertText: "ifblank:'$1'",
                insertTextRules: (monaco.languages.CompletionItemInsertTextRule || {}).InsertAsSnippet,
                detail: 'What a blank becomes',
                documentation: "ifblank:'none' sends none for a blank value, or one of spaces only (notrim keeps spaces). The text goes in single quotes.",
                range: range
            },
            {
                label: 'opt',
                kind: monaco.languages.CompletionItemKind.Keyword,
                insertText: 'opt',
                detail: 'Optional - omit if empty',
                documentation: 'Omit this key entirely from the JSON if value is empty',
                range: range
            },
            {
                label: 'null',
                kind: monaco.languages.CompletionItemKind.Keyword,
                insertText: 'null',
                detail: 'Null if empty',
                documentation: 'Pass null value in JSON if value is empty',
                range: range
            },
            {
                label: '3',
                kind: monaco.languages.CompletionItemKind.Value,
                insertText: '3',
                detail: 'Exact length (3 chars)',
                documentation: 'Validate exactly 3 characters',
                range: range
            },
            {
                label: '3-50',
                kind: monaco.languages.CompletionItemKind.Value,
                insertText: '3-50',
                detail: 'Length range (3-50 chars)',
                documentation: 'Validate length between 3 and 50 characters',
                range: range
            },
            {
                label: '3-',
                kind: monaco.languages.CompletionItemKind.Value,
                insertText: '3-',
                detail: 'Min length (at least 3 chars)',
                documentation: 'Validate minimum length of 3 characters',
                range: range
            },
            {
                label: '-50',
                kind: monaco.languages.CompletionItemKind.Value,
                insertText: '-50',
                detail: 'Max length (at most 50 chars)',
                documentation: 'Validate maximum length of 50 characters',
                range: range
            },
            {
                label: 'upper',
                kind: monaco.languages.CompletionItemKind.Function,
                insertText: 'upper',
                detail: 'Convert to UPPERCASE',
                documentation: 'Transform value to uppercase letters',
                range: range
            },
            {
                label: 'lower',
                kind: monaco.languages.CompletionItemKind.Function,
                insertText: 'lower',
                detail: 'Convert to lowercase',
                documentation: 'Transform value to lowercase letters',
                range: range
            },
            {
                label: 'noTrim',
                kind: monaco.languages.CompletionItemKind.Function,
                insertText: 'noTrim',
                detail: 'Preserve whitespace',
                documentation: 'Keep leading/trailing spaces (default is to trim)',
                range: range
            },
            {
                label: 'asString',
                kind: monaco.languages.CompletionItemKind.Function,
                insertText: 'asString',
                detail: 'Output as JSON string',
                documentation: 'Force output as JSON string regardless of type. Already default for strings.',
                range: range
            }
        ];
    }

    /**
     * GitHub Issue #175: Get number modifier suggestions
     */
    function getNumberModifierSuggestions(range) {
        return [
            {
                label: 'opt',
                kind: monaco.languages.CompletionItemKind.Keyword,
                insertText: 'opt',
                detail: 'Optional - omit if empty',
                documentation: 'Omit this key entirely from the JSON if value is empty',
                range: range
            },
            {
                label: 'null',
                kind: monaco.languages.CompletionItemKind.Keyword,
                insertText: 'null',
                detail: 'Null if empty',
                documentation: 'Pass null value in JSON if value is empty',
                range: range
            },
            {
                label: '>0',
                kind: monaco.languages.CompletionItemKind.Value,
                insertText: '>0',
                detail: 'Greater than 0 (positive)',
                documentation: 'Validate that value is greater than 0',
                range: range
            },
            {
                label: '>=0',
                kind: monaco.languages.CompletionItemKind.Value,
                insertText: '>=0',
                detail: 'Greater or equal to 0 (non-negative)',
                documentation: 'Validate that value is 0 or more',
                range: range
            },
            {
                label: '<=100',
                kind: monaco.languages.CompletionItemKind.Value,
                insertText: '<=100',
                detail: 'Less or equal to 100',
                documentation: 'Validate that value is 100 or less',
                range: range
            },
            {
                label: 'int',
                kind: monaco.languages.CompletionItemKind.Function,
                insertText: 'int',
                detail: 'Integer validation',
                documentation: 'Validate that value is a whole number (no decimals)',
                range: range
            },
            {
                label: 'rnd(2)',
                kind: monaco.languages.CompletionItemKind.Function,
                insertText: 'rnd(2)',
                detail: 'Round to 2 decimals',
                documentation: 'Round the number to 2 decimal places',
                range: range
            },
            {
                label: 'floor',
                kind: monaco.languages.CompletionItemKind.Function,
                insertText: 'floor',
                detail: 'Round down',
                documentation: 'Round the number down to nearest integer',
                range: range
            },
            {
                label: 'ceil',
                kind: monaco.languages.CompletionItemKind.Function,
                insertText: 'ceil',
                detail: 'Round up',
                documentation: 'Round the number up to nearest integer',
                range: range
            },
            {
                label: 'asString',
                kind: monaco.languages.CompletionItemKind.Function,
                insertText: 'asString',
                detail: 'Output as JSON string',
                documentation: 'Force output as JSON string: {{Qty:number|asString}} outputs "1" instead of 1',
                range: range
            }
        ];
    }

    /**
     * GitHub Issue #175: Get date math modifier suggestions
     */
    function getDateMathSuggestions(range) {
        return [
            {
                label: 'opt',
                kind: monaco.languages.CompletionItemKind.Keyword,
                insertText: 'opt',
                detail: 'Optional - omit if empty',
                documentation: 'Omit this key entirely from the JSON if value is empty',
                range: range
            },
            {
                label: 'null',
                kind: monaco.languages.CompletionItemKind.Keyword,
                insertText: 'null',
                detail: 'Null if empty',
                documentation: 'Pass null value in JSON if value is empty',
                range: range
            },
            {
                label: '+1d',
                kind: monaco.languages.CompletionItemKind.Function,
                insertText: '+1d',
                detail: 'Add 1 day',
                documentation: 'Add 1 day to the date',
                range: range
            },
            {
                label: '+2d',
                kind: monaco.languages.CompletionItemKind.Function,
                insertText: '+2d',
                detail: 'Add 2 days',
                documentation: 'Add 2 days to the date',
                range: range
            },
            {
                label: '-1d',
                kind: monaco.languages.CompletionItemKind.Function,
                insertText: '-1d',
                detail: 'Subtract 1 day',
                documentation: 'Subtract 1 day from the date',
                range: range
            },
            {
                label: '+4h',
                kind: monaco.languages.CompletionItemKind.Function,
                insertText: '+4h',
                detail: 'Add 4 hours',
                documentation: 'Add 4 hours to the datetime',
                range: range
            },
            {
                label: '+30m',
                kind: monaco.languages.CompletionItemKind.Function,
                insertText: '+30m',
                detail: 'Add 30 minutes',
                documentation: 'Add 30 minutes to the datetime',
                range: range
            }
        ];
    }

    /**
     * GitHub Issue #185: Get boolean modifier suggestions
     */
    function getBooleanModifierSuggestions(range) {
        return [
            {
                label: 'opt',
                kind: monaco.languages.CompletionItemKind.Keyword,
                insertText: 'opt',
                detail: 'Optional - omit if empty',
                documentation: 'Omit this key entirely from the JSON if value is empty',
                range: range
            },
            {
                label: 'null',
                kind: monaco.languages.CompletionItemKind.Keyword,
                insertText: 'null',
                detail: 'Null if empty',
                documentation: 'Pass null value in JSON if value is empty',
                range: range
            },
            {
                label: 'asString',
                kind: monaco.languages.CompletionItemKind.Function,
                insertText: 'asString',
                detail: 'Output as JSON string',
                documentation: 'Force output as JSON string: {{Flag:boolean|asString}} outputs "true" instead of true',
                range: range
            }
        ];
    }

    /** Where `part` is in `text` as a whole word (`@ordered_qty` isn't found in `@ordered_qty2`); -1 when it isn't. */
    function wholeWordAt(text, part) {
        const escaped = String(part).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const m = new RegExp(escaped + '(?![\\w.])').exec(String(text));
        return m ? m.index : -1;
    }

    /**
     * The name typed so far after an `@` that names another variable, or null when the cursor isn't at one: in a step
     * (after a `|`), or in a check that compares with another variable, `{{picked:number <=@ordered}}` (no `|` yet).
     */
    function variableRefTyped(afterBraces) {
        const at = /@([\w.]*)$/.exec(afterBraces);
        if (!at) return null;
        const before = afterBraces.slice(0, at.index);
        return before.indexOf('|') >= 0 || /(?:<=|>=|<|>)\s*$/.test(before) ? at[1] : null;
    }

    // Expose module API
    window.TemplateCompletions = {
        // (where `@` offers the template's variables)
        variableRefTyped: variableRefTyped,
        wholeWordAt: wholeWordAt,
        // (the date formats offered, where A8's go, and which words read as a format)
        dateFormatChoices: dateFormatChoices,
        a8DateHere: a8DateHere,
        isDateFormatWord: isDateFormatWord,
        registerCompletionProvider: registerCompletionProvider,
        updateDecorations: updateTemplateVariableDecorations,
        validate: validateTemplateVariable,
        // (a placeholder inside a JSON string, after others in it too)
        insideQuotes: insideQuotes,
        // (braces that don't pair up)
        braceProblems: braceProblems,
        // #30: the old spellings in a body, and how each is written now (Quick Fix applies them)
        oldSpellings: oldSpellings,
        validateModifiers: validateModifiers,
        // (list / lookup's predictive text: tables, then columns, then modifiers)
        listSuggestions: getListSuggestions,
        // (a lookup past its table: its keys and the column it sends)
        lookupTyped: lookupTyped,
        lookupSuggestions: lookupSuggestions,
        templateFields: templateFields,
        // (endpoint.js: the host sent the tables, read again for the list)
        lookupTablesArrived: lookupTablesArrived,
        // (endpoint.js: the app's notes on the template's steps)
        stepNotesArrived: stepNotesArrived,
        VALID_TYPES: VALID_TYPES,
        VALID_A8_VARS: VALID_A8_VARS,
        VALID_SEQUENCE_MODIFIERS: VALID_SEQUENCE_MODIFIERS,
        VALID_DATE_FORMATS: VALID_DATE_FORMATS,
        // GitHub Issue #175: String and number modifiers
        VALID_STRING_MODIFIERS: VALID_STRING_MODIFIERS,
        VALID_NUMBER_MODIFIERS: VALID_NUMBER_MODIFIERS
    };

})();
