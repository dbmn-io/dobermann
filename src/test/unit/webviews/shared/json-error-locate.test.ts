// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Where a body's JSON is wrong (shared/json-error-locate.js), for the endpoint Body editor's underline.
 *
 * James, 2026-12-01: "if something's not going to work through our syntax, we should throw it. But we've got to be
 * very specific and show exactly where the error is. Like if there's an extra comma after the last element within an
 * array, we've got to show where the error is."
 *
 * Every case gives the line AND column of the offending character (1-based, as the editor counts), the end of the
 * underline, and a plain message. The verdict (error or not) is the run's own: comments stripped, then JSON.parse.
 */
import { expect } from 'chai';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const L = require('../../../../webviews/shared/json-error-locate.js');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { stripJsonComments } = require('../../../../webviews/shared/json-comment-stripper.js');

interface Located {
    line: number;
    column: number;
    endLine: number;
    endColumn: number;
    start: number;
    end: number;
    message: string;
}

const check = (text: string): Located | null => L.checkJsonBody(text);
const at = (text: string): Located => {
    const found = check(text);
    expect(found, 'expected an error for:\n' + text).to.not.equal(null);
    return found as Located;
};
/** Does the run refuse this body? (fetch-request-executor / template-parser: strip comments, JSON.parse) */
const runRefuses = (text: string): boolean => {
    const stripped = stripJsonComments(text);
    if (!stripped || !stripped.trim()) return false;
    try { JSON.parse(stripped); return false; } catch { return true; }
};

describe('Body JSON errors: exactly where (json-error-locate.js)', () => {
    describe('commas', () => {
        it('an extra comma after the last item of a list marks that comma', () => {
            const text = '{\n  "items": [\n    "a",\n    "b",\n  ]\n}';
            const e = at(text);
            expect([e.line, e.column]).to.deep.equal([4, 8]);
            expect([e.endLine, e.endColumn]).to.deep.equal([4, 9]);
            expect(text[e.start]).to.equal(',');
            expect(e.message).to.match(/extra comma/i);
            expect(e.message).to.match(/last item/i);
        });

        it('an extra comma on the same line as the ]', () => {
            const e = at('[1, 2, 3,]');
            expect([e.line, e.column, e.endColumn]).to.deep.equal([1, 9, 10]);
        });

        it('an extra comma after the last property of an object marks that comma', () => {
            const text = '{\n  "a": 1,\n  "b": "x",\n}';
            const e = at(text);
            expect([e.line, e.column, e.endColumn]).to.deep.equal([3, 11, 12]);
            expect(e.message).to.match(/extra comma/i);
            expect(e.message).to.match(/last property/i);
        });

        it('an extra comma followed by a comment and blank lines still marks the comma', () => {
            const e = at('{\n  "a": 1, // the last one\n\n}');
            expect([e.line, e.column]).to.deep.equal([2, 9]);
        });

        it('a missing comma between two properties marks the second property', () => {
            const text = '{\n  "a": 1\n  "b": 2\n}';
            const e = at(text);
            expect([e.line, e.column]).to.deep.equal([3, 3]);
            expect([e.endLine, e.endColumn]).to.deep.equal([3, 6]); // the whole key "b"
            expect(e.message).to.match(/missing comma/i);
        });

        it('a missing comma between two list items marks the second item', () => {
            const e = at('{"list": [1 2]}');
            expect([e.line, e.column, e.endColumn]).to.deep.equal([1, 13, 14]);
            expect(e.message).to.match(/missing comma/i);
        });

        it('a missing comma between two objects in a list marks the second {', () => {
            const e = at('[\n  {"a": 1}\n  {"a": 2}\n]');
            expect([e.line, e.column]).to.deep.equal([3, 3]);
            expect(e.message).to.match(/missing comma/i);
        });

        it('two commas in a row mark the second', () => {
            const e = at('[1,, 2]');
            expect([e.line, e.column]).to.deep.equal([1, 4]);
            expect(e.message).to.match(/two commas/i);
        });
    });

    describe('brackets', () => {
        it('an unclosed { marks that {', () => {
            const e = at('{\n  "a": 1,\n  "b": 2\n');
            expect([e.line, e.column, e.endColumn]).to.deep.equal([1, 1, 2]);
            expect(e.message).to.match(/never closed/i);
        });

        it('a list left open when its object closes marks the } and names the [', () => {
            const e = at('{\n  "lines": [\n    {"sku": "A"}\n}');
            expect(e.message).to.match(/\]/);
            // the } on line 4 is found where the list should close
            expect([e.line, e.column]).to.deep.equal([4, 1]);
            expect(e.message).to.match(/line 2/);
        });

        it('an unclosed [ at the very end marks the [', () => {
            const e = at('{"lines": [1, 2');
            expect([e.line, e.column, e.endColumn]).to.deep.equal([1, 11, 12]);
            expect(e.message).to.match(/never closed/i);
        });

        it('a mismatched bracket marks the wrong closer and names the opener', () => {
            const e = at('{"a": [1, 2}');
            expect([e.line, e.column, e.endColumn]).to.deep.equal([1, 12, 13]);
            expect(e.message).to.match(/line 1, column 7/);
        });

        it('a stray closer at the end marks it', () => {
            const e = at('{"a": 1}}');
            expect([e.line, e.column]).to.deep.equal([1, 9]);
        });
    });

    describe('strings, keys and values', () => {
        it('an unclosed string marks from its opening quote to the end of the line', () => {
            const text = '{\n  "name": "Widget,\n  "qty": 1\n}';
            const e = at(text);
            expect([e.line, e.column]).to.deep.equal([2, 11]);
            expect([e.endLine, e.endColumn]).to.deep.equal([2, 19]);
            expect(e.message).to.match(/never closed/i);
        });

        it('an unclosed string at the very end of the body', () => {
            const e = at('{"a": "b');
            expect([e.line, e.column, e.endColumn]).to.deep.equal([1, 7, 9]);
        });

        it('a missing colon after a key marks what came instead, and names the key', () => {
            const e = at('{\n  "sku" "A1"\n}');
            expect([e.line, e.column, e.endColumn]).to.deep.equal([2, 9, 13]);
            expect(e.message).to.match(/missing ":"/i);
            expect(e.message).to.contain('"sku"');
        });

        it('a = instead of a colon is a missing colon', () => {
            const e = at('{"sku" = "A1"}');
            expect([e.line, e.column]).to.deep.equal([1, 8]);
            expect(e.message).to.match(/missing ":"/i);
        });

        it('a key without quotes marks the key', () => {
            const e = at('{\n  sku: "A1"\n}');
            expect([e.line, e.column, e.endColumn]).to.deep.equal([2, 3, 6]);
            expect(e.message).to.match(/double quotes/i);
        });

        it('a missing value marks what came instead', () => {
            const e = at('{"a": , "b": 1}');
            expect([e.line, e.column]).to.deep.equal([1, 7]);
            expect(e.message).to.match(/missing a value/i);
        });

        it('a word that is not a JSON value marks the word', () => {
            const e = at('{"a": hello}');
            expect([e.line, e.column, e.endColumn]).to.deep.equal([1, 7, 12]);
            expect(e.message).to.match(/double quotes/i);
        });

        it('True in capitals asks for lowercase', () => {
            const e = at('{"a": True}');
            expect([e.line, e.column]).to.deep.equal([1, 7]);
            expect(e.message).to.contain('true');
        });

        it('a number with a leading zero marks the number', () => {
            const e = at('{"a": 007}');
            expect([e.line, e.column, e.endColumn]).to.deep.equal([1, 7, 10]);
            expect(e.message).to.match(/number/i);
        });

        it('single quotes mark the quoted text', () => {
            const e = at("{\"a\": 'x'}");
            expect([e.line, e.column, e.endColumn]).to.deep.equal([1, 7, 10]);
            expect(e.message).to.match(/double quotes/i);
        });

        it('a bad escape marks the backslash and its letter', () => {
            const e = at('{"path": "C:\\temp\\q"}');
            // "C:\t is a valid escape (tab), \q is not
            expect([e.line, e.column, e.endColumn]).to.deep.equal([1, 18, 20]);
            expect(e.message).to.match(/escape/i);
        });

        it('a tab typed inside text marks the tab', () => {
            const e = at('{"a": "x\ty"}');
            expect([e.line, e.column]).to.deep.equal([1, 9]);
            expect(e.message).to.match(/\\t/);
        });

        it('a non-breaking space pasted between tokens marks it', () => {
            const e = at('{"a":\u00a01}');
            expect([e.line, e.column]).to.deep.equal([1, 6]);
            expect(e.message).to.match(/invisible|space/i);
        });

        it('text after the end of the body marks the extra text', () => {
            const e = at('{"a": 1}\n{"b": 2}');
            expect([e.line, e.column]).to.deep.equal([2, 1]);
        });
    });

    describe('comments', () => {
        it('an error on a line with a // comment is placed in the original text, not the stripped text', () => {
            const text = '{\n  // the order\n  "a": 1, // first\n  "b": [1, 2,], // a list\n}';
            const e = at(text);
            expect([e.line, e.column, e.endColumn]).to.deep.equal([4, 13, 14]);
            expect(text[e.start]).to.equal(',');
        });

        it('an error after a /* block */ comment spanning lines is placed exactly', () => {
            const text = '{\n  /* one\n     two */ "a": 1\n  "b": 2\n}';
            const e = at(text);
            expect([e.line, e.column]).to.deep.equal([4, 3]);
        });

        it('a /* comment that is never closed marks the /*', () => {
            const e = at('{"a": 1 /* oops\n}');
            expect([e.line, e.column, e.endColumn]).to.deep.equal([1, 9, 11]);
            expect(e.message).to.match(/comment/i);
        });

        it('commas and brackets inside a comment are not errors', () => {
            expect(check('{\n  "a": [1, 2] // ], }, ,, {\n}')).to.equal(null);
        });
    });

    describe('{{placeholders}}', () => {
        it('braces, commas and colons inside a quoted {{placeholder}} are not errors', () => {
            const text = '{\n  "qty": "{{qty:number >0 <=100 | round:2}}",\n'
                + '  "uom": "{{uom | if:blank \'EA\' | lookup:uom tms wms}}",\n'
                + '  "note": "{{a}}, {{b}} } ] {"\n}';
            expect(check(text)).to.equal(null);
        });

        it('a bare (unquoted) {{placeholder}} marks the whole placeholder, as the run refuses it', () => {
            const text = '{\n  "qty": {{qty:number}},\n  "b": 1\n}';
            expect(runRefuses(text)).to.equal(true);
            const e = at(text);
            expect([e.line, e.column]).to.deep.equal([2, 10]);
            expect([e.endLine, e.endColumn]).to.deep.equal([2, 24]);
            expect(e.message).to.match(/quotes/i);
        });

        it('a bare {{placeholder}} as a list item marks it', () => {
            const e = at('["a", {{b}}]');
            expect([e.line, e.column, e.endColumn]).to.deep.equal([1, 7, 12]);
        });
    });

    describe('no error', () => {
        it('a valid body with comments and placeholders', () => {
            const text = [
                '// Create an item',
                '{',
                '  /* identity */',
                '  "ItemId": "{{item}}", // the key',
                '  "Qty": "{{qty:number}}",',
                '  "Lines": [',
                '    { "Sku": "{{sku | upper}}", "Url": "http://x/y" }, // a URL is not a comment',
                '    { "Sku": "B", "Ok": true, "N": null, "F": -1.5e3 }',
                '  ],',
                '  "Esc": "a \\"quoted\\" \\\\ \\u00e9 // not a comment"',
                '}'
            ].join('\n');
            expect(runRefuses(text)).to.equal(false);
            expect(check(text)).to.equal(null);
        });

        it('an empty body, or one that is only comments, is no body (the run sends none)', () => {
            expect(check('')).to.equal(null);
            expect(check('   \n  ')).to.equal(null);
            expect(check('// nothing yet\n/* later */')).to.equal(null);
        });

        it('Windows line endings', () => {
            expect(check('{\r\n  "a": 1\r\n}')).to.equal(null);
            const e = at('{\r\n  "a": 1,\r\n}');
            expect([e.line, e.column]).to.deep.equal([2, 9]);
        });
    });

    describe('the verdict is the run\'s', () => {
        // Every one of these: the editor marks an error exactly when the run refuses the body, and the pass itself
        // places it on a real character (no line 1 column 1 default).
        const bodies = [
            '{}', '[]', '{"a":1}', '{"a":1,}', '[1,]', '{"a" 1}', '{"a":1 "b":2}', '[1 2]', '{', '[', '{"a":[}',
            '{"a":"x}', '{a:1}', '{"a":}', '{"a":tru}', '{"a":01}', '{"a":-}', '{"a":1.}', '{"a":.5}', '"text"', '12',
            'null', '{"a":1}//c', '/*c*/{"a":1}', '{"a":1/*c*/}', '{"a":{{x}}}', '{"a":"{{x}}"}', '{"a":1}}', ']',
            '{"a":"\\x"}', '{"a":"\\u12"}', '{"a":"\\u1234"}', '{"a": [1, {"b": [2, 3]}, 4]}', '{"a" : 1 , "b" : 2}',
            '{"a":1,,"b":2}', '{,}', '[,]', '{"a":1;"b":2}', '{"a":1e5,"b":-0,"c":0.5E-2}', '{"a":NaN}', '{"a":/}'
        ];
        for (const body of bodies) {
            it(JSON.stringify(body), () => {
                const found = check(body);
                expect(found !== null, 'error found').to.equal(runRefuses(body));
                if (found) {
                    expect(found.message).to.be.a('string').and.not.equal('');
                    expect(found.start).to.be.at.least(0);
                    expect(found.end).to.be.greaterThan(found.start);
                    // placed by the pass itself (not the JSON.parse fallback), on a real character, not a blank
                    expect(L.locateJsonError(body), 'placed by the pass').to.not.equal(null);
                    expect(/\s/.test(body[found.start] || ' '), 'marks a character, not a blank').to.equal(false);
                }
            });
        }

        it('every one-character slip in a real body: marked exactly when the run refuses it, and placed by the pass', () => {
            const body = [
                '// Create items',
                '{',
                '  "Id": "{{id}}", /* key */',
                '  "Qty": "{{qty:number >0 | round:2}}",',
                '  "Lines": [ { "Sku": "A", "N": 1.5 }, { "Sku": "{{sku}}", "Ok": true, "X": null } ]',
                '}'
            ].join('\n');
            const pieces = ['', ',', '{', '}', '[', ']', '"', ':', ' ', '/', '*', 'x', '1', '\''];
            let seed = 12345;
            const rand = (max: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % max; };
            const misses: string[] = [];
            for (let k = 0; k < 3000; k++) {
                const at = rand(body.length);
                const del = rand(3) === 0 ? 0 : 1;
                const text = body.slice(0, at) + pieces[rand(pieces.length)] + body.slice(at + del);
                const refused = runRefuses(text);
                const located = L.locateJsonError(text);
                if (refused !== (located !== null)) misses.push(JSON.stringify(text));
            }
            expect(misses.slice(0, 5)).to.deep.equal([]);
        });
    });
});
