// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The Hub's Objects list (dobermann#74): the business objects, under their System, each with how many variants
 * it has and their tags. A click opens the object in a tab; New object asks its name and System; right-click:
 * Open, Rename, Delete. Drawn from the Hub's state (hubState.businessObjects); everything it does is a message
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
        b.append(icon, text);
        return b;
    }

    function update(next) {
        state = next || state;
        const list = $('hubObjectList');
        const empty = $('hubObjectEmpty');
        if (!list || !empty) return;
        const objects = (state.businessObjects || []).slice().sort((a, b) => a.name.localeCompare(b.name));
        list.hidden = objects.length === 0;
        empty.hidden = objects.length > 0;
        list.replaceChildren();
        if (!objects.length) return;

        const add = document.createElement('div');
        add.className = 'hub-list-row hub-list-row-add hub-add-split';
        add.innerHTML = '<div class="hub-add-split-group"><button type="button" class="hub-add-split-primary" id="hubAddObject">' +
            '<span class="icon" data-icon="package-plus"></span><span>New object</span></button></div>';
        list.appendChild(add);

        // Under their System (by its name; one no longer there, last)
        const systemName = id => ((state.systems || []).find(s => s.id === id) || {}).name || 'System not found';
        const groups = new Map();
        objects.forEach(o => {
            const key = systemName(o.systemId);
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(o);
        });
        [...groups.keys()].sort((a, b) => a.localeCompare(b)).forEach(name => {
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
            groups.get(name).forEach(o => group.appendChild(row(o)));
            list.appendChild(group);
        });
        if (window.Icons) window.Icons.injectIcons(list);
    }

    function wire() {
        const list = $('hubObjectList');
        if (!list || list.dataset.wired) return;
        list.dataset.wired = '1';
        $('hubAddObjectEmpty')?.addEventListener('click', () => post({ type: 'newObject' }));
        list.addEventListener('click', e => {
            if (e.target.closest('#hubAddObject')) { post({ type: 'newObject' }); return; }
            const r = e.target.closest('[data-object-id]');
            if (!r) return;
            selectedId = r.dataset.objectId;
            list.querySelectorAll('.hub-list-row.is-selected').forEach(x => x.classList.remove('is-selected'));
            r.classList.add('is-selected');
            post({ type: 'openObjectAsTab', objectId: selectedId });
        });
        list.addEventListener('contextmenu', e => {
            const r = e.target.closest('[data-object-id]');
            if (!r || !window.DbmnContextMenu) return;
            const object = (state.businessObjects || []).find(o => o.id === r.dataset.objectId);
            if (!object) return;
            window.DbmnContextMenu.show(e, [
                { id: 'open', label: 'Open', icon: 'package-open' },
                { id: 'rename', label: 'Rename', icon: 'pencil' },
                { separator: true },
                { id: 'delete', label: 'Delete', icon: 'trash-2', danger: true }
            ], action => {
                if (action === 'open') r.click();
                else if (action === 'delete') post({ type: 'deleteObject', objectId: object.id });
                else if (action === 'rename') {
                    if (window.HubTabs?.unsavedIn?.('object', object.id)) {
                        window.DbmnToast?.warn('It has changes not saved: save or discard them, then rename it.');
                        return;
                    }
                    window.HubTabs?.askRename?.(object.name || '', 80).then(name => { if (name) post({ type: 'renameObject', objectId: object.id, name }); });
                }
            });
        });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();
    window.HubObjects = { update: next => { wire(); update(next); } };
})();
