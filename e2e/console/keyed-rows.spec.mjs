/**
 * #65 on the REAL Console page: records an API sends keyed by their ID (`Items: { "<id>": {…} }`), one per response,
 * beside `"Messages": null`. James on staging, 2026-12-18: "doesn't return anything in the console… you're showing
 * every single key". The tester's neutral copy of his responses (two runs of a batch, one item each).
 */
import { test, expect } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, consolePage, envelope } from './console-page.mjs';

const EXEC_ID = 'exec_keyed_rows';
const BODIES = JSON.parse(readFileSync(join(ROOT, 'src/test/fixtures/console/keyed-items-two-responses.json'), 'utf8')).responses;

async function open(page) {
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    const file = join(ROOT, '.dev-local/console-harness-keyed-rows.html');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, consolePage({ reportType: 'batch', executionId: EXEC_ID, statusDisplay: '✅ Completed', styles: true }));
    await page.setViewportSize({ width: 1300, height: 800 });
    await page.goto(pathToFileURL(file).href);
    await page.waitForFunction(() => !!window.dynamicReportManager && !!window.ColumnHead);
    const responses = BODIES.map((body, i) => ({
        executionId: `${EXEC_ID}_${i}`, duration: 50, httpStatus: 200, httpStatusText: 'OK', headers: { 'content-type': 'application/json' },
        data: body, status: 'completed', metadata: { executionId: `${EXEC_ID}_${i}`, sourceFile: `transaction-00${i + 1}-response.json`, status: 'completed' }
    }));
    await page.evaluate(m => window.postMessage(m, '*'), envelope('console.table_data_response', { rawData: {
        responses, metadata: { executionId: EXEC_ID }, availablePaths: [], logContent: [], requestHeaders: {}, requestQueryParams: {}
    } }, { success: true }));
    await page.waitForTimeout(50);
    await page.evaluate(m => window.postMessage(m, '*'), { type: 'REPORT_SETTINGS_LOADED', endpointId: 'endpoint-1', settings: null });
    await expect(page.locator('#console-table thead th').first()).toBeVisible();
    return pageErrors;
}

const tbody = page => page.locator('#console-table');
const dataRows = page => page.locator('#console-table tbody tr.data-row');

test('records keyed by ID are rows straight away: one row per item, no item ID in the columns', async ({ page }) => {
    const pageErrors = await open(page);
    // The starting view: one row per item, from Items
    expect(await page.evaluate(() => window.dynamicReportManager.getActiveView('success').rowBasis)).toBe('data.data.Items');
    await expect(dataRows(page)).toHaveCount(2);
    await expect(tbody(page)).toContainText('DBMN-gxmhrr');
    await expect(tbody(page)).toContainText('DBMN-rqjjyl');
    await expect(page.locator('#console-table thead')).not.toContainText('DBMN-');
    // The editor: each field once, @key among them, no item ID as a group, no button
    await page.evaluate(() => window.dynamicReportManager.openViewEditor(window.dynamicReportManager.getActiveView('success').name));
    const tree = page.locator('#view-editor-tree');
    await expect(tree.locator('input[data-node-id="data.data.Items.@key"]')).toHaveCount(1);
    await expect(tree.locator('input[data-node-id*="DBMN-"]'), 'no item ID as its own group').toHaveCount(0);
    await expect(tree.locator('.view-editor-keyed')).toHaveCount(0);
    await page.locator('#view-editor-tree-search').fill('uom');
    await expect(tree.locator('input[data-node-id*="DBMN-"]')).toHaveCount(0);
    expect(pageErrors, 'uncaught errors in the page').toEqual([]);
});

test('rows follow the row basis: one row per item package when that is the basis', async ({ page }) => {
    const pageErrors = await open(page);
    await page.evaluate(() => window.dynamicReportManager.openViewEditor(window.dynamicReportManager.getActiveView('success').name));
    const tree = page.locator('#view-editor-tree');
    await page.locator('#view-editor-tree-search').fill('UomId');
    await tree.locator('input[data-node-id="data.data.Items.ItemPackage.UomId"]').check();
    await page.locator('#view-editor-row-basis').selectOption('data.data.Items.ItemPackage');
    await page.locator('#view-editor-save').click();
    await expect(dataRows(page)).toHaveCount(4);   // two items, two packages each
    await expect(tbody(page)).toContainText('DBMN-gxmhrr');
    expect(pageErrors, 'uncaught errors in the page').toEqual([]);
});
