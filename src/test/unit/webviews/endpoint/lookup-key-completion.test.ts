// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A lookup written for you: its keys from the template's own fields, the column it sends, and the right way round
 * when the field was typed first (James, 2026-12-24: "auto-complete needs to help a lot here").
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';

const SRC = path.join(__dirname, '../../../../../src/webviews');
interface Item { label: string; insertText: string; filterText: string; range: { startColumn: number; endColumn: number } }

function load(): (typed: string, body?: string) => Item[] | null {
    const dom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
    const win = dom.window as unknown as Window & Record<string, any>;
    win.monaco = { languages: { CompletionItemKind: {}, CompletionItemInsertTextRule: {} } };
    win.dbmnLookupTables = [
        { name: 'shipcodes', columns: ['order_type', 'store_code', 'ship_code'], samples: {} },
        { name: 'uom', columns: ['tms', 'wms'], samples: {} },
        { name: 'old', columns: ['store code', 'dock'], samples: {} }
    ];
    dom.window.eval(fs.readFileSync(path.join(SRC, 'shared/template-rules.js'), 'utf8'));
    dom.window.eval(fs.readFileSync(path.join(SRC, 'endpoint/modules/template-completions.js'), 'utf8'));
    const T = win.TemplateCompletions;
    const BODY = '{"orderType": "{{orderType:string | list:shipcodes order_type}}", "else": "{{else:string | list:shipcodes store_code}}", "ship": "{{ship:string}}"}';
    return (typed, body = BODY) => {
        const at = T.lookupTyped(typed);
        return at && T.lookupSuggestions(at, T.templateFields(body), typed.split('|')[0].split(':')[0].trim(), { lineNumber: 1, column: typed.length + 1 });
    };
}

describe('A lookup is written for you', () => {
    const offer = load();
    const labels = (typed: string, body?: string) => (offer(typed, body) || []).map(i => i.label);

    it('the whole lookup first, from the fields that fit: by the column their own list is on, or by name', () => {
        expect(labels('ship:string | lookup:shipcodes ')).to.deep.equal([
            'order_type=@orderType store_code=@else ship_code',
            'order_type=@orderType', 'store_code=@else', 'order_type=', 'store_code=', 'ship_code='
        ]);
    });
    it('after a key: the rest of it, the next key, and the columns it can send', () => {
        expect(labels('ship:string | lookup:shipcodes order_type=@orderType ')).to.deep.equal([
            'store_code=@else ship_code', 'store_code=@else', 'ship_code', 'store_code=', 'ship_code='
        ]);
        expect(labels('ship:string | lookup:shipcodes order_type=@orderType store_code=@else ')).to.deep.equal(['ship_code']);
    });
    it('after column=: the fields, the one that fits first, its @ typed or not', () => {
        expect(labels('ship:string | lookup:shipcodes store_code=')).to.deep.equal(['@else', '@orderType', '@', "'…'"]);
        const at = offer('ship:string | lookup:shipcodes store_code=@el')!;
        expect(at[0]).to.include({ label: '@else', insertText: '@else ', filterText: '@else' });
        expect(at[0].range.endColumn - at[0].range.startColumn).to.equal(3);
        expect(offer('ship:string | lookup:shipcodes store_code=')![0].filterText).to.equal('else');
    });
    it('a field typed first is turned round, over what was typed', () => {
        const typed = 'ship:string | lookup:shipcodes @orderType=';
        const at = offer(typed)!;
        expect(at.map(i => i.label)).to.deep.equal(['order_type=@orderType', 'store_code=@orderType', 'ship_code=@orderType']);
        expect(typed.slice(at[0].range.startColumn - 1)).to.equal('@orderType=');
        expect(at[0].filterText).to.equal('@orderType=');
        expect(labels('ship:string | lookup:shipcodes @el')[0]).to.equal('store_code=@else');
    });
    it('a swap of its own value: @ first', () => {
        expect(labels('uom:string | lookup:uom ', '{"uom": "{{uom:string}}"}')).to.deep.equal(['tms=', 'wms=']);
        expect(labels('uom:string | lookup:uom tms=', '{"uom": "{{uom:string}}"}')).to.deep.equal(['@', "'…'"]);
        expect(labels('uom:string | lookup:uom tms=@ ', '{"uom": "{{uom:string}}"}')).to.deep.equal(['wms']);
        expect(labels('uom:string | lookup:uom tms ', '{"uom": "{{uom:string}}"}')).to.deep.equal(['wms']);
    });
    it('finished: nothing more of the lookup; a column with a space goes in quotes', () => {
        expect(offer('ship:string | lookup:shipcodes order_type=@orderType ship_code ')).to.equal(null);
        expect(offer('uom:string | lookup:uom tms wms ')).to.equal(null);
        expect(offer('ship:string | lookup:ship')).to.equal(null);
        expect(labels('ship:string | lookup:old ', '{}')).to.deep.equal(['"store code"=', 'dock=']);
        expect(labels('ship:string | lookup:old "store code"=@orderType ')).to.deep.equal(['dock']);
    });
});
