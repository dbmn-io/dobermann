/**
 * Issues #306 and #296 on the REAL Console page, since B22 (Raw retired) in the full-transaction window
 * (<dbmn-transaction>, the Requests tab's): a single run's opens by itself with Request off when there is no body, and
 * an Input, Completed or Error row opens it on right-click ("View full transaction"), its input rows and Reprocess.
 * (Was raw-transaction-view.spec.mjs; its "Status and Show in the Raw bar" case went with the Raw tab.)
 *
 *   npm run test:e2e:console      (no backend needed — the page is loaded from src/)
 */
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, consolePage, envelope, requestsArrived, openFirstRequest } from './console-page.mjs';

/** A response as the host hands it to the page (sourceFile is what Raw maps IDs by). */
const response = (n, status, data) => ({
    httpStatus: status === 'completed' ? 200 : 422, status, data,
    headers: { 'content-type': 'application/json' },
    metadata: { executionId: `exec_${n}`, sourceFile: `transaction-00${n}-response.json`, status, memberIndex: n, timestamp: '2026-09-26T10:00:00Z', responseTime: 40 + n }
});

/** The Raw summaries: the real execution IDs, and which input rows built each request. */
const summaries = (count) => envelope('console.raw_tab_data_response', {
    transactions: Array.from({ length: count }, (_, i) => ({
        executionId: `exec_${i + 1}`, status: 'completed',
        responseFile: `/runs/transaction-00${i + 1}-response.json`, requestFile: `/runs/transaction-00${i + 1}-request.json`,
        rowStart: i + 1, rows: 1, reprocessCount: 0
    }))
});

const content = (items) => envelope('console.raw_transaction_content_response', { contents: items });

async function openConsole(page, { reportType, batchId = '', executionId = '', endpoint }) {
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    const file = join(ROOT, `.dev-local/console-harness-raw-${reportType}.html`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, consolePage({ reportType, batchId, executionId }));
    await page.goto(pathToFileURL(file).href);
    await page.waitForFunction(() => !!window.dynamicReportManager);
    await page.evaluate(text => { document.getElementById('info-endpoint').textContent = text; }, endpoint);
    return pageErrors;
}

/** The whole text a pane of the transaction window holds: the <pre>'s, or the editor's once Monaco has loaded. */
const paneText = (page, part) => page.evaluate(part => {
    const holder = document.querySelector(`dbmn-transaction[window] .dbmn-tx-pane[data-part="${part}"] .dbmn-tx-editor`);
    const pre = holder && holder.querySelector('.dbmn-tx-code');
    if (pre) return pre._dbmnText || '';
    // (the editor's own text: Monaco's models; the wrapper has no text of its own to ask)
    return holder && holder.dataset.editor === 'monaco' && window.monaco ? window.monaco.editor.getModels().map(m => m.getValue()).join('\n') : '';
}, part);

const send = (page, message) => page.evaluate(m => window.postMessage(m, '*'), message);
const posted = (page, type) => page.evaluate(t => window.__posted.filter(m => m.type === t), type);

test('one GET transaction (a finished run, opened): nothing opens by itself; its request, clicked, shows every part side by side', async ({ page }) => {
    const pageErrors = await openConsole(page, { reportType: 'individual', executionId: 'exec_1', endpoint: 'GET https://api.test/items' });
    await page.evaluate(r => window.dynamicReportManager.initialize({
        responses: [r], requests: [], logContent: [], metadata: { executionId: 'exec_1' }
    }), response(1, 'completed', { items: [{ sku: 'A' }] }));
    await requestsArrived(page);
    await page.waitForTimeout(400);
    const tx = page.locator('dbmn-transaction[window]');
    await expect(tx, 'a Run API just opens the Console (James, 2026-11-25)').toHaveCount(0);
    // (a finished run, opened: its data in front. A run that is going opens on Requests, below)
    await expect(page.locator('#run-heading .tab-item[data-tab="success"]')).toHaveClass(/active/);
    await openFirstRequest(page);
    await expect(tx).toHaveCount(1);
    await expect(tx.locator('.dbmn-tx-title')).toHaveText('Transaction #001');
    // (every part side by side, no Show buttons: a GET's request as its Details)
    await expect(tx.locator('.dbmn-tx-seg-btn')).toHaveCount(0);
    // (the text the pane holds, not the lines the editor has drawn: this harness has no styles, so the editor's box
    //  is a line high and Monaco draws only "{". The words on screen passed only while the <pre> was still there,
    //  before Monaco took its place; on a busy machine Monaco was first. Seen twice in the 3-worker lane, 2026-12-10)
    await expect.poll(() => paneText(page, 'response'), { timeout: 15_000 }).toContain('"sku"');
    await expect(tx.locator('.dbmn-tx-pane[data-part="request"]')).toHaveCount(1);
    expect(pageErrors, 'uncaught errors in the page').toEqual([]);
});

test('a Run API still running opens on Requests: Running, its Seconds right-aligned and running in hundredths', async ({ page }) => {
    const pageErrors = await openConsole(page, { reportType: 'individual', executionId: 'exec_1', endpoint: 'GET https://api.test/items' });
    await page.evaluate(() => {
        const started = new Date(Date.now() - 2500).toISOString();
        window.dynamicReportManager.initialize({ responses: [{ httpStatus: null, status: 'running', data: null, headers: {},
            metadata: { executionId: 'exec_1', status: 'running', memberIndex: 1, timestamp: started, responseTime: null } }], requests: [], logContent: [], metadata: { executionId: 'exec_1' } });
    });
    await requestsArrived(page);
    await expect(page.locator('#run-heading .tab-item[data-tab="requests"]')).toHaveClass(/active/);
    const row = page.locator('#requests-table .dbmn-table-body > tr:not(.dbmn-table-spacer)').first();
    await expect(row.locator('.raw-status-badge')).toHaveText('Running');
    const time = row.locator('td[data-col="timeMs"] .requests-elapsed');
    await expect(time).toHaveText(/^\d+\.\d\d$/);
    const seconds = async () => Number((await time.textContent()).replace('s', ''));
    // (alive: it moves within a fraction of a second, not once a second; James, 2026-12-10)
    const first = await seconds();
    await expect.poll(seconds, { timeout: 400, intervals: [50] }).toBeGreaterThan(first);
    // (right-aligned like a finished time, and only the number: no " …" after it)
    await expect(row.locator('td[data-col="timeMs"]')).toHaveClass(/text-right/);
    expect(await time.evaluate(el => getComputedStyle(el, '::after').content)).toMatch(/^(none|normal)$/);
    expect(pageErrors, 'uncaught errors in the page').toEqual([]);
});

test('a Run API, running when its Console opened: its answer lands and the Console stays on Requests', async ({ page }) => {
    const pageErrors = await openConsole(page, { reportType: 'individual', executionId: 'exec_1', endpoint: 'GET https://api.test/items' });
    await page.evaluate(() => window.dynamicReportManager.initialize({ responses: [{ httpStatus: null, status: 'running', data: null, headers: {},
        metadata: { executionId: 'exec_1', status: 'running', memberIndex: 1, timestamp: new Date().toISOString(), responseTime: null } }], requests: [], logContent: [], metadata: { executionId: 'exec_1' } }));
    await requestsArrived(page);
    await expect(page.locator('#run-heading .tab-item[data-tab="requests"]')).toHaveClass(/active/);
    // Its answer: the run's data read again, as the host sends it when the run finishes
    await page.evaluate(r => window.dynamicReportManager.initialize({
        responses: [r], requests: [], logContent: [], metadata: { executionId: 'exec_1' }
    }), response(1, 'completed', { items: [{ sku: 'A' }] }));
    await requestsArrived(page);
    await page.waitForTimeout(300);
    await expect(page.locator('#run-heading .tab-item[data-tab="requests"]'), 'still on Requests').toHaveClass(/active/);
    await expect(page.locator('dbmn-transaction[window]'), 'nothing opens by itself').toHaveCount(0);
    await expect(page.locator('#requests-table .dbmn-table-body > tr:not(.dbmn-table-spacer)')).toHaveCount(1);
    await expect(page.locator('#requests-table .raw-status-badge').first()).toHaveText('Completed');
    expect(pageErrors, 'uncaught errors in the page').toEqual([]);
});

test('Input tab: rows searched by their transaction\'s Result in the box (no drop-down), and right-click to the transaction', async ({ page }) => {
    const pageErrors = await openConsole(page, { reportType: 'batch', batchId: 'batch-1', endpoint: 'POST https://api.test/inventory' });
    // Three transactions of two rows each; the last two rows were never sent.
    await page.evaluate(rs => window.dynamicReportManager.initialize({
        responses: rs, requests: [], logContent: [], metadata: { batchId: 'batch-1' },
        inputData: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map(sku => ({ sku, uom: sku === 'C' ? 'XX' : 'EA' }))
    }), [response(1, 'completed', { ok: 1 }), response(2, 'error', { message: 'uom_check' }), response(3, 'running', null)]);

    await page.locator('.tab-item[data-tab="input"]').click();
    // The Result drop-down beside the box is gone (James, 2026-11-24: "kind of legacy"): the box searches @Result
    await expect(page.locator('#input-status-filter, #input-status-filter-wrap')).toHaveCount(0);
    const box = page.locator('#search-input');

    await expect.poll(() => posted(page, 'console.get_raw_tab_data').then(p => p.length)).toBe(1);
    await send(page, envelope('console.raw_tab_data_response', {
        transactions: [1, 2, 3].map(n => ({
            executionId: `exec_${n}`, status: 'completed', rowStart: (n - 1) * 2 + 1, rows: 2,
            responseFile: `/runs/transaction-00${n}-response.json`, requestFile: `/runs/transaction-00${n}-request.json`
        }))
    }));

    await expect(page.locator('#console-table thead th').first()).toHaveText('Result');
    await expect(page.locator('#console-table .dbmn-table-body > tr.data-row')).toHaveCount(8);

    await box.fill('@Result=Error');
    const rows = page.locator('#console-table .dbmn-table-body > tr.data-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).locator('td').nth(0)).toHaveText('Error');
    await expect(rows.nth(0).locator('td').nth(1)).toHaveText('C');

    // The search goes with the export, and no status filter of its own
    await page.evaluate(() => window.dynamicReportManager.exportCurrentTab('excel'));
    const exports = await posted(page, 'console.export_data');
    expect(exports.at(-1).payload.searchTerm).toBe('@Result=Error');
    expect(exports.at(-1).payload.inputStatusFilter).toBeUndefined();

    // Right-click an Input row → its full transaction, with its input rows (rows 3 and 4: C and D)
    await rows.nth(0).locator('td').first().click({ button: 'right' });
    await expect(page.locator('.raw-context-menu-item')).toHaveText(['View full transaction', 'Reprocess']);
    await page.locator('.raw-context-menu-item[data-action="view"]').click();
    const tx = page.locator('dbmn-transaction[window]');
    await expect(tx.locator('.dbmn-tx-title')).toHaveText('Transaction #002');
    // (its input rows beside its request and response)
    await expect(tx.locator('.dbmn-tx-input')).toContainText('XX', { timeout: 15_000 });
    await page.keyboard.press('Escape');
    await expect(tx).toHaveCount(0);

    await box.fill('@Result="Not processed"');
    await expect(rows).toHaveCount(2);

    // The Input tab has the star in its box, as every tab: a search saved there is kept with the endpoint's Views
    await page.evaluate(() => { window.consoleSettings.currentEndpointId = 'endpoint-1'; });
    const star = page.locator('#console-saved');
    await expect(star).toBeVisible();
    await star.locator('.dbmn-saved-btn').click();
    await star.locator('.dbmn-saved-add').click();
    await star.locator('.dbmn-saved-name-input').fill('Never sent');
    await star.locator('.dbmn-saved-name-input').press('Enter');
    await expect(star.locator('.dbmn-saved-btn')).toHaveClass(/is-saved/);
    await expect.poll(async () => {
        const saves = await posted(page, 'console.save_settings');
        const last = saves.at(-1);
        return last && last.payload && last.payload.settings && last.payload.settings.input;
    }).toEqual({ activeView: '', views: [], searches: [{ name: 'Never sent', text: '@Result="Not processed"' }] });
    await page.keyboard.press('Escape');
    await rows.nth(0).locator('td').first().click({ button: 'right' });
    await expect(page.locator('.raw-context-menu'), 'a row never sent has no transaction').toHaveCount(0);
    expect(pageErrors, 'uncaught errors in the page').toEqual([]);
});

test('right-click an Error row: its full transaction, with its input row, reason and Reprocess with its real ID', async ({ page }) => {
    const pageErrors = await openConsole(page, { reportType: 'batch', batchId: 'batch-1', endpoint: 'POST https://api.test/inventory' });
    await page.evaluate(rs => window.dynamicReportManager.initialize({
        responses: rs, requests: [], logContent: [], metadata: { batchId: 'batch-1' },
        inputData: [{ sku: 'A', uom: 'EA' }, { sku: 'B', uom: 'EA' }, { sku: 'C', uom: 'XX' }]
    }), [response(1, 'completed', { ok: 1 }), response(2, 'completed', { ok: 1 }), response(3, 'error', { message: 'violates check constraint "uom_check"' })]);
    // (the run's record: each request's real ID and input rows, as the host sends it)
    await send(page, summaries(3));

    // Completed rows offer View full transaction only
    await page.locator('.tab-item[data-tab="success"]').click();
    await page.locator('#console-table .dbmn-table-body > tr.data-row').first().click({ button: 'right' });
    await expect(page.locator('.raw-context-menu-item')).toHaveText(['View full transaction']);
    await page.keyboard.press('Escape');
    await expect(page.locator('.raw-context-menu')).toHaveCount(0);

    // Error rows offer View full transaction and Reprocess
    await page.locator('.tab-item[data-tab="errors"]').click();
    // (in view first: a scroll closes the menu, and the page's scroll to the row would land just after it opens)
    const errorRow = page.locator('#console-table .dbmn-table-body > tr.data-row').first();
    await errorRow.scrollIntoViewIfNeeded();
    await page.waitForTimeout(100);
    await errorRow.click({ button: 'right' });
    await expect(page.locator('.raw-context-menu-item')).toHaveText(['View full transaction', 'Reprocess']);
    await page.locator('.raw-context-menu-item[data-action="view"]').click();

    const tx = page.locator('dbmn-transaction[window]');
    await expect(tx.locator('.dbmn-tx-title')).toHaveText('Transaction #003');
    await expect(tx.locator('.dbmn-tx-head .raw-status-badge')).toHaveText('Error');
    // (why it failed, as the Error tab says it: the fixture has no error message of its own, so its HTTP status; on the
    //  code, when pointed at, not a line under the heading. James, 2026-12-19)
    await expect(tx.locator('.raw-card-reason')).toHaveCount(0);
    await expect(tx.locator('.dbmn-tx-head .raw-http-status')).toHaveAttribute('title', /HTTP 422/);
    // its input row (the design system's table), shown though no other tab was opened
    await expect(tx.locator('.dbmn-tx-input')).toContainText('XX', { timeout: 15_000 });
    // ⤢ zooms each part, and back
    for (const part of ['request', 'response', 'input']) {
        await tx.locator(`.dbmn-tx-pane[data-part="${part}"] .dbmn-tx-max`).click();
        await expect(tx.locator('.dbmn-tx-pane:not([hidden])')).toHaveCount(1);
        await tx.locator(`.dbmn-tx-pane[data-part="${part}"] .dbmn-tx-max`).click();
        await expect(tx.locator('.dbmn-tx-pane:not([hidden])')).toHaveCount(3);
    }
    await tx.locator('.dbmn-tx-reprocess').click();
    const retries = await posted(page, 'retryMember');
    // (with its number: the host keeps each send as a version of it. James, 2026-12-19)
    expect(retries.map(m => m.payload)).toEqual([{ executionId: 'exec_3', batchId: 'batch-1', n: 3 }]);

    // The result comes back through the live update: the open window follows it (as Raw's card did)
    const done = response(3, 'completed', { ok: 1 });
    await send(page, { type: 'batch_member_result_update', payload: { result: done, classification: 'success', batchId: 'batch-1', totalMembers: 3 } });
    await expect(tx.locator('.dbmn-tx-head .raw-status-badge')).toHaveText('Completed', { timeout: 10_000 });

    // ⤢ fills the window with a pane; the first Esc puts it back, the second closes the window
    const pane = () => tx.locator('.dbmn-tx-pane[data-part="response"]');
    await pane().locator('.dbmn-tx-max').click();
    await expect(pane()).toHaveClass(/is-max/);
    await page.keyboard.press('Escape');
    await expect(pane()).not.toHaveClass(/is-max/);
    await expect(tx, 'the first Esc only puts the pane back').toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(tx).toHaveCount(0);
    expect(pageErrors, 'uncaught errors in the page').toEqual([]);
});

test('Input tab: the Result heading has the status filter Requests\' Status has: a line per status with its count, and only the ticked rows', async ({ page }) => {
    const pageErrors = await openConsole(page, { reportType: 'batch', batchId: 'batch-1', endpoint: 'POST https://api.test/inventory' });
    // Three transactions of two rows each (completed, error, running); the last two rows were never sent
    await page.evaluate(rs => window.dynamicReportManager.initialize({
        responses: rs, requests: [], logContent: [], metadata: { batchId: 'batch-1' },
        inputData: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map(sku => ({ sku, uom: 'EA' }))
    }), [response(1, 'completed', { ok: 1 }), response(2, 'error', { message: 'uom_check' }), response(3, 'running', null)]);
    await page.locator('.tab-item[data-tab="input"]').click();
    await expect.poll(() => posted(page, 'console.get_raw_tab_data').then(p => p.length)).toBe(1);
    await send(page, envelope('console.raw_tab_data_response', {
        transactions: [1, 2, 3].map(n => ({
            executionId: `exec_${n}`, status: 'completed', rowStart: (n - 1) * 2 + 1, rows: 2,
            responseFile: `/runs/transaction-00${n}-response.json`, requestFile: `/runs/transaction-00${n}-request.json`
        }))
    }));
    const rows = page.locator('#console-table .dbmn-table-body > tr.data-row');
    await expect(rows).toHaveCount(8);

    // The heading's ▾ opens the shared filter menu: the statuses the rows have, in order, each with its count
    await page.locator('#console-table thead th[data-col="Result"] .dbmn-head-btn').click();
    const menu = page.locator('.dbmn-filter-menu');
    await expect(menu).toBeVisible();
    const lines = menu.locator('.dbmn-filter-line:not(.dbmn-filter-heading)');
    await expect.poll(() => lines.evaluateAll(ls => ls.map(l => l.textContent.replace(/\s+/g, ' ').trim()).map(t => t.replace(/^.*?(Completed|Error|Running|Not processed)/, '$1'))))
        .toEqual(['Completed2', 'Error2', 'Running2', 'Not processed2']);

    // Only Error: its two rows, and the heading says a filter is on
    await menu.locator('.dbmn-filter-line', { hasText: 'Error' }).locator('.dbmn-filter-only input').click();
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).locator('td').nth(0)).toHaveText('Error');
    await expect(rows.nth(0).locator('td').nth(1)).toHaveText('C');
    // Running as well: four rows, in the file's order
    await menu.locator('.dbmn-filter-line', { hasText: 'Running' }).locator('.dbmn-filter-control input').first().click();
    await expect(rows).toHaveCount(4);
    await expect.poll(() => rows.evaluateAll(rs => rs.map(r => r.children[1].textContent))).toEqual(['C', 'D', 'E', 'F']);
    await page.keyboard.press('Escape');
    // The export and the copy take the filter with them (James, 2026-12-09: "all filters should apply to export and copy")
    await page.evaluate(() => window.dynamicReportManager.exportCurrentTab('excel'));
    expect((await posted(page, 'console.export_data')).at(-1).payload.inputStatusFilter).toEqual(['error', 'running']);
    await page.evaluate(() => window.dynamicReportManager.exportToClipboard('csv'));
    expect((await posted(page, 'console.export_to_clipboard')).at(-1).payload.inputStatusFilter).toEqual(['error', 'running']);
    // The search still works inside what the filter shows
    await page.locator('#search-input').fill('@sku=D');
    await expect(rows).toHaveCount(1);
    expect(pageErrors, 'uncaught errors in the page').toEqual([]);
});
