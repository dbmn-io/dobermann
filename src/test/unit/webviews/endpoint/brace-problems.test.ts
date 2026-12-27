// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/** Braces that don't pair up round a variable are an error, where they are wrong, with the fix (James, 2026-12-24). */
import { expect } from 'chai';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';
import { TemplateRules } from '../../../../data-loading/modifier-parser';

const SRC = path.join(__dirname, '../../../../../src/webviews');
interface Problem { start: number; end: number; message: string; marks: [number, number][]; fix: { title: string; start: number; end: number; text: string } }

function load(): (text: string) => Problem[] {
    const dom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
    const win = dom.window as unknown as Window & Record<string, any>;
    win.monaco = { languages: { CompletionItemKind: {}, CompletionItemInsertTextRule: {} } };
    dom.window.eval(fs.readFileSync(path.join(SRC, 'shared/template-rules.js'), 'utf8'));
    dom.window.eval(fs.readFileSync(path.join(SRC, 'endpoint/modules/template-completions.js'), 'utf8'));
    return win.TemplateCompletions.braceProblems;
}

describe('Braces that do not pair up', () => {
    const find = load();
    /** The text with every fix made, last first. */
    const fixed = (text: string) => find(text).slice().sort((a, b) => b.fix.start - a.fix.start).reduce((t, p) => t.slice(0, p.fix.start) + p.fix.text + t.slice(p.fix.end), text);

    it('one or both closing braces missing', () => {
        const text = '{\n  "ship": "{{ship:string | lookup:shipcodes order_type=@orderType ship_code }"\n}';
        const [p, ...more] = find(text);
        expect(more).to.have.length(0);
        expect(p.message).to.contain('A } is missing');
        expect(text.slice(p.start, p.end)).to.match(/^\{\{ship.*\}$/);
        expect(fixed(text)).to.contain('ship_code }}"');
        expect(fixed('{"a": "{{x:string", "b": "{{y}}"}')).to.equal('{"a": "{{x:string}}", "b": "{{y}}"}');
        expect(fixed('{"a": "{{x} - {{y}}"}')).to.equal('{"a": "{{x}} - {{y}}"}');
        expect(fixed('{"a": {{x:number}, "b": 1}')).to.equal('{"a": {{x:number}}, "b": 1}');
    });
    it('an opening brace missing, or closing ones with nothing to close', () => {
        expect(fixed('{"a": "{x:string}}"}')).to.equal('{"a": "{{x:string}}"}');
        expect(fixed('{"a": "{{y}} {x}}"}')).to.equal('{"a": "{{y}} {{x}}"}');
        expect(fixed('{"a": "x}}"}')).to.equal('{"a": "x"}');
    });
    it('three of them', () => {
        expect(find('{"a": "{{{x}}}"}').map(p => p.message)).to.deep.equal(['3 { here: a variable starts with two, {{', '3 } here: a variable ends with two, }}']);
        expect(fixed('{"a": "{{{x}}}"}')).to.equal('{"a": "{{x}}"}');
        expect(fixed('{"a": "{{x}}}"}')).to.equal('{"a": "{{x}}"}');
    });
    it('said in one line for a refusal, with where', () => {
        const words = (TemplateRules as { bracesInWords(t: string): string }).bracesInWords;
        expect(words('{\n  "a": "{{x}",\n  "b": "{{y"\n}')).to.equal('Line 2: A } is missing: a variable ends with }} (and 1 more)');
        expect(words('{"a": "{{x}}"}')).to.equal('');
    });
    it('what is right, or only text, is left alone', () => {
        for (const ok of ['', '{}', '{"a":{"b":{"c":1}}}', '{"a":"{{x}}","b":"{{y:number | round:2}} {{ENV:z}}"}', '{"a": {{n:number}}}', '{"a":"{{}}"}',
            '{\n  // "a": "{{x}",\n  "b": 1 /* {{ */\n}', '{"payload":"{\\"a\\":{\\"b\\":{{n}}}}"}', '{"u":"http://x/{{id}}"}', '[{"a":[{"b":"c"}]}]']) {
            expect(find(ok).map(p => p.message), ok).to.deep.equal([]);
        }
    });
    it('a word in one brace is an error, fixed to two (James, 2026-12-27: "Single brace is an error")', () => {
        const text = '[\n  {\n    "gtin": "{gtin}",\n    "sku": "{{sku}}"\n  }\n]';
        const [p, ...more] = find(text);
        expect(more).to.have.length(0);
        expect(p.message).to.equal('One brace: a variable is written {{gtin}}');
        expect(text.slice(p.start, p.end)).to.equal('{gtin}');
        expect(p.fix.title).to.equal('Make it {{gtin}}');
        expect(fixed(text)).to.equal(text.replace('{gtin}', '{{gtin}}'));
        expect(fixed('{"a": "Order {id} for {{who}}", "b": {qty}}')).to.equal('{"a": "Order {{id}} for {{who}}", "b": {{qty}}}');
        expect(fixed('{"a": "{order.id}", "b": "{ship-to}"}')).to.equal('{"a": "{{order.id}}", "b": "{{ship-to}}"}');
        const words = (TemplateRules as { bracesInWords(t: string): string }).bracesInWords;
        expect(words(text)).to.equal('Line 3: One brace: a variable is written {{gtin}}');
        expect(words('{"a": "{x}", "b": "{{y}"}')).to.equal('Line 1: One brace: a variable is written {{x}} (and 1 more)');
    });
    it('what is not a word in one brace stays valid', () => {
        for (const ok of ['{}', '{"a":{}}', '{"a":{"b":{"c":{"d":1}}}}', '[{"a":[{"b":{}}]}]', '{"a":"{{a}}"}', '{"a":"{{}}"}', '{"a":"{{:number}}"}',
            '{"a":"{{FX:t:number | @q | multiply:2}}"}', '{"a":"{FX:t}"}', '{"a":"{a:b}"}', '{"a":"{ a }"}', '{"a":"{1}"}', '{"a":"{}"}',
            '{"payload":"{\\"id\\":1}"}', '{\n  // "a": "{x}"\n  "b": 1 /* {y} */\n}', '{"a":"{{x}} {{y}}"}']) {
            expect(find(ok).map(p => p.message), ok).to.deep.equal([]);
        }
    });
    it('only the words in one brace, for the path, a query parameter or a header', () => {
        const one = (TemplateRules as { oneBraces(t: string): Array<{ oneBrace?: string }> }).oneBraces;
        expect(one('/items/{id}/stock/{{site}}').map(p => p.oneBrace)).to.deep.equal(['id']);
        expect(one('AsnId={{}}')).to.deep.equal([]);
        expect(one('{{x}')).to.deep.equal([]);
    });
});
