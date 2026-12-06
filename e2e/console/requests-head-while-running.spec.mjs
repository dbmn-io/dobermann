/**
 * The Requests table's headings while a batch runs (2026-11-26). Live counts come in up to four times a second; each one
 * drew the whole heading row again, so a click on the Status filter (or a sort, or a drag) whose press and release
 * straddled a redraw landed on two different buttons and was lost. On a loaded machine cancel.spec's Status read never
 * opened the menu in 30 s. Counts now redraw the headings only when what they show changed (the statuses, a filter
 * on or off) or the menu is open, so the open menu still shows the new counts.
 *
 *   npx playwright test --config e2e/console/playwright.config.mjs e2e/console/requests-head-while-running.spec.mjs
 */
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, consolePage, envelope, requestsArrived } from './console-page.mjs';

const BATCH = 'batch-head';
const done = i => ({ httpStatus: 201, status: 'completed', data: { ok: 1 }, headers: {},
    metadata: { executionId: `m-${i}`, status: 'completed', memberIndex: i, timestamp: '2026-11-26T03:00:00Z', responseTime: 30 } });

async function runningRequests(page) {
    const file = join(ROOT, '.dev-local/console-harness-head-while-running.html');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, consolePage({ reportType: 'batch', batchId: BATCH, executionId: BATCH, statusDisplay: '🔄 Running', styles: true }));
    await page.goto(pathToFileURL(file).href);
    await page.waitForFunction(() => !!window.dynamicReportManager);
    await page.evaluate(m => window.postMessage(m, '*'), envelope('console.table_data_response', {
        rawData: { responses: Array.from({ length: 6 }, (_, i) => done(i + 1)), metadata: { executionId: BATCH, batchId: BATCH }, availablePaths: [], logContent: [], requestHeaders: {}, requestQueryParams: {} } }));
    await requestsArrived(page);
    await page.locator('.tab-item[data-tab="requests"]').click();
    await expect(page.locator('#requests-table .dbmn-table-body > tr:not(.dbmn-table-spacer)')).toHaveCount(6);
    // The run going on: the host's counts every 100 ms, the completed count rising
    await page.evaluate(() => {
        document.querySelector('#requests-table thead th[data-col="status"]').__before = true;
        let n = 6;
        window.__counting = setInterval(() => { n += 1; window.postMessage({ type: 'console.requests.counts', total: n + 4, counts: { completed: n, running: 4 } }, '*'); }, 100);
    });
    // (the first counts bring a status the heading didn't have, Running: it is rightly drawn again, once. The tests
    //  start after that, on counts that only raise a number)
    await expect.poll(() => page.evaluate(() => document.querySelector('#requests-table thead th[data-col="status"]').__before ?? 'drawn again')).toBe('drawn again');
}

test('a batch running: a press and release on the Status filter opens it, however the counts come in', async ({ page }) => {
    await runningRequests(page);
    const button = page.locator('#requests-table thead th[data-col="status"] .dbmn-head-btn');
    // A person's click takes a moment between press and release
    const box = await button.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(250);
    await page.mouse.up();
    await expect(page.locator('.dbmn-filter-menu'), 'the Status menu opened').toBeVisible({ timeout: 2_000 });
    // Open, it still follows the counts
    const completed = () => page.locator('.dbmn-filter-menu .dbmn-filter-line', { hasText: 'Completed' }).locator('.dbmn-filter-count').innerText();
    const before = Number(await completed());
    await expect.poll(async () => Number(await completed()), { timeout: 3_000 }).toBeGreaterThan(before);
    await page.evaluate(() => clearInterval(window.__counting));
});

test('a batch running: the heading row is not drawn again while the counts change nothing it shows', async ({ page }) => {
    await runningRequests(page);
    const th = () => page.evaluate(() => document.querySelector('#requests-table thead th[data-col="status"]'));
    await page.evaluate(() => { document.querySelector('#requests-table thead th[data-col="status"]').__mark = 'first'; });
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => document.querySelector('#requests-table thead th[data-col="status"]').__mark), 'the same heading').toBe('first');
    // A new status (an error, say) is something it shows: drawn again then
    await page.evaluate(() => { clearInterval(window.__counting); window.postMessage({ type: 'console.requests.counts', total: 20, counts: { completed: 15, running: 4, error: 1 } }, '*'); });
    await expect.poll(() => page.evaluate(() => document.querySelector('#requests-table thead th[data-col="status"]').__mark ?? 'new')).toBe('new');
    void th;
});
