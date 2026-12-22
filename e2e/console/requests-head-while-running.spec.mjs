/**
 * The Requests table's headings while a batch runs (2026-11-26). Live counts come in up to four times a second; each one
 * drew the whole heading row again, so a click on the Status filter (or a sort, or a drag) whose press and release
 * straddled a redraw landed on two different buttons and was lost. On a loaded machine cancel.spec's Status read never
 * opened the menu in 30 s. Counts now redraw the headings only when what they show changed (the statuses, a filter
 * on or off) or the menu is open, so the open menu still shows the new counts.
 *
 * Back on 2026-12-08 (cancel.spec red 7 runs in 9): in a real run the statuses come and go (Running 4, then Pending 8, as
 * the threads finish and the next chunk is prepared), and every change's first page drew the headings too. The table now
 * keeps its heading row whenever it would be drawn the same (only a count's words changed, at most): the same buttons,
 * whatever the run sends.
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
    // The run going on, as a real one: every 100 ms the counts, the statuses coming and going (Running while the threads
    // send, Pending while the next chunk waits), and the host saying the rows changed (the table asks for its first page)
    await page.evaluate(() => {
        let n = 6;
        window.__counting = setInterval(() => {
            n += 1;
            const counts = n % 2 ? { completed: n, running: 4 } : { completed: n, pending: 8 };
            window.postMessage({ type: 'console.requests.counts', total: n + 4, counts }, '*');
            if (n % 3 === 0) window.postMessage({ type: 'console.requests.changed', total: n + 4, counts }, '*');
        }, 100);
    });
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

test('a batch running: the heading row and its Status button stay the same elements, whatever the run sends', async ({ page }) => {
    await runningRequests(page);
    const mark = () => page.evaluate(() => {
        const th = document.querySelector('#requests-table thead th[data-col="status"]');
        const button = th && th.querySelector('.dbmn-head-btn');
        return { th: th && th.__mark, button: button && button.__mark };
    });
    await page.evaluate(() => {
        const th = document.querySelector('#requests-table thead th[data-col="status"]');
        th.__mark = 'first';
        th.querySelector('.dbmn-head-btn').__mark = 'first';
    });
    await page.waitForTimeout(1500);   // fifteen counts, statuses in and out, five changes
    expect(await mark(), 'the same heading and the same button').toEqual({ th: 'first', button: 'first' });
    // A filter put on is something the heading shows: drawn again then (its arrow says so, and Clear appears)
    await page.evaluate(() => clearInterval(window.__counting));
    await page.locator('#requests-table thead th[data-col="status"] .dbmn-head-btn').click();
    await page.locator('.dbmn-filter-menu .dbmn-filter-line', { hasText: 'Completed' }).locator('.dbmn-filter-only input').click();
    await page.keyboard.press('Escape');
    await expect(page.locator('#requests-table thead th[data-col="status"] .dbmn-head-funnel')).toBeVisible();
    expect((await mark()).button, 'a new button for the new look').toBeUndefined();
});
