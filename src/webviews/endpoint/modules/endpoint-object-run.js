// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The endpoint editor's object picker (dobermann#74). When the body places a business object
 * (`"{{object: Purchase order}}"`), the drop-down beside Request Body lists that object's variants, and Run API
 * and Run Batch send the one picked. The object's variants are kept on its own page (Objects), not here.
 *
 *   EndpointObjectRun.init({ picker, body(), systemId(), onChange })
 *   EndpointObjectRun.check()        // the body or System changed: ask the host again if the object did
 *   EndpointObjectRun.variantId()    // the object's variant picked (opened on the endpoint's own), or undefined (no object)
 *   EndpointObjectRun.active()       // the body sends an object
 */
(function () {
    'use strict';

    const SLOT = /"\{\{\s*object\s*:\s*([^"{}]+?)\s*\}\}"/gi;
    let picker = null;
    let read = { body: () => '', systemId: () => '' };
    let onChange = () => {};
    let asked = '';
    let state = { object: null, items: [], value: '' };
    /** A variant to show when the object's list next arrives (one just made: Make an object…). */
    let preferred = '';
    /** The objects the endpoint's System has: [{ name, variants, description }], for the template's suggestions. */
    let names = [];

    function placed(text) {
        return [...String(text || '').matchAll(SLOT)].map(m => m[1].trim());
    }

    // dobermann#74: a GET that returns an object: the line under the path (marked, or suggested by the path)
    let returnsAsked = '';
    let returnsTimer = 0;
    function requestShape() {
        const method = document.getElementById('endpointMethod');
        const path = document.getElementById('endpointPath');
        return { method: method ? method.value : '', path: path ? path.value : '', systemId: read.systemId() || undefined };
    }
    function askReturns(force) {
        const shape = requestShape();
        const key = JSON.stringify(shape);
        if (!force && key === returnsAsked) return;
        returnsAsked = key;
        window.vscode && window.vscode.postMessage(Object.assign({ type: 'endpoint.returns' }, shape));
    }
    function setReturns(objectId) {
        window.vscode && window.vscode.postMessage(Object.assign({ type: 'endpoint.setReturns', objectId }, requestShape()));
    }
    function drawReturns(m) {
        const line = document.getElementById('endpointReturns');
        if (!line) return;
        line.replaceChildren();
        const icon = document.createElement('span');
        icon.className = 'endpoint-returns-icon';
        if (window.Icons) window.Icons.setIcon(icon, 'package');
        const button = (text, objectId, primary) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = primary ? 'btn' : 'btn btn-secondary';
            b.textContent = text;
            b.addEventListener('click', () => setReturns(objectId));
            return b;
        };
        if (m.current) {
            const text = document.createElement('span');
            text.textContent = 'Returns ';
            const name = document.createElement('strong');
            name.textContent = m.current.name;
            line.append(icon, text, name, button('Not this', '', false));
            line.hidden = false;
        } else if (m.suggest) {
            const text = document.createElement('span');
            text.className = 'endpoint-returns-text';
            text.textContent = `Returns ${m.suggest.object.name}? Its path names the same resource as ${m.suggest.via}.`;
            line.append(icon, text, button(`Returns ${m.suggest.object.name}`, m.suggest.object.id, true), button('No', '', false));
            line.hidden = false;
        } else {
            line.hidden = true;
        }
    }

    function check() {
        askReturns(false);
        const key = JSON.stringify([placed(read.body()), read.systemId() || '']);
        if (key === asked) return;
        asked = key;
        // (asked even with no object placed: the System's objects are the suggestions after {{object:)
        window.vscode && window.vscode.postMessage({ type: 'endpoint.runChoices', body: read.body(), systemId: read.systemId() || undefined });
    }

    function show(next) {
        const keep = state.value;
        state = { object: next.object || null, items: next.items || [], value: '' };
        // (kept while the object is the same; else the variant the endpoint sends, saved with it)
        const own = next.own && state.items.some(i => i.id === next.own) ? next.own : (state.items[0] ? state.items[0].id : '');
        state.value = preferred && state.items.some(i => i.id === preferred) ? preferred : (state.items.some(i => i.id === keep) ? keep : own);
        if (preferred && state.items.some(i => i.id === preferred)) preferred = '';
        if (picker) {
            picker.items = state.object ? state.items : [];
            picker.value = state.value;
            picker.title = state.object ? `${state.object.name}: the variant Run API and Run Batch send` : '';
        }
        onChange();
    }

    function init(options) {
        picker = options.picker;
        read = { body: options.body, systemId: options.systemId };
        onChange = options.onChange || onChange;
        if (picker) picker.addEventListener('dbmn-variant-pick', e => { state.value = e.detail.id; picker.value = state.value; onChange(); });
        const method = document.getElementById('endpointMethod');
        const path = document.getElementById('endpointPath');
        if (method) method.addEventListener('change', () => askReturns(false));
        if (path) path.addEventListener('input', () => { clearTimeout(returnsTimer); returnsTimer = setTimeout(() => askReturns(false), 300); });
        window.addEventListener('message', event => {
            const m = event.data || {};
            if (m.type === 'endpoint.returns') { drawReturns(m); return; }
            // (saved: a new endpoint now has an id, so a GET can be marked)
            if (m.type === 'endpointSaved' || m.type === 'saveSuccess') askReturns(true);
            if (m.type === 'endpoint.runChoices') {
                names = Array.isArray(m.names) ? m.names : [];
                show(m);
            }
        });
    }

    window.EndpointObjectRun = {
        init,
        check,
        /** Show this variant when the object's list next arrives. */
        pick: id => { preferred = id || ''; asked = ''; },
        active: () => !!state.object,
        objectName: () => (state.object ? state.object.name : ''),
        /** The objects the endpoint's System has, for the template's suggestions after {{object: */
        names: () => names.slice(),
        /** The picked variant's name, when the object has more than one (for the heading). */
        variantName: () => (state.object && state.items.length > 1 ? ((state.items.find(i => i.id === state.value) || {}).name || '') : ''),
        variantId: () => (state.object && state.value ? state.value : undefined),
    };
})();
