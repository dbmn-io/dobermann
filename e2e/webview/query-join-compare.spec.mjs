/**
 * A view's slot dragged onto the compare, on Views and on Join (James, 2026-12-17: "I should be able to drag the C
 * inventory to the compare in this view. Join step the same!"), on the real page (query-page.ts's template and
 * query-page.js, the host faked) with a real mouse. The host says what each view would be on the compare (its rules:
 * src/services/query/query-compare-drop.ts, with their own test); the page shows it while a slot is dragged and
 * reports the drop. A slot dragged past, not onto, still moves to another place.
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
const view = (id, name, over = {}) => ({ id, name, run: '', runOf: '', endpointName: name, environment: 'SIT', columns: [{ name: 'sku', sample: '' }], ...over });
const key = v => ({ view: v, kind: 'compare', on: [{ left: { view: 'vA', column: 'sku' }, right: { view: v, column: 'sku' } }] });
// inventory (BL, C1) is the compare; another result of inventory was left out of it; the file is on its own
const VIEWS = [view('vA', 'inventory', { run: 'BL' }), view('vA1', 'inventory_C1', { run: 'C1', runOf: 'vA' }), view('vC', 'inventory_2'), view('vF', 'inventory100kC', { file: 'inventory-100k-C.csv', endpointName: '' })];
const state = (drops, over = {}) => ({
    type: 'query.state', name: 'Stock', reached: 2, compare: { baseline: 'vA', views: ['vA', 'vA1'] }, views: VIEWS,
    joins: [key('vA1'), { view: 'vC', kind: 'left', on: [{ left: { view: 'vA', column: 'sku' }, right: { view: 'vC', column: 'sku' } }] }, { view: 'vF', kind: 'left', on: [] }],
    columns: [], resultColumns: [], total: 0, searches: [], compareDrops: drops, ...over
});
const RUN = [{ view: 'vF', onto: 'vA', as: 'view', says: 'Compare with inventory' }, { view: 'vC', onto: 'vA', as: 'run', says: 'C2 of inventory' }];
const tell = (p, m) => p.evaluate(x => window.postMessage(x, '*'), m);
const posted = (p, type) => p.evaluate(t => window.posted.filter(m => m.type === t), type);
const lane = id => `#queryViews > .dbmn-lane[data-view="${id}"]`;

async function open(p, drops = RUN) {
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.addInitScript(() => { window.posted = []; window.acquireVsCodeApi = () => ({ postMessage: m => window.posted.push(m), getState: () => null, setState: () => {} }); });
    const dir = join(ROOT, '.dev-local', 'query-join-compare');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'page.html');
    writeFileSync(file, buildQueryPage(asset, { queryId: 'qry-n', name: 'Stock' }));
    await p.setViewportSize({ width: 1500, height: 800 });
    await p.goto(pathToFileURL(file).href);
    await tell(p, { type: 'query.init', name: 'Stock', reached: 2, prefs: {} });
    await tell(p, state(drops));
    await expect(p.locator('#queryViews > .dbmn-lane')).toHaveCount(3);
    return errors;
}
const box = async (p, sel) => p.locator(sel).first().evaluate(n => { const r = n.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
/** Press a lane's slot and carry it until its middle is at `f` of the target lane's width; the mouse is left down. */
async function carry(p, from, onto, f) {
    // (a lane the host sent back to its place slides there: still, before it is pressed)
    await p.waitForFunction(() => Array.from(document.querySelectorAll('#queryViews > .dbmn-lane')).every(n => n.getAnimations().length === 0));
    const a = await box(p, `${lane(from)} .compare-result`), b = await box(p, lane(onto));
    const x0 = a.x + a.w / 2, y = a.y + a.h / 2, x1 = b.x + b.w * f;
    await p.mouse.move(x0, y);
    await p.mouse.down();
    for (let i = 1; i <= 12; i++) await p.mouse.move(x0 + (x1 - x0) * i / 12, y);
}

test('the file carried over the compare: its lane says what it would be, the slot says it once over, and let go the host is told', async ({ page: p }) => {
    const errors = await open(p);
    // Lifted, not yet over: the compare's lane offers itself, in words; the other view's lane (not in the compare) does not
    // (well past the middle of the lane beside it: exactly on the middle, whether it has moved is a rounding)
    await carry(p, 'vF', 'vC', 0.25);
    await expect(p.locator(lane('vA'))).toHaveClass(/query-join-target/);
    await expect(p.locator(lane('vA'))).toHaveAttribute('data-drop-says', 'Drop here: Compare with inventory');
    await expect(p.locator(lane('vC'))).not.toHaveClass(/query-join-target/);
    await expect(p.locator(lane('vA'))).not.toHaveClass(/is-over/);
    const says = await p.locator(lane('vA')).evaluate(n => { const c = getComputedStyle(n, '::after'), r = n.getBoundingClientRect(); return { text: c.content, width: parseFloat(c.width), lane: r.width }; });
    expect(says.text).toContain('Drop here: Compare with inventory');
    expect(Math.abs(says.width - says.lane)).toBeLessThan(2);
    await p.mouse.up();
    // (let go past carriers, not on the compare: a move, as before)
    expect(await posted(p, 'query.joinCompare')).toEqual([]);
    expect((await posted(p, 'query.moveView')).map(m => m.id)).toEqual(['vF']);
    await expect(p.locator('.query-join-target, .is-joining')).toHaveCount(0);

    await tell(p, state(RUN));
    await p.evaluate(() => { window.posted.length = 0; });
    await carry(p, 'vF', 'vA', 0.5);
    await expect(p.locator(lane('vA'))).toHaveClass(/is-over/);
    await expect(p.locator(lane('vF'))).toHaveClass(/is-joining/);
    await expect(p.locator(lane('vF'))).toHaveAttribute('data-drop-says', 'Compare with inventory');
    // The compare's lane has not slid aside: it is what is dropped on
    expect(await p.locator(lane('vA')).evaluate(n => n.style.transform)).toBe('');
    await p.mouse.up();
    expect(await posted(p, 'query.joinCompare')).toEqual([{ type: 'query.joinCompare', id: 'vF', onto: 'vA' }]);
    expect(await posted(p, 'query.moveView')).toEqual([]);
    await expect(p.locator('.query-join-target, .is-joining, .is-over')).toHaveCount(0);
    // (the click that ends the drag opens no menu)
    await expect(p.locator('.dbmn-context-menu, .context-menu')).toHaveCount(0);
    expect(errors).toEqual([]);
});

test('on Join the same: a result of the same endpoint is offered as the next run, and dropped it is sent', async ({ page: p }) => {
    const errors = await open(p);
    await p.locator('#queryNextBtn').click();
    await expect(p.locator('#queryJoinStep')).toBeVisible();
    await carry(p, 'vC', 'vA', 0.5);
    await expect(p.locator(lane('vA'))).toHaveAttribute('data-drop-says', 'Drop here: C2 of inventory');
    await expect(p.locator(lane('vC'))).toHaveAttribute('data-drop-says', 'C2 of inventory');
    await p.mouse.up();
    expect(await posted(p, 'query.joinCompare')).toEqual([{ type: 'query.joinCompare', id: 'vC', onto: 'vA' }]);
    expect(errors).toEqual([]);
});

test('a full compare: the lane says why not, and a drop on it sends nothing new to move', async ({ page: p }) => {
    const errors = await open(p, [{ view: 'vF', onto: 'vA', as: '', says: 'The compare is full: 4 runs and views' }]);
    await carry(p, 'vF', 'vA', 0.5);
    await expect(p.locator(lane('vA'))).toHaveClass(/is-refuse/);
    await expect(p.locator(lane('vA'))).toHaveAttribute('data-drop-says', 'The compare is full: 4 runs and views');
    await p.mouse.up();
    // (the host says it in a toast: it is asked, and refuses)
    expect(await posted(p, 'query.joinCompare')).toEqual([{ type: 'query.joinCompare', id: 'vF', onto: 'vA' }]);
    expect(await posted(p, 'query.moveView')).toEqual([]);
    expect(errors).toEqual([]);
});

test('no compare to join: slots move as they did', async ({ page: p }) => {
    const errors = await open(p, []);
    await carry(p, 'vF', 'vC', 0.2);
    await expect(p.locator('.query-join-target')).toHaveCount(0);
    await p.mouse.up();
    expect((await posted(p, 'query.moveView')).map(m => m.id)).toEqual(['vF']);
    expect(errors).toEqual([]);
});

/**
 * Dragging a lane to another place (James, 2026-12-17: "I should be able to drag the carriers group across... it
 * should switch and animate the switch. And these things need to move as I drag"): the lines under a lane move
 * with it, the others slide by the dragged lane's width, the heading over a view's runs is a handle, and a place the
 * host says it can't have (firstPlace) is not offered: the lane there stays and the slot says why.
 */
const shiftOf = (p, sel) => p.locator(sel).first().evaluate(n => new DOMMatrixReadOnly(getComputedStyle(n).transform).m41);
const under = id => `#queryViewRows .dbmn-lanes-row > .dbmn-lane:has([data-view="${id}"])`;

test('a lane dragged past another: the lines under both move with their lanes, and let go it stays where it landed until the host answers', async ({ page: p }) => {
    const errors = await open(p, []);
    const aW = (await box(p, lane('vC'))).w, fW = (await box(p, lane('vF'))).w;
    await carry(p, 'vF', 'vC', 0.25);
    // The lane passed slides right by the dragged lane's width (and the gap), its lines under it by the same
    await expect.poll(() => shiftOf(p, lane('vC'))).toBeGreaterThan(fW - 1);
    await expect.poll(async () => Math.round(await shiftOf(p, under('vC')))).toBe(Math.round(await shiftOf(p, lane('vC'))));
    // The dragged lane's lines follow the pointer with it
    // within a pixel: a half-pixel shift rounds either way (CI saw -258 against -257)
    await expect.poll(async () => Math.abs((await shiftOf(p, under('vF'))) - (await shiftOf(p, lane('vF'))))).toBeLessThanOrEqual(1);
    expect(await shiftOf(p, lane('vF'))).toBeLessThan(0);
    await p.mouse.up();
    expect((await posted(p, 'query.moveView')).pop()).toMatchObject({ id: 'vF', to: 2 });
    // Landed: exactly one lane to the left, the passed one still slid aside, nothing snapped back
    await expect.poll(async () => Math.round(await shiftOf(p, lane('vF')))).toBe(-Math.round(aW + ((await shiftOf(p, lane('vC'))) - fW)));
    await expect.poll(() => shiftOf(p, lane('vC'))).toBeGreaterThan(fW - 1);
    // The host answers with the new order: drawn there, no transform left
    const moved = [VIEWS[0], VIEWS[1], VIEWS[3], VIEWS[2]];
    await tell(p, state([], { views: moved }));
    await expect(p.locator('#queryViews > .dbmn-lane').nth(1)).toHaveAttribute('data-view', 'vF');
    expect(await p.locator(lane('vF')).evaluate(n => n.style.transform)).toBe('');
    expect(errors).toEqual([]);
});

test('the heading over a view\'s runs is a handle: the whole lane is dragged by it, and no words are selected', async ({ page: p }) => {
    const errors = await open(p, []);
    const head = await box(p, `${lane('vA')} .dbmn-lane-head`), to = await box(p, lane('vC'));
    const y = head.y + head.h / 2;
    await p.mouse.move(head.x + 40, y);
    await p.mouse.down();
    for (let i = 1; i <= 12; i++) await p.mouse.move(head.x + 40 + (to.x + to.w - head.x - head.w / 2) * i / 12, y);
    await expect(p.locator(lane('vA'))).toHaveClass(/is-lifted/);
    expect(await p.evaluate(() => String(window.getSelection()))).toBe('');
    await p.mouse.up();
    expect(errors).toEqual([]);
});

test('a place the host says a view can\'t have: the Baseline\'s lane stays, the slot says why, and nothing is sent', async ({ page: p }) => {
    const errors = await open(p, []);
    await tell(p, state([], { firstPlace: { stays: true, takes: ['vA1'] } }));
    // The file carried over the first lane: that lane does not slide aside
    await carry(p, 'vF', 'vA', 0.25);
    expect(await shiftOf(p, lane('vA'))).toBe(0);
    await expect(p.locator(lane('vF'))).toHaveAttribute('data-drop-says', 'Only a view in the compare can go first');
    await expect(p.locator(lane('vF'))).toHaveClass(/is-refuse/);
    await p.mouse.up();
    // (it lands in the second place: the furthest it can go)
    expect((await posted(p, 'query.moveView')).pop()).toMatchObject({ id: 'vF', to: 2 });
    // The first lane itself, held: it goes nowhere
    await tell(p, state([], { firstPlace: { stays: true, takes: ['vA1'] } }));
    const sent = (await posted(p, 'query.moveView')).length;
    await carry(p, 'vA', 'vF', 0.75);
    await expect(p.locator(lane('vA'))).toHaveAttribute('data-drop-says', 'The Baseline stays first');
    expect(await shiftOf(p, lane('vC'))).toBe(0);
    await p.mouse.up();
    expect((await posted(p, 'query.moveView')).length).toBe(sent);
    expect(errors).toEqual([]);
});
