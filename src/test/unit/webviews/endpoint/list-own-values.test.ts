// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * After `| list:` the editor offers the list's own values first, then the tables (dobermann#30, James 2026-12-01:
 * "show directly into the list of values"): picking it writes `'EA' 'CS' 'BOX'` to type over, Tab to the next.
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';

const SRC = path.join(__dirname, '../../../../../src/webviews');

function load(tables: unknown[]) {
    const dom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
    const win = dom.window as unknown as Window & Record<string, any>;
    win.monaco = { languages: { CompletionItemKind: { Snippet: 27, Module: 8, Field: 4, Text: 18, Function: 1 }, CompletionItemInsertTextRule: { InsertAsSnippet: 4 } } };
    win.dbmnLookupTables = tables;
    dom.window.eval(fs.readFileSync(path.join(SRC, 'shared/template-rules.js'), 'utf8'));
    dom.window.eval(fs.readFileSync(path.join(SRC, 'endpoint/modules/template-completions.js'), 'utf8'));
    return win.TemplateCompletions.listSuggestions as (type: string, typed: string, range: unknown) => Array<{ label: string; insertText: string; insertTextRules?: number }>;
}

describe('list: offers its own values (#30)', () => {
    it('first, as a snippet, then the tables', () => {
        const suggest = load([{ name: 'uom', columns: ['wms', 'tms'], samples: {} }]);
        const items = suggest('list', ' ', {});
        expect(items[0].label).to.equal("'…' Type the values");
        expect(items[0].insertText).to.equal("'${1:EA}' '${2:CS}' '${3:BOX}'");
        expect(items[0].insertTextRules).to.equal(4);
        expect(items[1].label).to.equal('uom');
    });

    it('with no tables yet too; never after lookup:, which needs a table', () => {
        expect(load([])('list', ' ', {})[0].label).to.equal("'…' Type the values");
        expect(load([{ name: 'uom', columns: ['wms'], samples: {} }])('lookup', ' ', {}).map(i => i.label)).to.deep.equal(['uom']);
    });
});
