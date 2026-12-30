/**
 * Arriving at Run file's Review opens the first request in the transaction window (James, 2026-12-30): once each time
 * Review is come to; not when a setting there rebuilds the requests, and not on the way through from Validate's Execute.
 * review-requests.js and the shared Requests table from src/, a fake host; no web app, no backend.
 *
 *   npx playwright test --config e2e/webview/playwright.config.mjs e2e/webview/review-opens-first.spec.mjs
 */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = rel => readFileSync(join(ROOT, 'src/webviews', rel), 'utf8');
const STYLES = ['atomic', 'core', 'tables', 'console', 'search', 'modals', 'column-head', 'column-drag', 'dbmn-table', 'transaction-card', 'buttons'];
const SCRIPTS = ['icons', 'search-matcher', 'value-formatter', 'dbmn-modal', 'dbmn-clipboard', 'cell-detail', 'virtual-window', 'dbmn-context-menu', 'column-drag', 'column-head',
    'dbmn-table', 'base64-view', 'dbmn-transaction', 'dbmn-requests'].map(n => `shared/${n}.js`).concat('run-batch/review-requests.js');

const html = () => `<!doctype html><html><head>
<style>:root{--dbmn-foreground:#ccc;--dbmn-editor-background:#1e1e1e;--dbmn-panel-border:#444;--dbmn-focusBorder:#3794ff}
${STYLES.map(n => read(`shared/${n}.css`)).join('\n')}
body{margin:0;padding:16px;width:1300px;background:#1e1e1e;color:#ccc;font:13px sans-serif} .review-requests{height:420px;display:flex;flex-direction:column}</style></head><body>
<div id="csvJsonPreviewStep"><div class="review-requests"><span id="requestPreviewTitle"></span></div></div>
<script>
  const body = n => JSON.stringify({ messages: [{ data: btoa(JSON.stringify({ OrderId: 'PRE-' + n })) }] });
  const row = n => ({ id: 'plan-' + n, n, status: 'ready', http: null, timeMs: null, sent: null, rowStart: n, rowEnd: n, method: 'POST', url: '/topics/orders', query: {},
      requestHeaders: [], responseHeaders: [], request: { preview: body(n), items: 1 }, response: null, reason: null, reprocessCount: 0, hasLogs: false });
  const rows = [1, 2, 3].map(row);
  const reply = message => setTimeout(() => window.postMessage(message, '*'), window.slow || 0);
  window.vscode = { postMessage: m => {
      if (m.type === 'console.requests.page') reply({ type: 'console.requests.rows', seq: m.seq, rows: rows.slice(m.offset, m.offset + m.limit), total: 3, of: 3 });
      else if (m.type === 'console.requests.counts') reply({ type: 'console.requests.counts', total: 3, counts: { ready: 3 } });
      else if (m.type === 'console.requests.detail') { const n = Number(m.id.slice(5));
          reply({ type: 'console.requests.detail', seq: m.seq, detail: { requestBody: body(n), responseBody: null, requestHeaders: [], responseHeaders: [], input: { columns: ['OrderId'], rows: [['PRE-' + n]] } } }); }
  } };
</script>
${SCRIPTS.map(rel => `<script>${read(rel)}</script>`).join('\n')}</body></html>`;

const tx = p => p.locator('dbmn-transaction[window]');
const settle = p => p.waitForTimeout(400);

test('Review opens on its first request, Decoded one click away; a rebuild leaves it closed; coming back opens it again', async ({ page: p }) => {
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.setContent(html());
    await p.evaluate(() => { ReviewRequests.onStep(3); ReviewRequests.onStep(4); ReviewRequests.drawn(); });
    await expect(tx(p).locator('.dbmn-tx-title')).toHaveText('Request #001');
    await tx(p).locator('[data-encoding="decoded"]').click();
    await expect(tx(p).locator('.dbmn-tx-pane[data-part="request"] pre')).toContainText('"OrderId": "PRE-1"');
    await p.screenshot({ path: 'test-results/review-first.png' });
    await p.keyboard.press('ArrowDown');
    await expect(tx(p).locator('.dbmn-tx-pane[data-part="request"] pre')).toContainText('"OrderId": "PRE-2"');
    await p.keyboard.press('Escape');
    await expect(tx(p)).toHaveCount(0);
    // Rows per request changed: the plan is drawn again, nothing opens
    await p.evaluate(() => ReviewRequests.drawn());
    await settle(p);
    await expect(tx(p)).toHaveCount(0);
    // Back to Validate, and on to Review again
    await p.evaluate(() => { ReviewRequests.onStep(3); ReviewRequests.onStep(4); ReviewRequests.drawn(); });
    await expect(tx(p)).toHaveCount(1);
    expect(errors).toEqual([]);
});

test('Validate\'s Execute passes through Review without it, and so does leaving before the request has come', async ({ page: p }) => {
    await p.setContent(html());
    await p.evaluate(() => { ReviewRequests.onStep(3); ReviewRequests.onStep(4); ReviewRequests.drawn({ running: true }); });
    await settle(p);
    await expect(tx(p)).toHaveCount(0);
    await p.evaluate(() => { window.slow = 150; ReviewRequests.onStep(3); ReviewRequests.onStep(4); ReviewRequests.drawn(); ReviewRequests.onStep(3); });
    await settle(p);
    await expect(tx(p)).toHaveCount(0);
});
