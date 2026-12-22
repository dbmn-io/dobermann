// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A note from the app that names its wrong text marks only that text (James, 2026-12-17: "make sure the exact error is
 * highlighted"): `if:@picked=@ordered_quantity 'OK'` with no ordered_quantity marks `@ordered_quantity`, not the step.
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';
import { templateStepNotes } from '../../../../data-loading/template-notes';

const SRC = path.join(__dirname, '../../../../../src/webviews');
const BODY = JSON.stringify({
    ordered: '{{ordered_qty:number >0}}',
    picked: '{{picked_quantity:number <=@ordered_quantity}}',
    reason: "{{reason:string | list:'ERROR' 'DIRTY' | if:@picked_quantity=@ordered_quantity 'OK'}}"
});

function editor() {
    const dom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
    const win = dom.window as unknown as Window & Record<string, any>;
    win.monaco = { languages: { CompletionItemKind: {}, CompletionItemInsertTextRule: {} } };
    dom.window.eval(fs.readFileSync(path.join(SRC, 'shared/template-rules.js'), 'utf8'));
    dom.window.eval(fs.readFileSync(path.join(SRC, 'endpoint/modules/template-completions.js'), 'utf8'));
    return win.TemplateCompletions;
}

describe('The exact wrong text of a step note is marked', () => {
    it('the app names it: @ordered_quantity, in a step and in a check', () => {
        const notes = templateStepNotes(BODY);
        const reason = notes.find(n => n.content.startsWith('reason'));
        const picked = notes.find(n => n.content.startsWith('picked'));
        expect(reason).to.include({ message: 'No variable called ordered_quantity', part: '@ordered_quantity' });
        expect(picked).to.include({ message: 'No variable called ordered_quantity', part: '@ordered_quantity' });
    });

    it('the editor marks only that text, not the whole step', () => {
        const tc = editor();
        // (the app's notes arrive for the text the page asked about: none asked yet, so null)
        tc.stepNotesArrived({ text: null, notes: templateStepNotes(BODY) });
        const content = "reason:string | list:'ERROR' 'DIRTY' | if:@picked_quantity=@ordered_quantity 'OK'";
        expect(tc.validate(content)).to.include({ valid: false, error: 'No variable called ordered_quantity', errorPart: 'part', errorText: '@ordered_quantity' });
    });

    it('a whole word: @ordered_qty is not found in @ordered_qty2', () => {
        const tc = editor();
        expect(tc.wholeWordAt('x | if:@ordered_qty2=@ordered_qty', '@ordered_qty')).to.equal('x | if:@ordered_qty2='.length);
        expect(tc.wholeWordAt('x | if:@ordered_qty2', '@ordered_qty')).to.equal(-1);
    });
});
