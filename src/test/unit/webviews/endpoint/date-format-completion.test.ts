// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Date formats in the editor (James, 2026-12-17: "its not giving any format suggestions… only 3-4 that will ever be
 * used"): `A8:datetime ` offers the few formats ever used, as a date variable's type does; a format after the type
 * reads as a format, not as an input's name.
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

describe('Date formats in the editor', () => {
    const tc = editor();
    it('a datetime offers four, a date three, each with what it sends', () => {
        expect(tc.dateFormatChoices('datetime').map((f: { label: string }) => f.label))
            .to.deep.equal(["'YYYY-MM-DD HH:mm:ss'", 'YYYYMMDDHHmmss', 'iso', "'DD/MM/YYYY HH:mm'"]);
        expect(tc.dateFormatChoices('date').map((f: { label: string }) => f.label)).to.deep.equal(['YYYY-MM-DD', "'DD/MM/YYYY'", 'YYYYMMDD']);
        expect(tc.dateFormatChoices('datetime')[1].sent).to.equal('20261202093000');
    });
    it('after A8:datetime and a space, and A8:date, the format goes there', () => {
        expect(tc.a8DateHere('A8:datetime ')).to.include({ type: 'datetime', a8: true });
        expect(tc.a8DateHere('A8:date YY')).to.include({ type: 'date', extras: ' YY' });
        expect(tc.a8DateHere('A8:datetime')).to.equal(null);
        expect(tc.a8DateHere('A8:sequence ')).to.equal(null);
        expect(tc.a8DateHere('A8:datetime | pad:5')).to.equal(null);
    });
    it('a format is read as a format, not an input', () => {
        for (const w of ['YYYYMMDDHHmmss', 'YYYYMMDDhhss', "'YYYY-MM-DD HH:mm:ss'", 'DD/MM/YYYY', 'HH:mm']) expect(tc.isDateFormatWord(w), w).to.equal(true);
        for (const w of ['iso', 'date', 'MyInput', 'Y']) expect(tc.isDateFormatWord(w), w).to.equal(false);
    });
});
