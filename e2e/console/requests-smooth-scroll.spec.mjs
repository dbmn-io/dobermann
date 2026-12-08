/**
 * Scrolling the Console's Requests and Completed tabs on a big batch shows rows, never blank space (James, 2026-12-09:
 * "still getting some blank rows when running back in request tab and completed … Request is still not great").
 *
 * Requests asked the host for 200 rows at a time as they scrolled into view, and let go of everything it held each
 * time the run moved on: a fast scroll outran the host's answers, and a live run blanked wherever it was scrolled to.
 * It now holds every request (a light record each, the responses being the page's own, as Completed's are), so a
 * scroll is drawn from memory like Completed's.
 *
 * Measured as a person sees it: a fast scroll, one jump a frame, and each frame how much of the table's window is
 * covered by drawn rows. The host takes 150 ms to answer, as the web app reading a run's files does. The run is made in
 * the page and kept modest (Requests: 1,000 requests of 10 records; Completed: 30,000 rows); James's own size, 100,000
 * rows, is the web lane's and the measured runs'.
 *
 *   npx playwright test --config e2e/console/playwright.config.mjs e2e/console/requests-smooth-scroll.spec.mjs
 */
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, consolePage, requestsArrived } from './console-page.mjs';

const BATCH_ID = '2026-12-09T01-00-00_smooth';
const REQUESTS = 1000;
/** Requests only previews a body: its cases need many requests, not big ones. Completed's need many rows: fewer requests. */
const REQUESTS_RECORDS = 10;
const COMPLETED_REQUESTS = 300;
const COMPLETED_RECORDS = 100;

// One case at a time: each holds a run in its page (2026-12-09: four at once, beside other lanes, ran a 3 GB scope out)
test.describe.configure({ mode: 'serial' });

/**
 * The run, made in the page (nothing large passes between the test and the page): `answered` requests answered with
 * `records` records each, as a paged GET's, the rest of `total` not sent yet (the page's stubs for them). The page
 * keeps window.__answer(i) to answer more as the run goes.
 */
async function open(page, { total, answered, records }) {
    await page.setViewportSize({ width: 1500, height: 1000 });
    const file = join(ROOT, '.dev-local/console-harness-requests-smooth.html');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, consolePage({ reportType: 'batch', batchId: BATCH_ID, executionId: BATCH_ID, statusDisplay: 'Running', styles: true }));
    await page.goto(pathToFileURL(file).href);
    await page.waitForFunction(() => !!window.dynamicReportManager);
    await page.evaluate(({ total, answered, records, batchId }) => {
        window.__requestsDelay = 150;   // (the host's answers take this long, as the web app reading a run's files)
        const FIELDS = ['id', 'sku', 'description', 'locationName', 'quantityOnHand', 'quantityAllocated', 'uom', 'status'];
        window.__answer = i => ({
            httpStatus: 200, httpStatusText: 'OK', headers: { 'content-type': 'application/json' }, status: 'completed',
            data: { page: i, data: Array.from({ length: records }, (_, r) => Object.fromEntries(FIELDS.map((f, k) => [f, k === 0 ? i * records + r : `${f}-${i}-${r}`]))) },
            metadata: { executionId: `exec_${i}`, status: 'completed', memberIndex: i, timestamp: '2026-12-09T01:00:00Z', responseTime: 40 }
        });
        const waiting = i => ({ httpStatus: '-', status: 'pending', data: null, metadata: { executionId: `exec_${i}`, status: 'pending', memberIndex: i } });
        const responses = Array.from({ length: total }, (_, k) => (k < answered ? window.__answer(k + 1) : waiting(k + 1)));
        window.postMessage({ type: 'console.table_data_response', source: 'extension', target: 'webview', payload: {
            rawData: { responses, metadata: { executionId: batchId, batchId, totalRows: total, rows: String(total) }, availablePaths: [], logContent: [], requestHeaders: {}, requestQueryParams: {} }
        } }, '*');
    }, { total, answered, records, batchId: BATCH_ID });
    await page.waitForFunction(() => window.dynamicReportManager.rawData && window.dynamicReportManager.rawData.responses.length > 0);
    await requestsArrived(page);
}

/** The Requests tab, its first rows in. */
async function requestsTab(page) {
    await page.locator('.tab-item[data-tab="requests"]').click();
    await expect(page.locator('#requests-table .dbmn-table-body > tr:not(.dbmn-table-spacer):not(.dbmn-table-waiting)').first()).toContainText('001', { timeout: 20_000 });
}

/**
 * A fast scroll of the table, down and back, a jump a frame, until FRAMES frames are seen and the end of the list has
 * been reached (or LIMIT_MS passes); each frame (before the next jump) how much of its window under the headings no
 * drawn row covers. A frame counts as blank past 10% of the window. Counted in frames, not time: a machine busy with
 * other lanes gives fewer frames a second, not a different answer. The jump is at least a thirtieth of the list, so
 * the end is reached within the frames counted.
 */
const FRAMES = 40;
const LIMIT_MS = 20_000;
function scrollAndWatch(page, table, step = 900) {
    return page.evaluate(({ table, step, frames, limit }) => new Promise(resolve => {
        const box = document.querySelector(`#${table} .dbmn-table-scroll`);
        const seen = { frames: 0, blank: 0, worst: 0, at: [], end: false };
        let dir = 1;
        const started = performance.now();
        // (the end as it was when the watch began: while results land the list may grow, and its end move on)
        const endAt = box.scrollHeight - box.clientHeight;
        const frame = () => {
            const r = box.getBoundingClientRect();
            const head = box.querySelector('thead');
            const top = Math.max(r.top, head ? head.getBoundingClientRect().bottom : r.top);
            const bottom = r.top + box.clientHeight;
            const rows = Array.from(box.querySelectorAll('.dbmn-table-body > tr:not(.dbmn-table-spacer):not(.dbmn-table-waiting)'))
                .map(tr => tr.getBoundingClientRect()).filter(b => b.bottom > top && b.top < bottom)
                .map(b => [Math.max(b.top, top), Math.min(b.bottom, bottom)]).sort((a, b) => a[0] - b[0]);
            let covered = 0, reach = top;
            for (const [a, b] of rows) { if (b > reach) { covered += b - Math.max(a, reach); reach = b; } }
            const blank = Math.max(0, 1 - covered / Math.max(1, bottom - top));
            seen.frames++;
            if (blank > 0.1) { seen.blank++; if (seen.at.length < 8) seen.at.push(Math.round(box.scrollTop)); }
            seen.worst = Math.max(seen.worst, blank);
            const max = box.scrollHeight - box.clientHeight;
            if (box.scrollTop >= Math.min(max, endAt) - 1) seen.end = true;
            if ((seen.frames >= frames && seen.end) || performance.now() - started > limit) {
                seen.worst = Math.round(seen.worst * 100);
                seen.ms = Math.round(performance.now() - started);
                seen.grew = Math.round(max - endAt);   // (how far the end moved while watching)
                resolve(seen);
                return;
            }
            const jump = Math.max(step, Math.ceil(max / 30));
            // (at the end: the box's own end, read as it is set, and counted there. Rows of different heights move the
            //  end a little as they are drawn, so a frame later it can be a few pixels on)
            if (box.scrollTop + jump * dir > max) {
                dir = -1;
                box.scrollTop = box.scrollHeight;
                if (box.scrollTop >= box.scrollHeight - box.clientHeight - 1) seen.end = true;
            }
            else if (box.scrollTop + jump * dir < 0) { dir = 1; box.scrollTop = 0; }
            else box.scrollTop += jump * dir;
            requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
    }), { table, step, frames: FRAMES, limit: LIMIT_MS });
}

/** What every case asserts of a scroll: enough frames seen, the end of the list reached, and no frame blank. */
function rowsAllTheWay(seen) {
    expect(seen.frames, `frames seen in ${seen.ms} ms`).toBeGreaterThanOrEqual(FRAMES);
    expect(seen.end, `the scroll reached the end of the list (it moved ${seen.grew}px while watched)`).toBe(true);
    expect(seen.blank, `frames with blank space (worst ${seen.worst}% of the window, at ${seen.at.join(', ')})`).toBe(0);
}

/** The run going on: every 250 ms twenty more requests answered, and the host saying the requests changed. */
function runOn(page, from, total) {
    return page.evaluate(({ from, total, batchId }) => {
        let next = from;
        window.__running = setInterval(() => {
            for (let k = 0; k < 20 && next <= total; k++, next++) {
                window.postMessage({ type: 'batch_member_result_update', source: 'extension', target: 'webview',
                    payload: { result: window.__answer(next), classification: 'success', memberIndex: next - 1, totalMembers: total, batchId } }, '*');
            }
            window.__requestsHost({ type: 'console.requests.arrived' });
        }, 250);
    }, { from, total, batchId: BATCH_ID });
}

test('a finished batch of 1,000 requests: a fast scroll of Requests shows rows all the way, never blank space', async ({ page }) => {
    test.setTimeout(120_000);
    await open(page, { total: REQUESTS, answered: REQUESTS, records: REQUESTS_RECORDS });
    await requestsTab(page);
    rowsAllTheWay(await scrollAndWatch(page, 'requests-table'));
});

test('a finished batch: Completed\'s 30,000 rows scroll the same way, rows all the way', async ({ page }) => {
    test.setTimeout(120_000);
    await open(page, { total: COMPLETED_REQUESTS, answered: COMPLETED_REQUESTS, records: COMPLETED_RECORDS });
    await page.waitForFunction(() => window.dynamicReportManager.tabExists('success'));
    await page.evaluate(() => window.dynamicReportManager.switchTab('success'));
    await page.waitForFunction(n => document.getElementById('console-table').rows.length === n, COMPLETED_REQUESTS * COMPLETED_RECORDS, { timeout: 60_000 });
    rowsAllTheWay(await scrollAndWatch(page, 'console-table', 4000));
});

test('a batch running: Requests scrolled fast while results land shows rows all the way, never blank space', async ({ page }) => {
    test.setTimeout(120_000);
    await open(page, { total: REQUESTS, answered: 300, records: REQUESTS_RECORDS });
    await requestsTab(page);
    await runOn(page, 301, REQUESTS);
    const seen = await scrollAndWatch(page, 'requests-table');
    await page.evaluate(() => clearInterval(window.__running));
    rowsAllTheWay(seen);
    // (and the rows say what the run did: the last answered is Completed in the table)
    const answered = await page.evaluate(() => window.dynamicReportManager.rawData.responses.filter(r => r.status === 'completed').length);
    expect(answered).toBeGreaterThan(300);
});

test('a batch running: Completed scrolled fast while results land shows rows all the way', async ({ page }) => {
    test.setTimeout(120_000);
    await open(page, { total: COMPLETED_REQUESTS, answered: 100, records: COMPLETED_RECORDS });
    await page.waitForFunction(() => window.dynamicReportManager.tabExists('success'));
    await page.evaluate(() => window.dynamicReportManager.switchTab('success'));
    await page.waitForFunction(n => document.getElementById('console-table').rows.length >= n, 100 * COMPLETED_RECORDS, { timeout: 60_000 });
    await runOn(page, 101, COMPLETED_REQUESTS);
    const seen = await scrollAndWatch(page, 'console-table', 3000);
    await page.evaluate(() => clearInterval(window.__running));
    rowsAllTheWay(seen);
});
