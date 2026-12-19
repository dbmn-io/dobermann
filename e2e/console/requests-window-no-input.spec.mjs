/**
 * The request window for a page of a Fetch All: no Input pane.
 *
 * A page of a paged run is numbered like a batch's row (its request carries rowStart), but no input rows stand behind
 * it. The window kept the Input pane's place for rows that never came, and it read "No rows." across the top, above
 * Request and Response. Once the request's detail has come with no rows, the pane goes.
 * The real Console page, the Requests tab's fake host (console-page.mjs).
 *
 *   npx playwright test --config e2e/console/playwright.config.mjs e2e/console/requests-window-no-input.spec.mjs
 */
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, consolePage, envelope, requestsArrived } from './console-page.mjs';

const pageOf = n => ({
    httpStatus: 200, status: 'completed', data: { page: n, items: [{ sku: `SKU-${n}` }] }, headers: { 'content-type': 'application/json' },
    metadata: { executionId: `page-${n}`, status: 'completed', memberIndex: n, rowStart: n, rowEnd: n, method: 'GET',
        url: `http://127.0.0.1/inventory?page=${n - 1}&size=500`, timestamp: '2026-11-25T21:00:00Z', responseTime: 40 }
});

test('a page of a Fetch All: the window shows Request and Response only, no Input pane saying "No rows."', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    const file = join(ROOT, '.dev-local/console-harness-requests-window-no-input.html');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, consolePage({ reportType: 'batch', batchId: 'batch-paged', executionId: 'batch-paged', styles: true }));
    await page.goto(pathToFileURL(file).href);
    await page.waitForFunction(() => !!window.dynamicReportManager);
    await page.evaluate(m => window.postMessage(m, '*'), envelope('console.table_data_response', {
        rawData: { responses: [1, 2, 3].map(pageOf), metadata: { executionId: 'batch-paged', batchId: 'batch-paged' },
            availablePaths: [], logContent: [], requestHeaders: {}, requestQueryParams: {} } }));
    await requestsArrived(page);
    await page.locator('#run-heading .tab-item[data-tab="requests"]').click();
    await page.locator('#requests-table .dbmn-table-body > tr:not(.dbmn-table-spacer) td[data-col="n"]', { hasText: /^002$/ }).click();

    const tx = page.locator('dbmn-transaction[window]');
    await expect(tx.locator('.dbmn-tx-title')).toHaveText(/#002$/);
    // (its body has come: the detail is in)
    await expect(tx.locator('.dbmn-tx-pane[data-part="response"]')).toContainText('SKU-2');
    await expect(tx.locator('.dbmn-tx-pane[data-part="input"]')).toHaveCount(0);
    await expect(tx.locator('.dbmn-tx-pane')).toHaveCount(2);
    await expect(tx).not.toContainText('No rows');
    // Request and Response take the window's height: no strip left where Input was
    const [box, request, response] = await tx.evaluate(el => [el.querySelector('.dbmn-tx-panes'), el.querySelector('.dbmn-tx-pane[data-part="request"]'), el.querySelector('.dbmn-tx-pane[data-part="response"]')]
        .map(e => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }));
    expect(Math.abs(request.top - response.top)).toBeLessThan(2);
    expect(request.top - box.top).toBeLessThan(24);

    // The next page, by the window's own Next: still no Input pane
    await tx.locator('.dbmn-tx-title').click();
    await page.keyboard.press('ArrowDown');
    await expect(tx.locator('.dbmn-tx-title')).toHaveText(/#003$/);
    await expect(tx.locator('.dbmn-tx-pane[data-part="response"]')).toContainText('SKU-3');
    await expect(tx.locator('.dbmn-tx-pane[data-part="input"]')).toHaveCount(0);
    expect(pageErrors, 'uncaught errors in the page').toEqual([]);
});
