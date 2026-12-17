// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Two placeholders in one string are both coloured: `"DBMN{{ENV:user}} {{A8:sequence}}"`. The editor looked back from
 * the second for its opening quote, stopped at the colon in ENV:user, and drew the second as outside quotes (grey).
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';

const SRC = path.join(__dirname, '../../../../../src/webviews');

function editor() {
    const dom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
    const win = dom.window as unknown as Window & Record<string, any>;
    win.monaco = { languages: { CompletionItemKind: {}, CompletionItemInsertTextRule: {} } };
    dom.window.eval(fs.readFileSync(path.join(SRC, 'shared/template-rules.js'), 'utf8'));
    dom.window.eval(fs.readFileSync(path.join(SRC, 'endpoint/modules/template-completions.js'), 'utf8'));
    return win.TemplateCompletions;
}

const at = (text: string, placeholder: string) => editor().insideQuotes(text, text.indexOf(placeholder));

describe('Placeholders inside a JSON string', () => {
    it('the second of two in one string, after one with a colon', () => {
        const text = '{\n  "message_id": "DBMN{{ENV:user}} {{A8:sequence}}"\n}';
        expect(at(text, '{{ENV:user}}')).to.equal(true);
        expect(at(text, '{{A8:sequence}}')).to.equal(true);
    });
    it('three in a row, with steps', () => {
        const text = '{ "id": "{{A8:datetime iso}}-{{ENV:user}}-{{A8:sequence | pad:5}}" }';
        expect(at(text, '{{A8:sequence | pad:5}}')).to.equal(true);
    });
    it('a placeholder with no quotes is still said', () => {
        expect(at('{ "n": {{qty:number}} }', '{{qty:number}}')).to.equal(false);
        expect(at('{ "a": "{{x}}", "n": {{qty:number}} }', '{{qty:number}}')).to.equal(false);
    });
});
