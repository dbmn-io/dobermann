// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The key a person right-clicked in a JSON response, and the first line of a rule for it (#62).
 *
 *   ResponseKeyAt.keyAt(text, offset)      → { path: ['data', 'FailedCount'], name: 'FailedCount', value: 1 } | null
 *   ResponseKeyAt.ruleLine(path, value)    → '@data.FailedCount>0'
 *
 * `offset` is a place in the text as shown (indented or not): on a key, or on its value when that is a plain value.
 * A list's place is left out of the path: Argot reads `@messages.Type` in every item of `messages` (any one matching).
 * Pure: no DOM, no globals; loads in the webview (window.ResponseKeyAt) and in Node for tests.
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root && typeof root === 'object') root.ResponseKeyAt = api;
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const SPACE = /\s/;

    /** The end of the string starting at `i` (its closing quote's place + 1). */
    function stringEnd(text, i) {
        for (let j = i + 1; j < text.length; j++) {
            if (text[j] === '\\') { j++; continue; }
            if (text[j] === '"') return j + 1;
        }
        return text.length;
    }

    /** The end of a number, true, false or null starting at `i`. */
    function wordEnd(text, i) {
        let j = i;
        while (j < text.length && !SPACE.test(text[j]) && text[j] !== ',' && text[j] !== '}' && text[j] !== ']') j++;
        return j;
    }

    /**
     * The key at `offset`, with its path (keys and list places, from the top) and its value, or null: not JSON, or
     * not on a key or a plain value.
     */
    function keyAt(text, offset) {
        if (typeof text !== 'string' || typeof offset !== 'number') return null;
        let parsed;
        try { parsed = JSON.parse(text); } catch { return null; }
        const frames = [];   // { kind: 'o' | 'a', key, keyStart, index }
        const segs = () => frames.map(f => (f.kind === 'o' ? f.key : f.index));
        let hit = null;
        let i = 0;
        while (i < text.length && !hit) {
            const ch = text[i];
            if (SPACE.test(ch) || ch === ':') { i++; continue; }
            const frame = frames[frames.length - 1];
            if (ch === ',') {
                if (frame && frame.kind === 'a') frame.index++;
                if (frame && frame.kind === 'o') frame.key = null;
                i++;
                continue;
            }
            if (ch === '}' || ch === ']') { frames.pop(); i++; continue; }
            // (in an object, a string with no key yet is the key)
            if (ch === '"' && frame && frame.kind === 'o' && frame.key === null) {
                const end = stringEnd(text, i);
                frame.key = JSON.parse(text.slice(i, end));
                frame.keyStart = i;
                i = end;
                continue;
            }
            const from = frame && frame.kind === 'o' ? frame.keyStart : i;
            if (ch === '{' || ch === '[') {
                // (a list or an object: its key is the place to click)
                if (frame && offset >= from && offset <= i) hit = segs();
                frames.push(ch === '{' ? { kind: 'o', key: null, keyStart: i } : { kind: 'a', index: 0 });
                i++;
                continue;
            }
            const end = ch === '"' ? stringEnd(text, i) : wordEnd(text, i);
            if (frame && offset >= from && offset < end) hit = segs();
            i = end;
        }
        if (!hit || !hit.length) return null;
        let value = parsed;
        for (const seg of hit) value = value === null || value === undefined ? undefined : value[seg];
        const path = hit.filter(seg => typeof seg === 'string');
        if (!path.length) return null;
        return { path, name: path[path.length - 1], value };
    }

    /** A path as Argot writes it: `@data.FailedCount` (quoted when a key has a space). */
    function argotPath(path) {
        const joined = path.join('.');
        return /[\s,"]/.test(joined) ? `@"${joined.replace(/"/g, '')}"` : `@${joined}`;
    }

    /**
     * The first line of a rule for this key, from what it holds: a number, more than 0 (a count of failures); true or
     * false, that; a list or an object, not blank; nothing, blank; text, that text.
     */
    function ruleLine(path, value) {
        const at = argotPath(path);
        if (typeof value === 'number') return `${at}>0`;
        if (typeof value === 'boolean') return `${at}=${value}`;
        if (value === null || value === undefined || value === '') return `${at}=blank`;
        if (typeof value === 'object') return `${at}!=blank`;
        return `${at}="${String(value).replace(/"/g, '')}"`;
    }

    const REASON_KEY = /^(message|messages|description|errormessage|error|errors|reason|detail)$/i;
    /**
     * Where a rule's reason most likely is: the first key named like a message (Message, Description, Error…) that
     * holds text, looking into lists' items, or null. A suggestion: the person changes it as they like.
     */
    function reasonPath(body) {
        let found = null;
        const walk = (value, path) => {
            if (found || value === null || typeof value !== 'object') return;
            if (Array.isArray(value)) { value.forEach(item => walk(item, path)); return; }
            for (const [key, inner] of Object.entries(value)) {
                if (REASON_KEY.test(key) && typeof inner === 'string' && inner.trim()) { found = path.concat(key); return; }
            }
            for (const [key, inner] of Object.entries(value)) walk(inner, path.concat(key));
        };
        walk(body, []);
        return found ? argotPath(found) : null;
    }

    return { keyAt, ruleLine, argotPath, reasonPath };
}));
