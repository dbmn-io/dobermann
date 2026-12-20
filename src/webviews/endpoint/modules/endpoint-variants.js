// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The endpoint editor's variants (dobermann#74): the page's own state while it is open, drawn by the design
 * system's <dbmn-variant-picker> (editable, beside Request Body).
 *
 * Under the URL, what the form shows belongs to the open variant: its body, its query parameters and its
 * environment-headers switch. Opening another keeps what was typed in the one left (nothing is lost, nothing
 * saved until Save), then shows the other's. Save sends every variant: the first one's values are the
 * endpoint's own, and another variant keeps a query parameter list or a switch only where it differs from
 * the first's. Batch settings are a variant's too, but they are set in Run Batch: here they are carried, untouched.
 *
 *   EndpointVariants.init({ list, section, readForm, writeForm, onChange });
 *   EndpointVariants.load(endpoint);                 // when the page is filled
 *   EndpointVariants.collect(formValues) → { body, bodyWithComments, queryParams, useEnvironmentHeaders, flavours }
 *   EndpointVariants.openId(), .openName(), .count()
 *   EndpointVariants.add(name), .rename(id, name), .remove(id), .makeDefault(id), .open(id)
 *
 * readForm() → { body, bodyWithComments, queryParams, useEnvironmentHeaders }; writeForm(values) shows them.
 */
(function () {
    'use strict';

    let list = null;          // <dbmn-variant-picker editable>
    let section = null;       // its section: shown once there are two or more
    let readForm = () => ({});
    let writeForm = () => {};
    let onChange = () => {};
    let variants = [];        // [{ id, name, tags, description, foldedFrom, dataLoadingConfig, values: { body, bodyWithComments, queryParams, useEnvironmentHeaders } }]
    let openId = '';
    let savedJSON = '[]';     // each variant's values as saved, to mark the ones changed since

    const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
    const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

    /** Query parameters as the form gives them back: { key: { value, enabled } }. */
    function normaliseQuery(q) {
        const out = {};
        Object.entries(q || {}).forEach(([k, v]) => {
            if (typeof v === 'string') out[k] = { value: v, enabled: true };
            else if (v && typeof v === 'object') out[k] = { value: String(v.value ?? ''), enabled: v.enabled !== false };
        });
        return out;
    }

    function newId() {
        return 'flavour_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
    }

    function load(endpoint) {
        const ep = endpoint || {};
        const stored = Array.isArray(ep.flavours) && ep.flavours.length
            ? ep.flavours
            : [{ id: newId(), name: 'Default', body: ep.body, bodyWithComments: ep.bodyWithComments }];
        variants = stored.map((f, i) => ({
            id: f.id || newId(),
            name: f.name || (i === 0 ? 'Default' : `Variant ${i + 1}`),
            tags: f.tags,
            description: f.description,
            foldedFrom: f.foldedFrom,
            dataLoadingConfig: f.dataLoadingConfig,
            values: {
                // The first variant is the endpoint's own body: the endpoint's fields are what the page shows
                body: i === 0 ? ep.body : f.body,
                bodyWithComments: i === 0 ? ep.bodyWithComments : f.bodyWithComments,
                queryParams: normaliseQuery(f.queryParams || ep.queryParams),
                useEnvironmentHeaders: f.useEnvironmentHeaders !== undefined ? f.useEnvironmentHeaders : ep.useEnvironmentHeaders !== false,
            },
        }));
        openId = variants[0].id;
        markSaved();
        draw();
    }

    /** Every variant's values, the open one as the form has it now. */
    function current(formValues) {
        const form = { ...(formValues || readForm()) };
        if (!window.monacoEditor) { delete form.body; delete form.bodyWithComments; }
        return variants.map(v => (v.id === openId ? { ...v, values: { ...v.values, ...form, queryParams: normaliseQuery(form.queryParams) } } : v));
    }

    function markSaved() {
        savedJSON = JSON.stringify(variants.map(v => [v.id, v.name, v.values]));
    }

    function stash() {
        variants = current();
    }

    function draw() {
        if (!list) return;
        let saved = [];
        try { saved = JSON.parse(savedJSON); } catch (_e) { saved = []; }
        const before = new Map(saved.map(([id, name, values]) => [id, JSON.stringify([name, values])]));
        const now = current();
        list.items = now.map(v => ({
            id: v.id,
            name: v.name,
            tags: v.tags,
            changed: before.get(v.id) !== JSON.stringify([v.name, v.values]),
        }));
        list.value = openId;
        if (section) section.classList.toggle('hidden', variants.length < 2);
    }

    function open(id) {
        if (id === openId || !variants.some(v => v.id === id)) return;
        stash();
        openId = id;
        writeForm(clone(variants.find(v => v.id === id).values));
        draw();
        onChange();
    }

    /**
     * A new variant holding what the form shows now; it becomes the open one. The variant it was made from goes
     * back to how it was saved: the edits are the new one's, not both.
     */
    function add(name) {
        const shown = current().find(v => v.id === openId);
        let saved = [];
        try { saved = JSON.parse(savedJSON); } catch (_e) { saved = []; }
        stash();
        // (looked up after stash(): it puts new objects in the list)
        const from = variants.find(v => v.id === openId) || variants[0];
        const before = saved.find(([id]) => id === from.id);
        if (before) from.values = clone(before[2]);
        const v = { id: newId(), name, tags: clone(from.tags), dataLoadingConfig: clone(from.dataLoadingConfig), values: clone((shown || from).values) };
        variants.push(v);
        openId = v.id;
        draw();
        onChange();
        return v.id;
    }

    function rename(id, name) {
        stash();
        const v = variants.find(x => x.id === id);
        if (v) v.name = name;
        draw();
        onChange();
    }

    function remove(id) {
        if (variants.length < 2) return;
        stash();
        const at = variants.findIndex(v => v.id === id);
        if (at < 0) return;
        variants.splice(at, 1);
        if (openId === id) {
            openId = variants[Math.max(0, at - 1)].id;
            writeForm(clone(variants.find(v => v.id === openId).values));
        }
        draw();
        onChange();
    }

    function makeDefault(id) {
        stash();
        const at = variants.findIndex(v => v.id === id);
        if (at <= 0) return;
        const [v] = variants.splice(at, 1);
        variants.unshift(v);
        draw();
        onChange();
    }

    /** What Save sends: the first variant's values as the endpoint's own, every variant in `flavours`. */
    function collect(formValues) {
        const all = current(formValues);
        const base = all[0].values;
        const flavours = all.map((v, i) => {
            const f = { id: v.id, name: v.name, body: v.values.body, bodyWithComments: v.values.bodyWithComments };
            if (v.tags && v.tags.length) f.tags = v.tags;
            if (v.description) f.description = v.description;
            if (v.foldedFrom && v.foldedFrom.length) f.foldedFrom = v.foldedFrom;
            if (v.dataLoadingConfig) f.dataLoadingConfig = v.dataLoadingConfig;
            if (i > 0 && !same(v.values.queryParams, base.queryParams)) f.queryParams = v.values.queryParams;
            if (i > 0 && v.values.useEnvironmentHeaders !== base.useEnvironmentHeaders) f.useEnvironmentHeaders = v.values.useEnvironmentHeaders;
            return f;
        });
        return {
            body: base.body,
            bodyWithComments: base.bodyWithComments,
            queryParams: base.queryParams,
            useEnvironmentHeaders: base.useEnvironmentHeaders,
            flavours,
        };
    }

    function init(opts) {
        list = opts.list || null;
        section = opts.section || null;
        readForm = opts.readForm || readForm;
        writeForm = opts.writeForm || writeForm;
        onChange = opts.onChange || onChange;
    }

    window.EndpointVariants = {
        init, load, collect, open, add, rename, remove, makeDefault,
        /** After a save: what is there now is what is saved. */
        saved() { stash(); markSaved(); draw(); },
        /** Typing in the form: redraw the changed dots. */
        refresh: draw,
        openId: () => openId,
        openName: () => (variants.find(v => v.id === openId) || {}).name || '',
        isDefaultOpen: () => variants.length > 0 && openId === variants[0].id,
        count: () => variants.length,
        names: () => variants.map(v => v.name),
        nameOf: id => (variants.find(v => v.id === id) || {}).name || '',
    };
})();
