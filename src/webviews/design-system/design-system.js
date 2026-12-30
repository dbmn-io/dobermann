// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The design system page's script (design-system-page.ts): feeds the components on show the
 * way a screen's script would, from made-up data. Only the formula builder's demo asks the host (ds.formula), which
 * works it out with the real code on the made-up rows.
 */
(function () {
    'use strict';

    const $ = id => document.getElementById(id);
    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    /* ── Steps: a wizard to walk through ── */
    const STEPS = [
        { label: 'Views' }, { label: 'Join' }, { label: 'Columns' }, { label: 'Results' }
    ];
    let current = 2;
    let reached = 2;

    function drawWizard() {
        const steps = $('dsSteps');
        const last = current === STEPS.length;
        steps.render(STEPS.map((step, i) => {
            const n = i + 1;
            return {
                status: n === current ? 'current' : n < current ? 'done' : n <= reached || n === current + 1 ? 'available' : 'pending',
                checking: n === current && last && working
            };
        }), current);
        steps.summary = ['3 views', '19 columns', '5,310 rows'];
        // On the last step the results are worked out first; then the steps shrink away behind the summary
        steps.folded = last && !working;
        $('dsBack').disabled = current === 1;
        const next = $('dsNext');
        next.textContent = last ? 'Refresh' : `Next: ${STEPS[current].label}`;
    }
    let working = false;
    let workTimer = 0;
    function go(n) {
        const was = current;
        current = Math.max(1, Math.min(STEPS.length, n));
        reached = Math.max(reached, current);
        clearTimeout(workTimer);
        working = current === STEPS.length && was !== current;
        if (working) workTimer = setTimeout(() => { working = false; drawWizard(); }, 900);
        drawWizard();
    }

    function drawWorking() {
        const working = $('dsWorking');
        // (Run file's four steps: Execute is the main button on Review, not a step)
        working.steps = ['Source', 'Map', 'Validate', 'Review'].map(label => ({ label }));
        working.render([
            { status: 'done' }, { status: 'done' }, { status: 'current', checking: true },
            { status: 'blocked', waitsFor: 'Validate' }
        ], 3);
    }

    /* ── Progress: a run to watch ── */
    let runTimer = 0;
    let threads = 8;
    let stopOnError = false;
    function run() {
        const bar = $('dsProgress');
        clearInterval(runTimer);
        const total = 501;
        let tick = 0;
        bar.removeAttribute('tone');
        const draw = () => {
            // Loading first (no estimate yet: the time taken so far), then running (the time left), then done (the time it took)
            const loading = tick < 4;
            const done = loading ? 0 : Math.min(total, (tick - 4) * 46);
            const finished = done >= total;
            const taken = `${tick}s`;
            const left = finished ? '' : `${Math.max(1, Math.ceil((total - done) / 46))}s left`;
            bar.setAttribute('phase', loading ? 'Loading input rows' : finished ? 'Done' : 'Executing');
            bar.setAttribute('count', loading ? `${(tick + 1) * 125} of ${total}` : finished ? String(total) : `${done} of ${total}`);
            bar.setAttribute('note', loading ? taken : finished ? `took ${taken}` : left);
            bar.setAttribute('value', String(loading ? (tick + 1) * 25 : Math.round(done / total * 100)));
            bar.stats = [
                // How it is being run: the two figures people go looking for. Threads can be changed here; a choice over the environment's limit is switched off
                { id: 'threads', label: 'Threads', value: threads, options: [1, 2, 4, 8, 16], max: 8, overTitle: 'This environment allows up to 8' },
                { id: 'stopOnError', label: 'Stop on next error', value: stopOnError, title: 'On: the batch stops at the next request that fails. Off: it carries on and lists the failures' },
                { label: 'Rows per request', value: '100' },
                { label: 'Started', value: '09:15:02' },
                { label: 'Taken', value: taken },
                { label: 'Left', value: loading ? 'Not known yet' : finished ? 'None' : left.replace(' left', '') },
                { label: 'Speed', value: loading || !done ? 'Not known yet' : '46 a second' },
                { label: 'Succeeded', value: String(Math.max(0, done - (done > 200 ? 3 : 0))) },
                { label: 'Failed', value: done > 200 ? '3' : '0' }
            ];
            if (finished) { bar.setAttribute('tone', 'ok'); clearInterval(runTimer); }
            tick += 1;
        };
        draw();
        runTimer = setInterval(draw, 450);
    }

    /* ── Colours: the theme's, under DBMN's names, with what each is for ── */
    const COLOURS = [
        ['editor-background', 'The page'],
        ['foreground', 'Text'],
        ['descriptionForeground', 'Quieter text, hints'],
        ['panel-border', 'Lines and outlines'],
        ['input-background', 'Fields, raised panels'],
        ['input-border', 'A field\'s outline'],
        ['button-background', 'The primary button'],
        ['button-foreground', 'Its text'],
        ['button-secondaryBackground', 'A secondary button'],
        ['textLink-foreground', 'Links, the current step'],
        ['focusBorder', 'Keyboard focus'],
        ['progressBar-background', 'Progress'],
        ['testing-iconPassed', 'Done, success'],
        ['editorWarning-foreground', 'Needs a look'],
        ['errorForeground', 'Failed, cannot be undone'],
        ['editorWidget-background', 'Menus and pop-ups'],
        ['list-hoverBackground', 'A row under the pointer']
    ];
    function drawColours() {
        // (read on the body: two hover colours are set there, and the names follow them)
        const theme = getComputedStyle(document.body);
        $('dsSwatches').replaceChildren(...COLOURS.map(([colour, use]) => {
            const name = `--dbmn-${colour}`;
            const row = el('div', 'ds-swatch');
            const swatch = el('span', 'ds-swatch-colour');
            swatch.style.setProperty('--swatch', `var(${name})`);
            const text = el('span', 'ds-swatch-text');
            const value = theme.getPropertyValue(name).trim();
            const label = el('span', 'ds-swatch-name', name);
            label.title = value ? `${name}: ${value}\nThe theme's --vscode-${colour}` : `${name} (this theme leaves --vscode-${colour} to the fallback)`;
            text.append(label, el('span', 'ds-swatch-use', use + (value ? ` · ${value}` : '')));
            row.append(swatch, text);
            return row;
        }));
    }

    /** The Hub's own theme picker (the palette button in its header), where the host has one. */
    function hubThemeButton() {
        try {
            const button = window.parent !== window && window.parent.document.getElementById('hubThemeBtn');
            return button && !button.hidden ? button : null;
        } catch (e) {
            return null;
        }
    }

    /* ── Icons: the whole list, by name ── */
    function iconButton(name, svg, note) {
        const button = el('button', 'ds-icon');
        button.type = 'button';
        button.dataset.name = name + ' ' + (note || '');
        button.title = `Copy "${name}"`;
        const glyph = el('span', 'ds-icon-glyph');
        glyph.innerHTML = svg;
        const label = el('span', 'ds-icon-name', name);
        if (note) { label.append(' '); label.append(el('small', '', note)); }
        button.append(glyph, label);
        button.addEventListener('click', () => {
            if (window.DbmnClipboard) window.DbmnClipboard.writeText(name).then(() => window.DbmnToast && window.DbmnToast.info(`Copied ${name}`));
        });
        return button;
    }
    function drawIcons() {
        const icons = window.Icons;
        if (!icons) return;
        const roles = icons.ICON_ROLES || {};
        const own = Object.keys(icons.ICONS).filter(name => !(name in roles));
        $('dsIcons').replaceChildren(...own.sort().map(name => iconButton(name, icons.icon(name))));
        $('dsRoles').replaceChildren(...Object.keys(roles).sort().map(role => iconButton(role, icons.roleIcon(role), roles[role])));
        $('dsIconCount').textContent = `${own.length} icons`;
    }
    function findIcons() {
        const words = $('dsIconFind').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        let shown = 0;
        document.querySelectorAll('#dsIcons .ds-icon, #dsRoles .ds-icon').forEach(button => {
            const hit = words.every(word => button.dataset.name.includes(word));
            button.hidden = !hit;
            if (hit && button.parentNode.id === 'dsIcons') shown += 1;
        });
        $('dsIconCount').textContent = `${shown} icons`;
    }

    /* ── The list of pieces: what exists, and where each stands ── */
    const C = 'Component', M = 'Shared module', S = 'Shared styles', R = 'Being replaced', P = 'Planned';
    const PIECES = [
        ['<dbmn-footer>', 'A screen\'s footer: actions left, progress right', C, 'Query, Run file, Console, Edit Endpoint, Edit Environment', 'shared/dbmn-footer.js'],
        ['<dbmn-actions>', 'The footer\'s buttons, the main one last', C, 'Query, Run file, Console, Edit Endpoint, Edit Environment', 'shared/dbmn-footer.js'],
        ['<dbmn-steps>', 'A wizard\'s steps in one line, and the summary they fold into', C, 'Query, Run file', 'shared/dbmn-footer.js'],
        ['<dbmn-progress>', 'The system\'s progress: the box is the bar', C, 'Console', 'shared/dbmn-footer.js'],
        ['<dbmn-status>', 'A few words of status (Saved, Not saved yet)', C, 'Edit Endpoint, Edit Environment', 'shared/dbmn-footer.js'],
        ['DbmnModal', 'Dialogs: a question, a form, an alert; headerless, a body with its own top line (a request in full, <dbmn-transaction>, size "transaction")', M, 'Every screen', 'shared/dbmn-modal.js'],
        ['Lanes', 'One grid every line shares: a gutter, a lane per view split into its runs, an end column; spreadsheet cells', S, 'Design system; Query next', 'shared/dbmn-lanes.css, shared/dbmn-lanes.js'],
        ['<dbmn-map>', 'Which column in each source is which, a line at a time: key, functions, how many agree', C, 'Design system; Run file next', 'shared/dbmn-map.js'],
        ['DbmnFormula', 'The formula builder: a formula bar with colour and lists at the cursor, every row at every step, a searchable list of functions; a calculated column in the same window; the fx button: a tile with no formula, filled in the primary button colour while it has one', M, 'Query (Join, Columns, calculated columns), Run file (Map), the endpoint\'s Request Body (beside each variable, and on its toolbar)', 'shared/dbmn-formula.js'],
        ['DbmnBodyEditor', 'The Request Body editor: its toolbar (Variable, Rules, Formula, Line, Undo, Redo, Format, the eye, full window), the template\'s suggestions and colouring, the JSON check and Format; drawn where <div data-dbmn-body-editor> is', M, 'Edit Endpoint (Request Body), an object\'s variants', 'shared/dbmn-body-editor.js'],
        ['LookupNew', 'New lookup table: a name, then up to 5 columns, each named differently, all equal', M, 'Hub (Reporting), Query (the functions\' table picker)', 'shared/lookup-new.js'],
        ['DbmnToast', 'Messages in the corner', M, 'Every screen', 'shared/dbmn-toast.js'],
        ['DbmnContextMenu', 'A right-click menu, or a menu under a button; an item may carry a picture and a quiet second line; a summary of what it is about may come first', M, 'Hub lists, tables; Query\'s join kind and slots', 'shared/dbmn-context-menu.js'],
        ['Join picture', 'Which rows a join keeps: two circles, the kept parts filled; Compare is the scale', M, 'Design system; Query\'s Join next', 'shared/relation-glyph.js (RelationGlyph.join)'],
        ['Icons', 'The one list of icons, and icons by job', M, 'Every screen', 'shared/icons.js'],
        ['DbmnActions', 'Named actions for markup (data-click)', M, 'Every screen', 'shared/dbmn-actions.js'],
        ['HelpMode', 'Help mode: click a control to read about it', M, 'Every screen', 'shared/help-mode.js'],
        ['DbmnClipboard', 'Copy to the clipboard, in every host', M, 'Every screen', 'shared/dbmn-clipboard.js'],
        ['ColumnHead', 'A table heading: sort, remove, resize, its menu', M, 'Query, Console', 'shared/column-head.js'],
        ['ColumnDrag', 'Drag a column to another place', M, 'Query, Console', 'shared/column-drag.js'],
        ['VirtualWindow', 'Draw only the rows in view', M, 'Query, Console', 'shared/virtual-window.js'],
        ['CellDetail', 'A cell\'s whole value, opened from the cell (JSON coloured); or a request\'s input rows as a table (openRows)', M, 'Query, Console, Run file (Review)', 'shared/cell-detail.js'],
        ['Status pill', 'A row\'s state as one pill everywhere: .status-pill-generic with a tone (is-quiet, is-ok, is-bad, is-warn, is-outlined-bad), Compare\'s SAME / DIFF recipe', S, 'Query (Compare), Console (Requests), Run file (Validate, Review)', 'shared/core.css'],
        ['SearchMatcher', 'The one search: words, -not, a,b, @column=value, @column=blank|null|missing (isBlank: one meaning of blank, the formulas\' too), the coloured box and its @ list; @@word in the Hub\'s lists only', M, 'Hub lists, Console, Query (Add a view, Results), <dbmn-table>', 'shared/search-matcher.js, shared/search.css'],
        ['SearchWords', 'The Hub lists\' fields and filter dialogs, over SearchMatcher (@tag=, @system=current, @ran>7d)', M, 'Hub lists', 'shared/search-words.js'],
        ['ThemePicker', 'Choosing a theme', M, 'Hub', 'shared/theme-picker.js'],
        ['SystemPicker', 'Choosing a System', M, 'Endpoint, Environment', 'shared/system-picker.js'],
        ['Buttons', '.btn, .btn-primary, .btn-secondary, .btn-danger', S, 'Every screen', 'shared/buttons.css'],
        ['Icon button with an arrow', '.dbmn-toggle-split: an icon that acts at once, and an arrow joined to it for its other choices', S, 'Console (Copy, Export)', 'shared/buttons.css'],
        ['Toggle button', '.dbmn-toggle: an icon that is on or off (aria-pressed); its name in the hover text', S, 'Query (Results: Totals, hidden characters, Filter), every table\'s ¶ beside its search (dbmn-table specialToggle; not the Hub\'s lists), Design system', 'shared/buttons.css'],
        ['<dbmn-name>', 'A report\'s name on its screen, renamed in place', C, 'Query', 'shared/dbmn-name.js'],
        ['<dbmn-tags>', 'A field of tags: Enter or a comma makes a chip, × or Backspace takes one away, tags in use offered as you type; kept lower case, each once (dobermann#74)', C, 'Object (a variant\'s tags)', 'shared/dbmn-tags.js (core.css .tag-chip-input)'],
        ['<dbmn-object-variant>', 'What a run sends: Object and Variant, two boxes of one size, each a menu; the file\'s fit in the variant\'s box, amber when another fits better (dobermann#74)', C, 'Run file (every step)', 'shared/dbmn-object-variant.js, shared/dbmn-variants.css'],
        ['<dbmn-recent-runs>', 'Recent inputs: what was entered lately, whole runs at a time. Load one, the ticked or all, or execute one', C, 'Run (its table)', 'shared/dbmn-recent-runs.js, shared/dbmn-recent-runs.css'],
        ['<dbmn-variant-picker>', 'A business object\'s variants: a button with the picked one\'s name, the variants in a menu, tags under each; editable: New variant, Rename, Make default, Delete, a dot while changed (dobermann#74)', C, 'Object (beside Body, editable), Endpoint (beside Request Body), Run file', 'shared/dbmn-variant-picker.js, shared/dbmn-variants.css'],
        ['<dbmn-saved-searches>', 'A search box\'s saved searches: a ★ drop-down beside the box', C, 'Query (Results), Console (Completed, Error), Logs, lookup tables, the Hub\'s lists', 'shared/dbmn-saved-searches.js'],
        ['Rename dialog', 'Right-click → Rename in the Hub\'s lists: reports, endpoints, environments, runs', M, 'Hub lists', 'hub/hub-tabs.js (askRename)'],
        ['Tabs in a screen', 'A screen\'s own tabs (Environment, Console): moving to <dbmn-choices>', R, 'Environment, Console', 'shared/tabs.css'],
        ['<dbmn-choices>', 'The views inside a screen, one shown: a recessed track, the open one raised; icon, word and count, the words going first when it is narrow, then the counts; small inside a panel', C, 'Design system; Edit Endpoint (Query, Headers, Body, Rules); the Console, the Environment editor and a response\'s Raw / Render / Text next', 'shared/dbmn-choices.js, shared/tabs.css'],

        ['<dbmn-table>', 'A table of rows: search, sort, move, resize, only the rows in view drawn; rows the page holds, or asked for as they scroll; hidden characters shown or not (its ¶ beside the search, specialToggle; on by itself for a blank search that finds cells only looking empty); a count and a filter on a heading (count, filter); the screen\'s own controls on its search line (addTools)', C, 'Query, Console, Run file (Validate), Edit Endpoint (query parameters, headers), the request card\'s INPUT rows, Design system, <dbmn-log>', 'shared/dbmn-table.js'],
        ['Request card', 'One request: its header, the INPUT rows behind it, Body or Details, and the response. Retired with Raw: <dbmn-transaction> is every screen\'s full request (0.5.0)', R, 'Console (the Raw window, a fallback only)', 'console/modules/raw-tab-handler.js, shared/request-preview.js'],
        ['<dbmn-transaction>', 'One request in full: its reason, Input rows, Request (Body, Details), Response (Body, Headers; JSON Lines as Lines / Pretty; HTML as Raw / Render / Text; Encoded | Decoded on either when it has base64), search, copy, fill the window, Logs, Reprocess; ↑ ↓ to the next; the screen\'s Monaco through its editor hook', C, 'Console (Requests, every tab\'s View full transaction), Run file (Review)', 'shared/dbmn-transaction.js, shared/base64-view.js, shared/dbmn-code-pane.js, shared/transaction-card.css'],
        ['<dbmn-view-editor>', 'Edit a View: its name, the columns picked from a tree, their order, the rows they are read from; Save, Save As, Delete (#468)', P, 'Console (Completed, Error, Requests)', 'shared/dbmn-view-editor.js'],
        ['<dbmn-run-heading>', 'A run\'s one line: the environment as a link, its name renamed in place, ⓘ for its details, the tabs with their counts (a change pulses once; brought up to date in place), an amber issues count on a tab', C, 'Console, Run file (Input, Requests)', 'shared/dbmn-run-heading.js, shared/tabs.css'],
        ['.dbmn-switch-stack', 'Two choices stacked in one small box (Side by side over Compact; All columns over Only diffs / Invalid only): a .toggle-group wearing it', S, 'Query, Compare, Run file (Validate)', 'shared/core.css'],
        ['DbmnRequests', 'A run\'s requests as one table, a row per request, on a host source: a click anywhere on a row opens its full transaction (<dbmn-transaction>, the clicked Request, Response or Input rows pane marked), right-click View full transaction / View logs / Reprocess', M, 'Console (Requests), Run file (Review)', 'shared/dbmn-requests.js'],
        ['<dbmn-run-details>', 'Where a run went and how it ran: the window ⓘ opens on the run heading (headers by name, variables masked, threads, error handling, lineage)', C, 'Console', 'shared/dbmn-run-details.js, shared/modals.css'],
        ['<dbmn-rules>', 'Response rules as a list: on/off, where each is saved, its Argot, Error or Warning, the reason field; Change, Delete, Override; New rule (not on a System\'s list: rules are made in the Console) (#62)', C, 'Endpoint editor (Rules), environment editor (Rules)', 'shared/dbmn-rules.js, shared/dbmn-rules.css'],
        ['<dbmn-guard-line>', 'The production guard\'s line, and its Warning frequency when it asks', C, 'Run file and Run (Execute)', 'shared/dbmn-guard-line.js'],
        ['<dbmn-dropzone>', 'The box a file is dropped on, or clicked to browse for one: Run file\'s look, for every screen that takes a file', C, 'Import / Export (Run file still draws its own)', 'shared/dbmn-dropzone.js'],
        ['<dbmn-log>', 'Log lines as a table: the newest in view, followed until you scroll up', C, 'Logs', 'shared/dbmn-log.js'],
        ['<dbmn-level>', 'How serious a log line is: an icon and a word', C, 'Logs, <dbmn-log>', 'shared/dbmn-level.js'],
        ['Rows inside a row', 'A list of records in a cell, opened inside it, with the screen\'s own buttons beside it (part of <dbmn-table>)', C, 'Console, Design system', 'shared/dbmn-table.js'],
        ['The Hub\'s pieces', 'Banner, menu, list, tabs, settings rows', P, '', '']
    ];
    function drawInventory() {
        const chip = state => el('span', 'ds-chip' + (state === C ? ' is-component' : state === R ? ' is-leaving' : state === P ? ' is-planned' : ''), state);
        const table = $('dsInventory');
        table.columns = [
            { id: 'piece', name: 'Piece' },
            { id: 'job', name: 'What it is for' },
            { id: 'state', name: 'State', render: value => chip(value) },
            { id: 'used', name: 'Used by' },
            { id: 'file', name: 'File' }
        ];
        table.rows = PIECES.map(([piece, job, state, used, file]) => ({ piece, job, state, used, file }));
    }

    /* ── Which screen is on which component ── */
    const ON = 'On it', MOVE = 'To move', WAIT = 'Waits';
    const MOVES = [
        ['Query', 'Footer and steps', ON, 'dbmn-footer, dbmn-steps', ''],
        ['Run file', 'Footer and steps', ON, 'dbmn-footer, dbmn-steps', ''],
        ['Run file', 'Table', ON, 'Validate: dbmn-table editable, amber cells with the reason on hover, a Status column (INVALID with its columns as tags, VALID) whose filter and the columns\' counts show the rows to fix; Review\'s Requests table (DbmnRequests); the run heading over both', 'Source\'s file preview draws its own'],
        ['Console', 'Footer and progress', ON, 'dbmn-footer: the run\'s buttons, then Open input in Run, Chain, Query and Rules (Copy and Export are beside the search); dbmn-progress with the run\'s figures, Threads and Stop on next error', ''],
        ['Edit Endpoint', 'Footer and status', ON, 'dbmn-footer, dbmn-status: More (a DbmnContextMenu), Save Endpoint, Run, Run file; short of room the words go, the icons stay (2026-12-23)', ''],
        ['Edit Endpoint', 'Tabs and tables', ON, 'dbmn-choices for Query, Headers, Body and Rules; dbmn-table editable (add-row="blank": an empty row always last; row-delete="end": the bin at the row\'s end; fill) for the query parameters and the headers, plain rows; each of the environment\'s headers a row with its own tick (Source: Environment), its Override button (rowAction with a label, on hover) adds an override row under it (└─, Source: Override), what is not sent struck through (2026-12-24)', ''],
        ['Edit Environment', 'Footer and status', ON, 'dbmn-footer, dbmn-status', ''],
        ['Design system', 'Table', ON, 'dbmn-table', ''],
        ['Logs', 'Footer and log', ON, 'dbmn-footer, dbmn-log', ''],
        ['Import / Export', 'Footer, steps and table', ON, 'dbmn-footer, dbmn-steps (File, Review, Done; Choose, Done), dbmn-choices for Import or Export, dbmn-table selectable and editable (only the box ticks a row), a Status column with its filter, tag chips; an update\'s two sides in DbmnModal', ''],
        ['Lookup table', 'Footer and table', ON, 'dbmn-footer, dbmn-status, dbmn-table editable (add-row, row-delete, edit-columns, every column unique)', ''],
        ['Query', 'Table', ON, 'dbmn-table, its rows asked for as they scroll; a compare\'s Status column and its marks in each cell', ''],
        ['Console', 'Table', ON, 'dbmn-table for Completed, Errors and Input (Set as Row beside a list of records); Requests through DbmnRequests on the host\'s pages; the run heading over the tabs', 'Logs draws its own; Completed, Errors and Input hold their rows in the page'],
        ['Account', 'Footer and tabs', ON, 'dbmn-footer, dbmn-status (Signed in, or what is wrong); dbmn-choices, a tab a subject; the lines are Settings\' own (.hub-setting-row)'],
        ['Settings', 'Footer, tabs and table', ON, 'dbmn-footer, dbmn-status (Saved, or what is not yet); dbmn-choices, a tab a subject; a line a setting (.hub-setting-row: its name, its control, a few words); Systems a dbmn-table editable (add-row, row-delete="end", fill)', ''],
        ['Hub', 'Banner, menu, list, tabs', WAIT, 'Its own markup and styles', 'Described and split into components as each is next worked on']
    ];
    function drawMoving() {
        const chip = state => el('span', 'ds-chip' + (state === ON ? ' is-component' : state === MOVE ? ' is-leaving' : ' is-planned'), state);
        const table = $('dsMoving');
        table.columns = [
            { id: 'screen', name: 'Screen' },
            { id: 'piece', name: 'Piece' },
            { id: 'state', name: 'State', render: value => chip(value) },
            { id: 'today', name: 'Today' },
            { id: 'next', name: 'To move it' }
        ];
        table.rows = MOVES.map(([screen, piece, state, today, next]) => ({ screen, piece, state, today, next }));
    }

    /* ── Tables: the component over 5,000 made-up rows ── */
    function drawTable() {
        const customers = ['Harbour Foods', 'Kettle and Co', 'Mill Lane Deli', 'Northside Cafe', 'Quay Street Bakery', 'The Corner Larder'];
        const items = [['A-2207', 'Olive oil 1 L'], ['A-3110', 'Sea salt 500 g'], ['B-0418', 'Espresso beans 1 kg'], ['B-0420', 'Decaf beans 1 kg'], ['C-7001', 'Paper cups 250'], ['C-7004', 'Napkins 1000']];
        const statuses = ['Open', 'Open', 'Picked', 'Shipped', 'Open', 'On hold'];
        const rows = [];
        for (let i = 0; i < 5000; i++) {
            const item = items[(i * 7) % items.length];
            const status = statuses[(i * 5) % statuses.length];
            rows.push({
                order_no: `SO-${10412 + Math.floor(i / 2)}`,
                line: (i % 2) + 1,
                customer: customers[(i * 3) % customers.length],
                item: item[0],
                description: item[1],
                qty: 6 + ((i * 11) % 60),
                placed: new Date(Date.now() - (i % 90) * 86400000 - (i % 24) * 3600000).toISOString().slice(0, 16) + 'Z',
                urgent: i % 9 === 0,
                status,
                notes: status === 'On hold' ? { reason: 'Awaiting stock', expected: '2026-11-24', contact: 'purchasing', history: ['raised', 'chased', 'confirmed'] } : ''
            });
        }
        const table = $('dsOrders');
        table.columns = [
            { id: 'order_no', name: 'order_no' }, { id: 'line', name: 'line', numbers: true }, { id: 'customer', name: 'customer' },
            { id: 'item', name: 'item' }, { id: 'description', name: 'description' }, { id: 'qty', name: 'qty', numbers: true },
            { id: 'placed', name: 'placed' }, { id: 'urgent', name: 'urgent' }, { id: 'status', name: 'status' }, { id: 'notes', name: 'notes' }
        ];
        table.rows = rows;
        // The totals row over the rows the search leaves, every column summed up (ColumnSummary): a sum, or the values
        // found most under the pointer (notes holds records: left out, as the Console leaves out a list column)
        const summed = () => {
            if (!window.ColumnSummary) return;
            const totals = {};
            table.columns.filter(c => c.id !== 'notes').forEach(c => {
                const count = window.ColumnSummary.counter();
                table.shownRows.forEach(row => count.add(row[c.id]));
                const shown = window.ColumnSummary.present(count.stats(), c.name);
                if (shown) totals[c.id] = shown;
            });
            if (!totals.order_no) totals.order_no = 'Total';
            table.totals = totals;
        };
        table.addEventListener('dbmn-table-shown', summed);
        summed();
    }

    /* ── Logs: the component over made-up lines, with more on request ── */
    const LOG_SAYS = [
        ['info', 'sign-in', 'Signed in', ''],
        ['debug', 'catalogue', 'Catalogue read: 42 endpoints, 3 environments', ''],
        ['info', 'batch', 'Batch started: 501 rows, 8 threads', ''],
        ['warn', 'batch', 'Row 212 answered slowly (4.1s)', ''],
        ['error', 'request', 'POST /orders answered 500', 'HTTP 500 Internal Server Error\n{ "message": "Order line 2: item C-7004 is not known" }\nRow 213 of 501'],
        ['info', 'batch', 'Batch finished: 498 succeeded, 3 failed', '']
    ];
    let logSeq = 0;
    function logLines(count, from) {
        const lines = [];
        for (let i = 0; i < count; i++) {
            const [level, source, message, detail] = LOG_SAYS[logSeq % LOG_SAYS.length];
            const inBatch = source === 'batch' || source === 'request';
            lines.push({
                key: `line-${++logSeq}`, time: from + i * 730, level, source, message, detail: detail || undefined,
                environment: inBatch ? 'Test' : '', run: inBatch ? { id: 'run-0412', name: 'Open orders' } : undefined
            });
        }
        return lines;
    }
    function drawLog() {
        const log = $('dsLog');
        if (!log || !window.DbmnLog) return;
        log.addEventListener('dbmn-log-shown', event => {
            const d = event.detail;
            const lines = d.shown === d.total ? `${d.total} lines` : `${d.shown} of ${d.total} lines`;
            $('dsLogNote').textContent = d.following ? `${lines} · following the newest` : `${lines} · not following${d.unseen ? ` · ${d.unseen} new` : ''}`;
        });
        log.lines = logLines(60, Date.now() - 60 * 730);
    }

    /* ── Tables: a list of records in a cell, opened inside it ── */
    function drawNested() {
        const table = $('dsNested');
        if (!table) return;
        const customers = ['Harbour Foods', 'Kettle and Co', 'Mill Lane Deli', 'Northside Cafe'];
        const items = [['A-2207', 'Olive oil 1 L'], ['A-3110', 'Sea salt 500 g'], ['B-0418', 'Espresso beans 1 kg'], ['C-7001', 'Paper cups 250'], ['C-7004', 'Napkins 1000']];
        const rows = [];
        for (let i = 0; i < 400; i++) {
            // (one order has more lines than are shown at once)
            const lineCount = i === 2 ? 140 : 1 + (i * 3) % 5;
            const lines = [];
            for (let n = 0; n < lineCount; n++) {
                const item = items[(i + n * 2) % items.length];
                lines.push({ line: n + 1, item: item[0], description: item[1], qty: 6 + ((i + n) * 11) % 60, picked: (i + n) % 3 !== 0 });
            }
            const packages = [];
            for (let n = 0; n < (i % 4 === 3 ? 0 : 1 + (i % 3)); n++) packages.push({ package: `PK-${5000 + i * 3 + n}`, kind: n % 2 ? 'Pallet' : 'Carton', weight_kg: 4 + ((i + n) * 7) % 30 });
            rows.push({ order_no: `SO-${10412 + i}`, customer: customers[(i * 3) % customers.length], lines, packages });
        }
        table.rowKey = row => row.order_no;
        table.columns = [{ id: 'order_no', name: 'order_no' }, { id: 'customer', name: 'customer' }, { id: 'lines', name: 'lines' }, { id: 'packages', name: 'packages' }];
        table.rows = rows;
    }

    /* ── Tables: rows that stay with the screen (a made-up one, which answers a moment later) ── */
    function drawPaged() {
        const table = $('dsPaged');
        if (!table) return;
        const customers = ['Harbour Foods', 'Kettle and Co', 'Mill Lane Deli', 'Northside Cafe', 'Quay Street Bakery', 'The Corner Larder'];
        const TOTAL = 100000;
        const row = i => ({ order_no: `SO-${200000 + i}`, customer: customers[(i * 5) % customers.length], qty: 1 + ((i * 13) % 97), urgent: i % 7 === 0, placed: `2026-${String(1 + (i % 11)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}` });
        // (what a controller would do with a database: here, sums in place of rows)
        const answer = (start, count, asked) => {
            const word = (asked.search || '').toLowerCase();
            let picks = null;
            if (word) { picks = []; for (let i = 0; i < TOTAL; i++) { if (row(i).customer.toLowerCase().includes(word)) picks.push(i); } }
            const total = picks ? picks.length : TOTAL;
            const at = n => {
                const k = asked.sort && asked.sort.dir === 'desc' ? total - 1 - n : n;
                return row(picks ? picks[k] : k);
            };
            const rows = [];
            for (let n = start; n < Math.min(total, start + count); n++) rows.push(at(n));
            return { rows, total };
        };
        // (no `numbers` given: qty and urgent sort as numbers because their values are numbers, and true or false)
        table.columns = [{ id: 'order_no', name: 'order_no' }, { id: 'customer', name: 'customer' }, { id: 'qty', name: 'qty' }, { id: 'urgent', name: 'urgent' }, { id: 'placed', name: 'placed' }];
        table.searchWith($('dsPagedFind'));
        let asks = 0;
        let shown = '';
        const note = () => { $('dsPagedNote').textContent = `${shown} · asked for ${asks} page${asks === 1 ? '' : 's'} so far`; };
        table.addEventListener('dbmn-table-shown', event => { shown = event.detail.text; note(); });
        table.addEventListener('dbmn-table-layout', event => { if (window.DbmnToast) window.DbmnToast.info(`Told the screen: ${event.detail.change}`); });
        table.source = {
            page: (start, count, asked) => new Promise(done => {
                asks += 1;
                setTimeout(() => { done(answer(start, count, asked)); note(); }, 350);
            })
        };
    }

    /* ── Tables: hidden characters (specialCharacters), over values that differ only in what can't be seen ── */
    function drawSpecial() {
        const table = $('dsSpecial');
        if (!table) return;
        table.style.setProperty('--table-height', '160px');
        table.columns = [{ id: 'code', name: 'code' }, { id: 'name', name: 'name' }, { id: 'city', name: 'city' }, { id: 'note', name: 'note' }];
        table.rows = [
            { code: 'C-1001', name: 'Harbour Foods', city: 'Sydney', note: 'Same in both' },
            { code: 'C-1001 ', name: 'Harbour  Foods', city: 'Sydney', note: 'A space after the code, two in the name' },
            { code: 'C-1002', name: 'Kettle\u00a0and Co', city: '\tMelbourne', note: 'A non-breaking space; a tab first' },
            { code: 'C-1003', name: 'Mill\u200bLane Deli', city: '', note: 'A zero-width space; the city empty text' },
            { code: 'C-1004', name: 'Quay Street', city: null, note: 'The city missing' }
        ];
        const on = $('dsSpecialOn');
        const pressed = () => on.getAttribute('aria-pressed') === 'true';
        table.specialCharacters = pressed();
        on.addEventListener('click', () => {
            on.setAttribute('aria-pressed', pressed() ? 'false' : 'true');
            table.specialCharacters = pressed();
        });
    }

    /* ── One request in full: a sent one with an error, and a Ready one (Review) ── */
    function drawTransaction() {
        const tx = $('dsTx');
        if (!tx) return;
        const items = from => Array.from({ length: 3 }, (_, i) => ({ gtin: `000123456${String(from + i).padStart(5, '0')}`, sku: `SKU-WOOF-002-00${i + 1}`, qty: 1428 - i * 317, uom: i === 1 ? 'BOX' : 'EA' }));
        const input = { columns: ['gtin', 'sku', 'qty', 'uom'], rows: items(201).map(r => [r.gtin, r.sku, String(r.qty), r.uom]) };
        const sent = {
            id: 'tx-2', n: 2, status: 'error', http: 422, httpText: 'Unprocessable Content', timeMs: 96, sent: '20:14:02', rowStart: 201, rowEnd: 203,
            reason: 'violates check constraint "uom_check"', method: 'POST', url: 'http://127.0.0.1:54321/functions/v1/playground/inventory',
            query: [{ name: 'upsert', value: 'true' }], requestHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'org', value: 'WOOF' }],
            responseHeaders: [{ name: 'content-type', value: 'application/json' }, { name: 'x-request-id', value: '9e3779b1' }],
            requestBody: JSON.stringify(items(201)), responseBody: JSON.stringify({ code: '23514', error: 'violates check constraint "uom_check"', row: 2 }),
            reprocess: true, edit: true, logs: true, previous: true, next: true
        };
        // (sent twice, the second time edited: the version menu, and Changes on v2)
        const first = items(201).map((r, i) => (i === 1 ? { ...r, uom: 'XX' } : r));
        const twice = {
            ...sent, requestBody: JSON.stringify(items(201)),
            versions: [
                { version: 1, current: false, status: 'error', http: 422, edited: false, requestBody: JSON.stringify(first),
                  responseBody: JSON.stringify({ code: '23514', error: 'violates check constraint "uom_check"', row: 2 }), responseHeaders: sent.responseHeaders,
                  requestHeaders: sent.requestHeaders, query: { upsert: 'true' } },
                { version: 2, current: true, status: 'error', http: 422, edited: true, requestBody: JSON.stringify(items(201)),
                  responseBody: sent.responseBody, responseHeaders: sent.responseHeaders,
                  requestHeaders: [...sent.requestHeaders, { name: 'x-batch', value: 'retry' }], query: { upsert: 'true' } }
            ]
        };
        const ready = { id: 'rq-2', n: 2, status: 'ready', rowStart: 201, rowEnd: 203, method: 'POST', url: '/functions/v1/playground/inventory',
            requestHeaders: sent.requestHeaders, requestBody: sent.requestBody, previous: true, next: true };
        let isReady = false, once = false;
        const show = () => { tx.transaction = isReady ? ready : once ? sent : twice; tx.input = input; };
        show();
        const said = $('dsTxSaid');
        const say = text => { if (said) said.textContent = text; };
        tx.addEventListener('dbmn-transaction-move', e => say(`Move ${e.detail.by > 0 ? 'down' : 'up'}: the screen gives the next one`));
        tx.addEventListener('dbmn-transaction-logs', () => say('Logs: the screen opens this request\'s logs'));
        tx.addEventListener('dbmn-transaction-reprocess', () => say('Reprocess: the host asks, send it again or Split'));
        tx.addEventListener('dbmn-transaction-resend', e => say(`Run: the edit goes to the host${e.detail.body !== undefined ? ' (its body checked as JSON)' : ''}`));
        tx.addEventListener('dbmn-transaction-token', () => say('Get new token: the host signs in to the environment again'));
        tx.addEventListener('dbmn-transaction-copied', e => say(e.detail.ok ? `Copied (${e.detail.what})` : 'Not copied'));
        // (as a window: the same request in the app's one modal, DbmnModal headerless, as the Requests table opens it)
        tx.addEventListener('dbmn-transaction-close', () => { say('Closed'); });
        const win = $('dsTxWindow');
        if (win) win.addEventListener('click', () => {
            const w = document.createElement('dbmn-transaction');
            w.setAttribute('window', '');
            w.addEventListener('dbmn-transaction-close', () => { if (window.DbmnModal) window.DbmnModal.requestDismiss(); say('Closed'); });
            if (window.DbmnModal) window.DbmnModal.show({ title: 'Transaction', headerless: true, body: w, size: 'transaction', actions: [], dismissible: true }).then(() => w.remove());
            w.transaction = tx.transaction;
            w.input = tx.input;
            w.focus();
        });
        const other = $('dsTxReady');
        if (other) other.addEventListener('click', () => { isReady = !isReady; other.textContent = isReady ? 'Show a sent request' : 'Show a Ready request'; show(); });
        const sends = $('dsTxSends');
        if (sends) sends.addEventListener('click', () => { once = !once; isReady = false; sends.textContent = once ? 'Show one sent twice' : 'Show one sent once'; show(); });
    }

    /* ── A run's details, as the host sends them (screens/console/run-details.ts) ── */
    function drawRunDetails() {
        const el = $('dsRunDetails');
        if (!el) return;
        el.details = {
            name: 'Inventory-Errors 20 Nov 20:14', environment: { name: 'DBMN Local', production: false },
            endpoint: { name: 'Inventory', method: 'POST' }, url: 'http://127.0.0.1:54321/functions/v1/playground/inventory',
            kind: 'batch', executionId: 'exec_7f3a', started: '2026-11-20T09:14:02Z', durationMs: 41000,
            threads: { current: 4, max: 8 }, errorHandling: 'continue',
            headers: [{ name: 'org', value: 'WOOF' }, { name: 'Content-Type', value: 'application/json' }],
            variables: [{ name: 'apiKey', value: '••••' }], lineage: null
        };
    }

    /* ── A run's heading: the environment, the name, ⓘ, the tabs and their counts ── */
    function drawRunHeading() {
        const h = $('dsRunHeading');
        if (!h) return;
        const tabs = { input: 1000, requests: 5, success: 1, errors: 1 };
        const draw = () => {
            h.tabs = [{ id: 'input', label: 'Input', count: tabs.input }, { id: 'requests', label: 'Requests', count: tabs.requests },
                { id: 'success', label: 'Completed', count: tabs.success, tone: 'ok' }, { id: 'errors', label: 'Error', count: tabs.errors, tone: 'error' }];
        };
        h.environment = { name: 'DBMN Local' };
        h.name = 'Inventory-Errors 20 Nov 20:14';
        draw();
        h.active = 'requests';
        const said = $('dsRunSaid');
        h.addEventListener('dbmn-run-heading-tab', e => { h.active = e.detail.id; if (said) said.textContent = `Tab: ${e.detail.id}`; });
        h.addEventListener('dbmn-run-heading-info', () => { if (said) said.textContent = 'ⓘ: the run\'s details would open'; });
        h.addEventListener('dbmn-run-heading-environment', () => { if (said) said.textContent = 'The environment would open'; });
        h.addEventListener('dbmn-name-change', e => { h.name = e.detail.name; if (said) said.textContent = `Renamed: ${e.detail.name}`; });
        const more = $('dsRunCount');
        if (more) more.addEventListener('click', () => { if (tabs.success < 4) tabs.success += 1; draw(); });
    }

    /* ── Choices: the Console's views, counting up as a run would; the box's width to show them narrowing ── */
    function drawChoices() {
        const views = $('dsChoices');
        if (!views) return;
        const counts = { requests: 180, completed: 172, errors: 8, links: 2 };
        const draw = () => {
            views.choices = [
                { id: 'requests', label: 'Requests', icon: 'layers', count: counts.requests },
                { id: 'input', label: 'Input', icon: 'file-spreadsheet' },
                { id: 'completed', label: 'Completed', icon: 'circle-check', count: counts.completed },
                { id: 'errors', label: 'Errors', icon: 'circle-x', count: counts.errors },
                { id: 'links', label: 'Links', icon: 'link', count: counts.links }];
        };
        draw();
        views.value = 'errors';
        const said = $('dsChoicesSaid');
        views.addEventListener('dbmn-choices-change', e => { views.value = e.detail.id; if (said) said.textContent = `Showing: ${e.detail.id}`; });
        const width = $('dsChoicesWidth');
        const box = $('dsChoicesBox');
        if (width && box) width.addEventListener('input', () => { box.style.width = `${width.value}px`; });
        const more = $('dsChoicesCount');
        if (more) more.addEventListener('click', () => {
            counts.requests += 25; counts.completed += 22; counts.errors += 3;
            ['requests', 'completed', 'errors'].forEach(id => views.setCount(id, counts[id]));
        });
        const small = $('dsChoicesSmall');
        if (small) {
            small.choices = [{ id: 'raw', label: 'Raw' }, { id: 'render', label: 'Render' }, { id: 'text', label: 'Text' }];
            small.value = 'raw';
            small.addEventListener('dbmn-choices-change', e => { small.value = e.detail.id; });
        }
    }

    /* ── An endpoint's variants (dobermann#74): Run file's picker, and the editor's (editable) ── */
    function drawTags() {
        const tags = $('dsTags');
        if (!tags) return;
        tags.known = ['regression', 'sscc receiving', 'gtp collection', 'smoke'];
        tags.value = ['sscc receiving'];
        tags.addEventListener('dbmn-tags-change', e => { const n = $('dsTagsNote'); if (n) n.textContent = 'Tags: ' + (e.detail.value.join(', ') || 'none'); });
    }

    function drawVariants() {
        const what = $('dsObjectVariant');
        if (what) {
            what.objects = [
                { id: 'po', name: 'Purchase order', variants: [
                    { id: 'd', name: 'Default', tags: [], fields: ['sku', 'qty'] },
                    { id: 'i', name: 'All inners', tags: ['sscc receiving'], fields: ['sku', 'qty', 'inner'] }] },
                { id: 'asn', name: 'ASN', variants: [{ id: 'a', name: 'Basic', tags: [], fields: ['asn', 'sku'] }] }
            ];
            what.object = 'po';
            what.variant = 'i';
            what.columns = ['sku', 'qty'];
            what.addEventListener('dbmn-object-variant-pick', e => { what.object = e.detail.objectId; what.variant = e.detail.variantId; });
        }
        const recent = $('dsRecent');
        if (recent) {
            recent.items = [
                { id: '1', title: 'Fetch & Co · STORE-118', detail: 'SKU-BALL-777 · 12,  SKU-LEASH-014 · 4', when: '2 lines · 4 min ago', fresh: true },
                { id: '2', title: 'Tail Waggers · DC-01 and 99 more', detail: 'Bark Avenue · DC-02,  Paws & Co · DC-01', when: '100 requests · 240 rows · yesterday' }
            ];
            recent.addEventListener('dbmn-recent-load', e => { $('dsRecentSays').textContent = `Load ${e.detail.ids.length}`; });
            recent.addEventListener('dbmn-recent-run', e => { $('dsRecentSays').textContent = `Run ${e.detail.id} again`; });
        }
        const picker = $('dsVariantPicker');
        const editor = $('dsVariantEditor');
        let items = [
            { id: 'a', name: 'Create PO', tags: ['regression'] },
            { id: 'b', name: 'All inners', tags: ['sscc receiving'], changed: true },
            { id: 'c', name: 'All eaches', tags: ['gtp collection'] },
            { id: 'd', name: 'Unclose PO' }
        ];
        const note = text => { const n = $('dsVariantNote'); if (n) n.textContent = text; };
        if (picker) {
            picker.items = items;
            picker.value = 'b';
            picker.addEventListener('dbmn-variant-pick', e => { picker.value = e.detail.id; });
        }
        if (!editor) return;
        editor.items = items;
        editor.value = 'b';
        editor.addEventListener('dbmn-variant-pick', e => { editor.value = e.detail.id; });
        editor.addEventListener('dbmn-variant-new', () => {
            items = [...items, { id: 'n' + items.length, name: `New variant ${items.length + 1}`, changed: true }];
            editor.items = items; editor.value = items[items.length - 1].id;
        });
        editor.addEventListener('dbmn-variant-action', e => {
            const { id, action } = e.detail;
            if (action === 'delete') { items = items.filter(v => v.id !== id); editor.items = items; editor.value = items[0].id; }
            if (action === 'default') { items = [items.find(v => v.id === id), ...items.filter(v => v.id !== id)]; editor.items = items; }
            if (action === 'rename') note('The screen asks for the new name (DbmnModal)');
        });
    }

    /* ── A rules list, as the endpoint editor's host would give it (#62) ── */
    function drawRules() {
        const list = $('dsRules');
        if (!list) return;
        list.view = { scope: 'endpoint', endpoint: { id: 'ep', name: 'Item facility config' }, system: { id: 'sys', name: 'erp' }, rows: [
            { id: 'a', when: '@data.SuccessCount<@data.TotalCount', reason: '@data.FailedRecords.ItemId', flag: 'error', enabled: true, place: 'endpoint', placeName: 'Item facility config', own: true, overriddenHere: false },
            { id: 'b', when: '@exceptions.messageKey=ValidationException', flag: 'warning', enabled: true, place: 'endpoint', placeName: 'Item facility config', own: true, overriddenHere: false, overridesWhen: '@exceptions!=blank' },
            { id: 'c', when: '@data.FailedCount>0, @success=false', reason: '@messages.Message.Description', flag: 'error', enabled: true, place: 'system', placeName: 'erp', own: false, overriddenHere: false },
            { id: 'd', when: '@messages.Message.Type=WARN', flag: 'warning', enabled: false, place: 'system', placeName: 'erp', own: false, overriddenHere: false },
            { id: 'e', when: '@exceptions!=blank', reason: '@exceptions.message', flag: 'error', enabled: true, place: 'dbmn', placeName: 'DBMN', own: false, overriddenHere: true }
        ] };
        // A System's list (environment → Rules): shown only, no New rule
        const system = $('dsRulesSystem');
        if (system) system.view = { scope: 'system', system: { id: 'sys', name: 'erp', standard: true }, rows: [
            { id: 'c', when: '@data.FailedCount>0, @success=false', reason: '@messages.Message.Description', flag: 'error', enabled: true, place: 'system', placeName: 'erp', own: true, overriddenHere: false }
        ] };
    }

    /* ── The production guard's line, as the host would give it ── */
    function drawGuard() {
        const line = $('dsGuard');
        if (!line) return;
        line.guard = {
            environment: 'Acme Prod', line: 'Acme Prod is a production environment.', ask: true,
            frequency: { label: 'Warning frequency', value: '0', options: [
                { value: '0', label: 'Warn me every time' }, { value: '15', label: "Don't warn again for 15 minutes" },
                { value: '30', label: "Don't warn again for 30 minutes" }, { value: '60', label: "Don't warn again for 60 minutes" }] }
        };
    }

    /* ── Tables: a count and a filter on a heading (count / filter options); the page filters ── */
    function drawCounts() {
        const table = $('dsCounts');
        if (!table) return;
        table.style.setProperty('--table-height', '200px');
        const all = [
            { n: 201, status: 'VALID', sku: 'SKU-WOOF-002-001', qty: '1428', uom: 'EA', bad: [] },
            { n: 202, status: 'VALID', sku: 'SKU-WOOF-002-002', qty: '1111', uom: 'EA', bad: [] },
            { n: 207, status: 'INVALID', sku: 'SKU-WOOF-002-007', qty: '326', uom: 'XX', bad: ['uom'] },
            { n: 208, status: 'VALID', sku: 'SKU-WOOF-002-008', qty: '1130', uom: 'CS', bad: [] },
            { n: 412, status: 'INVALID', sku: 'SKU-WOOF-005-012', qty: '12a', uom: 'EA', bad: ['qty'] },
            { n: 655, status: 'INVALID', sku: 'SKU-WOOF-007-055', qty: '', uom: 'PL', bad: ['qty'] },
            { n: 656, status: 'VALID', sku: 'SKU-WOOF-007-056', qty: '1175', uom: 'CS', bad: [] }
        ];
        const state = { status: null, counts: [] };   // (status: the values shown, null for all; counts: the columns filtering)
        const tally = col => all.filter(r => r.bad.includes(col)).length;
        const draw = () => {
            const statusOn = v => !state.status || state.status.includes(v);
            table.columns = [
                { id: 'n', name: '#', pinned: true },
                { id: 'status', name: 'Status', pinned: true, filter: { label: 'Status', items: ['INVALID', 'VALID'].map(v => ({ value: v, label: v, count: all.filter(r => r.status === v).length, on: statusOn(v) })) } },
                { id: 'sku', name: 'sku' },
                { id: 'qty', name: 'qty', count: { n: tally('qty'), on: state.counts.includes('qty') } },
                { id: 'uom', name: 'uom', count: { n: tally('uom'), on: state.counts.includes('uom') } }
            ];
            table.rows = all.filter(r => statusOn(r.status) && state.counts.every(c => r.bad.includes(c)));
        };
        table.addEventListener('dbmn-table-count', e => {
            state.counts = e.detail.on ? state.counts.concat(e.detail.id) : state.counts.filter(c => c !== e.detail.id);
            draw();
        });
        table.addEventListener('dbmn-table-filter', e => { state.status = e.detail.values; draw(); table.redrawHeads(); });
        draw();
    }

    /* ── Buttons: toggle buttons (.dbmn-toggle); the page holds the state and sets aria-pressed ── */
    function drawToggles() {
        const flip = button => button.setAttribute('aria-pressed', button.getAttribute('aria-pressed') === 'true' ? 'false' : 'true');
        ['dsToggleTotals', 'dsToggleHidden'].forEach(id => { const b = $(id); if (b) b.addEventListener('click', () => flip(b)); });
        const filter = $('dsToggleFilter');
        const again = $('dsToggleRefilter');
        if (!filter || !again) return;
        // On while a filter is applied; a click clears them all and leaves it off and inert
        const filtered = on => {
            filter.setAttribute('aria-pressed', on ? 'true' : 'false');
            filter.disabled = !on;
            filter.title = on ? 'Filters are on: click to clear them all' : 'No filters on';
            again.hidden = on;
        };
        filter.addEventListener('click', () => filtered(false));
        again.addEventListener('click', () => filtered(true));
    }

    /* ── Tables: editing (editable), over a few made-up rows of stock to load ── */
    function drawEdit() {
        const table = $('dsEdit');
        if (!table) return;
        table.style.setProperty('--table-height', '220px');
        table.columns = [{ id: 'sku', name: 'sku', editable: false }, { id: 'description', name: 'description' }, { id: 'qty', name: 'qty', numbers: true }, { id: 'uom', name: 'uom' },
            // (a lookup with more than one match: picked from the cell's drop-down button)
            { id: 'dock', name: 'dock', choices: row => (row.uom === 'CS' ? { options: ['DOCK-A', 'DOCK-B', 'DOCK-C'], value: row.dock || 'DOCK-A' } : null) }];
        table.addEventListener('dbmn-table-pick', e => {
            e.detail.row.dock = e.detail.value;
            table.rows = table.rows;
            $('dsEditSaid').textContent = `picked: ${e.detail.value}`;
        });
        const items = [['A-2207', 'Olive oil 1 L'], ['A-3110', 'Sea salt 500 g'], ['B-0418', 'Espresso beans 1 kg'], ['C-7001', 'Paper cups 250'], ['C-7004', 'Napkins 1000']];
        table.rows = Array.from({ length: 40 }, (_, i) => ({ sku: `${items[i % 5][0]}-${String(i + 1).padStart(2, '0')}`, description: items[i % 5][1], qty: 6 + (i * 7) % 50, uom: i % 3 ? 'EA' : 'CS', dock: i % 3 ? 'DOCK-D' : '' }));
        // (as a screen would: a quantity below zero is refused, and said why)
        table.addEventListener('dbmn-table-edit', e => {
            if (e.detail.changes.some(c => c.id === 'qty' && Number(c.value) < 0)) { e.preventDefault(); $('dsEditSaid').textContent = 'Refused: a quantity can\'t be below zero.'; return; }
            const n = e.detail.changes.length;
            $('dsEditSaid').textContent = `${e.detail.kind}: ${n} cell${n === 1 ? '' : 's'}${e.detail.left ? `, ${e.detail.left} with nowhere to go` : ''}`;
        });
    }

    /* ── A table people keep: a made-up lookup table of regions, with a key ── */
    function drawLookup() {
        const table = $('dsLookup');
        if (!table) return;
        table.style.setProperty('--table-height', '200px');
        table.columns = [{ id: 'code', name: 'code', key: true }, { id: 'name', name: 'name' }, { id: 'region', name: 'region' }];
        table.rows = [
            { code: 'VIC', name: 'Victoria', region: 'South' }, { code: 'NSW', name: 'New South Wales', region: 'East' },
            { code: 'VIC', name: 'Tasmania', region: 'South' }, { code: 'QLD', name: 'Queensland', region: 'North' }
        ];
        // (as a screen would: what stops it being kept, said under it)
        const say = () => {
            const problems = table.keyProblems;
            const rows = new Set(problems.map(p => p.row)).size;
            $('dsLookupSaid').textContent = problems.length ? `${rows} row${rows === 1 ? '' : 's'} to fix before it can be kept: a key is in one row only, and every row needs one.` : `${table.filled.length} rows, ready to keep.`;
        };
        ['dbmn-table-edit', 'dbmn-table-rows', 'dbmn-table-columns'].forEach(type => table.addEventListener(type, () => setTimeout(say, 0)));
        say();
    }

    /* ── Lining columns up (<dbmn-map>): three made-up results, kept here as the screen would keep them ── */
    function drawMap() {
        const map = $('dsMap');
        if (!map) return;
        const cols = names => names.map(n => ({ id: n, name: n }));
        const sources = [
            { id: 'bl', name: 'BL · GET /items/stock · PROD', short: 'BL', tone: 'compare-r0', columns: cols(['sku', 'warehouse', 'onHand', 'uom', 'updated']) },
            { id: 'c1', name: 'C1 · GET /inventory · UAT', short: 'C1', tone: 'compare-r1', columns: cols(['itemCode', 'warehouseCode', 'qtyOnHand', 'unit', 'lastChange']) },
            { id: 'c2', name: 'C2 · stock-count.xlsx', short: 'C2', tone: 'compare-r2', columns: cols(['SKU', 'Site', 'Counted', 'Notes']) }
        ];
        const examples = { sku: 'A-2207', itemCode: 'a-2207 ', SKU: 'A-2207', warehouse: 'SYD1', warehouseCode: '01', Site: 'Sydney', onHand: 48, qtyOnHand: 48, Counted: 47, uom: 'EA', unit: 'EA', updated: '2026-11-19', lastChange: '2026-11-18' };
        const agree = { qtyOnHand: 0.97, Counted: 0.82, unit: 1, lastChange: 0.12 };
        let n = 0;
        const line = (mode, picks, fns) => ({ id: `l${++n}`, mode, cells: Object.fromEntries(Object.entries(picks).map(([s, c]) => [s, { column: c, example: c ? examples[c] : undefined, agree: agree[c], fns: (fns && fns[s]) || [] }])) });
        let lines = [
            line('key', { bl: 'sku', c1: 'itemCode', c2: 'SKU' }, { c1: [{ id: 'trim', label: 'Trim spaces' }, { id: 'upper', label: 'Upper case' }] }),
            line('strict', { bl: 'onHand', c1: 'qtyOnHand', c2: 'Counted' }),
            line('relaxed', { bl: 'uom', c1: 'unit', c2: null }),
            line('strict', { bl: 'updated', c1: 'lastChange', c2: null }, { c1: [{ id: 'translate', label: 'Lookup: Dates', missing: true }] })
        ];
        map.modes = [
            { id: 'key', label: 'Key', title: 'Part of what says which rows are the same record' },
            { id: 'strict', label: 'Strict', title: 'Compared exactly' },
            { id: 'relaxed', label: 'Relaxed', title: 'Compared ignoring capitals, spaces and number formats' },
            { id: 'skip', label: "Don't compare", title: 'Shown, not compared' }
        ];
        map.keyMode = 'key';
        map.sources = sources;
        const redraw = () => {
            map.lines = lines;
            map.matched = { bl: { text: '1,198 rows in BL', tone: '' }, c1: { text: '1,180 of 1,201 match BL', tone: 'ok' }, c2: { text: '298 of 312 match BL', tone: 'warn' } };
        };
        const find = id => lines.find(l => l.id === id);
        map.addEventListener('dbmn-map-mode', e => { find(e.detail.line).mode = e.detail.mode; redraw(); });
        map.addEventListener('dbmn-map-remove', e => { lines = lines.filter(l => l.id !== e.detail.line); redraw(); });
        map.addEventListener('dbmn-map-pick', e => {
            const c = find(e.detail.line).cells;
            c[e.detail.source] = { column: e.detail.column, example: e.detail.column ? examples[e.detail.column] : undefined, agree: agree[e.detail.column], fns: [] };
            redraw();
        });
        map.addEventListener('dbmn-map-add', () => { lines.splice(lines.filter(l => l.mode === 'key').length, 0, line('key', { bl: null, c1: null, c2: null })); redraw(); });
        map.addEventListener('dbmn-map-leftover', e => { lines.push(line('strict', { [e.detail.source]: e.detail.column })); redraw(); });
        map.addEventListener('dbmn-map-fn', e => { if (window.DbmnToast) window.DbmnToast.info(`ƒ on ${find(e.detail.line).cells[e.detail.source].column}: the screen opens Functions on a column`); });
        redraw();
    }

    /* ── Dialogs: the formula builder (DbmnFormula), over made-up rows; worked out by the host's real code (ds.formula) ── */
    let host = null;
    try { host = window.vscode || (typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : null); } catch (e) { host = window.vscode || null; }
    let dsSeq = 0;
    const dsWaiting = new Map();
    window.addEventListener('message', event => {
        const m = event.data;
        if (!m || m.type !== 'ds.formula' || !dsWaiting.has(m.seq)) return;
        const w = dsWaiting.get(m.seq);
        dsWaiting.delete(m.seq);
        if (m.error) w.reject(new Error(m.error)); else w.resolve(m.view);
    });
    function askDs(ctx, ask) {
        if (!host) return Promise.reject(new Error('The builder is worked out by the app: open this page in DBMN.'));
        return new Promise((resolve, reject) => { dsSeq += 1; dsWaiting.set(dsSeq, { resolve, reject }); host.postMessage({ type: 'ds.formula', seq: dsSeq, ctx, ask }); });
    }
    /* Made-up lookup tables: several columns, a value looked up in one, becoming another's */
    const DS_TABLES = [
        { name: 'uom', columns: [{ id: 'erp', name: 'erp' }, { id: 'wms', name: 'wms' }, { id: 'fin', name: 'fin' }],
            rows: [{ erp: 'EA', wms: 'EACH', fin: 'UNIT' }, { erp: 'CS', wms: 'CASE', fin: 'BOX12' }, { erp: 'PL', wms: 'PALLET', fin: 'PLT' }, { erp: 'KG', wms: 'KILO', fin: 'KG' }] },
        { name: 'sites', columns: [{ id: 'code', name: 'code' }, { id: 'site', name: 'site' }], rows: [{ code: 'SYD', site: 'Sydney DC' }, { code: 'MEL', site: 'Melbourne DC' }] }
    ];
    /* A made-up result: C1's codes, written with leading zeros and spaces that BL's are not */
    const DS_ROWS = [
        { sku: ' 000412', uom: 'EA', onHand: 1428, allocated: 310, status: 'Available' },
        { sku: '000413 ', uom: 'cs', onHand: 96, allocated: 96, status: 'On hold' },
        { sku: '000414', uom: 'PL', onHand: 0, allocated: 0, status: 'Available' },
        { sku: '  000415', uom: 'BX', onHand: 12000, allocated: 2500, status: 'Damaged' },
        { sku: '000416', uom: null, onHand: 40, allocated: 55, status: 'Available' }
    ];
    const DS_COLUMNS = ['sku', 'uom', 'onHand', 'allocated', 'status'];
    let functionsDemoFormula = "@sku | trim | dropzeros";
    async function openFunctionsDemo() {
        const ctx = { columns: DS_COLUMNS, rows: DS_ROWS.map(r => ({ values: r })), tables: DS_TABLES, result: 'Shows', startNote: 'As in the result' };
        const made = await window.DbmnFormula.open({
            title: 'Functions on sku',
            text: functionsDemoFormula,
            analyse: ask => askDs(ctx, ask),
            onAddLookupRow: async row => { if (window.DbmnToast) window.DbmnToast.info(`Would add ${row.value} → ${row.out} to ${row.table}`); return { ok: true }; },
            onOpenLookup: name => window.DbmnToast && window.DbmnToast.info(`Would open the lookup table "${name}"`),
            onNewLookup: () => window.DbmnToast && window.DbmnToast.info('Would make a new lookup table')
        });
        $('dsFunctionsSaid').textContent = made ? `Applied: ${made.text}` : 'Cancelled';
        if (made) functionsDemoFormula = made.text;
        drawFxButtons();
    }

    /* The fx button (DbmnFormula.button): a tile with no formula, filled in the primary button colour with one, which on hover */
    function drawFxButtons() {
        const box = $('dsFxButtons');
        if (!box || !window.DbmnFormula) return;
        box.replaceChildren(
            window.DbmnFormula.button({ formula: '', onClick: openFunctionsDemo }),
            window.DbmnFormula.button({ formula: functionsDemoFormula, onClick: openFunctionsDemo }));
    }
    drawFxButtons();

    /* A calculated column: the same window with its Name; a view's column as @View.column; it may start from a typed value */
    async function openCalcDemo() {
        const labels = DS_COLUMNS.map(c => `Stock.${c}`);
        const ctx = { columns: labels, rows: DS_ROWS.map(r => ({ values: Object.fromEntries(DS_COLUMNS.map((c, i) => [labels[i], r[c]])) })), tables: DS_TABLES, valueStart: true, result: 'free', startNote: 'As in the result' };
        const made = await window.DbmnFormula.open({
            title: 'Add a calculated column',
            name: 'free',
            text: '@Stock.onHand | subtract:@Stock.allocated | divide:(@Stock.onHand | add:@Stock.allocated) | multiply:100 | round:1',
            analyse: ask => askDs(Object.assign({}, ctx, { result: 'free' }), ask)
        });
        $('dsCalcSaid').textContent = made ? `${made.name} = ${made.text}` : 'Cancelled';
    }

    /* ── Which rows a join keeps: the five pictures, and the menu Query's Join opens from its button ── */
    const JOIN_KINDS = [
        ['compare', 'Compare', 'Match the views on the key and compare their values'],
        ['inner', 'Join', 'Only rows Stock and Counts both have'],
        ['left', 'Left join', 'All of Stock; Counts where it matches'],
        ['right', 'Right join', 'All of Counts; Stock where it matches'],
        ['outer', 'Outer join', 'Every row of both, matched where they can be']
    ];
    let joinKind = 'left';
    function drawJoinButton() {
        const kind = JOIN_KINDS.find(k => k[0] === joinKind);
        const caret = el('span', 'ds-join-caret', '\u25BE');
        $('dsJoinBtn').replaceChildren(window.RelationGlyph.join(joinKind), caret);
        $('dsJoinBtn').setAttribute('aria-label', `How Counts joins Stock: ${kind[1]}`);
        $('dsJoinBtn').title = `${kind[1]}: ${kind[2]}`;
    }
    /** The kinds, from the button: the menu under it, each kind's picture, name and what it keeps. */
    function openJoinMenu() {
        const items = JOIN_KINDS.map(([id, label, detail]) => ({ id, label, detail, glyph: window.RelationGlyph.join(id), checked: id === joinKind }));
        window.DbmnContextMenu.show($('dsJoinBtn'), items, id => { joinKind = id; drawJoinButton(); });
    }
    function drawJoins() {
        if (!window.RelationGlyph || !window.RelationGlyph.join) return;
        $('dsJoins').replaceChildren(...JOIN_KINDS.map(([id, label]) => {
            const item = el('span', 'ds-join');
            item.append(window.RelationGlyph.join(id), el('span', 'ds-join-name', label));
            return item;
        }));
        drawJoinButton();
    }

    /* ── Lanes: the mock-up's cases on the one grid (made up: a stock check over four runs, and with Counts and a file) ── */
    const lanesUi = { mode: 'head' };
    const div = (cls, text, title) => { const d = el('div', cls, text); if (title || text) d.title = title || text; return d; };
    const cell = (run, value, more) => {
        const b = el('button', `dbmn-cell dbmn-run-${run}${more && more.cls ? ' ' + more.cls : ''}`);
        b.type = 'button';
        b.title = (more && more.title) || value;
        b.append(el('span', 'dbmn-cell-value', value));
        if (more && more.fx) { const f = el('span', 'dbmn-cell-fx ds-lane-fx' + (more.fx === 'quiet' ? ' is-quiet' : ''), 'ƒ'); b.append(f); }
        return b;
    };
    const lane = (view, runs, cells, extra) => {
        const l = el('div', `dbmn-lane dbmn-view-${view} dbmn-runs-${runs}${extra ? ' ' + extra : ''}`);
        l.append(...cells);
        return l;
    };
    const row = (gutter, lanes, end, nameCls) => {
        const r = el('div', 'dbmn-lanes-row');
        r.append(div('dbmn-lanes-gutter' + (nameCls ? ' is-name' : ''), gutter), ...lanes, div('dbmn-lanes-end', end || ''));
        return r;
    };
    const RUNS = [['BL', 'PROD · 20 Nov 09:12'], ['C1', 'PROD · 21 Nov 09:10'], ['C2', 'UAT · 21 Nov 09:30'], ['C3', 'UAT · 21 Nov 14:02']];
    /** The slots: one heading over a view's runs (with a chip each), or a slot per run. */
    function slotLane(view, name, runs) {
        if (runs.length > 1 && lanesUi.mode === 'head') {
            return lane(view, runs.length, [div('dbmn-lane-head ds-lane-slot', name), ...runs.map(([id, when], i) => {
                const chip = div(`dbmn-lane-run dbmn-run-${i} ds-lane-chip`, '', `${id} · ${when}`);
                chip.append(el('b', '', id), document.createTextNode(' ' + when));
                return chip;
            })]);
        }
        return lane(view, runs.length, runs.map(([id, when], i) => {
            const slot = div(`dbmn-lane-run dbmn-run-${i} ds-lane-slot`, '', `${id} · ${name} · ${when}`);
            slot.append(el('b', '', runs.length > 1 ? `${id} ` : ''), document.createTextNode(name));
            return slot;
        }));
    }
    function drawLanes() {
        if (!window.DbmnLanes) return;
        $('dsLanesHead').setAttribute('aria-pressed', String(lanesUi.mode === 'head'));
        $('dsLanesSlots').setAttribute('aria-pressed', String(lanesUi.mode === 'slots'));
        // Four runs of one view
        const one = $('dsLanes');
        window.DbmnLanes.apply(one, [{ runs: 4 }]);
        one.replaceChildren(
            row('Stock check', [slotLane(0, 'inventory · GET /inventory', RUNS)], '+ Add', true),
            row('Key', [lane(0, 4, [cell(0, 'gtin', { fx: 'quiet' }), cell(1, 'gtin, the same'), cell(2, 'gtin, the same'), cell(3, 'gtin, the same')], 'dbmn-cells')], '+ AND  ×'),
            row('available', [lane(0, 4, [cell(0, '48', { fx: true }), cell(1, '48'), cell(2, '46', { cls: 'is-diff', title: '46: not the same as BL\'s 48' }), cell(3, '48')], 'dbmn-cells')], '×'),
            row('location', [lane(0, 4, [cell(0, 'DC-WEST-01'), cell(1, 'DC-WEST-01'), cell(2, '', { cls: 'is-blank', title: 'Blank' }), cell(3, 'DC-WEST-02', { cls: 'is-diff' })], 'dbmn-cells')], '×'),
            row('', [lane(0, 4, [cell(0, 'Add a column', { cls: 'is-empty' }), cell(1, '', { cls: 'is-add', title: 'Add a column here' }), cell(2, '', { cls: 'is-add', title: 'Add a column here' }), cell(3, '', { cls: 'is-add', title: 'Add a column here' })], 'dbmn-cells')], ''),
            (() => { const r = el('div', 'dbmn-lanes-row'); r.append(div('dbmn-lanes-gutter', 'After this join'), div('dbmn-lanes-span ds-lane-says', '4 of 4 in the compare · C1 1,198 · C2 1,199 · C3 1,150 one to one'), div('dbmn-lanes-end', '')); return r; })()
        );
        // Runs, another endpoint and a file
        const mixed = $('dsLanesMixed');
        window.DbmnLanes.apply(mixed, [{ runs: 2 }, { runs: 1 }, { runs: 1 }]);
        mixed.replaceChildren(
            row('Stock and counts', [slotLane(0, 'inventory · GET /inventory', RUNS.slice(0, 2)), slotLane(1, 'counts · GET /cycle-counts', [['', 'UAT · 21 Nov']]), slotLane(2, 'Prices.csv', [['', 'file']])], '+ Add', true),
            row('Key', [lane(0, 2, [cell(0, 'gtin', { fx: 'quiet' }), cell(1, 'gtin, the same')], 'dbmn-cells'), lane(1, 1, [cell(0, 'item_code', { fx: 'quiet' })], 'dbmn-cells'), lane(2, 1, [cell(0, 'Not compared', { cls: 'is-empty' })], 'dbmn-cells')], '+ AND  ×'),
            row('counted', [lane(0, 2, [cell(0, '', { cls: 'is-blank' }), cell(1, '', { cls: 'is-blank' })], 'dbmn-cells'), lane(1, 1, [cell(0, '47', { cls: 'is-picked' })], 'dbmn-cells'), lane(2, 1, [cell(0, '', { cls: 'is-dim' })], 'dbmn-cells')], '×'),
            row('margin', [lane(0, 2, [cell(0, 'price − cost', { cls: 'is-calc', fx: true }), cell(1, '', { cls: 'is-blank' })], 'dbmn-cells'), lane(1, 1, []), lane(2, 1, [])], '×')
        );
    }

    /* ── Figures from the first records: a join counted on a sample, then on all (after Results) ── */
    let sampleMode = 'sample';
    function drawSampled() {
        const box = $('dsLanesSampled');
        if (!window.DbmnLanes || !box) return;
        ['sample', 'all', 'warn'].forEach(m => $({ sample: 'dsLanesSample', all: 'dsLanesAll', warn: 'dsLanesWarn' }[m]).setAttribute('aria-pressed', String(m === sampleMode)));
        const sampled = sampleMode !== 'all';
        // (sample, all): BL, C1, C2, C3 of inventory; counts, a view of 640 records has no sample
        const figures = sampleMode === 'warn'
            ? [[1000, 1000], [12, 3104], [998, 418200], [997, 418100]]
            : [[1000, 418720], [990, 412904], [998, 418200], [997, 418100]];
        const counts = [640, 640];
        window.DbmnLanes.apply(box, [{ runs: 4 }, { runs: 1 }]);
        const fig = (run, [part, all], of) => {
            const d = div(`dbmn-lane-run dbmn-run-${run}${sampled ? ' is-sample' : ''}`, (sampled ? part : all).toLocaleString());
            d.title = sampled ? `${part.toLocaleString()} of the first 1,000 records${of ? ' ' + of : ''}` : `${all.toLocaleString()} records`;
            return d;
        };
        const whole = n => { const d = div('dbmn-lane-run dbmn-run-0', n.toLocaleString()); d.title = `${n.toLocaleString()} records: all of them`; return d; };
        const gutter = div(`dbmn-lanes-gutter${sampled ? ' is-sample' : ''}`, sampled ? 'In the first 1,000 records' : 'All 418,720 records');
        if (sampled) gutter.title = 'Counted on the first 1,000 records, so the Join step stays quick. Results counts them all';
        const found = el('div', 'dbmn-lanes-row');
        found.append(gutter, lane(0, 4, figures.map((f, i) => fig(i, f, i ? 'found in BL' : ''))), lane(1, 1, [whole(counts[0])]), div('dbmn-lanes-end', ''));
        const status = document.createElement('dbmn-status');
        status.setAttribute('inline', '');
        status.setAttribute('tone', sampleMode === 'warn' ? 'warn' : 'ok');
        status.textContent = sampleMode === 'warn'
            ? 'Only 12 of the first 1,000 keys of inventory are in C1: check the key.'
            : sampled
                ? 'In the first 1,000 records of inventory: 990 found in every run, none repeated. Looks like a safe compare. The full counts come with Results.'
                : '✓ 412,904 of 418,720 records are in every run, none repeated.';
        const says = el('div', 'dbmn-lanes-row');
        const span = el('div', 'dbmn-lanes-span');
        span.append(status);
        says.append(div('dbmn-lanes-gutter', ''), span, div('dbmn-lanes-end', ''));
        box.replaceChildren(row('Stock and counts', [slotLane(0, 'inventory · GET /inventory', RUNS), slotLane(1, 'counts · GET /cycle-counts', [['', 'UAT · 21 Nov']])], '', true), found, says);
    }

    /* ── A working line in a page: its states ── */
    const WORKING = {
        running: { phase: 'Comparing the records', count: '420,000 records', value: '29', note: 'About 40 s left', stop: '' },
        unknown: { phase: 'Comparing the records', busy: '', since: String(Date.now() - 7000), stop: '' },
        large: { phase: 'A large compare: 4 views, 420,000 records', note: 'About 40 s', tone: 'warn', busy: '', stop: '' },
        refused: { phase: 'Too large to compare here: 4 views of 2.1 million records would need more memory than this window has. Leave a view out, or search to fewer records.', tone: 'error' },
        stopped: { phase: 'Stopped', count: '120,000 of 420,000 records compared', again: 'Compare again' }
    };
    function workingLine(state) {
        const line = $('dsWorkingLine');
        const want = WORKING[state] || WORKING.running;
        ['phase', 'count', 'value', 'note', 'tone', 'busy', 'since', 'stop', 'again'].forEach(a => {
            if (a in want) line.setAttribute(a, a === 'since' && state === 'unknown' ? String(Date.now() - 7000) : want[a]);
            else line.removeAttribute(a);
        });
        document.querySelectorAll('#dsWorkingLineStates button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.arg === state)));
    }
    $('dsWorkingLine').addEventListener('dbmn-progress-stop', () => workingLine('stopped'));
    $('dsWorkingLine').addEventListener('dbmn-progress-again', () => workingLine('running'));

    window.DbmnActions.register({
        'ds:workingLine': workingLine,
        'ds:lanesSample': mode => { sampleMode = mode; drawSampled(); },
        'ds:lanes': mode => { lanesUi.mode = mode === 'slots' ? 'slots' : 'head'; drawLanes(); },
        'ds:log': () => $('dsLog').append(logLines(5, Date.now())),
        'ds:back': () => go(current - 1),
        'ds:next': () => { if (current < STEPS.length) go(current + 1); },
        'ds:run': run,
        'ds:theme': () => { const button = hubThemeButton(); if (button) button.click(); },
        // (Regions is taken here, so the dialog says so; what it makes goes in a toast)
        'ds:newLookup': async () => {
            const made = window.LookupNew ? await window.LookupNew.ask({ taken: ['Regions'] }) : null;
            if (made && window.DbmnToast) window.DbmnToast.success(`${made.name}: ${made.columns.join(', ')}`);
        },
        'ds:functions': openFunctionsDemo,
        'ds:calc': openCalcDemo,
        'ds:confirm': () => {
            window.DbmnModal.confirm({ title: 'Delete the query?', body: 'Only the report is deleted: the data in History stays.', confirmLabel: 'Delete', confirmVariant: 'danger' })
                .then(yes => window.DbmnToast.info(yes ? 'You chose Delete' : 'Nothing was deleted'));
        },
        'ds:alert': () => {
            window.DbmnModal.alert({ title: 'The file was not read', body: 'It has no heading row. Add one and pick the file again.' });
        },
        'ds:choice': () => {
            window.DbmnModal.show({
                title: 'Add a view',
                fields: [
                    { id: 'result', type: 'select', label: 'Result', options: [{ value: 'a', label: 'Get orders · today 09:39', group: 'This week' }, { value: 'b', label: 'Get items · 12 Nov', group: 'Older' }] },
                    { id: 'note', type: 'textarea', label: 'Note', placeholder: 'Optional' }
                ],
                actions: [{ id: 'cancel', label: 'Cancel', variant: 'secondary' }, { id: 'add', label: 'Add', variant: 'primary' }]
            }).then(result => { if (result.actionId === 'add') window.DbmnToast.success('View added'); });
        },
        'ds:form': () => {
            window.DbmnModal.show({
                title: 'Name the query',
                fields: [{ id: 'name', type: 'text', label: 'Name', value: 'Open orders by item', required: true }],
                actions: [{ id: 'cancel', label: 'Cancel', variant: 'secondary' }, { id: 'save', label: 'Save', variant: 'primary' }]
            }).then(result => { if (result.actionId === 'save') window.DbmnToast.success(`Saved as ${result.fields.name}`); });
        },
        'ds:toast': level => {
            const says = { info: 'Copied 12 rows', success: 'Saved', warn: 'Some rows were skipped', error: 'Could not reach the server' };
            window.DbmnToast.show(level, says[level] || 'Hello');
        },
        'ds:joinMenu': openJoinMenu,
        'ds:menu': (arg, event) => {
            window.DbmnContextMenu.show(event, [
                { id: 'rename', label: 'Rename', icon: 'pencil' },
                { id: 'copy', label: 'Duplicate', icon: 'copy' },
                { separator: true },
                { id: 'delete', label: 'Delete', icon: 'trash-2', danger: true }
            ], id => window.DbmnToast.info(`You chose ${id}`));
        },
        // (what the menu is about first, read only, then its actions: a Query slot's click)
        'ds:summaryMenu': (arg, event) => {
            const read = ['Read', '13 Nov, 09:18 · 9 days ago'];
            read.tone = 'warn';
            window.DbmnContextMenu.show(event.target.closest('button') || event, [
                { summary: { title: 'BL · inventory', lines: [['Request', 'GET /inventory'], ['View', 'LowStock'], ['Result', 'DBMN Local'], read, ['Rows', '105,010']] } },
                { separator: true },
                { id: 'refresh', label: 'Read again', icon: 'refresh-cw' },
                { id: 'remove', label: 'Remove', icon: 'trash-2', danger: true }
            ], id => window.DbmnToast.info(`You chose ${id}`));
        },
    });

    drawJoins();
    $('dsSteps').steps = STEPS.map(step => ({ label: step.label }));
    $('dsSteps').addEventListener('dbmn-step', event => go(event.detail.step));
    drawWizard();
    drawWorking();
    // (a screen's controller would check the change against the environment's limit; here it is taken as asked)
    $('dsProgress').addEventListener('dbmn-progress-change', event => {
        if (event.detail.id === 'threads') threads = event.detail.value;
        else if (event.detail.id === 'stopOnError') stopOnError = event.detail.value;
        else return;
        $('dsProgress').stats = $('dsProgress').stats.map(item => (item.id === event.detail.id ? Object.assign({}, item, { value: event.detail.value }) : item));
    });
    $('dsProgress').stats = [{ id: 'threads', label: 'Threads', value: 8, options: [1, 2, 4, 8, 16], max: 8, overTitle: 'This environment allows up to 8' }, { id: 'stopOnError', label: 'Stop on next error', value: false }, { label: 'Rows per request', value: '100' }, { label: 'Started', value: '09:15:02' }, { label: 'Taken', value: '13s' }, { label: 'Left', value: 'Under a minute' }, { label: 'Speed', value: '7 a second' }, { label: 'Succeeded', value: '88' }, { label: 'Failed', value: '3' }];
    drawColours();
    drawInventory();
    drawMoving();
    drawIcons();
    $('dsName').addEventListener('dbmn-name-change', event => { $('dsNameNote').textContent = `Asked to be called ${event.detail.name}`; });
    // Saved searches: this page keeps them for as long as it is open
    const saved = $('dsSaved');
    saved.input = $('dsSavedBox');
    saved.searches = [{ name: 'Late orders', text: '@status=late' }, { name: 'Big orders', text: '@qty>40' }];
    saved.addEventListener('dbmn-saved-change', event => { saved.searches = event.detail.searches; $('dsSavedNote').textContent = `${event.detail.searches.length} saved`; });
    saved.addEventListener('dbmn-saved-pick', event => { $('dsSavedNote').textContent = `Searching ${event.detail.name}`; });
    drawTable();
    drawNested();
    drawMap();
    drawLanes();
    drawSampled();
    drawEdit();
    drawSpecial();
        drawCounts();
        drawGuard();
        drawRules();
        drawVariants();
        drawTags();
        drawRunHeading();
        drawChoices();
        drawTransaction();
        drawRunDetails();
    drawToggles();
    drawLookup();
    drawPaged();
    drawLog();
    if (window.Icons) window.Icons.injectIcons(document.body);
    $('dsIconFind').addEventListener('input', findIcons);

    // The theme button is the Hub's own picker. VS Code has none: its theme is VS Code's
    if (!hubThemeButton()) {
        $('dsThemeBtn').hidden = true;
        $('dsThemeNote').textContent = 'Here the theme is the host\'s own: change VS Code\'s colour theme and this page follows.';
    } else {
        $('dsThemeNote').textContent = 'The same picker as the palette button at the top right.';
    }
    // The Hub keeps this page's colours in step with the theme: the values shown follow
    new MutationObserver(drawColours).observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
    new MutationObserver(drawColours).observe(document.body, { attributes: true, attributeFilter: ['class'] });
})();
