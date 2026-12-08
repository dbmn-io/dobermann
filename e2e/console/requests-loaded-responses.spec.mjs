/**
 * Requests shows the Response of every request, the ones the Console loaded from storage included (James, 2026-12-09:
 * "the first few transactions in the Requests tab are missing their response in the table. clicking the record shows
 * it up"). A run's first requests, finished before its Console's first load, come into the page from their files, and
 * the page names those after their file (response-data-extractor.ts: transaction-001-response), not the request's id;
 * ones told live carry the id. Requests found its responses by id only, so those rows showed "—".
 *
 *   npx playwright test --config e2e/console/playwright.config.mjs e2e/console/requests-loaded-responses.spec.mjs
 */
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, consolePage, envelope, requestsArrived } from './console-page.mjs';

const BATCH = 'batch-loaded';
const body = n => ({ created: 100, data: [{ id: `item-${n}`, sku: `SKU-${n}` }] });
/** A response as the first load reads it from its file: known by the file's name. */
const loaded = n => ({ httpStatus: 201, status: 'completed', data: body(n), headers: { 'content-type': 'application/json' },
    metadata: { executionId: `transaction-00${n}-response`, sourceFile: `transaction-00${n}-response.json`, memberId: `m-${n}`, status: 'completed', memberIndex: n, responseTime: 40 } });
/** A response told live: known by the request's id. */
const live = n => ({ httpStatus: 201, status: 'completed', data: body(n), headers: { 'content-type': 'application/json' },
    metadata: { executionId: `m-${n}`, status: 'completed', memberIndex: n, timestamp: '2026-12-09T08:15:56Z', responseTime: 40 } });

test('requests loaded from storage and requests told live: every one shows its Response in the table', async ({ page }) => {
    const file = join(ROOT, '.dev-local/console-harness-requests-loaded.html');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, consolePage({ reportType: 'batch', batchId: BATCH, executionId: BATCH, styles: true }));
    await page.goto(pathToFileURL(file).href);
    await page.waitForFunction(() => !!window.dynamicReportManager);
    await page.evaluate(m => window.postMessage(m, '*'), envelope('console.table_data_response', {
        rawData: { responses: [loaded(1), loaded(2), loaded(3), live(4), live(5)], metadata: { executionId: BATCH, batchId: BATCH },
            availablePaths: [], logContent: [], requestHeaders: {}, requestQueryParams: {} } }));
    await requestsArrived(page);
    await page.locator('.tab-item[data-tab="requests"]').click();
    const cell = n => page.locator('#requests-table .dbmn-table-body > tr:not(.dbmn-table-spacer)')
        .filter({ has: page.locator('td[data-col="n"]', { hasText: new RegExp(`^00${n}$`) }) }).locator('td[data-col="response"]');
    for (const n of [1, 2, 3, 4, 5]) await expect(cell(n), `#00${n}'s Response`).toContainText(`SKU-${n}`, { timeout: 5_000 });
    // (and the search reaches them: a word only in a loaded one's body)
    await page.locator('#requests-table .dbmn-table-search input, #requests-table input[type="search"], #requests-table .dbmn-table-tools input').first().fill('SKU-2');
    await expect(page.locator('#requests-table .dbmn-table-body > tr:not(.dbmn-table-spacer)')).toHaveCount(1, { timeout: 5_000 });
});
