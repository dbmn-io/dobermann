// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The Hub's Settings page: its tabs, its footer's few words, and Systems as a table (James, 2026-12-28: "bring that up
 * to where the endpoints and environments tabs are now"). A setting is one line: its name, its control, a few words of
 * help. The controls themselves are hub.js's (wireSettings, applyDbmnSettings): each saves as it changes.
 *
 * Systems is a <dbmn-table>: a name typed over renames it; a name and a Type typed in the empty last row makes one (its
 * Type never changes after); the row's button deletes an unused System or merges one in use into another. The host
 * checks and asks as it always has: nothing here is final until its next state.
 *
 *   HubSettings.init({ post, warn, merge })     once: `merge(systemId)` opens the Hub's merge picker
 *   HubSettings.update(hubState)                each state: the Systems drawn again, what is being typed kept
 *   HubSettings.status(text, tone)              the footer (no text: Saved)
 *   HubSettings.offerAssistant(on)              the AI assistant tab, where the host offers it
 *   HubSettings.createFailed()                  the host refused a new System: its row stays, to put right
 */
(function () {
    'use strict';

    const TABS = [
        { id: 'runs', label: 'Runs', icon: 'play' },
        { id: 'lists', label: 'Lists', icon: 'list-filter' },
        { id: 'appearance', label: 'Appearance', icon: 'palette' },
        { id: 'systems', label: 'Systems', icon: 'server' },
        { id: 'storage', label: 'Storage', icon: 'folder' },
        { id: 'assistant', label: 'AI assistant', icon: 'sparkle' }
    ];
    // A System's Type: an API, or a database by its engine (sql-settings.ts SQL_ENGINES)
    const TYPES = [
        { value: 'api', label: 'API' },
        { value: 'postgresql', label: 'PostgreSQL' },
        { value: 'oracle', label: 'Oracle' },
        { value: 'sqlite', label: 'SQLite' }
    ];

    let ports = { post() {}, warn() {}, merge() {} };
    let tabs = null;
    let table = null;
    /** One row object per System, kept: a cell being typed in stays open when the rows are given again. */
    const rowsById = new Map();

    const text = value => String(value ?? '').trim();
    const typeNamed = label => TYPES.find(t => t.label.toLowerCase() === text(label).toLowerCase());
    const typeOf = system => (TYPES.find(t => t.value === (system.kind === 'database' ? system.engine : 'api')) || TYPES[0]).label;

    function show(id) {
        if (tabs) tabs.value = id;
        document.querySelectorAll('[data-settings-pane]').forEach(pane => { pane.hidden = pane.dataset.settingsPane !== id; });
    }

    function status(words, tone) {
        const el = document.getElementById('settingsStatus');
        if (!el) return;
        el.textContent = words || 'Saved';
        el.setAttribute('tone', words ? (tone || '') : 'ok');
    }

    /** Why a name can't be used (system-schema.ts validateShortIdentifier, which the host asks again). */
    function nameProblem(name, row) {
        if (!name) return 'A System needs a name';
        if (name.length > 16) return 'A System\'s name is 16 characters at most';
        if (!/^[a-z0-9]+$/.test(name)) return 'A System\'s name is lowercase letters and digits only';
        if (table.rows.some(r => r !== row && text(r.name).toLowerCase() === name)) return `There is already a System called ${name}`;
        return '';
    }

    /** What was typed: refused where it can't be, else kept, and the host told. */
    function onEdit(event) {
        for (const change of event.detail.changes) {
            const { row } = change;
            const value = text(change.value);
            if (change.id === 'name') {
                const name = value.toLowerCase();
                // (a new row's name taken out again: it is the empty row once more)
                const problem = !row.system && !name ? '' : nameProblem(name, row);
                if (problem) { event.preventDefault(); ports.warn(problem); return; }
                change.value = name;
            } else if (change.id === 'type' && value) {
                const type = typeNamed(value);
                if (!type) { event.preventDefault(); ports.warn(`A System's Type is ${TYPES.map(t => t.label).join(', ')}`); return; }
                change.value = type.label;
            }
        }
        const renamed = event.detail.changes.filter(c => c.id === 'name' && c.row.system && c.value !== c.old);
        renamed.forEach(c => ports.post({ type: 'renameSystem', systemId: c.row.system.id, newName: c.value }));
        const typed = event.detail.changes.map(c => c.row).filter(row => !row.system);
        // (the table writes the values once this returns)
        if (typed.length) setTimeout(() => addTyped([...new Set(typed)]), 0);
    }

    /** New rows with a name and a Type are made; one with only a name is taken on to its Type. */
    function addTyped(rows) {
        rows.forEach(row => {
            const type = typeNamed(row.type);
            if (row.sent || !text(row.name) || !type) return;
            row.sent = true;
            ports.post({ type: 'createSystem', name: row.name, systemType: type.value });
        });
        const waiting = table.rows.find(row => !row.system && text(row.name) && !typeNamed(row.type));
        const unnamed = table.rows.find(row => !row.system && !text(row.name) && text(row.type));
        if (waiting) status(`Choose a Type to add ${waiting.name}`);
        else if (unnamed) status('Name it to add it');
        else status();
        if (waiting && rows.includes(waiting) && table.contains(document.activeElement)) {
            table.select(table.shownRows.indexOf(waiting), 'type');
            table.edit({ list: true });
        }
    }

    /** The row's button: delete an unused System, merge one in use. None on a Standard one, or a row not made yet. */
    function rowAction(row) {
        const system = row.system;
        if (!system || system.scope === 'global') return null;
        if (!row.endpoints && !row.environments) {
            return { icon: 'trash-2', title: `Delete ${system.name}`, run: () => ports.post({ type: 'deleteSystem', systemId: system.id }) };
        }
        return rowsById.size > 1
            ? { icon: 'git-merge', title: `Merge ${system.name} into another System`, run: () => ports.merge(system.id) }
            : null;
    }

    function initTable() {
        table = document.getElementById('hubSystemsTable');
        if (!table) return;
        table.columns = [
            {
                id: 'name', name: 'Name', editable: row => row.system?.scope !== 'global',
                // #415: a Standard System is set up by DBMN: read only here
                cell(td, value, row) {
                    if (row.system?.scope !== 'global') return;
                    const mark = document.createElement('span');
                    mark.className = 'hub-system-standard';
                    mark.textContent = 'Standard';
                    td.title = 'Set up by DBMN';
                    td.append(mark);
                }
            },
            // (dobermann#75: set when the System is made)
            { id: 'type', name: 'Type', editable: row => !row.system, editor: { options: () => TYPES.map(t => t.label) } },
            { id: 'endpoints', name: 'Endpoints', numbers: true, editable: false },
            { id: 'environments', name: 'Environments', numbers: true, editable: false }
        ];
        table.rowAction = rowAction;
        table.addEventListener('dbmn-table-edit', onEdit);
        table.addEventListener('dbmn-table-rows', () => addTyped([]));   // (a row not made yet, deleted)
        table.rows = [];
    }

    function update(state) {
        if (!table) return;
        const count = list => (list || []).reduce((n, item) => n.set(item.systemId, (n.get(item.systemId) || 0) + 1), new Map());
        const endpoints = count(state.endpoints);
        const environments = count(state.environments);
        const systems = (state.systems || []).slice().sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        const had = JSON.stringify([...rowsById.values()].map(({ system, ...cells }) => [system.id, system.scope, cells]));
        const ids = new Set(systems.map(s => s.id));
        [...rowsById.keys()].forEach(id => { if (!ids.has(id)) rowsById.delete(id); });
        const rows = systems.map(system => {
            const row = Object.assign(rowsById.get(system.id) || {}, {
                system, name: system.name || '(unnamed)', type: typeOf(system),
                endpoints: endpoints.get(system.id) || 0, environments: environments.get(system.id) || 0
            });
            rowsById.set(system.id, row);
            return row;
        });
        const made = new Set(rows.map(row => row.name.toLowerCase()));
        const typed = table.rows.filter(row => !row.system);
        const left = typed.filter(row => !made.has(text(row.name).toLowerCase()));
        const now = JSON.stringify(rows.map(({ system, ...cells }) => [system.id, system.scope, cells]));
        if (now === had && left.length === typed.length) return;
        table.rows = [...rows, ...left];
    }

    function init(given) {
        ports = given;
        tabs = document.getElementById('settingsTabs');
        if (tabs) {
            tabs.choices = TABS;
            tabs.setHidden('assistant', true);
            tabs.addEventListener('dbmn-choices-change', event => show(event.detail.id));
        }
        initTable();
        show('runs');
        status();
    }

    function offerAssistant(on) {
        if (!tabs) return;
        tabs.setHidden('assistant', !on);
        if (!on && tabs.value === 'assistant') show('runs');
    }

    window.HubSettings = {
        init, update, status, show, offerAssistant,
        createFailed() { if (table) table.rows.forEach(row => { delete row.sent; }); }
    };
})();
