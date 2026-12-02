// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Where a request body's JSON is wrong: the exact character or token, and a plain message.
 *
 * James, 2026-12-01: "if something's not going to work through our syntax, we should throw it. But we've got to be
 * very specific and show exactly where the error is. Like if there's an extra comma after the last element within an
 * array, we've got to show where the error is."
 *
 * Until then the Body editor took the position from JSON.parse's message (which counts in the text with the comments
 * taken out, so it drifted after a comment, and blames the ] after an extra comma, not the comma), then guessed line
 * by line, and put anything it could not place at line 1 column 1.
 *
 * Now one pass over the body as written reads it the way JSON does, and knows comments (// and /* *\/), strings
 * (with everything inside them, {{placeholders}} included) and bare {{placeholders}}. Positions are in the text the
 * user sees, so a comment never moves them.
 *
 * THE VERDICT is the run's own (fetch-request-executor.ts, template-parser.ts: comments stripped, then JSON.parse),
 * so the editor marks a body exactly when the run would refuse it. The pass only says where. An empty body, or one
 * that is only comments, is no body (the run sends none), not an error.
 *
 * Pure: no page, no editor. window.JsonErrorLocate in a page (load json-comment-stripper.js first); module.exports
 * for the tests.
 */
(function (root, factory) {
    const strip = typeof module === 'object' && module.exports
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        ? require('./json-comment-stripper.js').stripJsonComments
        : null;
    const api = factory(strip);
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    }
    if (root) {
        root.JsonErrorLocate = api;
    }
}(typeof window !== 'undefined' ? window : null, function (requiredStrip) {
    'use strict';

    /** A stop at the first error: where it starts and ends (offsets in the text) and what to say. */
    class Found {
        constructor(start, end, message) {
            this.start = start;
            this.end = end;
            this.message = message;
        }
    }

    const JSON_NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;
    const WORD_CHAR = /[A-Za-z0-9_$.+-]/;
    const SHOWN_MAX = 30;

    /** A token as the message shows it: short, on one line. */
    function shown(text) {
        const one = text.replace(/\s+/g, ' ');
        return one.length > SHOWN_MAX ? one.slice(0, SHOWN_MAX - 1) + '…' : one;
    }

    /** What an unexpected single character is, for the message: invisible ones by their code. */
    function describeChar(ch) {
        const code = ch.charCodeAt(0);
        const hex = 'U+' + code.toString(16).toUpperCase().padStart(4, '0');
        if (/\s/.test(ch) || code === 0xfeff || code < 0x20 || (code >= 0x200b && code <= 0x200f)) {
            return { invisible: true, text: 'an invisible character (' + hex + ')' };
        }
        return { invisible: false, text: '"' + ch + '"' };
    }

    /**
     * The first error in the body as written, or null when the pass finds none.
     * @param {string} text the body exactly as it is in the editor
     * @returns {{line:number,column:number,endLine:number,endColumn:number,start:number,end:number,message:string}|null}
     */
    function locateJsonError(text) {
        const src = text == null ? '' : String(text);
        const n = src.length;
        let i = 0;

        // ---- the tokens: whitespace and comments skipped, every other piece of text one token ----

        function skipSpaceAndComments() {
            while (i < n) {
                const ch = src[i];
                if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
                    i++;
                } else if (ch === '/' && src[i + 1] === '/') {
                    while (i < n && src[i] !== '\n' && src[i] !== '\r') i++;
                } else if (ch === '/' && src[i + 1] === '*') {
                    const close = src.indexOf('*/', i + 2);
                    if (close === -1) {
                        throw new Found(i, i + 2, 'This comment is never closed: add */ to end it.');
                    }
                    i = close + 2;
                } else {
                    return;
                }
            }
        }

        function readString(start) {
            let j = start + 1;
            while (j < n) {
                const ch = src[j];
                if (ch === '"') {
                    return { type: 'string', start, end: j + 1, value: src.slice(start + 1, j) };
                }
                if (ch === '\n' || ch === '\r') {
                    break;
                }
                if (ch === '\\') {
                    const next = src[j + 1];
                    if (next === 'u') {
                        if (!/^[0-9a-fA-F]{4}$/.test(src.slice(j + 2, j + 6))) {
                            throw new Found(j, Math.min(j + 2, n), 'Not a valid escape: \\u needs four hex digits (\\u00e9). Write \\\\ for a backslash.');
                        }
                        j += 6;
                        continue;
                    }
                    if (next !== undefined && '"\\/bfnrt'.includes(next)) {
                        j += 2;
                        continue;
                    }
                    if (next === undefined || next === '\n' || next === '\r') {
                        break;
                    }
                    throw new Found(j, j + 2, 'Not a valid escape "\\' + next + '" inside text: write \\\\ for a backslash.');
                }
                if (ch === '\t') {
                    throw new Found(j, j + 1, 'A tab can\'t be typed inside text: write it as \\t.');
                }
                if (ch.charCodeAt(0) < 0x20) {
                    throw new Found(j, j + 1, 'An invisible control character inside text: remove it, or write it as an escape (\\u00XX).');
                }
                j++;
            }
            // The line (or the body) ended first: JSON text can't run onto another line
            throw new Found(start, j, 'This text is never closed: add a closing " before the end of the line.');
        }

        function readWord(start) {
            let j = start;
            while (j < n && WORD_CHAR.test(src[j])) j++;
            const word = src.slice(start, j);
            if (word === 'true' || word === 'false' || word === 'null') {
                return { type: 'literal', start, end: j, value: word };
            }
            if (JSON_NUMBER.test(word)) {
                return { type: 'number', start, end: j, value: word };
            }
            return { type: 'word', start, end: j, value: word };
        }

        function next() {
            skipSpaceAndComments();
            if (i >= n) {
                return { type: 'eof', start: n, end: n, value: '' };
            }
            const start = i;
            const ch = src[i];
            if (ch === '{' && src[i + 1] === '{') {
                const close = src.indexOf('}}', i + 2);
                if (close === -1) {
                    throw new Found(start, start + 2, 'This {{ placeholder is never closed with }}.');
                }
                i = close + 2;
                return { type: 'placeholder', start, end: i, value: src.slice(start, i) };
            }
            if ('{}[]:,'.includes(ch)) {
                i++;
                return { type: ch, start, end: i, value: ch };
            }
            if (ch === '"') {
                const tok = readString(start);
                i = tok.end;
                return tok;
            }
            if (ch === '\'') {
                let j = i + 1;
                while (j < n && src[j] !== '\'' && src[j] !== '\n' && src[j] !== '\r') j++;
                const end = src[j] === '\'' ? j + 1 : j;
                throw new Found(start, end, 'Text must be in double quotes ("…"), not single quotes.');
            }
            if (WORD_CHAR.test(ch)) {
                const tok = readWord(start);
                i = tok.end;
                return tok;
            }
            i++;
            return { type: 'char', start, end: i, value: ch };
        }

        // ---- the messages ----

        function where(offset) {
            const p = positionAt(src, offset);
            return 'line ' + p.line + ', column ' + p.column;
        }

        function describe(tok) {
            if (tok.type === 'eof') return 'the end of the body';
            if (tok.type === 'char') return describeChar(tok.value).text;
            if (tok.type === 'string') return shown(src.slice(tok.start, tok.end));
            if ('{}[]:,'.includes(tok.type)) return '"' + tok.value + '"';
            return shown(tok.value);
        }

        function notAValue(tok) {
            const w = tok.value;
            if (/^(true|false|null)$/i.test(w)) {
                return 'Write ' + w.toLowerCase() + ' in lowercase.';
            }
            if (/^[-+.]?\d/.test(w) || /^-$/.test(w)) {
                return shown(w) + ' is not a valid number: no leading zeros or +, and digits on both sides of a decimal point (0.5, -2, 1e3).';
            }
            return shown(w) + ' is not a JSON value: put text in double quotes ("' + shown(w) + '").';
        }

        function unexpected(tok, what) {
            if (tok.type === 'char') {
                const c = describeChar(tok.value);
                if (c.invisible) {
                    return new Found(tok.start, tok.end, 'There is ' + c.text + ' here: replace it with a normal space.');
                }
            }
            return new Found(tok.start, tok.end, what);
        }

        function placeholderOutsideQuotes(tok) {
            return new Found(tok.start, tok.end,
                'A {{…}} placeholder must be inside double quotes: "' + shown(tok.value) + '". '
                + 'The body is read as JSON before the placeholders are filled.');
        }

        function neverClosed(open) {
            const closer = open.type === '{' ? '}' : ']';
            return new Found(open.start, open.end, 'This ' + open.type + ' is never closed: add a ' + closer + ' to match it.');
        }

        function wrongCloser(open, tok) {
            const closer = open.type === '{' ? '}' : ']';
            return new Found(tok.start, tok.end,
                'Expected ' + closer + ' to close the ' + open.type + ' on ' + where(open.start)
                + ', but found ' + tok.value + '.');
        }

        // ---- the grammar ----

        /** A value, its first token already read. `owner` says what it is the value of, for the message. */
        function parseValue(tok, owner) {
            switch (tok.type) {
                case '{': parseObject(tok); return;
                case '[': parseArray(tok); return;
                case 'string': case 'number': case 'literal': return;
                case 'placeholder': throw placeholderOutsideQuotes(tok);
                case 'word': throw new Found(tok.start, tok.end, notAValue(tok));
                default:
                    throw unexpected(tok, 'Missing a value' + owner + ': found ' + describe(tok) + '.');
            }
        }

        function parseObject(open) {
            let tok = next();
            if (tok.type === '}') return;
            let first = true;
            for (;;) {
                // A key
                if (tok.type === 'eof') throw neverClosed(open);
                if (tok.type === ']') throw wrongCloser(open, tok);
                if (tok.type === ',') {
                    throw new Found(tok.start, tok.end, first
                        ? 'Unexpected comma: a property ("key": value) is expected here.'
                        : 'Two commas in a row: remove one.');
                }
                if (tok.type === 'placeholder') throw placeholderOutsideQuotes(tok);
                if (tok.type === 'word' || tok.type === 'number' || tok.type === 'literal') {
                    throw new Found(tok.start, tok.end, 'A key must be in double quotes: "' + shown(tok.value) + '".');
                }
                if (tok.type !== 'string') {
                    throw unexpected(tok, 'Expected a key in double quotes, but found ' + describe(tok) + '.');
                }
                const key = tok.value;

                // Its colon
                const colon = next();
                if (colon.type === 'eof') throw neverClosed(open);
                if (colon.type !== ':') {
                    throw unexpected(colon, 'Missing ":" after the key "' + shown(key) + '": found ' + describe(colon) + '.');
                }

                // Its value
                const value = next();
                if (value.type === 'eof') throw neverClosed(open);
                parseValue(value, ' for "' + shown(key) + '"');

                // A comma, or the end of the object
                const after = next();
                if (after.type === '}') return;
                if (after.type === 'eof') throw neverClosed(open);
                if (after.type === ']') throw wrongCloser(open, after);
                if (after.type === ',') {
                    tok = next();
                    if (tok.type === '}') {
                        throw new Found(after.start, after.end, 'Extra comma after the last property: remove it.');
                    }
                    first = false;
                    continue;
                }
                if (after.type === 'string') {
                    throw new Found(after.start, after.end,
                        'Missing comma: add a , before ' + describe(after) + ' (after the value of "' + shown(key) + '").');
                }
                throw unexpected(after, 'Missing comma or }: found ' + describe(after) + ' after the value of "' + shown(key) + '".');
            }
        }

        function parseArray(open) {
            let tok = next();
            if (tok.type === ']') return;
            let first = true;
            for (;;) {
                if (tok.type === 'eof') throw neverClosed(open);
                if (tok.type === '}') throw wrongCloser(open, tok);
                if (tok.type === ',') {
                    throw new Found(tok.start, tok.end, first
                        ? 'Missing an item before this comma.'
                        : 'Two commas in a row: remove one.');
                }
                parseValue(tok, ' in this list');

                const after = next();
                if (after.type === ']') return;
                if (after.type === 'eof') throw neverClosed(open);
                if (after.type === '}') throw wrongCloser(open, after);
                if (after.type === ',') {
                    tok = next();
                    if (tok.type === ']') {
                        throw new Found(after.start, after.end, 'Extra comma after the last item in the list: remove it.');
                    }
                    first = false;
                    continue;
                }
                if (after.type === 'char' || after.type === ':') {
                    throw unexpected(after, 'Missing comma or ]: found ' + describe(after) + '.');
                }
                throw new Found(after.start, after.end,
                    'Missing comma between list items: add a , before ' + describe(after) + '.');
            }
        }

        let found = null;
        try {
            const tok = next();
            if (tok.type === 'eof') return null; // no body
            parseValue(tok, '');
            const rest = next();
            if (rest.type !== 'eof') {
                found = rest.type === ':'
                    ? new Found(rest.start, rest.end, 'The body is one JSON value: wrap the properties in { }.')
                    : unexpected(rest, 'Unexpected ' + describe(rest) + ' after the end of the body: the body is one JSON value.');
            }
        } catch (err) {
            if (!(err instanceof Found)) throw err;
            found = err;
        }
        return found ? toResult(src, found) : null;
    }

    /** 1-based line and column of an offset, as the editor counts them. */
    function positionAt(text, offset) {
        let line = 1;
        let lineStart = 0;
        for (let k = 0; k < offset && k < text.length; k++) {
            if (text[k] === '\n') {
                line++;
                lineStart = k + 1;
            }
        }
        return { line, column: offset - lineStart + 1 };
    }

    function toResult(src, found) {
        const end = Math.max(found.end, found.start + 1);
        const a = positionAt(src, found.start);
        const b = positionAt(src, end);
        return {
            line: a.line, column: a.column, endLine: b.line, endColumn: b.column,
            start: found.start, end, message: found.message
        };
    }

    /**
     * The body editor's check: null when the run would take the body, else where it is wrong. The run's verdict (comments
     * stripped, JSON.parse); locateJsonError's place. If the two ever disagree on a refused body, JSON.parse's own
     * message is shown at the place it names (counted in the stripped text) rather than nothing.
     */
    function checkJsonBody(text, stripJsonComments) {
        const strip = stripJsonComments
            || requiredStrip
            || (typeof window !== 'undefined' && window.stripJsonComments)
            || (s => s);
        const src = text == null ? '' : String(text);
        const stripped = strip(src);
        if (!stripped || !String(stripped).trim()) return null;
        try {
            JSON.parse(stripped);
            return null;
        } catch (parseError) {
            const located = locateJsonError(src);
            if (located) return located;
            const message = parseError && parseError.message ? String(parseError.message) : 'Not valid JSON';
            const lineCol = message.match(/line\s+(\d+)\s+column\s+(\d+)/i);
            const at = message.match(/position\s+(\d+)/i);
            let start = 0;
            if (lineCol) {
                const lines = src.split('\n');
                const l = Math.min(parseInt(lineCol[1], 10), lines.length) - 1;
                start = lines.slice(0, l).reduce((sum, s) => sum + s.length + 1, 0) + parseInt(lineCol[2], 10) - 1;
            } else if (at) {
                start = parseInt(at[1], 10);
            }
            start = Math.max(0, Math.min(start, Math.max(0, src.length - 1)));
            return toResult(src, new Found(start, start + 1, message));
        }
    }

    return { locateJsonError, checkJsonBody, positionAt };
}));
