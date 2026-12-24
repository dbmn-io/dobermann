/**
 * #62 (was #428's test failures) on the REAL Console page: a 200 that a response rule flagged is named everywhere it
 * is seen. Error or Warning beside the 200 on Requests, the reason it read and the rule (and where it is saved) in its
 * window, each its own line in the Status filter, and on the Error tab Reason first, then Severity and Rule. A live
 * result lands on the Error tab at once, never counted under Completed first.
 *
 *   npm run test:e2e:console      (no backend needed — the page is loaded from src/)
 */
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, consolePage, envelope, openFirstRequest, requestsArrived } from './console-page.mjs';

const BATCH = 'batch-62';
// (FailedRecords empty, as OK_BODY's: one with items makes the Error tab's default view open that list, where the rows
//  without one are left out: the app's view, not what this spec is about)
const FAILED_BODY = { success: true, data: { TotalCount: 100, FailedRecords: [], FailedCount: 1, SuccessCount: 99 }, statusCode: 'OK' };
const OK_BODY = { success: true, data: { TotalCount: 100, FailedRecords: [], FailedCount: 0, SuccessCount: 100 }, statusCode: 'OK' };
const ERROR_RULE = { when: '@data.FailedCount>0', flag: 'error', savedOn: 'system' };
const WARNING_RULE = { when: '@messages.Type=WARN', flag: 'warning', savedOn: 'endpoint' };

// (as the engine saves them: an Error and a Warning are both status error, the rule on the request says which)
const response = (n, kind) => {
    const status = kind === 'completed' ? 'completed' : 'error';
    const metadata = { executionId: `exec_${n}`, sourceFile: `transaction-00${n}-response.json`, status, memberIndex: n, timestamp: '2026-12-15T05:05:43Z', responseTime: 480 };
    if (kind === 'rule-error') Object.assign(metadata, { testStatus: 'failed', errorMessage: 'Item A1 is locked', rule: ERROR_RULE });
    if (kind === 'rule-warning') Object.assign(metadata, { testStatus: 'failed', errorMessage: 'Description cut to 50 characters', rule: WARNING_RULE });
    if (kind === 'server-error') Object.assign(metadata, { errorMessage: 'HTTP 400: Bad Request' });
    return {
        httpStatus: kind === 'server-error' ? 400 : 200, status,
        data: kind === 'server-error' ? { message: 'ItemId is required' } : kind === 'rule-error' ? FAILED_BODY : OK_BODY,
        headers: { 'content-type': 'application/json' }, metadata
    };
};

async function openConsole(page) {
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    const file = join(ROOT, '.dev-local/console-harness-response-rules.html');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, consolePage({ reportType: 'batch', batchId: BATCH, executionId: BATCH, styles: true }));
    await page.goto(pathToFileURL(file).href);
    await page.waitForFunction(() => !!window.dynamicReportManager);
    return pageErrors;
}

const send = (page, message) => page.evaluate(m => window.postMessage(m, '*'), message);

/** Load rows as a reopened Console does. The harness has no host to lift the loading overlay. */
const load = (page, rows) => page.evaluate(r => {
    window.dynamicReportManager.initialize({ responses: r, requests: [], logContent: [] });
    document.getElementById('loading-overlay')?.classList.add('hidden');
}, rows);

test('a 200 a rule flagged: Error or Warning on Requests, the rule in its window, Severity and Rule on the Error tab', async ({ page }) => {
    const pageErrors = await openConsole(page);
    const rows = [response(1, 'completed'), response(2, 'rule-error'), response(3, 'rule-warning'), response(4, 'server-error')];
    await load(page, rows);

    // (a Warning is on the Error tab too: only its severity differs)
    await expect(page.locator('.tab-count[data-tab="errors"]')).toHaveText('3');
    await expect(page.locator('.tab-count[data-tab="success"]')).toHaveText('1');

    await requestsArrived(page);
    await page.locator('.tab-item[data-tab="requests"]').click();
    const reqRows = page.locator('#requests-table .dbmn-table-body > tr:not(.dbmn-table-spacer)');
    await expect(reqRows).toHaveCount(4, { timeout: 15_000 });
    const reqRow = n => reqRows.nth(n - 1);
    await expect(reqRow(2).locator('.raw-status-badge')).toHaveText(/^error$/i);
    await expect(reqRow(2)).toContainText('200');
    await expect(reqRow(3).locator('.raw-status-badge')).toHaveText(/^warning$/i);
    await expect(reqRow(3)).toContainText('200');
    await expect(reqRow(4).locator('.raw-status-badge')).toHaveText(/^error$/i);
    await expect(page.locator('#requests-table .raw-status-badge', { hasText: /test failed/i })).toHaveCount(0);

    const tx = page.locator('dbmn-transaction[window]');
    const open = async n => { await reqRow(n).locator('td').first().click(); await expect(tx).toHaveCount(1); };
    const close = async () => { await page.keyboard.press('Escape'); await expect(tx).toHaveCount(0); };
    await open(2);
    await expect(tx.locator('.raw-card-reason-text')).toHaveText('Item A1 is locked');
    await expect(tx.locator('.raw-card-reason-note')).toContainText('The server answered 200');
    await expect(tx.locator('.raw-card-reason-note')).toContainText("the System's rule");
    await expect(tx.locator('.dbmn-tx-rule')).toHaveText('@data.FailedCount>0');
    await close();
    await open(3);
    await expect(tx.locator('.raw-card-reason-text')).toHaveText('Description cut to 50 characters');
    await expect(tx.locator('.dbmn-tx-rule')).toHaveText('@messages.Type=WARN');
    await expect(tx.locator('.raw-card-reason-note')).toContainText("this endpoint's rule");
    await close();
    await open(4);
    // (a plain HTTP error: no reason line, its code says why when pointed at. James, 2026-12-19)
    await expect(tx.locator('.raw-card-reason')).toHaveCount(0);
    await expect(tx.locator('.dbmn-tx-head .raw-http-status')).toHaveAttribute('title', /HTTP 400: Bad Request/);
    await close();
    await open(1);
    await expect(tx.locator('.raw-card-reason')).toHaveCount(0);
    await close();

    // The Status filter: Warning its own line, counted; Error is the server's error and the rule's Error
    await page.locator('#requests-table thead th[data-col="status"] .dbmn-head-btn').click();
    const menu = page.locator('.dbmn-filter-menu');
    const lines = () => menu.locator('.dbmn-filter-line:not(.dbmn-filter-heading)').evaluateAll(ls => ls.map(l => `${l.querySelector('.dbmn-filter-name').textContent.trim()} ${l.querySelector('.dbmn-filter-count').textContent.trim()}`));
    await expect.poll(lines).toEqual(expect.arrayContaining(['Completed 1', 'Error 2', 'Warning 1']));
    await menu.locator('.dbmn-filter-line', { hasText: 'Warning' }).locator('.dbmn-filter-only input').click();
    await expect(reqRows).toHaveCount(1);
    await expect(reqRows.first().locator('.raw-status-badge')).toHaveText(/^warning$/i);
    await page.keyboard.press('Escape');

    // Errors seen on Requests, filtered, not by going to the Error tab (James, 2026-12-15): Reason and Rule beside them
    await page.locator('#requests-table thead th[data-col="status"] .dbmn-head-btn').click();
    await menu.locator('.dbmn-filter-line', { hasText: /^Error/ }).locator('input').first().check();
    await page.keyboard.press('Escape');
    await expect(reqRows).toHaveCount(3);
    await expect(page.locator('#requests-table thead th[data-col="reason"]')).toHaveCount(1);
    await expect(page.locator('#requests-table thead th[data-col="rule"]')).toHaveCount(1);
    const seen = await reqRows.evaluateAll(trs => trs.map(tr => [tr.querySelector('td[data-col="reason"]')?.textContent.trim(), tr.querySelector('td[data-col="rule"]')?.textContent.trim()]));
    expect(seen).toEqual([
        ['Item A1 is locked', '@data.FailedCount>0'],
        ['Description cut to 50 characters', '@messages.Type=WARN'],
        ['HTTP 400: Bad Request', '']
    ]);
    await page.screenshot({ path: join(ROOT, '.dev-local/62-requests-rules.png'), fullPage: true });

    // The Error tab shows them too

    // (Reason first, then Severity and Rule)
    await page.locator('.tab-item[data-tab="errors"]').click();
    const heads = await page.locator('#console-table thead th .column-name').evaluateAll(ths => ths.slice(0, 3).map(th => th.textContent.trim()));
    expect(heads).toEqual(['Reason', 'Severity', 'Rule']);
    const cells = await page.locator('#console-table .dbmn-table-body > tr.data-row').evaluateAll(trs => trs.map(tr => [...tr.querySelectorAll('td')].slice(0, 3).map(td => td.textContent.trim())));
    expect(cells).toEqual([
        ['Item A1 is locked', 'Error', '@data.FailedCount>0'],
        ['Description cut to 50 characters', 'Warning', '@messages.Type=WARN'],
        ['HTTP 400: Bad Request', '', '']
    ]);
    await page.screenshot({ path: join(ROOT, '.dev-local/62-error-tab.png'), fullPage: true });

    // They are the View's columns: Reason moved after httpStatus stays there when the table is drawn again, and
    // Rule hidden stays hidden (James, 2026-12-16: "Why can't I move the reason column")
    const allHeads = () => page.locator('#console-table thead th .column-name').evaluateAll(ths => ths.map(th => th.textContent.trim()));
    const order = await page.locator('#console-table thead th[data-col]').evaluateAll(ths => ths.map(th => th.dataset.col));
    const moved = order.filter(id => id !== '__reason');
    moved.splice(moved.indexOf('httpStatus') + 1, 0, '__reason');
    const table = page.locator('#console-table');
    await table.evaluate((el, o) => el.dispatchEvent(new CustomEvent('dbmn-table-layout', { detail: { change: 'moved', id: '__reason', layout: { order: o } } })), moved);
    await table.evaluate(el => el.dispatchEvent(new CustomEvent('dbmn-table-layout', { detail: { change: 'removed', id: '__rule' } })));
    await page.evaluate(() => window.dynamicReportManager.extractAndRender('errors', null, {}));
    const after = await allHeads();
    expect(after.indexOf('Reason')).toBe(after.indexOf('httpStatus') + 1);
    expect(after).not.toContain('Rule');
    expect(after[0]).toBe('Severity');

    expect(pageErrors, 'uncaught errors in the page').toEqual([]);
});

test('live: a request a rule flagged goes straight to Error, never counted under Completed first', async ({ page }) => {
    const pageErrors = await openConsole(page);
    await load(page, [response(1, 'completed')]);
    const badge = tab => page.locator(`.tab-count[data-tab="${tab}"]`);
    await expect(badge('success')).toHaveText('1');

    const seen = new Set();
    for (const [n, kind] of [[2, 'rule-error'], [3, 'rule-warning'], [4, 'rule-error']]) {
        await send(page, envelope('batch_member_result_update', { result: response(n, kind), classification: 'errors', memberIndex: n, totalMembers: 4, batchId: BATCH }));
        await page.waitForTimeout(30);
        seen.add(await badge('success').textContent());
    }
    expect([...seen], 'Completed never counted them').toEqual(['1']);
    await expect(badge('errors')).toHaveText('3');

    await requestsArrived(page);
    await page.locator('.tab-item[data-tab="requests"]').click();
    const reqRows = page.locator('#requests-table .dbmn-table-body > tr:not(.dbmn-table-spacer)');
    await expect(reqRows.nth(2).locator('.raw-status-badge')).toHaveText(/^warning$/i, { timeout: 15_000 });
    await expect(reqRows.nth(1).locator('.raw-status-badge')).toHaveText(/^error$/i);
    expect(pageErrors, 'uncaught errors in the page').toEqual([]);
});

test('right-click a key in a response: "Create a rule for <key>…" asks the host, with the rule written for it', async ({ page }) => {
    const pageErrors = await openConsole(page);
    await load(page, [response(1, 'completed'), response(2, 'rule-error')]);
    await requestsArrived(page);
    await page.locator('.tab-item[data-tab="requests"]').click();
    const reqRows = page.locator('#requests-table .dbmn-table-body > tr:not(.dbmn-table-spacer)');
    await expect(reqRows).toHaveCount(2, { timeout: 15_000 });
    await reqRows.nth(1).locator('td').first().click();
    const tx = page.locator('dbmn-transaction[window]');
    await expect(tx).toHaveCount(1);

    // (the response's text, Monaco's or the plain one before it loads: its FailedCount key)
    const pane = tx.locator('.dbmn-tx-pane[data-part="response"]');
    const key = pane.getByText('"FailedCount"', { exact: false }).first();
    await expect(key).toBeVisible({ timeout: 15_000 });
    await key.click({ button: 'right' });
    const item = page.locator('.dbmn-context-menu [role="menuitem"], .dbmn-context-menu-item').filter({ hasText: 'Create a rule for FailedCount' });
    await expect(item).toHaveCount(1);
    await page.screenshot({ path: join(ROOT, '.dev-local/62-create-rule-menu.png') });
    await item.click();

    const asked = await page.evaluate(() => window.__posted.filter(m => m.type === 'console.rules.create').map(m => m.payload));
    expect(asked).toEqual([{ executionId: 'exec_2', path: ['data', 'FailedCount'], name: 'FailedCount', when: '@data.FailedCount>0', reason: null }]);
    expect(pageErrors, 'uncaught errors in the page').toEqual([]);
});

test('the footer\'s Rules: the run\'s rules counted on the button, the list in a window, and Check this run', async ({ page }) => {
    const pageErrors = await openConsole(page);
    await load(page, [response(1, 'completed'), response(2, 'rule-error')]);
    const button = page.locator('#rules-btn');
    // Asked for at once; hidden until the host says the run's endpoint is saved here
    await expect.poll(() => page.evaluate(() => window.__posted.filter(m => m.type === 'console.rules.get').length)).toBeGreaterThan(0);
    await expect(button).toBeHidden();
    await send(page, { type: 'rules.view', endpointId: 'ep-1', view: { scope: 'endpoint', endpoint: { id: 'ep-1', name: 'Item facility config' }, system: { id: 'sys', name: 'erp' }, rows: [
        { id: 'r1', when: '@data.FailedCount>0', flag: 'error', enabled: true, place: 'system', placeName: 'erp', own: false, overriddenHere: false },
        { id: 'r2', when: '@success=false', flag: 'warning', enabled: true, place: 'endpoint', placeName: 'Item facility config', own: true, overriddenHere: false },
        { id: 'r3', when: '@x=1', flag: 'error', enabled: false, place: 'endpoint', placeName: 'Item facility config', own: true, overriddenHere: false }
    ] } });
    // (Rules is on Requests and Error only: this finished run opens on Completed)
    await page.locator('.tab-item[data-tab="requests"]').click();
    await expect(button).toBeVisible();
    await expect(button.locator('.rules-btn-count')).toHaveText('2');

    await button.click();
    const modal = page.locator('.dbmn-modal');
    await expect(modal).toContainText('Rules for Item facility config');
    await expect(modal.locator('.dbmn-rules-row:not(.dbmn-rules-head)')).toHaveCount(3);
    await modal.locator('.dbmn-rules-row[data-rule-id="r3"] input[type=checkbox]').check();
    expect(await page.evaluate(() => window.__posted.filter(m => m.type === 'console.rules.act').map(m => m.payload)))
        .toEqual([{ action: 'toggle', id: 'r3' }]);
    await page.screenshot({ path: join(ROOT, '.dev-local/62-console-rules.png') });
    await modal.getByRole('button', { name: 'Check this run' }).click();
    await expect.poll(() => page.evaluate(() => window.__posted.filter(m => m.type === 'console.rules.recheck').length)).toBe(1);

    // The keys the rules read are marked in a request's response; a click on one opens the rules over it
    // (James, 2026-12-16: "you definitely want to see where the rule applies … and then be able to view all rules from that spot")
    await expect(modal).toBeHidden();
    await openFirstRequest(page);
    const mark = page.locator('dbmn-transaction .dbmn-tx-rule-key').filter({ hasText: 'FailedCount' }).first();
    await expect(mark).toBeVisible();
    await page.screenshot({ path: join(ROOT, '.dev-local/62-rule-key-marked.png') });
    await mark.click();
    await expect(page.locator('.dbmn-modal').filter({ hasText: 'Rules for Item facility config' })).toBeVisible();
    expect(pageErrors).toEqual([]);
});

test('Rules is on the Requests and Error tabs only, and the footer doesn\'t move between tabs', async ({ page }) => {
    // (James, 2026-12-18: Rules on every tab confused people. Completed keeps Actions; no footer jumps.
    // Actions is on every tab of a batch since 2026-12-24, for Open input in Run)
    const pageErrors = await openConsole(page);
    await load(page, [response(1, 'completed'), response(2, 'rule-error')]);
    await requestsArrived(page);
    await send(page, { type: 'rules.view', endpointId: 'ep-1', view: { scope: 'endpoint', endpoint: { id: 'ep-1', name: 'Item facility config' }, system: { id: 'sys', name: 'erp' }, rows: [
        { id: 'r1', when: '@data.FailedCount>0', flag: 'error', enabled: true, place: 'system', placeName: 'erp', own: false, overriddenHere: false }
    ] } });
    const rules = page.locator('#rules-btn');
    const actions = page.locator('#console-actions-btn');
    const x = async locator => Math.round((await locator.boundingBox()).x);
    const tab = async id => { await page.locator(`.tab-item[data-tab="${id}"]`).click(); await expect(page.locator(`.tab-item[data-tab="${id}"]`)).toHaveClass(/active/); };

    await tab('requests');
    await expect(rules).toBeVisible();
    await expect(actions).toBeVisible();
    const rulesOnRequests = await x(rules);
    const actionsOnRequests = await x(actions);

    await tab('success');
    await expect(rules).toBeHidden();
    await expect(actions).toBeVisible();
    const actionsOnCompleted = await x(actions);
    expect(actionsOnCompleted).toBe(actionsOnRequests);

    await tab('errors');
    await expect(rules).toBeVisible();
    await expect(actions).toBeVisible();
    // the same places on every tab: Actions where Completed has it, Rules where Requests has it
    expect(await x(actions)).toBe(actionsOnCompleted);
    expect(await x(rules)).toBe(rulesOnRequests);
    await page.screenshot({ path: join(ROOT, '.dev-local/62-rules-on-error-tab.png') });

    await tab('requests');
    expect(await x(rules)).toBe(rulesOnRequests);
    expect(pageErrors).toEqual([]);
});
