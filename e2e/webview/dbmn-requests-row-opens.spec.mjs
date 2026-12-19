/**
 * The Requests table (shared/dbmn-requests.js, the Console's Requests tab and Run Batch's Review): a click anywhere on
 * a request's row opens the one transaction window. It used to depend on the cell: Request, Response and Input rows
 * each opened just that piece in the cell window (another look, another JSON colouring), any other cell the
 * transaction, with nothing saying which. Now every cell says "Open transaction" and has the pointer; a Request,
 * Response or Input rows cell opens the same window with that pane marked. A Planned row opens nothing.
 * The module from src/, a fake host; no web app, no backend.
 *
 *   npx playwright test --config e2e/webview/playwright.config.mjs e2e/webview/dbmn-requests-row-opens.spec.mjs --output .dev-local/playwright-requests-row-opens
 */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = rel => readFileSync(join(ROOT, 'src/webviews', rel), 'utf8');
const STYLES = ['shared/atomic.css', 'shared/core.css', 'shared/tables.css', 'shared/console.css', 'shared/search.css', 'shared/modals.css', 'shared/column-head.css',
    'shared/column-drag.css', 'shared/dbmn-table.css', 'shared/transaction-card.css', 'shared/buttons.css'];
const SCRIPTS = ['shared/icons.js', 'shared/search-matcher.js', 'shared/value-formatter.js', 'shared/dbmn-modal.js', 'shared/dbmn-clipboard.js', 'shared/cell-detail.js',
    'shared/virtual-window.js', 'shared/dbmn-context-menu.js', 'shared/column-drag.js', 'shared/column-head.js', 'shared/dbmn-table.js', 'shared/dbmn-transaction.js', 'shared/dbmn-requests.js'];

const html = () => `<!doctype html><html><head>
<style>:root{--dbmn-foreground:#ccc;--dbmn-editor-background:#1e1e1e;--dbmn-panel-border:#444;--dbmn-focusBorder:#3794ff}
${STYLES.map(read).join('\n')}
body{margin:0;padding:16px;width:1300px;background:#1e1e1e;color:#ccc;font:13px sans-serif} #box{height:420px;display:flex;flex-direction:column}</style>
${SCRIPTS.map(rel => `<script>${read(rel)}</script>`).join('\n')}</head><body>
<div id="box"></div>
<script>
  const items = n => [{ sku: 'SKU-' + n, uom: 'EA' }, { sku: 'SKU-' + n + 'b', uom: 'CS' }];
  const row = n => ({ id: 'rq-' + n, n, status: 'completed', http: 200, httpText: 'OK', timeMs: 40 + n, sent: '2026-12-11T01:00:0' + n + 'Z',
      rowStart: n * 2 - 1, rowEnd: n * 2, method: 'POST', url: 'http://127.0.0.1/inventory', query: {}, requestHeaders: [], responseHeaders: [],
      request: { preview: JSON.stringify(items(n)), items: 2 }, response: { preview: '{"ok":true}', items: null, contentType: 'application/json' },
      reason: null, reprocessCount: 0, hasLogs: false });
  const rows = [1, 2, 3].map(row);
  const reply = message => setTimeout(() => window.postMessage(message, '*'), 0);
  window.asked = [];
  window.requests = window.DbmnRequests.mount(document.getElementById('box'), {
      label: 'Requests',
      post: m => {
          window.asked.push(m.type);
          if (m.type === 'console.requests.page') reply({ type: 'console.requests.rows', seq: m.seq, rows: rows.slice(m.offset, m.offset + m.limit), total: rows.length, of: rows.length });
          else if (m.type === 'console.requests.counts') reply({ type: 'console.requests.counts', total: rows.length, counts: { completed: rows.length } });
          else if (m.type === 'console.requests.detail') {
              const n = Number(String(m.id).slice(3));
              reply({ type: 'console.requests.detail', seq: m.seq, detail: { requestBody: JSON.stringify(items(n)), responseBody: '{"ok":true}', requestHeaders: [], responseHeaders: [],
                  input: { columns: ['sku', 'uom'], rows: items(n).map(i => [i.sku, i.uom]) } } });
          }
      }
  });
  window.requests.shown(true);
</script></body></html>`;

const cell = (p, n, col) => p.locator('#box .dbmn-table-body > tr:not(.dbmn-table-spacer)').nth(n - 1).locator(`td[data-col="${col}"]`);
const tx = p => p.locator('dbmn-transaction[window]');
const marked = p => tx(p).locator('.dbmn-tx-pane.is-marked').evaluateAll(list => list.map(el => el.dataset.part));

test('every cell of a request\'s row says "Open transaction" and has the pointer; none is the table\'s own click-to-see-it-all', async ({ page: p }) => {
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.setContent(html());
    await expect(cell(p, 1, 'n')).toHaveText('001');
    for (const col of ['n', 'status', 'http', 'timeMs', 'sent', 'rowStart', 'request', 'response']) {
        await expect(cell(p, 2, col), col).toHaveAttribute('title', 'Open transaction');
        expect(await cell(p, 2, col).evaluate(td => getComputedStyle(td).cursor), col).toBe('pointer');
    }
    await expect(p.locator('#box td.cell-expandable')).toHaveCount(0);
    expect(errors).toEqual([]);
});

test('a click on any cell opens the one transaction window: Request, Response and Input rows mark their pane, another cell none; never the cell window', async ({ page: p }) => {
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.setContent(html());
    await expect(cell(p, 1, 'n')).toHaveText('001');
    for (const [col, pane] of [['http', null], ['request', 'request'], ['response', 'response'], ['rowStart', 'input'], ['status', null]]) {
        await cell(p, 2, col).click();
        await expect(tx(p).locator('.dbmn-tx-title'), col).toHaveText(/#002$/);
        // (its bodies are in: the three panes, as from any cell)
        await expect(tx(p).locator('.dbmn-tx-pane[data-part="response"]'), col).toContainText('ok');
        await expect(tx(p).locator('.dbmn-tx-pane[data-part="request"]'), col).toContainText('SKU-2');
        await expect(tx(p).locator('.dbmn-tx-pane[data-part="input"]'), col).toContainText('SKU-2b');
        expect(await marked(p), col).toEqual(pane ? [pane] : []);
        await expect(p.locator('.cell-detail'), col).toHaveCount(0);
        await p.keyboard.press('Escape');
        await expect(tx(p)).toHaveCount(0);
    }
    // The mark is the cell's, not the window's: the next request by ↓ has none
    await cell(p, 1, 'request').click();
    await expect(tx(p).locator('.dbmn-tx-pane[data-part="response"]')).toContainText('ok');
    expect(await marked(p)).toEqual(['request']);
    await tx(p).locator('.dbmn-tx-title').click();
    await p.keyboard.press('ArrowDown');
    await expect(tx(p).locator('.dbmn-tx-title')).toHaveText(/#002$/);
    await expect(tx(p).locator('.dbmn-tx-pane[data-part="response"]')).toContainText('ok');
    expect(await marked(p)).toEqual([]);
    expect(errors).toEqual([]);
});
