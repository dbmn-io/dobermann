/**
 * Saved searches on the Console's Requests tab (James, 2026-11-25: a search such as `@status=error` "should be
 * saveable and listed here the same way" as the data tabs'), on the REAL Console page: the star in the Requests
 * box at its right end, the tab's list kept by the host with the endpoint's Views (console.views.searches), and a
 * picked one searching as typed.
 *
 *   npx playwright test --config e2e/console/playwright.config.mjs e2e/console/requests-saved-searches.spec.mjs
 */
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, consolePage, envelope, requestsArrived } from './console-page.mjs';

const BATCH_ID = '2026-12-10T01-00-00_saved';
const result = (i, ok) => ({
    httpStatus: ok ? 201 : 422, httpStatusText: ok ? 'Created' : 'Unprocessable', duration: 30, headers: { 'content-type': 'application/json' },
    data: ok ? { created: 1, sku: `SKU-${i}` } : { error: 'bad_quantity', sku: `SKU-${i}` },
    metadata: { executionId: `exec_${i}`, sourceFile: `transaction-${i}-response.json`, status: ok ? 'completed' : 'error', memberIndex: i, timestamp: '2026-12-10T01:00:00Z', responseTime: 30 },
    status: ok ? 'completed' : 'error'
});

async function open(page) {
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    const file = join(ROOT, '.dev-local/console-harness-requests-saved-searches.html');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, consolePage({ reportType: 'batch', batchId: BATCH_ID, executionId: BATCH_ID, statusDisplay: '✅ Completed', styles: true }));
    await page.setViewportSize({ width: 1300, height: 800 });
    await page.goto(pathToFileURL(file).href);
    await page.waitForFunction(() => !!window.dynamicReportManager && !!customElements.get('dbmn-saved-searches'));
    const post = m => page.evaluate(message => window.postMessage(message, '*'), m);
    await post(envelope('console.table_data_response', {
        rawData: { responses: [result(1, true), result(2, false), result(3, true), result(4, false)], inputData: [], metadata: { executionId: BATCH_ID, batchId: BATCH_ID, totalRows: 4, rows: '4' }, availablePaths: [], logContent: [], requestHeaders: {}, requestQueryParams: {} }
    }));
    await post({ type: 'REPORT_SETTINGS_LOADED', endpointId: 'endpoint-1', settings: null });
    await page.locator('#run-heading .tab-item[data-tab="requests"]').click();
    await requestsArrived(page);
    await expect(page.locator('#requests-table .dbmn-table-body > tr:not(.dbmn-table-spacer)')).toHaveCount(4);
    return { pageErrors, post };
}

test('the Requests box has the star; a search saved there goes to the host, and a picked one searches', async ({ page }) => {
    const { pageErrors, post } = await open(page);
    const saved = page.locator('#requests-table dbmn-saved-searches');
    const button = saved.locator('.dbmn-saved-btn');
    const box = page.locator('#requests-table .dbmn-table-tools input.search-input');
    const rows = page.locator('#requests-table .dbmn-table-body > tr:not(.dbmn-table-spacer)');
    // In the box at its right end, as on every other tab
    await expect(saved).toBeVisible();
    const boxAt = await box.boundingBox();
    const starAt = await button.boundingBox();
    expect(starAt.x + starAt.width).toBeLessThanOrEqual(boxAt.x + boxAt.width);
    expect(starAt.x).toBeGreaterThan(boxAt.x + boxAt.width - 46);
    // The endpoint known: the tab's list was asked for
    await expect.poll(() => page.evaluate(() => window.__posted.filter(m => m.type === 'console.views.list' && m.tab === 'requests').length)).toBeGreaterThan(0);

    // Save a search: the whole new list goes to the host
    await box.fill('@status=error');
    await expect(rows).toHaveCount(2);
    await button.click();
    await saved.locator('.dbmn-saved-add').click();
    await saved.locator('.dbmn-saved-name-input').fill('Failed');
    await saved.locator('.dbmn-saved-name-input').press('Enter');
    await expect(button).toHaveAttribute('title', 'Saved search: Failed');
    await expect.poll(() => page.evaluate(() => (window.__posted.filter(m => m.type === 'console.views.searches').pop() || {}).searches))
        .toEqual([{ name: 'Failed', text: '@status=error' }]);
    expect(await page.evaluate(() => window.__posted.filter(m => m.type === 'console.views.searches').pop().tab)).toBe('requests');

    // The host's list (as kept, with one saved in another Console of the endpoint): the star offers both
    await page.keyboard.press('Escape');
    await box.fill('');
    await expect(rows).toHaveCount(4);
    await post({ type: 'console.views', tab: 'requests', searches: [{ name: 'Failed', text: '@status=error' }, { name: 'Created', text: '@http=201' }] });
    await button.click();
    await expect(saved.locator('.dbmn-saved-pick')).toHaveCount(2);
    await saved.locator('.dbmn-saved-pick', { hasText: 'Created' }).click();
    await expect(box).toHaveValue('@http=201');
    await expect(rows).toHaveCount(2);
    await expect(button).toHaveAttribute('title', 'Saved search: Created');
    expect(pageErrors).toEqual([]);
});

test('Requests\' standard Views: All requests, Running, Errors, Completed; each writes its @status into the search, none can be edited', async ({ page }) => {
    const { pageErrors } = await open(page);
    const button = page.locator('#requests-view-btn');
    const rows = page.locator('#requests-table .dbmn-table-body > tr:not(.dbmn-table-spacer)');
    await expect(button).toBeEnabled();
    await expect(button.locator('.requests-view-name')).toHaveText('All requests');
    await button.click();
    const items = page.locator('.dbmn-context-menu-item');
    expect((await items.allTextContents()).map(t => t.trim())).toEqual(['All requests', 'Running', 'Errors', 'Completed']);
    const box = page.locator('#requests-table .dbmn-table-tools textarea, #requests-table .dbmn-table-tools input[type="search"], #requests-table .dbmn-table-tools input[type="text"]').first();
    await box.fill('placed');
    await items.filter({ hasText: 'Errors' }).click();
    await expect(button.locator('.requests-view-name')).toHaveText('Errors');
    // (James, 2026-12-17: a View is a search to build on or delete: the rest of what was typed stays)
    await expect(box).toHaveValue('placed @status=error|warning|cancelled');
    await box.fill('@status=error|warning|cancelled');
    await expect(rows).toHaveCount(2);
    await expect(page.locator('#requests-table .raw-status-badge').first()).toHaveText('Error');
    await button.click();
    await page.locator('.dbmn-context-menu-item', { hasText: 'Completed' }).click();
    await expect(box, 'one @status at a time: the View picked takes the last one\'s place').toHaveValue('@status=completed');
    await expect(rows).toHaveCount(2);
    await expect(page.locator('#requests-table .raw-status-badge').first()).toHaveText('Completed');
    await button.click();
    await page.locator('.dbmn-context-menu-item', { hasText: 'Running' }).click();
    // (none running: the table's one line says so, and no request is drawn)
    await expect(page.locator('#requests-table .dbmn-table-body td[data-col="n"]')).toHaveCount(0);
    await expect(page.locator('#requests-table .dbmn-table-body')).toContainText('No requests match the search.');
    await expect(button.locator('.requests-view-name')).toHaveText('Running');
    await button.click();
    await page.locator('.dbmn-context-menu-item', { hasText: 'All requests' }).click();
    await expect(button.locator('.requests-view-name')).toHaveText('All requests');
    await expect(box).toHaveValue('');
    await expect(rows).toHaveCount(4);
    // Typed by hand, the short name too, the button names the View it is
    await box.fill('@st=completed');
    await expect(button.locator('.requests-view-name')).toHaveText('Completed');
    await box.fill('');
    await expect(button.locator('.requests-view-name')).toHaveText('All requests');
    expect(pageErrors).toEqual([]);
});

test('a response header added as a column from its open-out list: one value per request, told to the host, taken out by its x', async ({ page }) => {
    const { pageErrors, post } = await open(page);
    const first = page.locator('#requests-table .dbmn-table-body > tr:not(.dbmn-table-spacer)').first();
    // The list stays as it is, each header's line with its own button
    await first.locator('td[data-col="responseHeaders"] .dbmn-nest-toggle').click();
    const line = page.locator('#requests-table td[data-col="responseHeaders"] .dbmn-nest-table tbody tr', { hasText: 'content-type' }).first();
    const add = line.locator('.requests-add-column');
    await expect(add).toHaveAttribute('title', 'Add content-type as a column');
    await add.click();
    const heading = page.locator('#requests-table thead th[data-col="added:responseHeaders:content-type"]');
    await expect(heading).toContainText('content-type');
    await expect(page.locator('#requests-table .dbmn-table-body > tr:not(.dbmn-table-spacer) > td[data-col="added:responseHeaders:content-type"]').first()).toHaveText('application/json');
    await expect(page.locator('#requests-table .dbmn-table-body > tr:not(.dbmn-table-spacer)')).toHaveCount(4);
    await expect.poll(() => page.evaluate(() => (window.__posted.filter(m => m.type === 'console.views.added').pop() || {}).added))
        .toEqual([{ from: 'responseHeaders', name: 'content-type' }]);
    // Its line now says it is a column
    await expect(page.locator('#requests-table td[data-col="responseHeaders"] .dbmn-nest-table tbody tr', { hasText: 'content-type' }).first().locator('.requests-add-column')).toBeDisabled();
    // The host's list (as kept for the endpoint) is the same: nothing is drawn again, the column stays
    await post({ type: 'console.views', tab: 'requests', added: [{ from: 'responseHeaders', name: 'content-type' }] });
    await expect(heading).toHaveCount(1);
    // Taken out by its x; the table's own columns have none
    await expect(page.locator('#requests-table thead th[data-col="status"] .col-hide-btn')).toHaveCount(0);
    await heading.hover();
    await heading.locator('.col-hide-btn').click();
    await expect(heading).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => (window.__posted.filter(m => m.type === 'console.views.added').pop() || {}).added)).toEqual([]);
    expect(pageErrors).toEqual([]);
});

test('an added column starts beside the list it came from; moved or resized, the table\'s order and widths go to the host and come back', async ({ page }) => {
    const { pageErrors, post } = await open(page);
    const ids = () => page.locator('#requests-table thead th[data-col]').evaluateAll(ths => ths.map(th => th.dataset.col));
    const first = page.locator('#requests-table .dbmn-table-body > tr:not(.dbmn-table-spacer)').first();
    await first.locator('td[data-col="responseHeaders"] .dbmn-nest-toggle').click();
    await page.locator('#requests-table td[data-col="responseHeaders"] .dbmn-nest-table tbody tr', { hasText: 'content-type' }).first().locator('.requests-add-column').click();
    const added = 'added:responseHeaders:content-type';
    // Straight after Response headers, not at the end (Reprocessed is still after it)
    await expect.poll(async () => { const all = await ids(); return all.indexOf(added) - all.indexOf('responseHeaders'); }).toBe(1);
    expect((await ids()).indexOf('reprocessCount')).toBeGreaterThan((await ids()).indexOf(added));
    // Moved by the person (the table's own move, as a drag ends): the whole order goes to the host
    await page.evaluate(id => { const t = document.querySelector('#requests-table').closest('dbmn-table') || document.querySelector('#requests-table dbmn-table') || document.querySelector('#requests-table'); const from = t.columns.findIndex(c => c.id === id); t._dragged = id; t._moveTo(from, 1); }, added);
    const kept = () => page.evaluate(() => (window.__posted.filter(m => m.type === 'console.views.layout').pop() || {}).layout);
    await expect.poll(async () => ((await kept()) || { order: [] }).order.indexOf(added)).toBe(1);
    expect((await ids()).indexOf(added)).toBe(1);
    // The Status filter set (a standard View) gives the table its columns again: the order stays
    await page.locator('#requests-view-btn').click();
    await page.locator('.dbmn-context-menu-item', { hasText: 'Completed' }).click();
    expect((await ids()).indexOf(added)).toBe(1);
    await page.locator('#requests-view-btn').click();
    await page.locator('.dbmn-context-menu-item', { hasText: 'All requests' }).click();
    // As the host hands it back when the Console is opened again: another order and a set width
    const order = (await ids()).filter(id => id !== added);
    order.splice(3, 0, added);
    await post({ type: 'console.views', tab: 'requests', added: [{ from: 'responseHeaders', name: 'content-type' }], layout: { order, widths: { [added]: 333 } } });
    await expect.poll(async () => (await ids()).indexOf(added)).toBe(3);
    await expect.poll(() => page.locator(`#requests-table thead th[data-col="${added}"]`).evaluate(th => Math.round(th.getBoundingClientRect().width))).toBe(333);
    // A run started from Run Batch: Review's drawn widths are put on every column at Execute (console.carryOn). They
    // are for the swap only: the next resize keeps the width the person set and the one kept before, not Review's
    await post({ type: 'console.carryOn', payload: { tab: 'requests', search: '', scrollTop: 0, sort: null, widths: { n: 77, status: 155, http: 88 } } });
    await expect.poll(() => page.locator('#requests-table thead th[data-col="status"]').evaluate(th => Math.round(th.getBoundingClientRect().width))).toBe(155);
    await expect.poll(async () => (await ids()).indexOf(added), 'the kept order stays').toBe(3);
    await page.evaluate(() => { const t = document.querySelector('#requests-table').closest('dbmn-table') || document.querySelector('#requests-table dbmn-table') || document.querySelector('#requests-table'); t._tell('resized', { id: 'sent', width: 201 }); });
    await expect.poll(async () => ((await kept()) || {}).widths).toEqual({ [added]: 333, sent: 201 });
    // The Views button still names the View picked, after all of that
    await page.locator('#requests-view-btn').click();
    await page.locator('.dbmn-context-menu-item', { hasText: 'Errors' }).click();
    await expect(page.locator('#requests-view-btn .requests-view-name')).toHaveText('Errors');
    expect(pageErrors).toEqual([]);
});
