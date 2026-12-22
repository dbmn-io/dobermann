/**
 * The REAL Console page: on a wide window the controls stay in the screen band and the table takes the window's
 * width (James, 2026-11-30: "the controls would stay restricted, but the tables would grow as wide as the monitor").
 * The Console had picked up the editors' band on its body (core.css body.editor-slide-in), which held the table in too.
 *
 *   npm run test:e2e:console      (no backend needed — the page is loaded from src/)
 */
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, consolePage, envelope } from './console-page.mjs';

test('at 2,500px: the run\'s line and the toolbar in the 1,280 band, the table the window\'s width', async ({ page }) => {
    await page.setViewportSize({ width: 2500, height: 800 });
    const file = join(ROOT, '.dev-local/console-harness-table-width.html');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, consolePage({ reportType: 'batch', batchId: 'b-wide', executionId: 'b-wide', statusDisplay: '✅ Completed', styles: true }));
    await page.goto(pathToFileURL(file).href);
    await page.waitForFunction(() => !!window.dynamicReportManager);
    const row = i => Object.fromEntries(Array.from({ length: 19 }, (_, k) => [`column${k}`, `value-${i}-${k}-padding-text`]));
    await page.evaluate(message => window.postMessage(message, '*'), envelope('console.table_data_response', {
        rawData: { responses: [], inputData: Array.from({ length: 30 }, (_, i) => row(i)), metadata: { executionId: 'b-wide', batchId: 'b-wide', totalRows: 30, rows: '30' }, availablePaths: [], logContent: [], requestHeaders: {}, requestQueryParams: {} }
    }));
    // (a batch with its input in and nothing answered opens on Requests; the person opens Input)
    await page.locator('.tab-item[data-tab="input"]').click();
    await expect(page.locator('#console-table .dbmn-table-body tr').first()).toBeVisible();
    const box = selector => page.locator(selector).evaluate(el => { const b = el.getBoundingClientRect(); return { left: Math.round(b.left), width: Math.round(b.width) }; });
    // The controls: in the band, centred
    // (centred is (2500 − 1280) / 2 = 610; read until the layout settles, and a pixel either side is still centred:
    // CI read 611 once in a while, a half pixel rounded up)
    for (const selector of ['#run-heading', '#report-toolbar']) {
        await expect.poll(async () => { const b = await box(selector); return b.width === 1280 && Math.abs(b.left - 610) <= 1; },
            { message: `${selector} in the 1,280 band, centred` }).toBe(true);
    }
    // The table: the window's width, less its own side margin
    const rows = await box('#console-table .dbmn-table-scroll');
    expect(rows.left).toBeLessThanOrEqual(20);
    expect(rows.width).toBeGreaterThanOrEqual(2460);
    // More of its columns in view than the band could hold
    const seen = await page.locator('#console-table thead th[data-col]').evaluateAll(ths => ths.filter(th => th.getBoundingClientRect().right <= window.innerWidth).length);
    expect(seen).toBeGreaterThan(10);
    // No line under the table now: its count is in the search line (#46, one search line on every tab)
    await expect(page.locator('.report-footer')).toBeHidden();
});
