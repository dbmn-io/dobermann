/**
 * The REAL Console page's actions: Copy and Export beside the search, Open input in Run, Chain and Query in the footer.
 *
 *   npm run test:e2e:console      (no backend needed — the page is loaded from src/)
 */
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, consolePage, envelope } from './console-page.mjs';

const BATCH_ID = '2026-09-23T10-27-36_yz4';
const MEMBER_ID = 'exec_1790159256185_l1pneugx0';


/** One page of /inventory, as the response file holds it. */
const pageResponse = () => ({
    httpStatus: 200, httpStatusText: 'OK', duration: 755, headers: { 'content-type': 'application/json' },
    data: { totalCount: 74979, pageSize: 500, page: 0, totalPages: 150, data: [
        { sku: 'DOG-001', locationGln: '4012345000009', quantity: 12 },
        { sku: 'DOG-002', locationGln: '4012345000009', quantity: 3 },
        { sku: 'DOG-003', locationGln: '4012345000016', quantity: 40 }
    ] },
    metadata: { executionId: MEMBER_ID, sourceFile: 'transaction-001-response.json', timestamp: '2026-09-23T10:27:37.614Z' }
});

/** The Console opened during PREPARING: the member exists but has no response yet. */
const initialLoad = () => envelope('console.table_data_response', {
    rawData: {
        responses: [{ httpStatus: '-', status: 'pending', data: null, metadata: { executionId: MEMBER_ID, sourceFile: undefined, status: 'pending', timestamp: '2026-09-23T10:27:36.189Z' } }],
        metadata: { executionId: BATCH_ID, batchId: BATCH_ID }, availablePaths: [], logContent: [], requestHeaders: {}, requestQueryParams: {}
    }
});

const messages = [
    initialLoad(),
    envelope('status_update', { status: 'running', statusDisplay: '🔄 Running', durationSeconds: 0, startTime: Date.now(), progress: { completed: 0, total: 1, percentage: 0 } }),
    envelope('batch_member_status_update', { executionIds: [MEMBER_ID], status: 'running', batchId: BATCH_ID, memberIndices: { [MEMBER_ID]: 0 }, memberEndpointInfo: { [MEMBER_ID]: { endpointPath: '/inventory', requestHeaders: {}, requestQueryParams: { page: '0', size: '500' } } } }),
    envelope('batch_member_result_update', { result: pageResponse(), classification: 'success', memberIndex: 0, batchId: BATCH_ID, totalMembers: 1 }),
    envelope('progress_update', { completed: 1, total: 1, percentage: 100, batchId: BATCH_ID }),
    envelope('status_update', { status: 'completed', statusDisplay: '✅ Completed', durationSeconds: 1, startTime: Date.now() - 1400, progress: { completed: 1, total: 1, percentage: 100 } })
];


async function openRun(page) {
    const file = join(ROOT, '.dev-local/console-harness-actions.html');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, consolePage({ reportType: 'batch', batchId: BATCH_ID, executionId: BATCH_ID, statusDisplay: '🔄 Preparing', styles: true }));
    await page.goto(pathToFileURL(file).href);
    await page.waitForFunction(() => !!window.dynamicReportManager);
    for (const message of messages) { await page.evaluate(m => window.postMessage(m, '*'), message); await page.waitForTimeout(20); }
    // (a run's Console opens on Requests and stays there: the person opens Completed. James, 2026-12-09)
    await expect(page.locator('#run-heading .tab-item[data-tab="requests"]')).toHaveClass(/active/);
    await expect(page.locator('#run-heading .tab-item[data-tab="success"] .tab-count')).toHaveText('1');
    await page.locator('#run-heading .tab-item[data-tab="success"]').click();
    await expect(page.locator('#run-heading .tab-item[data-tab="success"]')).toHaveClass(/active/);
}

const labelsOf = async page => (await page.locator('.dbmn-context-menu-item').allTextContents()).map(l => l.trim());

test('Copy and Export sit beside the search: the icon acts at once, its arrow has the other formats', async ({ page }) => {
    await openRun(page);
    const search = await page.locator('#search-input').boundingBox();
    const copy = await page.locator('#copy-btn').boundingBox();
    expect(copy.x).toBeGreaterThan(search.x + search.width);
    expect(Math.abs((copy.y + copy.height / 2) - (search.y + search.height / 2))).toBeLessThan(6);
    const exports = () => page.evaluate(() => window.__posted.filter(m => /export/i.test(m.type || '')).length);
    await page.locator('#export-btn').click();
    await expect.poll(exports).toBe(1);
    await expect(page.locator('.dbmn-context-menu')).toHaveCount(0);
    await page.locator('#copy-more-btn').click();
    expect(await labelsOf(page)).toEqual(['Copy', 'Copy for Excel', 'Copy as CSV', 'Copy as CSV (Excel)', 'Copy as Markdown']);
    await page.keyboard.press('Escape');
    await page.locator('#export-more-btn').click();
    expect(await labelsOf(page)).toEqual(['Export CSV', 'Export CSV (Excel)', 'Export Excel']);
    await page.locator('.dbmn-context-menu-item', { hasText: 'Export Excel' }).click();
    await expect.poll(exports).toBe(2);
});

test('the footer is what comes next: Open input in Run, Chain and Query on every tab, in one place; Chain and Query on at Completed', async ({ page }) => {
    await openRun(page);
    const open = page.locator('#open-input-btn'), chain = page.locator('#chain-btn'), query = page.locator('#compare-btn');
    const places = async () => Promise.all([open, chain, query].map(async b => Math.round((await b.boundingBox()).x)));
    await expect(chain).toBeEnabled();
    await expect(query).toBeEnabled();
    const onCompleted = await places();
    await page.locator('#run-heading .tab-item[data-tab="requests"]').click();
    await expect(page.locator('#copy-btn')).toBeHidden();
    await expect(chain).toBeDisabled();
    await expect(query).toBeDisabled();
    await expect(chain).toHaveAttribute('title', 'Chain sends the rows on the Completed tab');
    expect(await places()).toEqual(onCompleted);
    await open.click();
    await expect.poll(() => page.evaluate(() => window.__posted.filter(m => m.type === 'console.openInput').length)).toBe(1);
});

test('short of room, Chain and Query are their icons, still named', async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 700 });
    await openRun(page);
    await expect(page.locator('#chain-btn .btn-word')).toBeHidden();
    await expect(page.locator('#chain-btn')).toBeVisible();
    await expect(page.locator('#chain-btn')).toHaveAttribute('aria-label', 'Chain');
    await page.setViewportSize({ width: 640, height: 700 });
    const last = await page.locator('#export-more-btn').boundingBox();
    expect(last.x + last.width).toBeLessThanOrEqual(640);
});
