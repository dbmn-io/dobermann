// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * An A8 variable followed by steps is read up to the first `|`: `{{A8:sequence | pad:10}}` is a sequence padded to 10,
 * which the run sends (pad-step.test), so the editor must not call "sequence " an unknown A8 variable.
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

describe('An A8 variable with steps after it', () => {
    for (const c of ['A8:sequence | pad:10', 'A8:sequence|pad:10', 'A8:sequence:local | pad:6', "A8:sequence | pad:5 '0'"]) {
        it(`${c} is valid`, () => {
            expect(editor().validate(c)).to.include({ valid: true });
        });
    }

    it('a wrong name or scope is still said', () => {
        expect(editor().validate('A8:sequenc | pad:10')).to.include({ valid: false, error: 'Invalid A8 variable: sequenc. Use: sequence, date, datetime, page, size' });
        expect(editor().validate('A8:sequence:loca | pad:10')).to.include({ valid: false, error: 'Invalid sequence modifier: loca. Use: local, global, parent' });
    });

    it('date shifts after a | are still checked', () => {
        expect(editor().validate('A8:datetime|+2d')).to.include({ valid: true });
        expect(editor().validate('A8:datetime|+2x')).to.include({ valid: false });
    });
});

describe('An A8 variable with steps: no rewrite offered', () => {
    it('A8:sequence | pad:10 is not offered as A8:sequence pad:10', () => {
        const r = editor().validate('A8:sequence | pad:10');
        expect(r.convert).to.equal(undefined);
    });
    it('the old colon spelling still gets its rewrite, steps kept', () => {
        expect(editor().validate('A8:sequence:local | pad:6').convert).to.deep.include({ now: 'A8:sequence local | pad:6' });
    });
    it('a date with a shift and steps: steps kept after', () => {
        const r = editor().validate('A8:datetime iso +2d | pad:30');
        expect(r).to.include({ valid: true });
        expect(r.convert).to.equal(undefined);
    });
});
