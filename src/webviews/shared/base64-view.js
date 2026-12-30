// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A body with base64 in it, made readable: for looking at only (<dbmn-transaction>'s Encoded | Decoded).
 *
 *   Base64View.decoded(text)       → the body with every base64 value in it decoded, as indented JSON (a value that
 *                                    holds JSON becomes that JSON; one that holds text becomes the text; base64 inside
 *                                    what was decoded is decoded too), or the text itself for a body that is base64
 *                                    through and through; null when there is none: nothing to offer
 *   Base64View.decoded(text, 0)    → the same on one line (a line of JSON Lines)
 *
 * What counts: a value that decodes to a JSON object or list, or, from 16 characters, to readable text. Anything else
 * that happens to be made of base64's letters (an order number, a name) is left as it is, and so is a file (a PDF, a
 * picture): its bytes are not text. Pure: no DOM; window.Base64View in the page, module.exports in Node.
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root && typeof root === 'object') root.Base64View = api;
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const MIN_TEXT = 16;
    const DEEPEST = 5;
    const ALPHABET = /^[A-Za-z0-9+/_-]+={0,2}$/;
    // eslint-disable-next-line no-control-regex
    const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;

    /** The text a base64 value holds, or null: not base64, or not text. (URL-safe letters, and wrapped lines, read too.) */
    function textOf(value) {
        const packed = value.replace(/[\r\n]+/g, '').trim();
        if (packed.length < 4 || !ALPHABET.test(packed)) return null;
        const bare = packed.replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/');
        if (bare.length % 4 === 1) return null;
        try {
            const bytes = Uint8Array.from(atob(bare + '='.repeat((4 - bare.length % 4) % 4)), c => c.charCodeAt(0));
            const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
            return text && !CONTROL.test(text) ? text : null;
        } catch { return null; }
    }

    /** What a string holds when it is base64: { value } (JSON, or text), or null. */
    function held(value) {
        const text = textOf(value);
        if (text === null) return null;
        if (/^\s*[[{]/.test(text)) {
            try { return { value: JSON.parse(text) }; } catch { /* text that only starts like JSON */ }
        }
        return value.trim().length >= MIN_TEXT ? { value: text } : null;
    }

    /** The value with its base64 decoded, all the way down; `found.any` says whether there was any. */
    function walk(value, found, depth) {
        if (typeof value === 'string') {
            const got = depth < DEEPEST ? held(value) : null;
            if (!got) return value;
            found.any = true;
            return walk(got.value, found, depth + 1);
        }
        if (Array.isArray(value)) return value.map(v => walk(v, found, depth));
        if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, found, depth)]));
        return value;
    }

    function decoded(text, indent = 2) {
        if (typeof text !== 'string' || !text.trim()) return null;
        let body;
        // (not JSON: the whole body may be base64 itself)
        try { body = JSON.parse(text); } catch { body = text; }
        const found = { any: false };
        const out = walk(body, found, 0);
        if (!found.any) return null;
        return typeof out === 'string' ? out : JSON.stringify(out, null, indent);
    }

    return { decoded };
}));
