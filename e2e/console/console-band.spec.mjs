/**
 * The REAL Console page in the screen band (James, 2026-11-24): at 2560 wide the tabs, the toolbar and the footer's
 * contents sit in the centred --dbmn-band (1280); its rows keep their own width. At 1280 nothing is squeezed.
 *
 *   npm run test:e2e:console      (no backend needed)
 */
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, consolePage, envelope } from './console-page.mjs';

async function open(p, width) {
    await p.setViewportSize({ width, height: 900 });
    const dir = join(ROOT, '.dev-local', 'console-band');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'console.html');
    writeFileSync(file, consolePage({ reportType: 'batch', batchId: 'b1', styles: true }));
    await p.goto(pathToFileURL(file).href);
    await p.waitForTimeout(300);
    return p.evaluate(() => {
        const box = el => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, width: b.width }; };
        const foot = document.querySelector('dbmn-footer');
        const kids = [...foot.children].filter(k => k.getBoundingClientRect().width > 0).map(k => k.getBoundingClientRect());
        return { tabs: box(document.getElementById('run-heading'))   /* (#464: the run heading holds the tabs) */, toolbar: box(document.getElementById('report-toolbar')),
            foot: { left: Math.min(...kids.map(k => k.left)), right: Math.max(...kids.map(k => k.right)) }, page: document.documentElement.scrollWidth };
    });
}

test('at 2560: the tabs, the toolbar and the footer in the centred 1280 band', async ({ page: p }) => {
    const m = await open(p, 2560);
    const lo = (2560 - 1280) / 2, hi = (2560 + 1280) / 2;
    for (const what of ['tabs', 'toolbar', 'foot']) {
        expect(m[what].left, `${what} starts inside the band`).toBeGreaterThanOrEqual(lo - 1);
        expect(m[what].right, `${what} ends inside the band`).toBeLessThanOrEqual(hi + 1);
        expect(m[what].left, `${what} near the band's left edge`).toBeLessThan(lo + 40);
    }
    await p.screenshot({ path: join(ROOT, '.dev-local', 'console-band', 'console-2560.png') });
});

test('at 1280: nothing squeezed, no sideways scroll', async ({ page: p }) => {
    const m = await open(p, 1280);
    expect(m.page).toBeLessThanOrEqual(1280);
    expect(m.toolbar.width, 'the screen\'s own side room only').toBeGreaterThanOrEqual(1280 - 40);
});

/** The table's rows (James, 2026-12-21: "Columns should be left aligned. as we add columns, or make wider, they grow to the right"). */
async function withRows(p, width, cols) {
    await p.setViewportSize({ width, height: 700 });
    const file = join(ROOT, '.dev-local', 'console-band', `rows-${cols}.html`);
    mkdirSync(join(ROOT, '.dev-local', 'console-band'), { recursive: true });
    writeFileSync(file, consolePage({ reportType: 'batch', executionId: 'band', statusDisplay: '✅ Completed', styles: true }));
    await p.goto(pathToFileURL(file).href);
    await p.waitForFunction(() => !!window.dynamicReportManager && !!window.ColumnHead);
    const rec = i => Object.fromEntries(Array.from({ length: cols }, (_, c) => [`field_${c}`, `A93625${i}${c}`]));
    const responses = [0, 1].map(i => ({ executionId: `band_${i}`, duration: 50, httpStatus: 200, httpStatusText: 'OK', headers: {},
        data: { data: Array.from({ length: 5 }, (_, k) => rec(i * 5 + k)) }, status: 'completed',
        metadata: { executionId: `band_${i}`, sourceFile: `transaction-00${i + 1}-response.json`, status: 'completed' } }));
    await p.evaluate(m => window.postMessage(m, '*'), envelope('console.table_data_response', { rawData: {
        responses, metadata: { executionId: 'band' }, availablePaths: [], logContent: [], requestHeaders: {}, requestQueryParams: {} } }, { success: true }));
    await p.waitForTimeout(50);
    await p.evaluate(m => window.postMessage(m, '*'), { type: 'REPORT_SETTINGS_LOADED', endpointId: 'endpoint-1', settings: null });
    await expect(p.locator('#console-table thead th').first()).toBeVisible();
    await p.waitForTimeout(300);
    return p.evaluate(() => {
        const box = s => { const b = document.querySelector(s).getBoundingClientRect(); return { left: Math.round(b.left), right: Math.round(b.right) }; };
        const kids = [...document.querySelector('dbmn-actions').children].filter(k => k.getBoundingClientRect().width > 0);
        const t = document.getElementById('console-table'), b = t.parentElement, cs = getComputedStyle(b), r = b.getBoundingClientRect(), tr = t.getBoundingClientRect();
        const inner = { left: r.left + parseFloat(cs.paddingLeft), right: r.right - parseFloat(cs.paddingRight) };
        return { table: { width: Math.round(tr.width), before: Math.round(tr.left - inner.left), after: Math.round(inner.right - tr.right) },
            views: box('#view-path-btn'), rows: box('#console-table .dbmn-table-scroll'), foot: Math.round(Math.min(...kids.map(k => k.getBoundingClientRect().left))),
            page: document.documentElement.scrollWidth };
    });
}

test('at 2560: the table starts under the Views button, as the footer\'s buttons do, and is wider to the right', async ({ page: p }) => {
    const m = await withRows(p, 2560, 7);
    expect(Math.abs(m.rows.left - m.views.left), 'first column under the Views button').toBeLessThanOrEqual(1);
    expect(Math.abs(m.foot - m.views.left), 'footer buttons under the Views button').toBeLessThanOrEqual(1);
    expect(m.rows.right, 'not stretched to the band').toBeLessThan(1920 - 100);
    await p.screenshot({ path: join(ROOT, '.dev-local', 'console-band', 'rows-2560.png') });
});

test('a table wider than the band is centred: it runs past the band evenly on both sides', async ({ page: p }) => {
    const m = await withRows(p, 1600, 14);
    expect(m.table.width, 'the case: wider than the 1280 band').toBeGreaterThan(1280);
    expect(m.rows.left, 'moved left of the band\'s edge').toBeLessThan(m.views.left);
    expect(Math.abs(m.table.before - m.table.after), 'even room left and right (James, 2026-12-22)').toBeLessThanOrEqual(2);
    expect(m.page, 'no sideways scroll of the page').toBeLessThanOrEqual(1600);
    await p.screenshot({ path: join(ROOT, '.dev-local', 'console-band', 'rows-wide-1600.png') });
});
