// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * `@` offers the template's variables in a step and in a check that compares with another variable:
 * `{{picked:number <=@ordered}}` comes before any `|`, and offered nothing (James, 2026-12-17).
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';

const SRC = path.join(__dirname, '../../../../../src/webviews');

function load(): (afterBraces: string) => string | null {
    const dom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
    const win = dom.window as unknown as Window & Record<string, any>;
    win.monaco = { languages: { CompletionItemKind: {}, CompletionItemInsertTextRule: {} } };
    dom.window.eval(fs.readFileSync(path.join(SRC, 'shared/template-rules.js'), 'utf8'));
    dom.window.eval(fs.readFileSync(path.join(SRC, 'endpoint/modules/template-completions.js'), 'utf8'));
    return win.TemplateCompletions.variableRefTyped;
}

describe('@ offers the template variables', () => {
    const typed = load();
    it('in a check against another variable, before any pipe', () => {
        expect(typed('picked:number <=@')).to.equal('');
        expect(typed('picked:number <=@ordered_qua')).to.equal('ordered_qua');
        expect(typed('picked:number >@o')).to.equal('o');
        expect(typed('picked:number int >= @o')).to.equal('o');
    });
    it('in a step, as before', () => {
        expect(typed("reason | if:@pi")).to.equal('pi');
        expect(typed("reason | if:@picked=@or")).to.equal('or');
    });
    it('nowhere else', () => {
        expect(typed('picked:number')).to.equal(null);
        expect(typed('mail@exa')).to.equal(null);
    });
});
