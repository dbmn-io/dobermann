// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Run Batch's page when its target is a lookup table (screens/run-batch/table-target.ts): the same steps, ending at
 * Validate, whose button loads the rows. This says whether it is one, what stops Map, and asks Load's one question:
 * a new table's name, or whether the rows are added to a table's own or replace them.
 */
(function () {
    'use strict';
    const MAX_COLUMNS = 5;
    const NAME_MAX = 30;
    const COLUMN_MAX = 20;
    /** What a lookup can't have in a bare name. */
    const NOT_IN_A_NAME = /[\s|:,'"@()={}<>\\]/g;
    const on = () => !!document.body && document.body.dataset.target === 'table';
    const run = () => window.CSVHandler;
    const target = () => (window.currentEndpointConfig && window.currentEndpointConfig.table) || { columns: [], rows: 0 };
    let waiting = null;

    /**
     * Map's first line in Import a table: what the rows go into, a new table or one there is. The one whose columns the
     * file has is picked already. Another pick matches the file to that table's columns.
     */
    function intoBox(container) {
        const { id, choices, found } = target();
        if (!choices || !choices.length) return;
        const line = document.createElement('div');
        line.className = 'map-into';
        const label = document.createElement('label');
        label.textContent = 'Load into';
        label.htmlFor = 'mapIntoTable';
        const box = document.createElement('select');
        box.id = 'mapIntoTable';
        box.append(new Option('A new table', '', false, !id),
            ...choices.map(t => new Option(`${t.name} (${t.rows.toLocaleString()} row${t.rows === 1 ? '' : 's'})`, t.id, false, t.id === id)));
        box.addEventListener('change', () => {
            const s = run().csvState;
            s.templateVariables = null;
            window.vscode.postMessage({ type: 'verifyCSVCompatibility', csvData: s.rawCSVContent, endpointId: window.currentEndpointId, intoTable: box.value });
        });
        line.append(label, box);
        if (found) {
            const why = document.createElement('span');
            why.className = 'map-into-why';
            why.textContent = 'This file has its columns';
            line.append(why);
        }
        container.prepend(line);
    }

    function mapped() {
        return ((run().csvState || {}).templateVariables || []).filter(v => v.mappedTo).map(v => v.name);
    }

    /** What stops Next on Map, or ''. */
    function mapProblem() {
        const n = mapped().length;
        if (!n) return 'Map at least one column.';
        return n > MAX_COLUMNS ? `A lookup table has up to ${MAX_COLUMNS} columns, and ${n} are mapped. Set the ones to leave out to "Select column…".` : '';
    }

    /**
     * Map's name for a new table's column, to type over: a space becomes _ as it is typed (a lookup writes the name bare).
     * An empty name, or another column's, goes back to what it was.
     */
    function nameBox(row, variable) {
        if (target().id) return;
        const box = document.createElement('input');
        box.type = 'text';
        box.className = 'map-name-box';
        box.maxLength = COLUMN_MAX;
        box.value = variable.name;
        box.spellcheck = false;
        box.setAttribute('aria-label', `Name of column ${variable.name}`);
        box.addEventListener('input', () => {
            const at = box.selectionStart;
            const clean = box.value.replace(NOT_IN_A_NAME, '_');
            if (clean !== box.value) { box.value = clean; box.setSelectionRange(at, at); }
        });
        box.addEventListener('keydown', e => { if (e.key === 'Enter') box.blur(); });
        box.addEventListener('change', () => {
            const name = box.value;
            const other = run().csvState.templateVariables.some(v => v !== variable && v.name.toLowerCase() === name.toLowerCase());
            if (!name || other) {
                run().showModalNotification('error', name ? `Another column is called ${name}.` : 'A column needs a name.');
                box.value = variable.name;
                return;
            }
            rename(row, variable, name);
        });
        row.querySelector('.variable-name').replaceChildren(box);
    }

    /** The column under its new name everywhere the page keeps it: the target's body, its row and its pick. */
    function rename(row, variable, name) {
        const old = variable.name;
        const config = window.currentEndpointConfig;
        const body = JSON.parse(config.body);
        config.body = JSON.stringify(Object.fromEntries(Object.entries(body).map(([k, v]) => [k === old ? name : k, v])));
        if (run().csvState.endpointConfig) run().csvState.endpointConfig.body = config.body;
        variable.name = name;
        row.dataset.variable = name;
        row.querySelector('.mapping-dropdown').dataset.arg = name;
        const types = run().csvState.sourceTypes || {};
        types[name] = types[old];
    }

    /** A new table's Validate shows only the columns it will have. */
    function beforeValidate() {
        if (target().id) return;
        const config = window.currentEndpointConfig;
        const names = mapped();
        const body = JSON.parse(config.body);
        window.DTDataEntryGrid.initializeDataEntryGrid({ ...config, body: JSON.stringify(Object.fromEntries(names.map(n => [n, body[n]]))) });
    }

    function send(answers) {
        return new Promise(resolve => {
            waiting = resolve;
            window.vscode.postMessage({
                type: 'runBatch.loadTable', name: answers.name, how: answers.how || 'add',
                columns: run().csvState.gridTemplateVariables.map(v => v.name),
                rows: window.DTDataEntryGrid.getVanillaGridData().map(row => row.map(v => (v === null || v === undefined ? '' : String(v))))
            });
        });
    }

    /** Validate's Load. The host closes the tab once the rows are in; anything else gives the button back. */
    async function load() {
        const table = target();
        const isNew = !table.id;
        let done = false;
        if (!isNew && !table.rows) {
            const answer = await send({});
            done = !answer.error;
            if (answer.error) run().showModalNotification('error', answer.error, { persistent: true });
        } else {
            const file = String(window.currentCSVFileName || '').replace(/\.[^.]+$/, '');
            const field = isNew
                ? { id: 'name', type: 'text', label: 'Name', value: /^pasted-data$|^converted-file$/.test(file) ? '' : file.slice(0, NAME_MAX), autoFocus: true, validate: { required: true, maxLength: NAME_MAX, message: 'The table needs a name' } }
                : { id: 'how', type: 'radio', label: `${table.name} has ${table.rows.toLocaleString()} row${table.rows === 1 ? '' : 's'}`, value: 'add', options: [{ value: 'add', label: 'Add to its rows' }, { value: 'replace', label: 'Replace its rows' }] };
            const answer = await window.DbmnModal.show({
                title: isNew ? 'New lookup table' : `Load into ${table.name}`,
                fields: [field],
                actions: [{ id: 'cancel', label: 'Cancel', variant: 'secondary' }, { id: 'load', label: 'Load', variant: 'primary', awaitsHostSubmit: true }],
                onHostSubmit: async (_action, fields) => {
                    const said = await send(fields);
                    // (a choice has nowhere to show an error under it)
                    if (said.error && !isNew) run().showModalNotification('error', said.error, { persistent: true });
                    return said.error ? { fieldErrors: { [field.id]: said.error } } : undefined;
                }
            });
            done = !!answer && answer.actionId === 'load';
        }
        if (!done) run().resetNavigationState();
    }

    window.addEventListener('message', event => {
        const m = event.data || {};
        if (m.type !== 'runBatch.tableLoaded' || !waiting) return;
        const answer = waiting;
        waiting = null;
        answer(m);
    });

    window.TableTarget = { on, intoBox, nameBox, mapProblem, beforeValidate, load };
})();
