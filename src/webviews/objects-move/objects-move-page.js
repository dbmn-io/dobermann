// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Move to objects' script (dobermann#74; page: screens/objects-move/objects-move-page.ts). It decides nothing:
 * the controller (objects-move.controller.ts) works out every object, variant and fold. This passes them to
 * <dbmn-table>, the steps to <dbmn-steps>, and what was ticked back.
 *
 *   Systems (only when some endpoints have none) → Objects → Fold → Done
 */
(function () {
    'use strict';

    const vscode = acquireVsCodeApi();
    const $ = id => document.getElementById(id);
    const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
    const icon = name => { const s = el('span', 'icon'); s.innerHTML = window.Icons.icon(name); return s; };
    const pill = (text, tone, title) => { const p = el('span', 'status-pill-generic ' + tone, text); if (title) p.title = title; return p; };
    const button = (text, kind, click, title) => { const b = el('button', 'btn btn-' + kind, text); b.type = 'button'; if (title) b.title = title; b.addEventListener('click', click); return b; };
    const plural = (n, word) => n.toLocaleString() + ' ' + word + (n === 1 ? '' : 's');
    const send = (type, more) => vscode.postMessage(Object.assign({ type }, more || {}));
    const plain = v => el('span', '', v == null ? '' : String(v));

    const work = $('omWork'), actions = $('omActions'), steps = $('omSteps');
    const ui = { state: null, step: 0, objects: null, folds: new Set(), open: null, done: null, moving: false, systemsTicked: new Set() };

    function table(label, placeholder, columns, rows, flags) {
        const t = el('dbmn-table');
        t.setAttribute('label', label); t.setAttribute('searchable', ''); t.setAttribute('locked', ''); t.setAttribute('placeholder', placeholder);
        (flags || []).forEach(f => t.setAttribute(f, ''));
        t.columns = columns; t.rows = rows;
        return t;
    }

    function tags(list) {
        const box = el('span', 'om-tags');
        (list || []).forEach(t => box.appendChild(el('span', 'tag-chip', t)));
        return box;
    }

    /** The steps shown: Systems only while some endpoints have none. */
    function stepList() {
        const s = ui.state;
        return (s && s.noSystem.length ? ['Systems'] : []).concat(['Objects', 'Fold', 'Done']);
    }

    function drawSteps() {
        const list = stepList();
        steps.steps = list.map(label => ({ label }));
        const at = ui.done ? list.length - 1 : Math.min(ui.step, list.length - 1);
        steps.render(list.map((_, i) => ({ status: ui.done ? 'done' : i === at ? 'current' : i < at ? 'done' : 'pending' })), at + 1);
    }

    function stepName() {
        return ui.done ? 'Done' : stepList()[Math.min(ui.step, stepList().length - 1)];
    }

    function drawUndo() {
        const box = $('omUndo');
        const u = ui.state && ui.state.undo;
        box.hidden = !u;
        box.replaceChildren();
        if (!u) return;
        box.append(icon('history'), el('span', '', 'Last move, ' + new Date(u.at).toLocaleString() + ': ' + plural(u.moved, 'endpoint') + ' moved' + (u.folded ? ', ' + u.folded + ' folded' : '') + '.'),
            button('Undo', 'secondary', () => send('move.undo'), 'Put the endpoints and objects back as they were before it'));
        if (window.Icons) window.Icons.injectIcons(box);
    }

    /* ── Systems: endpoints with none given one ─────────────────────── */
    function drawSystems() {
        const s = ui.state;
        const head = el('div', 'om-line');
        head.append(el('span', 'om-title', plural(s.noSystem.length, 'endpoint') + ' with no System'),
            el('span', 'om-quiet', 'An object belongs to a System. Give these one and they can be moved too, or go on without them.'));
        work.appendChild(head);

        const name = id => ((s.systems.find(x => x.id === id) || {}).name || '');
        const rows = s.noSystem.map(e => ({ id: e.id, name: e.name, method: e.method, path: e.path,
            system: e.given ? name(e.given) : '', suggested: e.suggested ? name(e.suggested) : (e.candidates.length ? e.candidates.map(c => c.name).join(' or ') : '') }));
        const t = table('Endpoints with no System', 'Search, or @suggested=…', [
            { id: 'name', name: 'Endpoint', width: 280 },
            { id: 'method', name: 'Method', width: 80, render: plain },
            { id: 'path', name: 'URL', width: 360, render: plain },
            { id: 'system', name: 'System given', width: 150 },
            { id: 'suggested', name: 'Suggested', width: 200, render: v => v ? plain(v) : el('span', 'om-quiet', 'Used under no other System') }
        ], rows, ['selectable']);
        t.id = 'omSystems';
        t.selected = rows.filter(r => ui.systemsTicked.has(r.id));
        t.addEventListener('dbmn-table-select', () => { ui.systemsTicked = new Set(t.selected.map(r => r.id)); });

        const tools = el('div', 'om-tools');
        const select = el('select'); select.id = 'omSystemPick'; select.setAttribute('aria-label', 'System');
        const none = el('option', '', 'No System'); none.value = ''; select.appendChild(none);
        s.systems.forEach(x => { const o = el('option', '', x.name); o.value = x.id; select.appendChild(o); });
        const give = button('Give the ticked', 'secondary', () => {
            if (!ui.systemsTicked.size) { window.DbmnToast && window.DbmnToast.info('Tick the endpoints first.'); return; }
            send('move.system', { ids: [...ui.systemsTicked], systemId: select.value });
        }, 'The System picked, for every endpoint ticked');
        give.id = 'omGive';
        const suggested = s.noSystem.filter(e => e.suggested && !e.given);
        const useAll = button('Use the ' + plural(suggested.length, 'suggestion'), 'secondary', () => {
            const by = new Map();
            suggested.forEach(e => { by.set(e.suggested, (by.get(e.suggested) || []).concat(e.id)); });
            by.forEach((ids, systemId) => send('move.system', { ids, systemId }));
        }, 'Each endpoint given the one System its URL is used under elsewhere');
        useAll.id = 'omUseSuggested';
        useAll.disabled = !suggested.length;
        tools.append(select, give, useAll);
        t.addTools(tools);
        work.appendChild(t);

        const next = button('Next', 'primary', () => { ui.step++; draw(); });
        next.id = 'omNext';
        actions.append(next);
    }

    /* ── Objects: the objects suggested, ticked ones made ──────────────── */
    function drawObjects() {
        const s = ui.state;
        if (!ui.objects) ui.objects = new Set(s.objects.filter(o => o.suggested).map(o => o.id));
        const head = el('div', 'om-line');
        const sent = s.objects.reduce((n, o) => n + o.endpoints, 0);
        head.append(el('span', 'om-title', plural(s.objects.length, 'object') + ' found in ' + plural(sent, 'endpoint')),
            el('span', 'om-quiet', 'Ticked: sent by more than one endpoint, or added to an object you have. Click a name to see its variants.'));
        work.appendChild(head);
        if (s.left.length) {
            const left = el('div', 'om-left');
            left.appendChild(el('span', '', 'Left as they are:'));
            s.left.forEach(l => left.appendChild(el('span', '', l.count + ' · ' + l.reason)));
            work.appendChild(left);
        }

        const rows = s.objects.map(o => ({ id: o.id, name: o.name, system: o.system, variants: o.variants.length, endpoints: o.endpoints, what: o.existing ? 'Adds to yours' : 'New', o }));
        const t = table('Objects to make', 'Search, or @system=…', [
            { id: 'name', name: 'Object', width: 260, render: (v, row) => { const b = el('button', 'om-name', v); b.type = 'button'; b.dataset.omObject = row.id; return b; } },
            { id: 'what', name: 'Status', width: 130, render: v => pill(v, v === 'New' ? 'status-pill-info' : 'status-pill-success') },
            { id: 'system', name: 'System', width: 150, render: plain },
            { id: 'variants', name: 'Variants', width: 90, numbers: true },
            { id: 'endpoints', name: 'Endpoints', width: 100, numbers: true }
        ], rows, ['selectable']);
        t.id = 'omObjects';
        let setting = true;
        t.selected = rows.filter(r => ui.objects.has(r.id));
        setting = false;
        t.addEventListener('dbmn-table-select', () => { if (!setting) { ui.objects = new Set(t.selected.map(r => r.id)); count(); } });
        t.addEventListener('click', e => {
            const b = e.target.closest('[data-om-object]');
            if (!b) return;
            e.stopPropagation();
            ui.open = b.dataset.omObject;
            drawDetail();
        }, true);
        work.appendChild(t);

        const detail = el('div', 'om-detail-box'); detail.id = 'omDetail';
        work.appendChild(detail);
        drawDetail();

        const next = button('', 'primary', () => { ui.step++; draw(); });
        next.id = 'omNext';
        const count = () => { next.textContent = 'Next: ' + plural(ui.objects.size, 'object'); next.disabled = !ui.objects.size; };
        count();
        if (stepList()[0] === 'Systems') actions.append(button('Back', 'secondary', () => { ui.step--; draw(); }));
        actions.append(next);
    }

    /** The object clicked: its variants, each with the endpoints whose document it is. */
    function drawDetail() {
        const box = $('omDetail');
        if (!box) return;
        box.replaceChildren();
        const o = ui.state.objects.find(x => x.id === ui.open);
        if (!o) return;
        const head = el('div', 'om-line');
        head.append(el('span', 'om-title', o.name), el('span', 'om-quiet', plural(o.variants.length, 'variant') + ' · ' + o.system));
        box.appendChild(head);
        const rows = [];
        o.variants.forEach(v => v.endpoints.forEach((e, i) => rows.push({ variant: i ? '' : v.name, tags: i ? [] : v.tags, endpoint: e.name, method: e.method, path: e.path })));
        const t = table(o.name + "'s variants", 'Search its variants', [
            { id: 'variant', name: 'Variant', width: 260 },
            { id: 'tags', name: 'Tags', width: 200, render: v => tags(v), sortable: false },
            { id: 'endpoint', name: 'From endpoint', width: 260 },
            { id: 'method', name: 'Method', width: 80, render: plain },
            { id: 'path', name: 'URL', render: plain }
        ], rows);
        t.classList.add('om-detail');
        t.id = 'omVariants';
        box.appendChild(t);
    }

    /* ── Fold: endpoints that now differ only in the variant they send ── */
    function drawFold() {
        const s = ui.state;
        const folds = s.folds.filter(f => s.objects.some(o => o.name === f.object && ui.objects.has(o.id)));
        const head = el('div', 'om-line');
        head.append(el('span', 'om-title', folds.length ? plural(folds.length, 'endpoint') + ' could stand for others' : 'Nothing to fold'),
            el('span', 'om-quiet', 'Optional. Endpoints on one URL that would differ only in the variant they send can be one endpoint: pick the variant when you run it. Off unless ticked.'));
        work.appendChild(head);
        const rows = folds.map(f => ({ id: f.id, keep: f.keep, remove: f.remove.join(', '), count: f.remove.length, object: f.object, method: f.method, path: f.path }));
        const t = table('Endpoints to fold', 'Search', [
            { id: 'keep', name: 'Kept', width: 260 },
            { id: 'remove', name: 'Folds in', width: 340, wrap: true },
            { id: 'object', name: 'Object', width: 180, render: plain },
            { id: 'method', name: 'Method', width: 80, render: plain },
            { id: 'path', name: 'URL', render: plain }
        ], rows, ['selectable']);
        t.id = 'omFolds';
        t.emptyText = () => 'No endpoints would differ only in their variant.';
        let setting = true;
        t.selected = rows.filter(r => ui.folds.has(r.id));
        setting = false;
        t.addEventListener('dbmn-table-select', () => { if (!setting) { ui.folds = new Set(t.selected.map(r => r.id)); count(); } });
        work.appendChild(t);

        const go = button('', 'primary', () => {
            ui.moving = true; go.disabled = true; go.textContent = 'Moving…';
            send('move.apply', { objects: [...ui.objects], folds: [...ui.folds].filter(id => folds.some(f => f.id === id)) });
        });
        go.id = 'omMove';
        const count = () => {
            const n = [...ui.folds].filter(id => folds.some(f => f.id === id)).length;
            go.textContent = 'Move ' + plural(ui.objects.size, 'object') + (n ? ', fold ' + n : '');
            go.disabled = ui.moving || !ui.objects.size;
        };
        count();
        actions.append(button('Back', 'secondary', () => { ui.step--; draw(); }), go);
    }

    function drawDone() {
        const box = el('div', 'om-done');
        const title = el('div', 'om-title'); title.append(icon('package-check'), document.createTextNode('Moved: ' + ui.done));
        box.append(title, el('span', 'om-quiet', 'Each endpoint sends the variant it sent before; pick another beside Request Body. Undo, above, puts everything back as it was.'));
        work.appendChild(box);
        actions.append(button('Move more', 'secondary', () => { ui.done = null; ui.step = 0; ui.objects = null; ui.folds = new Set(); draw(); }));
    }

    function draw() {
        work.replaceChildren(); actions.replaceChildren();
        drawUndo();
        if (!ui.state) { work.appendChild(el('span', 'om-quiet', 'Reading your endpoints…')); return; }
        drawSteps();
        const name = stepName();
        if (name === 'Systems') drawSystems();
        else if (name === 'Objects') drawObjects();
        else if (name === 'Fold') drawFold();
        else drawDone();
        if (window.Icons) window.Icons.injectIcons(document.body);
    }

    window.addEventListener('message', event => {
        const m = event.data || {};
        if (m.type === 'move.state') {
            const before = ui.state;
            ui.state = m;
            ui.moving = false;
            // (objects suggested anew after a System was given: ticked as suggested; the ones already chosen kept)
            if (ui.objects && before) {
                const known = new Set(before.objects.map(o => o.id));
                m.objects.forEach(o => { if (!known.has(o.id) && o.suggested) ui.objects.add(o.id); });
                const now = new Set(m.objects.map(o => o.id));
                ui.objects = new Set([...ui.objects].filter(id => now.has(id)));
            }
            draw();
        } else if (m.type === 'move.done') {
            ui.done = m.words;
            draw();
        }
    });

    draw();
    send('move.ready');
})();
