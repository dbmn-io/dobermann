/**
 * The REAL Console page while a run is still arriving, its Completed tab scrolled (issue #25).
 *
 * Reported 2026-12-08: a 100,000-row batch running, 10,900 rows on Completed, and a scroll showed an empty table for
 * up to a second. Each time results landed the page walked EVERY response again to make the table's rows (170ms at
 * 20,000 rows, more the further the run got) and the table drew its rows again, under the scroll. Now only the new
 * responses are walked, and the rows on screen are left as drawn.
 *
 *   npm run test:e2e:console      (no backend needed: the page is loaded from src/)
 */
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, consolePage, envelope } from './console-page.mjs';

const BATCH_ID = '2026-12-08T01-00-00_live';
const FIELDS = ['id', 'sku', 'description', 'locationName', 'quantityOnHand', 'quantityAllocated', 'uom', 'status'];
/** A page of 100 records, as a paged GET answers. */
const response = i => ({
    httpStatus: 200, httpStatusText: 'OK', duration: 20, headers: {},
    data: { page: i, data: Array.from({ length: 100 }, (_, r) => Object.fromEntries(FIELDS.map((f, k) => [f, k === 0 ? i * 100 + r : `${f}-${i}-${r}`]))) },
    metadata: { executionId: `exec_${i}`, sourceFile: `transaction-${i}-response.json`, status: 'completed' }, status: 'completed'
});
const range = (from, to) => Array.from({ length: to - from }, (_, k) => from + k);
const post = (page, type, payload) => page.evaluate(m => window.postMessage(m, '*'), envelope(type, payload));
const result = i => ({ result: response(i), classification: 'success', memberIndex: i - 1, batchId: BATCH_ID, totalMembers: 1000 });

/** The Console on a run with 50 pages in (5,000 rows), its Completed tab open and scrolled to the middle. */
async function open(page) {
    await page.setViewportSize({ width: 1500, height: 1000 });
    const file = join(ROOT, '.dev-local/console-harness-live-scroll.html');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, consolePage({ reportType: 'batch', batchId: BATCH_ID, executionId: BATCH_ID, statusDisplay: 'Running', styles: true }));
    await page.goto(pathToFileURL(file).href);
    await page.waitForFunction(() => !!window.dynamicReportManager);
    await post(page, 'console.table_data_response', {
        rawData: { responses: range(1, 51).map(response), metadata: { executionId: BATCH_ID, batchId: BATCH_ID, totalRows: 1000, rows: '1000' }, availablePaths: [], logContent: [], requestHeaders: {}, requestQueryParams: {} }
    });
    await page.waitForFunction(() => window.dynamicReportManager.tabExists('success'));
    await page.evaluate(() => window.dynamicReportManager.switchTab('success'));
    await page.waitForFunction(() => document.getElementById('console-table').rows.length === 5000);
    await page.evaluate(() => { document.querySelector('#console-table .dbmn-table-scroll').scrollTop = 40000; });
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
}
/** The redraws so far: each one counted (the table's live redraw is extractAndRender, after its debounce). */
async function renders(page) {
    return page.evaluate(() => {
        const m = window.dynamicReportManager;
        if (!m.__counted) {
            const was = m.extractAndRender;
            window.__renders = 0;
            m.extractAndRender = function (...args) { window.__renders++; return was.apply(this, args); };
            m.__counted = true;
        }
        return window.__renders;
    });
}
/**
 * The live redraw the results set off has run: a redraw since `since`, and none waiting. (Not "its timer armed, then
 * gone": on a loaded machine a redraw armed before the results were posted can take them all, and none is armed after.)
 */
async function redrawn(page, since) {
    await page.waitForFunction(at => window.__renders > at && !window.dynamicReportManager._renderDebounceTimer, since, { timeout: 30000 });
}

test('results landing while the Completed tab is scrolled: the rows on screen are not drawn again', async ({ page }) => {
    await open(page);
    const before = await page.evaluate(() => {
        const box = document.querySelector('#console-table .dbmn-table-scroll');
        document.querySelectorAll('#console-table .dbmn-table-body tr').forEach(tr => { tr.__mark = true; });
        return { top: box.scrollTop, drawn: document.querySelectorAll('#console-table .dbmn-table-body tr').length, tall: box.scrollHeight };
    });
    expect(before.drawn).toBeGreaterThan(50);
    const since = await renders(page);
    for (const i of range(51, 61)) await post(page, 'batch_member_result_update', result(i));
    await redrawn(page, since);
    await page.waitForFunction(() => document.getElementById('console-table').rows.length === 6000);
    const after = await page.evaluate(() => {
        const box = document.querySelector('#console-table .dbmn-table-scroll');
        const rows = Array.from(document.querySelectorAll('#console-table .dbmn-table-body tr'));
        return { top: box.scrollTop, kept: rows.filter(tr => tr.__mark === true).length, drawn: rows.length, tall: box.scrollHeight };
    });
    expect(after.top).toBe(before.top);
    expect(after.kept, 'the same rows, not drawn again').toBe(before.drawn);
    expect(after.drawn).toBe(before.drawn);
    // (the table grew by the 1,000 new rows, to scroll to)
    expect(after.tall).toBeGreaterThan(before.tall + 1000 * 15);
    await expect(page.locator('#row-count')).toHaveText(/^6,?000 rows$/);
});

test('results landing: only the new responses are made into rows; the rows already made are given again as they were', async ({ page }) => {
    await open(page);
    await page.evaluate(() => {
        window.__was = document.getElementById('console-table').rows.slice();
        // (how many responses are made into rows: each one's values are read through the builder's populate step, once per row and column)
        const builder = window.dynamicReportManager.tableBuilder, was = builder.extractRelativeValue;
        window.__read = 0;
        builder.extractRelativeValue = function (...args) { window.__read++; return was.apply(this, args); };
    });
    const since = await renders(page);
    for (const i of range(51, 56)) await post(page, 'batch_member_result_update', result(i));
    await redrawn(page, since);
    await page.waitForFunction(() => document.getElementById('console-table').rows.length === 5500);
    const seen = await page.evaluate(() => {
        const rows = document.getElementById('console-table').rows;
        return { same: window.__was.every((row, i) => rows[i] === row), read: window.__read, columns: Object.keys(rows[0]).length, last: rows[rows.length - 1].__response.metadata.executionId };
    });
    expect(seen.same, 'the 5,000 rows it had are the same objects').toBe(true);
    // 500 new rows read, not 5,500
    expect(seen.read).toBeGreaterThan(0);
    expect(seen.read).toBeLessThanOrEqual(500 * seen.columns);
    expect(seen.last).toBe('exec_55');
});

test('a result that replaces one already in (a reprocess) shows its new rows', async ({ page }) => {
    await open(page);
    const again = response(10);
    again.data.data.forEach(record => { record.sku = 'REPROCESSED'; });
    const since = await renders(page);
    await post(page, 'batch_member_result_update', { result: again, classification: 'success', memberIndex: 9, batchId: BATCH_ID, totalMembers: 1000 });
    await redrawn(page, since);
    const seen = await page.evaluate(() => document.getElementById('console-table').rows.filter(r => Object.values(r).includes('REPROCESSED')).length);
    expect(seen).toBe(100);
    expect(await page.evaluate(() => document.getElementById('console-table').rows.length)).toBe(5000);
});

test('the View changed while the run arrives: every row is made again for the new columns', async ({ page }) => {
    await open(page);
    const columns = await page.evaluate(() => {
        const m = window.dynamicReportManager, view = m.getActiveView('success');
        // (a column taken out of the View, as its heading's x does)
        view.columns = view.columns.filter((c, i) => i !== 1);
        m._tableKey = '';
        m.extractAndRender('success', null, { keepScroll: true });
        return Object.keys(document.getElementById('console-table').rows[0]).length;
    });
    const drawn = await page.locator('#console-table thead th').count();
    expect(drawn).toBeGreaterThan(0);
    expect(columns).toBe(await page.evaluate(() => { const count = cols => cols.reduce((n, c) => n + (c.source === 'nested' ? count(c.children || []) : 1), 0); return count(window.dynamicReportManager.getActiveView('success').columns); }));
});
