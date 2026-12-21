// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Objectify's script (dobermann#74; page: screens/objects-move/objects-move-page.ts). It decides nothing: the
 * controller (objects-move.controller.ts) works out the object, its variants and what is checked. This draws the
 * three steps and sends back what was chosen.
 *
 *   Object → Endpoints → Variants → Objectify (then Done, with Undo)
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
    const STEPS = ['Object', 'Endpoints', 'Variants'];
    /** target: { objectId } or { name }; ticked: endpoint ids; names: variant names by their first endpoint. */
    const ui = { state: null, step: 0, target: null, newName: '', ticked: null, names: {}, plan: null, fold: true, done: null, busy: false };

    const choice = () => ({ target: ui.target, endpointIds: [...(ui.ticked || [])], names: ui.names });

    function drawSteps() {
        steps.steps = STEPS.map(label => ({ label }));
        const at = ui.done ? STEPS.length : ui.step;
        steps.render(STEPS.map((_, i) => ({ status: i < at ? 'done' : i === at ? 'current' : 'pending' })), Math.min(at, STEPS.length - 1) + 1);
    }

    function drawHead() {
        const s = ui.state;
        $('omTitle').textContent = s && s.start ? 'Objectify ' + s.start.name : 'Objectify';
        const lead = $('omLead');
        lead.replaceChildren();
        if (!s || !s.start) return;
        lead.append(el('span', 'om-method', s.start.method), el('span', 'om-path', ' ' + s.start.path), el('span', 'om-quiet', s.start.system ? ' · ' + s.start.system : ''));
    }

    function drawUndo() {
        const box = $('omUndo');
        const u = ui.state && ui.state.undo;
        box.hidden = !u || !!ui.done;
        box.replaceChildren();
        if (!u || ui.done) return;
        box.append(icon('history'), el('span', '', 'Last Objectify, ' + new Date(u.at).toLocaleString() + ': ' + plural(u.moved, 'endpoint') + (u.removed ? ', ' + u.removed + ' made one' : '') + '.'),
            button('Undo', 'secondary', () => send('obj.undo'), 'Put the endpoints and objects back as they were'));
    }

    /* ── 1 · Object: one of the System's, or a new one ─────────────── */
    function drawObject() {
        const s = ui.state;
        work.appendChild(el('p', 'om-step-lead', 'Its document becomes an object. Add it to one this System has, or make a new one.'));
        const cards = el('div', 'om-cards');
        let next;
        const card = (key, title, sub, extra) => {
            const on = key === 'new' ? !ui.target.objectId : ui.target.objectId === key;
            const c = el('div', 'om-card' + (on ? ' is-on' : ''));
            c.tabIndex = 0;
            c.setAttribute('role', 'radio');
            c.setAttribute('aria-checked', String(on));
            c.dataset.omTarget = key;
            const h = el('span', 'om-card-title');
            h.append(icon(key === 'new' ? 'package-plus' : 'package'), el('span', '', title));
            c.append(h, el('span', 'om-card-sub', sub));
            if (extra) c.append(extra);
            const pick = () => {
                ui.target = key === 'new' ? { name: ui.newName } : { objectId: key };
                ui.plan = null;
                cards.querySelectorAll('.om-card').forEach(x => { const is = x === c; x.classList.toggle('is-on', is); x.setAttribute('aria-checked', String(is)); });
                next.disabled = key === 'new' && !ui.newName.trim();
            };
            c.addEventListener('click', pick);
            c.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === c) { e.preventDefault(); pick(); } });
            return c;
        };
        s.objects.forEach(o => cards.appendChild(card(o.id, o.name, plural(o.variants, 'variant') + (o.byName ? ' · the same name' : o.alike ? ' · ' + o.alike + '% of its fields alike' : ''))));
        const name = el('input', 'om-name-input');
        name.type = 'text';
        name.value = ui.newName;
        name.placeholder = 'Name';
        name.setAttribute('aria-label', 'New object name');
        name.id = 'omNewName';
        name.addEventListener('input', () => { ui.newName = name.value; ui.target = { name: ui.newName }; ui.plan = null; next.disabled = !ui.newName.trim(); });
        cards.appendChild(card('new', 'A new object', 'Named', name));
        work.appendChild(cards);

        const fields = el('div', 'om-fields');
        fields.append(el('span', 'om-quiet', 'Its document: '));
        s.fields.forEach(f => fields.appendChild(el('code', '', f)));
        work.appendChild(fields);

        next = button('Next: Endpoints', 'primary', () => { ui.step = 1; draw(); });
        next.id = 'omNext';
        next.disabled = !ui.target.objectId && !ui.newName.trim();
        actions.append(next);
    }

    /* ── 2 · Endpoints: others that send the same kind ────────────── */
    function drawEndpoints() {
        const s = ui.state;
        const same = s.candidates.filter(c => c.sameUrl).length;
        work.appendChild(el('p', 'om-step-lead', s.candidates.length
            ? 'These send the same kind of document. Each one ticked becomes a variant' + (same ? '; those on its URL can then be this one endpoint.' : '.')
            : 'No other endpoint on this System sends a document like it. It becomes the object’s first variant.'));
        const next = button('', 'primary', () => { ui.step = 2; ui.plan = null; draw(); });
        next.id = 'omNext';
        const label = () => { next.textContent = 'Next: Variants (' + plural(1 + ui.ticked.size, 'endpoint') + ')'; };
        if (s.candidates.length) {
            const rows = s.candidates.map(c => ({ id: c.id, name: c.name, method: c.method, path: c.path, why: c.sameUrl ? 'Same URL' : c.alike + '% alike' }));
            const t = el('dbmn-table');
            t.setAttribute('label', 'Endpoints like it'); t.setAttribute('locked', ''); t.setAttribute('selectable', '');
            t.columns = [
                { id: 'name', name: 'Endpoint', width: 300 },
                { id: 'method', name: 'Method', width: 80, render: plain },
                { id: 'path', name: 'URL', width: 380, render: plain },
                { id: 'why', name: 'Like it', render: v => pill(v, v === 'Same URL' ? 'status-pill-success' : 'status-pill-info') }
            ];
            t.rows = rows;
            t.id = 'omEndpoints';
            let setting = true;
            t.selected = rows.filter(r => ui.ticked.has(r.id));
            setting = false;
            t.addEventListener('dbmn-table-select', () => { if (!setting) { ui.ticked = new Set(t.selected.map(r => r.id)); ui.plan = null; label(); } });
            work.appendChild(t);
        }
        label();
        actions.append(button('Back', 'secondary', () => { ui.step = 0; draw(); }), next);
    }

    /* ── 3 · Variants: named, checked; the one endpoint ───────────── */
    function drawVariants() {
        const p = ui.plan;
        if (!p) {
            work.appendChild(el('span', 'om-quiet', 'Working out the variants…'));
            send('obj.plan', choice());
            actions.append(button('Back', 'secondary', () => { ui.step = 1; draw(); }));
            return;
        }
        if (!p.object) {
            work.appendChild(el('span', 'om-quiet', p.left.map(l => l.name + ': ' + l.reason).join(' ') || 'Nothing could be made an object.'));
            actions.append(button('Back', 'secondary', () => { ui.step = 1; draw(); }));
            return;
        }
        work.appendChild(el('p', 'om-step-lead', (p.object.existing ? 'Added to ' + p.object.name : 'A new object, ' + p.object.name) + ': each different body a variant. Name them as you like.'));
        const rows = p.variants.map(v => ({ id: v.key, name: v.name, had: v.had, endpoints: v.endpoints.join(', '), differs: v }));
        const t = el('dbmn-table');
        t.setAttribute('label', 'Variants'); t.setAttribute('locked', '');
        t.columns = [
            { id: 'name', name: 'Variant', width: 280, render: (v, row) => {
                if (row.had) { const w = el('span', 'om-had'); w.append(el('span', '', v), pill('already there', 'status-pill-generic')); return w; }
                const i = el('input', 'om-variant-input');
                i.type = 'text'; i.value = ui.names[row.id] != null ? ui.names[row.id] : v; i.dataset.omVariant = row.id;
                i.setAttribute('aria-label', 'Variant name');
                i.addEventListener('input', () => { ui.names[row.id] = i.value; });
                i.addEventListener('keydown', e => e.stopPropagation());
                i.addEventListener('click', e => e.stopPropagation());
                return i;
            } },
            { id: 'endpoints', name: 'From', width: 360, wrap: true },
            { id: 'differs', name: 'What differs', render: v => {
                const w = el('span', 'om-diff');
                if (!v.added.length && !v.missing.length) w.appendChild(el('span', 'om-quiet', 'the same fields as ' + ui.state.start.name));
                v.added.forEach(f => w.appendChild(el('code', 'om-add', '+ ' + f)));
                v.missing.forEach(f => w.appendChild(el('code', 'om-miss', '− ' + f)));
                return w;
            }, sortable: false }
        ];
        t.rows = rows;
        t.id = 'omVariants';
        work.appendChild(t);

        const checks = el('div', 'om-checks');
        const ok = el('div', 'om-check-ok');
        ok.append(icon('circle-check-big'), el('span', '', plural(p.moved, 'endpoint') + ' checked: each sends exactly what it sends now.'));
        checks.appendChild(ok);
        p.left.forEach(l => checks.appendChild(el('div', 'om-check-left', l.name + ': left as it is. ' + l.reason)));
        let go;
        const goLabel = () => 'Objectify' + (p.fold.length && ui.fold ? ' and make one endpoint' : '');
        if (p.fold.length) {
            const lab = el('label', 'om-fold');
            const box = el('input');
            box.type = 'checkbox'; box.checked = ui.fold; box.id = 'omFold';
            box.addEventListener('change', () => { ui.fold = box.checked; go.textContent = goLabel(); });
            lab.title = p.fold.join(', ') + ': removed, as ' + ui.state.start.name + ' sends each of their variants. Undo puts them back.';
            lab.append(box, el('span', '', 'Make the ' + plural(p.fold.length, 'other endpoint') + ' on its URL one endpoint'));
            checks.appendChild(lab);
        }
        work.appendChild(checks);

        go = button(goLabel(), 'primary', () => {
            ui.busy = true; go.disabled = true; go.textContent = 'Objectifying…';
            send('obj.apply', Object.assign(choice(), { fold: ui.fold && p.fold.length > 0 }));
        });
        go.id = 'omObjectify';
        go.disabled = ui.busy || !p.moved;
        actions.append(button('Back', 'secondary', () => { ui.step = 1; draw(); }), go);
    }

    function drawDone() {
        const d = ui.done;
        const box = el('div', 'om-done');
        const title = el('div', 'om-title');
        title.append(icon('package-check'), el('span', '', d.object.name + (d.object.existing ? ' now has ' : ': ') + plural(d.variants, 'variant')));
        const lines = d.removed
            ? [d.endpoint + ' sends it now: pick the variant beside its Request Body.', plural(d.removed, 'other endpoint') + ' on its URL removed, as it sends theirs.']
            : [plural(d.moved, 'endpoint') + ' send' + (d.moved === 1 ? 's' : '') + ' it now, each the variant it sent before.'];
        box.append(title, ...lines.map(l => el('span', 'om-quiet', l)));
        const undo = button('Undo', 'secondary', () => { ui.done = null; ui.step = 0; ui.plan = null; send('obj.undo'); });
        undo.id = 'omUndoDone';
        const open = button('Open ' + d.object.name, 'primary', () => send('obj.openObject', { id: d.object.id }));
        open.id = 'omOpenObject';
        actions.append(undo, open);
        work.appendChild(box);
    }

    function draw() {
        work.replaceChildren(); actions.replaceChildren();
        drawHead();
        drawUndo();
        const s = ui.state;
        if (!s) { work.appendChild(el('span', 'om-quiet', 'Reading the endpoint…')); return; }
        if (s.reason) {
            steps.hidden = true;
            const box = el('div', 'om-done');
            box.append(el('div', 'om-title', 'It can’t be objectified yet'), el('span', 'om-quiet', s.reason));
            work.appendChild(box);
            return;
        }
        steps.hidden = !!ui.done;
        if (!ui.done) drawSteps();
        if (ui.done) drawDone();
        else if (ui.step === 0) drawObject();
        else if (ui.step === 1) drawEndpoints();
        else drawVariants();
        if (window.Icons) window.Icons.injectIcons(document.body);
    }

    window.addEventListener('message', event => {
        const m = event.data || {};
        if (m.type === 'obj.state') {
            ui.state = m;
            ui.busy = false;
            if (!m.reason && m.start) {
                // (first time: the object most like it, else a new one named from its path; its URL's endpoints ticked)
                if (!ui.target) {
                    ui.newName = m.name || '';
                    const best = (m.objects || []).find(o => o.byName || o.alike >= 50);
                    ui.target = best ? { objectId: best.id } : { name: ui.newName };
                }
                if (!ui.ticked) ui.ticked = new Set((m.candidates || []).filter(c => c.sameUrl).map(c => c.id));
            }
            draw();
        } else if (m.type === 'obj.plan') {
            ui.plan = m;
            if (ui.step === 2) draw();
        } else if (m.type === 'obj.done') {
            ui.done = m;
            ui.busy = false;
            draw();
        }
    });

    draw();
    send('obj.ready');
})();
