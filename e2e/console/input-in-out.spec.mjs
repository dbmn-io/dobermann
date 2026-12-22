/**
 * The REAL Console page, Dobermann issue 18: a column with functions on the Input tab.
 *
 * Run Batch's Map can put functions on a mapped column, so the value stored and sent (Out) can differ from the value in
 * the file (In). The batch's input file keeps the file's value as `in:<variable>` beside the variable's own column
 * (shared/input-in-out.js). The Input tab shows the pair the way Validate does: the variable's name over In and Out.
 * The search takes the name for both, and name.in / name.out for one; the export is asked for both columns; a
 * column without functions is one column, as before.
 *
 *   npm run test:e2e:console      (no backend needed — the page is loaded from src/)
 */
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, consolePage, envelope } from './console-page.mjs';

const BATCH_ID = '2026-11-30T09-00-00_inout';
// The file wrote its units its own way; Map's Trim spaces, Upper case and Replace text made them EA, CS and PL
const ROWS = [
    { sku: 'A-1', 'in:uom': 'each', uom: 'EA', qty: '4' },
    { sku: 'A-2', 'in:uom': ' Case ', uom: 'CS', qty: '1' },
    { sku: 'A-3', 'in:uom': 'PALLET', uom: 'PL', qty: '2' },
    { sku: 'A-4', 'in:uom': 'EA', uom: 'EA', qty: '9' }
];

test('#18: the Input tab shows a column with functions as its name over In and Out; the search and the export cover both', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    const file = join(ROOT, '.dev-local/console-harness-input-in-out.html');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, consolePage({ reportType: 'batch', batchId: BATCH_ID, executionId: BATCH_ID, statusDisplay: '⏳ Pending' }));
    await page.goto(pathToFileURL(file).href);
    await page.waitForFunction(() => !!window.dynamicReportManager);
    await page.evaluate(message => window.postMessage(message, '*'), envelope('console.table_data_response', {
        rawData: { responses: [], inputData: ROWS, mappedVariableNames: ['sku', 'uom', 'qty'],
            metadata: { executionId: BATCH_ID, batchId: BATCH_ID, totalRows: 4, rows: '4' }, availablePaths: [], logContent: [], requestHeaders: {}, requestQueryParams: {} }
    }));
    // (a batch with its input in and nothing answered opens on Requests; the person opens Input)
    await expect(page.locator('.tab-item[data-tab="requests"]')).toHaveClass(/active/);
    await page.locator('.tab-item[data-tab="input"]').click();
    await expect(page.locator('.tab-item[data-tab="input"]')).toHaveClass(/active/);

    // The headings: uom, with its fx mark, over In and Out; sku and qty on their own
    const table = page.locator('#console-table');
    const group = table.locator('thead th.dbmn-table-group');
    await expect(group).toHaveCount(1);
    await expect(group).toContainText('uom');
    await expect(group.locator('.grid-io-fx')).toHaveCount(1);
    // (left to right: a column on its own spans both heading rows, In and Out sit in the second)
    const heads = await table.locator('thead th[data-col]').evaluateAll(ths => ths
        .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)
        .map(th => [th.dataset.col, (th.querySelector('.column-name') || th).textContent.trim()]));
    expect(heads.filter(h => ['sku', 'in:uom', 'uom', 'qty'].includes(h[0]))).toEqual([['sku', 'sku'], ['in:uom', 'In'], ['uom', 'Out'], ['qty', 'qty']]);

    // The rows: the file's value beside the value sent
    const rows = table.locator('.dbmn-table-body > tr.data-row');
    await expect(rows).toHaveCount(4);
    const cells = row => rows.nth(row).locator('td').evaluateAll(tds => tds.map(td => td.textContent));
    expect((await cells(1)).join('|')).toContain(' Case |CS');
    await page.screenshot({ path: join(ROOT, '.dev-local/input-in-out-1.png') });

    // The search: the name is both columns, name.in and name.out the one
    const box = page.locator('#search-input');
    const search = async (text, count) => {
        await box.fill(text);
        await expect(rows, text).toHaveCount(count);
    };
    await search('@uom=EA', 2);          // A-1's Out and A-4's In and Out
    await search('@uom.in=EA', 1);       // only A-4 was EA in the file
    await search('@uom.out=EA', 2);
    await search('@uom.in=each', 1);
    await search('pallet', 1);           // a plain word finds the file's value too
    await search('', 4);

    // The export is asked for both columns
    await page.evaluate(() => window.dynamicReportManager.exportCurrentTab('csv'));
    const asked = await page.evaluate(() => window.__posted.filter(m => m.type === 'console.export_data').pop());
    const ids = asked.payload.view.columns.map(c => c.id);
    expect(ids.indexOf('in:uom'), 'In is in the export, just before Out').toBe(ids.indexOf('uom') - 1);
    expect(ids.indexOf('in:uom')).toBeGreaterThanOrEqual(0);
    expect(pageErrors, 'uncaught errors in the page').toEqual([]);
});
