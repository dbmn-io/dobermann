// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A batch's Console taking its Run Batch tab's place at Execute (James, 2026-12-10: "after hitting execute.. the screen
 * should NOT CHANGE AT ALL. we should just see transactions go from 'Ready' to pending… SMOOOOTH"). What Review showed
 * comes first (console.carryOn): every column's width as drawn there, and Review's plan, every request with its input
 * rows. The Console keeps every request listed from the start: the ones the run hasn't made yet stay Planned, where they
 * were, and turn into the request as it is made. The run over, the plan goes.
 *
 *   npx playwright test --config e2e/console/playwright.config.mjs e2e/console/requests-carry-on.spec.mjs
 */
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, consolePage, envelope, requestsArrived } from './console-page.mjs';

const BATCH = 'batch-carry';
const made = (i, status = 'completed') => ({ httpStatus: status === 'completed' ? 201 : undefined, status, data: { ok: i }, headers: {},
    metadata: { executionId: `m-${i}`, status, memberIndex: i, rowStart: (i - 1) * 100 + 1, rowEnd: i * 100, timestamp: '2026-12-10T03:00:00Z', responseTime: 30 } });
const PLAN = { total: 20, ranges: Array.from({ length: 20 }, (_, i) => [i * 100 + 1, (i + 1) * 100]), ready: 5 };
const rows = page => page.locator('#requests-table .dbmn-table-body > tr:not(.dbmn-table-spacer)');

async function handedOver(page, responses) {
    const file = join(ROOT, '.dev-local/console-harness-carry-on.html');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, consolePage({ reportType: 'batch', batchId: BATCH, executionId: BATCH, statusDisplay: '🔄 Running', styles: true }));
    await page.goto(pathToFileURL(file).href);
    await page.waitForFunction(() => !!window.dynamicReportManager);
    // As console.controller onReady: what Review showed, first thing, before any data
    await page.evaluate(m => window.postMessage(m, '*'), { type: 'console.carryOn', payload: { tab: 'requests', search: '', scrollTop: 0, sort: null, widths: { status: 131, request: 317 }, plan: PLAN } });
    await page.evaluate(m => window.postMessage(m, '*'), envelope('console.table_data_response', {
        rawData: { responses, metadata: { executionId: BATCH, batchId: BATCH }, availablePaths: [], logContent: [], requestHeaders: {}, requestQueryParams: {} } }));
    await requestsArrived(page);
}

test('every request of Review\'s plan listed from the start: the ones not made yet Planned, with their input rows, and counted', async ({ page }) => {
    await handedOver(page, [made(1), made(2), made(3, 'running'), made(4, 'pending')]);
    // A batch running opens on Requests by itself
    await expect(page.locator('.tab-item[data-tab="requests"]')).toHaveClass(/active/);
    await expect(rows(page)).toHaveCount(20);
    await expect(page.locator('.tab-count[data-tab="requests"]')).toHaveText('20');
    const statuses = await rows(page).locator('td[data-col="status"]').allInnerTexts();
    // (Review's five samples were Ready: the one not made yet still is)
    expect(statuses.map(s => s.trim())).toEqual(['Completed', 'Completed', 'Running', 'Pending', 'Ready', ...Array(15).fill('Planned')]);
    await expect(rows(page).nth(6).locator('td[data-col="rowStart"]')).toHaveText(/601.700/);
    await expect(rows(page).nth(6).locator('td[data-col="request"]')).toContainText('Built when the batch runs');
    // Review's widths, as drawn there
    const width = id => page.locator(`#requests-table thead th[data-col="${id}"]`).evaluate(th => Math.round(th.getBoundingClientRect().width));
    expect(await width('status')).toBe(131);
    expect(await width('request')).toBe(317);
    // A Planned row has nothing made to open yet
    await rows(page).nth(10).locator('td[data-col="n"]').click();
    await page.waitForTimeout(300);
    await expect(page.locator('.dbmn-modal')).toHaveCount(0);
});

test('a request made takes its Planned row\'s place; the run over, any it never made go', async ({ page }) => {
    const responses = [made(1), made(2, 'running')];
    await handedOver(page, responses);
    await page.locator('.tab-item[data-tab="requests"]').click();
    await expect(rows(page)).toHaveCount(20);
    await expect(rows(page).nth(2).locator('td[data-col="status"]')).toHaveText(/Ready/);
    // Two more made
    await page.evaluate(() => {
        const list = window.dynamicReportManager.rawData.responses;
        list.push({ httpStatus: 201, status: 'completed', data: {}, headers: {}, metadata: { executionId: 'm-3', status: 'completed', memberIndex: 3, rowStart: 201, rowEnd: 300 } },
            { status: 'pending', data: null, headers: {}, metadata: { executionId: 'm-4', status: 'pending', memberIndex: 4, rowStart: 301, rowEnd: 400 } });
    });
    await requestsArrived(page);
    await expect(rows(page)).toHaveCount(20);
    await expect(rows(page).nth(3).locator('td[data-col="status"]')).toHaveText(/Pending/);
    await expect(rows(page).nth(4).locator('td[data-col="status"]')).toHaveText(/Ready/);
    await expect(rows(page).nth(5).locator('td[data-col="status"]')).toHaveText(/Planned/);
    // Cancelled: the 16 never made aren't listed any more
    await page.evaluate(m => window.postMessage(m, '*'), envelope('status_update', { status: 'cancelled' }));
    await expect(rows(page)).toHaveCount(4);
});
