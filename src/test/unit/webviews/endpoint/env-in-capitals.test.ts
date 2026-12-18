// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * `{{env:user}}` is written `{{ENV:user}}` by Format and Save (James, 2026-12-18: "force it to uppercase"): the run reads
 * either, and capitals are how it is written.
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';

const SRC = path.join(__dirname, '../../../../../src/webviews');

function editor(env: Record<string, string>) {
    const dom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
    const win = dom.window as unknown as Window & Record<string, any>;
    win.monaco = { languages: { CompletionItemKind: {}, CompletionItemInsertTextRule: {} } };
    win.currentActiveEnvironment = { variables: env };
    dom.window.eval(fs.readFileSync(path.join(SRC, 'shared/template-rules.js'), 'utf8'));
    dom.window.eval(fs.readFileSync(path.join(SRC, 'endpoint/modules/template-completions.js'), 'utf8'));
    return win.TemplateCompletions;
}

describe('ENV in capitals', () => {
    it('env:user is rewritten ENV:user, in a value with other placeholders', () => {
        const text = '{ "m": "DBMN{{env:user}}{{A8:sequence | pad:6}}" }';
        expect(editor({ user: 'jim' }).oldSpellings(text)).to.deep.equal([{ start: text.indexOf('env:'), end: text.indexOf('}}'), old: 'env:user', now: 'ENV:user' }]);
    });
    it('also when the environment has no such value (a warning, still rewritten)', () => {
        const r = editor({}).validate('Env:user');
        expect(r).to.include({ isWarning: true });
        expect(r.convert).to.deep.include({ now: 'ENV:user' });
    });
    it('ENV:user is left as it is', () => {
        expect(editor({ user: 'jim' }).validate('ENV:user')).to.deep.equal({ valid: true, envValue: 'jim' });
    });
});
