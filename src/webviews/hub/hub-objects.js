// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The Hub's Objects list (dobermann#74): the business objects, under their System, each with how many variants
 * it has and their tags. A click opens the object in a tab; New object asks its name and System; right-click:
 * Open, Delete (an object's name is fixed: endpoints place it by name). Drawn from the Hub's state (hubState.businessObjects); everything it does is a message
 * to the host. No search box of its own: the header's one search covers the Hub (James, 2026-12-20).
 *
 *   window.HubObjects.update(hubState)
 */
(function () {
    'use strict';

    const post = message => window.vscode && window.vscode.postMessage(message);
    const $ = id => document.getElementById(id);
    let state = { businessObjects: [], systems: [] };
    let selectedId = '';
    /** The header search's words, when it filters this list (dobermann#74). */
    let query = '';
    /** 'system' or 'tag' (the Settings choice, Objects by). */
    let groupBy = (() => { try { return (window.vscode && window.vscode.getState && window.vscode.getState() || {}).objectsGroupBy === 'tag' ? 'tag' : 'system'; } catch { return 'system'; } })();

    /** A variant under a tag: its name, its object's after it; a click opens the object on it. */
    function variantRow(object, variant) {
        const b = row(object);
        b.dataset.variantId = variant.id;
        b.classList.add('hub-object-variant-row');
        b.querySelector('.hub-object-icon').dataset.icon = 'package-open';
        b.querySelector('.hub-list-row-name').textContent = variant.name;
        b.querySelector('.hub-list-row-sub').textContent = object.name;
        return b;
    }

    function row(object) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'hub-list-row hub-object-row' + (object.id === selectedId ? ' is-selected' : '');
        b.dataset.objectId = object.id;
        const icon = document.createElement('span');
        icon.className = 'hub-object-icon icon';
        icon.dataset.icon = 'package';
        const text = document.createElement('div');
        text.className = 'hub-list-row-text';
        const name = document.createElement('span');
        name.className = 'hub-list-row-name';
        name.textContent = object.name;
        const sub = document.createElement('span');
        sub.className = 'hub-list-row-sub';
        const variants = object.variants || [];
        const tags = [...new Set(variants.flatMap(v => v.tags || []))];
        sub.textContent = `${variants.length} variant${variants.length === 1 ? '' : 's'}` + (tags.length ? ' · ' + tags.join(', ') : '');
        text.append(name, sub);
        // Run from the object (James, 2026-12-21): the endpoint is chosen at Review (Send by)
        const run = document.createElement('span');
        run.className = 'catalogue-row-run-btn hub-object-run icon';
        run.dataset.icon = 'play';
        run.setAttribute('role', 'button');
        run.tabIndex = 0;
        run.title = 'Run';
        run.setAttribute('aria-label', 'Run ' + object.name);
        // (first, as on an endpoint's row: James, 2026-12-21)
        b.append(run, icon, text);
        return b;
    }

    function update(next) {
        state = next || state;
        const list = $('hubObjectList');
        const empty = $('hubObjectEmpty');
        if (!list || !empty) return;
        let objects = (state.businessObjects || []).slice().sort((a, b) => a.name.localeCompare(b.name));
        // (the header search: an object stays when any of its variants answers it)
        const test = query && window.SearchWords ? window.SearchWords.rowTest(query, searchFields(state)) : null;
        if (test) objects = objects.filter(o => searchRows({ businessObjects: [o], systems: state.systems }).some(test));
        if (window.UniversalSearch && window.UniversalSearch.counted) window.UniversalSearch.counted('objects', query ? objects.reduce((n, o) => n + (o.variants || []).length, 0) : null);
        list.hidden = objects.length === 0;
        empty.hidden = objects.length > 0;
        list.replaceChildren();
        if (!objects.length) return;

        const add = document.createElement('div');
        add.className = 'hub-list-row hub-list-row-add hub-add-split';
        add.innerHTML = '<div class="hub-add-split-group"><button type="button" class="hub-add-split-primary" id="hubAddObject">' +
            '<span class="icon" data-icon="package-plus"></span><span>New object</span></button></div>';
        list.appendChild(add);

        // Under their System (by its name; one no longer there, last), or by Tag: each tag its variants, from every
        // object (a business process); objects with an untagged variant under No tag
        const systemName = id => ((state.systems || []).find(s => s.id === id) || {}).name || 'System not found';
        const groups = new Map();
        const put = (key, make) => { if (!groups.has(key)) groups.set(key, []); groups.get(key).push(make); };
        const NO_TAG = 'No tag';
        if (groupBy === 'tag') {
            objects.forEach(o => {
                (o.variants || []).forEach(v => (v.tags || []).forEach(t => put(t, () => variantRow(o, v))));
                if ((o.variants || []).some(v => !(v.tags || []).length)) put(NO_TAG, () => row(o));
            });
        } else {
            objects.forEach(o => put(systemName(o.systemId), () => row(o)));
        }
        [...groups.keys()].sort((a, b) => (a === NO_TAG) - (b === NO_TAG) || a.localeCompare(b)).forEach(name => {
            const group = document.createElement('div');
            group.className = 'catalogue-group hub-object-group';
            const header = document.createElement('div');
            header.className = 'catalogue-group-header hub-object-group-header';
            const label = document.createElement('span');
            label.className = 'catalogue-group-label';
            label.textContent = name;
            const count = document.createElement('span');
            count.className = 'hub-object-group-count';
            count.textContent = String(groups.get(name).length);
            header.append(label, count);
            group.appendChild(header);
            groups.get(name).forEach(make => group.appendChild(make()));
            list.appendChild(group);
        });
        if (window.Icons) window.Icons.injectIcons(list);
    }

    function wire() {
        const list = $('hubObjectList');
        if (!list || list.dataset.wired) return;
        list.dataset.wired = '1';
        $('hubAddObjectEmpty')?.addEventListener('click', () => post({ type: 'newObject' }));
        const runFrom = (r, how) => post({ type: 'runObject', how: how || 'run', objectId: r.dataset.objectId, ...(r.dataset.variantId ? { variantId: r.dataset.variantId } : {}) });
        list.addEventListener('keydown', e => {
            const play = e.target.closest('.hub-object-run');
            if (play && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); runFrom(play.closest('[data-object-id]')); }
        });
        list.addEventListener('click', e => {
            if (e.target.closest('#hubAddObject')) { post({ type: 'newObject' }); return; }
            const r = e.target.closest('[data-object-id]');
            if (!r) return;
            if (e.target.closest('.hub-object-run')) { runFrom(r); return; }
            selectedId = r.dataset.objectId;
            list.querySelectorAll('.hub-list-row.is-selected').forEach(x => x.classList.remove('is-selected'));
            r.classList.add('is-selected');
            post({ type: 'openObjectAsTab', objectId: selectedId, ...(r.dataset.variantId ? { variantId: r.dataset.variantId } : {}) });
        });
        list.addEventListener('contextmenu', e => {
            const r = e.target.closest('[data-object-id]');
            if (!r || !window.DbmnContextMenu) return;
            const object = (state.businessObjects || []).find(o => o.id === r.dataset.objectId);
            if (!object) return;
            window.DbmnContextMenu.show(e, [
                { id: 'open', label: 'Open', icon: 'package-open' },
                { id: 'run', label: 'Run', icon: 'play' },
                { id: 'file', label: 'Run file', icon: 'folder-tree-play' },
                { separator: true },
                { id: 'delete', label: 'Delete', icon: 'trash-2', danger: true }
            ], action => {
                if (action === 'open') r.click();
                else if (action === 'run') runFrom(r);
                else if (action === 'file') runFrom(r, 'file');
                else if (action === 'delete') post({ type: 'deleteObject', objectId: object.id });
            });
        });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();
    // ─── The header search (dobermann#74): each variant a row, found by its name, its object's, its tags or body ───

    function searchRows(st) {
        const objects = (st && st.businessObjects) || [];
        return objects.flatMap(o => (o.variants || []).map(v => ({
            id: v.id, objectId: o.id, name: v.name, objectName: o.name, systemId: o.systemId,
            tags: (v.tags || []).map(t => String(t).trim()).filter(Boolean), body: v.body || '', description: o.description || ''
        })));
    }
    function searchFields(st) {
        const systems = new Map(((st && st.systems) || []).map(s => [s.id, s.name]));
        return [
            { id: 'name', get: r => r.name },
            { id: 'object', get: r => r.objectName },
            { id: 'tag', get: r => r.tags },
            { id: 'system', hidden: true, get: r => systems.get(r.systemId) || '' },
            { id: 'description', hidden: true, get: r => r.description },
            { id: 'body', hidden: true, get: r => r.body }
        ];
    }
    /** A variant found: its name, its object's after it; a click or Enter opens the object on it. */
    function drawSearchRow(r, mark) {
        const object = (state.businessObjects || []).find(o => o.id === r.objectId) || { id: r.objectId, name: r.objectName, variants: [] };
        const b = variantRow(object, { id: r.id, name: r.name });
        const paint = (sel, text) => { const n = b.querySelector(sel); if (n && mark) n.innerHTML = mark(text); };
        paint('.hub-list-row-name', r.name);
        paint('.hub-list-row-sub', r.objectName);
        const open = () => {
            if (window.UniversalSearch && window.UniversalSearch.close) window.UniversalSearch.close();
            post({ type: 'openObjectAsTab', objectId: r.objectId, variantId: r.id });
        };
        b.addEventListener('click', open);
        b.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); open(); } });
        if (window.Icons) window.Icons.injectIcons(b);
        return b;
    }

    window.HubObjects = {
        searchRows, searchFields, drawSearchRow,
        setQuery: text => { query = String(text || '').trim(); update(); },
        update: next => { wire(); update(next); },
        setGroupBy: value => { groupBy = value === 'tag' ? 'tag' : 'system'; update(); }
    };
})();
