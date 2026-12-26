// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The Console's Copy and Export (an icon that acts at once, an arrow for the other formats) and Open input in Run, a
 * batch's own footer button, which says it makes new JSON and never calls itself a re-run. The page's real markup.
 */
import { expect } from 'chai';
import * as fs from 'fs';
import { JSDOM } from 'jsdom';
import * as path from 'path';

const CONSOLE = path.resolve(__dirname, '../../../../../src/webviews/console');
const SOURCE = fs.readFileSync(path.join(CONSOLE, 'modules/console-actions.js'), 'utf8');
const MARKUP = new JSDOM(fs.readFileSync(path.join(CONSOLE, 'console.html'), 'utf8')).window.document;
type Shown = { id: string; label: string; disabled: boolean; detail?: string };

function page(batchId = 'B1', method = 'POST') {
    const html = MARKUP.querySelector('.toolbar-actions')!.outerHTML + MARKUP.querySelector('#console-action-buttons')!.outerHTML;
    const win = new JSDOM(`<!DOCTYPE html><body>${html}</body>`, { runScripts: 'outside-only' }).window as unknown as Record<string, unknown> & { eval(s: string): void };
    const doc = win.document as Document;
    const posted: unknown[] = [], pressed: string[] = [], menus: { items: Shown[]; pick(id: string): void }[] = [];
    doc.querySelectorAll<HTMLButtonElement>('.export-option').forEach(o => o.addEventListener('click', () => pressed.push(`${o.closest('.export-dropdown')!.id} ${o.dataset.format}${o.dataset.excelSafe ? ' excel' : ''}`)));
    Object.assign(win, {
        currentBatchId: batchId, currentRequestMethod: method, vscode: { postMessage: (m: unknown) => posted.push(m) },
        DbmnContextMenu: { show: (_: Element, items: Shown[], pick: (id: string) => void) => menus.push({ items, pick }) }
    });
    win.eval(SOURCE);
    doc.dispatchEvent(new (win.Event as typeof Event)('DOMContentLoaded'));
    return { button: (id: string) => doc.getElementById(id) as HTMLButtonElement, option: (q: string) => doc.querySelector(q) as HTMLButtonElement, posted, pressed, menus };
}

describe('Console: Copy and Export beside the search', () => {
    it('each icon acts at once, with no menu', () => {
        const p = page();
        p.button('copy-btn').click();
        p.button('export-btn').click();
        expect(p.pressed).to.deep.equal(['copy-dropdown html', 'export-dropdown csv']);
        expect(p.menus).to.deep.equal([]);
    });
    it('each arrow lists every format, and a choice does it', () => {
        const p = page();
        p.button('copy-more-btn').click();
        p.button('export-more-btn').click();
        expect(p.menus.map(m => m.items.map(i => i.label))).to.deep.equal([
            ['Copy', 'Copy for Excel', 'Copy as CSV', 'Copy as CSV (Excel)', 'Copy as Markdown'],
            ['Export CSV', 'Export CSV (Excel)', 'Export Excel']
        ]);
        p.menus[0].pick('copy-tsv-x');
        p.menus[1].pick('export-excel');
        expect(p.pressed).to.deep.equal(['copy-dropdown tsv excel', 'export-dropdown excel']);
    });
    it('too many rows for Copy: its icon opens the formats instead, with why', () => {
        const p = page();
        const standard = p.option('#copy-dropdown [data-format="html"]');
        standard.disabled = true;
        standard.title = 'Limit: 1,000 rows (current: 2,000)';
        p.button('copy-btn').click();
        expect(p.pressed).to.deep.equal([]);
        expect(p.menus[0].items[0]).to.include({ label: 'Copy', disabled: true, detail: 'Limit: 1,000 rows (current: 2,000)' });
    });
});

describe('Console footer: Open input in Run', () => {
    it('a batch has it, and it asks the host for this run\'s input', () => {
        const p = page();
        const button = p.button('open-input-btn');
        expect(button.classList.contains('hidden')).to.equal(false);
        expect(button.title).to.match(/new JSON/);
        expect(`${button.textContent} ${button.title}`).to.not.match(/again|re-?run/i);
        button.click();
        expect(p.posted).to.deep.equal([{ type: 'console.openInput' }]);
    });
    it('not a single request, nor a query', () => {
        expect(page('').button('open-input-btn').classList.contains('hidden')).to.equal(true);
        expect(page('B1', 'SQL').button('open-input-btn').classList.contains('hidden')).to.equal(true);
    });
});
