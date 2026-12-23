// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A lookup table's script (src/screens/lookup): the table as a data-entry grid, kept a moment
 * after each change (no Save button: a query that uses the table reads it as it is now).
 *
 * The table's own pieces do the editing (shared/dbmn-table.js: add-row, row-delete,
 * edit-columns; Tab past the end starts a row). Every column is equal (James, 2026-11-23: "all
 * equal. we can lookup any column and return any other column"): a value repeated in a column is
 * amber, as a lookup there would find two rows, and nothing is refused for it. This keeps the
 * columns to five, each named differently, pastes a block from a spreadsheet as rows (adding
 * them), and says in the footer whether what shows is kept, or why not.
 */
(function () {
    'use strict';

    const vscode = acquireVsCodeApi();
    window.vscode = vscode;   // (help mode opens its docs through it)
    const $ = id => document.getElementById(id);
    const table = $('lookupTable');
    const status = $('lookupStatus');
    const count = n => Number(n || 0).toLocaleString();
    const plural = (n, word) => `${count(n)} ${word}${n === 1 ? '' : 's'}`;

    /** What the controller said: the limits, whether the table is gone, the save asked for last. */
    const ui = { limits: { columns: 5, rows: 10000 }, gone: false, seq: 0, timer: null };
    /** A column's longest name (as the store keeps it). */
    const COLUMN_MAX = 20;

    function say(text, tone) {
        status.textContent = text;
        if (tone) status.setAttribute('tone', tone); else status.removeAttribute('tone');
    }

    /** The data columns (not the row numbers), as kept: id and name, all equal. */
    function columnsNow() {
        return table.columns.map(c => ({ id: c.id, name: c.name || c.id }));
    }
    /** A column as the table shows it: a value repeated in it is amber (a lookup there finds two rows). */
    // Not sortable: the order shown is the order kept, and a value in a column twice translates to
    // the first row's (the manager for James, 2026-11-23: "if we're looking up, we pick the first
    // one"); a row is moved up or down instead (row-move: Alt+↑ / Alt+↓, right-click)
    const asShown = c => ({ id: c.id, name: c.name || c.id, unique: true, sortable: false });
    /** Why a column can't be called `name` (another has it, it's too long, or it has a space), or ''. */
    function badName(name, id) {
        const clean = String(name || '').trim();
        if (!clean) return 'A column needs a name.';
        if (clean.length > COLUMN_MAX) return `A column's name is up to ${COLUMN_MAX} characters.`;
        if (/\s/.test(clean)) return `A column's name has no spaces: ${clean.replace(/\s+/g, '_')}`;
        const other = table.columns.find(c => c.id !== id && String(c.name || c.id).trim().toLowerCase() === clean.toLowerCase());
        return other ? `Another column is called ${other.name || other.id}.` : '';
    }
    /** Why what shows can't be kept yet, or ''. */
    function problem() {
        if (table.columns.length > ui.limits.columns) return `A lookup table has up to ${count(ui.limits.columns)} columns.`;
        if (table.rows.length > ui.limits.rows) return `A lookup table has up to ${count(ui.limits.rows)} rows.`;
        return '';
    }

    /** A change: kept a moment later, once it can be (several changes in a row are kept once). */
    function changed() {
        if (ui.gone) return;
        clearTimeout(ui.timer);
        ui.timer = setTimeout(() => { ui.timer = null; save(); }, 400);
    }
    function save() {
        const why = problem();
        if (why) { say(`Not kept: ${why}`, 'warn'); return; }
        ui.seq += 1;
        say('Keeping…');
        vscode.postMessage({ type: 'lookup.save', seq: ui.seq, table: { columns: columnsNow(), rows: table.rows, searches: ui.searches || [] } });
    }

    function load(kept, limits) {
        if (limits) ui.limits = limits;
        ui.gone = false;
        table.hidden = false;
        $('lookupImport').hidden = false;
        $('lookupGone').hidden = true;
        table.columns = kept.columns.map(asShown);
        table.rows = kept.rows.map(row => Object.assign({}, row));
        // The ★'s saved searches: kept in the table's own file, so they travel with it
        ui.searches = Array.isArray(kept.searches) ? kept.searches : [];
        table.savedSearches = ui.searches;
        const why = problem();
        say(why ? `Not kept: ${why}` : `${plural(kept.rows.length, 'row')} · kept`, why ? 'warn' : '');
        // A table with no rows yet opens with one empty row, its first cell held to type or paste into
        // (James, 2026-11-23: "we should always start with one row, one empty row added already"). Kept only
        // once something is typed in it, as any change is
        if (!kept.rows.length && kept.columns.length) {
            const empty = {};
            kept.columns.forEach(c => { empty[c.id] = ''; });
            table.rows = [empty];
            setTimeout(() => table.select(0, kept.columns[0].id), 0);
        }
    }

    function gone() {
        ui.gone = true;
        clearTimeout(ui.timer);
        table.hidden = true;
        $('lookupImport').hidden = true;
        $('lookupGone').hidden = false;
        say('Deleted', 'warn');
    }

    table.emptyText = ({ searched }) => (searched ? 'No rows match the search.' : 'No rows yet: add one below, or paste a block from a spreadsheet.');
    // Every change the table makes: a cell (typed, pasted, undone), a row added or deleted, a column renamed, added or deleted
    table.addEventListener('dbmn-table-edit', () => setTimeout(changed, 0));
    table.addEventListener('dbmn-table-rows', changed);
    // A saved search added, renamed or deleted (James, 2026-11-23: "everywhere where we have a search box"): kept with the table
    table.addEventListener('dbmn-saved-change', event => {
        ui.searches = (event.detail && event.detail.searches) || [];
        table.savedSearches = ui.searches;
        changed();
    });
    table.addEventListener('dbmn-table-columns', event => {
        const d = event.detail;
        // (a column added past the limit, or named as another is: refused, and said why)
        if (d.kind === 'add' && table.columns.length >= ui.limits.columns) {
            event.preventDefault();
            say(`A lookup table has up to ${count(ui.limits.columns)} columns.`, 'warn');
            return;
        }
        const why = d.kind === 'add' || d.kind === 'rename' ? badName(d.name, d.kind === 'rename' ? d.id : null) : '';
        if (why) { event.preventDefault(); say(why, 'warn'); return; }
        // (a new column is as equal as the rest: its repeats amber too)
        setTimeout(() => { if (d.kind === 'add') { table.columns = table.columns.map(asShown); } changed(); }, 0);
    });

    /** A block from a spreadsheet: across from the cell, and down, adding rows as it needs them. */
    table.addEventListener('dbmn-table-paste', event => {
        event.preventDefault();
        const held = table.held;
        if (!held) return;
        const columns = table.columns;
        const at = Math.max(0, columns.findIndex(c => c.id === held.id));
        const lines = String(event.detail.text).replace(/\r\n?/g, '\n').split('\n');
        if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
        const rows = table.rows;
        let start = rows.indexOf(held.row);
        if (start < 0) start = rows.length;
        const room = ui.limits.rows - rows.length;
        const needed = Math.max(0, start + lines.length - rows.length);
        const adding = Math.min(needed, Math.max(0, room));
        for (let i = 0; i < adding; i++) {
            const row = {};
            columns.forEach(c => { row[c.id] = ''; });
            rows.push(row);
        }
        table.rows = rows;
        const changes = [];
        let left = 0;
        lines.forEach((line, r) => {
            const row = rows[start + r];
            line.split('\t').forEach((value, c) => {
                const column = columns[at + c];
                if (!row || !column) { left += 1; return; }
                changes.push({ row, id: column.id, value });
            });
        });
        if (changes.length) table.write(changes, 'paste');
        if (left) say(`${plural(left, 'value')} had no column or row to go in.`, 'warn');
        changed();
    });

    window.addEventListener('message', event => {
        const message = event.data || {};
        switch (message.type) {
            case 'lookup.load': load(message.table, message.limits); break;
            case 'lookup.missing': gone(); break;
            case 'lookup.saved':
                if (message.seq === ui.seq) say(`${plural(message.rows, 'row')} · kept`);
                break;
            case 'lookup.notSaved':
                if (message.seq === ui.seq) say(`Not kept: ${message.reason}`, 'error');
                break;
            default: break;
        }
    });

    // (an edit still waiting is kept first, so the import adds to the table as it shows)
    $('lookupImport').addEventListener('click', () => {
        if (ui.timer) { clearTimeout(ui.timer); ui.timer = null; save(); }
        vscode.postMessage({ type: 'lookup.import' });
    });

    if (window.Icons) window.Icons.injectIcons(document.body);
    vscode.postMessage({ type: 'lookup.ready' });
})();
