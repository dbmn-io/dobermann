/**
 * <dbmn-table>'s widths when there is room, and when its box widens (James, 2026-11-24, Query Results on an
 * ultrawide): a column the screen draws itself (Compact's value and the other run's coloured pill) was held to 420px
 * and its pill cut off; and a table sized in a narrow box stayed that width when the box grew.
 *
 *   npm run test:e2e:webview      (no backend needed)
 */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = rel => readFileSync(join(ROOT, 'src/webviews', rel), 'utf8');
const STYLES = ['shared/atomic.css', 'shared/core.css', 'shared/tables.css', 'shared/console.css', 'shared/search.css', 'shared/modals.css', 'shared/column-head.css', 'shared/column-drag.css', 'shared/dbmn-table.css'];
const SCRIPTS = ['shared/icons.js', 'shared/search-matcher.js', 'shared/value-formatter.js', 'shared/dbmn-modal.js', 'shared/dbmn-clipboard.js', 'shared/cell-detail.js',
    'shared/virtual-window.js', 'shared/dbmn-context-menu.js', 'shared/column-drag.js', 'shared/column-head.js', 'shared/dbmn-table.js'];

/** A table in a box `width` wide: a key, a column the screen draws itself (a value and a 260px pill), a short one. */
const tablePage = (width, others = 0, attrs = '') => `<!doctype html><html><head>
<style>:root{--vscode-foreground:#ccc;--vscode-editor-background:#1e1e1e;--vscode-panel-border:#444;--vscode-input-background:#2a2a2a}
${STYLES.map(read).join('\n')}
body{margin:0;padding:16px;background:#1e1e1e;color:#ccc;font:13px sans-serif}
#box{width:${width}px}
.pill{display:inline-block;width:260px;margin-left:8px;background:#cca700;color:#222}</style>
${SCRIPTS.map(rel => `<script>${read(rel)}</script>`).join('\n')}</head><body>
<div id="box"><dbmn-table id="t" label="Results" removable ${attrs}></dbmn-table></div>
<script>
  const t = document.getElementById('t');
  t.columns = [
    { id: 'sku', name: 'sku', pinned: true },
    { id: 'createdAt', name: 'createdAt', render: (value) => {
        const cell = document.createElement('span');
        cell.textContent = value;
        const pill = document.createElement('span'); pill.className = 'pill'; pill.textContent = 'C1 2026-03-03T23:18:52';
        cell.append(pill);
        return cell;
    } },
    { id: 'uom', name: 'uom' }
  ].concat(Array.from({ length: ${others} }, (_, k) => ({ id: 'more' + k, name: 'treatPreference' + k })));
  t.rows = Array.from({ length: 50 }, (_, i) => Object.assign({ sku: 'SKU-' + i, createdAt: '2026-10-29T04:28:29.981171+00:00', uom: 'EA' },
    ...Array.from({ length: ${others} }, (_, k) => ({ ['more' + k]: 'Every package gets a tail wag ' + k }))));
</script></body></html>`;

const widthOf = (page, id) => page.locator(`#t thead th[data-col="${id}"]`).evaluate(th => Math.round(th.getBoundingClientRect().width));
const tableWidth = page => page.locator('#t table').first().evaluate(el => Math.round(el.getBoundingClientRect().width));

test('a drawn column gets the width its value and pill need when there is room (no longer held to 420)', async ({ page }) => {
    // (his case: other wide columns beside it and a little room to spare: shared out in proportion, the pill was cut)
    await page.setContent(tablePage(1600, 3, 'fill'));
    await expect(page.locator('#t .dbmn-table-body tr').first()).toBeVisible();
    // The value (~260px) and its 260px pill: more than 420, so the pill shows whole
    expect(await widthOf(page, 'createdAt')).toBeGreaterThan(500);
    const pill = await page.locator('#t .dbmn-table-body tr').first().locator('.pill').boundingBox();
    const cell = await page.locator('#t .dbmn-table-body tr').first().locator('td').nth(1).boundingBox();
    expect(pill.x + pill.width).toBeLessThanOrEqual(cell.x + cell.width + 1);
});

test('in a narrow box a drawn column is still held to 420 (the table scrolls instead)', async ({ page }) => {
    // (500: the columns ask more than its room, 500 less the two 16px insets, on any machine's fonts; at 600 a
    // CI font left the table 2px short of its box, and filling it stretched the column to 422)
    await page.setContent(tablePage(500, 0, 'fill'));
    await expect(page.locator('#t .dbmn-table-body tr').first()).toBeVisible();
    expect(await widthOf(page, 'createdAt')).toBeLessThanOrEqual(420);
});

test('fill: sized in a narrow box, the table fills its box when the box widens', async ({ page }) => {
    await page.setContent(tablePage(700, 0, 'fill'));
    await expect(page.locator('#t .dbmn-table-body tr').first()).toBeVisible();
    const before = await tableWidth(page);
    await page.locator('#box').evaluate(b => { b.style.width = '1600px'; });
    await expect.poll(() => tableWidth(page)).toBeGreaterThan(before + 600);
    // (filled to the box: within a few pixels of its scroll box)
    const box = await page.locator('#t .dbmn-table-scroll').first().evaluate(el => el.clientWidth);
    expect(Math.abs((await tableWidth(page)) - box)).toBeLessThanOrEqual(4);
    // The pinned key column keeps its width
    expect(await widthOf(page, 'sku')).toBeLessThan(200);
});

test('fill: widened, then narrowed, the columns give the room back, down to what they asked; narrower still, it scrolls (James, 2026-12-18)', async ({ page }) => {
    await page.setContent(tablePage(700, 0, 'fill'));
    await expect(page.locator('#t .dbmn-table-body tr').first()).toBeVisible();
    const first = await widthOf(page, 'uom');
    const before = await tableWidth(page);
    await page.locator('#box').evaluate(b => { b.style.width = '1600px'; });
    await expect.poll(() => tableWidth(page)).toBeGreaterThan(before + 600);
    await page.locator('#box').evaluate(b => { b.style.width = '700px'; });
    await expect.poll(() => tableWidth(page)).toBeLessThanOrEqual(before + 4);
    // (the room shared again: within a little of where it started, never the wide width)
    const back = await widthOf(page, 'uom');
    expect(Math.abs(back - first)).toBeLessThanOrEqual(20);
    // (narrower than the columns asked: they keep it, and the table scrolls sideways)
    await page.locator('#box').evaluate(b => { b.style.width = '300px'; });
    await page.waitForTimeout(300);
    expect(await widthOf(page, 'uom')).toBeLessThanOrEqual(back);
    const scroll = await page.locator('#t .dbmn-table-scroll').first().evaluate(el => el.scrollWidth > el.clientWidth);
    expect(scroll).toBe(true);
});

test('fill: a column resized by hand keeps its width when the box widens', async ({ page }) => {
    await page.setContent(tablePage(900, 0, 'fill'));
    await expect(page.locator('#t .dbmn-table-body tr').first()).toBeVisible();
    const edge = await page.locator('#t thead th[data-col="uom"] .col-edge').boundingBox();
    await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
    await page.mouse.down();
    await page.mouse.move(edge.x + 60, edge.y + edge.height / 2, { steps: 4 });
    await page.mouse.up();
    const set = await widthOf(page, 'uom');
    await page.locator('#box').evaluate(b => { b.style.width = '1600px'; });
    await page.waitForTimeout(300);
    expect(await widthOf(page, 'uom')).toBe(set);
});

test('natural: the table as wide as its columns, starting at the band\'s left edge in a wide box, never stretched; past the box it scrolls', async ({ page }) => {
    // James, 2026-11-24: "…they grow to the full width… a horizontal scroll as needed"; every table, with nothing set: 2026-12-18;
    // 2026-12-21: "Columns should be left aligned. as we add columns, or make wider, they grow to the right" (the band's edge)
    await page.setContent(tablePage(2400));
    await expect(page.locator('#t .dbmn-table-body tr').first()).toBeVisible();
    const box = await page.locator('#box').boundingBox();
    const host = await page.locator('#t').boundingBox();
    const grid = await page.locator('#t table').first().boundingBox();
    expect(grid.width).toBeLessThan(1400);                                  // not stretched to 2400
    await expect.poll(async () => Math.round((await page.locator('#t').boundingBox()).x - box.x), { message: 'at the 1,280 band\'s left edge' })
        .toBe((2400 - 1280) / 2);
    expect(Math.abs((host.x + host.width) - (grid.x + grid.width))).toBeLessThanOrEqual(24);  // its edge is the table's, give or take its scrollbar
    // Wider than its box: the whole box, and it scrolls sideways
    await page.locator('#box').evaluate(b => { b.style.width = '500px'; });
    await expect.poll(() => page.locator('#t .dbmn-table-scroll').first().evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
});

test('the same columns given again keep their widths (a filter redrawing the headings moves nothing)', async ({ page }) => {
    // James, 2026-11-24: "column widths change when I click the 3 to filter"
    await page.setContent(tablePage(1400));
    await expect(page.locator('#t .dbmn-table-body tr').first()).toBeVisible();
    const widths = () => page.locator('#t thead th').evaluateAll(ths => ths.map(th => Math.round(th.getBoundingClientRect().width)));
    const before = await widths();
    await page.evaluate(() => {
        const t = document.getElementById('t');
        t.columns = t.columns.map(c => ({ ...c }));
        t.rows = t.rows.slice(0, 3);                                         // a filter: fewer rows, the same columns
    });
    await page.waitForTimeout(200);
    expect(await widths()).toEqual(before);
    // (drawn again and again, as a live screen's counts do: still the same, never creeping wider. James, 2026-12-18)
    await page.evaluate(() => {
        const t = document.getElementById('t');
        for (let i = 0; i < 20; i++) { t.columns = t.columns.map(c => ({ ...c, name: c.name + (i % 2 ? '' : ' ') })); t.columns = t.columns.map(c => ({ ...c, name: c.name.trim() })); }
    });
    await page.waitForTimeout(200);
    expect(await widths()).toEqual(before);
});

