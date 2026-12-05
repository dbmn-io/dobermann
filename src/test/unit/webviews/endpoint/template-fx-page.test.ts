// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { expect } from 'chai';
import { JSDOM } from 'jsdom';
import * as fs from 'fs';
import * as path from 'path';

/**
 * fx in the Request Body (dobermann#30, the agreed mock-up, James 2026-12-02): which lines get the fx button in the
 * editor's margin, and which are filled (the variable has a formula). Loads the REAL template-rules.js and template-fx.js.
 */
const WEBVIEWS = path.resolve(__dirname, '../../../../../src/webviews');

describe('Template editor: fx beside each variable (#30)', () => {
    const dom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
    dom.window.eval(fs.readFileSync(path.join(WEBVIEWS, 'shared/template-rules.js'), 'utf8'));
    dom.window.eval(fs.readFileSync(path.join(WEBVIEWS, 'endpoint/modules/template-fx.js'), 'utf8'));
    const fx = (dom.window as unknown as { TemplateFx: { placeholders(text: string): Array<{ name: string; on: boolean; chain: string }> } }).TemplateFx;

    it('a variable with a formula is filled, one without is quiet; ENV, A8 and calculated values get none', () => {
        const body = `{"sku": "{{sku}}", "uom": "{{uom:string | list:'EA' 'CH'}}", "alt": "{{AltUom:string | list:uom wms}}",
            "org": "{{ENV:org}}", "id": "{{A8:UUID}}", "total": "{{FX:total | @a | add:@b}}"}`;
        expect(fx.placeholders(body).map(p => [p.name, p.on, p.chain])).to.deep.equal([
            ['sku', false, ''], ['uom', true, "list:'EA' 'CH'"], ['AltUom', true, 'list:uom wms']
        ]);
    });
});
