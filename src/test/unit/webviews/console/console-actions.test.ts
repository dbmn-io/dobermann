// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/** The Console's Actions menu: Open input in Run is a batch's, says it makes new JSON, and never calls itself a re-run. */
import { expect } from 'chai';
import * as fs from 'fs';
import { JSDOM } from 'jsdom';
import * as path from 'path';

const SOURCE = fs.readFileSync(path.resolve(__dirname, '../../../../../src/webviews/console/modules/console-actions.js'), 'utf8');
type Item = { id: string; label: string; detail?: string; press(): void };

function menu(batchId: string, method: string, bar = 'none') {
    const page = `<div id="report-toolbar" style="display:${bar}"><button id="chain-btn"></button><button id="copy-btn" disabled></button></div><button id="console-actions-btn" class="hidden"></button>`;
    const win = new JSDOM(`<!DOCTYPE html><body>${page}</body>`, { runScripts: 'outside-only' }).window as unknown as Record<string, unknown> & { eval(s: string): void };
    const posted: unknown[] = [];
    Object.assign(win, { currentBatchId: batchId, currentRequestMethod: method, vscode: { postMessage: (m: unknown) => posted.push(m) } });
    win.eval(SOURCE);
    const doc = win.document as Document;
    doc.dispatchEvent(new (win.Event as typeof Event)('DOMContentLoaded'));
    return { shown: !doc.getElementById('console-actions-btn')!.classList.contains('hidden'), items: (win.ConsoleActions as { items(): Item[] }).items(), posted };
}

describe('Console Actions: Open input in Run', () => {
    it('a batch has it, and it asks the host for this run\'s input', () => {
        const { items, posted } = menu('B1', 'POST');
        const item = items.find(i => i.id === 'open-input')!;
        expect(item.label).to.equal('Open input in Run');
        expect(item.detail).to.match(/^New JSON/);
        expect(`${item.label} ${item.detail}`).to.not.match(/again|re-?run/i);
        item.press();
        expect(posted).to.deep.equal([{ type: 'console.openInput' }]);
    });
    it('a batch has the button on every tab; the rows\' own items only where the rows are', () => {
        const requests = menu('B1', 'POST');   // (Requests, where a batch opens: no toolbar)
        expect([requests.shown, requests.items.map(i => i.id)]).to.deep.equal([true, ['open-input']]);
        const completed = menu('B1', 'POST', 'flex');
        expect([completed.shown, completed.items.map(i => i.id).filter(Boolean)]).to.deep.equal([true, ['open-input', 'chain']]);
        expect(menu('', 'POST').shown).to.equal(false);
        expect(menu('B1', 'SQL').shown).to.equal(false);
        expect(menu('', 'POST', 'flex').shown).to.equal(true);
    });
    it('not a single request, nor a query', () => {
        expect(menu('', 'POST').items).to.deep.equal([]);
        expect(menu('B1', 'SQL').items).to.deep.equal([]);
    });
});
