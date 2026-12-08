/**
 * Help mode on Query (dobermann#36) and on a lookup table (dobermann#37), on the real pages (query-page.ts and
 * lookup-page.ts, the host faked): their controls are outlined and open their section of the docs; a control that
 * opens a menu still opens it, and each item in it opens its own section (doing nothing else); a disabled control
 * opens its docs; a control repeated per view or row is outlined once.
 *
 *   npm run test:e2e:webview      (no backend needed)
 */
import { test, expect } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(import.meta.url);
const ts = require('typescript');
function load(rel, stubs) {
    const out = ts.transpileModule(readFileSync(join(ROOT, rel), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
    const module = { exports: {} };
    new Function('require', 'module', 'exports', out)(name => stubs[name], module, module.exports);
    return module.exports;
}
const pages = load('src/screens/pages.ts', { '../utils/version-label': { versionLabel: () => '' } });
const { buildQueryPage } = load('src/screens/query/query-page.ts', { '../pages': pages });
const { buildLookupPage } = load('src/screens/lookup/lookup-page.ts', { '../pages': pages });
const asset = rel => pathToFileURL(join(ROOT, 'src/webviews', rel)).href;

// A compare of two runs and a file joined to it, as far as Results
const view = (id, name) => ({ id, name, run: '', runOf: '', endpointName: `${name}.xlsx`, file: `${name}.xlsx`, columns: ['sku', 'qty', 'uom'].map(c => ({ name: c, sample: '' })) });
const compared = c => [{ view: 'vA', column: c, group: c, type: 'number' }, { view: 'vB', column: c, group: c, type: 'number' }];
const STATE = {
    type: 'query.state', name: 'stock', reached: 4,
    views: [view('vA', 'stockBL'), view('vB', 'stockC1'), view('vC', 'bins')],
    compare: { baseline: 'vA', views: ['vA', 'vB'] }, statusPlaces: ['stockBL', 'stockC1'],
    joins: [{ view: 'vB', kind: 'compare', on: [{ left: { view: 'vA', column: 'sku' }, right: { view: 'vB', column: 'sku' } }] },
        { view: 'vC', kind: 'left', on: [{ left: { view: 'vA', column: 'sku' }, right: { view: 'vC', column: 'sku' } }] }],
    columns: [{ view: 'vA', column: 'sku' }, ...compared('qty').map(({ view: v, column, group }) => ({ view: v, column, group })), { view: 'vC', column: 'uom' }],
    resultColumns: [{ view: 'vA', column: 'sku', type: 'text' }, ...compared('qty'), { view: 'vC', column: 'uom', type: 'text' }], total: 2, searches: []
};
const ROWS = [['A1', 100, 105, 'CS'], ['A2', 200, 195, 'EA']];

async function fileFor(name, html) {
    const dir = join(ROOT, '.dev-local', 'query-help');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, name);
    writeFileSync(file, html);
    return pathToFileURL(file).href;
}
const opened = p => p.evaluate(() => window.posted.filter(m => m.type === 'openExternalUrl').map(m => m.payload.url));
const docs = section => `https://dbmn.io/docs/query/#${section}`;
const helpOn = p => p.evaluate(() => window.HelpMode.toggle(true));

async function openQuery(p) {
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.setViewportSize({ width: 1500, height: 850 });
    await p.addInitScript(rows => {
        window.posted = [];
        window.acquireVsCodeApi = () => ({ postMessage: m => {
            window.posted.push(m);
            if (m.type === 'query.rows') setTimeout(() => window.postMessage({ type: 'query.rowsData', seq: m.seq, offset: m.offset, rows, status: rows.map(() => ({ diff: ['stockC1'], missing: [] })), index: rows.map((_, i) => i), shown: rows.length, total: rows.length }, '*'), 10);
        }, getState: () => null, setState: () => {} });
    }, ROWS);
    await p.goto(await fileFor('query.html', buildQueryPage(asset, { queryId: 'qry-h', name: 'stock' })));
    await p.evaluate(s => { window.postMessage({ type: 'query.init', name: s.name, reached: 4, prefs: {} }, '*'); window.postMessage(s, '*'); window.postMessage({ type: 'query.goTo', start: 'results' }, '*'); }, STATE);
    await expect(p.locator('#queryTable tbody tr:not(.dbmn-table-spacer)').first()).toBeVisible();
    return errors;
}

test('Query, Results: its controls outlined, a view\'s slot once; a disabled control opens its docs', async ({ page: p }) => {
    const errors = await openQuery(p);
    await helpOn(p);
    for (const id of ['#queryTotals', '#querySpecial', '#queryClearFilters', '#querySearch', '#queryActionsBtn', '#queryBackBtn']) {
        await expect(p.locator(id), id).toHaveClass(/help-mode-target/);
    }
    // (three slots, one outlined)
    await expect(p.locator('#queryViews .compare-result-btn')).toHaveCount(3);
    await expect(p.locator('#queryViews .compare-result-btn.help-mode-target')).toHaveCount(1);
    // Clear all filters is off with no filter on: it still opens its docs
    await expect(p.locator('#queryClearFilters')).toBeDisabled();
    await p.locator('#queryClearFilters').click({ force: true });
    await expect.poll(() => opened(p)).toContain(docs('filters'));
    await p.locator('#querySpecial').click();
    await expect.poll(() => opened(p)).toContain(docs('hidden-characters'));
    await expect(p.locator('#querySpecial')).toHaveAttribute('aria-pressed', 'false');   // (only its docs: not turned on)
    expect(errors).toEqual([]);
});

test('Query: Actions opens in help mode, and Export to Excel opens its docs instead of exporting', async ({ page: p }) => {
    await openQuery(p);
    await helpOn(p);
    await p.locator('#queryActionsBtn').click();
    const exportItem = p.locator('.dbmn-context-menu-item', { hasText: 'Export to Excel' });
    await expect(exportItem).toBeVisible();
    await expect(exportItem).toHaveClass(/help-mode-target/);
    await exportItem.click();
    await expect.poll(() => opened(p)).toContain(docs('export'));
    expect(await p.evaluate(() => window.posted.some(m => m.type === 'query.export'))).toBe(false);
});

test('Query, Join: a join\'s menu opens in help mode; a kind opens Join, Reset joins its own section; the steps open theirs', async ({ page: p }) => {
    await openQuery(p);
    // (Query opens on Results, where the steps fold away behind their summary: reach Join as a user does, through
    //  the summary once it has taken their place, never racing the fold)
    const summary = p.locator('#queryStepper .dbmn-steps-summary');
    await expect(summary).toBeVisible();
    await summary.click();
    await p.locator('#queryStepper .dbmn-steps-item', { hasText: 'Join' }).click();
    await expect(p.locator('#queryJoins .query-join-kind').first()).toBeVisible();
    await helpOn(p);
    // (the compare's line says Compare; the plain join's, Join)
    await expect(p.locator('#queryJoins .query-compare .query-join-kind')).toHaveAttribute('data-help', 'query#compare');
    const plain = p.locator('#queryJoins .query-join:not(.query-compare) .query-join-kind');
    await expect(plain).toHaveAttribute('data-help', 'query#join');
    await plain.click();
    await expect(p.locator('.dbmn-context-menu-item', { hasText: 'Left join' })).toBeVisible();
    await p.locator('.dbmn-context-menu-item', { hasText: 'Right join' }).click();
    await expect.poll(() => opened(p)).toContain(docs('join'));
    await p.locator('.dbmn-context-menu-item', { hasText: 'Reset joins' }).click();
    await expect.poll(() => opened(p)).toContain(docs('reset-joins'));
    expect(await p.evaluate(() => window.posted.some(m => m.type === 'query.setJoin' || m.type === 'query.resetJoins'))).toBe(false);
    // (Escape would end help mode: the menu closes on the next click instead)
    await p.locator('#queryStepper .dbmn-step[data-step="3"]').click();
    await p.locator('#queryStepper .dbmn-step[data-step="3"]').click();
    await expect.poll(() => opened(p)).toContain(docs('columns'));
    await expect(p.locator('#queryStepper .dbmn-step[data-step="2"]')).toHaveClass(/is-current/);   // (still on Join)
});

test('a lookup table: its controls outlined, a heading and a row once; a row\'s menu opens, and its item opens the docs', async ({ page: p }) => {
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.addInitScript(() => { window.posted = []; window.acquireVsCodeApi = () => ({ postMessage: m => window.posted.push(m), getState: () => null, setState: () => {} }); });
    await p.goto(await fileFor('lookup.html', buildLookupPage(asset, { name: 'Units' })));
    await p.evaluate(() => window.postMessage({ type: 'lookup.load', table: { id: 'lkp-1', name: 'Units', columns: [{ id: 'c1', name: 'ERP unit' }, { id: 'c2', name: 'WMS unit' }], rows: [{ c1: 'EA', c2: 'EACH' }, { c1: 'CS', c2: 'CASE' }] }, limits: { columns: 5, rows: 1000 } }, '*'));
    await expect(p.locator('#lookupTable .dbmn-table-body tr')).toHaveCount(2);
    await helpOn(p);
    for (const sel of ['#lookupTable .search-input', '#lookupTable .dbmn-saved-btn', '#lookupTable .dbmn-table-add-row', '#lookupStatus']) {
        await expect(p.locator(sel), sel).toHaveClass(/help-mode-target/);
    }
    await expect(p.locator('#lookupTable thead th.help-mode-target')).toHaveCount(1);
    await expect(p.locator('#lookupTable .dbmn-table-body tr.help-mode-target')).toHaveCount(1);
    await p.locator('#lookupTable thead th.help-mode-target').click();
    await expect.poll(() => opened(p)).toContain(docs('lookup-columns'));
    await p.locator('#lookupTable .dbmn-table-add-row').click();
    await expect.poll(() => opened(p)).toContain(docs('lookup-edit'));
    await expect(p.locator('#lookupTable .dbmn-table-body tr')).toHaveCount(2);   // (no row added)
    // A row's right-click menu opens in help mode; Delete row opens the docs, and the row stays
    await p.locator('#lookupTable .dbmn-table-body tr').first().locator('td').nth(1).click({ button: 'right' });
    const del = p.locator('.dbmn-context-menu-item', { hasText: 'Delete row' });
    await expect(del).toHaveClass(/help-mode-target/);
    const before = (await opened(p)).length;
    await del.click();
    await expect.poll(async () => (await opened(p)).length).toBe(before + 1);
    expect((await opened(p)).at(-1)).toBe(docs('lookup-edit'));
    await expect(p.locator('#lookupTable .dbmn-table-body tr')).toHaveCount(2);
    expect(errors).toEqual([]);
});
