// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The key a person right-clicked in a JSON response, and the first line of a rule for it (#62).
 *
 *   ResponseKeyAt.keyAt(text, offset)      → { path: ['data', 'FailedCount'], name: 'FailedCount', value: 1 } | null
 *   ResponseKeyAt.ruleLine(path, value)    → '@data.FailedCount>0'
 *   ResponseKeyAt.marksFor(text, rules, flaggedBy) → [{ start, end, rules, hit }]: the keys the rules read, in the text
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

    /** Every key in the text: its place (the quoted name) and its path of keys from the top (lists' places left out). */
    function keyPlaces(text) {
        if (typeof text !== 'string') return [];
        try { JSON.parse(text); } catch { return []; }
        const frames = [];
        const out = [];
        let i = 0;
        while (i < text.length) {
            const ch = text[i];
            const frame = frames[frames.length - 1];
            if (SPACE.test(ch) || ch === ':') { i++; continue; }
            if (ch === ',') { if (frame && frame.kind === 'o') frame.key = null; i++; continue; }
            if (ch === '}' || ch === ']') { frames.pop(); i++; continue; }
            if (ch === '"' && frame && frame.kind === 'o' && frame.key === null) {
                const end = stringEnd(text, i);
                frame.key = JSON.parse(text.slice(i, end));
                const path = frames.filter(f => f.kind === 'o' && f.key !== null).map(f => f.key);
                out.push({ start: i, end, path });
                i = end;
                continue;
            }
            if (ch === '{' || ch === '[') { frames.push(ch === '{' ? { kind: 'o', key: null } : { kind: 'a' }); i++; continue; }
            i = ch === '"' ? stringEnd(text, i) : wordEnd(text, i);
        }
        return out;
    }

    /** The fields a rule's Argot reads (`@data.FailedCount>0, @success=false` → [['data','FailedCount'], ['success']]). */
    function ruleFields(when) {
        const out = [];
        const re = /@"([^"]+)"|@([A-Za-z0-9_$][A-Za-z0-9_$.-]*)/g;
        let m;
        while ((m = re.exec(String(when || '')))) {
            const parts = (m[1] || m[2]).split('.').map(p => p.trim().toLowerCase()).filter(Boolean);
            if (parts.length) out.push(parts);
        }
        return out;
    }

    /**
     * #62: the keys in a response that its rules read, each with the rules, and whether the rule that flagged this
     * response (`flaggedBy`, its Argot) is one of them. A key is read when its path ends with the rule's field, as Argot
     * finds a field by the end of its name. Rules: [{ when, reason?, flag, placeName? }]; each rule's reason marks its key too.
     */
    function marksFor(text, rules, flaggedBy) {
        const list = Array.isArray(rules) ? rules.filter(r => r && typeof r.when === 'string') : [];
        if (!list.length) return [];
        const reads = list.map(rule => ({ rule, fields: ruleFields(rule.when).concat(rule.reason ? ruleFields(rule.reason) : []) }));
        const marks = [];
        for (const place of keyPlaces(text)) {
            const lower = place.path.map(p => p.toLowerCase());
            const ends = field => field.length <= lower.length && field.every((part, i) => part === lower[lower.length - field.length + i]);
            const on = reads.filter(r => r.fields.some(ends)).map(r => r.rule);
            if (on.length) marks.push({ start: place.start, end: place.end, rules: on, hit: !!flaggedBy && on.some(r => r.when === flaggedBy) });
        }
        return marks;
    }

    /** What a mark says on hover. */
    function markTitle(mark) {
        const lines = mark.rules.map(r => `${r.flag === 'warning' ? 'Warning' : 'Error'} rule${r.placeName ? ` on ${r.placeName}` : ''}: ${r.when}`);
        return `${lines.join('\n')}\n${mark.hit ? 'It flagged this response.' : 'It did not flag this response.'} Click to see the rules.`;
    }

    return { keyAt, ruleLine, argotPath, reasonPath, keyPlaces, ruleFields, marksFor, markTitle };
}));
