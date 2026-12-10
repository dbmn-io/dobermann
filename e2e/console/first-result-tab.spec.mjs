/**
 * A batch's results and the tab the Console shows. A run's Console opens on Requests and stays there: it never
 * switches tab by itself (James, 2026-12-09: "When you run, the Console opens on Requests and stays there, for both
 * Run API and Run Batch"). A tab the person picks is kept the same way. And the Requests table, hidden while results
 * came in, is right the moment it is shown again; its count line never says more rows than it shows.
 *
 *   npx playwright test --config e2e/console/playwright.config.mjs e2e/console/first-result-tab.spec.mjs
 */
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, consolePage, envelope, requestsArrived } from './console-page.mjs';

const BATCH_ID = '2026-11-26T01-00-00_first';
const ROWS = 8;
const inputRow = i => ({ sku: `SKU-${i}`, description: i % 2 ? 'BOX, 12' : 'Plain', quantity: i });
const result = i => ({
    httpStatus: 201, httpStatusText: 'Created', duration: 30, headers: { 'content-type': 'application/json' },
    data: { created: 1, sku: `SKU-${i}` },
    metadata: { executionId: `exec_${i}`, sourceFile: `transaction-${i}-response.json`, status: 'completed', memberIndex: i, timestamp: '2026-11-26T01:00:00Z', responseTime: 30 },
    status: 'completed'
});

/** A running batch's Console, its input in and no result yet: it opens on Requests. */
async function runningBatch(page, executionStatus = 'RUNNING') {
    const file = join(ROOT, '.dev-local/console-harness-first-result-tab.html');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, consolePage({ reportType: 'batch', batchId: BATCH_ID, executionId: BATCH_ID, statusDisplay: '🔄 Running', executionStatus }));
    await page.goto(pathToFileURL(file).href);
    await page.waitForFunction(() => !!window.dynamicReportManager);
    await post(page, envelope('console.table_data_response', {
        rawData: { responses: [], inputData: Array.from({ length: ROWS }, (_, i) => inputRow(i + 1)), metadata: { executionId: BATCH_ID, batchId: BATCH_ID, totalRows: ROWS, rows: String(ROWS) }, availablePaths: [], logContent: [], requestHeaders: {}, requestQueryParams: {} }
    }));
    await expect(page.locator('.tab-item[data-tab="requests"]')).toHaveClass(/active/);
    // The Requests table's count line beside the rows it draws, at every change a person could see
    await page.evaluate(() => {
        window.__countOverRows = [];
        // (read when the browser paints: a mutation callback also runs between two writes of one update, which no
        // one sees; CI caught "8 rows" over 7 there once)
        const check = () => requestAnimationFrame(painted);
        const painted = () => {
            const panel = document.getElementById('requests-tab-content');
            const table = document.getElementById('requests-table');
            if (!panel || !table || panel.classList.contains('hidden')) return;
            const said = Number(((table.querySelector('.dbmn-table-count') || {}).textContent || '').replace(/[^\d]/g, '')) || 0;
            const drawn = table.querySelectorAll('.dbmn-table-body > tr:not(.dbmn-table-spacer)').length;
            // (the count a few frames ahead of its rows is how a slow machine draws one update, and no one sees it: CI
            // had "8 rows" over 7 for about five frames. A count that STAYS ahead is the fault: over a second)
            if (said <= drawn) { aheadSince = 0; return; }
            if (!aheadSince) { aheadSince = performance.now(); return; }
            if (performance.now() - aheadSince > 1000 && !window.__countOverRows.length) window.__countOverRows.push(`"${said} rows" over ${drawn} for over a second`);
        };
        let aheadSince = 0;
        // (a count left ahead with nothing more changing is still seen)
        setInterval(painted, 250);
        new MutationObserver(check).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class'] });
    });
}

const post = (page, m) => page.evaluate(message => window.postMessage(message, '*'), m);
/** Results landing, as the engine sends them; the host's word that the stored run has them. */
async function resultsLand(page, from, to) {
    for (let i = from; i <= to; i++) {
        await post(page, envelope('batch_member_result_update', { result: result(i), classification: 'success', memberIndex: i, batchId: BATCH_ID, totalMembers: ROWS }));
    }
    await requestsArrived(page);
}
const rowsDrawn = page => page.locator('#requests-table .dbmn-table-body > tr:not(.dbmn-table-spacer)');

test('a running batch opens on Requests and stays there as its results land', async ({ page }) => {
    await runningBatch(page);
    await resultsLand(page, 1, ROWS);
    await page.waitForTimeout(300);   // (the old switch came a tick after the first result)
    await expect(page.locator('.tab-item[data-tab="requests"]'), 'still on Requests').toHaveClass(/active/);
    await expect(page.locator('.tab-item[data-tab="success"]')).not.toHaveClass(/active/);
    await expect(page.locator('.tab-count[data-tab="success"]')).toHaveText(String(ROWS));
    await expect(rowsDrawn(page)).toHaveCount(ROWS);
    expect(await page.evaluate(() => window.__countOverRows)).toEqual([]);
});

// (Run Batch, 2026-12-10: a 100,000-row batch's Console opened on Input, its input in and the run only queued)
for (const status of ['PENDING', 'QUEUED', 'PREPARING', 'PAUSED', 'UNKNOWN']) {
    test(`a batch opened as ${status}, its input in and nothing answered, opens on Requests and stays`, async ({ page }) => {
        await runningBatch(page, status);
        await expect(page.locator('.tab-item[data-tab="input"]')).not.toHaveClass(/active/);
        await resultsLand(page, 1, 2);
        await page.waitForTimeout(300);
        await expect(page.locator('.tab-item[data-tab="requests"]'), 'still on Requests').toHaveClass(/active/);
    });
}
test('a tab the person picked (Input) is kept as results land', async ({ page }) => {
    await runningBatch(page);
    await page.locator('.tab-item[data-tab="input"]').click();
    await resultsLand(page, 1, ROWS);
    await page.waitForTimeout(300);
    await expect(page.locator('.tab-item[data-tab="input"]'), 'still on Input').toHaveClass(/active/);
    await expect(page.locator('.tab-count[data-tab="success"]')).toHaveText(String(ROWS));
});

test('the run\'s data read again while the Console is open: it stays on the tab it is on', async ({ page }) => {
    await runningBatch(page);
    await resultsLand(page, 1, 2);
    await page.locator('.tab-item[data-tab="success"]').click();
    await post(page, envelope('console.table_data_response', {
        rawData: { responses: [result(1), result(2)], inputData: Array.from({ length: ROWS }, (_, i) => inputRow(i + 1)), metadata: { executionId: BATCH_ID, batchId: BATCH_ID, totalRows: ROWS, rows: String(ROWS) }, availablePaths: [], logContent: [], requestHeaders: {}, requestQueryParams: {} }
    }));
    await page.waitForTimeout(300);
    await expect(page.locator('.tab-item[data-tab="success"]'), 'still on Completed').toHaveClass(/active/);
});

test('the Requests table, hidden while results came in, is right the moment it is shown again', async ({ page }) => {
    await runningBatch(page);
    // Requests drawn with the first 2, then the person goes to Completed; the other 6 land while it is hidden
    await page.locator('.tab-item[data-tab="requests"]').click();
    await resultsLand(page, 1, 2);
    await expect(rowsDrawn(page)).toHaveCount(2);
    await page.locator('.tab-item[data-tab="success"]').click();
    await resultsLand(page, 3, ROWS);
    await page.waitForTimeout(300);
    // Shown again: every request, and never a count above the rows on screen meanwhile
    await page.locator('.tab-item[data-tab="requests"]').click();
    await expect(rowsDrawn(page)).toHaveCount(ROWS);
    await expect(page.locator('#requests-table .dbmn-table-count')).toHaveText(`${ROWS} rows`);
    expect(await page.evaluate(() => window.__countOverRows)).toEqual([]);
});
