// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A business object's page script (src/screens/object, dobermann#74): its name and description, and its
 * variants, one open at a time in the drop-down beside Body (<dbmn-variant-picker editable>, as the endpoint
 * editor's). Opening another keeps what was typed in the one left; New variant starts from the open one's body;
 * Save keeps them all. The open variant's tags are in <dbmn-tags> above its body.
 */
(function () {
    'use strict';

    const vscode = acquireVsCodeApi();
    window.vscode = vscode;   // (help mode opens its docs through it)
    const $ = id => document.getElementById(id);
    const picker = $('objectVariants');
    const tags = $('objectTags');
    const status = $('objectStatus');
    const clone = v => JSON.parse(JSON.stringify(v));
    const newId = () => 'var_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);

    /** What is shown: the object as kept, and as edited (`draft`), the open variant, the save asked for last. */
    const ui = { kept: null, draft: null, openId: '', slot: '', seq: 0, editor: null, gone: false, showing: false };

    function say(text, tone) {
        status.textContent = text;
        if (tone) status.setAttribute('tone', tone); else status.removeAttribute('tone');
    }

    // ── The body: the Request Body editor (shared/dbmn-body-editor.js) when Monaco loads, a plain box until then ──
    const box = $('objectEditorText');
    // (its notices, and fx's, in the page's toasts: the editor and modules/template-fx.js call these)
    window.showFooterNotification = function (type, message) {
        const toast = window.DbmnToast;
        if (!toast) return;
        if (type === 'error') toast.error(message); else if (type === 'warning') toast.warn(message);
        else if (type === 'success') toast.success(message); else toast.info(message);
    };
    window.clearFooterNotification = function () { /* toasts go by themselves */ };
    function bodyText() { return ui.editor ? ui.editor.getValue() : box.value; }
    function setBodyText(text) {
        if (ui.editor) { if (ui.editor.getValue() !== text) ui.editor.setValue(text); } else box.value = text;
    }
    function startEditor() {
        const holder = document.querySelector('.object-body-editor');
        const make = () => {
            if (!window.monaco || ui.editor || !window.DbmnBodyEditor) return;
            // (as the endpoint's Request Body: its toolbar, the template's suggestions and colouring, the JSON check)
            ui.editor = window.DbmnBodyEditor.create($('monacoEditorContainer'), { value: box.value, onChange: () => changed(), onSave: () => save() });
            if (window.DbmnBodyEditor.fullWindow) window.DbmnBodyEditor.fullWindow($('bodySection'));
            box.hidden = true;
            holder.hidden = false;
            ui.editor.layout();
            // (the lookup tables for its list, and fx's functions: asked once it is there)
            vscode.postMessage({ type: 'getLookupTables' });
        };
        // (the plain box until Monaco is there, and for good if it never comes)
        holder.hidden = true;
        box.hidden = false;
        box.addEventListener('input', () => changed());
        if (typeof window.require === 'function') {
            try { window.require(['vs/editor/editor.main'], make); } catch (_e) { /* the box stays */ }
        }
    }

    // ── Variants ──
    function variants() { return ui.draft ? ui.draft.variants : []; }
    function openVariant() { return variants().find(v => v.id === ui.openId) || variants()[0]; }
    /** What the form shows, into the open variant. */
    function stash() {
        const v = openVariant();
        if (!v) return;
        const text = bodyText();
        if (text !== v.bodyWithComments && text !== v.body) {
            v.body = text;
            delete v.bodyWithComments;
        }
        v.tags = tags.value;
        ui.draft.description = $('objectDescription').value;
    }
    function show(id) {
        ui.openId = id;
        const v = openVariant();
        // (the editor says it changed as the body is put in: not an edit, and the tags shown are still the last one's)
        ui.showing = true;
        try {
            tags.value = v && v.tags ? v.tags : [];
            setBodyText(v ? (v.bodyWithComments || v.body || '') : '');
        } finally {
            ui.showing = false;
        }
        draw();
    }
    function keptVariant(id) { return ui.kept ? ui.kept.variants.find(v => v.id === id) : undefined; }
    function draw() {
        const items = variants().map(v => {
            const was = keptVariant(v.id);
            const same = was && was.name === v.name && (was.bodyWithComments || was.body) === (v.bodyWithComments || v.body)
                && JSON.stringify(was.tags || []) === JSON.stringify(v.tags || []);
            return { id: v.id, name: v.name, tags: v.tags || [], changed: !same };
        });
        picker.items = items;
        picker.value = ui.openId;
        // (the object's name only: the variant is the Body's, James 2026-12-22)
        $('objectHeading').textContent = ui.draft ? (ui.draft.name || 'Object') : '';
        const dirty = isDirty();
        $('objectSave').disabled = !dirty || ui.gone;
        if (!ui.gone) say(dirty ? 'Not saved' : 'Saved', dirty ? 'warn' : 'ok');
    }
    function isDirty() {
        if (!ui.kept || !ui.draft) return false;
        const shape = o => JSON.stringify([o.description || '', o.variants.map(v => [v.id, v.name, v.bodyWithComments || v.body, v.tags || []])]);
        return shape(ui.kept) !== shape(ui.draft);
    }
    function changed() {
        if (!ui.draft || ui.showing) return;
        stash();
        draw();
    }

    /** A JSON body (comments allowed), or why not. */
    function problem(text) {
        if (!text.trim()) return 'The body is empty';
        const braces = window.TemplateRules.bracesInWords(text);
        if (braces) return braces;
        try { JSON.parse(text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, s) => s || '')); return ''; }
        catch (e) { return 'Not valid JSON: ' + e.message; }
    }

    async function askName(title, current, label) {
        const result = await window.DbmnModal.show({
            title,
            fields: [{ id: 'name', type: 'text', label: 'Name', value: current || '', required: true, autoFocus: true,
                validate: { maxLength: 100, message: 'Up to 100 characters' } }],
            actions: [{ id: 'cancel', label: 'Cancel', variant: 'secondary' }, { id: 'ok', label, variant: 'primary' }]
        });
        if (!result || result.actionId !== 'ok') return '';
        const name = String((result.fields || {}).name || '').trim();
        if (!name) return '';
        if (variants().some(v => v.name.toLowerCase() === name.toLowerCase() && v.name.toLowerCase() !== String(current || '').toLowerCase())) {
            window.DbmnToast?.warn(`This object already has a variant called ${name}.`);
            return '';
        }
        return name;
    }

    picker.addEventListener('dbmn-variant-pick', e => { stash(); show(e.detail.id); });
    picker.addEventListener('dbmn-variant-new', async () => {
        stash();
        const name = await askName('New variant', '', 'Add');
        if (!name) return;
        const from = openVariant();
        const v = { id: newId(), name, body: from ? (from.bodyWithComments || from.body) : '{}', tags: from && from.tags ? from.tags.slice() : [] };
        variants().push(v);
        show(v.id);
    });
    picker.addEventListener('dbmn-variant-action', async e => {
        const { id, action } = e.detail;
        stash();
        const list = variants();
        const v = list.find(x => x.id === id);
        if (!v) return;
        if (action === 'rename') {
            const name = await askName('Rename variant', v.name, 'Rename');
            if (name) { v.name = name; draw(); }
        } else if (action === 'default') {
            ui.draft.variants = [v, ...list.filter(x => x !== v)];
            draw();
        } else if (action === 'delete') {
            if (list.length < 2) return;
            const ok = await window.DbmnModal.confirm({ title: `Delete ${v.name}?`, body: 'Its body and tags go when the object is saved.', confirmLabel: 'Delete', confirmVariant: 'danger' });
            if (!ok) return;
            ui.draft.variants = list.filter(x => x !== v);
            show(ui.draft.variants[0].id);
        }
    });
    tags.addEventListener('dbmn-tags-change', () => changed());
    $('objectDescription').addEventListener('input', () => changed());

    function save() {
        if (!ui.draft || ui.gone) return;
        stash();
        for (const v of variants()) {
            const why = problem(v.bodyWithComments || v.body || '');
            if (why) {
                show(v.id);
                $('objectError').textContent = `${v.name}: ${why}`;
                $('objectError').hidden = false;
                say('Not saved', 'error');
                return;
            }
        }
        $('objectError').hidden = true;
        ui.seq += 1;
        say('Saving…');
        // (a body with comments keeps them; what is sent has them taken out, as an endpoint's)
        const strip = text => text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, s) => s || '');
        const sent = {
            description: ui.draft.description || undefined,
            variants: variants().map(v => {
                const text = v.bodyWithComments || v.body || '';
                const plain = strip(text);
                return { id: v.id, name: v.name, body: plain, ...(plain !== text ? { bodyWithComments: text } : {}), ...(v.tags && v.tags.length ? { tags: v.tags } : {}) };
            })
        };
        vscode.postMessage({ type: 'object.save', object: sent, seq: ui.seq });
    }

    async function copySlot() {
        if (!ui.slot) return;
        await window.DbmnClipboard.writeText(ui.slot);
        window.DbmnToast?.info(`Copied ${ui.slot}: paste it into an endpoint's body`);
    }

    function drawSentBy(list) {
        const holder = $('objectSentBy');
        holder.replaceChildren();
        if (!list.length) {
            const p = document.createElement('p');
            p.className = 'color-description m-0';
            p.textContent = 'No endpoint sends it yet.';
            holder.appendChild(p);
            return;
        }
        list.forEach(e => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'object-endpoint';
            b.dataset.endpointId = e.id;
            const method = document.createElement('span');
            method.className = 'object-endpoint-method method-' + (e.method || 'GET');
            method.textContent = e.method || '';
            const name = document.createElement('span');
            name.className = 'object-endpoint-name';
            name.textContent = e.name;
            const path = document.createElement('span');
            path.className = 'object-endpoint-path';
            path.textContent = e.path || '';
            b.append(method, name, path);
            holder.appendChild(b);
        });
    }
    $('objectSentBy').addEventListener('click', e => {
        const b = e.target.closest('[data-endpoint-id]');
        if (b) vscode.postMessage({ type: 'object.openEndpoint', id: b.dataset.endpointId });
    });

    /** The System: a menu of the others when it can be moved (2026-12-22), else just its name. */
    function drawSystem(m) {
        const button = $('objectSystem');
        const systems = Array.isArray(m.systems) ? m.systems : [];
        const now = (ui.kept && ui.kept.systemId) || '';
        button.replaceChildren();
        const name = document.createElement('span');
        name.className = 'dbmn-variant-picker-name';
        name.textContent = m.systemName || '(no System)';
        button.appendChild(name);
        button.disabled = systems.length < 2;
        button.title = systems.length < 2 ? '' : 'Move this object to another System';
        if (systems.length > 1) {
            const chev = document.createElement('span');
            chev.className = 'dbmn-variant-picker-chevron';
            chev.dataset.icon = 'chevron-down';
            button.appendChild(chev);
            if (window.Icons) window.Icons.injectIcons(button);
        }
        ui.systems = { list: systems, now };
        if (button.dataset.wired) return;
        button.dataset.wired = '1';
        button.addEventListener('click', () => {
            const { list, now: current } = ui.systems;
            if (!window.DbmnContextMenu || list.length < 2) return;
            window.DbmnContextMenu.show(button, list.map(s => ({ id: s.id, label: s.name, icon: 'server', checked: s.id === current })),
                id => { if (id && id !== current) vscode.postMessage({ type: 'object.changeSystem', systemId: id, dirty: isDirty() }); });
        });
    }

    window.addEventListener('message', event => {
        const m = event.data || {};
        switch (m.type) {
            // The Request Body editor's answers (src/screens/template-editor-host.ts), as on the endpoint page
            case 'template.fxChain':
            case 'template.fxView':
            case 'template.fxWrite':
            case 'template.fxAddRow':
            case 'template.fxSamples':
                if (window.TemplateFx) window.TemplateFx.arrived(m);
                break;
            case 'template.fxFunctions':
                window.dbmnFxFunctions = Array.isArray(m.functions) ? m.functions : [];
                break;
            case 'template.stepNotes':
                if (window.TemplateCompletions && window.TemplateCompletions.stepNotesArrived) window.TemplateCompletions.stepNotesArrived(m);
                break;
            case 'lookupTables':
                window.dbmnLookupTables = Array.isArray(m.tables) ? m.tables : [];
                if (window.TemplateCompletions && window.TemplateCompletions.lookupTablesArrived) window.TemplateCompletions.lookupTablesArrived();
                if (window.TemplateCompletions && window.TemplateCompletions.updateDecorations) window.TemplateCompletions.updateDecorations();
                break;
            case 'object.load': {
                // (edits not saved stay, when the object changed elsewhere)
                const keep = ui.draft && isDirty();
                ui.kept = clone(m.object);
                ui.slot = m.slot || '';
                $('objectSlot').textContent = ui.slot;
                drawSystem(m);
                tags.known = m.knownTags || [];
                drawSentBy(Array.isArray(m.sentBy) ? m.sentBy : []);
                if (!keep) {
                    ui.draft = clone(m.object);
                    $('objectName').textContent = ui.draft.name;
                    $('objectName').title = ui.draft.name;   // (cut short when long: the whole name under the pointer)
                    $('objectDescription').value = ui.draft.description || '';
                    const on = m.openOn && variants().some(v => v.id === m.openOn) ? m.openOn : ui.openId;
                    show(variants().some(v => v.id === on) ? on : variants()[0].id);
                } else draw();
                break;
            }
            case 'object.show':
                // (opened again from a variant under a tag, or the search: that variant)
                if (ui.draft && variants().some(v => v.id === m.variantId)) show(m.variantId);
                break;
            case 'object.saved':
                if (m.seq !== ui.seq) break;
                ui.kept = clone(m.object);
                ui.slot = m.slot || ui.slot;
                $('objectSlot').textContent = ui.slot;
                draw();
                say('Saved', 'ok');
                break;
            case 'object.notSaved':
                if (m.seq === ui.seq) say(m.reason || 'Not saved', 'error');
                break;
            case 'object.missing':
                ui.gone = true;
                document.querySelectorAll('.object-page > section').forEach(s => { s.hidden = true; });
                $('objectGone').hidden = false;
                $('objectSave').disabled = true;
                say('Deleted', 'warn');
                break;
        }
    });

    function run(how) {
        vscode.postMessage({ type: 'object.run', how, variantId: (openVariant() || {}).id || '', dirty: !document.getElementById('objectSave').disabled });
    }
    window.DbmnActions.register({
        saveObject: save,
        copySlot: copySlot,
        shareObject: () => vscode.postMessage({ type: 'object.share', dirty: !document.getElementById('objectSave').disabled }),
        // (each opens by the endpoint that sends it first; Review's Send by changes it)
        runObject: () => run('run'),
        runObjectFile: () => run('file'),
    });
    document.addEventListener('keydown', e => {
        if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); save(); }
    });
    if (window.Icons) window.Icons.injectIcons(document.body);
    startEditor();
    vscode.postMessage({ type: 'object.ready' });
})();
