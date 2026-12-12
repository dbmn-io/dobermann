/**
 * Results in Compact, the real Query page (query-page.ts's template and query-page.js, the host faked): × on a compared
 * column's heading takes the column out of the report, every cell of it, and a search naming it again adds it at the end
 * (James, 2026-11-23, kennels: "it added it back in its original spot. I think we should always add it to the end").
 * Before, × on a Compact column only hid it in the table, so the search showed it again where it had been.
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
const asset = rel => pathToFileURL(join(ROOT, 'src/webviews', rel)).href;

const COLS = ['sku', 'name', 'breed', 'note'];
const view = (id, name) => ({ id, name, run: '', runOf: '', endpointName: `${name}.xlsx`, columns: COLS.map(c => ({ name: c, sample: '' })) });
const compared = column => [{ view: 'vA', column, group: column }, { view: 'vB', column, group: column }];
const report = [{ view: 'vA', column: 'sku' }, ...compared('name'), ...compared('breed'), ...compared('note')];
const state = columns => ({
    type: 'query.state', name: 'Kennels', reached: 4,
    views: [view('vA', 'kennelA'), view('vB', 'kennelB')],
    compare: { baseline: 'vA', views: ['vA', 'vB'] }, statusPlaces: ['kennelA', 'kennelB'],
    joins: [{ view: 'vB', kind: 'compare', on: [{ left: { view: 'vA', column: 'sku' }, right: { view: 'vB', column: 'sku' } }] }],
    columns, resultColumns: columns.map(c => ({ ...c, type: 'text' })), total: 0, searches: []
});

test('Compact: × on breed takes it out of the report; @breed=Beagle adds it back at the end, after note', async ({ page: p }) => {
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.setViewportSize({ width: 1280, height: 700 });
    await p.addInitScript(() => { window.posted = []; window.acquireVsCodeApi = () => ({ postMessage: m => window.posted.push(m), getState: () => null, setState: () => {} }); });
    const dir = join(ROOT, '.dev-local', 'query-compact-remove');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'page.html');
    writeFileSync(file, buildQueryPage(asset, { queryId: 'qry-k', name: 'Kennels' }));
    await p.goto(pathToFileURL(file).href);
    await p.evaluate(s => { window.postMessage({ type: 'query.init', name: s.name, reached: 4, prefs: { resultsView: 'compact' } }, '*'); window.postMessage(s, '*'); window.postMessage({ type: 'query.goTo', start: 'results' }, '*'); }, state(report));
    await expect(p.locator('#queryResultsControls')).toBeVisible();
    const sent = () => p.evaluate(() => window.posted.filter(m => m.type === 'query.setSelect').map(m => m.select.map(c => `${c.view}.${c.column}`)));

    // × on breed's heading, clicked
    await p.getByRole('button', { name: 'Remove breed' }).click();
    await expect.poll(sent).toEqual([['vA.sku', 'vA.name', 'vB.name', 'vA.note', 'vB.note']]);
    // (the host's answer: the report without breed)
    const without = report.filter(c => c.column !== 'breed');
    await p.evaluate(s => window.postMessage(s, '*'), state(without));

    // @breed=Beagle: breed added again, at the end, both cells
    await p.locator('#querySearch').fill('@breed=Beagle');
    await expect.poll(async () => (await sent()).length).toBe(2);
    expect((await sent())[1]).toEqual(['vA.sku', 'vA.name', 'vB.name', 'vA.note', 'vB.note', 'vA.breed', 'vB.breed']);
    expect(errors).toEqual([]);
});

test("Results' search is the table's: the box asks the host with what is typed, a heading filtered wears the funnel, by the column's name or its result's; Compact's one column stands for both (James, 2026-12-12)", async ({ page: p }) => {
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.setViewportSize({ width: 1280, height: 700 });
    await p.addInitScript(() => { window.posted = []; window.acquireVsCodeApi = () => ({ postMessage: m => window.posted.push(m), getState: () => null, setState: () => {} }); });
    const dir = join(ROOT, '.dev-local', 'query-compact-remove');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'page-search.html');
    writeFileSync(file, buildQueryPage(asset, { queryId: 'qry-k', name: 'Kennels' }));
    const openWith = async prefs => {
        await p.goto(pathToFileURL(file).href);
        await p.evaluate(([s, pr]) => { window.postMessage({ type: 'query.init', name: s.name, reached: 4, prefs: pr }, '*'); window.postMessage(s, '*'); window.postMessage({ type: 'query.goTo', start: 'results' }, '*'); }, [state(report), prefs]);
        await expect(p.locator('#queryResultsControls')).toBeVisible();
    };
    const asked = () => p.evaluate(() => { const rows = window.posted.filter(m => m.type === 'query.rows'); return rows.length ? rows[rows.length - 1].search : null; });
    const funnels = () => p.locator('#queryResultsStep thead th').evaluateAll(ths => ths.filter(th => th.querySelector('.dbmn-col-funnel')).map(th => th.dataset.col).sort());
    const added = () => p.evaluate(() => window.posted.filter(m => m.type === 'query.setSelect').length);

    // Side by side: each result's cell is a column
    await openWith({});
    const box = p.locator('#querySearch');
    await box.fill('@breed=Beagle');
    await expect.poll(asked).toBe('@breed=Beagle');
    await expect.poll(funnels).toEqual(['vA:breed', 'vB:breed']);
    await box.fill('@kennelB.breed=Beagle');
    await expect.poll(asked).toBe('@kennelB.breed=Beagle');
    await expect.poll(funnels).toEqual(['vB:breed']);
    // (the funnel's click takes that column's terms out, and the host is asked again)
    await p.locator('#queryResultsStep thead th[data-col="vB:breed"] .dbmn-col-funnel').click();
    await expect(box).toHaveValue('');
    await expect.poll(asked).toBe('');
    // (Status is filtered from its own heading, never by the search)
    await box.fill('@Status=Diff');
    await expect.poll(asked).toBe('@Status=Diff');
    expect(await funnels()).toEqual([]);
    // (nothing here names a column out of the report: nothing was added)
    expect(await added()).toBe(0);

    // Compact: one column holds both results' cells, and answers to both
    await openWith({ resultsView: 'compact' });
    await p.locator('#querySearch').fill('@kennelB.breed=Beagle');
    await expect.poll(funnels).toEqual(['compact:breed']);
    await p.locator('#queryResultsStep thead th[data-col="compact:breed"] .dbmn-col-funnel').click();
    await expect(p.locator('#querySearch')).toHaveValue('');
    expect(errors).toEqual([]);
});

test('hidden characters come on by themselves every time a report opens with a difference only in spaces; off by hand lasts until it is closed, and is never kept with the report (James, 2026-12-12)', async ({ page: p }) => {
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.setViewportSize({ width: 1280, height: 700 });
    // (the host: one row whose names differ only by a trailing space, counted as one quiet difference)
    await p.addInitScript(() => {
        window.posted = [];
        window.acquireVsCodeApi = () => ({ postMessage: m => {
            window.posted.push(m);
            if (m.type === 'query.rows') setTimeout(() => window.postMessage({ type: 'query.rowsData', seq: m.seq, offset: m.offset, rows: [['K1', 'Biscuit', 'Biscuit ', 'Beagle', 'Beagle', '', '']], status: [{ diff: ['kennelB'], missing: [] }], index: [0], shown: 1, total: 1, counts: { columns: { name: 1 } }, quiet: 1 }, '*'), 10);
        }, getState: () => null, setState: () => {} });
    });
    const dir = join(ROOT, '.dev-local', 'query-compact-remove');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'page-special.html');
    writeFileSync(file, buildQueryPage(asset, { queryId: 'qry-k', name: 'Kennels' }));
    // (opened as a report saved by an earlier version, switched off on it then: that is not read)
    const openIt = async () => {
        await p.goto(pathToFileURL(file).href);
        await p.evaluate(s => { window.postMessage({ type: 'query.init', name: s.name, reached: 4, prefs: {}, specialOff: true }, '*'); window.postMessage(s, '*'); window.postMessage({ type: 'query.goTo', start: 'results' }, '*'); }, state(report));
    };
    const toggle = p.locator('#querySpecial');
    await openIt();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    // Off by hand: it stays off while the report is open, through another read of its rows
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await p.locator('#querySearch').fill('biscuit');
    await expect.poll(() => p.evaluate(() => window.posted.filter(m => m.type === 'query.rows').pop().search)).toBe('biscuit');
    await p.waitForTimeout(300);
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    // (nothing told to the host to keep, and the user's own preference untouched)
    expect(await p.evaluate(() => window.posted.filter(m => m.type === 'query.specialOff' || m.type === 'query.preference').length)).toBe(0);
    // Opened again: on again
    await openIt();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(errors).toEqual([]);
});
