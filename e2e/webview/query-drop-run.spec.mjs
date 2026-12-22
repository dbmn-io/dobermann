/**
 * A result dragged from the Hub's History or its search onto a query (James, 2026-12-16: "drag that history item in
 * and then have that added to the query"; "replace with UAT or compare to SIT… nice and intuitive"), on the real page
 * (query-page.ts's template and query-page.js, the host faked). The Hub says a drag began; the host says where the
 * result may land (its rules: src/services/query/query-drop.ts, with their own test); the page shows it and reports
 * the drop. Enter on a run in the Hub's search adds it while the query is on Views or Join.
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
const view = (id, name) => ({ id, name, run: '', runOf: '', endpointName: name, environment: 'SIT', columns: [{ name: 'sku', sample: '' }] });
const state = views => ({ type: 'query.state', name: 'Pick face', reached: 2, compare: null, views, joins: views.slice(1).map(v => ({ view: v.id, kind: 'left', on: [] })), columns: [], resultColumns: [], total: 0, searches: [] });
const tell = (p, m) => p.evaluate(x => window.postMessage(x, '*'), m);
const posted = (p, type) => p.evaluate(t => window.posted.filter(m => m.type === t), type);

async function open(p) {
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.addInitScript(() => { window.posted = []; window.acquireVsCodeApi = () => ({ postMessage: m => window.posted.push(m), getState: () => null, setState: () => {} }); });
    const dir = join(ROOT, '.dev-local', 'query-drop-run');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'page.html');
    writeFileSync(file, buildQueryPage(asset, { queryId: 'qry-n', name: 'Pick face' }));
    await p.setViewportSize({ width: 1280, height: 800 });
    await p.goto(pathToFileURL(file).href);
    await tell(p, { type: 'query.init', name: 'Pick face', reached: 2, prefs: {} });
    await tell(p, state([view('vA', 'Assignments'), view('vB', 'Stock')]));
    await expect(p.locator('#queryViews .compare-result[data-view]')).toHaveCount(2);
    return errors;
}
/** A drag event at a point of an element (its left or right half), as the browser sends one from another frame. */
const fire = (p, selector, type, at = 0.5) => p.evaluate(([s, t, f]) => {
    const n = document.querySelector(s), r = n.getBoundingClientRect();
    const e = new DragEvent(t, { bubbles: true, cancelable: true, clientX: r.left + r.width * f, clientY: r.top + r.height / 2, dataTransfer: new DataTransfer() });
    n.dispatchEvent(e);
    return e.defaultPrevented;
}, [selector, type, at]);
const plan = (views = [{ view: 'vA', replace: 'Replace SIT with UAT', compare: 'Compare UAT with SIT' }]) => ({ type: 'query.dropPlan', executionId: 'run-9', plan: { refuse: '', newView: '', views } });
const slotA = '#queryViews .compare-result[data-view="vA"]';

test('a drag begins: the host is asked, then the next slot and the view of that endpoint say what a drop does', async ({ page: p }) => {
    const errors = await open(p);
    await tell(p, { type: 'dbmn.runDrag', executionId: 'run-9' });
    await expect.poll(() => posted(p, 'query.dragRun')).toEqual([{ type: 'query.dragRun', executionId: 'run-9' }]);
    // Before the host has answered: the next slot is offered already, and the drag is accepted (a browser delivers a
    // drop only if the last dragover took it, and sends none while the pointer rests); no view is split yet
    await expect(p.locator('#queryAdds')).toHaveAttribute('data-drop-says', 'Drop here: a new view');
    await expect(p.locator('.query-drop-view')).toHaveCount(0);
    expect(await fire(p, '#queryAdds', 'dragover')).toBe(true);
    expect(await fire(p, slotA, 'dragover')).toBe(true);
    await tell(p, plan());
    await expect(p.locator('#queryAdds')).toHaveAttribute('data-drop-says', 'Drop here: a new view');
    await expect(p.locator(slotA)).toHaveAttribute('data-drop-replace', 'Replace SIT with UAT');
    await expect(p.locator(slotA)).toHaveAttribute('data-drop-compare', 'Compare UAT with SIT');
    await expect(p.locator('#queryViews .compare-result[data-view="vB"]')).not.toHaveClass(/query-drop-view/);
    // The two halves are drawn side by side over the slot, each with its words whole
    const halves = await p.locator(slotA).evaluate(n => ['::before', '::after'].map(h => { const c = getComputedStyle(n, h); return { says: c.content, width: parseFloat(c.width) }; }));
    expect(halves[0].says).toContain('Replace SIT with UAT');
    expect(halves[1].says).toContain('Compare UAT with SIT');
    expect(halves[0].width).toBeGreaterThan(60);
    expect(Math.abs(halves[0].width - halves[1].width)).toBeLessThan(2);
    // The drag ends without a drop: all of it goes
    await tell(p, { type: 'dbmn.runDragEnd' });
    await expect(p.locator('.query-drop-new, .query-drop-view')).toHaveCount(0);
    expect(await posted(p, 'query.dropRun')).toEqual([]);
    expect(errors).toEqual([]);
});

for (const [name, selector, at, want] of [
    ['on the next slot: a new view', '#queryAdds', 0.5, { onView: '', mode: 'new' }],
    ['on a view\'s left half: it reads this result instead', slotA, 0.25, { onView: 'vA', mode: 'replace' }],
    ['on a view\'s right half: this result beside it', slotA, 0.75, { onView: 'vA', mode: 'compare' }]
]) {
    test(`dropped ${name}`, async ({ page: p }) => {
        await open(p);
        await tell(p, { type: 'dbmn.runDrag', executionId: 'run-9' });
        await tell(p, plan());
        await expect(p.locator('#queryAdds')).toHaveClass(/query-drop-new/);
        expect(await fire(p, selector, 'dragover', at)).toBe(true);
        await expect(p.locator(selector)).toHaveClass(/is-over/);
        await fire(p, selector, 'drop', at);
        await expect.poll(() => posted(p, 'query.dropRun')).toEqual([{ type: 'query.dropRun', executionId: 'run-9', ...want }]);
        await expect(p.locator('.query-drop-new, .query-drop-view')).toHaveCount(0);
        // (and the slot's own drag, which moves a view to another place, saw none of it)
        expect(await posted(p, 'query.moveView')).toEqual([]);
    });
}

test('a result the query can\'t take: the next slot says why, and no drop lands anywhere', async ({ page: p }) => {
    await open(p);
    await tell(p, { type: 'dbmn.runDrag', executionId: 'run-9' });
    await tell(p, { type: 'query.dropPlan', executionId: 'run-9', plan: { refuse: 'Already in this query (Assignments)', newView: '', views: [] } });
    await expect(p.locator('#queryAdds')).toHaveClass(/query-drop-refuse/);
    await expect(p.locator('#queryAdds')).toHaveAttribute('data-drop-says', 'Already in this query (Assignments)');
    await expect(p.locator('.query-drop-view')).toHaveCount(0);
    expect(await fire(p, '#queryAdds', 'dragover')).toBe(false);
    await fire(p, '#queryAdds', 'drop');
    await fire(p, slotA, 'drop');
    expect(await posted(p, 'query.dropRun')).toEqual([]);
});

test('an endpoint\'s row dragged over: refused at once with why, the host not asked (James, 2026-12-16: "should give warning too")', async ({ page: p }) => {
    await open(p);
    await tell(p, { type: 'dbmn.runDrag', executionId: '', refuse: 'Drag a result, not the endpoint. Right-click it for Show history' });
    await expect(p.locator('#queryAdds')).toHaveClass(/query-drop-refuse/);
    await expect(p.locator('#queryAdds')).toHaveAttribute('data-drop-says', 'Drag a result, not the endpoint. Right-click it for Show history');
    expect(await fire(p, '#queryAdds', 'dragover')).toBe(false);
    await fire(p, '#queryAdds', 'drop');
    expect(await posted(p, 'query.dragRun')).toEqual([]);
    expect(await posted(p, 'query.dropRun')).toEqual([]);
});

test('the Hub\'s word that the drag ended, come before the drop itself: the drop still lands; later, it does not', async ({ page: p }) => {
    // (the drop is the query frame's event and the end is the Hub's message: which comes first is the browser's choice)
    await open(p);
    await tell(p, { type: 'dbmn.runDrag', executionId: 'run-9' });
    await tell(p, plan());
    await expect(p.locator('#queryAdds')).toHaveClass(/query-drop-new/);
    await p.evaluate(() => {
        window.postMessage({ type: 'dbmn.runDragEnd' }, '*');
        return new Promise(done => setTimeout(() => {
            const n = document.querySelector('#queryAdds'), r = n.getBoundingClientRect();
            n.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: r.left + 5, clientY: r.top + 5, dataTransfer: new DataTransfer() }));
            done();
        }, 60));
    });
    await expect.poll(() => posted(p, 'query.dropRun')).toEqual([{ type: 'query.dropRun', executionId: 'run-9', onView: '', mode: 'new' }]);
    await expect(p.locator('.query-drop-new, .query-drop-view')).toHaveCount(0);
    // A drag long over is forgotten: a stray drop adds nothing
    await tell(p, { type: 'dbmn.runDrag', executionId: 'run-7' });
    await tell(p, { ...plan(), executionId: 'run-7' });
    await tell(p, { type: 'dbmn.runDragEnd' });
    await p.waitForTimeout(600);
    await fire(p, '#queryAdds', 'drop');
    expect((await posted(p, 'query.dropRun')).length).toBe(1);
});

test('dropped before the host has said where it may land (a slow host, the pointer at rest): the drop waits for the answer, then lands', async ({ page: p }) => {
    // (James, 2026-12-16: "dragging is not working from History": the slot lit, the drop never came)
    await open(p);
    await tell(p, { type: 'dbmn.runDrag', executionId: 'run-9' });
    expect(await fire(p, slotA, 'dragover', 0.75)).toBe(true);
    await fire(p, slotA, 'drop', 0.75);
    await tell(p, { type: 'dbmn.runDragEnd' });
    await p.waitForTimeout(700);     // (longer than a drag is remembered after its end: a kept drop is not forgotten)
    expect(await posted(p, 'query.dropRun')).toEqual([]);
    // The answer: that view takes it, and the drop was on its right half
    await tell(p, plan());
    await expect.poll(() => posted(p, 'query.dropRun')).toEqual([{ type: 'query.dropRun', executionId: 'run-9', onView: 'vA', mode: 'compare' }]);
    await expect(p.locator('.query-drop-new, .query-drop-view, .query-drop-refuse')).toHaveCount(0);
});

test('dropped before the answer, and the answer is no: nothing is added, and it says why', async ({ page: p }) => {
    await open(p);
    await p.evaluate(() => { window.warned = []; window.DbmnToast = { ...(window.DbmnToast || {}), warn: t => window.warned.push(t) }; });
    await tell(p, { type: 'dbmn.runDrag', executionId: 'run-9' });
    expect(await fire(p, '#queryAdds', 'dragover')).toBe(true);
    await fire(p, '#queryAdds', 'drop');
    await tell(p, { type: 'query.dropPlan', executionId: 'run-9', plan: { refuse: 'Still running', newView: '', views: [] } });
    await expect.poll(() => p.evaluate(() => window.warned)).toEqual(['Not added. Still running.']);
    expect(await posted(p, 'query.dropRun')).toEqual([]);
    await expect(p.locator('.query-drop-new, .query-drop-view, .query-drop-refuse')).toHaveCount(0);
});

test('two drags in a row: the second lands as the first did', async ({ page: p }) => {
    await open(p);
    for (const id of ['run-8', 'run-9']) {
        await tell(p, { type: 'dbmn.runDrag', executionId: id });
        await tell(p, { ...plan(), executionId: id });
        await expect(p.locator('#queryAdds')).toHaveClass(/query-drop-new/);
        expect(await fire(p, '#queryAdds', 'dragover')).toBe(true);
        await fire(p, '#queryAdds', 'drop');
        await tell(p, { type: 'dbmn.runDragEnd' });
        // (the host's answer: the query with a view more, read)
        await tell(p, state([view('vA', 'Assignments'), view('vB', 'Stock'), ...(id === 'run-8' ? [view('vC', 'Carriers')] : [view('vC', 'Carriers'), view('vD', 'Bins')])]));
    }
    expect((await posted(p, 'query.dropRun')).map(m => m.executionId)).toEqual(['run-8', 'run-9']);
});

test('a full query: no new view, and Replace alone across the slot when the compare has no room', async ({ page: p }) => {
    await open(p);
    await tell(p, { type: 'dbmn.runDrag', executionId: 'run-9' });
    await tell(p, { type: 'query.dropPlan', executionId: 'run-9', plan: { refuse: '', newView: 'This query is full: 10 views', views: [{ view: 'vA', replace: 'Replace SIT with UAT', compare: '' }] } });
    await expect(p.locator('#queryAdds')).toHaveAttribute('data-drop-says', 'This query is full: 10 views');
    expect(await fire(p, '#queryAdds', 'dragover')).toBe(false);
    // (the right half too is Replace: there is no Compare to drop on)
    await fire(p, slotA, 'drop', 0.8);
    await expect.poll(() => posted(p, 'query.dropRun')).toEqual([{ type: 'query.dropRun', executionId: 'run-9', onView: 'vA', mode: 'replace' }]);
});

test('an answer for another drag is not this one\'s; and the slots drawn again mid-drag keep their marks', async ({ page: p }) => {
    await open(p);
    await tell(p, { type: 'dbmn.runDrag', executionId: 'run-9' });
    await tell(p, { ...plan(), executionId: 'run-8' });
    await p.waitForTimeout(150);
    await expect(p.locator('.query-drop-view')).toHaveCount(0);
    await tell(p, plan());
    await expect(p.locator(slotA)).toHaveClass(/query-drop-view/);
    await tell(p, state([view('vA', 'Assignments'), view('vB', 'Stock')]));
    await expect(p.locator(slotA)).toHaveClass(/query-drop-view/);
    await expect(p.locator('#queryAdds')).toHaveClass(/query-drop-new/);
});

test('the Hub is told when the query takes a result (Views, Join) and when it does not; Enter in its search adds only then', async ({ page: p }) => {
    await open(p);
    await expect.poll(async () => (await posted(p, '__queryTakes__')).at(-1)).toEqual({ type: '__queryTakes__', takes: true, name: 'Pick face' });
    await tell(p, { type: 'dbmn.runAdd', executionId: 'run-9' });
    await expect.poll(() => posted(p, 'query.dropRun')).toEqual([{ type: 'query.dropRun', executionId: 'run-9', onView: '', mode: 'new' }]);
    // The runs the search shows: asked of the host, its answer passed back to the Hub
    await tell(p, { type: 'dbmn.runsShown', ids: ['run-1', 'run-2'] });
    await expect.poll(() => posted(p, 'query.whyNot')).toEqual([{ type: 'query.whyNot', ids: ['run-1', 'run-2'] }]);
    await tell(p, { type: 'query.whyNot', reasons: { 'run-2': 'Still running' } });
    await expect.poll(() => posted(p, '__queryRefusals__')).toEqual([{ type: '__queryRefusals__', reasons: { 'run-2': 'Still running' } }]);
});

test('a view\'s slot starts as its History row does: the result\'s tick and title; under it, its name in the query, its View and where', async ({ page: p }) => {
    // (James, 2026-12-16: "at least the first line needs to be the same… I wanna see which history items I've pulled in")
    await open(p);
    await tell(p, state([
        { ...view('vA', 'assignments'), title: 'Assignments nightly', status: 'completed', view: 'Lines' },
        // (saved before a slot kept its result's title: its name, as before; no View: its top-level fields)
        view('vB', 'Stock'),
        { ...view('vC', 'items'), file: 'items.xlsx' }
    ]));
    const a = p.locator(slotA);
    await expect(a.locator('.query-slot-text')).toHaveText('Assignments nightly');
    await expect(a.locator('.query-slot-status svg')).toHaveCount(1);
    await expect(a.locator('.query-slot-what')).toHaveText(/^assignments · Lines · SIT/);
    // (its name in the query has one hook wherever it is said: under a result's title, or as a file's first line)
    await expect(p.locator('#queryViews .query-slot-alias')).toHaveText(['assignments', 'Stock', 'items']);
    // (the tick sits before the title, on its line)
    // (both read in one go: the slots slide to their places as they are drawn, and two readings apart in time disagree)
    const [tick, text] = await a.evaluate(n => ['.query-slot-status', '.query-slot-text'].map(q => { const r = n.querySelector(q).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }));
    expect(tick.x + tick.width).toBeLessThanOrEqual(text.x + 1);
    expect(Math.abs((tick.y + tick.height / 2) - (text.y + text.height / 2))).toBeLessThan(3);
    const b = p.locator('#queryViews .compare-result[data-view="vB"]');
    await expect(b.locator('.query-slot-text')).toHaveText('Stock');
    await expect(b.locator('.query-slot-status')).toHaveCount(0);
    await expect(b.locator('.query-slot-what')).toHaveText(/^Top-level fields · SIT/);
    const c = p.locator('#queryViews .compare-result[data-view="vC"]');
    await expect(c.locator('.query-slot-text')).toHaveText('items');
    await expect(c.locator('.query-slot-what')).toHaveText(/^File · items\.xlsx/);
});

// A file dragged in from the computer (the browser says "Files" while it is dragged, and hands the file over on the drop)
const fireFile = (p, selector, type, name = 'stock.csv', text = 'sku,qty\nA1,4\n') => p.evaluate(([s, t, n, body]) => {
    const node = document.querySelector(s), r = node.getBoundingClientRect();
    const data = new DataTransfer();
    data.items.add(new File([body], n, { type: 'text/csv' }));
    const e = new DragEvent(t, { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, dataTransfer: data });
    node.dispatchEvent(e);
    return e.defaultPrevented;
}, [selector, type, name, text]);
const withFile = () => state([view('vA', 'Assignments'), { ...view('vF', 'stock'), file: 'stock.csv' }]);
const slotF = '#queryViews .compare-result[data-view="vF"]';

test('a CSV dragged in from the computer: the next slot takes it as a new view, a file\'s view offers to read it instead; a result\'s view does not', async ({ page: p }) => {
    await open(p);
    await tell(p, withFile());
    await expect(p.locator(slotF)).toHaveCount(1);
    // (taken from the first move, before anything is asked of anyone)
    expect(await fireFile(p, '#queryAdds', 'dragover')).toBe(true);
    await expect(p.locator('#queryAdds')).toHaveAttribute('data-drop-says', 'Drop here: a new view');
    await expect(p.locator('#queryAdds')).toHaveClass(/query-drop-new/);
    await expect(p.locator(slotF)).toHaveAttribute('data-drop-replace', 'Replace this file');
    await expect(p.locator(slotA)).not.toHaveClass(/query-drop-view/);
    // (the words fit their box: the file's slot is one whole target, not two halves)
    const says = await p.locator(slotF).evaluate(n => { const c = getComputedStyle(n, '::before'), r = n.getBoundingClientRect(); return { text: c.content, width: parseFloat(c.width), slot: r.width, other: getComputedStyle(n, '::after').content }; });
    expect(says.text).toBe('"Replace this file"');
    expect(says.width).toBeGreaterThan(says.slot - 4);
    expect(says.other).toBe('none');
    await fireFile(p, '#queryAdds', 'drop');
    await expect.poll(() => posted(p, 'query.addFile')).toEqual([{ type: 'query.addFile', name: 'stock.csv', text: 'sku,qty\nA1,4\n' }]);
    await expect(p.locator('.query-drop-new, .query-drop-view')).toHaveCount(0);
});

test('a file dropped on a file\'s view: that view reads it instead', async ({ page: p }) => {
    await open(p);
    await tell(p, withFile());
    await expect(p.locator(slotF)).toHaveCount(1);
    expect(await fireFile(p, slotF, 'dragover', 'stock-new.csv')).toBe(true);
    await expect(p.locator(slotF)).toHaveClass(/is-over-replace/);
    await expect(p.locator('#queryAdds')).not.toHaveClass(/is-over/);
    await fireFile(p, slotF, 'drop', 'stock-new.csv');
    await expect.poll(() => posted(p, 'query.fileData')).toEqual([{ type: 'query.fileData', id: 'vF', name: 'stock-new.csv', text: 'sku,qty\nA1,4\n' }]);
    expect(await posted(p, 'query.addFile')).toEqual([]);
});

test('a file that is no CSV or Excel file: not read, and it says so; let go anywhere, it never opens in place of the page', async ({ page: p }) => {
    await open(p);
    await p.evaluate(() => { window.warned = []; window.DbmnToast = { ...(window.DbmnToast || {}), warn: t => window.warned.push(t) }; });
    expect(await fireFile(p, 'body', 'dragover', 'photo.png')).toBe(true);
    expect(await fireFile(p, 'body', 'drop', 'photo.png')).toBe(true);
    await expect.poll(() => p.evaluate(() => window.warned)).toEqual(['photo.png is not a CSV or Excel file.']);
    expect(await posted(p, 'query.addFile')).toEqual([]);
    await expect(p.locator('.query-drop-new, .query-drop-view')).toHaveCount(0);
});

test('Add a view opens History beside the query, and Another run of a view that endpoint\'s results: no dialog (James, 2026-12-17)', async ({ page: p }) => {
    const errors = await open(p);
    await p.locator('#queryAddBtn').click();
    await expect.poll(() => posted(p, '__openHistory__')).toEqual([{ type: '__openHistory__', endpointId: '' }]);
    await tell(p, state([Object.assign(view('vA', 'Assignments'), { endpointId: 'lia' }), view('vB', 'Stock')]));
    await p.locator(`${slotA} .compare-result-btn`).click();
    await p.getByText('Add another run of Assignments').click();
    await expect.poll(() => posted(p, '__openHistory__')).toEqual([{ type: '__openHistory__', endpointId: '' }, { type: '__openHistory__', endpointId: 'lia' }]);
    // Nothing was asked of the host, and no window opened over the query
    expect(await posted(p, 'query.sources')).toEqual([]);
    await expect(p.locator('.dbmn-modal')).toHaveCount(0);
    expect(errors).toEqual([]);
});

test('several results dragged together: the next slot says how many, no view is split, and the drop carries them all', async ({ page: p }) => {
    const errors = await open(p);
    await tell(p, { type: 'dbmn.runDrag', executionId: 'run-9', executionIds: ['run-9', 'run-8', 'run-7'] });
    await expect.poll(() => posted(p, 'query.dragRun')).toEqual([{ type: 'query.dragRun', executionId: 'run-9', executionIds: ['run-9', 'run-8', 'run-7'] }]);
    await expect(p.locator('#queryAdds')).toHaveAttribute('data-drop-says', 'Drop here: 3 results');
    await tell(p, { type: 'query.dropPlan', executionId: 'run-9', plan: { refuse: '', newView: '', views: [], says: 'Drop here: 2 of 3 results (1 left out: already in this query (Stock))' } });
    await expect(p.locator('#queryAdds')).toHaveAttribute('data-drop-says', 'Drop here: 2 of 3 results (1 left out: already in this query (Stock))');
    await expect(p.locator('.query-drop-view')).toHaveCount(0);
    expect(await fire(p, slotA, 'dragover')).toBe(true);
    await fire(p, slotA, 'drop');
    await expect.poll(() => posted(p, 'query.dropRun')).toEqual([{ type: 'query.dropRun', executionId: 'run-9', onView: '', mode: 'new', executionIds: ['run-9', 'run-8', 'run-7'] }]);
    // Added together from History's menu (Add 3 to this query): the same
    await p.evaluate(() => { window.posted.length = 0; });
    await tell(p, { type: 'query.idle' });
    await tell(p, { type: 'dbmn.runAdd', executionId: 'run-9', executionIds: ['run-9', 'run-8'] });
    await expect.poll(() => posted(p, 'query.dropRun')).toEqual([{ type: 'query.dropRun', executionId: 'run-9', onView: '', mode: 'new', executionIds: ['run-9', 'run-8'] }]);
    expect(errors).toEqual([]);
});
