/**
 * Query's Join step and Advanced, the window a join is written in, in a real browser: the real page (query-page.ts's
 * template, query-page.js, query-join-edit.js), the host faked. The agreed mock (James, 2026-12-17): two tiles on the
 * left of a join, side by side and two lines high (Advanced, then how the views join); the simple path on the step
 * (dropdowns, + AND, ×, the type's menu); everything more written in Advanced, which shows what the join does to the
 * rows as it is typed.
 *
 *   npm run test:e2e:webview      (no backend needed)
 */
import { test, expect } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { poorText } from './text-contrast.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(import.meta.url);
const ts = require('typescript');

/** A TypeScript file of the app, run here (only the page's template: no app code beyond it). */
function load(rel, stubs) {
    const out = ts.transpileModule(readFileSync(join(ROOT, rel), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
    const module = { exports: {} };
    new Function('require', 'module', 'exports', out)(name => stubs[name], module, module.exports);
    return module.exports;
}
const pages = load('src/screens/pages.ts', { '../utils/version-label': { versionLabel: () => '' } });
const { buildQueryPage } = load('src/screens/query/query-page.ts', { '../pages': pages });
const asset = rel => pathToFileURL(join(ROOT, 'src/webviews', rel)).href;


const view = (id, name, columns) => ({ id, name, run: '', runOf: '', endpointName: `${name}.csv`, columns: columns.map(c => ({ name: c, sample: `${c}-1` })) });
const STATS = { leftRows: 100, leftMatched: 60, rightRows: 80, rightMatched: 60, rowsAfter: 100, relationship: 'manyToOne' };
/** Three views: a plain join (Stock to Locations), and a written one (LIA: a function on its key, and a condition). */
const STATE = {
    type: 'query.state', name: 'Pick face', reached: 2, compare: null,
    views: [view('vS', 'Stock', ['sku', 'loc', 'qty']), view('vL', 'Locations', ['id', 'zone']), view('vA', 'LIA', ['item', 'type', 'loc'])],
    joins: [
        { view: 'vL', kind: 'left', on: [{ left: { view: 'vS', column: 'loc' }, right: { view: 'vL', column: 'id' } }], text: ['@Stock.loc = @Locations.id'], stats: STATS },
        {
            view: 'vA', kind: 'inner', on: [{ left: { view: 'vS', column: 'sku' }, right: { view: 'vA', column: 'item' } }], stats: STATS,
            text: ["@Stock.sku | join:'X-' @ = @LIA.item", 'and @LIA.type = GTP'],
            written: [
                { shape: 'pair', view: 'vA', text: "@sku | join:'X-' @ = @item", full: "@Stock.sku | join:'X-' @ = @LIA.item", locked: false,
                    left: { view: 'vS', column: '', text: "@sku | join:'X-' @", full: "@Stock.sku | join:'X-' @" }, right: { view: 'vA', column: 'item', text: '@item', full: '@LIA.item' } },
                { shape: 'right', view: 'vA', text: '@type = GTP', full: '@LIA.type = GTP', locked: false }
            ]
        }
    ],
    columns: [{ view: 'vS', column: 'sku' }], resultColumns: [], total: 0,
    lookupTables: [{ id: 't1', name: 'Units', count: 12, columns: [{ id: 'c1', name: 'code' }, { id: 'c2', name: 'value' }] }]
};
const PREVIEW = {
    heads: [{ left: "@sku | join:'X-' @", op: '=', right: '@item', word: '', line: 0 }, { left: '@type', op: '=', right: 'GTP', word: 'and', line: 1 }],
    rows: [
        { cells: [{ left: 'X-A1', right: 'X-A1', pass: true }, { left: 'GTP', right: 'GTP', pass: true }], status: 'joined', first: true },
        { cells: [{ left: 'X-A1', right: 'X-A1', pass: true }, { left: 'BULK', right: 'GTP', pass: false }], status: 'out', fails: [2] },
        { cells: [{ left: 'X-C3', right: null, pass: false }, { left: null, right: 'GTP', pass: null }], status: 'none', first: true }
    ],
    counts: { tried: 2, matched: 1, joined: 1, out: 1, none: 1 }, base: 'vS', baseName: 'Stock', joiningName: 'LIA', searchColumns: ['Stock.sku', 'Stock.loc', 'Stock.qty', 'Locations.id', 'Locations.zone'], read: { base: 2, baseOf: 2, joining: 3, joiningOf: 3 }
};
const FUNCTIONS = [{ name: 'trim', typed: 'trim', label: 'Trim', description: 'Spaces off both ends', words: ['strip'], group: 'Text', example: { formula: '@sku | trim', from: ' A1 ', to: 'A1' } }, { name: 'upper', typed: 'upper', label: 'Capitals', description: 'Every letter a capital', words: ['caps'], group: 'Text', example: { formula: '@sku | upper', from: 'a1', to: 'A1' } },
    { name: 'lookup', typed: 'lookup:<table> <from column> <to column>', label: 'Lookup', description: 'Swaps a value for a code from a lookup table', words: ['vlookup'], group: 'Lookup', example: { formula: '@uom | lookup:uom tms wms', from: 'EA', to: 'EACH' } }];

async function joinStep(p, state = STATE) {
    await p.setViewportSize({ width: 1400, height: 860 });
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    // The host, faked: Advanced's sample answered as the host answers it (a line with "nope" doesn't read)
    await p.addInitScript(([preview, functions]) => {
        window.posted = [];
        window.acquireVsCodeApi = () => ({
            postMessage: m => {
                window.posted.push(m);
                if (m.type !== 'query.joinPreview') return;
                const bad = m.lines.findIndex(l => l.includes('nope'));
                setTimeout(() => window.postMessage(bad >= 0 ? { type: 'query.joinPreview', seq: m.seq, error: 'There is no column "nope".', line: bad, functions }
                    : { type: 'query.joinPreview', seq: m.seq, preview, written: m.lines.join(' ').includes('|') || m.lines.length > 1 && m.lines.some(l => !/^(and )?@\S+ = @\S+$/.test(l)), functions }, '*'), 0);
            },
            getState: () => null, setState: () => {}
        });
    }, [PREVIEW, FUNCTIONS]);
    const dir = join(ROOT, '.dev-local', 'query-join-advanced');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `page-${process.pid}.html`);   // (one per worker: side by side, tests wrote over each other's)
    writeFileSync(file, buildQueryPage(asset, { queryId: 'qry-j', name: 'Pick face' }));
    await p.goto(pathToFileURL(file).href);
    await p.evaluate(s => {
        window.postMessage({ type: 'query.init', name: s.name, reached: 2, prefs: {} }, '*');
        window.postMessage(s, '*');
    }, state);
    // (a dark theme's colours, as the app gives them: the page as a file has none)
    await p.addStyleTag({ content: ':root{--vscode-editor-background:#1e1e1e;--vscode-foreground:#cccccc;--vscode-descriptionForeground:#9d9d9d;--vscode-input-background:#313131;--vscode-input-foreground:#cccccc;--vscode-input-border:#3c3c3c;--vscode-panel-border:#3c3c3c;--vscode-focusBorder:#0078d4;--vscode-errorForeground:#f85149;--vscode-charts-green:#89d185;--vscode-charts-yellow:#cca700;--vscode-list-activeSelectionBackground:#04395e;--vscode-list-activeSelectionForeground:#ffffff;--vscode-dropdown-background:#313131;--vscode-dropdown-border:#3c3c3c;--vscode-editorWidget-background:#252526;--vscode-textLink-foreground:#4daafc;--vscode-button-background:#0078d4;--vscode-button-foreground:#ffffff;--vscode-button-secondaryBackground:#313131;--vscode-button-secondaryForeground:#cccccc} body{background:#1e1e1e;color:#cccccc}' });
    await p.addStyleTag({ content: ':root{--vscode-font-family:system-ui,sans-serif;--vscode-font-size:13px;--vscode-editor-font-family:monospace} body{font-family:var(--vscode-font-family);font-size:var(--vscode-font-size)}' });
    await p.getByRole('button', { name: 'Next: Join' }).click();
    await expect(p.locator('#queryJoins section.query-join')).toHaveCount(2);
    return errors;
}
const sent = (p, type) => p.evaluate(t => window.posted.filter(m => m.type === t), type);
const box = l => l.evaluate(n => { const r = n.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), r: Math.round(r.right), b: Math.round(r.bottom) }; });
const shots = join(ROOT, '.dev-local', 'query-join-advanced');

test('the Join step: two tiles on the left of each join (Advanced, then how the views join), side by side and two lines high; no ƒ on a line', async ({ page: p }) => {
    const errors = await joinStep(p);
    const plain = p.locator('#queryJoins section.query-join').nth(0);
    const adv = plain.locator('[data-advanced]');
    const kind = plain.locator('.query-join-kind');
    await expect(adv).toHaveText('Advanced');
    await expect(kind).toContainText('Left join');
    const a = await box(adv), k = await box(kind);
    // side by side, Advanced on the left, both 56px: the height of the join's two lines
    expect([a.h, k.h, a.y === k.y, a.r <= k.x]).toEqual([56, 56, true, true]);
    const lines = plain.locator('.query-pair');
    await expect(lines).toHaveCount(2);
    const l0 = await box(lines.nth(0)), l1 = await box(lines.nth(1));
    expect(a.y >= l0.y && a.b <= l1.b).toBe(true);
    // (the tiles don't cover the first lane)
    expect(k.r <= (await box(plain.locator('.query-pair').first().locator('.dbmn-lane').first())).x).toBe(true);
    // the pencil with sparkles, drawn; quiet on a plain join, and no ƒ beside a column
    await expect(adv.locator('svg')).toHaveCount(1);
    await expect(adv).not.toHaveClass(/is-written/);
    await expect(plain.getByRole('button', { name: 'Functions on this column' })).toHaveCount(0);
    // × in its column, + AND after it
    const x = await box(plain.getByRole('button', { name: 'Clear these columns' })), and = await box(plain.locator('[data-and]'));
    expect(x.r <= and.x).toBe(true);
    await p.locator('#queryJoins').screenshot({ path: join(shots, 'step.png') });
    expect(await poorText(p, '.query-join-lead')).toEqual([]);
    expect(errors).toEqual([]);
});

test('the simple path stays on the step: + AND adds a pair of dropdowns, the type opens its menu, a pick is sent as pairs', async ({ page: p }) => {
    const errors = await joinStep(p);
    const plain = p.locator('#queryJoins section.query-join').nth(0);
    await plain.locator('[data-and]').click();
    // (another line of dropdowns: a box under each view it could join to, and its own)
    await expect(plain.locator('.query-pair').nth(1).locator('select').first()).toBeVisible();
    await expect(plain.locator('.query-pair').nth(1).locator('.dbmn-lane').nth(1).locator('select')).toHaveCount(1);
    await plain.locator('.query-join-kind').click();
    await expect(p.locator('.dbmn-context-menu')).toContainText('Outer join');
    await p.locator('.dbmn-context-menu').getByText('Outer join', { exact: true }).click();
    const got = (await sent(p, 'query.setJoin')).pop();
    expect([got.view, got.kind, got.written, got.where]).toEqual(['vL', 'outer', undefined, undefined]);
    expect(errors).toEqual([]);
});

test('a written join on the step: a plain side is a dropdown, a side with a function and a condition show as written under their view; the pencil is lit', async ({ page: p }) => {
    const errors = await joinStep(p);
    const made = p.locator('#queryJoins section.query-join').nth(1);
    await expect(made.locator('[data-advanced]')).toHaveClass(/is-written/);
    const lines = made.locator('.query-pair');
    const lane = (l, n) => lines.nth(l).locator('.dbmn-lane').nth(n);
    await expect(lane(0, 0).locator('.query-join-chip')).toHaveText("@sku | join:'X-' @");
    await expect(lane(0, 2).locator('select')).toHaveValue('item');
    await expect(lane(1, 2).locator('.query-join-chip')).toHaveText('@type = GTP');
    await expect(lane(1, 0).locator('select, button')).toHaveCount(0);
    // the chip and the dropdown keep the same two edges in their lanes
    const chip = await box(lane(1, 2).locator('.query-join-chip')), pick = await box(lane(0, 2).locator('select'));
    expect([chip.h, pick.h]).toEqual([24, 24]);
    expect(Math.abs(chip.x - pick.x) <= 1).toBe(true);
    // a dropdown repicks that side; × takes that line out
    await lane(0, 2).locator('select').selectOption('loc');
    expect((await sent(p, 'query.joinSide')).pop()).toMatchObject({ view: 'vA', line: 0, side: 'right', column: 'loc' });
    await lines.nth(1).getByRole('button', { name: 'Remove this line' }).click();
    expect((await sent(p, 'query.joinLineOut')).pop()).toMatchObject({ view: 'vA', line: 1 });
    expect(errors).toEqual([]);
});

test('a written join a column has gone from: the tile reads Fix join, in red, and the line is marked', async ({ page: p }) => {
    const state = JSON.parse(JSON.stringify(STATE));
    Object.assign(state.joins[1], { problem: 'There is no column "LIA.type".', problemLine: 1, stats: null, written: state.joins[1].text.map(t => ({ shape: 'bad', view: 'vA', text: t.replace(/^and /, ''), full: t })) });
    const errors = await joinStep(p, state);
    const made = p.locator('#queryJoins section.query-join').nth(1);
    await expect(made.locator('[data-advanced]')).toHaveText('Fix join');
    await expect(made.locator('[data-advanced]')).toHaveClass(/is-bad/);
    await expect(made.locator('.query-join-chip.is-bad')).toHaveCount(2);
    await expect(made.locator('[data-and]')).toHaveCount(0);
    expect(errors).toEqual([]);
});

test('Advanced: the types across the top, the join as text, its sample with a mark per test and a status per row; Apply sends the lines', async ({ page: p }) => {
    const errors = await joinStep(p);
    await p.locator('#queryJoins section.query-join').nth(1).locator('[data-advanced]').click();
    const win = p.getByRole('dialog');
    await expect(win.locator('.query-je-kind')).toHaveText([/Compare/, /^Join/, /Left join/, /Right join/, /Outer join/]);
    await expect(win.locator('.query-je-kind.is-on')).toContainText('Only rows both have');
    // (Compare matches on keys only: not offered on a written join)
    await expect(win.locator('.query-je-kind[data-kind="compare"]')).toBeDisabled();
    await expect(win.locator('textarea')).toHaveValue("@Stock.sku | join:'X-' @ = @LIA.item\nand @LIA.type = GTP");
    // the text is coloured as the Functions window colours a formula: columns, the function, text in quotes, and / the signs
    const hl = win.locator('.dbmn-fx-hl');
    await expect(hl.locator('.dbmn-fx-t-column')).toHaveText(['@Stock.sku', '@', '@LIA.item', '@LIA.type']);
    await expect(hl.locator('.dbmn-fx-t-function')).toHaveText(['join']);
    await expect(hl.locator('.dbmn-fx-t-text')).toHaveText(["'X-'"]);
    await expect(hl.locator('.dbmn-fx-t-test')).toHaveText(['=', 'and', '=']);
    await expect(hl.locator('.is-bad')).toHaveCount(0);
    // (the coloured text is exactly under the text typed: same box, same font)
    const same = await win.evaluate(w => { const a = w.querySelector('textarea'), h = w.querySelector('.dbmn-fx-hl'); const ca = getComputedStyle(a), ch = getComputedStyle(h); return [ca.font === ch.font, ca.padding === ch.padding, a.getBoundingClientRect().left === h.getBoundingClientRect().left, a.getBoundingClientRect().top === h.getBoundingClientRect().top]; });
    expect(same).toEqual([true, true, true, true]);
    await expect(win.locator('.query-je-tab tr')).toHaveCount(4);
    await expect(win.locator('.query-je-mark')).toHaveText(['=', '=', '=', '≠', '≠']);
    await expect(win.locator('.query-je-pill')).toHaveText(['Joined', 'Left out', 'No match']);
    await expect(win.locator('.query-je-why')).toHaveText(['line 2 fails', 'dropped']);
    await expect(win.locator('.query-je-said')).toContainText('1 joined');
    await p.screenshot({ path: join(shots, 'window.png') });
    // (we always test text: every piece in the window reads against what is behind it)
    expect(await poorText(p, '.query-je')).toEqual([]);
    // a left join keeps the row that finds none, and says so
    await win.locator('.query-je-kind[data-kind="left"]').click();
    await expect(win.locator('.query-je-why').nth(1)).toHaveText('kept, LIA blank');
    // the heading filters by status
    await win.locator('.query-je-status').click();
    await p.locator('.dbmn-context-menu').getByText('Left out', { exact: true }).click();
    await expect(win.locator('.query-je-pill')).toHaveText(['Joined', 'No match']);
    await win.getByRole('button', { name: 'Apply' }).click();
    await expect(win).toHaveCount(0);
    expect((await sent(p, 'query.setJoin')).pop()).toEqual({ type: 'query.setJoin', view: 'vA', kind: 'left', written: ["@Stock.sku | join:'X-' @ = @LIA.item", 'and @LIA.type = GTP'] });
    expect((await sent(p, 'query.joinPreviewClosed')).length).toBe(1);
    expect(errors).toEqual([]);
});

test('Advanced while typing: @ offers the columns, | the functions; a mistake is said under the box and the window keeps its height; typed text is not lost to Esc', async ({ page: p }) => {
    const errors = await joinStep(p);
    await p.locator('#queryJoins section.query-join').nth(0).locator('[data-advanced]').click();
    const win = p.getByRole('dialog');
    const area = win.locator('textarea');
    await expect(area).toHaveValue('@Stock.loc = @Locations.id');
    await expect(win.locator('.query-je-tab tr')).toHaveCount(4);
    const before = await box(win);
    await area.press('End');
    await area.pressSequentially(' | t');
    await expect(win.locator('.query-je-offer')).toHaveCount(1);
    await area.press('Enter');
    await expect(area).toHaveValue('@Stock.loc = @Locations.id | trim');
    await area.pressSequentially('\nand @Stock.q');
    await expect(win.locator('.query-je-offer code')).toHaveText(['@Stock.qty']);
    await area.press('Tab');
    await area.pressSequentially(' = @LIA.nope');
    await expect(win.locator('.query-je-msg')).toHaveText('Line 2: There is no column "nope".');
    // (and the column no view has is underlined where it is)
    await expect(win.locator('.dbmn-fx-hl .is-bad')).toHaveText(['@LIA.nope']);
    await expect(win.getByRole('button', { name: 'Apply' })).toBeDisabled();
    await expect(win.locator('.query-je-table')).toHaveClass(/is-stale/);
    // (four lines fit in the box's three-line room plus one: the window's place is kept, its table still there)
    const after = await box(win);
    expect([after.x, after.y, after.w]).toEqual([before.x, before.y, before.w]);
    await expect(win.locator('.query-je-tab tr')).toHaveCount(4);
    // Esc asks once; a second closes, and nothing is sent
    await area.press('Escape');
    await expect(win.getByRole('button', { name: 'Discard changes' })).toBeFocused();
    await expect(win).toHaveCount(1);
    await p.keyboard.press('Escape');
    await expect(win).toHaveCount(0);
    expect((await sent(p, 'query.setJoin')).length).toBe(0);
    expect(errors).toEqual([]);
});

test('Advanced finds a function by any word for it, and lookup offers its table, then its columns', async ({ page: p }) => {
    const errors = await joinStep(p);
    await p.locator('#queryJoins section.query-join').nth(0).locator('[data-advanced]').click();
    const win = p.getByRole('dialog');
    const area = win.locator('textarea');
    await area.press('End');
    await area.pressSequentially(' | vlook');
    await expect(win.locator('.query-je-offer code')).toHaveText(['lookup:']);
    await area.press('Enter');
    await expect(win.locator('.query-je-offer code')).toHaveText(['Units']);
    await expect(win.locator('.query-je-offer-says')).toHaveText(['12 rows: code, value']);
    await area.press('Enter');
    await expect(win.locator('.query-je-offer code')).toHaveText(['code', 'value']);
    await area.press('Enter');
    // (the column it becomes: not the one the value is in)
    await expect(win.locator('.query-je-offer code')).toHaveText(['value']);
    await area.press('Enter');
    await expect(area).toHaveValue('@Stock.loc = @Locations.id | lookup:Units code value ');
    await expect(win.locator('.query-je-offer')).toHaveCount(0);
    expect(errors).toEqual([]);
});

test('no ƒ on an ordinary join\'s sides; a formula the host could not move into the join\'s text keeps its ƒ, so it is seen', async ({ page: p }) => {
    let errors = await joinStep(p);
    await expect(p.locator('#queryJoins section.query-join').nth(0).getByRole('button', { name: 'Functions on this column' })).toHaveCount(0);
    expect(errors).toEqual([]);
    // (the host moves a key's formula into the text as the query opens; one that does not start from its own column
    // stays on its key and still runs)
    const state = JSON.parse(JSON.stringify(STATE));
    state.joins[0].on[0].right.chain = "'X-' | join:@id";
    errors = await joinStep(p, state);
    await expect(p.locator('#queryJoins section.query-join').nth(0).getByRole('button', { name: 'Functions on this column' })).toHaveCount(1);
    expect(errors).toEqual([]);
});

test('Compare picked: the rows are still Joined or No match; a key is joined on, not compared', async ({ page: p }) => {
    const errors = await joinStep(p);
    await p.locator('#queryJoins section.query-join').nth(0).locator('[data-advanced]').click();
    const win = p.getByRole('dialog');
    await win.locator('.query-je-kind[data-kind="compare"]').click();
    await expect(win.locator('.query-je-kind.is-on')).toContainText('Compare');
    const said = await win.locator('.query-je-pill').allTextContents();
    expect(said.length).toBeGreaterThan(0);
    expect(said.filter(t => !['Joined', 'Left out', 'No match'].includes(t))).toEqual([]);
    await expect(win.locator('.query-je-status')).not.toContainText(/Compared|Missing/);
    expect(errors).toEqual([]);
});

test('Functions opens the Functions window\'s own list: a search by any word, the functions under their groups, a pick written at the cursor', async ({ page: p }) => {
    const errors = await joinStep(p);
    await p.locator('#queryJoins section.query-join').nth(0).locator('[data-advanced]').click();
    const win = p.getByRole('dialog');
    await win.getByRole('button', { name: 'Functions' }).click();
    const list = win.locator('.dbmn-fx-catpop');
    await expect(list.locator('.dbmn-fx-search')).toBeFocused();
    await expect(list.locator('h3')).toHaveText(['Text', 'Lookup']);
    await expect(list.locator('.dbmn-fx-opt-name')).toHaveText([/^Trim/, /^Capitals/, /^Lookup/]);
    // (it is under its button and inside the screen, never a column down the whole window)
    const at = await box(list), btn = await box(win.getByRole('button', { name: 'Functions' }));
    expect(at.y >= btn.b && at.w <= 460 && at.b <= 860).toBe(true);
    await p.keyboard.type('caps');
    await expect(list.locator('.dbmn-fx-opt-name')).toHaveText([/^Capitals/]);
    await expect(list.locator('h3')).toHaveCount(0);
    await p.keyboard.press('Enter');
    await expect(list).toBeHidden();
    await expect(win.locator('textarea')).toHaveValue('@Stock.loc = @Locations.id | upper');
    await expect(win.locator('textarea')).toBeFocused();
    expect(await poorText(p, '.query-je')).toEqual([]);
    expect(errors).toEqual([]);
});

test('Advanced\'s search is the app\'s search: @ offers the columns of both views, then the signs; what is typed is sent for the host to read', async ({ page: p }) => {
    const errors = await joinStep(p);
    await p.locator('#queryJoins section.query-join').nth(0).locator('[data-advanced]').click();
    const win = p.getByRole('dialog');
    const find = win.locator('.query-je-find');
    await find.click();
    await find.pressSequentially('@');
    const offers = win.locator('.query-je-findpop .query-je-offer code');
    await expect(offers).toHaveText(['@Locations.id', '@Locations.zone', '@Stock.loc', '@Stock.qty', '@Stock.sku']);
    await find.pressSequentially('zo');
    await expect(offers).toHaveText(['@Locations.zone']);
    await find.press('Enter');
    await expect(find).toHaveValue('@Locations.zone');
    // (then the signs it takes, as in every table's search)
    await expect(offers.first()).toHaveText('=');
    await find.pressSequentially('=A');
    await expect.poll(async () => (await sent(p, 'query.joinPreview')).pop().find).toBe('@Locations.zone=A');
    expect(errors).toEqual([]);
});
