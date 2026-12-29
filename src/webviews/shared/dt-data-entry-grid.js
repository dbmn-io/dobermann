// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Data Transformer Module: Grid Data Entry
 * GitHub Issue #195: Extracted from data-transformer.js
 *
 * Run Batch's Validate step: the rows to run, in the design system's table (dbmn-table.js):
 * - Template variable extraction and parsing
 * - The grid's rows (csvState.gridDataModel), adding and deleting them
 * - Tab's copying a level at a time, Ctrl+D
 * - Paste (Excel/spreadsheet, CSV, pipes)
 * - Undo
 * - The checks (modifiers, required cells) and the errors filter
 * - Date/time input formatting
 */
(function () {
    'use strict';

    // Module-level references (set via init)
    let csvState = null;
    let getVscode = null;

    // =========================================================================
    // GitHub Issue #129: Grid Data Entry Functions
    // =========================================================================

    /** The one reader of a template's rules and the one verdict on a value (template-rules.js, the run's own: #29). */
    function rules() { return window.TemplateRules; }

    /**
     * A variable's rules (its chain: `3-50|upper|opt`, `list:uom:wms`, `>0|int`), read by the run's reader, in the
     * shape Validate's screen has always used: the flags, the lengths and limits for its headings, and `parsed` (the
     * run's own reading) for the verdict on each cell.
     *
     * @param {string} modifierString - The chain (formatModifier)
     * @param {string} dataType - The data type of the variable (list and lookup are read as text)
     */
    function parseModifiersForGrid(modifierString, dataType) {
        const result = {
            raw: modifierString,
            isOptional: false,      // opt - field can be empty
            isNullable: false,      // null - pass null if empty
            minLength: null,
            maxLength: null,
            exactLength: null,
            minValue: null,
            maxValue: null,
            minExclusive: false,
            maxExclusive: false,
            isInteger: false,
            roundTo: null,          // Number: round to N decimals (a step)
            toUpper: false,
            toLower: false,
            dateMath: null,         // Date: the shift (e.g. "+2d")
            ifBlank: null,          // what a blank becomes (ifblank:'x', or a step if:blank 'x'), so a blank is fine
            fillsBlank: false,      // a blank is filled, by a text or another field (if:blank @OlpnId): never required
            blankHint: '',          // what its empty cell says in Run's table: "Blank sends OlpnId"
            problem: null,          // the template written so it can't be used: every row says it
            lookups: [],            // what its list or lookup step offers (#30): { kind, table, from, to? } or { kind, values }
            hints: [],              // the rules, in words, for the heading
            parsed: null            // the run's reading (template-rules.js parseModifiers)
        };
        const type = dataType === 'integer' || dataType === 'int' ? 'number' : dataType;
        const chain = modifierString || '';
        const parsed = rules().extractModifiersFromFormat(chain, type || 'string').modifiers;
        // Its list or lookup step's valid values (#30: they are steps, worked out by the app; Validate's list for a cell, #32)
        const offer = rules().listOffer(parsed.steps);
        if (offer) {
            result.lookups.push(offer);
            result.listKind = offer.kind;
            result.hints.push(offer.values ? 'one of ' + offer.values.join(', ')
                : offer.to !== undefined ? 'a lookup in ' + offer.table + ': ' + offer.from + ' → ' + offer.to : 'a list from ' + offer.table + (offer.from ? "'s " + offer.from : ''));
        }
        result.parsed = parsed;
        // Its steps (worked out by the app: Validate asks it, row by row); calculated ({{FX:…}}) is set by its reading
        result.steps = parsed.steps || null;
        result.calculated = false;
        result.isOptional = parsed.emptyBehavior === 'opt';
        result.isNullable = parsed.emptyBehavior === 'null';
        result.noTrim = parsed.applyTrim === false;
        result.fillsBlank = !!parsed.fillsBlank;
        result.blankHint = rules().blankHint(parsed);
        if (parsed.ifBlank !== undefined) {
            result.ifBlank = parsed.ifBlank;
            result.hints.push("a blank becomes '" + parsed.ifBlank + "'");
        }
        // A rule written so it can't be used stops every row, as at the run (an unquoted ifblank, a broken list, a word
        // that is no function or rule: James 2026-12-01, "I don't want silent errors")
        if (parsed.errors.length) result.problem = parsed.errors[0];
        const unitNames = { d: 'days', w: 'weeks', M: 'months', y: 'years', h: 'hours', m: 'minutes' };
        (parsed.modifiers || []).forEach(mod => {
            if (mod.kind === 'string') {
                if (mod.type === 'upper') result.toUpper = true;
                else if (mod.type === 'lower') result.toLower = true;
                else if (mod.type === 'exactLength') {
                    result.exactLength = mod.length; result.minLength = mod.length; result.maxLength = mod.length;
                    result.hints.push(`exactly ${mod.length} chars`);
                } else if (mod.type === 'lengthRange') {
                    result.minLength = mod.min; result.maxLength = mod.max;
                    result.hints.push(`${mod.min}-${mod.max} chars`);
                } else if (mod.type === 'minLength') {
                    result.minLength = mod.min; result.hints.push(`min ${mod.min} chars`);
                } else if (mod.type === 'maxLength') {
                    result.maxLength = mod.max; result.hints.push(`max ${mod.max} chars`);
                }
            } else if (mod.kind === 'number') {
                if (mod.type === 'integer') { result.isInteger = true; result.hints.push('integer'); }
                else if (mod.type === 'round') result.roundTo = mod.decimals;
                else if (mod.type === 'greaterOrEqual') { result.minValue = mod.value; result.minExclusive = false; result.hints.push(`≥${mod.value}`); }
                else if (mod.type === 'greaterThan') { result.minValue = mod.value; result.minExclusive = true; result.hints.push(`>${mod.value}`); }
                else if (mod.type === 'lessOrEqual') { result.maxValue = mod.value; result.maxExclusive = false; result.hints.push(`≤${mod.value}`); }
                else if (mod.type === 'lessThan') { result.maxValue = mod.value; result.maxExclusive = true; result.hints.push(`<${mod.value}`); }
            } else if (mod.kind === 'dateMath') {
                result.dateMath = (mod.amount >= 0 ? '+' : '') + mod.amount + mod.unit;
                result.hints.push(`${mod.amount >= 0 ? '+' : ''}${mod.amount} ${unitNames[mod.unit] || mod.unit}`);
            } else if (mod.kind === 'step') {
                const round = /^round:\s*(\d+)$/i.exec(mod.text || '');
                if (round) result.roundTo = Number(round[1]);
                const filled = /^if:\s*blank\s+'([^']*)'\s*$/i.exec(mod.text || '');
                if (filled) {
                    result.ifBlank = filled[1];
                    result.hints.push("a blank becomes '" + result.ifBlank + "'");
                }
            }
        });
        return result;
    }

    /**
     * The content inside {{ }}, read by the run's reader (template-rules.js readContent): old and new spellings
     * (#30) give the same type and chain.
     *
     * @param {string} content - Content inside {{ }} (e.g., "Name:string 3..50 | upper", "Name:string|3-50|upper")
     * @returns {Object} { varName, dataType (list and lookup as written), formatModifier, modifierString (the chain) }
     */
    function parseTemplateVariableContent(content) {
        const read = rules().readContent(content);
        return {
            varName: read.name,
            dataType: read.hasExplicitType && !read.badType ? read.type : 'string',
            formatModifier: '',
            modifierString: read.chain || '',
            problem: read.error && !read.badType ? read.error : null,
            refs: read.refs || [],
            fx: !!read.fx
        };
    }

    /**
     * Extract template variables from endpoint configuration
     * Parses body, URL path, headers, and query params for {{VARIABLE}} patterns
     * Also handles inferred variables like {{}} where name comes from JSON key
     * Variables are returned in order of appearance in the template
     */
    function extractTemplateVariablesFromEndpoint(endpoint) {
        if (!endpoint) return [];

        const variables = new Map(); // Use Map to dedupe by name and maintain order

        // GitHub Issue #129, #137: Extract ALL variables from body in DOCUMENT ORDER
        // Single pass approach to maintain the exact order variables appear in the template
        // This is critical for grouping functionality
        // (Run's table: a parameter or header switched off is not sent, so it asks for nothing)
        const isOff = value => runTable() && !!value && typeof value === 'object' && value.enabled === false;

        const extractAllFromBody = (jsonStr) => {
            if (!jsonStr || typeof jsonStr !== 'string') return;

            // Helper: Find the JSON key that precedes this position
            // Used for inferring variable names from {{}} or {{:type}}
            const findPrecedingJsonKey = (str, position) => {
                // Look backwards from position to find "key": pattern
                const before = str.substring(0, position);
                // Match the last "key": before this position, allowing for whitespace and the opening quote
                const keyMatch = before.match(/"([^"]+)"\s*:\s*"?[^"]*$/);
                return keyMatch ? keyMatch[1] : null;
            };

            // SINGLE PASS: Find ALL {{...}} patterns in document order
            const varRegex = /\{\{([^}]*)\}\}/g;
            let match;
            const depthAt = arrayDepthReader(jsonStr);

            while ((match = varRegex.exec(jsonStr)) !== null) {
                const content = match[1].trim();
                const position = match.index;
                const arrays = depthAt(position);
                const depth = arrays.length;

                // Skip A8 special variables EARLY (before splitting on :)
                // e.g., {{A8:SEQUENCE}} - content is "A8:SEQUENCE"
                if (content.toUpperCase().startsWith('A8:')) continue;

                // GitHub Issue #165: Skip ENV variables - they come from environment, not user input
                // e.g., {{ENV:myVar}} - content is "ENV:myVar"
                if (content.toUpperCase().startsWith('ENV:')) continue;

                let varName, dataType, modifierString = '', problem = null, refs = [], fx = false;

                if (!content || content.startsWith(':')) {
                    // Inferred: {{}} or {{:type}} or {{:type|modifiers}} - need to find key name
                    const keyName = findPrecedingJsonKey(jsonStr, position);
                    if (!keyName) continue; // Can't infer without a key

                    varName = keyName;
                    if (content.startsWith(':')) {
                        // GitHub Issue #175: Parse type and modifiers
                        const parsed = parseTemplateVariableContent(keyName + content);
                        dataType = parsed.dataType;
                        modifierString = parsed.modifierString;
                        problem = parsed.problem;
                        refs = parsed.refs;
                    } else {
                        dataType = 'string';
                    }
                } else {
                    // Explicit: {{VAR}} or {{VAR:type}} or {{VAR:type|modifiers}}
                    // GitHub Issue #175: Parse type and modifiers
                    const parsed = parseTemplateVariableContent(content);
                    varName = parsed.varName;
                    dataType = parsed.dataType;
                    modifierString = parsed.modifierString;
                    problem = parsed.problem;
                    refs = parsed.refs;
                    fx = parsed.fx;
                }

                // GitHub Issue #175: Parse modifiers (a variable written so it can't be used: every row says so)
                const modifiers = parseModifiersForGrid(modifierString, dataType);
                if (problem && !modifiers.problem) modifiers.problem = problem;
                // ({{FX:…}}: a calculated value, James 2026-12-01)
                modifiers.calculated = fx;

                // Add to map (maintains insertion order, dedupes by name)
                if (varName && !variables.has(varName)) {
                    variables.set(varName, {
                        name: varName,
                        dataType: dataType,
                        source: 'body',
                        modifierString: modifierString,
                        modifiers: modifiers,
                        refs: refs,
                        depth: depth,
                        arrays: arrays
                    });
                }
            }
        };

        // Helper to extract from non-JSON strings (URL path, headers, etc.)
        const extractFrom = (str, source) => {
            if (!str || typeof str !== 'string') return;
            const variableRegex = /\{\{([^}]+)\}\}/g;
            let match;
            while ((match = variableRegex.exec(str)) !== null) {
                const content = match[1].trim();
                if (!content) continue;

                // Skip A8 special variables EARLY (before splitting on :)
                if (content.toUpperCase().startsWith('A8:')) continue;

                // GitHub Issue #165: Skip ENV variables - they come from environment
                if (content.toUpperCase().startsWith('ENV:')) continue;

                // GitHub Issue #175: Parse type and modifiers
                const parsed = parseTemplateVariableContent(content);
                const modifiers = parseModifiersForGrid(parsed.modifierString, parsed.dataType);
                if (parsed.problem && !modifiers.problem) modifiers.problem = parsed.problem;
                modifiers.calculated = parsed.fx;

                if (parsed.varName && !variables.has(parsed.varName)) {
                    variables.set(parsed.varName, {
                        name: parsed.varName,
                        dataType: parsed.dataType,
                        source: source,
                        modifierString: parsed.modifierString,
                        modifiers: modifiers
                    });
                }
            }
        };

        // Extract from body first (main source, maintains order)
        if (endpoint.body) {
            extractAllFromBody(endpoint.body);
        }

        // Extract from URL path
        if (endpoint.path) {
            extractFrom(endpoint.path, 'path');
        }

        // Extract from headers
        if (endpoint.headers) {
            Object.values(endpoint.headers).filter(value => !isOff(value)).forEach(value => {
                if (typeof value === 'string') {
                    extractFrom(value, 'header');
                } else if (value && typeof value.value === 'string') {
                    extractFrom(value.value, 'header');
                }
            });
        }

        // Extract from query params
        if (endpoint.queryParams) {
            Object.values(endpoint.queryParams).filter(value => !isOff(value)).forEach(value => {
                if (typeof value === 'string') {
                    extractFrom(value, 'queryParam');
                } else if (value && typeof value.value === 'string') {
                    extractFrom(value.value, 'queryParam');
                }
            });
        }

        // #30: the inputs the template's steps declare (bare names, worked out by the app: endpointConfigLoaded's
        // `inputs`): a column each, checked by its type; never sent on their own
        const inputs = (typeof window !== 'undefined' && Array.isArray(window.currentTemplateInputs)) ? window.currentTemplateInputs : [];
        inputs.forEach(input => {
            if (!input || !input.name || variables.has(input.name)) return;
            const modifiers = parseModifiersForGrid('', input.type || 'string');
            modifiers.calculated = false;
            variables.set(input.name, { name: input.name, dataType: input.type || 'string', source: 'input', input: true, modifierString: '', modifiers: modifiers });
        });

        return Array.from(variables.values());
    }

    /**
     * How many arrays hold a place in a body: read along once, in order (each place after the last). Strings and
     * // comments are passed over, so a bracket in a value or a note does not count.
     */
    function arrayDepthReader(text) {
        let at = 0, inString = false;
        const arrays = [];   // the keys of the arrays open here, outermost first ('' for one with no key)
        return position => {
            for (; at < position && at < text.length; at++) {
                const c = text[at];
                if (inString) {
                    if (c === '\\') at++;
                    else if (c === '"') inString = false;
                    continue;
                }
                if (c === '"') inString = true;
                else if (c === '/' && text[at + 1] === '/') { const nl = text.indexOf('\n', at); at = nl < 0 ? text.length : nl; }
                else if (c === '[') { const key = /"([^"]+)"\s*:\s*$/.exec(text.slice(Math.max(0, at - 200), at)); arrays.push(key ? key[1] : ''); }
                else if (c === ']') arrays.pop();
            }
            return arrays.slice();
        };
    }

    /**
     * Which columns are at which level of the body's arrays (GitHub Issue #146): L1 outside every array, L2 inside one,
     * L3 inside two, L4 three or more. A placeholder's level is where it sits, however deep in objects
     * (`nested[].parameters.pick_order_id` is L2: James's pick confirmation, 2026-12-18). Null when the variables are
     * all outside arrays.
     * Returns { l1Fields, l2Fields, l3Fields, l4Fields }: column indexes (0-based, the variables' own).
     */
    function analyzeGridNestingLevels(endpoint, variables) {
        if (!endpoint || !variables || variables.length === 0) return null;
        const levels = [[], [], [], []];
        variables.forEach((v, index) => {
            if (typeof v.depth === 'number') levels[Math.min(v.depth, 3)].push(index);
        });
        // (as before: a body with no arrays has no levels; one with them copies a level at a time, all its fields in one)
        if (levels.slice(1).every(l => l.length === 0)) return null;
        return { l1Fields: levels[0], l2Fields: levels[1], l3Fields: levels[2], l4Fields: levels[3] };
    }

    // =========================================================================
    // Validate's grid: the rows to run, in the design system's table (<dbmn-table editable>)
    // =========================================================================
    //
    // The rows are csvState.gridDataModel: an array of strings per row, a value per template
    // variable in the variables' order. The table shows them (all of them, or only the rows to
    // fix) and edits them in place: a column's id is its variable's place ("0", "1", …), so a
    // row's value for a column is row[id]. Everything else here works on the rows, never on the
    // drawing: the checks, the rows to fix, undo, paste, adding and deleting rows.

    const ROW_NUMBER = '#';        // the row number column's id
    const STATUS = '__status';     // Validate's Status column's id (slice 5)
    let rowPlaces = new Map();     // a row (its array) → its place in gridDataModel

    /** The table, once its script has made it one (a test page may load the grid without it). */
    function gridTable() {
        const table = document.getElementById('validateGrid');
        return table && typeof table.write === 'function' ? table : null;
    }
    function gridVariables() { return csvState.gridTemplateVariables || []; }
    /* ---------- A column with functions: the file's value (In) beside the value sent (Out) ----------
     * Dobermann issue 18 (James, 2026-11-26: "a heading column, which is the column name that we've mapped. And then under
     * that, we have two columns, the in and out underneath… the same as what we've done from compare"). In is the file's
     * value for the row as it was loaded (csvState.inputOriginals, kept at Next to Validate): shown, never edited, never
     * part of what the grid hands on. A row typed or pasted in here has no file value: its In is empty. */
    const IN = 'in:';
    function isInColumn(id) { return typeof id === 'string' && id.indexOf(IN) === 0; }
    /** Each loaded row's place in the file, for its In (a row added here has none). */
    let fileRowOf = new WeakMap();
    function fileValues(v) {
        // (a calculated column shows Out only: #18)
        if (isCalculatedVar(v)) return null;
        const kept = csvState.inputOriginals && v ? csvState.inputOriginals[v.name] : null;
        return Array.isArray(kept) ? kept : null;
    }
    function inValue(v, row) {
        const kept = fileValues(v);
        const at = fileRowOf.get(row);
        const value = kept && at !== undefined ? kept[at] : '';
        return value === null || value === undefined ? '' : String(value);
    }
    /**
     * For the run (input-in-out.js): each column with functions' In, by variable, one for every row the grid hands on
     * (the same rows, in the same order, as getGridDataAsCSV). null when no column has functions.
     */
    function fileValuesForRun() {
        const vars = gridVariables().filter(v => fileValues(v));
        if (!vars.length) return null;
        const rows = modelRows().filter(row => row.some(cell => cell !== '' && cell !== null));
        const kept = {};
        vars.forEach(v => { kept[v.name] = rows.map(row => inValue(v, row)); });
        return kept;
    }
    function isBooleanVar(v) { return !!v && (v.dataType === 'boolean' || v.dataType === 'bool'); }
    /** A calculated value (#30, `{{FX:name:type | @x | …}}`): worked out from its inputs, read-only, never Required. */
    function isCalculatedVar(v) { return !!(v && v.modifiers && v.modifiers.calculated); }
    function isNumberVar(v) { return !!v && (v.dataType === 'number' || v.dataType === 'integer' || v.dataType === 'int'); }
    function isOptionalVar(v) { return !!(v && v.modifiers && (v.modifiers.isOptional || v.modifiers.isNullable || v.modifiers.fillsBlank)); }
    function modelRows() {
        if (!Array.isArray(csvState.gridDataModel)) csvState.gridDataModel = [];
        return csvState.gridDataModel;
    }
    // (a typed row's yes/no starts unticked, and holds what that shows, false: a blank one the run refuses, #29)
    function blankRow() { return gridVariables().map(v => (isBooleanVar(v) ? 'false' : '')); }
    /** Run's page (run-batch/run-table.js): the grid is where its rows are typed. */
    function runTable() { return !!(window.RunTable && window.RunTable.on()); }
    /** Run's table ends in an empty row, always one: typed in, another follows. Never sent, counted or deleted. */
    function keepEmptyRow() {
        if (!runTable() || !gridVariables().length) return;
        const rows = modelRows();
        const empty = at => at >= 0 && !rowHasValue(rows[at]);
        while (empty(rows.length - 1) && (empty(rows.length - 2) || (rows.length === 2 && asOpened(rows[0])))) rows.pop();
        if (!empty(rows.length - 1) && !(rows.length === 1 && asOpened(rows[0]))) rows.push(blankRow());
    }
    /* Run's first row may open with values in it (the environment's, or now in a date). Until it is changed or executed it
     * is the one row to type in: New, not checked, no empty one after it (James, 2026-12-24: "There should only be one
     * record visible and it should be new"). Kept as its values, so Ctrl+Z back to them is that row again. */
    let openedAs = null;
    function asOpened(row) { return openedAs !== null && row === modelRows()[0] && JSON.stringify(row) === openedAs; }
    function isEmptyLast(place) { return runTable() && place === modelRows().length - 1 && !rowHasValue(modelRows()[place]); }
    /** The rows there are, without Run's empty last one. */
    function rowTotal() { const n = modelRows().length; return n && isEmptyLast(n - 1) ? n - 1 : n; }
    function filledRows() { return modelRows().filter(row => rowHasValue(row)); }
    function filledRowCount() { return filledRows().length; }
    /** Run with nothing typed: fine when no column has to be filled in (it sends one request without them). */
    function runsBlank() {
        const vars = gridVariables();
        return runTable() && vars.length > 0 && vars.every(v => isOptionalVar(v) || isBooleanVar(v) || isCalculatedVar(v)) && !filledRowCount();
    }
    /**
     * A date or time with no earlier value starts at now, as the values window's did: a day and a time by this computer's
     * clock; a datetime by the environment's (what the table shows is what is sent, as on Validate), `iso` in UTC.
     */
    function nowFor(v, timezone) {
        const clock = timeZone => new Date().toLocaleString('sv-SE', timeZone ? { timeZone } : {});   // 2026-12-24 09:30:00
        if (v.dataType === 'date') return clock().slice(0, 10);
        if (v.dataType === 'time') return clock().slice(11);
        if (v.dataType === 'datetime' || v.dataType === 'timestamp') return clock(/(^|\|)\s*iso\s*(\||$)/i.test(v.modifierString || '') ? 'UTC' : timezone).replace(' ', 'T');
        return '';
    }
    /** Run's table as it opens: its first row's values by name (null: the rows stay), its columns drawn again. */
    function showRunRows(values, timezone) {
        if (values) csvState.gridDataModel = [gridVariables().map(v => caseFor(v, String(values[v.name] ?? (isBooleanVar(v) ? 'false' : nowFor(v, timezone)))))];
        if (values) openedAs = rowHasValue(modelRows()[0]) ? JSON.stringify(modelRows()[0]) : null;
        const table = gridTable();
        if (table) showColumns(table, gridVariables());
        showGridRows();
        updateDataSourceFromGrid();
    }
    /** Run's recent records into the table, by field name: after the rows there (`keep`), or in their place. One Ctrl+Z. */
    function loadRunRows(records, keep) {
        const vars = gridVariables();
        saveGridStateForUndo();
        const before = keep ? filledRows() : [];
        openedAs = null;
        csvState.gridDataModel = before.concat(records.map(r => vars.map(v => caseFor(v, String(r[v.name] ?? (isBooleanVar(v) ? 'false' : ''))))));
        afterGridChange();
        selectGridCell(before.length, firstTypedColumn());
    }
    /**
     * A run's rows in words: `headings`, each different set of values outside the body's lists, and `lines`, each row's
     * others. With no lists in the body, a row's first two values are its heading and the rest its line.
     */
    function describeRows(records) {
        const vars = gridVariables();
        const info = csvState.gridNestingInfo;
        const top = info && info.l1Fields.length ? info.l1Fields : vars.map((_, i) => i).filter(i => (records[0] || {})[vars[i].name]).slice(0, 2);
        const said = (record, cols) => cols.map(i => record[vars[i].name]).filter(Boolean).join(' · ');
        const rest = vars.map((_, i) => i).filter(i => !top.includes(i));
        return { headings: [...new Set(records.map(r => said(r, top)).filter(Boolean))], lines: records.map(r => said(r, rest)).filter(Boolean) };
    }
    /** A field's cell in the first row opened, its earlier values listed under it. */
    function offerIn(name) {
        const col = gridVariables().findIndex(v => v.name === name);
        const table = gridTable();
        if (!table || col < 0) return;
        selectGridCell(0, col);
        table.edit({ list: true });
    }
    function firstTypedColumn() { return Math.max(0, gridVariables().findIndex(v => !isCalculatedVar(v) && !isBooleanVar(v))); }
    /** The first cell held: ready to type in, or to paste over. */
    function holdFirstCell() { selectGridCell(0, firstTypedColumn()); }
    /** The rows shown that a value can be given to: not Run's empty last one, which would become a row. */
    function shownRows(table) { return table.shown.filter(row => !isEmptyLast(placeOf(row))); }

    function placeRows() {
        rowPlaces = new Map();
        modelRows().forEach((row, i) => rowPlaces.set(row, i));
    }
    function placeOf(row) {
        const at = rowPlaces.get(row);
        return at === undefined ? modelRows().indexOf(row) : at;
    }
    /** A value as its column keeps it: upper or lower case when the template says so. */
    function caseFor(v, value) {
        const mods = (v && v.modifiers) || {};
        if (mods.toUpper) return value.toUpperCase();
        if (mods.toLower) return value.toLowerCase();
        return value;
    }
    /** After the table has done what it is doing (a key it handed over, an edit it is writing). */
    function later(fn) { Promise.resolve().then(fn); }

    /**
     * Validate's grid: a column per template variable (A8 and ENV variables are worked out, not
     * typed), the row number first. Starts with one empty row to type into.
     * GitHub Issue #129 (the first grid), on the shared table since 2026-11-20.
     */
    function initializeDataEntryGrid(endpoint) {
        // `lu`: the lookup tables asked for again as Validate opens (an edit made since counts)
        try { const vs = getVscode && getVscode(); if (vs) vs.postMessage({ type: 'requestTemplateLookups' }); } catch { /* none */ }
        const container = document.getElementById('csvGridEntry');
        if (!container) {
            console.warn('[Grid] Container #csvGridEntry not found - modal may not be open yet');
            return;
        }

        // GitHub Issue #137, #165: A8 and ENV variables are calculated or come from the environment
        const variables = extractTemplateVariablesFromEndpoint(endpoint).filter(v => {
            const name = (v.name || '').toUpperCase();
            return !name.startsWith('A8:') && !name.startsWith('ENV:');
        });
        csvState.gridTemplateVariables = variables;
        // Which variables sit at which level of the body's arrays: Tab copies a level at a time
        csvState.gridNestingInfo = analyzeGridNestingLevels(endpoint, variables);

        if (variables.length === 0) {
            container.innerHTML = '<p class="grid-no-variables">No template variables found in endpoint configuration. Add variables like {{ITEM_ID}} to the request body.</p>';
            return;
        }

        container.innerHTML = '';
        const table = document.createElement('dbmn-table');
        table.id = 'validateGrid';
        table.className = 'validate-grid';
        table.setAttribute('editable', '');
        table.setAttribute('locked', '');
        table.setAttribute('label', 'Rows to run');
        // (# and Status stay in view as the columns scroll sideways: James, 2026-11-30)
        table.setAttribute('sticky-pins', '');
        container.appendChild(table);
        showColumns(table, variables);
        table.emptyText = () => 'No rows. Add one below.';
        table.onCellKey = handleGridKey;
        if (runTable()) table.isEmptyLast = row => isEmptyLast(modelRows().lastIndexOf(row));
        table.addEventListener('dbmn-table-edit', handleGridEdit);
        table.addEventListener('dbmn-table-held', onGridHeld);
        table.settle = stepsSettle;
        table.addEventListener('dbmn-table-pick', onGridPick);
        // (¶ turned on by the table itself, for a `blank` search that found cells only looking empty: #30)
        table.addEventListener('dbmn-table-special', updateGridTools);
        // (capture: before the table's own right-click, and on the open box, which the table leaves to the browser)
        table.addEventListener('contextmenu', handleGridMenu, true);
        // (slice 5: a column's count, Status's filter: the table's own count and filter menu)
        table.addEventListener('dbmn-table-count', onGridCount);
        table.addEventListener('dbmn-table-filter', onGridFilter);
        table.addEventListener('dbmn-table-paste', event => {
            event.preventDefault();
            const held = table.held;
            // (onto a column's In: into its Out, the one that is edited)
            if (held) pasteIntoGrid(event.detail.text, placeOf(held.row), held.id === ROW_NUMBER ? 0 : Number(isInColumn(held.id) ? held.id.slice(IN.length) : held.id));
        });
        // Ctrl+Z is the grid's history (row deletes and pastes too), not the table's own
        table.addEventListener('dbmn-table-undo', event => {
            event.preventDefault();
            if (!event.detail.redo) undoGridChange();
        });

        // (no "+ Add Row" button: Tab past the last cell adds a row, and so does a paste. James, 2026-12-21: "you just
        //  press tab and it creates a new row, why do we need the add button at all?")

        // Ctrl+Z with nothing in the grid held (a delete just took the row it was on)
        if (!csvState.gridUndoWired) {
            document.addEventListener('keydown', handleGridUndo);
            csvState.gridUndoWired = true;
        }

        csvState.gridUndoStack = [];
        csvState.gridDataModel = [blankRow()];
        csvState.gridRowsLoaded = false;   // (typed: every row stays in view; see setIssueRows)
        csvState.gridValidationErrors = new Map();
        csvState.gridBlankCells = null;
        csvState.gridErrorRows = null;
        csvState.gridErrorFilterActive = false;
        csvState.gridStatusFilter = null;
        csvState.gridColFilter = new Set();
        csvState.gridInvalidColsOnly = false;
        csvState.gridInitialized = true;
        csvState.dataEntryGrid = { table };
        showGridRows();
        updateDataSourceFromGrid();

        // GitHub Issue #163: Initialize tab indicators
        if (window.CSVHandler && window.CSVHandler.updateTabDataIndicators) {
            window.CSVHandler.updateTabDataIndicators();
        }
    }

    /**
     * The table given its columns, and how the search reads an In column (the file's value, kept beside the
     * rows): without it `@quantityOnHand` and `@quantityOnHand.in` find nothing there (#34).
     */
    function showColumns(table, variables) {
        const columns = gridColumns(variables);
        table.searchFields = columns.filter(c => typeof c.get === 'function').map(c => ({ id: c.id, name: c.name, get: c.get }));
        table.columns = columns;
    }

    /** The heading over a level's columns: the arrays it is in, as the template names them (`nested › nested`). */
    function levelGroup(level) {
        const vars = gridVariables();
        const first = nestingLevels(csvState.gridNestingInfo)[level - 1].map(col => vars[col]).find(v => v && v.arrays);
        const name = first ? first.arrays.map(k => k || '[ ]').join(' › ') : `Level ${level}`;
        const n = Math.min(level, 4);
        return { id: `level:${level}`, name, head: th => { th.classList.add('grid-level-head', `grid-level-${n}`); th.title = `In each item of ${name}`; } };
    }

    /** A column's level in the body's arrays (1: outside them all), or 0 with no levels. */
    function levelOf(col) {
        const info = csvState.gridNestingInfo;
        // (only where there is more than one level: all one colour says nothing)
        if (!info || nestingLevels(info).filter(l => l.length > 0).length < 2) return 0;
        const at = nestingLevels(info).findIndex(l => l.indexOf(col) >= 0);
        return at < 0 ? 0 : at + 1;
    }

    /** The table's columns: the row number (a bin on hover deletes the row), then a column per variable. */
    function gridColumns(variables) {
        const number = {
            id: ROW_NUMBER, name: '#', pinned: true, sortable: false, removable: false, editable: false,
            className: 'grid-row-num',
            render: (value, row) => rowNumberCell(row)
        };
        // Slice 5 (#470, Validate in Results' style): a row's Status first, filtered as Results' is; each column with
        // something to fix counts its rows on its heading; Invalid only leaves out the columns with nothing to fix
        const counts = columnIssueCounts();
        const status = {
            id: STATUS, name: 'Status', pinned: true, sortable: false, removable: false, editable: false,
            className: 'grid-status-cell', wrap: true, width: statusWidth(),
            render: (value, row) => statusNode(placeOf(row)),
            filter: statusFilter()
        };
        // (Invalid only with nothing left to fix: every column, never none)
        const anyToFix = Object.keys(counts).some(k => counts[k] > 0);
        const shown = variables.map((v, col) => col).filter(col => !csvState.gridInvalidColsOnly || !anyToFix || counts[col] > 0);
        return [number, status].concat(shown.map(col => [variables[col], col]).map(([v, col]) => {
            const mods = v.modifiers || {};
            const level = levelOf(col);
            const column = {
                id: String(col),
                name: v.name,
                // (room to type before there is anything in it: a true/false needs less. James, 2026-12-18: "try 120")
                // (a lookup's: room for its value and the "1 of 3" button on it)
                // (Run's: room for what its empty cell says, "Blank sends OlpnId", about 7px a letter and the cell's padding)
                minWidth: isBooleanVar(v) ? 80 : (v.modifiers && v.modifiers.lookups && v.modifiers.lookups.length) ? 190
                    : Math.max(120, runTable() && v.modifiers && v.modifiers.blankHint ? Math.ceil(v.modifiers.blankHint.length * 7.2) + 20 : 0),
                // (a body of arrays: each level's columns under one heading, the array's name, each column's heading on
                //  the level's colour, as Query's results under a field. James 2026-12-18: "should follow this")
                // (searched by its own name: `@reason`, never `@nested › nested.reason`)
                ...(level > 1 ? { className: `grid-level grid-level-${Math.min(level, 4)}`, group: levelGroup(level), search: [{ id: String(col), name: v.name }] } : {}),
                // GitHub Issue #175: the rules on its heading's hover (dotted underline), ○ when optional
                head: th => {
                    if (mods.hints && mods.hints.length) {
                        th.classList.add('grid-header-has-validation');
                        th.title = `${v.name}: ${mods.hints.join(', ')}`;
                    }
                    // list / lookup: its valid values on the heading's hover (James, 2026-11-23: "a dotted
                    // underline in the heading. And it would show a list of valid values")
                    if (mods.lookups && mods.lookups.length) {
                        const valid = validValues(mods.lookups[0]);
                        if (mods.lookups[0].filled) {
                            th.classList.add('grid-header-has-validation');
                            th.title = `${v.name}: filled from ${mods.lookups[0].table} by ${(mods.lookups[0].keys || []).join(' and ')}.\nWith more than one match, the first is used: the cell's button picks another`;
                            return optionalMark(th, v);
                        }
                        th.classList.add('grid-header-has-validation');
                        const lu = mods.lookups[0];
                        // (the table's own names when it's there: UOM, TMS → WMS; else as the template wrote them)
                        const t = lookupTables.filter(x => String(x.name).trim().toLowerCase() === String(lu.table).trim().toLowerCase())[0];
                        const col = ref => { const c = t && ref && window.LookupValue ? window.LookupValue.lookupColumn(t, ref) : null; return c ? c.name : ref; };
                        const tableName = t ? t.name : lu.table;
                        const what = lu.values ? 'a list of its own'
                            : (lu.kind || (lu.to !== undefined ? 'lookup' : 'list')) === 'lookup'
                            ? `a lookup in ${tableName}: ${col(lu.from)} → ${col(lu.to)}` : `a list from ${tableName}${lu.from ? `'s ${col(lu.from)}` : ''}`;
                        th.title = `${v.name}: ${what}. One of ${valid.slice(0, 30).join(', ')}${valid.length > 30 ? `… and ${valid.length - 30} more` : ''}${valid.length ? '' : '(no values yet)'}\nClick a cell to pick one; typing filters them`;
                    }
                    optionalMark(th, v);
                },
                cell: (td, value, row) => markCell(td, col, row),
                count: columnCount(col, counts)
            };
            if (isCalculatedVar(v)) {
                // #30: worked out from its inputs, so read-only (Tab passes it by); its formula in the heading; blank until
                // its inputs have values; worked out again when they change
                column.editable = false;
                column.className = ['grid-calculated', column.className].filter(Boolean).join(' ');
                column.render = (value, row) => calculatedValue(v, row);
                const head = column.head;
                column.head = th => {
                    head(th);
                    th.classList.add('grid-header-has-validation');
                    th.title = `${v.name} = ${mods.steps}\nWorked out from ${(v.refs || []).map(r => '@' + r).join(', ') || 'its inputs'}: not edited here`;
                };
            } else if (mods.lookups && mods.lookups.length) {
                // The values it may take, offered in the cell's box and filtered as it's typed
                // (one filled from other fields: its matches on the row, as its button lists them)
                column.editor = { options: row => (mods.lookups[0].filled ? (choiceOf(v, row) || { options: [] }).options : validValues(mods.lookups[0])) };
            } else if (isBooleanVar(v)) {
                column.editor = { type: 'checkbox' };
                column.render = (value, row) => checkboxFor(row, col);
            } else if (v.dataType === 'date') {
                column.editor = { type: 'date', value: formatValueForDateInput };
            } else if (v.dataType === 'datetime' || v.dataType === 'timestamp') {
                column.editor = { type: 'datetime-local', step: 1, value: formatValueForDatetimeInput };
            } else if (v.dataType === 'time') {
                column.editor = { type: 'time', step: 1, value: formatValueForTimeInput };
            } else if (runTable()) {
                // Run's table: what the name was given before, in any endpoint, to pick from or type past
                column.editor = { options: () => window.RunTable.offeredFor(v.name), anyValue: true };
            }
            if (!isCalculatedVar(v)) filledByTemplate(column, v, col);
            const kept = fileValues(v);
            if (!kept) return column;
            // Its name over In and Out, as a compared column's over its results
            const group = {
                id: `io:${col}`, name: v.name,
                head: th => {
                    th.classList.add('grid-io-head');
                    const fx = document.createElement('span');
                    fx.className = 'grid-io-fx';
                    fx.title = 'This column has functions: In is the value in the file, Out is the value sent';
                    if (window.Icons && window.Icons.icon) fx.innerHTML = window.Icons.icon('square-function'); else fx.textContent = 'fx';
                    (th.querySelector('.column-name') || th).appendChild(fx);
                }
            };
            column.name = 'Out';
            column.group = group;
            delete column.search;   // (Out answers to its variable's name: @qty, @qty.out)
            const file = {
                // (In and Out are drawn alike: James, 2026-11-26, "There's no need to format it differently")
                id: IN + col, name: 'In', group, editable: false, removable: false,
                render: (value, row) => inValue(v, row),
                // (its value is not in the row: the search is told how to read it, showColumns)
                get: row => inValue(v, row),
                head: th => { th.title = `${v.name} as it is in the file. Not sent, and not edited here`; }
            };
            return [file, column];
        }).reduce((all, c) => all.concat(c), []));
    }

    /** ○ on an optional column's heading. */
    function optionalMark(th, v) {
        if (!isOptionalVar(v)) return;
        const opt = document.createElement('span');
        opt.className = 'grid-header-optional-indicator';
        opt.textContent = '○';
        opt.title = 'optional';
        const name = th.querySelector('.column-name');
        if (name) name.after(opt); else th.append(opt);
    }

    function rowNumberCell(row) {
        const place = placeOf(row);
        const wrap = document.createElement('span');
        wrap.className = 'row-num-cell';
        const num = document.createElement('span');
        num.className = 'row-num';
        num.textContent = String(place + 1);
        if (isEmptyLast(place)) { wrap.append(num); return wrap; }
        const bin = document.createElement('button');
        bin.type = 'button';
        bin.className = 'row-delete-btn icon';
        bin.title = 'Delete row (Ctrl+Z to undo)';
        bin.setAttribute('aria-label', `Delete row ${place + 1}`);
        if (window.Icons && window.Icons.setIcon) window.Icons.setIcon(bin, 'trash-2');
        // On the press, not the click: a cell open for typing closes on the press and the rows are
        // drawn again, so the click would land on a bin no longer there
        bin.addEventListener('mousedown', event => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
            const table = gridTable();
            if (table && table._editing) table._editing.finish(true, null, true);
            deleteGridRow(placeOf(row));
        });
        // (the keyboard's Enter or Space on the bin)
        bin.addEventListener('click', event => {
            event.stopPropagation();
            if (event.detail === 0) deleteGridRow(placeOf(row));
        });
        wrap.append(num, bin);
        return wrap;
    }

    /** A yes/no cell: a tick box, drawn only (a click on the cell, Space or Enter turns it over: the table's). */
    function checkboxFor(row, col) {
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.className = 'grid-checkbox';
        box.checked = /^(true|yes|y|1)$/i.test(String(row[col] || '').trim());
        box.tabIndex = -1;
        box.setAttribute('aria-label', `${gridVariables()[col].name}, row ${placeOf(row) + 1}`);
        return box;
    }

    /** A cell's marks: optional, a rule it breaks or a required value it lacks (amber, the reason on hover). */
    function markCell(td, col, row) {
        const v = gridVariables()[col];
        td.classList.add('grid-cell');
        td.dataset.col = String(col);
        if (v) td.dataset.type = v.dataType;
        if (isOptionalVar(v)) td.classList.add('grid-cell-optional');
        if (isBooleanVar(v)) td.classList.add('grid-cell-boolean');
        // (Run's table only: a file's blank cells would each say it)
        const hint = v && v.modifiers && runTable() && String(row[col] || '').trim() === '' && fixedValue(v, row) === null ? v.modifiers.blankHint : '';
        if (hint) td.dataset.blankHint = hint; else delete td.dataset.blankHint;
        const place = placeOf(row);
        const errors = csvState.gridValidationErrors && csvState.gridValidationErrors.get(place);
        const error = errors && errors.find(e => e.col === col);
        if (error) {
            td.classList.add('grid-cell-error');
            td.title = `${v.name} ${error.error}`;
        }
        const notes = !error && csvState.gridCellNotes && csvState.gridCellNotes.get(place);
        const note = notes && notes.find(n => n.col === col);
        if (note) {
            td.classList.add('grid-cell-note');
            td.title = `${v.name}: ${note.note}`;
        }
        const blanks = csvState.gridBlankCells && csvState.gridBlankCells.get(place);
        if (blanks && blanks.some(b => b.col === col)) {
            td.classList.add('grid-cell-blank-warning');
            td.title = `${v.name} is required`;
        }
    }

    // =========================================================================
    // Validate in Results' style (slice 5, #470): Status, the heading counts, Invalid only, ¶, Clear all filters,
    // on the design system's table options (count, filter) and toolbar (.dbmn-toolbar). The rules are unchanged:
    // these only read what the checks found (gridValidationErrors, gridBlankCells, gridErrorRows)
    // =========================================================================

    /** The columns a row has something to fix in: a rule it breaks, or a required value it lacks. */
    function issueColumns(place) {
        const out = new Set();
        const errors = csvState.gridValidationErrors && csvState.gridValidationErrors.get(place);
        if (errors) errors.forEach(e => out.add(e.col));
        const blanks = csvState.gridBlankCells && csvState.gridBlankCells.get(place);
        if (blanks) blanks.forEach(b => out.add(b.col));
        return out;
    }
    function isInvalid(place) { return !!csvState.gridErrorRows && csvState.gridErrorRows.has(place); }
    /** A row the columns' counts let through (any column ticked that it has something to fix in). */
    function passesColumns(place) {
        const on = csvState.gridColFilter;
        if (!on || !on.size) return true;
        const cols = issueColumns(place);
        for (const col of on) if (cols.has(col)) return true;
        return false;
    }
    /* Fixed (James, 2026-11-30: "add Fixed, so we can always see what we have just done. if we hit Next, and back, they
     * should still show Fixed… dont update to valid"): a row of the load that had something to fix and now has
     * nothing. It is kept by the row itself until the next load; a row typed in here is never Fixed (it is
     * unfinished while it is typed, not wrong). Broken again, it is Invalid again. */
    let onceInvalid = new WeakSet();
    function isFixed(place) {
        const row = modelRows()[place];
        return !!row && !isInvalid(place) && onceInvalid.has(row);
    }
    /** A row's Status: 'invalid', 'fixed' or 'valid'. */
    function statusKind(place) { return isInvalid(place) ? 'invalid' : isNewRow(modelRows()[place]) ? 'new' : isFixed(place) ? 'fixed' : 'valid'; }
    function noteInvalidRows(places) {
        const rows = modelRows();
        places.forEach(place => { const row = rows[place]; if (row && fileRowOf.has(row)) onceInvalid.add(row); });
    }
    function passesStatus(place) {
        const f = csvState.gridStatusFilter;
        if (!f) return true;
        return f.includes(statusKind(place));
    }
    function rowPasses(place) { return isEmptyLast(place) || passesStatus(place) && passesColumns(place); }
    function anyGridFilter() { return !!csvState.gridStatusFilter || !!(csvState.gridColFilter && csvState.gridColFilter.size); }

    /** Each column's rows with something to fix, by column. */
    function columnIssueCounts() {
        const counts = {};
        const n = modelRows().length;
        for (let place = 0; place < n; place++) issueColumns(place).forEach(col => { counts[col] = (counts[col] || 0) + 1; });
        return counts;
    }
    function columnCount(col, counts) {
        const n = (counts || columnIssueCounts())[col] || 0;
        const on = !!(csvState.gridColFilter && csvState.gridColFilter.has(col));
        const name = (gridVariables()[col] || {}).name || `column ${col + 1}`;
        return { n, on, title: on ? `Showing the rows with something to fix in ${name}: click for every row` : `${n.toLocaleString()} row${n === 1 ? '' : 's'} to fix in ${name}: click to show only them` };
    }
    /**
     * Status's heading filter (the shared menu): INVALID and VALID, Show and Only, each counted among the rows the
     * columns' counts leave ("n of all" while one narrows them), as Results' Status menu counts
     */
    function statusFilter() {
        const n = modelRows().length;
        let invalid = 0, valid = 0, fixed = 0, fresh = 0, allInvalid = 0;
        for (let place = 0; place < n; place++) {
            const kind = statusKind(place);
            if (kind === 'invalid') allInvalid++;
            if (!passesColumns(place)) continue;
            if (kind === 'invalid') invalid++; else if (kind === 'fixed') fixed++; else if (kind === 'new') fresh++; else valid++;
        }
        const narrowed = !!(csvState.gridColFilter && csvState.gridColFilter.size);
        const f = csvState.gridStatusFilter;
        const pill = (cls, text) => () => { const p = document.createElement('span'); p.className = `status-pill-generic ${cls}`; p.textContent = text; return p; };
        return {
            label: 'Status',
            items: [
                { value: 'invalid', label: 'Invalid', node: pill('error', 'Invalid'), on: !f || f.includes('invalid'), count: narrowed ? `${invalid.toLocaleString()} of ${allInvalid.toLocaleString()}` : invalid },
                { value: 'fixed', label: 'Fixed', node: pill('is-ok', 'Fixed'), on: !f || f.includes('fixed'), count: fixed },
                { value: 'valid', label: 'Valid', node: pill('success', 'Valid'), on: !f || f.includes('valid'), count: valid },
                // (only while a row is New: a file's rows never are, and its menu stays as it was)
                ...(fresh ? [{ value: 'new', label: 'New', node: pill('is-quiet', 'New'), on: !f || f.includes('new'), count: fresh }] : [])
            ]
        };
    }
    /** A row's Status: INVALID with the columns it has something to fix in, FIXED, or VALID (the mock's amber and quiet pills; Fixed green). */
    function statusNode(place) {
        const cols = issueColumns(place);
        if (!cols.size && isNewRow(modelRows()[place])) return statusOf([], false, true);
        return statusOf(Array.from(cols).sort((a, b) => a - b).map(col => (gridVariables()[col] || {}).name || `column ${col + 1}`), isFixed(place));
    }
    function statusOf(names, fixed, fresh) {
        const box = document.createElement('span');
        box.className = 'grid-status';
        const pill = document.createElement('span');
        pill.className = `grid-status-pill status-pill-generic ${fresh ? 'is-new is-quiet' : names.length ? 'is-invalid is-warn' : fixed ? 'is-fixed is-ok' : 'is-valid is-quiet'}`;
        pill.textContent = fresh ? 'New' : names.length ? 'Invalid' : fixed ? 'Fixed' : 'Valid';
        box.appendChild(pill);
        // (the pill alone: the columns to fix are its hover, and each has its own count on its heading. James, 2026-11-26:
        // "would rather we just show invalid, and HOVER shows columns that are invalid. if we have 5 columns… its going
        // to get messy")
        if (names.length) box.title = `To fix: ${names.join(', ')}`;
        else if (fixed) box.title = 'Had something to fix when it was loaded; nothing now';
        else if (fresh) box.title = 'Nothing typed in it yet: checked once you type, left out at Next if still empty';
        return box;
    }
    /**
     * Status's width: its pill, measured off screen, plus the cell's padding. The heading (name, ▾, funnel) needs ~120px.
     */
    function statusWidth() {
        const probe = document.createElement('div');
        probe.className = 'grid-status-probe';
        probe.appendChild(statusOf(['x']));
        // (inside the table, so it is measured in the cells' font)
        const host = document.getElementById('validateGrid') || document.getElementById('csvGridEntry') || document.body;
        host.appendChild(probe);
        const wide = Math.ceil(probe.firstChild.getBoundingClientRect().width);
        probe.remove();
        return Math.min(360, Math.max(120, wide + 24));
    }
    /** The headings as the counts and filters now are, drawn again in place (an open menu takes its new ticks). */
    function refreshHeads() {
        const table = gridTable();
        if (!table || !table.columns) return;
        // (Invalid only: the columns shown change as rows are fixed; given again, their widths kept)
        const counts = columnIssueCounts();
        if (csvState.gridInvalidColsOnly && Object.keys(counts).some(k => counts[k] > 0)) {
            const want = Object.keys(counts).filter(k => counts[k] > 0).map(String).sort().join(',');
            const have = table.columns.map(c => c.id).filter(id => id !== ROW_NUMBER && id !== STATUS && !isInColumn(id)).sort().join(',');
            if (want !== have) { showColumns(table, gridVariables()); return; }
        }
        table.columns.forEach(spec => {
            if (spec.id === STATUS) spec.filter = statusFilter();
            else if (spec.id !== ROW_NUMBER && !isInColumn(spec.id)) spec.count = columnCount(Number(spec.id), counts);
        });
        if (table.redrawHeads) table.redrawHeads();
    }
    /** The toolbar: All columns / Invalid only, and the funnel lit while anything filters. */
    function updateGridTools() {
        const only = !!csvState.gridInvalidColsOnly;
        [['gridColsAll', !only], ['gridColsInvalid', only]].forEach(([id, on]) => {
            const b = document.getElementById(id);
            if (b) { b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); }
        });
        const clear = document.getElementById('gridClearFilters');
        if (clear) {
            const on = anyGridFilter();
            clear.disabled = !on;
            clear.setAttribute('aria-pressed', String(on));
            clear.title = on ? 'Clear all filters' : 'No filters on';
        }
        const special = document.getElementById('gridSpecial');
        const table = gridTable();
        if (special && table) special.setAttribute('aria-pressed', String(!!table.specialCharacters));
    }
    /** The table's events: a column's count clicked, Status's filter changed. */
    function onGridCount(event) {
        const col = Number(event.detail.id);
        if (!Number.isInteger(col)) return;
        const set = new Set(csvState.gridColFilter || []);
        if (event.detail.on) set.add(col); else set.delete(col);
        csvState.gridColFilter = set;
        csvState.gridErrorFilterTouched = true;
        showGridRows();
        updateGridHint();
    }
    function onGridFilter(event) {
        if (event.detail.id !== STATUS) return;
        csvState.gridStatusFilter = event.detail.values;
        csvState.gridErrorFilterActive = !!(event.detail.values && event.detail.values.length === 1 && event.detail.values[0] === 'invalid');
        csvState.gridErrorFilterTouched = true;
        showGridRows();
        updateGridHint();
    }
    /** All columns, or only the columns with something to fix. */
    function setInvalidColsOnly(on) {
        csvState.gridInvalidColsOnly = !!on;
        const table = gridTable();
        if (table) showColumns(table, gridVariables());
        showGridRows();
    }
    /** The toolbar's funnel: every filter off, every row. */
    function clearGridFilters() {
        csvState.gridStatusFilter = null;
        csvState.gridErrorFilterActive = false;
        csvState.gridColFilter = new Set();
        csvState.gridErrorFilterTouched = true;
        showGridRows();
        updateGridHint();
    }
    /** ¶: spaces, tabs, breaks and hidden characters marked in every cell, or in none (the table's own). */
    function toggleGridSpecial() {
        const table = gridTable();
        if (!table) return;
        table.specialCharacters = !table.specialCharacters;
        updateGridTools();
    }

    /** The rows in the table: all of them, or only the rows to fix while the errors filter is on. */
    function showGridRows() {
        keepEmptyRow();
        placeRows();
        const table = document.getElementById('validateGrid');
        if (!table) return;
        const rows = modelRows();
        table.rows = rows.filter((row, i) => rowPasses(i));
        refreshHeads();
        updateGridTools();
        updateGridHint();
    }

    /** Hold a cell (and bring it into view) by its row's place and its column. */
    function selectGridCell(place, col) {
        const table = gridTable();
        const row = modelRows()[place];
        if (!table || !row) return;
        const at = table.shown.indexOf(row);
        if (at >= 0) table.select(at, String(col));
    }

    /**
     * Add an empty row at the end and hold its first cell. Shows every row first when only the
     * rows to fix are shown, or the new row would not be there. Returns the new row's place.
     */
    function addGridRow(options) {
        const skipFocus = options && options.skipFocus;
        if (!csvState.gridTemplateVariables) return -1;
        const rows = modelRows();
        if (!isEmptyLast(rows.length - 1)) rows.push(blankRow());
        if (csvState.gridErrorFilterActive) {
            csvState.gridErrorFilterTouched = true;
            setErrorFilter(false);
        } else {
            showGridRows();
        }
        updateGridRowCount(rows.length, rows.length);
        if (!skipFocus) selectGridCell(rows.length - 1, 0);
        updateDataSourceFromGrid();
        return rows.length - 1;
    }

    /**
     * Delete one row from this run (never from the file or the run the rows came from). Ctrl+Z
     * puts it back. Every row is checked again afterwards, so the filter, the hint and the step
     * bar follow.
     */
    function deleteGridRow(place) {
        const rows = modelRows();
        if (typeof place !== 'number' || place < 0 || place >= rows.length) return;
        if (isEmptyLast(place)) return;
        const removed = rows.splice(place, 1)[0];
        pushUndo({ type: 'delete', index: place, values: removed.slice() });
        afterGridChange();
    }

    /**
     * What the table is about to write (typing, Delete, the tick box, Ctrl+D, Tab's copies): each
     * value in its column's case, numbers typed with only digits, a point and a minus (as the
     * grid always took them), and one step of Ctrl+Z for the lot.
     */
    function handleGridEdit(event) {
        const kind = event.detail.kind;
        if (kind === 'undo' || kind === 'redo') return;   // (never the table's own: Ctrl+Z is ours)
        const vars = gridVariables();
        const cells = [];
        event.detail.changes.forEach(change => {
            const v = vars[Number(change.id)];
            let value = change.value === null || change.value === undefined ? '' : String(change.value);
            if (kind === 'edit' && isNumberVar(v)) value = value.replace(/[^0-9.-]/g, '');
            change.value = caseFor(v, value);
            const place = placeOf(change.row);
            if (place >= 0) cells.push({ row: place, col: Number(change.id), before: change.old === null || change.old === undefined ? '' : String(change.old) });
            // (another value to look up: what was picked for the last one goes, and Ctrl+Z brings both back)
            const pick = pickAt(Number(change.id));
            if (place >= 0 && change.row[pick] && String(change.old) !== change.value) {
                cells.push({ row: place, col: pick, before: change.row[pick] });
                change.row[pick] = '';
            }
        });
        if (cells.length) pushUndo({ type: 'cells', cells });
        later(() => {
            // (Run: the empty row typed in is a row now, and another follows it at once)
            const before = modelRows().length;
            keepEmptyRow();
            if (modelRows().length !== before) showGridRows();
            updateDataSourceFromGrid();
        });
    }

    /**
     * The grid's own keys, seen before the table's (held: { index, id, row, editing? }):
     *   Tab on the last cell of the last row   adds a row; with a body of arrays, each Tab after that
     *                                          copies the row above's values a level at a time (#146)
     *   Ctrl+D                                 the value from the cell above, then on to the next cell
     *   Ctrl+Shift+↓                           the cell's value into every row shown below it (Dobermann issue 33)
     * Any other key ends Tab's copying. Returns true when it took the key.
     */
    function handleGridKey(event, held) {
        if (!held || !held.row) return false;
        const key = event.key;
        if (key === 'Shift' || key === 'Control' || key === 'Alt' || key === 'Meta') return false;
        const rows = modelRows();
        const place = placeOf(held.row);
        // (a column's In is read only: the table's own keys move across it, the grid's do nothing there)
        if (isInColumn(held.id)) return false;
        const col = held.id === ROW_NUMBER ? -1 : Number(held.id);
        const lastCol = gridVariables().length - 1;
        const mod = event.ctrlKey || event.metaKey;

        // Run: Enter goes on to the next row, the empty one last (made as this row is typed in)
        // (the table keeps what was typed, or the value picked from its list, before this runs)
        if (key === 'Enter' && held.editing && !event.shiftKey && !mod && !event.altKey && runTable() && place === rows.length - 1) {
            later(() => {
                keepEmptyRow();
                if (modelRows().length <= place + 1) return;
                showGridRows();
                selectGridCell(place + 1, firstTypedColumn());
            });
        }
        if (key === 'Tab' && !event.shiftKey && !mod && !event.altKey) {
            const info = csvState.gridNestingInfo;
            const copying = csvState.progressiveCopyState;
            if (col === lastCol && (place === rows.length - 1 || (runTable() && place === rows.length - 2 && isEmptyLast(place + 1)))) {
                // (Run's empty last row, with nothing typed in it: nowhere further to go)
                if (isEmptyLast(place) && !String(held.value || '').trim()) return true;
                later(() => {
                    const added = addGridRow({ skipFocus: true });
                    selectGridCell(added, 0);
                    if (hasNestingLevels(info)) {
                        csvState.progressiveCopyState = { active: true, currentLevel: 0, newRowIndex: added };
                        showProgressiveHint(0, info);
                    }
                });
                return true;
            }
            // (a row added another way, a paste or the row Tab moved into: Tab on its first cell, still empty, copies too)
            if ((!copying || !copying.active) && hasNestingLevels(info) && place >= 1 && col === 0 && rowIsEmpty(rows[place])) {
                csvState.progressiveCopyState = { active: true, currentLevel: 0, newRowIndex: place };
            }
            if (csvState.progressiveCopyState && csvState.progressiveCopyState.active && isInProgressiveCopyPosition(place, col, info)) {
                later(() => {
                    const to = progressiveCopyNextLevel(place, info);
                    if (to !== null) selectGridCell(place, to);
                });
                return true;
            }
            cancelProgressiveCopy();
            return false;
        }
        if (mod && event.shiftKey && !event.altKey && key === 'ArrowDown') {
            // (Ctrl+Shift+↓, not Ctrl+Shift+D: that is VS Code's Run and Debug and the browser's bookmark-all)
            // (typed and not yet kept: the table keeps it as this returns, so the fill reads it from the row)
            cancelProgressiveCopy();
            later(() => { fillDown(place, col); selectGridCell(place, col); });
            return true;
        }
        if (mod && (key === 'd' || key === 'D')) {
            cancelProgressiveCopy();
            later(() => copyFromCellAbove(place, col));
            return true;
        }
        if (!mod) cancelProgressiveCopy();
        return false;
    }

    /** Nothing typed in the row's own columns yet. */
    function rowIsEmpty(row) {
        return !!row && gridVariables().every((v, col) => row[col] === undefined || row[col] === null || String(row[col]) === '');
    }

    function hasNestingLevels(info) {
        return !!info && [info.l1Fields, info.l2Fields, info.l3Fields, info.l4Fields].some(l => l && l.length > 0);
    }
    function nestingLevels(info) {
        return [info.l1Fields, info.l2Fields, info.l3Fields, info.l4Fields].map(l => l || []);
    }

    /**
     * Whether the held cell is where Tab's copying expects it: the new row, on its first cell
     * before anything is copied, then on the first field of the level the next Tab copies.
     */
    function isInProgressiveCopyPosition(place, col, info) {
        const state = csvState.progressiveCopyState;
        if (!state || !state.active || !info || place !== state.newRowIndex) return false;
        if (state.currentLevel === 0) return col === 0;
        const level = nestingLevels(info)[state.currentLevel];
        return !!level && level.length > 0 && col === level[0];
    }

    /**
     * One Tab of the copying (GitHub Issue #146): the next level that has fields is copied from
     * the row above; the hint then names the level after it, and the cell to hold is that
     * level's first field. With no level after it, the copying is done (null).
     */
    function progressiveCopyNextLevel(place, info) {
        const state = csvState.progressiveCopyState;
        if (!state || !state.active || !info || place < 1) { cancelProgressiveCopy(); return null; }
        const levels = nestingLevels(info);
        let copy = state.currentLevel;
        while (copy < levels.length && levels[copy].length === 0) copy++;
        if (copy >= levels.length) { cancelProgressiveCopy(); return null; }
        copyFieldsFromPreviousRow(place, levels[copy]);
        let next = copy + 1;
        while (next < levels.length && levels[next].length === 0) next++;
        if (next >= levels.length) { cancelProgressiveCopy(); return null; }
        state.currentLevel = next;
        showProgressiveHint(next, info);
        return levels[next][0];
    }

    /** The row above's values in these columns, as one edit (one Ctrl+Z). */
    function copyFieldsFromPreviousRow(place, cols) {
        const rows = modelRows();
        const table = gridTable();
        if (!table || place < 1 || !rows[place]) return;
        table.write(cols.map(col => ({ row: rows[place], id: String(col), value: rows[place - 1][col] || '' })), 'edit');
    }

    /** Ctrl+D: the value from the cell above, then on to the next cell, as Tab does. */
    function copyFromCellAbove(place, col) {
        const rows = modelRows();
        if (place < 1 || col < 0) return;
        copyFieldsFromPreviousRow(place, [col]);
        if (col < gridVariables().length - 1) selectGridCell(place, col + 1);
        else if (place < rows.length - 1) selectGridCell(place + 1, 0);
    }


    /* ---------- One value for many rows (Dobermann issue 33) ----------
     * James, 2026-11-30: "if it's one column that's missing, let's say a reason code, and I've got multiple thousands
     * of lines… edit in bulk for that field"; "we only want to fill the filtered rows… it's just the values that have
     * currently filtered and shown." Both go by the rows the table shows (the rows to fix, a Status or column filter,
     * the search box), in the order shown, and each is one edit: one Ctrl+Z. */

    /** A column a value can be given to: a variable's own (not #, Status, or a column's In). */
    function isFillColumn(col) { return Number.isInteger(col) && col >= 0 && col < gridVariables().length; }

    /**
     * Fill down: the cell's value into every row shown below it, in its column. `value`: what its open box holds
     * (a right-click on a cell being typed in), kept in the cell too. Returns how many cells changed.
     */
    function fillDown(place, col, value) {
        const table = gridTable();
        const row = modelRows()[place];
        if (!table || !row || !isFillColumn(col)) return 0;
        const shown = shownRows(table);
        const at = shown.indexOf(row);
        if (at < 0) return 0;
        const typed = value !== undefined;
        const fill = typed ? String(value) : (row[col] === null || row[col] === undefined ? '' : String(row[col]));
        return writeColumn(table, shown.slice(typed ? at : at + 1), col, fill);
    }

    /** One value into a column of these rows; only the cells it changes are written. */
    function writeColumn(table, rows, col, value) {
        const changes = rows.filter(r => String(r[col] === null || r[col] === undefined ? '' : r[col]) !== value)
            .map(r => ({ row: r, id: String(col), value }));
        if (changes.length) table.write(changes, 'edit');
        return changes.length;
    }

    /** Set every row shown…: one dialog takes the value (a list or lookup column offers its valid values). */
    function setColumnForRowsShown(col, start) {
        const table = gridTable();
        const v = gridVariables()[col];
        if (!table || !v || !isFillColumn(col) || !window.DbmnModal || !window.DbmnModal.show) return;
        const count = shownRows(table).length;
        const mods = v.modifiers || {};
        const valid = mods.lookups && mods.lookups.length ? validValues(mods.lookups[0]) : null;
        const field = { id: 'value', label: v.name, value: start || '', autoFocus: true };
        if (isBooleanVar(v)) Object.assign(field, { type: 'select', options: ['true', 'false'].map(x => ({ value: x, label: x })) });
        else if (valid && valid.length) {
            Object.assign(field, { type: 'select', options: valid.map(x => ({ value: x, label: x })) });
            if (valid.indexOf(field.value) < 0) field.value = valid[0];
        }
        const rows = count === 1 ? '1 row' : `${count.toLocaleString()} rows`;
        const all = count === rowTotal();
        window.DbmnModal.show({
            title: `Set ${v.name}`,
            body: all ? `Every row (${rows}) gets this value.` : `The ${rows} shown get this value. The rows filtered out are left as they are.`,
            fields: [field],
            actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'set', label: `Set ${rows}`, variant: 'primary' }]
        }).then(result => {
            if (!result || result.actionId !== 'set') return;
            const again = gridTable();
            // (the rows shown now: the dialog took the keys, and the rows to fix may have been drawn again)
            if (again) writeColumn(again, shownRows(again), col, String(result.fields.value === undefined ? '' : result.fields.value));
        });
    }

    /** A right-click on a cell (the one being typed in too): Fill down, Set every row shown… */
    function handleGridMenu(event) {
        const table = gridTable();
        const td = event.target.closest ? event.target.closest('td') : null;
        if (!table || !td || !td.closest('.dbmn-table-body') || !window.DbmnContextMenu) return;
        const column = table.columns[td.cellIndex];
        const col = column ? Number(column.id) : NaN;
        if (!column || isInColumn(column.id) || !isFillColumn(col)) return;
        // Its row: the held one when its box is the thing clicked, else the row drawn there
        const box = td.querySelector('input.dbmn-cell-input');
        const held = table.held;
        let row = box && held ? held.row : null;
        if (!row) {
            const number = td.parentElement.querySelector('td.grid-row-num .row-num');
            row = number ? modelRows()[Number(number.textContent) - 1] : null;
        }
        if (!row) return;
        const place = placeOf(row);
        if (place < 0) return;
        event.preventDefault();
        event.stopPropagation();
        const typed = box ? box.value : undefined;
        const shown = shownRows(table);
        const below = shown.length - 1 - shown.indexOf(row);
        window.DbmnContextMenu.show(event, [
            { id: 'fill', label: 'Fill down', icon: 'arrow-down', disabled: below < 1, title: below < 1 ? 'No rows shown below this one' : `This value into the ${below.toLocaleString()} ${below === 1 ? 'row' : 'rows'} shown below · Ctrl+Shift+↓` },
            { id: 'set', label: 'Set every row shown…', icon: 'pencil', title: `One value for ${column.name}, in the ${shown.length.toLocaleString()} ${shown.length === 1 ? 'row' : 'rows'} shown` }
        ], id => {
            if (id === 'fill') { fillDown(place, col, typed); selectGridCell(place, col); }
            else setColumnForRowsShown(col, typed !== undefined ? typed : String(row[col] === null || row[col] === undefined ? '' : row[col]));
        });
    }

    /**
     * Show progressive copy hint to guide user
     */
    function showProgressiveHint(level, nestingInfo) {
        // Remove any existing hint
        hideProgressiveHint();

        // GitHub Issue #146: Show actual field names instead of L1/L2/L3
        // Get field names from the template variables
        const getFieldNames = (fieldIndices) => {
            if (!fieldIndices || !csvState.gridTemplateVariables) return '';
            const names = fieldIndices
                .map(idx => csvState.gridTemplateVariables[idx]?.name)
                .filter(Boolean);
            if (names.length === 0) return '';
            if (names.length === 1) return names[0];
            if (names.length === 2) return `${names[0]} and ${names[1]}`;
            // 3+ fields: "a, b and c"
            return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
        };

        // Determine which fields will be copied next
        let fieldNames = '';
        if (level === 0) {
            // Initial hint - which level copies first?
            if (nestingInfo.l1Fields?.length > 0) {
                fieldNames = getFieldNames(nestingInfo.l1Fields);
            } else if (nestingInfo.l2Fields?.length > 0) {
                fieldNames = getFieldNames(nestingInfo.l2Fields);
            } else if (nestingInfo.l3Fields?.length > 0) {
                fieldNames = getFieldNames(nestingInfo.l3Fields);
            } else if (nestingInfo.l4Fields?.length > 0) {
                fieldNames = getFieldNames(nestingInfo.l4Fields);
            }
        } else if (level === 1 && nestingInfo.l2Fields?.length > 0) {
            fieldNames = getFieldNames(nestingInfo.l2Fields);
        } else if (level === 2 && nestingInfo.l3Fields?.length > 0) {
            fieldNames = getFieldNames(nestingInfo.l3Fields);
        } else if (level === 3 && nestingInfo.l4Fields?.length > 0) {
            fieldNames = getFieldNames(nestingInfo.l4Fields);
        }

        if (!fieldNames) {
            return;
        }

        const hint = document.createElement('div');
        hint.id = 'progressiveCopyHint';
        hint.className = 'progressive-copy-hint';
        hint.textContent = `Tab to copy ${fieldNames} from row above`;

        // Click to dismiss
        hint.onclick = () => hideProgressiveHint();
        hint.title = 'Click to dismiss';

        // Straight under the grid
        const grid = document.getElementById('validateGrid');
        if (grid && grid.parentNode) {
            grid.parentNode.insertBefore(hint, grid.nextSibling);
        } else {
            // Fallback: append to grid container
            const gridContainer = document.getElementById('csvGridEntry');
            if (gridContainer) {
                gridContainer.parentNode.appendChild(hint);
            }
        }
    }

    /**
     * Hide the progressive copy hint
     */
    function hideProgressiveHint() {
        const hint = document.getElementById('progressiveCopyHint');
        if (hint) hint.remove();
    }

    /** Tab's copying stops (a key that is not its next Tab). */
    function cancelProgressiveCopy() {
        const state = csvState.progressiveCopyState;
        if (state && !state.active && document.getElementById('progressiveCopyHint') === null) return;
        csvState.progressiveCopyState = { active: false, currentLevel: 0, newRowIndex: -1 };
        hideProgressiveHint();
    }

    /**
     * GitHub Issue #135, #163: Redirect data to paste area when columns don't match grid
     * This is NOT an error - the CSV may have extra columns, which is fine.
     * The paste area + mapping step will handle column selection.
     */
    function handleGridPasteColumnMismatch(pastedText, detectedCols, expectedCols, isTabSeparated) {
        if (isTabSeparated === undefined) isTabSeparated = false;
        // GitHub Issue #163: Convert non-CSV delimited data to CSV format before pasting
        // GitHub Issue #178: Also handle pipe-delimited data
        let csvContent = pastedText;
        // Cross-module call: detectDelimiter is in the orchestrator
        const detectedDelimiter = window.CSVHandler.detectDelimiter ? window.CSVHandler.detectDelimiter(pastedText) : ',';
        if (isTabSeparated || detectedDelimiter !== ',') {
            const delimiter = isTabSeparated ? '\t' : detectedDelimiter;
            // Cross-module call: parseDelimitedContent is in the orchestrator
            const parsed = window.CSVHandler.parseDelimitedContent ? window.CSVHandler.parseDelimitedContent(pastedText, delimiter) : { headers: [], rows: [] };
            const csvLines = [parsed.headers.join(',')];
            parsed.rows.forEach(row => {
                // Quote fields that contain commas, quotes, or newlines
                const quotedFields = row.map(field => {
                    if (field.includes(',') || field.includes('"') || field.includes('\n')) {
                        return '"' + field.replace(/"/g, '""') + '"';
                    }
                    return field;
                });
                csvLines.push(quotedFields.join(','));
            });
            csvContent = csvLines.join('\n');
            console.log('[handleGridPasteColumnMismatch] Converted ' + delimiter + '-delimited to CSV');
        }

        // Put data in the paste area AS-IS (don't prepend expected headers)
        // The data already has its own headers
        const pasteArea = document.getElementById('csvPasteArea');
        if (pasteArea) {
            pasteArea.value = csvContent;

            // GitHub Issue #202: Navigate back to Step 1, Paste tab so user can review data
            // Don't call handlePasteAreaChange — that auto-advances to Step 2.
            // Let the user see the pasted data first and click "Read Data" when ready.
            if (window.CSVHandler && window.CSVHandler.showCSVStep) {
                window.CSVHandler.showCSVStep(1);
            }
            if (window.CSVHandler && window.CSVHandler.switchTab) {
                window.CSVHandler.switchTab('paste');
            }

            // Update paste tab data indicator and Read Data button state
            if (window.CSVHandler && window.CSVHandler.updatePasteTabData) {
                window.CSVHandler.updatePasteTabData(true, csvContent);
            }
            if (window.CSVHandler && window.CSVHandler.updateReadButtonState) {
                window.CSVHandler.updateReadButtonState();
            }

            // Flash the paste area to draw attention
            pasteArea.classList.add('paste-area-highlight');
            setTimeout(() => pasteArea.classList.remove('paste-area-highlight'), 2000);

            // Show notification
            setTimeout(() => {
                const infoMessage = `Template has ${expectedCols} columns but you pasted ${detectedCols}. ` +
                    `Review your data, then click Read Data to map columns in Step 2.`;
                if (window.CSVHandler && window.CSVHandler.showModalNotification) {
                    window.CSVHandler.showModalNotification('info', infoMessage, { blocking: false });
                }
            }, 100);
        }
    }

    /**
     * GitHub Issue #162: whether pasted lines hold a date, date-time or time that cannot be read
     * (an Excel serial date): those go to the paste area, where Map sets the source format.
     */
    function checkForUnparseableDateTimeValues(lines, startCol, isTabSeparated) {
        const vars = gridVariables();
        for (const line of lines) {
            const cols = isTabSeparated || line.includes('\t') ? line.split('\t')
                : (window.CSVHandler && window.CSVHandler.parseCSVLine ? window.CSVHandler.parseCSVLine(line) : line.split(','));
            for (let c = 0; c < cols.length; c++) {
                const v = vars[startCol + c];
                const value = cols[c] ? cols[c].trim() : '';
                if (!v || !value || value === '-') continue;
                if (v.dataType === 'date' && formatValueForDateInput(value) === null) return true;
                if ((v.dataType === 'datetime' || v.dataType === 'timestamp') && formatValueForDatetimeInput(value) === null) return true;
                if (v.dataType === 'time' && formatValueForTimeInput(value) === null) return true;
            }
        }
        return false;
    }

    /**
     * GitHub Issue #162: Redirect paste to text area when date/datetime/time values can't be parsed
     * Shows a non-blocking warning so user can proceed with source format selection in Step 2
     */
    function handleGridPasteDateTimeIssue(pastedText) {
        // GitHub Issue #163: Convert tab-delimited data to CSV format
        let csvContent = pastedText;
        if (pastedText.includes('\t')) {
            // Cross-module call: parseDelimitedContent is in the orchestrator
            const parsed = window.CSVHandler.parseDelimitedContent ? window.CSVHandler.parseDelimitedContent(pastedText, '\t') : { headers: [], rows: [] };
            const csvLines = [parsed.headers.join(',')];
            parsed.rows.forEach(row => {
                const quotedFields = row.map(field => {
                    if (field.includes(',') || field.includes('"') || field.includes('\n')) {
                        return '"' + field.replace(/"/g, '""') + '"';
                    }
                    return field;
                });
                csvLines.push(quotedFields.join(','));
            });
            csvContent = csvLines.join('\n');
            console.log('[handleGridPasteDateTimeIssue] Converted tab-delimited to CSV');
        }

        // Put data in the paste area AS-IS (don't prepend headers)
        const pasteArea = document.getElementById('csvPasteArea');
        if (pasteArea) {
            pasteArea.value = csvContent;

            // GitHub Issue #202: Navigate back to Step 1, Paste tab so user can review data
            // Don't call handlePasteAreaChange — that auto-advances to Step 2.
            if (window.CSVHandler && window.CSVHandler.showCSVStep) {
                window.CSVHandler.showCSVStep(1);
            }
            if (window.CSVHandler && window.CSVHandler.switchTab) {
                window.CSVHandler.switchTab('paste');
            }

            // Update paste tab data indicator and Read Data button state
            if (window.CSVHandler && window.CSVHandler.updatePasteTabData) {
                window.CSVHandler.updatePasteTabData(true, csvContent);
            }
            if (window.CSVHandler && window.CSVHandler.updateReadButtonState) {
                window.CSVHandler.updateReadButtonState();
            }

            // Flash the paste area to draw attention
            pasteArea.classList.add('paste-area-highlight');
            setTimeout(() => pasteArea.classList.remove('paste-area-highlight'), 2000);

            // Show warning AFTER other operations (delayed to survive any clearing)
            setTimeout(() => {
                if (window.CSVHandler && window.CSVHandler.showModalNotification) {
                    window.CSVHandler.showModalNotification(
                        'warning',
                        'Data moved to Paste Text tab - contains values needing format conversion (e.g., Excel serial dates). Review your data, then click Read Data.',
                        { blocking: false, persistent: true }
                    );
                }
            }, 200);
        }
    }

    /**
     * GitHub Issue #162: Format value for HTML5 date input (expects YYYY-MM-DD)
     * Handles various input formats: YYYY-MM-DD, MM/DD/YYYY, DD-MM-YYYY, etc.
     * Returns null if value cannot be parsed (distinguishes from empty input)
     */
    function formatValueForDateInput(value) {
        if (!value || value.trim() === '' || value === '-') return '';

        const trimmed = value.trim();

        // If already in YYYY-MM-DD format, return as-is
        if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
            return trimmed;
        }

        // GitHub Issue #162: Detect pure numbers (likely Excel serial dates or other numeric formats)
        // These can't be handled by HTML5 date inputs - return null to signal redirect to paste area
        if (/^\d+$/.test(trimmed)) {
            console.log('[formatValueForDateInput] Detected numeric value, likely Excel serial date:', trimmed);
            return null; // Signal that this needs special handling
        }

        // Try to parse as date
        try {
            // Handle common formats
            let dateObj;

            // MM/DD/YYYY or M/D/YYYY
            const usFormat = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
            if (usFormat) {
                dateObj = new Date(parseInt(usFormat[3]), parseInt(usFormat[1]) - 1, parseInt(usFormat[2]));
            }
            // DD-MM-YYYY or D-M-YYYY
            else if (/^\d{1,2}-\d{1,2}-\d{4}$/.test(trimmed)) {
                const parts = trimmed.split('-');
                dateObj = new Date(parseInt(parts[2]), parseInt(parts[1]) - 1, parseInt(parts[0]));
            }
            // ISO datetime (extract date part)
            else if (trimmed.includes('T')) {
                dateObj = new Date(trimmed);
            }
            // Generic Date.parse
            else {
                dateObj = new Date(trimmed);
            }

            if (dateObj && !isNaN(dateObj.getTime())) {
                const year = dateObj.getFullYear();
                const month = String(dateObj.getMonth() + 1).padStart(2, '0');
                const day = String(dateObj.getDate()).padStart(2, '0');
                return `${year}-${month}-${day}`;
            }
        } catch (e) {
            console.warn('[formatValueForDateInput] Failed to parse date:', value, e);
        }

        return null; // Return null if can't parse (different from empty string)
    }

    /**
     * GitHub Issue #162: Format value for HTML5 datetime-local input (expects YYYY-MM-DDTHH:mm or YYYY-MM-DDTHH:mm:ss)
     * Returns null if value cannot be parsed (distinguishes from empty input)
     */
    function formatValueForDatetimeInput(value) {
        if (!value || value.trim() === '' || value === '-') return '';

        const trimmed = value.trim();

        // If already in correct format, return as-is
        if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(trimmed)) {
            return trimmed;
        }

        // Detect pure numbers (likely Excel serial dates or other numeric formats)
        if (/^\d+$/.test(trimmed)) {
            console.log('[formatValueForDatetimeInput] Detected numeric value, likely Excel serial date:', trimmed);
            return null; // Signal that this needs special handling
        }

        try {
            // Handle space-separated datetime (e.g., "2024-01-04 14:30:00")
            let parseValue = trimmed;
            if (trimmed.includes(' ') && !trimmed.includes('T')) {
                parseValue = trimmed.replace(' ', 'T');
            }

            const dateObj = new Date(parseValue);

            if (dateObj && !isNaN(dateObj.getTime())) {
                const year = dateObj.getFullYear();
                const month = String(dateObj.getMonth() + 1).padStart(2, '0');
                const day = String(dateObj.getDate()).padStart(2, '0');
                const hours = String(dateObj.getHours()).padStart(2, '0');
                const minutes = String(dateObj.getMinutes()).padStart(2, '0');
                const seconds = String(dateObj.getSeconds()).padStart(2, '0');
                return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}`;
            }
        } catch (e) {
            console.warn('[formatValueForDatetimeInput] Failed to parse datetime:', value, e);
        }

        return null; // Return null if can't parse (different from empty string)
    }

    /**
     * GitHub Issue #162: Format value for HTML5 time input (expects HH:mm or HH:mm:ss)
     * Returns null if value cannot be parsed (distinguishes from empty input)
     */
    function formatValueForTimeInput(value) {
        if (!value || value.trim() === '' || value === '-') return '';

        const trimmed = value.trim();

        // If already in HH:mm or HH:mm:ss format, return as-is
        if (/^\d{2}:\d{2}(:\d{2})?$/.test(trimmed)) {
            return trimmed;
        }

        // Detect pure numbers (not a valid time format)
        if (/^\d+$/.test(trimmed)) {
            console.log('[formatValueForTimeInput] Detected numeric value, not a valid time:', trimmed);
            return null; // Signal that this needs special handling
        }

        try {
            // Extract time from datetime
            if (trimmed.includes('T')) {
                const timePart = trimmed.split('T')[1];
                if (timePart) {
                    // Remove timezone suffix if present
                    const cleanTime = timePart.replace(/[Z+-].*$/, '');
                    // Remove milliseconds if present
                    const timeWithoutMs = cleanTime.split('.')[0];
                    if (/^\d{2}:\d{2}(:\d{2})?$/.test(timeWithoutMs)) {
                        return timeWithoutMs;
                    }
                }
            }

            // Try parsing as date object to extract time
            const dateObj = new Date(`1970-01-01T${trimmed}`);
            if (dateObj && !isNaN(dateObj.getTime())) {
                const hours = String(dateObj.getHours()).padStart(2, '0');
                const minutes = String(dateObj.getMinutes()).padStart(2, '0');
                const seconds = String(dateObj.getSeconds()).padStart(2, '0');
                return `${hours}:${minutes}:${seconds}`;
            }
        } catch (e) {
            console.warn('[formatValueForTimeInput] Failed to parse time:', value, e);
        }

        return null; // Return null if can't parse (different from empty string)
    }

    /**
     * A paste on a held cell (Excel, a CSV, pipes): from that cell across and down, adding rows
     * as needed (GitHub Issues #135, #163, #178, #252). More columns than fit from the cell, or
     * a date that cannot be read, goes to the paste area instead while the grid is empty (Map
     * then matches the columns), and is refused with a note once it holds data. One Ctrl+Z
     * puts the whole paste back.
     */
    function pasteIntoGrid(text, startRow, startCol) {
        if (!text) return;
        const vars = gridVariables();
        const lines = text.trim().split(/\r?\n/);
        const isTabSeparated = lines.some(line => line.includes('\t'));
        const isPipeSeparated = !isTabSeparated && lines.some(line => line.includes('|'));
        const split = line => {
            if (line.includes('\t')) return line.split('\t');
            if (isPipeSeparated) return line.split('|').map(f => f.trim());
            return window.CSVHandler && window.CSVHandler.parseCSVLine ? window.CSVHandler.parseCSVLine(line) : line.split(',');
        };
        const note = message => {
            if (window.CSVHandler && window.CSVHandler.showModalNotification) {
                window.CSVHandler.showModalNotification('warning', message, { blocking: false });
            }
        };

        // Run: rows copied with their headings go in by heading, in any order, into the rows from the held one
        const byHeading = runTable() ? headingColumns(split(lines[0])) : null;
        if (byHeading && lines.length > 1) {
            const missed = split(lines[0]).filter((h, i) => byHeading[i] < 0 && String(h).trim());
            pasteRows(lines.slice(1).map(split), startRow, i => byHeading[i]);
            if (missed.length) note(`Left out: ${missed.join(', ')}. ${missed.length === 1 ? 'No field has that name' : 'No fields have those names'}. Run file can match columns with other names.`);
            return;
        }

        // Issue #252: only more columns than fit from the cell is a different shape of data
        const expectedColCount = vars.length - startCol;
        const firstRowCols = isTabSeparated ? lines[0].split('\t') : split(lines[0]);
        if (firstRowCols.length > expectedColCount) {
            if (runTable()) {
                note(`Pasted data has ${firstRowCols.length} columns but only ${expectedColCount} fit from the selected cell. Copy the headings too, or use Run file to match the columns.`);
                return;
            }
            if (hasGridData()) {
                note(`Pasted data has ${firstRowCols.length} columns but only ${expectedColCount} fit from the selected cell. Fix the data and try again.`);
                return;
            }
            handleGridPasteColumnMismatch(text, firstRowCols.length, expectedColCount, isTabSeparated);
            return;
        }
        if (checkForUnparseableDateTimeValues(lines, startCol, isTabSeparated)) {
            if (runTable()) {
                note('Pasted data contains date/time values that cannot be read. Run file can read them: its Map step sets the format.');
                return;
            }
            if (hasGridData()) {
                note('Pasted data contains date/time values that cannot be parsed. Fix the values and try again.');
                return;
            }
            handleGridPasteDateTimeIssue(text);
            return;
        }

        pasteRows(lines.map(split), startRow, c => startCol + c);
    }

    /** Pasted rows into the grid from a row down; `columnOf`: where a pasted column goes (-1: nowhere). One Ctrl+Z. */
    function pasteRows(pasted, startRow, columnOf) {
        const vars = gridVariables();
        saveGridStateForUndo();
        const rows = modelRows();
        pasted.forEach((values, offset) => {
            const place = startRow + offset;
            while (place >= rows.length) rows.push(blankRow());
            values.forEach((value, c) => {
                const col = columnOf(c);
                // GitHub Issue #135: values as given; Map's formats are not applied to a paste
                if (col >= 0 && col < vars.length) rows[place][col] = caseFor(vars[col], String(value).trim());
            });
        });
        afterGridChange();
    }

    /**
     * Is this pasted line headings? Each one's column (-1: none has that name), or null when it is a row of values.
     * Capitals, spaces and punctuation don't matter (row-paste.js). Headings: at least half of them name a column.
     */
    function headingColumns(cells) {
        const key = window.RowPaste ? window.RowPaste.normaliseKey : (t => String(t).trim().toLowerCase());
        const names = gridVariables().map(v => key(v.name));
        const at = cells.map(c => (key(c) ? names.indexOf(key(c)) : -1));
        const found = at.filter(i => i >= 0).length;
        return found && found * 2 >= cells.length ? at : null;
    }

    // =========================================================================
    // Grid undo (Ctrl+Z): every edit, delete and paste, in order — back to the data as loaded
    // =========================================================================
    //
    // Entries, newest last in csvState.gridUndoStack:
    //   { type: 'cells', cells: [{ row, col, before }] }   an edit (one or many cells, as written)
    //   { type: 'delete', index, values }                  a deleted row and where it was
    //   { type: 'snapshot', data }                         every row before a paste
    // Rows are places in gridDataModel; undoing in reverse order keeps them right. A new load
    // clears the history (populateGridFromMappedData).

    const UNDO_LIMIT = 1000;

    function pushUndo(entry) {
        if (!csvState.gridUndoStack) csvState.gridUndoStack = [];
        if (csvState.gridUndoStack.length >= UNDO_LIMIT) csvState.gridUndoStack.shift();
        csvState.gridUndoStack.push(entry);
    }

    /** Before a paste: every row, so one Ctrl+Z puts them back. */
    function saveGridStateForUndo() {
        pushUndo({ type: 'snapshot', data: modelRows().map(r => r.slice()) });
    }

    /** Ctrl+Z: the last change (an edit, a delete or a paste) is undone. Every row is checked again. */
    function undoGridChange() {
        const entry = csvState.gridUndoStack && csvState.gridUndoStack.pop();
        if (!entry) return false;
        const rows = modelRows();
        if (entry.type === 'cells') {
            entry.cells.slice().reverse().forEach(c => { if (rows[c.row]) rows[c.row][c.col] = c.before; });
        } else if (entry.type === 'delete') {
            rows.splice(entry.index, 0, entry.values.slice());
        } else if (entry.type === 'snapshot') {
            csvState.gridDataModel = entry.data.map(r => r.slice());
        }
        afterGridChange();
        return true;
    }

    /** Rows added, taken away or put back: the row numbers, the checks, the filter and the hint follow. */
    function afterGridChange() {
        keepEmptyRow();
        placeRows();
        const total = modelRows().length;
        updateGridRowCount(total, total);
        refreshGridIssues({ keepRows: true });
        updateDataSourceFromGrid();
    }

    /** Ctrl+Z with nothing in the grid holding the keys (the table's own Ctrl+Z comes as dbmn-table-undo). */
    function handleGridUndo(event) {
        if (event.defaultPrevented) return;
        if (!(event.ctrlKey || event.metaKey) || event.shiftKey || String(event.key).toLowerCase() !== 'z') return;
        if (csvState.modalStep !== 3 || document.querySelector('.dbmn-modal-backdrop, .dbmn-modal-overlay')) return;
        const active = document.activeElement;
        if (active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) return;   // a field's own undo
        if (!(csvState.gridUndoStack && csvState.gridUndoStack.length)) return;
        event.preventDefault();
        undoGridChange();
    }

    /** An edit landed: the checks follow once typing stops, and Next and the tabs know there is data. */
    function updateDataSourceFromGrid() {
        if (!csvState.gridInitialized) return;
        scheduleGridIssueRefresh();
        if (hasGridData() && !csvState.currentFile) {
            csvState.sourceType = 'grid';
            csvState.sourceFileName = null;
        }
        if (window.CSVHandler && window.CSVHandler.updateCSVNavigationButtons) {
            window.CSVHandler.updateCSVNavigationButtons();
        }
    }

    /** Every row, as arrays of strings in the variables' order (a copy). */
    function getVanillaGridData() {
        return modelRows().map(row => row.slice());
    }

    /**
     * The rows as the run reads them. A lookup with several matches: a cell filled from other fields holds the one used;
     * one whose own value is looked up holds the one picked, with the value looked up beside it in a column of its own,
     * `lookup:<variable>` (template-steps.ts lookedUpKey), there only when something was picked.
     */
    function csvLayout() {
        const vars = gridVariables();
        const picked = (row, col) => {
            const pick = row[pickAt(col)];
            const choice = pick ? choiceOf(vars[col], row) : null;
            return choice && !choice.own && choice.options.includes(pick) ? pick : '';
        };
        const looked = vars.map((v, col) => col).filter(col => modelRows().some(row => picked(row, col)));
        return {
            header: vars.map(v => v.name).concat(looked.map(col => `lookup:${vars[col].name}`)).join(','),
            line: row => vars.map((v, col) => {
                const choice = choiceOf(v, row);
                return choice && choice.own ? choice.picked : looked.includes(col) && picked(row, col) || row[col];
            }).concat(looked.map(col => (picked(row, col) ? row[col] : ''))).map(csvCell).join(',')
        };
    }

    /** The rows as CSV, the variables' names as its header; rows left completely empty are left out. */
    function getGridDataAsCSV() {
        if (!csvState.gridInitialized || !csvState.gridTemplateVariables) return null;
        const layout = csvLayout();
        const nonEmptyRows = modelRows().filter(row => isSentRow(row));
        if (nonEmptyRows.length === 0) return runsBlank() ? blankRunCSV(layout) : null;
        const csvLines = [layout.header];
        nonEmptyRows.forEach(row => csvLines.push(layout.line(row)));
        return csvLines.join('\n');
    }
    /** A row the run sends: any with a cell in it (in Run's table, any with something typed). */
    function isSentRow(row) { return runTable() ? rowHasValue(row) : row.some(cell => cell !== '' && cell !== null); }
    /** Run with nothing to fill in filled in: one row, written so that it is not taken for an empty line. */
    function blankRunCSV(layout) { return `${layout.header}\n${layout.line(blankRow()) || '""'}`; }
    function csvCell(cell) {
        const text = cell || '';
        return text.includes(',') || text.includes('"') || text.includes('\n') ? `"${text.replace(/"/g, '""')}"` : text;
    }

    /** Whether any cell holds anything. */
    function hasGridData() {
        if (!csvState.gridInitialized) return false;
        return modelRows().some(row => row.some(cell => cell !== '' && cell !== null));
    }

    /**
     * Rows with nothing in them go before Next (GitHub Issue #154: an empty row is not an error).
     * A yes/no column left unticked counts as empty.
     */
    /** Has anything been put in the row? A yes/no left unticked counts as nothing. */
    function rowHasValue(row, vars) {
        vars = vars || gridVariables();
        return row.some((cell, col) => {
            // (ticked: the words the run sends as true; active and enabled with them since 2026-11-25)
            if (isBooleanVar(vars[col])) return /^(true|yes|y|1|on|active|enabled)$/i.test(String(cell || '').trim());
            return !!cell && String(cell).trim() !== '';
        });
    }
    /** A row nothing has been typed in yet (one just added, the empty row to type into): New, not checked; Next leaves
     *  it out (James, 2026-12-17: "the SECOND i hit tab and go to a new ROW, it shows values as invalid.. its a bit
     *  harsh"). */
    function isNewRow(row) { return !!row && (row === workingRow || !rowHasValue(row) || asOpened(row)); }
    /* The row being typed in: one the user arrived at with nothing in it. Only the cells they have been in and left are
     * checked; the rest wait until they go to another row (or press Next), when the whole row is (James, 2026-12-17: "Don't
     * validate it until we've gone to the next line… only validate the [cells] that we've visited so far"). A row that had
     * values when it was reached is checked as it is edited, as before. */
    let workingRow = null;
    let workingVisited = new Set();   // the variables' columns left so far in workingRow
    let heldAt = null;                // { row, id }: the cell held, so the one left is known
    function onGridHeld(event) {
        const detail = event.detail || {};
        const row = detail.row;
        const was = heldAt;
        heldAt = { row, id: detail.id };
        if (row === workingRow) {
            const col = was && was.row === row ? Number(was.id) : NaN;
            if (!isNaN(col) && !workingVisited.has(col)) { workingVisited.add(col); refreshGridIssues({ keepRows: true }); }
            return;
        }
        const left = workingRow;
        workingRow = row && (!rowHasValue(row) || asOpened(row)) ? row : null;
        workingVisited = new Set();
        if (left) refreshGridIssues({ keepRows: true });
    }
    /** Is this cell checked yet? Every cell but those of the row being typed in that haven't been left. */
    function cellChecked(row, col) { return row === workingRow ? workingVisited.has(col) : !asOpened(row); }
    function removeEmptyGridRows() {
        // (Next: the row being typed in, or opened on, is checked with the rest from here)
        workingRow = null;
        openedAs = null;
        workingVisited = new Set();
        const vars = gridVariables();
        const rows = modelRows();
        const kept = rows.filter(row => rowHasValue(row, vars));
        if (kept.length === rows.length) return;
        csvState.gridDataModel = kept;
        afterGridChange();
    }

    /**
     * GitHub Issue #175: every row against its columns' rules (length, number, whole number,
     * minimum, maximum). The broken cells are kept by row (csvState.gridValidationErrors) and
     * drawn amber, the reason on hover.
     */
    function validateGridData() {
        const errors = [];
        csvState.gridValidationErrors = new Map();
        modelRows().forEach((row, i) => {
            if (!rowHasValue(row)) return;
            const rowErrors = validateDataModelRow(row, i).filter(e => cellChecked(row, e.col));
            if (rowErrors.length > 0) {
                csvState.gridValidationErrors.set(i, rowErrors);
                errors.push(...rowErrors);
            }
        });
        const count = errors.length;
        return { valid: count === 0, errors, message: count === 0 ? '' : `${count} validation error${count !== 1 ? 's' : ''} found` };
    }

    /**
     * Required cells left empty (GitHub Issue #175: an optional or nullable column may be empty;
     * a yes/no is never empty).
     */
    function validateGridForBlankCells() {
        const vars = gridVariables();
        const blankCells = [];
        modelRows().forEach((row, rowIndex) => {
            if (!rowHasValue(row)) return;
            vars.forEach((v, col) => {
                if (!cellChecked(row, col)) return;
                if (!v || isOptionalVar(v) || isBooleanVar(v) || isCalculatedVar(v)) return;
                const value = row[col] || '';
                if ((!value || String(value).trim() === '') && !stepsFillBlank(v, row) && !lookupFailed(v, row)) blankCells.push({ row: rowIndex, col, cell: null, pending: stepsPending(v, row) });
            });
        });
        const count = blankCells.length;
        return { valid: count === 0, blankCells, message: count === 0 ? '' : describeBlankCells(blankCells) };
    }

    /**
     * "6 empty fields in 3 rows: product.supplier.gln (3), reorderQty (3)" — which required
     * columns are empty, so the user knows what to fix (optional ones are never counted).
     */
    function describeBlankCells(blankCells) {
        const vars = gridVariables();
        const perColumn = new Map();
        const rows = new Set();
        blankCells.forEach(c => {
            rows.add(c.row);
            const name = (vars[c.col] && vars[c.col].name) || `column ${c.col + 1}`;
            perColumn.set(name, (perColumn.get(name) || 0) + 1);
        });
        const names = Array.from(perColumn, ([name, n]) => `${name} (${n})`);
        const shown = names.slice(0, 3).join(', ') + (names.length > 3 ? `, +${names.length - 3} more` : '');
        const fields = `${blankCells.length} empty field${blankCells.length === 1 ? '' : 's'}`;
        const inRows = `${rows.size} row${rows.size === 1 ? '' : 's'}`;
        return `${fields} in ${inRows}: ${shown}`;
    }

    /** The empty required cells, by row, for the drawing (csvState.gridBlankCells). */
    function highlightBlankCells(blankCells) {
        csvState.gridBlankCells = new Map();
        blankCells.forEach(item => {
            if (!csvState.gridBlankCells.has(item.row)) csvState.gridBlankCells.set(item.row, []);
            csvState.gridBlankCells.get(item.row).push({ col: item.col });
        });
    }

    /**
     * Clear file selection and restore dropzone to original state
     * GitHub Issue #202: File upload is in Step 1, grid is in Step 3
     */
    function clearFileAndShowGrid() {
        // Reset file state
        csvState.currentFile = null;
        csvState.sourceType = null;
        csvState.sourceFileName = null;
        csvState.rawCSVContent = null;
        csvState.fileDetailsShown = false;
        csvState.fileFormat = null;
        csvState.formatMetadata = null;

        // Reset file tab data tracking
        if (csvState.tabData && csvState.tabData.file) {
            csvState.tabData.file.hasData = false;
            csvState.tabData.file.fileName = null;
        }

        // Reset file input
        const fileInput = document.getElementById('csvModalFileInput');
        if (fileInput) fileInput.value = '';

        // GitHub Issue #202: Restore dropzone to original upload UI
        if (window.DTDataIngestion && window.DTDataIngestion.showUploadUI) {
            window.DTDataIngestion.showUploadUI();
        }

        // Update tab indicators and navigation
        if (window.CSVHandler && window.CSVHandler.updateTabDataIndicators) {
            window.CSVHandler.updateTabDataIndicators();
        }
        if (window.CSVHandler && window.CSVHandler.updateCSVNavigationButtons) {
            window.CSVHandler.updateCSVNavigationButtons();
        }
    }

    // =========================================================================
    // Grid load progress — uses Next button as progress indicator
    // =========================================================================

    function showGridLoadProgress(total) {
        const btn = document.getElementById('csvNextBtn');
        if (!btn) return;
        btn.disabled = true;
        btn.dataset.loadingProgress = 'true';
        btn.textContent = 'Loading';
        updateGridLoadProgress(0, total);
    }

    function updateGridLoadProgress(loaded, total, text) {
        const btn = document.getElementById('csvNextBtn');
        if (!btn || btn.dataset.loadingProgress !== 'true') return;
        const pct = total > 0 ? Math.round((loaded / total) * 100) : 0;
        btn.style.background = `linear-gradient(90deg, var(--vscode-button-background) ${pct}%, var(--vscode-input-background) ${pct}%)`;
        if (text) btn.textContent = text;
    }

    function hideGridLoadProgress() {
        const btn = document.getElementById('csvNextBtn');
        if (!btn) return;
        btn.style.background = '';
        btn.textContent = 'Next';
        btn.disabled = false;
        delete btn.dataset.loadingProgress;
        // (Validate's own buttons again: Execute, and Review)
        if (window.CSVHandler && window.CSVHandler.updateCSVNavigationButtons) window.CSVHandler.updateCSVNavigationButtons();
    }

    /**
     * The rows Map made, as the grid's rows: grid column → the file's column it was mapped to,
     * each value trimmed and in its column's case. `from`/`to` take a slice (the batched load).
     */
    function gridColumnSources(headers, templateVariables) {
        return gridVariables().map(gridVar => {
            const tv = templateVariables.find(v => v.name === gridVar.name);
            return tv && tv.mappedTo ? headers.indexOf(tv.mappedTo) : -1;
        });
    }
    function gridRowFrom(row, sources) {
        const vars = gridVariables();
        const out = new Array(vars.length).fill('');
        sources.forEach((source, col) => {
            if (source < 0 || !Array.isArray(row)) return;
            const raw = String(row[source] || '').trim();
            if (raw) out[col] = caseFor(vars[col], raw);
        });
        return out;
    }

    /** A new load's rows: a new history, no marks until they are checked, the table shows them. */
    function startGridRows(rows) {
        csvState.gridUndoStack = [];
        csvState.gridDataModel = rows;
        csvState.gridRowsLoaded = true;
        onceInvalid = new WeakSet();
        csvState.gridValidationErrors = new Map();
        csvState.gridBlankCells = null;
        csvState.gridLoadErrors = [];
        cancelProgressiveCopy();
        // (the columns again: which of them have functions is known only once the file's rows are here)
        const table = gridTable();
        if (table) showColumns(table, gridVariables());
        showGridRows();
        updateGridRowCount(rows.length, rows.length);
    }

    /**
     * GitHub Issue #202/#223: the rows Map made become the grid's rows, then every row is
     * checked in the background (the Next button shows how far).
     */
    function populateGridFromMappedData(parsedData, templateVariables) {
        if (!parsedData || !templateVariables || templateVariables.length === 0) {
            console.warn('[populateGridFromMappedData] Missing parsedData or templateVariables');
            return;
        }
        if (!csvState.gridInitialized && csvState.endpointConfig) initializeDataEntryGrid(csvState.endpointConfig);
        if (!csvState.gridInitialized || !csvState.gridTemplateVariables) {
            console.warn('[populateGridFromMappedData] Grid not initialized');
            return;
        }
        const sources = gridColumnSources(parsedData.headers || csvState.currentHeaders || [], templateVariables);
        fileRowOf = new WeakMap();
        startGridRows((parsedData.rows || []).map((row, r) => { const made = gridRowFrom(row, sources); fileRowOf.set(made, r); return made; }));
        validateDataModelInBackground();
    }

    /**
     * GitHub Issue #223: Validate a data model row without DOM
     * Same validation logic as validateGridRow but operates on plain arrays
     */
    /**
     * The lookup tables a template's list and lookup steps read, as the screen gives them (setLookupTables): the
     * headings' and cells' valid values. Whether a value is in them is the app's to say (the steps, stepAnswer).
     */
    var lookupTables = [];
    function setLookupTables(tables) {
        lookupTables = Array.isArray(tables) ? tables : [];
        // (the app works the steps out on the tables it has: other tables, other answers, so every row is asked again)
        stepAnswers = new WeakMap();
        stepAsked = new WeakMap();
        // (the headings' valid values, and the rows checked again against them)
        const table = csvState && csvState.dataEntryGrid && csvState.dataEntryGrid.table;
        if (table && table.redrawHeads) table.redrawHeads();
        if (csvState && csvState.gridDataModel && csvState.gridDataModel.length) refreshGridIssues({ keepRows: true });
    }
    /** A list or lookup's valid values: its From column's (or its table's one column's), each once. */
    function validValues(lu) {
        if (lu.values) return lu.values.slice();
        if (lu.filled) return [];   // (filled from other fields: its matches are worked out on the row)
        const table = lookupTables.filter(function (t) { return String(t.name).trim().toLowerCase() === String(lu.table).trim().toLowerCase(); })[0];
        if (!table) return [];
        const from = lu.from ? window.LookupValue.lookupColumn(table, lu.from) : (table.columns.length === 1 ? table.columns[0] : null);
        if (!from) return [];
        const seen = new Set();
        (table.rows || []).forEach(function (r) { const v = r[from.id] == null ? '' : String(r[from.id]); if (v) seen.add(v); });
        return Array.from(seen);
    }
    // =========================================================================
    // A template's steps on Validate's rows (#30): worked out by the app (template-steps.ts), as the run works them
    // out, so Validate says what the run will. Asked for in batches, and again for a row when one of its values changes
    // =========================================================================
    var stepAnswers = new WeakMap();   // row → { sig, answers: { name: { value } | { failed } } }
    var stepAsked = new WeakMap();     // row → the sig asked for
    var stepRowsById = new Map();
    var stepQueue = [];
    var stepNextId = 1;
    var stepTimer = null;
    var stepRefresh = null;
    function rowSig(row) { return JSON.stringify(row); }
    /** How many rows wait for the app's answer on their steps. */
    function stepsWaiting() { return stepRowsById.size + stepQueue.length; }
    /** Every variable's value on a row, by name, as mapped (what @x reads). */
    function rowValues(row) {
        var values = {};
        gridVariables().forEach(function (v, i) {
            values[v.name] = row[i] == null ? '' : String(row[i]);
            // (a pick, with the value looked up beside it: as the run's file has them, csvLayout)
            if (row[pickAt(i)]) { values['lookup:' + v.name] = values[v.name]; values[v.name] = row[pickAt(i)]; }
        });
        return values;
    }
    /** Where a row keeps the match picked for a column whose own value is looked up: past its cells, so undo, a delete and
     *  a paste carry it with the row. */
    function pickAt(col) { return gridVariables().length + col; }
    /** A lookup's matches on a row when there are several (template-steps.ts LookupChoice), or null. */
    function choiceOf(v, row) {
        var had = stepAnswers.get(row);
        if (!had || had.sig !== rowSig(row)) return null;
        var answer = had.answers[v.name];
        return answer && answer.choice ? answer.choice : null;
    }
    /** One picked from a cell's list: the cell's own value, or (a value that is looked up) kept beside it. */
    function onGridPick(event) {
        var detail = event.detail;
        var col = Number(detail.id);
        var v = gridVariables()[col];
        var choice = v && choiceOf(v, detail.row);
        var place = placeOf(detail.row);
        if (!choice || place < 0 || choice.picked === detail.value) return;
        var at = choice.own ? col : pickAt(col);
        var before = detail.row[at] == null ? '' : String(detail.row[at]);
        pushUndo({ type: 'cells', cells: [{ row: place, col: at, before: before }] });
        detail.row[at] = detail.value;
        afterGridChange();
    }
    /** How many rows have a cell with several matches (the line under the grid says so). */
    function rowsWithChoices() {
        var looked = gridVariables().filter(function (v) { return v.modifiers && v.modifiers.lookups && v.modifiers.lookups.length; });
        if (!looked.length) return 0;
        return modelRows().filter(function (row) { return looked.some(function (v) { return !!choiceOf(v, row); }); }).length;
    }
    /** A variable's steps on a row: the app's answer, or pending (asked now) while it is worked out. */
    function stepAnswer(row, name) {
        var sig = rowSig(row);
        var had = stepAnswers.get(row);
        if (had && had.sig === sig) return had.answers[name] || { failed: 'not worked out' };
        if (stepAsked.get(row) !== sig) {
            stepAsked.set(row, sig);
            var id = stepNextId++;
            stepRowsById.set(id, { row: row, sig: sig });
            stepQueue.push({ id: id, values: rowValues(row) });
            if (!stepTimer) stepTimer = setTimeout(sendStepQueue, 0);
        }
        return { pending: true };
    }
    var stepSettlers = [];             // { row, done }: a Tab waiting for this row's answer
    /** After an edit: a promise kept once the row's steps are answered (null when nothing is to wait for), so a Tab
     *  that landed on a cell the template has just filled moves on, and one that passed a cell it no longer fills goes
     *  back to it (dbmn-table `settle`; Tab itself never waits). */
    function stepsSettle(row) {
        // (only a chain that reads another value, @picked, can be filled or freed by an edit elsewhere on the row)
        var stepped = gridVariables().filter(function (v) { var p = gridParsed(v); return p && p.steps && /@/.test(String(p.steps)); });
        if (!stepped.length || !stepAnswer(row, stepped[0].name).pending) return null;
        return new Promise(function (done) { stepSettlers.push({ row: row, done: done }); });
    }
    function sendStepQueue() {
        stepTimer = null;
        var vscode = getVscode && getVscode();
        while (stepQueue.length) {
            var rows = stepQueue.splice(0, 2000);
            if (vscode) vscode.postMessage({ type: 'template.steps', rows: rows });
        }
    }
    /** The app's answers (run-batch.controller `template.steps`): kept by row, and the rows checked again. */
    function stepsAnswered(message) {
        (message && message.rows || []).forEach(function (r) {
            var asked = stepRowsById.get(r.id);
            stepRowsById.delete(r.id);
            if (!asked) return;
            stepAnswers.set(asked.row, { sig: asked.sig, answers: r.answers || {} });
        });
        stepSettlers = stepSettlers.filter(function (s) {
            var had = stepAnswers.get(s.row);
            if (!had || had.sig !== rowSig(s.row)) return true;
            s.done();
            return false;
        });
        clearTimeout(stepRefresh);
        stepRefresh = setTimeout(function () {
            // (rows loaded open on the rows to fix once their steps are worked out; after that, the rows shown stay)
            if (stepsWaiting()) return;
            var afterLoad = csvState.gridStepsAfterLoad;
            csvState.gridStepsAfterLoad = false;
            if (csvState && csvState.gridDataModel && csvState.gridDataModel.length) refreshGridIssues(afterLoad ? undefined : { keepRows: true });
            var table = document.getElementById('validateGrid');
            if (table && Array.isArray(table.rows)) table.rows = table.rows;   // (calculated cells drawn with their values)
        }, 30);
    }
    /** A variable's chain as the run reads it (#30: a chain Map replaced this run is in the value already: the
     *  template's own steps are left out, never both). */
    function gridParsed(variable) {
        var mods = variable.modifiers || {};
        var parsed = mods.parsed || parseModifiersForGrid(variable.modifierString || '', variable.dataType).parsed;
        if (parsed && parsed.steps && csvState.replacedChains && csvState.replacedChains.indexOf(variable.name) >= 0) parsed = Object.assign({}, parsed, { steps: undefined });
        return parsed;
    }
    /** Does a blank cell's chain fill it on this row (`list:'A' 'B' | if:@picked=@ordered 'OK'`)? Then it is not
     *  Required: a blank is judged after the steps, as the run sends it. Until the app answers it counts as blank
     *  (the rows are checked again when it does). */
    /** A blank cell whose steps the app has not answered on yet. */
    function stepsPending(variable, row) {
        var parsed = gridParsed(variable);
        return !!(parsed && parsed.steps && stepAnswer(row, variable.name).pending);
    }
    /** A cell filled from other fields, and its lookup has nothing for them: its reason is shown, not "empty". */
    function lookupFailed(variable, row) {
        var lookup = variable.modifiers && variable.modifiers.lookups && variable.modifiers.lookups[0];
        return !!(lookup && lookup.filled && stepAnswer(row, variable.name).failed !== undefined);
    }
    function stepsFillBlank(variable, row) {
        var parsed = gridParsed(variable);
        if (!parsed || !parsed.steps) return false;
        var answer = stepAnswer(row, variable.name);
        return !answer.pending && answer.failed === undefined && answer.value !== undefined && answer.value !== null && String(answer.value).trim() !== '';
    }
    /**
     * The value a variable's steps give on a row whatever is typed in its cell (`list:'ERROR' 'DIRTY' | if:@picked=@ordered
     * 'OK'` on a full pick: OK), or null. Worked out by the app with the row's other steps (`fixed`); null until it answers.
     */
    function fixedValue(v, row) {
        var had = stepAnswers.get(row);
        if (!had || had.sig !== rowSig(row)) return null;
        var answer = had.answers[v.name];
        return answer && answer.fixed && answer.value !== undefined && answer.value !== null ? String(answer.value) : null;
    }
    /**
     * A cell the template fills on its row shows what is sent, quiet as a calculated value, and isn't edited or offered a
     * list there (James, 2026-12-17: "we only offer list when qty is <"). What was typed is kept: change the row (the pick
     * short again) and it is back, the list with it.
     */
    function filledByTemplate(column, v, col) {
        var parsed = gridParsed(v);
        if (!parsed || !parsed.steps) return;
        var render = column.render;
        column.choices = function (row) {
            var choice = choiceOf(v, row);
            if (!choice) return null;
            var own = row[col] == null ? '' : String(row[col]);
            return { options: choice.options, value: choice.picked, text: choice.own ? choice.picked : own + ' → ' + choice.picked };
        };
        column.editable = function (row) { return fixedValue(v, row) === null; };
        column.render = function (value, row) {
            var fixed = fixedValue(v, row);
            if (fixed !== null) return fixed;
            return render ? render(value, row) : value;
        };
        var cell = column.cell;
        column.cell = function (td, value, row) {
            if (cell) cell(td, value, row);
            var fixed = fixedValue(v, row) !== null;
            td.classList.toggle('grid-filled-by-template', fixed);
            if (fixed) td.title = 'Filled by the template on this row: ' + parsed.steps;
        };
    }
    /** A calculated cell: what its steps give on the row; blank until its inputs have values, or when it can't be. */
    function calculatedValue(v, row) {
        var had = stepAnswers.get(row);
        if (!had || had.sig !== rowSig(row)) return '';
        var answer = had.answers[v.name];
        return answer && answer.value !== undefined && answer.value !== null ? String(answer.value) : '';
    }

    /** Why a date cell can't be sent: the format it was read in (Map's Source), or that its column is day-or-month. */
    function dateProblem(variableName) {
        var coercion = window.DTTypeCoercion;
        var format = csvState.sourceTypes && csvState.sourceTypes[variableName];
        var decided = csvState.dateFormats && csvState.dateFormats[variableName];
        if (format === 'auto_date' && decided && decided.mixed) {
            return 'some dates in this column are day first and some month first: choose DD/MM/YYYY or MM/DD/YYYY on Map';
        }
        if (format === 'auto_date' && decided && decided.ambiguous) {
            return 'day or month first? Every date in this column could be either: choose DD/MM/YYYY or MM/DD/YYYY on Map';
        }
        if (format === 'auto_date' && decided && decided.format && coercion) {
            return 'not a date in ' + coercion.sourceFormatLabel(decided.format) + ' (as Auto-detect read this column)';
        }
        if (format && coercion && coercion.DATE_SOURCE_FORMATS.indexOf(format) >= 0) {
            return 'not a date in ' + coercion.sourceFormatLabel(format) + ' (its Source format on Map)';
        }
        return 'not a date: YYYY-MM-DD';
    }

    function validateDataModelRow(rowData, rowIndex) {
        var rowErrors = [];
        if (!csvState.gridTemplateVariables) return rowErrors;
        // Notes on cells (not to fix): a lookup's value found more than once, the first row used
        if (!csvState.gridCellNotes) csvState.gridCellNotes = new Map();
        csvState.gridCellNotes.delete(rowIndex);

        // (the inputs first, then what is worked out from them: only an input is ever Invalid, counted once)
        var order = csvState.gridTemplateVariables.map(function (v, i) { return i; });
        order.sort(function (a, b) { return (isCalculatedVar(csvState.gridTemplateVariables[a]) ? 1 : 0) - (isCalculatedVar(csvState.gridTemplateVariables[b]) ? 1 : 0); });
        order.forEach(function (colIndex) {
            var variable = csvState.gridTemplateVariables[colIndex];
            if (!variable || !variable.modifiers) return;

            var mods = variable.modifiers;
            var dataType = variable.dataType;
            var value = rowData[colIndex] == null ? '' : String(rowData[colIndex]);
            var say = function (error, extra) { rowErrors.push(Object.assign({ row: rowIndex, col: colIndex, variable: variable.name, value: value, error: error }, extra || {})); };
            // Map's formula failed this row at Next (dobermann#30: a lookup that didn't find the value, a formula that
            // couldn't be worked out), while the cell still holds what it was given: fixed by typing another value
            var mapFailed = csvState.translatedFailures && csvState.translatedFailures[variable.name] && csvState.translatedFailures[variable.name][rowIndex];
            if (mapFailed && String(mapFailed.value === null || mapFailed.value === undefined ? '' : mapFailed.value) === String(value)) {
                say(mapFailed.error);
                return;
            }
            if (mods.problem) {
                say('— ' + mods.problem);
                return;
            }
            var parsed = gridParsed(variable);
            var calculated = isCalculatedVar(variable);
            if (calculated) {
                // Blank, and nothing red, until its inputs have values; an input with something to fix is said there only
                var inputs = (variable.refs || []).map(function (name) { return gridVariables().findIndex(function (g) { return g.name === name; }); }).filter(function (i) { return i >= 0; });
                if (inputs.some(function (i) { return rowData[i] == null || String(rowData[i]).trim() === ''; })) return;
                if (inputs.some(function (i) { return rowErrors.some(function (e) { return e.col === i; }); })) return;
            } else {
                // A blank: optional ones may be (opt, null, a blank filled); a required one is the blank-cell check's
                // (Required), except a yes/no, which the run can't send blank (dobermann#29: "maybe", or blank)
                var isBlank = (mods.noTrim ? value : value.trim()) === '';
                if (isBlank && !rules().blankIsFine(parsed) && !isBooleanVar(variable) && !stepsFillBlank(variable, rowData) && !lookupFailed(variable, rowData)) return;
            }

            // dobermann#29: the run's verdict, asked of the run's reader (template-rules.js): the steps as written (worked
            // out by the app, as the run does: stepAnswer), the type reading the result, its checks. Validate's own words
            // for a lookup and a date's format
            var type = dataType === 'list' || dataType === 'lookup' ? 'string' : (dataType === 'integer' || dataType === 'int' ? 'number' : dataType);
            var verdict = rules().applyModifiers(value, type || 'string', parsed, {
                calculated: calculated,
                steps: function () { return stepAnswer(rowData, variable.name); },
                // (a check that names another variable, `number <=@ordered`: that variable's cell in this row)
                refValue: function (name) {
                    var at = gridVariables().findIndex(function (g) { return g.name === name; });
                    return at >= 0 ? rowData[at] : undefined;
                }
            });
            // (asked of the app: nothing is said of the cell until its answer comes; Next waits for it: stepsWaiting)
            if (verdict.pending) return;
            if (!verdict.success) {
                say(calculated ? "couldn't work out: " + verdict.error
                    : type === 'date' && verdict.stage === 'type' ? dateProblem(variable.name)
                    : isBooleanVar(variable) && verdict.stage === 'type' ? (isBlank ? 'a yes/no: tick it, or untick it for no' : 'not a yes/no: true or false, yes or no')
                    : verdict.error);
                return;
            }
            // Notes on cells (not to fix): a lookup's value found more than once, the first row used
            (verdict.notes || []).forEach(function (note) {
                var notes = csvState.gridCellNotes.get(rowIndex) || [];
                notes.push({ col: colIndex, note: note });
                csvState.gridCellNotes.set(rowIndex, notes);
            });
        });

        return rowErrors;
    }

    /**
     * GitHub Issue #223: every row's rules, checked a slice at a time (the page stays usable on
     * a big file), the Next button showing how far; then the empty required cells, once.
     */
    function validateDataModelInBackground() {
        const rows = modelRows();
        if (rows.length === 0) {
            finalizeVirtualGridPopulate();
            return;
        }
        const BATCH_SIZE = 5000;
        const total = rows.length;
        csvState.gridValidationErrors = new Map();
        let offset = 0;
        showGridLoadProgress(total);
        function processBatch() {
            const end = Math.min(offset + BATCH_SIZE, total);
            for (let i = offset; i < end; i++) {
                const errors = validateDataModelRow(rows[i], i);
                if (errors.length > 0) csvState.gridValidationErrors.set(i, errors);
            }
            offset = end;
            updateGridLoadProgress(offset, total);
            if (offset < total) requestAnimationFrame(processBatch);
            else finalizeVirtualGridPopulate();
        }
        requestAnimationFrame(processBatch);
    }

    /** The load's checks are done: the rules found are kept, the empty cells added, drawn once. */
    function finalizeVirtualGridPopulate() {
        hideGridLoadProgress();
        csvState.gridLoadErrors = null;
        // (rows whose steps the app is still working out: checked again, as loaded, when its answers come)
        csvState.gridStepsAfterLoad = stepsWaiting() > 0;
        refreshGridIssues({ reuseRuleErrors: true });
        updateDataSourceFromGrid();
    }

    /** The line under the grid while rows load; then what it shows. */
    function updateGridRowCount(loaded, total) {
        const hint = document.querySelector('#csvDataValidationStep .grid-hint');
        if (!hint) return;
        if (loaded < total) hint.textContent = `Loading rows... ${loaded} of ${total}`;
        else updateGridHint();
    }

    /** The line under the grid: what it is showing, and how many rows need fixing. */
    function updateGridHint() {
        const hint = document.querySelector('#csvDataValidationStep .grid-hint');
        if (!hint) return;
        const total = rowTotal();
        const bad = csvState.gridErrorRows ? csvState.gridErrorRows.size : 0;
        const rows = n => `${n.toLocaleString()} row${n === 1 ? '' : 's'}`;
        const fix = ' Fix the highlighted cells, or delete a row from its number.';
        const status = csvState.gridStatusFilter;   // null: INVALID and VALID both shown
        const only = value => !!status && status.length === 1 && status[0] === value;
        const cols = Array.from(csvState.gridColFilter || []).sort((a, b) => a - b);
        const table = gridTable();
        const shown = table && Array.isArray(table.rows) ? table.rows.length - (modelRows().length - total) : total;
        if (total === 0 && runTable()) {
            hint.textContent = runsBlank() ? 'Execute sends one request with nothing filled in. Type a row, or paste rows from a spreadsheet.' : 'Type a row, or paste rows from a spreadsheet.';
        } else if (bad === 0 && shown < total) {
            // (the last one fixed: the rows shown stay until Next, or until a filter is chosen again)
            hint.textContent = `All fixed: showing ${rows(shown)} of ${total.toLocaleString()}.`;
        } else if (bad === 0) {
            hint.textContent = `${rows(total)}. Edit any cell, or delete a row from its number.`;
        } else if (cols.length && !only('valid') && !(status && !status.length)) {
            // (a column's count on: the rows with something to fix there; every such row is INVALID)
            const where = cols.map(col => (gridVariables()[col] || {}).name || `column ${col + 1}`).join(' or ');
            hint.textContent = `Showing the ${rows(shown)} with something to fix in ${where}, of ${total.toLocaleString()}.${shown ? fix : ''}`;
        } else if (only('invalid')) {
            // (rows fixed since the filter was set stay in view until Next, or until a filter is chosen again)
            const fixed = table && Array.isArray(table.rows) ? Math.max(0, shown - bad) : 0;
            hint.textContent = `Showing the ${rows(bad)} that ${bad === 1 ? 'needs' : 'need'} fixing${fixed ? `, and ${rows(fixed)} fixed since` : ''}, of ${total.toLocaleString()}.${fix}`;
        } else if (only('fixed')) {
            hint.textContent = `Showing the ${rows(shown)} fixed, of ${total.toLocaleString()}.`;
        } else if (only('valid')) {
            hint.textContent = `Showing the ${rows(shown)} with nothing to fix, of ${total.toLocaleString()}.`;
        } else if (status || cols.length) {
            // (a filter that leaves nothing: VALID with a column's count, or no Status line ticked)
            hint.textContent = `Showing ${rows(shown)} of ${total.toLocaleString()}.`;
        } else {
            hint.textContent = `${rows(total)}, ${bad.toLocaleString()} to fix (highlighted).`;
        }
        const several = rowsWithChoices();
        if (several) hint.textContent += ` ${rows(several)} ${several === 1 ? 'has' : 'have'} more than one match: the first is used unless you pick another.`;
    }

    // =========================================================================
    // Validate: one check of every row (GitHub Issue #247 follow-up)
    // =========================================================================

    /**
     * Check EVERY row — required cells left empty, and each column's rules (type, >=0, …) —
     * and make the grid show the result: cell highlights, the rows to fix (the errors filter, on
     * unless the user cleared that filter), the hint line and the step bar. Runs on load, after a
     * delete, a paste or an undo, shortly after an edit, and when Next is pressed (which then
     * stops or goes on from what this returns). Nothing goes to the footer.
     *
     * Returns { valid, rowCount, lines } — lines name each column's problem for the
     * "Can't continue yet" modal.
     */
    function refreshGridIssues(options) {
        clearTimeout(issueRefreshTimer);
        if (!csvState.gridTemplateVariables) return { valid: true, rowCount: 0, lines: [] };

        const blank = validateGridForBlankCells();
        let ruleErrors;
        if (options && options.reuseRuleErrors && csvState.gridValidationErrors) {
            ruleErrors = [];
            csvState.gridValidationErrors.forEach(list => { ruleErrors.push(...list); });
        } else {
            ruleErrors = validateGridData().errors;
        }
        highlightBlankCells(blank.blankCells);

        const rows = new Set();
        blank.blankCells.forEach(c => rows.add(c.row));
        ruleErrors.forEach(e => rows.add(e.row));
        // (a row only waiting for the app's answer on its steps was never Invalid: it is not Fixed when the answer comes)
        const judged = new Set();
        blank.blankCells.forEach(c => { if (!c.pending) judged.add(c.row); });
        ruleErrors.forEach(e => { if (!e.pending) judged.add(e.row); });
        noteInvalidRows(judged);
        if (options && options.keepRows) keepIssueRows(rows);
        else setIssueRows(rows);   // (draws the rows, with their marks)
        updateGridHint();

        if (window.ExecuteCount) window.ExecuteCount.changed();

        // (Next waits while the app works out a template's steps on some rows)
        const waiting = stepsWaiting();
        const lines = describeIssues(blank.blankCells, ruleErrors);
        if (waiting) lines.push(`Working out the steps on ${waiting.toLocaleString()} row${waiting === 1 ? '' : 's'}…`);
        return { valid: rows.size === 0 && waiting === 0, rowCount: rows.size, lines };
    }

    let issueRefreshTimer = null;

    /**
     * After an edit: wait until typing stops, then check every row again. The marks and counts follow, but the
     * rows shown stay: a row fixed never leaves the view by itself. James, 2026-11-30: "when we're editing values
     * we shouldn't filter out the one we've just fixed… I just don't want it to until I press next… I want to see
     * all the things I fixed." (It used to leave once the grid lost the keys, which a Tab or a menu could do for a
     * moment: "sometimes it filters it out, sometimes it doesn't".) The rows are filtered again by Next, and by
     * choosing a filter.
     */
    function scheduleGridIssueRefresh() {
        if (csvState.modalStep !== 3) return;
        const next = document.getElementById('csvNextBtn');
        if (next && next.dataset.loadingProgress === 'true') return;   // the load ends with a full check
        clearTimeout(issueRefreshTimer);
        issueRefreshTimer = setTimeout(() => refreshGridIssues({ keepRows: true }), 600);
    }

    /**
     * The rows to fix, counted and marked, after an edit: the rows shown stay (less any deleted, plus any that now need
     * fixing), the last one fixed too. James, 2026-12-21: "once I fix this invalid one, I do not want this to disappear
     * … just show me that it's fixed … and then allow me to hit next. I don't need to see all the other records."
     * With no filter on, or none of the rows shown left (the last one deleted), every row shows.
     */
    function keepIssueRows(rows) {
        const table = document.getElementById('validateGrid');
        const filtered = anyGridFilter() && !!table;
        const before = filtered ? new Set(table.rows) : null;
        const model = modelRows();
        const shown = filtered ? model.filter((row, i) => before.has(row) || isEmptyLast(i) || (rows.has(i) && rowPasses(i))) : model;
        if (rows.size === 0 && (!filtered || shown.length === 0)) {
            hideErrorFilter();
            return;
        }
        csvState.gridErrorRows = rows;
        placeRows();
        if (table) {
            table.rows = shown;   // drawn again, marks and all
            refreshHeads();
            updateGridTools();
        }
        refreshStepper();
    }

    /**
     * The rows to fix become the errors filter's rows. Rows loaded (a file, a paste, a run) open
     * on the rows to fix, unless the user cleared that filter; rows typed in stay in view, every one
     * (a row being typed, or the one before it, never disappears), with Status's INVALID filter a click away.
     */
    function setIssueRows(rows) {
        if (rows.size === 0) {
            hideErrorFilter();
            return;
        }
        csvState.gridErrorRows = rows;
        setErrorFilter(csvState.gridErrorFilterTouched ? !!csvState.gridErrorFilterActive : !!csvState.gridRowsLoaded);
        refreshStepper();
    }

    function refreshStepper() {
        setTimeout(function () { if (window.BatchStepper) window.BatchStepper.refresh(); }, 0);
    }

    /**
     * One line per column and problem, for the modal:
     * "product.supplier.gln — empty in 3 rows", "quantityOnHand — must be ≥ 0 in 1 row".
     */
    function describeIssues(blankCells, ruleErrors) {
        const vars = csvState.gridTemplateVariables || [];
        const groups = new Map();
        const add = (key, label, row) => {
            if (!groups.has(key)) groups.set(key, { label, rows: new Set() });
            groups.get(key).rows.add(row);
        };
        blankCells.forEach(c => {
            const name = (vars[c.col] && vars[c.col].name) || `column ${c.col + 1}`;
            add(`blank|${name}`, `${name} — empty`, c.row);
        });
        ruleErrors.forEach(e => {
            const name = e.variable || (vars[e.col] && vars[e.col].name) || `column ${e.col + 1}`;
            add(`rule|${name}|${e.error}`, `${name} — ${e.error}`, e.row);
        });
        return Array.from(groups.values()).map(g => `${g.label} in ${g.rows.size.toLocaleString()} row${g.rows.size === 1 ? '' : 's'}`);
    }

    // =========================================================================
    // The rows to fix: Status's INVALID line, on its heading's filter (slice 5, #470: it replaced the footer's
    // Filter Errors / Show All); the toolbar's funnel shows every row
    // =========================================================================

    /** Only the rows to fix (Status: INVALID), or every row. */
    function setErrorFilter(on) {
        csvState.gridErrorFilterActive = !!on;
        csvState.gridStatusFilter = on ? ['invalid'] : null;
        showGridRows();
    }

    /** Nothing to fix: no filter, every row shows. */
    function hideErrorFilter() {
        refreshStepper();
        csvState.gridErrorRows = null;
        csvState.gridErrorFilterActive = false;
        csvState.gridStatusFilter = null;
        csvState.gridColFilter = new Set();
        showGridRows();
    }

    /** Leaving Validate while its rows are still being checked (nothing is drawn a slice at a time any more). */
    function cancelChunkedRender() {
        if (csvState.gridRenderAbortController) {
            csvState.gridRenderAbortController.abort();
            csvState.gridRenderAbortController = null;
            hideGridLoadProgress();
            csvState.gridLoadErrors = null;
        }
    }

    // =========================================================================
    // GitHub Issue #223: Step Transition Progress + Batched Functions
    // =========================================================================

    /**
     * Show stacked progress bars in a step's content area during step transitions.
     * Reuses the same HTML structure and CSS classes as dt-data-ingestion.js file loading progress.
     * @param {string} containerId - DOM id of the step content container
     * @param {Array<{id: string, label: string}>} stages - Stage definitions
     * @returns {{ update: Function, complete: Function, cancel: Function }}
     */
    function showStepTransitionProgress(containerId, stages) {
        var container = document.getElementById(containerId);
        if (!container) return null;

        // Save original content for restoration
        var originalContent = container.innerHTML;

        // Inject stacked progress bars (same pattern as showProgressInDropzone)
        container.innerHTML =
            '<div class="csv-file-processing">' +
            '<div class="csv-processing-stages">' +
            stages.map(function (stage) {
                return '<div class="csv-stage-item" id="stage-' + stage.id + '">' +
                    '<div class="csv-stage-header">' +
                    '<span class="csv-stage-label">' + stage.label + '</span>' +
                    '<span class="csv-stage-status pending" id="status-' + stage.id + '">Pending</span>' +
                    '</div>' +
                    '<div class="csv-stage-progress-wrapper">' +
                    '<div class="csv-stage-progress-bar" data-stage-id="' + stage.id + '">' +
                    '<div class="csv-stage-progress-fill" id="progress-' + stage.id + '" style="width: 0%"></div>' +
                    '</div>' +
                    '<span class="csv-stage-percentage" id="percent-' + stage.id + '"></span>' +
                    '</div>' +
                    '</div>';
            }).join('') +
            '</div>' +
            '</div>';

        function updateStage(stageId, percentage, label) {
            var statusEl = document.getElementById('status-' + stageId);
            var progressEl = document.getElementById('progress-' + stageId);
            var percentEl = document.getElementById('percent-' + stageId);
            var stageEl = document.getElementById('stage-' + stageId);
            if (!statusEl || !progressEl || !percentEl || !stageEl) return;

            stageEl.classList.remove('stage-active', 'stage-complete');
            if (percentage === 0) {
                statusEl.textContent = 'Pending';
                statusEl.className = 'csv-stage-status pending';
                percentEl.textContent = '';
                percentEl.className = 'csv-stage-percentage';
            } else if (percentage > 0 && percentage < 100) {
                statusEl.textContent = label || 'In Progress';
                statusEl.className = 'csv-stage-status in-progress';
                percentEl.textContent = percentage + '%';
                percentEl.className = 'csv-stage-percentage';
                progressEl.style.width = percentage + '%';
                stageEl.classList.add('stage-active');
            } else if (percentage >= 100) {
                statusEl.textContent = label || 'Complete';
                statusEl.className = 'csv-stage-status complete';
                percentEl.textContent = '';
                percentEl.className = 'csv-stage-percentage complete';
                progressEl.style.width = '100%';
                stageEl.classList.add('stage-complete');
            }
        }

        function restore() {
            if (container) {
                container.innerHTML = originalContent;
            }
        }

        return {
            update: updateStage,
            complete: restore,
            cancel: restore
        };
    }

    /**
     * Batched version of applySourceFormatToRows — processes 5000 rows per rAF.
     * Called from dt-type-coercion.js during Step 2→3 transition.
     * @param {string[]} headers
     * @param {string[][]} rows
     * @param {Array} templateVars
     * @param {Function} onProgress - (processed, total)
     * @param {Function} onComplete - (convertedRows)
     */
    function applySourceFormatToRowsBatched(headers, rows, templateVars, onProgress, onComplete) {
        // Delegate to DTTypeCoercion for the actual conversion logic
        if (window.DTTypeCoercion && window.DTTypeCoercion.applySourceFormatToRowsBatched) {
            window.DTTypeCoercion.applySourceFormatToRowsBatched(headers, rows, templateVars, onProgress, onComplete);
        } else {
            // Fallback: apply synchronously
            if (window.DTTypeCoercion && window.DTTypeCoercion.applySourceFormatToRows) {
                var result = window.DTTypeCoercion.applySourceFormatToRows(headers, rows, templateVars);
                if (onProgress) onProgress(rows.length, rows.length);
                if (onComplete) onComplete(result);
            } else {
                if (onComplete) onComplete(rows);
            }
        }
    }

    /**
     * populateGridFromMappedData a slice at a time (5,000 rows a frame), telling how far: the
     * Map → Validate step's progress bars (dt-type-coercion.js).
     * @param {Object} parsedData - { headers, rows }
     * @param {Array} templateVariables
     * @param {Function} onProgress - (processed, total)
     * @param {Function} onComplete - ()
     */
    function populateGridFromMappedDataBatched(parsedData, templateVariables, onProgress, onComplete) {
        if (!parsedData || !templateVariables || templateVariables.length === 0) {
            if (onComplete) onComplete();
            return;
        }
        if (!csvState.gridInitialized && csvState.endpointConfig) initializeDataEntryGrid(csvState.endpointConfig);
        if (!csvState.gridInitialized || !csvState.gridTemplateVariables) {
            if (onComplete) onComplete();
            return;
        }
        const sources = gridColumnSources(parsedData.headers || csvState.currentHeaders || [], templateVariables);
        const rows = parsedData.rows || [];
        fileRowOf = new WeakMap();
        const gridData = [];
        const BATCH_SIZE = 5000;
        let offset = 0;
        function processBatch() {
            const end = Math.min(offset + BATCH_SIZE, rows.length);
            for (let r = offset; r < end; r++) { const made = gridRowFrom(rows[r], sources); fileRowOf.set(made, r); gridData.push(made); }
            offset = end;
            if (onProgress) onProgress(offset, rows.length);
            if (offset < rows.length) {
                requestAnimationFrame(processBatch);
            } else {
                startGridRows(gridData);
                if (onComplete) onComplete();
            }
        }
        requestAnimationFrame(processBatch);
    }

    /**
     * validateDataModelInBackground, telling how far (the step's progress bars, not the Next button).
     * @param {Function} onProgress - (processed, total)
     * @param {Function} onComplete - ()
     */
    function validateDataModelInBackgroundBatched(onProgress, onComplete) {
        const rows = modelRows();
        if (rows.length === 0) {
            finalizeVirtualGridPopulate();
            if (onComplete) onComplete();
            return;
        }
        const BATCH_SIZE = 5000;
        const total = rows.length;
        csvState.gridValidationErrors = new Map();
        csvState.gridLoadErrors = [];
        let offset = 0;
        function processBatch() {
            const end = Math.min(offset + BATCH_SIZE, total);
            for (let i = offset; i < end; i++) {
                const errors = validateDataModelRow(rows[i], i);
                if (errors.length > 0) csvState.gridValidationErrors.set(i, errors);
            }
            offset = end;
            if (onProgress) onProgress(offset, total);
            if (offset < total) {
                requestAnimationFrame(processBatch);
            } else {
                finalizeVirtualGridPopulate();
                if (onComplete) onComplete();
            }
        }
        requestAnimationFrame(processBatch);
    }

    /**
     * getGridDataAsCSV 5,000 rows a frame, telling how far (Validate → Review).
     * @param {Function} onProgress - (processed, total)
     * @param {Function} onComplete - (csvString | null)
     */
    function getGridDataAsCSVBatched(onProgress, onComplete) {
        if (!csvState.gridInitialized || !csvState.gridTemplateVariables) {
            if (onComplete) onComplete(null);
            return;
        }
        const data = modelRows();
        const layout = csvLayout();
        const csvLines = [layout.header];
        const BATCH_SIZE = 5000;
        const total = data.length;
        let offset = 0;
        let hasData = false;
        function processBatch() {
            const end = Math.min(offset + BATCH_SIZE, total);
            for (let r = offset; r < end; r++) {
                const row = data[r];
                if (!isSentRow(row)) continue;
                hasData = true;
                csvLines.push(layout.line(row));
            }
            offset = end;
            if (onProgress) onProgress(offset, total);
            if (offset < total) requestAnimationFrame(processBatch);
            else if (onComplete) onComplete(hasData ? csvLines.join('\n') : runsBlank() ? blankRunCSV(layout) : null);
        }
        if (total === 0) { if (onProgress) onProgress(1, 1); if (onComplete) onComplete(null); return; }
        requestAnimationFrame(processBatch);
    }

    // Public API - exposed on window namespace
    window.DTDataEntryGrid = {
        // Init function to receive shared state
        init: function (sharedState, vscodeFn) {
            csvState = sharedState;
            getVscode = vscodeFn;
        },

        // The lookup tables a template's lu reads (the screen gives them; Validate checks against them)
        setLookupTables,
        // #30: the app's answers for a template's steps on Validate's rows, and how many rows wait for one
        stepsAnswered,
        isNewRow,
        gridHeld: (detail) => onGridHeld({ detail }),
        stepsSettle,
        stepsPending: stepsWaiting,
        // (the value the template fills in a cell on its row, or null: drawn quiet and not edited there)
        filledValue: function (row, name) { var v = gridVariables().find(function (g) { return g.name === name; }); return v ? fixedValue(v, row) : null; },

        // Template variable extraction
        parseModifiersForGrid,
        parseTemplateVariableContent,
        extractTemplateVariablesFromEndpoint,
        analyzeGridNestingLevels,

        // The grid and its rows
        initializeDataEntryGrid,
        // Validate in Results' style (slice 5): the toolbar's switch, funnel and ¶
        setInvalidColsOnly,
        clearGridFilters,
        toggleGridSpecial,
        addGridRow,
        deleteGridRow,
        populateGridFromMappedData,
        getVanillaGridData,
        getGridDataAsCSV,
        fileValuesForRun,
        hasGridData,
        showRunRows,
        loadRunRows,
        describeRows,
        offerIn,
        filledRows,
        holdFirstCell,
        filledRowCount,
        runsBlank,
        rowTotal,
        removeEmptyGridRows,
        updateDataSourceFromGrid,
        pasteIntoGrid,

        // Tab's copying and Ctrl+D
        isInProgressiveCopyPosition,
        progressiveCopyNextLevel,
        copyFieldsFromPreviousRow,
        copyFromCellAbove,
        showProgressiveHint,
        hideProgressiveHint,
        cancelProgressiveCopy,

        // Paste that goes elsewhere
        handleGridPasteColumnMismatch,
        handleGridPasteDateTimeIssue,
        checkForUnparseableDateTimeValues,

        // Date/time formatting for inputs
        formatValueForDateInput,
        formatValueForDatetimeInput,
        formatValueForTimeInput,

        // Undo
        saveGridStateForUndo,
        undoGridChange,
        handleGridUndo,

        // Checks
        validateGridData,
        validateGridForBlankCells,
        validateDataModelRow,
        validateDataModelInBackground,
        refreshGridIssues,

        // The errors filter
        hideErrorFilter,

        // Leaving Validate mid-load
        cancelChunkedRender,

        // GitHub Issue #223: Step transition progress + batched functions
        showStepTransitionProgress,
        populateGridFromMappedDataBatched,
        validateDataModelInBackgroundBatched,
        getGridDataAsCSVBatched,
        showGridLoadProgress,
        updateGridLoadProgress,
        hideGridLoadProgress,

        // The file chosen on Source
        clearFileAndShowGrid
    };
})();
