// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The ¶ toggle beside a search box (#30): as tall as the box it sits beside, just right of it, so the row keeps the
 * box's height (the tester's round, 2026-12-01: a 34px button beside a 29px box made the line taller). A table's own
 * search line (dbmn-table specialToggle) and the Console's find box. The Hub's lists have no ¶ (James, 2026-12-01):
 * their box keeps the whole row.
 *
 *   npm run test:e2e:webview      (no backend needed)
 */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = rel => readFileSync(join(ROOT, 'src/webviews', rel), 'utf8');
const THEME = ':root{--vscode-foreground:#ccc;--vscode-descriptionForeground:#8a8a8a;--vscode-editor-background:#1e1e1e;--vscode-input-background:#3c3c3c;--vscode-input-border:#555;--vscode-focusBorder:#007fd4;--vscode-editor-font-family:monospace} body{background:#1e1e1e;color:#ccc}';
const CSS = ['atomic', 'core', 'buttons', 'modals', 'tables', 'search', 'hub', 'console', 'dbmn-table'].map(n => read(`shared/${n}.css`)).join('\n');
const page = () => `<!doctype html><html><head><style>${THEME}\n${CSS}\nbody{margin:0;padding:24px;font:13px sans-serif;width:360px}</style>
${['icons', 'search-matcher', 'search-words', 'value-formatter', 'dbmn-modal', 'dbmn-clipboard', 'cell-detail', 'virtual-window', 'dbmn-context-menu',
    'column-drag', 'column-head', 'dbmn-table'].map(n => `<script>${read(`shared/${n}.js`)}</script>`).join('')}</head><body>
<section class="hub-section is-visible"><header class="catalogue-header"><div class="catalogue-filters-row" id="hubRow">
  <div class="catalogue-search">
    <svg class="catalogue-search-icon" width="14" height="14" viewBox="0 0 24 24"></svg>
    <textarea id="catalogueSearch" class="search-box-input" rows="1" placeholder="Search"></textarea>
    <button type="button" class="search-box-builder" aria-label="Build a search"><span class="icon" data-icon="text-search"></span></button>
  </div>
</div></header></section>
<div id="consoleRow" class="report-toolbar dbmn-toolbar"><div class="search-container"><div class="search-input-wrapper">
  <div id="search-input-mirror" class="search-input-mirror"></div>
  <input type="text" id="search-input" class="search-input" placeholder="Search rows" />
</div></div></div>
<dbmn-table id="tbl" searchable></dbmn-table>
<script>
  window.SearchWords.attach({ input: document.getElementById('catalogueSearch'), fields: () => ({ headings: [], hidden: [] }), onText() {} });
  const t = document.getElementById('tbl');
  t.columns = [{ id: 'a', name: 'a' }];
  t.rows = [{ a: 'x' }];
  // (the Console puts its table's toggle left of its own find box, where Query has it: console-page.js)
  const other = document.createElement('dbmn-table');
  document.body.appendChild(other);
  document.querySelector('#consoleRow .search-container').before(other.specialToggle);
</script></body></html>`;

const rect = (p, sel) => p.locator(sel).first().evaluate(e => { const r = e.getBoundingClientRect(); return { top: Math.round(r.top), height: Math.round(r.height), left: Math.round(r.left), right: Math.round(r.right) }; });

test('the ¶ beside a search box: a table\'s own just right of it, as tall; the Console\'s left of its box, as Query\'s', async ({ page: p }) => {
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.setContent(page());
    // (the Hub: nothing beside its box)
    expect(await p.locator('#hubRow > *').count()).toBe(1);
    // (the Console's: left of its box, the toggles' own square, level with the box, as Query's; James, 2026-12-17,
    // "They should be in the same spot and look the same")
    {
        const b = await rect(p, '#search-input');
        const t = await rect(p, '#consoleRow > .dbmn-table-special');
        expect(t.height, 'the Console\'s ¶: a toggle\'s height').toBe(34);
        expect(t.right - t.left, 'the Console\'s ¶: square').toBe(34);
        expect(Math.abs((t.top + t.height / 2) - (b.top + b.height / 2)), 'level with the box').toBeLessThanOrEqual(1);
        expect(b.left - t.right, 'just left of the box').toBeGreaterThanOrEqual(0);
        expect(b.left - t.right, 'just left of the box').toBeLessThanOrEqual(16);
    }
    for (const [box, toggle, row] of [
        ['#tbl .search-input', '#tbl .dbmn-table-special', '#tbl .dbmn-table-tools']
    ]) {
        const b = await rect(p, box);
        const t = await rect(p, toggle);
        const r = await rect(p, row);
        expect(t.height, `${toggle} beside ${box}`).toBe(b.height);
        expect(t.top, `${toggle}: level with the box`).toBe(b.top);
        // (the ¶ makes the line no taller than the box: the line is the box and the search line's own 6px above and
        // below, the design system's .dbmn-toolbar, as every screen's: James, 2026-12-21, "Same CSS everywhere")
        expect(r.height, `${row} keeps the box's height, with the line's own 6px above and below`).toBe(b.height + 12);
        expect(t.left - b.right, `${toggle}: just right of the box`).toBeLessThanOrEqual(8);
    }
    expect(errors).toEqual([]);
});
