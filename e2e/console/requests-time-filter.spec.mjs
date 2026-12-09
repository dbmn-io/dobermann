/**
 * A search on Requests' Time compares the time taken, in the unit typed (2s, 500ms, 1m; no unit is seconds) (James, 2026-12-09: "@Time>3.0" kept rows
 * showing 2.7s and 2.8s). A row holds its time in milliseconds and the cell shows "2.7s", so the search compared
 * 2700 with 3.0 and kept every request slower than 3 ms.
 *
 *   npx playwright test --config e2e/console/playwright.config.mjs e2e/console/requests-time-filter.spec.mjs
 */
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, consolePage, envelope, requestsArrived } from './console-page.mjs';

const BATCH = 'batch-times';
const TIMES = [450, 2700, 2800, 3040, 3100, 12000];
const response = (ms, i) => ({ httpStatus: 200, status: 'completed', data: { n: i + 1 }, headers: {},
    metadata: { executionId: `m-${i + 1}`, status: 'completed', memberIndex: i + 1, timestamp: '2026-12-09T08:15:56Z', responseTime: ms } });

test('@Time compares the time taken in the unit typed: >2s, >500ms, and a bare number as seconds', async ({ page }) => {
    const file = join(ROOT, '.dev-local/console-harness-requests-time.html');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, consolePage({ reportType: 'batch', batchId: BATCH, executionId: BATCH, styles: true }));
    await page.goto(pathToFileURL(file).href);
    await page.waitForFunction(() => !!window.dynamicReportManager);
    await page.evaluate(m => window.postMessage(m, '*'), envelope('console.table_data_response', {
        rawData: { responses: TIMES.map(response), metadata: { executionId: BATCH, batchId: BATCH },
            availablePaths: [], logContent: [], requestHeaders: {}, requestQueryParams: {} } }));
    await requestsArrived(page);
    await page.locator('.tab-item[data-tab="requests"]').click();
    const shown = () => page.locator('#requests-table .dbmn-table-body > tr:not(.dbmn-table-spacer) td[data-col="timeMs"]').allInnerTexts();
    await expect.poll(shown).toEqual(['450ms', '2.7s', '2.8s', '3.0s', '3.1s', '12.0s']);
    const search = page.locator('#requests-table .dbmn-table-search input, #requests-table input[type="search"], #requests-table .dbmn-table-tools input').first();
    const asked = async text => { await search.fill(text); return shown; };
    await expect.poll(await asked('@Time>3.0'), 'more than 3.0: a number with no unit is seconds, against the real time (3040 ms shows as 3.0s and is more)').toEqual(['3.0s', '3.1s', '12.0s']);
    await expect(page.locator('#requests-table'), 'the hint says how it read it').toContainText('Reading this as: Time (time taken) more than 3.0 s (taken as seconds)');
    await expect.poll(await asked('@Time>2s'), 'more than 2 s').toEqual(['2.7s', '2.8s', '3.0s', '3.1s', '12.0s']);
    await expect(page.locator('#requests-table')).toContainText('Reading this as: Time (time taken) more than 2 s');
    await expect.poll(await asked('@Time>500ms'), 'more than 500 ms').toEqual(['2.7s', '2.8s', '3.0s', '3.1s', '12.0s']);
    await expect.poll(await asked('@Time<500ms'), 'less than 500 ms').toEqual(['450ms']);
    await expect.poll(await asked('@Time>3040ms'), 'the real time, not the rounded one shown').toEqual(['3.1s', '12.0s']);
    await expect.poll(await asked('@Time>=3'), 'at least 3 s: 3040 ms is').toEqual(['3.0s', '3.1s', '12.0s']);
    await expect.poll(await asked('@Time<1'), 'under a second').toEqual(['450ms']);
    await expect.poll(await asked('@Time=2.7s'), 'is 2.7 s: the cells that show it').toEqual(['2.7s']);
    await expect.poll(await asked('@Time=3s'), 'is 3 s: the cells that show 3.0s').toEqual(['3.0s']);
    await expect.poll(await asked('@Time=2.7..3'), 'between').toEqual(['2.7s', '2.8s', '3.0s']);
    await expect.poll(await asked('@Time>0.1m'), 'minutes too').toEqual(['12.0s']);
});
