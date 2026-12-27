// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The Import / Export screen's script (dbmn-platform#482; page: screens/import-export/import-export-page.ts).
 *
 * It decides nothing. The controller (import-export.screen.ts) reads the file and works out every row: its status,
 * what an update would replace, its tags after the import. This passes those rows to <dbmn-table>, the choices to
 * <dbmn-choices>, the steps to <dbmn-steps>, and what the user chose back to the controller.
 *
 *   Import   File → Review → Done      Export   Choose → Done
 */
(function () {
    'use strict';

    const vscode = acquireVsCodeApi();
    const $ = id => document.getElementById(id);
    const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
    const icon = name => { const s = el('span', 'icon'); s.innerHTML = window.Icons.icon(name); return s; };
    const pill = (text, tone, title) => { const p = el('span', 'status-pill-generic ' + tone, text); if (title) p.title = title; return p; };
    const button = (text, kind, click, title) => { const b = el('button', 'btn btn-' + kind, text); b.type = 'button'; if (title) b.title = title; b.addEventListener('click', click); return b; };
    const plural = (n, word) => n.toLocaleString() + ' ' + (n === 1 ? word : word.replace(/y$/, 'ie') + 's');
    const send = (action, more) => vscode.postMessage(Object.assign({ type: 'importExport', action }, more || {}));
    const toast = (level, text) => { if (window.DbmnToast && window.DbmnToast[level]) window.DbmnToast[level](text); };

    const work = $('ieWork'), actions = $('ieActions'), steps = $('ieSteps'), modeChoices = $('ieMode');

    const ui = {
        mode: document.body.dataset.mode === 'export' ? 'export' : 'import',
        host: { systems: [], endpoints: [], environments: [], objects: [], queries: [], lookups: [], hasReports: false, activeSystemId: '', canReveal: false },
        // Import
        step: 1, reading: '', review: null, names: {}, systems: {}, picked: null, statusFilter: null, importing: false, done: null,
        refresh: null,
        // Export
        exportStep: 1, exportKind: 'endpoints', exportPicked: { endpoints: new Set(), environments: new Set(), queries: new Set(), lookups: new Set() }, exportFilters: { system: null, tag: null },
        includeCredentials: false, exporting: false, exported: null,
        // #62: Systems whose rules the user unticked (each System's rules go with its items unless unticked)
        leaveRules: new Set()
    };

    const systemName = id => { const s = ui.host.systems.find(x => x.id === id); return s ? s.name : ''; };
    const systemId = name => { const s = ui.host.systems.find(x => x.name === name); return s ? s.id : ''; };

    /* ── Pieces ─────────────────────────────────────────────────────── */

    function chips(had, added) {
        const box = el('span', 'ie-tags');
        (had || []).forEach(t => box.appendChild(el('span', 'tag-chip', t)));
        (added || []).forEach(t => { const c = el('span', 'tag-chip is-new', t); c.title = 'Added by this import'; box.appendChild(c); });
        return box;
    }

    function table(columns, rows, label, placeholder, flags) {
        const t = el('dbmn-table');
        t.setAttribute('label', label); t.setAttribute('searchable', ''); t.setAttribute('locked', ''); t.setAttribute('placeholder', placeholder);
        (flags || []).forEach(f => t.setAttribute(f, ''));
        t.columns = columns; t.rows = rows;
        return t;
    }

    function check(text, on, change, title) {
        const label = el('label'); const box = el('input'); box.type = 'checkbox'; box.checked = !!on; if (title) label.title = title;
        box.addEventListener('change', () => change(box.checked)); label.append(box, text); return label;
    }

    /** Headers brought from Postman: one quiet line saying how DBMN treats them, and where to read more. */
    function headersInfo() {
        const line = el('span', 'ie-info'); line.appendChild(icon('info'));
        line.appendChild(el('span', '', 'In DBMN, headers and sign-in come from the environment. Bring these only where an endpoint needs its own.'));
        const a = el('a', 'ie-link', 'How headers work'); a.href = 'https://dbmn.io/docs/import-export/#importing-from-postman-collections'; a.target = '_blank'; a.rel = 'noopener';
        line.appendChild(a);
        return line;
    }

    /** The same, with room: opened from the info button beside the Headers box, so ticking the box moves nothing. */
    function headersHelp() {
        const body = el('div', 'ie-help');
        body.appendChild(el('p', '', 'In DBMN, headers and sign-in belong to the environment. Every endpoint you run takes them from the environment you run it in, so most endpoints need no headers of their own.'));
        body.appendChild(el('p', '', 'Postman keeps headers and sign-in on each request. Tick Headers only where an endpoint needs its own. They may hold keys or tokens.'));
        const a = el('a', 'ie-link', 'How headers work'); a.href = 'https://dbmn.io/docs/import-export/#importing-from-postman-collections'; a.target = '_blank'; a.rel = 'noopener';
        const p = el('p', ''); p.appendChild(a); body.appendChild(p);
        window.DbmnModal.show({ title: 'Headers from Postman', body, actions: [{ id: 'close', label: 'Close', variant: 'primary' }] });
    }

    function field(label, hint) {
        const f = el('div', 'ie-field'); f.appendChild(el('span', 'ie-label', label));
        f.done = () => { if (hint) f.appendChild(el('span', 'ie-hint', hint)); return f; };
        return f;
    }

    /** A column's ▾ filter over the rows' own values: what is on, and how many rows each has. */
    function filterItems(values, counts, on) {
        return values.filter(v => counts[v]).map(v => ({ value: v, label: v || '(none)', count: counts[v], on: !on || on.indexOf(v) !== -1 }));
    }
    const countBy = (rows, of) => { const c = {}; rows.forEach(r => [].concat(of(r)).forEach(v => { c[v] = (c[v] || 0) + 1; })); return c; };

    /* ── Yours beside the file's: what an update would replace ──────── */

    /** Two texts' lines side by side: the same lines paired, a line only one side has marked on that side. */
    function sideBySide(a, b) {
        const A = String(a).split('\n'), B = String(b).split('\n'), n = A.length, m = B.length, L = [];
        for (let i = 0; i <= n; i++) L.push(new Array(m + 1).fill(0));
        for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
        const out = []; let i = 0, j = 0;
        while (i < n || j < m) {
            if (i < n && j < m && A[i] === B[j]) { out.push([A[i++], B[j++], false]); continue; }
            const gone = [], come = [];
            while (i < n && (j >= m || A[i] !== B[j]) && (j >= m || L[i + 1][j] >= L[i][j + 1])) gone.push(A[i++]);
            while (j < m && (i >= n || A[i] !== B[j]) && (i >= n || L[i][j + 1] > L[i + 1][j])) come.push(B[j++]);
            for (let k = 0; k < Math.max(gone.length, come.length); k++) out.push([gone[k], come[k], true]);
        }
        return out;
    }

    const PARTS = [['Method', 'method'], ['Path', 'path'], ['Query', 'query'], ['Headers', 'headers'], ['Body', 'body']];
    /**
     * A row's details: what the file holds for it. An update shows yours beside the file's for every part, the
     * lines that differ marked; a part that is the same says so.
     */
    function showDetails(row) {
        if (!row || !row.now) return;
        const update = !!row.was && !!row.changes;
        const body = el('div', 'ie-diff');
        body.appendChild(el('p', 'ie-quiet', update
            ? (row.changes.length ? 'Importing replaces what is on the left with what is on the right. Its tags stay, and the import\'s are added.' : 'The file holds what you already have. Importing only adds the import\'s tags.')
            : 'What will be imported.'));
        if (row.status === 'Skip') body.appendChild(el('p', 'ie-quiet', 'Not ticked, so it is not imported.'));
        PARTS.forEach(([label, key]) => {
            const was = update ? row.was[key] : '', now = row.now[key];
            if (!was && !now) return;
            const changed = update && (row.changes || []).indexOf(label) !== -1;
            const head = el('div', 'ie-diff-part', label);
            if (update) head.appendChild(pill(changed ? 'Changes' : 'Same', changed ? 'is-warn' : 'is-quiet'));
            body.appendChild(head);
            if (key === 'headers' && ui.review && ui.review.file.kind === 'postman' && (!update || changed)) body.appendChild(headersInfo());
            if (!update) { body.appendChild(el('pre', 'ie-diff-line ie-diff-only', now)); return; }
            if (!changed) { body.appendChild(el('pre', 'ie-diff-line ie-diff-only', now)); return; }
            const grid = el('div', 'ie-diff-grid');
            grid.append(el('div', 'ie-diff-side', 'Yours now'), el('div', 'ie-diff-side', 'In the file'));
            sideBySide(was, now).forEach(([l, r, differs]) => {
                grid.append(el('pre', 'ie-diff-line' + (l === undefined ? ' is-empty' : differs ? ' is-gone' : ''), l === undefined ? '' : l),
                    el('pre', 'ie-diff-line' + (r === undefined ? ' is-empty' : differs ? ' is-new' : ''), r === undefined ? '' : r));
            });
            body.appendChild(grid);
        });
        window.DbmnModal.show({ title: row.name, body, size: 'lg', maximisable: true, actions: [{ id: 'close', label: 'Close', variant: 'primary' }] });
    }

    /* ── Import ─────────────────────────────────────────────────────── */

    function readFile(file) {
        if (!file) return;
        ui.reading = file.name; draw();
        const reader = new FileReader();
        reader.onerror = () => { ui.reading = ''; draw(); toast('error', 'That file could not be read.'); };
        reader.onload = () => {
            // (as base64 text: every host's messages carry text unchanged)
            const bytes = new Uint8Array(reader.result); let text = '';
            for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
            ui.names = {}; ui.systems = {}; ui.picked = null; ui.objectsPicked = null; ui.reportsPicked = null; ui.statusFilter = null;
            send('file', { name: file.name, base64: btoa(text) });
        };
        reader.readAsArrayBuffer(file);
    }

    function sendOptions(change) {
        const o = Object.assign({}, ui.review.options, change || {});
        ui.review.options = o;
        // (the tags, and what Postman brings, are drawn above the table: the step is drawn again when they change)
        if (change && ('tags' in change || 'headers' in change || 'foldersAsTags' in change)) ui.redraw = true;
        send('options', { tags: o.tags, systemId: o.systemId, foldersAsTags: o.foldersAsTags, headers: o.headers, names: ui.names, systems: ui.systems });
    }

    function tagField() {
        const f = field('Add tags'); f.title = 'Added to every endpoint imported. Tags they already have stay.';
        const box = el('div', 'tag-chip-input');
        const tags = ui.review.options.tags;
        const set = next => { sendOptions({ tags: next }); ui.focusTags = true; };
        tags.forEach(t => {
            const chip = el('span', 'tag-chip'); chip.appendChild(el('span', 'tag-chip-label', t));
            const x = el('button', 'tag-chip-remove', '×'); x.type = 'button'; x.title = 'Remove ' + t; x.setAttribute('aria-label', 'Remove ' + t);
            x.addEventListener('click', () => set(tags.filter(o => o !== t)));
            chip.appendChild(x); box.appendChild(chip);
        });
        const input = el('input', 'tag-chip-textinput'); input.id = 'ieTagInput'; input.setAttribute('aria-label', 'Add a tag');
        input.placeholder = tags.length ? 'Another tag' : 'A tag, e.g. a person or a process';
        const add = () => { const v = input.value.trim().toLowerCase(); if (!v) return false; input.value = ''; if (tags.indexOf(v) === -1) set(tags.concat(v)); return true; };
        input.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ',') { if (add()) e.preventDefault(); }
            else if (e.key === 'Backspace' && !input.value && tags.length) set(tags.slice(0, -1));
        });
        input.addEventListener('blur', add);
        box.appendChild(input); f.appendChild(box);
        return f.done();
    }

    const USABLE = { New: true, Update: true };
    // Each cell that opens the row's details names its row: a click on it (not on Name or System, which are typed) shows them
    const mark = (node, row) => { node.dataset.ieRow = row.id; return node; };
    const statusCell = (value, row) => mark(value === 'New' ? pill('New', 'is-ok')
        : value === 'Update' ? pill('Update', 'is-warn', 'Replaces the one you have with this name. Its tags stay, and the import\'s are added')
        : pill(value, 'is-quiet', row.note), row);
    const changesCell = (value, row) => {
        if (row.status !== 'Update' || !row.changes) return mark(el('span', 'ie-quiet', ''), row);
        if (!row.changes.length) return mark(el('span', 'ie-quiet', 'Same as yours'), row);
        const b = mark(el('span', 'ie-link', row.changes.join(', ')), row); b.title = 'See yours and the file\'s side by side';
        return b;
    };
    const plainCell = (value, row) => mark(el('span', '', value == null ? '' : String(value)), row);

    /** The controller's rows, as the table shows them (a System by its name). */
    function reviewRows() {
        return ui.review.rows.map(r => Object.assign({}, r, {
            system: r.systemId ? systemName(r.systemId) : (r.systemName || ''),
            path: r.kind === 'environment' ? (r.baseUrl || '') : r.path,
            kind: r.kind === 'environment' ? 'Environment' : 'Endpoint',
            changed: (r.changes || []).join(', ')
        }));
    }

    function drawFile() {
        // The app's one box for a file, as Run Batch's (shared/dbmn-dropzone.js)
        const drop = el('dbmn-dropzone'); drop.id = 'ieDrop';
        drop.setAttribute('text', 'Drag & drop a file here, or click to browse');
        drop.setAttribute('hint', 'A DBMN file (.dbmn), a DBMN export (.dbmn.zip) or a Postman collection (.json)');
        drop.setAttribute('accept', '.dbmn,.zip,.json,application/zip,application/json');
        drop.addEventListener('dbmn-dropzone-file', e => readFile(e.detail.file));
        work.appendChild(drop);
        if (ui.reading) drop.busy = 'Reading ' + ui.reading + '…';
        const choose = button('Choose a file…', 'primary', () => drop.browse());
        choose.id = 'ieChoose'; choose.disabled = !!ui.reading;
        actions.append(choose);
    }

    function drawReview() {
        const file = ui.review.file, o = ui.review.options;
        const head = el('div', 'ie-line');
        const what = file.kind === 'postman'
            ? ['Postman collection', plural(file.endpoints, 'request')].concat(file.folders.length ? [plural(file.folders.length, 'folder')] : [])
            : [/\.dbmn$/i.test(file.name) ? 'DBMN file' : 'DBMN export']
                .concat((ui.review.objects || []).length ? [plural(ui.review.objects.length, 'object')] : [])
                .concat(file.endpoints || !((ui.review.objects || []).length || (ui.review.reports || []).length) ? [plural(file.endpoints, 'endpoint')] : [])
                .concat(['Query', 'Lookup table'].map(k => [k, (ui.review.reports || []).filter(r => r.kind === k).length]).filter(x => x[1]).map(x => plural(x[1], x[0].toLowerCase())))
                .concat(file.environments ? [plural(file.environments, 'environment')] : []);
        head.append(el('span', 'ie-file', file.title), el('span', 'ie-quiet', what.join(' · ')));
        work.appendChild(head);

        const options = el('div', 'ie-options');
        options.appendChild(tagField());
        const sys = field('System'); sys.title = file.kind === 'postman' ? 'For every endpoint. Change one in its row.' : 'For every endpoint, in place of the file\'s own. Change one in its row.';
        const select = el('select'); select.id = 'ieSystem'; select.setAttribute('aria-label', 'System');
        if (file.kind !== 'postman') { const keep = el('option', '', 'As in the file'); keep.value = ''; select.appendChild(keep); }
        ui.host.systems.forEach(s => { const opt = el('option', '', s.id === ui.host.activeSystemId ? s.name + ' (current)' : s.name); opt.value = s.id; select.appendChild(opt); });
        select.value = o.systemId || '';
        select.addEventListener('change', () => sendOptions({ systemId: select.value }));
        sys.appendChild(select); options.appendChild(sys.done());
        if (file.kind === 'postman') {
            const pm = field('From Postman'); const checks = el('div', 'ie-checks');
            checks.append(check('Folders as tags', o.foldersAsTags, v => sendOptions({ foldersAsTags: v }), file.folders.length ? file.folders.join(', ') + ': each becomes a tag' : 'This collection has no folders'),
                check('Headers', o.headers, v => sendOptions({ headers: v }), 'Bring each request\'s headers. They may hold keys or tokens: off unless you ask'));
            const info = el('button', 'ie-info-btn'); info.type = 'button'; info.id = 'ieHeadersInfo'; info.title = 'How DBMN treats headers'; info.setAttribute('aria-label', 'How DBMN treats headers');
            info.appendChild(icon('info')); info.addEventListener('click', headersHelp); checks.appendChild(info);
            pm.appendChild(checks); options.appendChild(pm.done());
        }
        work.appendChild(options);

        let rows = reviewRows();
        const usable = r => !!USABLE[r.status];
        // What is ticked is the screen's (by the row's id), so a filter hides rows without unticking them
        const picked = new Set(ui.picked || rows.filter(usable).map(r => r.id));
        const statusOn = v => !ui.statusFilter || ui.statusFilter.indexOf(v) !== -1;
        // Row by row: a row unticked is not imported, and its status says so. Ticked, one with a name already
        // here is an Update; renamed, it is New
        const drawn = r => usable(r) && !picked.has(r.id) ? Object.assign({}, r, { status: 'Skip', addTags: [], unticked: true }) : r;
        const view = () => rows.map(drawn);
        const shown = () => view().filter(r => statusOn(r.status));
        const hasEnvironments = () => rows.some(r => r.kind === 'Environment');
        const columns = () => [
            { id: 'status', name: 'Status', pinned: true, render: statusCell, width: 110, sortable: false, editable: false,
                filter: { label: 'Status', items: filterItems(['New', 'Update', 'Skip', 'Left out'], countBy(view(), r => r.status), ui.statusFilter) } },
            { id: 'changed', name: 'Changes', render: changesCell, width: 140, sortable: false, editable: false }
        ].concat(hasEnvironments() ? [{ id: 'kind', name: 'Kind', width: 110, editable: false }] : [], [
            { id: 'name', name: 'Name', width: 300 },
            { id: 'system', name: 'System', width: 130, editor: { options: () => ui.host.systems.map(s => s.name) } },
            { id: 'method', name: 'Method', width: 80, editable: false, render: plainCell },
            { id: 'path', name: 'Path', width: 290, editable: false, render: plainCell },
            { id: 'tags', name: 'Tags after import', render: (v, row) => mark(chips(row.hadTags, row.addTags), row), sortable: false, width: 250, editable: false },
            { id: 'note', name: 'Note', editable: false, render: plainCell }
        ]);
        // dobermann#74: the file's business objects, ticked unless already here (an object here gains only the
        // variants it lacks)
        const objectRows = (ui.review.objects || []).map(r => Object.assign({ id: r.key }, r));
        const objectsPicked = new Set(ui.objectsPicked || objectRows.filter(r => r.status !== 'Already here').map(r => r.id));
        let objectsTable = null;
        if (objectRows.length) {
            objectsTable = table([
                { id: 'status', name: 'Status', pinned: true, width: 130, sortable: false, render: v => pill(v, v === 'New' ? 'is-ok' : v === 'Adds variants' ? 'is-warn' : 'is-quiet') },
                { id: 'name', name: 'Object', width: 260 },
                { id: 'systemName', name: 'System', width: 130 },
                { id: 'adds', name: 'Variants it adds', sortable: false, render: v => el('span', '', (v || []).join(', ') || 'None: all here') }
            ], objectRows, 'Objects in the file', 'Search the objects', ['selectable']);
            objectsTable.id = 'ieReviewObjects';
            work.appendChild(objectsTable);
            objectsTable.addEventListener('dbmn-table-select', () => {
                objectsPicked.clear();
                objectsTable.selected.forEach(r => objectsPicked.add(r.id));
                count();
            });
        }

        // The file's queries and lookup tables, ticked unless already here
        const reportRows = (ui.review.reports || []).map(r => Object.assign({ id: r.key }, r));
        const canTake = r => r.status !== 'Left out';
        const reportsPicked = new Set(ui.reportsPicked || reportRows.filter(r => canTake(r) && r.status !== 'Already here').map(r => r.id));
        let reportsTable = null;
        const tickReports = () => { reportsTable.selected = reportRows.filter(r => reportsPicked.has(r.id)); };
        if (reportRows.length) {
            reportsTable = table([
                { id: 'status', name: 'Status', pinned: true, width: 130, sortable: false, render: v => pill(v, v === 'New' ? 'is-ok' : v === 'Adds rows' ? 'is-warn' : 'is-quiet') },
                { id: 'kind', name: 'Kind', width: 130 },
                { id: 'name', name: 'Name', width: 260 },
                { id: 'note', name: 'Note', sortable: false }
            ], reportRows, 'Queries and lookup tables in the file', 'Search the queries and lookup tables', ['selectable']);
            reportsTable.id = 'ieReviewReports';
            work.appendChild(reportsTable);
            reportsTable.addEventListener('dbmn-table-select', () => {
                const now = reportsTable.selected;
                reportsPicked.clear();
                now.filter(canTake).forEach(r => reportsPicked.add(r.id));
                // (one that can't be imported doesn't stay ticked)
                if (now.length !== reportsPicked.size) tickReports();
                count();
            });
        }

        const t = table(columns(), shown(), 'What is in the file', 'Search the file, or @status=update', ['selectable', 'editable']);
        t.id = 'ieReview';
        if (rows.length || !(objectRows.length || reportRows.length)) work.appendChild(t);

        const importBtn = button('', 'primary', () => {
            const ids = rows.filter(r => picked.has(r.id) && usable(r)).map(r => r.id);
            ui.importing = true; importBtn.disabled = true; importBtn.textContent = 'Importing…';
            send('import', { ids, objects: Array.from(objectsPicked), reports: Array.from(reportsPicked) });
        });
        importBtn.id = 'ieImport';
        const count = () => {
            const chosen = rows.filter(r => picked.has(r.id) && usable(r));
            const e = chosen.filter(r => r.kind === 'Endpoint').length, v = chosen.length - e, b = objectsPicked.size;
            const picks = kind => reportRows.filter(r => r.kind === kind && reportsPicked.has(r.id)).length, q = picks('Query'), l = picks('Lookup table'), x = b + q + l;
            importBtn.textContent = 'Import ' + [b ? plural(b, 'object') : '', e || (!v && !x) ? plural(e, 'endpoint') : '', v ? plural(v, 'environment') : '', q ? plural(q, 'query') : '', l ? plural(l, 'lookup table') : ''].filter(Boolean).join(', ');
            importBtn.disabled = (!chosen.length && !x) || ui.importing;
            ui.picked = Array.from(picked);
            ui.objectsPicked = Array.from(objectsPicked);
            ui.reportsPicked = Array.from(reportsPicked);
        };
        let setting = false;
        const tick = () => { setting = true; t.selected = shown().filter(r => picked.has(r.id)); setting = false; };
        // The table drawn again from what is ticked now (statuses and their counts follow the ticks)
        const redraw = () => {
            const held = t.held;
            setting = true; t.columns = columns(); t.rows = shown(); setting = false; tick();
            if (held && t.select) t.select(held.index, held.id);
        };
        // The controller sent the rows again (a choice, a name or a System changed): the table takes them, the ticks stay
        ui.refresh = () => {
            const before = new Set(rows.filter(usable).map(r => r.id));
            rows = reviewRows();
            // (a row that can be imported now and could not before, Skip → Update, is ticked)
            rows.forEach(r => { if (usable(r) && !before.has(r.id)) picked.add(r.id); });
            redraw(); count();
        };
        // A click on a row, anywhere but its box and the two cells that are typed in, shows what the file holds for it
        t.addEventListener('click', e => {
            if (e.target.closest('.dbmn-pick-box, .dbmn-cell-input, thead')) return;
            const cell = e.target.closest('td');
            const named = cell && (cell.querySelector('[data-ie-row]') || (e.target.closest && e.target.closest('[data-ie-row]')));
            if (named) showDetails(rows.find(r => r.id === named.dataset.ieRow));
        });
        // Name and System are typed in the table: the controller works the row out again from what was typed
        t.addEventListener('dbmn-table-edit', e => {
            let changed = false, same = false;
            e.detail.changes.forEach(c => {
                const row = c.row, v = String(c.value == null ? '' : c.value).trim();
                if (!row || row.kind !== 'Endpoint' || row.status === 'Left out') return;
                // (a cell closed as it was changes nothing, and the table is not drawn again under the next click)
                if (v === String(row[c.id] == null ? '' : row[c.id]).trim()) { same = true; return; }
                if (c.id === 'name') { if (v) ui.names[row.id] = v; else delete ui.names[row.id]; changed = true; }
                if (c.id === 'system' && systemId(v)) { ui.systems[row.id] = systemId(v); changed = true; }
            });
            if (changed) sendOptions(); else if (!same) setTimeout(ui.refresh);
        });
        t.addEventListener('dbmn-table-select', () => {
            if (setting) return;
            const now = new Set(t.selected.map(r => r.id));
            let changed = false;
            shown().forEach(r => {
                if (!USABLE[r.status] && !r.unticked) return;
                const on = now.has(r.id);
                if (on !== picked.has(r.id)) { changed = true; if (on) picked.add(r.id); else picked.delete(r.id); }
            });
            if (changed) redraw();
            count();
        });
        t.addEventListener('dbmn-table-filter', e => { if (e.detail.id !== 'status') return; ui.statusFilter = e.detail.values; redraw(); });
        requestAnimationFrame(() => { tick(); if (reportsTable) tickReports(); if (objectsTable) objectsTable.selected = objectRows.filter(r => objectsPicked.has(r.id)); count(); if (ui.focusTags) { ui.focusTags = false; const i = $('ieTagInput'); if (i) i.focus(); } });
        actions.append(button('Back', 'secondary', () => { ui.step = 1; ui.review = null; ui.refresh = null; send('reset'); draw(); }), importBtn);
    }

    /** "4 items, 1 query and 2 lookup tables imported": what an import brought, nothing it didn't. */
    function importedWhat(items, done, objs) {
        const rep = done.reports || { queries: [], tablesAdded: 0, rowsAdded: 0 };
        const parts = [objs ? plural(objs, 'object') : '', rep.queries.length ? plural(rep.queries.length, 'query') : '',
            rep.tablesAdded ? plural(rep.tablesAdded, 'lookup table') : rep.rowsAdded ? plural(rep.rowsAdded, 'lookup row') : ''].filter(Boolean);
        if (items || !parts.length) parts.unshift(plural(items, 'item'));
        return (parts.length > 1 ? parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1] : parts[0]) + ' imported';
    }

    function drawDone() {
        const done = ui.done;
        const rows = done.rows.map(r => Object.assign({}, r, {
            result: done.results[r.id] || (r.status === 'Left out' ? 'Left out' : 'Not imported'),
            path: r.kind === 'environment' ? (r.baseUrl || '') : r.path
        }));
        const n = v => rows.filter(r => r.result === v).length;
        const got = n('Imported') + n('Updated'), failed = n('Failed');
        // (dobermann#74: the objects a file brought count as well)
        const objs = done.objects ? (done.objects.added || 0) + (done.objects.variantsAdded && !done.objects.added ? 1 : 0) : 0;
        const top = el('div', 'ie-done' + (failed ? ' has-failed' : ''));
        top.append(icon(failed ? 'triangle-alert' : 'circle-check'), el('span', 'ie-done-title',
            importedWhat(got, done, objs) + (failed ? ', ' + failed + ' failed' : '')));
        work.appendChild(top);
        const line = el('div', 'ie-line');
        line.appendChild(el('span', 'ie-quiet', [n('Imported') + ' new', n('Updated') + ' updated', (rows.length - got - failed) + ' not imported'].join(' · ') + (done.tags.length ? ' · tagged' : '')));
        line.appendChild(chips(done.tags));
        work.appendChild(line);
        (done.rulesAdded || []).forEach(x => work.appendChild(el('div', 'ie-quiet', plural(x.rules, 'rule') + ' added to ' + x.system)));
        // dobermann#74: the objects the file brought
        if (done.objects && (done.objects.added || done.objects.variantsAdded)) {
            const line2 = el('div', 'ie-quiet', 'Objects: ' + plural(done.objects.added, 'new object') + ', ' + plural(done.objects.variantsAdded, 'variant') + ' added');
            line2.id = 'ieDoneObjects';
            work.appendChild(line2);
        }
        const rep = done.reports;
        if (rep) {
            const said = [rep.queries.length ? plural(rep.queries.length, 'query') + ' imported: ' + rep.queries.map(q => q.name).join(', ') : '',
                rep.tablesAdded ? plural(rep.tablesAdded, 'new lookup table') : '', rep.rowsAdded ? plural(rep.rowsAdded, 'row') + ' added to your lookup tables' : ''].filter(Boolean);
            const line3 = el('div', 'ie-quiet', said.join(' · ') || 'Lookup tables: nothing new in the file');
            line3.id = 'ieDoneReports';
            work.appendChild(line3);
        }
        (done.errors || []).concat(done.warnings || []).slice(0, 5).forEach(text => work.appendChild(el('div', 'ie-problem', text)));
        let only = null;
        const on = v => !only || only.indexOf(v) !== -1;
        const tone = { Imported: 'is-ok', Updated: 'is-warn', Failed: 'is-bad' };
        const columns = () => [
            { id: 'result', name: 'Status', pinned: true, width: 130, sortable: false, render: v => pill(v, tone[v] || 'is-quiet'),
                filter: { label: 'Status', items: filterItems(['Imported', 'Updated', 'Failed', 'Not imported', 'Left out'], countBy(rows, r => r.result), only) } },
            { id: 'name', name: 'Name', width: 320 }, { id: 'method', name: 'Method', width: 80 }, { id: 'path', name: 'Path', width: 290 },
            { id: 'tags', name: 'Tags', sortable: false, width: 250, render: (v, row) => done.results[row.id] ? chips(row.hadTags.concat(row.addTags)) : '' },
            { id: 'note', name: 'Note' }
        ];
        const t = table(columns(), rows, 'What was imported', 'Search, or @result=updated'); t.id = 'ieDone';
        t.addEventListener('dbmn-table-filter', e => { only = e.detail.values; t.columns = columns(); t.rows = rows.filter(r => on(r.result)); });
        if (rows.length || !(objs || rep)) work.appendChild(t);
        const again = button('Import another file', 'secondary', () => { ui.step = 1; ui.review = null; ui.done = null; send('reset'); draw(); });
        const show = button('Show them in Endpoints', 'primary', () => send('show', { search: done.tags.length ? '@tag=' + (/\s/.test(done.tags[0]) ? '"' + done.tags[0] + '"' : done.tags[0]) : '' }),
            done.tags.length ? 'Opens Endpoints on the tag ' + done.tags[0] : 'Opens Endpoints');
        show.id = 'ieShow';
        // One query brought: it is what the file was for, so it is the next step
        const one = done.canOpenQuery && rep && rep.queries.length === 1 ? rep.queries[0] : null;
        if (one) {
            const open = button('Open ' + one.name, 'primary', () => send('openQuery', { id: one.id }), 'Opens the query. Nothing runs until you click Run query'); open.id = 'ieOpenQuery';
            show.className = 'btn btn-secondary';
            actions.append(again, show, open);
        } else actions.append(again, show);
    }

    function drawImport() {
        // (the strip is given its steps once: given again, it starts over from the first and visibly jumps)
        if (ui.stepsFor !== 'import') { ui.stepsFor = 'import'; steps.steps = [{ label: 'File' }, { label: 'Review' }, { label: 'Done' }]; }
        const s = ui.step;
        steps.render([1, 2, 3].map(n => ({ status: s === 3 ? 'done' : n === s ? 'current' : n < s ? 'done' : 'pending' })), s);
        ui.refresh = null;
        if (s === 1 || !ui.review) drawFile();
        else if (s === 2) drawReview();
        else drawDone();
    }

    /* ── Export: the same table, over what you have ─────────────────── */

    function exportedWhat(x) {
        return [plural(x.endpoints, 'endpoint'), plural(x.environments, 'environment')].concat(x.objects ? [plural(x.objects, 'business object')] : [], x.queries ? [plural(x.queries, 'query')] : [], x.lookups ? [plural(x.lookups, 'lookup table')] : []).join(', ');
    }

    function drawExport() {
        if (ui.stepsFor !== 'export') { ui.stepsFor = 'export'; steps.steps = [{ label: 'Choose' }, { label: 'Done' }]; }
        const s = ui.exportStep;
        steps.render([1, 2].map(n => ({ status: s === 2 ? 'done' : n === s ? 'current' : 'pending' })), s);
        const picked = ui.exportPicked;
        // (what was ticked and has since been deleted is not exported)
        const have = { endpoints: new Set(ui.host.endpoints.map(e => e.id)), environments: new Set(ui.host.environments.map(e => e.id)),
            queries: new Set(ui.host.queries.map(e => e.id)), lookups: new Set(ui.host.lookups.map(e => e.id)) };
        Object.keys(have).forEach(k => picked[k].forEach(id => { if (!have[k].has(id)) picked[k].delete(id); }));
        const total = () => [plural(picked.endpoints.size, 'endpoint'), plural(picked.environments.size, 'environment')]
            .concat(picked.queries.size ? [plural(picked.queries.size, 'query')] : [], picked.lookups.size ? [plural(picked.lookups.size, 'lookup table')] : []).join(', ');

        if (s === 2 && ui.exported) {
            const x = ui.exported;
            const top = el('div', 'ie-done');
            top.append(icon('circle-check'), el('span', 'ie-done-title', 'Exported ' + exportedWhat(x)));
            work.appendChild(top);
            work.appendChild(el('div', 'ie-quiet', (x.path ? 'Saved as ' + x.path : 'Saved by your browser, in its downloads')
                + (x.environments ? (x.credentialsIncluded ? ' · passwords and tokens are in the file: treat it as you would a password' : ' · passwords and tokens left out') : '')
                + (x.systemRules || []).map(r => ' · ' + r.name + '\'s ' + plural(r.rules, 'rule')).join('')));
            work.appendChild(el('div', 'ie-fill'));
            actions.append(button('Export again', 'secondary', () => { ui.exportStep = 1; ui.exported = null; draw(); }));
            if (ui.host.canReveal && x.path) actions.append(button('Show in folder', 'primary', () => send('reveal', { path: x.path })));
            return;
        }

        const kind = ui.exportKind;
        const head = el('div', 'ie-line');
        const choices = el('dbmn-choices'); choices.id = 'ieExportKind'; choices.setAttribute('label', 'What to export');
        head.append(choices, el('span', 'ie-quiet', 'Tick what to export. It is saved as one DBMN export (.dbmn.zip), which Import reads.'));
        work.appendChild(head);
        if (kind === 'environments') {
            const opts = el('div', 'ie-options'); const f = field('Passwords and tokens',
                'Off: OAuth client secrets and service-account keys are left out, so the file is safe to share. Whoever imports it enters their own.');
            const checks = el('div', 'ie-checks');
            checks.append(check('Include them in the file', ui.includeCredentials, v => { ui.includeCredentials = v; draw(); }));
            f.id = 'ieCredentials'; f.appendChild(checks); opts.appendChild(f.done()); work.appendChild(opts);
        }
        // #62: the rules of the Systems what is ticked is on, ticked to go with them; drawn again as rows are ticked
        const rulesBox = el('div', 'ie-options'); rulesBox.id = 'ieSystemRules';
        work.appendChild(rulesBox);
        // The business objects the ticked endpoints send: they always go in the file, every variant, so the endpoints work after Import
        const objectsBox = el('div', 'ie-options'); objectsBox.id = 'ieObjects';
        work.appendChild(objectsBox);
        const drawObjects = () => {
            objectsBox.replaceChildren();
            const ids = new Set();
            ui.host.endpoints.forEach(e => { if (picked.endpoints.has(e.id)) (e.objects || []).forEach(id => ids.add(id)); });
            const going = (ui.host.objects || []).filter(o => ids.has(o.id));
            objectsBox.hidden = !going.length;
            if (!going.length) return;
            const f = field('Business objects', 'The endpoints ticked send these, so they go in the file with every variant.');
            const list = el('div', 'ie-objects');
            going.forEach(o => {
                const line = el('div', 'ie-object');
                line.appendChild(el('span', '', o.name + ' (' + plural(o.variants, 'variant') + ')'));
                const by = ui.host.endpoints.filter(e => picked.endpoints.has(e.id) && (e.objects || []).indexOf(o.id) !== -1).map(e => e.name);
                if (by.length) line.appendChild(el('span', 'ie-quiet', 'sent by ' + (by.length > 3 ? by.slice(0, 3).join(', ') + ' and ' + (by.length - 3) + ' more' : by.join(', '))));
                list.appendChild(line);
            });
            f.appendChild(list); objectsBox.appendChild(f.done());
        };
        const rulesSystems = () => {
            const on = new Set();
            ui.host.endpoints.forEach(e => { if (picked.endpoints.has(e.id) && e.systemId) on.add(e.systemId); });
            ui.host.environments.forEach(e => { if (picked.environments.has(e.id) && e.systemId) on.add(e.systemId); });
            return ui.host.systems.filter(sys => on.has(sys.id) && sys.rules > 0);
        };
        const drawRules = () => {
            rulesBox.replaceChildren();
            const withRules = rulesSystems();
            rulesBox.hidden = !withRules.length;
            if (!withRules.length) return;
            const f = field('Rules', 'A System\'s rules flag a response as an Error or a Warning. Ticked, they go in the file, and Import offers them to that System.');
            const checks = el('div', 'ie-checks');
            withRules.forEach(sys => checks.append(check('Include ' + sys.name + '\'s rules (' + sys.rules + ')', !ui.leaveRules.has(sys.id),
                v => { if (v) ui.leaveRules.delete(sys.id); else ui.leaveRules.add(sys.id); })));
            f.appendChild(checks); rulesBox.appendChild(f.done());
        };

        const filters = ui.exportFilters;
        const all = kind === 'endpoints'
            ? ui.host.endpoints.map(e => Object.assign({}, e, { system: systemName(e.systemId), tagText: (e.tags || []).join(' ') }))
            : kind === 'environments' ? ui.host.environments.map(e => Object.assign({}, e, { system: systemName(e.systemId), secrets: ui.includeCredentials ? 'Included' : 'Left out' }))
                : ui.host[kind].map(r => Object.assign({}, r));
        const onSystem = r => (kind !== 'endpoints' && kind !== 'environments') || !filters.system || filters.system.indexOf(r.system) !== -1;
        const onTag = r => kind !== 'endpoints' || !filters.tag || (r.tags || []).some(t => filters.tag.indexOf(t) !== -1) || (!(r.tags || []).length && filters.tag.indexOf('') !== -1);
        const shown = () => all.filter(r => onSystem(r) && onTag(r));
        const systemsHere = Array.from(new Set(all.map(r => r.system))).sort();
        const tagsHere = kind === 'endpoints' ? Array.from(new Set([].concat.apply([], all.map(r => (r.tags && r.tags.length ? r.tags : ['']))))).sort() : [];
        const systemColumn = () => ({ id: 'system', name: 'System', width: 150,
            filter: { label: 'System', items: filterItems(systemsHere, countBy(all, r => r.system), filters.system) } });
        const columns = () => kind === 'endpoints'
            ? [{ id: 'name', name: 'Name', width: 330 }, systemColumn(), { id: 'method', name: 'Method', width: 80 }, { id: 'path', name: 'Path', width: 320 },
                { id: 'tagText', name: 'Tags', sortable: false, width: 280, render: (v, row) => chips(row.tags),
                    filter: { label: 'Tags', items: filterItems(tagsHere, countBy(all, r => (r.tags && r.tags.length ? r.tags : [''])), filters.tag) } }]
            : kind === 'environments' ? [{ id: 'name', name: 'Name', width: 260 }, systemColumn(), { id: 'baseUrl', name: 'Base URL', width: 360 }, { id: 'secrets', name: 'Passwords and tokens' }]
                : kind === 'queries' ? [{ id: 'name', name: 'Name', width: 300 }, { id: 'views', name: 'Views', width: 420, sortable: false }, { id: 'files', name: 'Files it reads (not in the export)', sortable: false }]
                    : [{ id: 'name', name: 'Name', width: 300 }, { id: 'columns', name: 'Columns', width: 420, sortable: false }, { id: 'rows', name: 'Rows', width: 100 }];
        const labels = { endpoints: ['Your endpoints', 'Search your endpoints, or @system=…'], environments: ['Your environments', 'Search your environments'],
            queries: ['Your queries', 'Search your queries'], lookups: ['Your lookup tables', 'Search your lookup tables'] };
        const t = table(columns(), shown(), labels[kind][0], labels[kind][1], ['selectable']);
        t.id = 'ieExport';
        work.appendChild(t);

        const go = button('', 'primary', () => {
            ui.exporting = true; go.disabled = true; go.textContent = 'Exporting…';
            send('export', { endpoints: Array.from(picked.endpoints), environments: Array.from(picked.environments), queries: Array.from(picked.queries), lookups: Array.from(picked.lookups), includeCredentials: ui.includeCredentials,
                systemRules: rulesSystems().filter(sys => !ui.leaveRules.has(sys.id)).map(sys => sys.id) });
        });
        go.id = 'ieExportGo';
        const setChoices = () => {
            choices.choices = [{ id: 'endpoints', label: 'Endpoints', icon: 'notebook-tabs', count: picked.endpoints.size || undefined },
                { id: 'environments', label: 'Environments', icon: 'server', count: picked.environments.size || undefined }]
                .concat(ui.host.hasReports ? [{ id: 'queries', label: 'Queries', icon: 'database', count: picked.queries.size || undefined },
                    { id: 'lookups', label: 'Lookup tables', icon: 'file-spreadsheet', count: picked.lookups.size || undefined }] : []);
            choices.value = kind;
        };
        const count = () => { go.textContent = 'Export ' + total(); go.disabled = !Object.keys(picked).some(k => picked[k].size) || ui.exporting; setChoices(); drawRules(); drawObjects(); };
        let setting = false;
        const tick = () => { setting = true; t.selected = shown().filter(r => picked[kind].has(r.id)); setting = false; };
        t.addEventListener('dbmn-table-select', () => {
            if (setting) return;
            const now = new Set(t.selected.map(r => r.id));
            const added = shown().filter(r => now.has(r.id) && !picked[kind].has(r.id));
            shown().forEach(r => { if (now.has(r.id)) picked[kind].add(r.id); else picked[kind].delete(r.id); });
            // An endpoint ticked that sends an object ticks the other endpoints that send it too (James, 2026-12-24:
            // export it all; untick what isn't wanted, and Import chooses again). Only as it is ticked, so an untick stays
            if (kind === 'endpoints' && added.length) {
                const objects = new Set([].concat.apply([], added.map(r => r.objects || [])));
                if (objects.size) {
                    ui.host.endpoints.forEach(e => { if ((e.objects || []).some(id => objects.has(id))) picked.endpoints.add(e.id); });
                    tick();
                }
            }
            // A query ticked ticks the endpoints it runs, and either ticks the lookup tables it reads, so the file works
            // as it is. Only as it is ticked, as above
            if (kind === 'queries') added.forEach(q => q.endpoints.forEach(id => picked.endpoints.add(id)));
            const reads = kind === 'queries' ? added.concat(ui.host.endpoints.filter(e => added.some(q => q.endpoints.indexOf(e.id) !== -1))) : kind === 'endpoints' ? added : [];
            reads.forEach(r => (r.lookups || []).forEach(id => picked.lookups.add(id)));
            count();
        });
        t.addEventListener('dbmn-table-filter', e => {
            if (e.detail.id === 'system') filters.system = e.detail.values; else if (e.detail.id === 'tagText') filters.tag = e.detail.values; else return;
            t.columns = columns(); t.rows = shown(); tick();
        });
        choices.addEventListener('dbmn-choices-change', e => { ui.exportKind = e.detail.id; ui.exportFilters = { system: null, tag: null }; draw(); });
        requestAnimationFrame(() => { tick(); count(); });
        actions.append(go);
    }

    /* ── The screen ─────────────────────────────────────────────────── */

    function draw() {
        work.replaceChildren(); actions.replaceChildren();
        modeChoices.choices = [{ id: 'import', label: 'Import', icon: 'square-arrow-down' }, { id: 'export', label: 'Export', icon: 'square-arrow-up' }];
        modeChoices.value = ui.mode;
        (ui.mode === 'import' ? drawImport : drawExport)();
        if (window.Icons) window.Icons.injectIcons(document.body);
    }
    modeChoices.addEventListener('dbmn-choices-change', e => { ui.mode = e.detail.id; draw(); });

    window.addEventListener('message', event => {
        const msg = event.data;
        if (!msg || msg.type !== 'importExport') return;
        if (msg.event === 'mode') {
            if (msg.mode !== ui.mode) { ui.mode = msg.mode === 'export' ? 'export' : 'import'; draw(); }
        } else if (msg.event === 'state') {
            ui.host = { systems: msg.systems || [], endpoints: msg.endpoints || [], environments: msg.environments || [], objects: msg.objects || [], queries: msg.queries || [], lookups: msg.lookups || [], hasReports: !!msg.hasReports, activeSystemId: msg.activeSystemId || '', canReveal: !!msg.canReveal };
            // (Review and Done keep what they show; the lists Export ticks from are drawn again)
            if (ui.mode === 'export' ? ui.exportStep === 1 : ui.step === 1) draw();
        } else if (msg.event === 'review') {
            ui.reading = '';
            const redraw = ui.redraw || ui.step !== 2 || !ui.refresh || !ui.review || ui.review.file.name !== msg.file.name;
            ui.review = msg; ui.step = 2; ui.redraw = false;
            if (redraw || ui.mode !== 'import') { if (ui.mode === 'import') draw(); }
            else ui.refresh();
        } else if (msg.event === 'imported') {
            ui.importing = false; ui.done = msg; ui.step = 3; ui.picked = null; ui.objectsPicked = null; ui.reportsPicked = null;
            const ok = Object.keys(msg.results).filter(id => msg.results[id] !== 'Failed').length;
            const objs = msg.objects ? (msg.objects.added || 0) + (msg.objects.variantsAdded && !msg.objects.added ? 1 : 0) : 0;
            toast((msg.errors || []).length ? 'warn' : 'info', importedWhat(ok, msg, objs) + ((msg.errors || []).length ? ', ' + msg.errors.length + ' failed' : ''));
            if (ui.mode === 'import') draw();
        } else if (msg.event === 'exported') {
            ui.exporting = false;
            if (!msg.cancelled) { ui.exported = msg; ui.exportStep = 2; toast('info', 'Exported ' + exportedWhat(msg)); }
            if (ui.mode === 'export') draw();
        } else if (msg.event === 'error') {
            ui.reading = ''; ui.importing = false; ui.exporting = false;
            toast('error', msg.message || 'That did not work.');
            draw();
        }
    });

    customElements.whenDefined('dbmn-table').then(() => { draw(); send('ready'); });
})();
