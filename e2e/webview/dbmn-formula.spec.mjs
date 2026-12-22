/**
 * DbmnFormula (shared/dbmn-formula.js), the formula builder (dobermann#30), in a real browser from the real files. Its
 * host is the real working out (src/services/formula, answerFormula) on made-up rows, as a screen's host answers it:
 * the page only draws.
 *
 *   npm run test:e2e:webview      (no backend needed)
 */
import { test, expect } from '@playwright/test';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(import.meta.url);
const ts = require('typescript');
/** The formula module from its TypeScript, each file transpiled as it is required (the host's own code, no build needed). */
const loaded = new Map();
function load(file) {
    if (loaded.has(file)) return loaded.get(file).exports;
    const module = { exports: {} };
    loaded.set(file, module);
    if (file.endsWith('.js')) { module.exports = require(file); return module.exports; }
    const out = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText;
    const req = name => {
        if (!name.startsWith('.')) return require(name);
        const base = resolve(dirname(file), name);
        const hit = [`${base}.ts`, join(base, 'index.ts'), base].find(c => existsSync(c) && statSync(c).isFile());
        if (!hit) throw new Error(`${name} from ${file}`);
        return load(hit);
    };
    new Function('require', 'module', 'exports', out)(req, module, module.exports);
    return module.exports;
}
const { answerFormula } = load(join(ROOT, 'src/services/formula/index.ts'));

const read = rel => readFileSync(join(ROOT, 'src/webviews', rel), 'utf8');
const STYLES = ['shared/atomic.css', 'shared/core.css', 'shared/buttons.css', 'shared/tables.css', 'shared/console.css', 'shared/search.css', 'shared/modals.css',
    'shared/column-head.css', 'shared/column-drag.css', 'shared/dbmn-table.css', 'shared/dbmn-formula.css'];
const SCRIPTS = ['shared/icons.js', 'shared/search-matcher.js', 'shared/value-formatter.js', 'shared/dbmn-modal.js', 'shared/dbmn-clipboard.js', 'shared/cell-detail.js',
    'shared/virtual-window.js', 'shared/dbmn-context-menu.js', 'shared/column-drag.js', 'shared/column-head.js', 'shared/dbmn-table.js', 'shared/help-mode.js', 'shared/dbmn-formula.js'];

/** A Query column's rows, and a lookup table. */
const CTX = {
    columns: ['sku', 'onHand', 'allocated', 'uom', 'status'],
    rows: [
        { values: { sku: ' sku-woof ', onHand: 1428, allocated: 310, uom: 'EA', status: 'Available' } },
        { values: { sku: 'SKU-BARK', onHand: 96, allocated: 96, uom: 'CS', status: 'On hold' } },
        { values: { sku: 'sku-nap', onHand: 40, allocated: 55, uom: 'PL', status: 'Damaged' } }
    ],
    tables: [{ name: 'uom', columns: [{ id: 'a', name: 'tms' }, { id: 'b', name: 'wms' }], rows: [{ a: 'EA', b: 'EACH' }, { a: 'CS', b: 'CASE' }] }],
    result: 'Shows', startNote: 'As in the result'
};

const page = () => `<!doctype html><html><head>
<style>:root{--vscode-foreground:#ccc;--vscode-editor-background:#1e1e1e;--vscode-panel-border:#444;--vscode-input-background:#2a2a2a;--vscode-textLink-foreground:#4daafc;--vscode-focusBorder:#0078d4}
${STYLES.map(read).join('\n')}
body{margin:0;padding:16px;background:#1e1e1e;color:#ccc;font:13px sans-serif}</style>
${SCRIPTS.map(rel => `<script>${read(rel)}</script>`).join('\n')}</head><body>
<script>
  window.added = []; window.opened = [];
  window.helpOpened = []; window.vscode = { postMessage: m => { if (m && m.type === 'openExternalUrl') window.helpOpened.push(m.payload.url); } };
  window.openIt = (text, extra) => { window.result = undefined; DbmnFormula.open(Object.assign({ title: 'Functions on sku', text, analyse: ask => window.analyse(ask),
      onAddLookupRow: async row => { window.added.push(row); return { ok: true }; }, onOpenLookup: name => window.opened.push(name), onNewLookup: () => window.opened.push('new') }, extra || {})).then(r => { window.result = r; }); };
</script></body></html>`;

async function open(p, text, extra) {
    await p.setContent(page());
    await p.exposeFunction('analyse', ask => answerFormula(ask, p.__ctx || CTX));
    await p.evaluate(([t, e]) => window.openIt(t, e), [text, extra || null]);
    await expect(p.locator('.dbmn-fx-builder')).toBeVisible();
    return p.locator('.dbmn-fx-input');
}
const bar = p => p.locator('.dbmn-fx-input');
const headings = p => p.locator('dbmn-table th').allTextContents();

test.describe('DbmnFormula: the formula builder', () => {
    test('colours each piece: a column, the function (bold), text, a number, the joining marks quiet', async ({ page: p }) => {
        await open(p, "@sku | trim | replace:'-' '' | first:10");
        await expect(p.locator('.dbmn-fx-hl .dbmn-fx-t-column')).toHaveText('@sku');
        await expect(p.locator('.dbmn-fx-hl .dbmn-fx-t-function')).toHaveText(['trim', 'replace', 'first']);
        await expect(p.locator('.dbmn-fx-hl .dbmn-fx-t-text')).toHaveText(["'-'", "''"]);
        await expect(p.locator('.dbmn-fx-hl .dbmn-fx-t-number')).toHaveText('10');
        const weight = await p.locator('.dbmn-fx-hl .dbmn-fx-t-function').first().evaluate(n => getComputedStyle(n).fontWeight);
        expect(Number(weight)).toBeGreaterThanOrEqual(600);
    });

    test('opened with a column that is no longer there: Apply is off and the window says which name', async ({ page: p }) => {
        await open(p, '@sku | join:@ @gone');
        await expect(p.locator('.dbmn-fx-said .dbmn-fx-unfinished')).toHaveText('No column called gone');
        await expect(p.locator('.dbmn-modal-footer button', { hasText: 'Apply' })).toBeDisabled();
        // put right, the line goes and Apply is on
        const ta = bar(p);
        await ta.fill('@sku | join:@ @onHand');
        await expect(p.locator('.dbmn-fx-said .dbmn-fx-unfinished')).toHaveCount(0);
        await expect(p.locator('.dbmn-modal-footer button', { hasText: 'Apply' })).toBeEnabled();
    });

    test('@ lists the columns with the selected row\'s value; Enter takes one and | follows', async ({ page: p }) => {
        const ta = await open(p, '');
        await ta.click();
        await ta.pressSequentially('@on');
        const pop = p.locator('.dbmn-fx-pop');
        await expect(pop.locator('.dbmn-fx-opt')).toHaveCount(1);
        await expect(pop.locator('.dbmn-fx-opt')).toContainText('onHand');
        await expect(pop.locator('.dbmn-fx-opt')).toContainText('1428');
        await ta.press('Enter');
        await expect(ta).toHaveValue('@onHand | ');
    });

    test('after |, any word finds a function (no preview of it: James, 2026-12-03); a pick selects its first value', async ({ page: p }) => {
        const ta = await open(p, '@sku');
        await ta.click();
        await ta.press('End');
        await ta.pressSequentially(' | caps');
        const hit = p.locator('.dbmn-fx-pop .dbmn-fx-opt').first();
        await expect(hit).toContainText('Upper case');
        await expect(hit).not.toContainText('SKU-WOOF');
        await ta.press('Enter');
        await expect(ta).toHaveValue('@sku | upper | ');
        await ta.pressSequentially('first');
        await ta.press('Enter');
        await expect(ta).toHaveValue('@sku | upper | first:4');
        await ta.pressSequentially('3');
        await expect(ta).toHaveValue('@sku | upper | first:3');
        await expect(p.locator('.dbmn-fx-sig')).toContainText('Count');
    });

    test('a mistake is underlined and said once the cursor leaves it; while typing it is not', async ({ page: p }) => {
        const ta = await open(p, '@onHand');
        await ta.click();
        await ta.press('End');
        await ta.pressSequentially(' | subtract:allocated');
        await expect(p.locator('.dbmn-fx-hl .is-bad')).toHaveCount(0);
        await ta.press('Home');
        await expect(p.locator('.dbmn-fx-hl .is-bad')).toHaveText('allocated');
        await expect(p.locator('.dbmn-fx-said')).toContainText("Put @ before a column's name, or single quotes round text");
    });

    test('the table: no headings over it (James 2026-12-04); a column per value pulled in, one per step named by it, True/False for if, the last named by what it shows', async ({ page: p }) => {
        await open(p, "@onHand | subtract:@allocated | if:<50 'Reorder' 'OK'");
        await expect.poll(() => headings(p)).toEqual(['onHand', 'allocated', 'subtract:@allocated', '<50 ?', 'Shows']);
        await expect(p.locator('dbmn-table td[data-col="s1t"]')).toHaveText(['False', 'True', 'True']);
        await expect(p.locator('dbmn-table td[data-col="s1r"]')).toHaveText(['OK', 'Reorder', 'Reorder']);
        await expect(p.locator('.dbmn-fx-eq, .dbmn-fx-step, .dbmn-fx-x')).toHaveCount(0);
        // (a file's rows, as Query's: only read, no line to add one)
        await expect(p.locator('dbmn-table[editable]')).toHaveCount(0);
        await expect(p.locator('.dbmn-table-add-row:visible')).toHaveCount(0);
    });

    test('the list at the cursor: scrolled, it stays where it is under the mouse; no sideways scrollbar (James, 2026-12-04)', async ({ page: p }) => {
        const ta = await open(p, '@sku | ');
        await ta.click();
        await ta.evaluate(t => t.setSelectionRange(t.value.length, t.value.length));
        const list = p.locator('.dbmn-fx-pop .dbmn-fx-opts');
        await expect(list).toBeVisible();
        const box = await list.boundingBox();
        await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await p.mouse.wheel(0, 400);
        await expect.poll(() => list.evaluate(e => e.scrollTop)).toBeGreaterThan(100);
        const top = await list.evaluate(e => e.scrollTop);
        await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 40);
        await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 80);
        await p.waitForTimeout(300);
        expect(await list.evaluate(e => e.scrollTop)).toBe(top);
        await expect(p.locator('.dbmn-fx-pop .dbmn-fx-opt.is-hi')).toHaveCount(1);
        expect(await list.evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true);
        // (the highlighted one is the one under the mouse: Enter takes it)
        const name = await p.locator('.dbmn-fx-pop .dbmn-fx-opt.is-hi code').textContent();
        await ta.press('Enter');
        await expect(ta).toHaveValue(new RegExp(`^@sku \\| ${name}`));
    });

    test('a space after a step: the functions again; one taken goes in with its | (James, 2026-12-04)', async ({ page: p }) => {
        const ta = await open(p, '@sku | trim');
        await ta.click();
        await ta.evaluate(t => t.setSelectionRange(t.value.length, t.value.length));
        await ta.press('Space');
        await expect(p.locator('.dbmn-fx-pop .dbmn-fx-opt').first()).toBeVisible();
        await p.locator('.dbmn-fx-pop .dbmn-fx-opt', { hasText: 'upper' }).first().click();
        await expect(ta).toHaveValue('@sku | trim | upper | ');
    });

    test('a function taken in front of a step goes in before it with a |, never over it; text as empty quotes, the cursor in the first (James, 2026-12-02)', async ({ page: p }) => {
        const ta = await open(p, '@sku | trim');
        await ta.click();
        await ta.evaluate(t => t.setSelectionRange(7, 7));
        await ta.pressSequentially('repl');
        await expect(p.locator('.dbmn-fx-pop .dbmn-fx-opt').first()).toContainText('replace');
        await ta.press('Tab');
        await expect(ta).toHaveValue("@sku | replace:'' '' | trim");
        await expect.poll(() => ta.evaluate(t => t.value.slice(0, t.selectionStart))).toBe("@sku | replace:'");
    });

    test('the template editor\'s samples: a table typed into as a spreadsheet; the template\'s own first, in its field; a blank row always at the end to type into, Enter goes down; the bin takes one away; what it sends in the footer (James, 2026-12-04)', async ({ page: p }) => {
        p.__ctx = null;
        await p.setContent(page());
        await p.exposeFunction('analyse', ask => answerFormula(ask, { columns: [], inputs: true, rows: (ask.tests || []).map(t => ({ values: {}, self: t })), tables: [], self: true, selfName: 'UNIT_PRICE', result: 'Sends', startNote: 'A value to try', testRows: true }));
        await p.evaluate(() => window.openIt('round:2', { title: 'Functions on UNIT_PRICE', tries: true, samples: [{ value: '12.123' }] }));
        await expect(p.locator('.dbmn-fx-builder')).toBeVisible();
        await expect.poll(() => headings(p)).toEqual(['#', 'UNIT_PRICE', 'Sends']);
        await expect(p.locator('td[data-col="start"]').first()).toContainText('12.123');
        // (the sample is in its field to change, nothing said beside it: James, 2026-12-04)
        await expect(p.locator('td[data-col="start"]').first()).toHaveText('12.123');
        await expect(p.locator('td.dbmn-fx-col-final').first()).toHaveText('12.12');
        await expect(p.locator('.dbmn-fx-addtry, .dbmn-fx-try')).toHaveCount(0);
        // (no Add a sample under the table: its last row is always blank, to type into. James, 2026-12-04)
        await expect(p.locator('.dbmn-table-add-row:visible')).toHaveCount(0);
        await expect(p.locator('td.dbmn-fx-col-final')).toHaveText(['12.12', '']);
        await expect(p.locator('.dbmn-modal-footer .dbmn-fx-summary')).toHaveText('Sends: 1 with a value');
        // (the blank row: typed in, Enter keeps it and a new blank row opens under it)
        await p.locator('td[data-col="start"]').last().click();
        await p.keyboard.type('7.456');
        await p.keyboard.press('Enter');
        await expect(p.locator('td.dbmn-fx-col-final').nth(1)).toHaveText('7.46');
        // (the next blank row's box is opened a tick after the rows are drawn, paintTable's setTimeout: typed before
        // it, the letters were lost when it opened. Seen once under load, 2026-12-11)
        await expect(p.locator('td[data-col="start"]').last().locator('input, textarea')).toBeFocused();
        await p.keyboard.type('abc');
        await p.keyboard.press('Tab');
        await expect(p.locator('td.dbmn-fx-col-final').nth(2)).toContainText('not a number');
        await expect(p.locator('.dbmn-modal-footer .dbmn-fx-summary')).toContainText('2 with a value');
        // (a sample's value changed in its cell)
        await p.locator('td[data-col="start"]').first().click();
        await p.keyboard.press('Control+A');
        await p.keyboard.type('3.14159');
        await p.keyboard.press('Enter');
        await expect(p.locator('td.dbmn-fx-col-final').first()).toHaveText('3.14');
        // (the bin on a row's number: that sample goes)
        await p.locator('dbmn-table tbody.dbmn-table-body tr').nth(2).hover();
        await p.locator('dbmn-table tbody.dbmn-table-body tr').nth(2).locator('.dbmn-row-delete').dispatchEvent('mousedown', { button: 0 });
        await expect(p.locator('td.dbmn-fx-col-final', { hasText: 'not a number' })).toHaveCount(0);
        await expect(p.locator('.dbmn-modal-footer .dbmn-fx-summary')).toHaveText('Sends: 2 with a value');
    });

    test('no samples yet: the table is shown, with its blank row to type into, and no Add a sample (James, 2026-12-04)', async ({ page: p }) => {
        await p.setContent(page());
        await p.exposeFunction('analyse', ask => answerFormula(ask, { columns: [], inputs: true, rows: (ask.tests || []).map(t => ({ values: {}, self: t })), tables: [], self: true, selfName: 'quantityOnHand', result: 'Sends', startNote: 'A value to try', testRows: true }));
        await p.evaluate(() => window.openIt('', { title: 'Functions on quantityOnHand', tries: true, samples: [] }));
        await expect.poll(() => headings(p)).toEqual(['#', 'quantityOnHand', 'Sends']);
        await expect(p.locator('dbmn-table tbody.dbmn-table-body tr')).toHaveCount(1);
        await expect(p.locator('.dbmn-fx-builder')).not.toContainText('No samples');
        await expect(p.locator('.dbmn-table-add-row:visible')).toHaveCount(0);
        await p.screenshot({ path: 'test-results/fx-empty.png' });
        // (no sideways scrollbar under a table that fits, as a desktop browser draws one: a grey line, James 2026-12-04)
        await p.addStyleTag({ content: '::-webkit-scrollbar { width: 14px; height: 14px; } ::-webkit-scrollbar-thumb { background: #888; }' });
        await expect(p.locator('.dbmn-fx-table .dbmn-table-scroll')).toHaveCSS('overflow-x', 'hidden');
        await p.locator('td[data-col="start"]').last().click();
        await p.keyboard.type('12');
        await p.keyboard.press('Enter');
        await expect(p.locator('dbmn-table tbody.dbmn-table-body tr')).toHaveCount(2);
        await expect(p.locator('.dbmn-modal-footer .dbmn-fx-summary')).toHaveText('Sends: 1 with a value');
    });

    test('Generate samples: added at the end of the table, none twice; Map has none (James, 2026-12-04)', async ({ page: p }) => {
        await p.setContent(page());
        await p.exposeFunction('analyse', ask => answerFormula(ask, { columns: [], inputs: true, rows: (ask.tests || []).map(t => ({ values: {}, self: t })), tables: [], self: true, selfName: 'qty', result: 'Sends', startNote: 'A value to try', testRows: true }));
        const asked = [];
        await p.exposeFunction('genSamples', (text, have) => { asked.push({ text, have }); return ['12', ' 7 ', '']; });
        await p.evaluate(() => window.openIt('trim', { title: 'Functions on qty', tries: true, samples: [{ value: '12' }], generate: (t, h) => window.genSamples(t, h) }));
        await expect(p.locator('.dbmn-fx-generate')).toBeVisible();
        await p.screenshot({ path: 'test-results/fx-generate.png' });
        await p.locator('.dbmn-fx-generate').click();
        await expect(p.locator('td[data-col="start"]')).toHaveText(['12', ' 7 ', '', '']);
        expect(asked).toEqual([{ text: 'trim', have: ['12'] }]);
        await expect(p.locator('.dbmn-modal-footer .dbmn-fx-summary')).toContainText('2 with a value');
    });

    test('Map\'s samples: the file\'s values changed in the table and rows added, asked as ask.samples; only an added row has a bin; a column that isn\'t the file\'s is only read (James, 2026-12-04)', async ({ page: p }) => {
        const FILE = [{ uom: ' ea ', qty: '5' }, { uom: 'CS', qty: '7' }];
        const asks = [];
        await p.setContent(page());
        // (as Map's page does: the file's rows with what was typed, a copy)
        await p.exposeFunction('analyse', ask => {
            asks.push(ask.samples);
            const rows = FILE.map(r => ({ ...r }));
            (ask.samples?.edits || []).forEach(e => { if (rows[e.index] && e.column === 'uom') rows[e.index].uom = e.value; });
            (ask.samples?.added || []).forEach(a => rows.push({ uom: a.column === 'uom' ? a.value : '' }));
            return answerFormula(ask, { columns: ['uom', 'qty'], rows: rows.map(r => ({ values: r, self: r.uom })), tables: [], self: true, selfName: 'uom', result: 'Sends', startNote: 'As in the file' });
        });
        await p.evaluate(() => window.openIt('trim | upper', { title: 'Functions on uom', ownSamples: { canEdit: c => c === 'uom' } }));
        await expect.poll(() => headings(p)).toEqual(['#', 'uom', 'trim', 'Sends']);
        await expect(p.locator('td.dbmn-fx-col-final')).toHaveText(['EA', 'CS', '']);
        await expect(p.locator('.dbmn-row-delete')).toHaveCount(0);
        await p.locator('td[data-col="start"]').nth(1).click();
        await p.keyboard.press('Control+A');
        await p.keyboard.type('pk');
        await p.keyboard.press('Enter');
        await expect(p.locator('td.dbmn-fx-col-final').nth(1)).toHaveText('PK');
        await p.locator('td[data-col="start"]').last().click();
        await p.keyboard.type(' bx ');
        await p.keyboard.press('Tab');
        await expect(p.locator('td.dbmn-fx-col-final').nth(2)).toHaveText('BX');
        expect(asks[asks.length - 1]).toEqual({ edits: [{ index: 1, column: 'uom', value: 'pk' }], added: [{ column: 'uom', value: ' bx ' }] });
        // (and a new blank row under it, not tried nor counted, with no bin)
        await expect(p.locator('td.dbmn-fx-col-final')).toHaveText(['EA', 'PK', 'BX', '']);
        await expect(p.locator('.dbmn-modal-footer .dbmn-fx-summary')).toHaveText('Sends: 3 with a value');
        await expect(p.locator('.dbmn-row-delete')).toHaveCount(1);
        await p.locator('.dbmn-row-delete').first().dispatchEvent('mousedown', { button: 0 });
        await expect(p.locator('td.dbmn-fx-col-final')).toHaveText(['EA', 'PK', '']);
        // (a formula that starts from a column whose values can't be typed over: only read)
        await p.locator('.dbmn-fx-input').fill('@qty | upper');
        await expect.poll(() => headings(p)).toEqual(['qty', 'Sends']);
        await expect.poll(() => p.locator('dbmn-table[editable]').count()).toBe(0);
    });

    test('Functions ▾: the list of functions, searched by any word; pointing shows its example, never a preview column; a click adds it and closes it', async ({ page: p }) => {
        const ta = await open(p, '@sku | trim');
        await expect(p.locator('.dbmn-fx-catpop')).toBeHidden();
        await p.locator('.dbmn-fx-fnbtn').click();
        await expect(p.locator('.dbmn-fx-catpop')).toBeVisible();
        await expect(p.locator('.dbmn-fx-search')).toBeFocused();
        await p.locator('.dbmn-fx-search').fill('caps');
        await expect(p.locator('.dbmn-fx-cat .dbmn-fx-opt')).toHaveCount(1);
        await p.locator('.dbmn-fx-cat .dbmn-fx-opt').hover();
        await expect(p.locator('.dbmn-fx-cat .dbmn-fx-opt .dbmn-fx-eg')).toBeVisible();
        await expect(p.locator('dbmn-table td[data-col="preview"]')).toHaveCount(0);
        await p.locator('.dbmn-fx-cat .dbmn-fx-opt').click();
        await expect(ta).toHaveValue('@sku | trim | upper');
        await expect(p.locator('.dbmn-fx-catpop')).toBeHidden();
        // (Enter takes the highlighted one; Esc closes it)
        await p.locator('.dbmn-fx-fnbtn').click();
        await p.locator('.dbmn-fx-search').fill('lower');
        await p.locator('.dbmn-fx-search').press('Enter');
        await expect(ta).toHaveValue('@sku | trim | upper | lower');
        await p.locator('.dbmn-fx-fnbtn').click();
        await p.locator('.dbmn-fx-search').press('Escape');
        await expect(p.locator('.dbmn-fx-catpop')).toBeHidden();
    });

    test('a value a lookup didn\'t find: said in its cell, and + Add asks the screen to add it', async ({ page: p }) => {
        await open(p, '@uom | lookup:uom tms wms');
        const cell = p.locator('dbmn-table td[data-col="s0r"]').first();  // (a miss is listed first, #30 2026-12-01)
        await expect(cell).toContainText('not in tms');
        // (from the bar, as a formula just typed: leaving it must not take the box away)
        await p.locator('.dbmn-fx-input').click();
        await cell.locator('.dbmn-fx-add').click();
        await expect(cell.locator('.dbmn-fx-add-box')).toBeFocused();
        await cell.locator('.dbmn-fx-add-box').fill('PALLET');
        await cell.locator('.dbmn-fx-add-box').press('Enter');
        await expect.poll(() => p.evaluate(() => window.added)).toEqual([{ table: 'uom', from: 'tms', to: 'wms', value: 'PL', out: 'PALLET' }]);
    });

    test('lookup: the tables, then the columns with samples; Open names the table', async ({ page: p }) => {
        const ta = await open(p, '@uom');
        await ta.click();
        await ta.press('End');
        await ta.pressSequentially(' | lookup');
        await ta.press('Enter');
        await expect(ta).toHaveValue('@uom | lookup:table from to');
        await ta.pressSequentially('u');
        await expect(p.locator('.dbmn-fx-pop .dbmn-fx-opt').first()).toContainText('uom');
        await ta.press('Enter');
        await expect(p.locator('.dbmn-fx-pop')).toContainText('e.g. EA, CS');
        await p.locator('.dbmn-fx-open').click();
        await expect.poll(() => p.evaluate(() => window.opened)).toEqual(['uom']);
    });

    test('taking functions off (James, 2026-12-16): an emptied box applies as no functions; Remove functions does it in one click', async ({ page: p }) => {
        const ta = await open(p, '@sku | trim');
        const ok = p.locator('[data-action-id="ok"]');
        await ta.fill('');
        await expect(ok).toBeEnabled();
        await ok.click();
        await expect.poll(() => p.evaluate(() => window.result)).toEqual({ text: '' });
        // (Remove functions: there when the column came with some, not on a bare column nor a calculated column)
        const again = async (text, extra) => { await p.evaluate(([t, e]) => window.openIt(t, e), [text, extra || null]); await expect(p.locator('.dbmn-fx-builder')).toBeVisible(); return p.locator('.dbmn-fx-input'); };
        await again('@sku | trim');
        await p.locator('[data-action-id="remove"]').click();
        await expect.poll(() => p.evaluate(() => window.result)).toEqual({ text: '' });
        await again('@sku');
        await expect(p.locator('[data-action-id="remove"]')).toHaveCount(0);
        await p.locator('[data-action-id="cancel"]').click();
        const calc = await again('@sku | trim', { name: 'tidy' });
        await expect(p.locator('[data-action-id="remove"]')).toHaveCount(0);
        await calc.fill('');
        await expect(p.locator('[data-action-id="ok"]')).toBeDisabled();
    });

    test('Apply gives the formula; Apply waits while it has a mistake; a calculated column waits for its Name', async ({ page: p }) => {
        const ta = await open(p, '@sku | trim', { name: '' });
        const ok = p.locator('[data-action-id="ok"]');
        await expect(ok).toBeDisabled();
        await p.locator('.dbmn-fx-calc-name').fill('tidy');
        await expect(ok).toBeEnabled();
        await ta.click();
        await ta.press('End');
        await ta.pressSequentially(' | nope');
        await ta.press('Home');
        await expect(ok).toBeDisabled();
        await ta.fill('@sku | upper');
        await expect(ok).toBeEnabled();
        await ok.click();
        await expect.poll(() => p.evaluate(() => window.result)).toEqual({ text: '@sku | upper', name: 'tidy' });
    });

    test('suggested for these values: first in both lists while nothing is searched, with n of m and why; a click adds it', async ({ page: p }) => {
        const ta = await open(p, '@sku');
        // (Functions ▾: its first section)
        await p.locator('.dbmn-fx-fnbtn').click();
        await expect(p.locator('.dbmn-fx-cat h3').first()).toHaveText('Suggested for these values');
        await expect(p.locator('.dbmn-fx-cat .dbmn-fx-opt').first()).toContainText('1 of 3 have spaces at the ends');
        await p.locator('.dbmn-fx-search').press('Escape');
        await ta.click();
        await ta.press('End');
        await ta.pressSequentially(' | ');
        const pop = p.locator('.dbmn-fx-pop');
        await expect(pop.locator('h3').first()).toHaveText('Suggested for these values');
        await expect(pop.locator('.dbmn-fx-opt').first()).toContainText('Trim spaces');
        await expect(pop.locator('.dbmn-fx-opt', { hasText: 'Upper case' }).first()).toContainText('2 of 3 are not in capitals, the others are');
        // (searching: the matches take over)
        await ta.pressSequentially('rep');
        await expect(pop.locator('h3', { hasText: 'Suggested' })).toHaveCount(0);
        await ta.fill('@sku');
        await p.locator('.dbmn-fx-fnbtn').click();
        await p.locator('.dbmn-fx-cat .dbmn-fx-opt').first().click();
        await expect(ta).toHaveValue('@sku | trim');
    });

    test('help mode (James, 2026-12-05): the builder\'s parts are outlined and open their docs; Generate adds nothing, Apply applies nothing', async ({ page: p }) => {
        await p.setContent(page());
        await p.exposeFunction('analyse', ask => answerFormula(ask, p.__ctx || CTX));
        await p.exposeFunction('genSamples', () => ['A', 'b', '']);
        await p.evaluate(() => window.openIt('trim', { title: 'Functions on qty', tries: true, samples: [{ value: '12' }], generate: (t, h) => window.genSamples(t, h) }));
        const builder = p.locator('.dbmn-fx-builder');
        await expect(builder).toBeVisible();
        const rows = () => builder.locator('dbmn-table tbody tr').count();
        const before = await rows();
        await p.evaluate(() => window.HelpMode.toggle(true));
        for (const sel of ['.dbmn-fx-main', '.dbmn-fx-fnbtn', '.dbmn-fx-tbl', '.dbmn-fx-generate']) {
            await expect(builder.locator(sel).first(), sel).toHaveClass(/help-mode-target/);
        }
        await builder.locator('.dbmn-fx-generate').click();
        await expect.poll(() => p.evaluate(() => window.helpOpened.join())).toContain('https://dbmn.io/docs/argot-templates/#modifier-toolbar');
        expect(await rows()).toBe(before);
        // Functions ▾ opens its list, as a menu does in help mode; a function in it opens the docs, and isn't added
        await builder.locator('.dbmn-fx-fnbtn').click();
        const fn = p.locator('.dbmn-fx-cat .dbmn-fx-opt').last();
        await expect(fn).toBeVisible();
        await expect(fn).toHaveClass(/help-mode-target/);
        await fn.click();
        await expect.poll(() => p.evaluate(() => window.helpOpened.join())).toContain('https://dbmn.io/docs/query/#functions');
        await expect(bar(p)).toHaveValue('trim');
        await builder.locator('.dbmn-fx-fnbtn').click();   // (closed by its button: Esc would end help mode)
        await expect(fn).toBeHidden();
        const apply = p.locator('.dbmn-modal-footer .btn-primary');
        await expect(apply).toHaveClass(/help-mode-target/);
        // (nothing changed yet, so Apply is off: help mode still opens its docs; nothing is applied)
        const n = await p.evaluate(() => window.helpOpened.length);
        await apply.click({ force: true });
        await expect.poll(() => p.evaluate(() => window.helpOpened.length)).toBe(n + 1);
        await expect(builder).toBeVisible();
        expect(await p.evaluate(() => window.result)).toBeUndefined();
    });

    test('a short builder: the window never changes size for the list at the cursor or Functions ▾, and neither is cut off (James, 2026-12-11)', async ({ page: p }) => {
        // (2026-12-05 the window grew to 460px to make room for them; James, 2026-12-11: "It shouldn't grow, it's very
        // off-putting". They sit over the page instead.)
        const ta = await open(p, 'trim', { title: 'Functions on qty', tries: true, samples: [{ value: '12' }] });
        const box = () => p.evaluate(() => { const r = document.querySelector('.dbmn-modal').getBoundingClientRect(); return [r.top, r.height].map(Math.round); });
        /** The drop-down's lowest line is its own: nothing of the window drawn over it, and it is on the screen. */
        const whole = sel => p.evaluate(s => {
            const pop = document.querySelector(s);
            const r = pop.getBoundingClientRect();
            const at = document.elementFromPoint(r.left + r.width / 2, r.bottom - 3);
            return { own: !!at && pop.contains(at), onScreen: r.bottom <= window.innerHeight && r.top >= 0, under: Math.round(r.bottom - document.querySelector('.dbmn-modal').getBoundingClientRect().bottom) };
        }, sel);
        await ta.click();
        await ta.press('End');
        await ta.pressSequentially(' | ');
        await expect(p.locator('.dbmn-fx-pop')).toBeVisible();
        await expect(p.locator('.dbmn-fx-pop .dbmn-fx-opt').first()).toBeVisible();
        const open1 = await box();
        const list = await whole('.dbmn-fx-pop');
        // (the same window with the list closed: Escape closes the list, the text stays as typed)
        await ta.press('Escape');
        await expect(p.locator('.dbmn-fx-pop')).toBeHidden();
        const before = await box();
        expect(open1).toEqual(before);
        console.log('SHORT list', JSON.stringify(list));
        expect(list.own).toBe(true);
        expect(list.onScreen).toBe(true);
        // (it is longer than the window: the proof that it is not the window's edge that holds it)
        expect(list.under).toBeGreaterThan(0);
        await p.locator('.dbmn-fx-fnbtn').click();
        await expect(p.locator('.dbmn-fx-catpop')).toBeVisible();
        expect(await box()).toEqual(before);
        const cat = await whole('.dbmn-fx-catpop');
        console.log('SHORT functions', JSON.stringify(cat));
        expect(cat.own).toBe(true);
        expect(cat.onScreen).toBe(true);
        expect(await p.evaluate(() => { const b = document.querySelector('.dbmn-modal-body'); return b.scrollHeight > b.clientHeight; })).toBe(false);
        const last = p.locator('.dbmn-fx-cat .dbmn-fx-opt').last();
        await last.scrollIntoViewIfNeeded();
        await expect(last).toBeInViewport();
        // (a low screen: the lists take the height that is left, still on the screen)
        await p.setViewportSize({ width: 1000, height: 420 });
        await expect.poll(async () => (await whole('.dbmn-fx-catpop')).onScreen).toBe(true);
    });

    test("a function's colon left out: a space starts its values (the hint, the result), nothing is said, and Apply keeps the colon (James, 2026-12-11)", async ({ page: p }) => {
        // ("i am confused what to do with JOIN": join '-' '11' said "join needs its Between" and "Put | before the next function")
        const ta = await open(p, '@uom');
        await ta.click();
        await ta.press('End');
        await ta.pressSequentially(' | join ');
        // (the hint for its first value, as after a colon)
        await expect(p.locator('.dbmn-fx-sig')).toContainText('Values');
        await ta.pressSequentially("@ '-' '11'");
        await expect(ta).toHaveValue("@uom | join @ '-' '11'");
        await expect(p.locator('.dbmn-fx-said .dbmn-fx-err, .dbmn-fx-hl .is-bad')).toHaveCount(0);
        await expect(p.locator('td.dbmn-fx-col-final').first()).toContainText('EA-11');
        const apply = p.locator('.dbmn-modal-footer button', { hasText: 'Apply' });
        await expect(apply).toBeEnabled();
        await apply.click();
        await expect.poll(() => p.evaluate(() => window.result)).toEqual({ text: "@uom | join:@ '-' '11'" });
    });

    test("join is a concat: any number of values in the order written, @ alone the value so far (James, 2026-12-11)", async ({ page: p }) => {
        // ("i want more of a concat type function… join: 'ACAU-' @ type thing")
        const ta = await open(p, '@uom');
        const sends = p.locator('td.dbmn-fx-col-final').first();
        const type = async text => { await ta.click(); await ta.fill(text); await ta.press('End'); };
        await type("@uom | join:'ACAU-' @");
        await expect(sends).toHaveText('ACAU-EA');
        await expect(p.locator('.dbmn-fx-said .dbmn-fx-err, .dbmn-fx-hl .is-bad')).toHaveCount(0);
        // (the hint says what @ alone is)
        await expect(p.locator('.dbmn-fx-sig')).toContainText('@ alone is the value so far');
        await type("@uom | join:@ '12' '-' 14 'get ready'");
        await expect(sends).toHaveText('EA12-14get ready');
        await type("@uom | join:@ '-' @");
        await expect(sends).toHaveText('EA-EA');
        // (no @ alone: a mistake that says both ways to write it, and Apply waits. James, 2026-12-11: "we should be
        // explicit … force them to do an at to bring that current value in")
        await type("@uom | join:'-' '11'");
        await ta.press('Home');
        await expect(p.locator('.dbmn-fx-said')).toContainText("join needs @ for the value so far. In front: join:@ '-' '11'");
        await expect(p.locator('.dbmn-fx-said')).toContainText("On the end: join:'-' '11' @");
        await expect(p.locator('.dbmn-modal-footer button', { hasText: 'Apply' })).toBeDisabled();
        // (taken from Functions ▾: written with its @, the cursor in the quotes after it)
        await type('@uom');
        await p.locator('.dbmn-fx-fnbtn').click();
        await p.locator('.dbmn-fx-search').fill('join');
        await p.locator('.dbmn-fx-cat .dbmn-fx-opt', { hasText: 'Join text' }).first().click();
        await expect(ta).toHaveValue("@uom | join:@ ''");
        await p.keyboard.type('11');
        await expect(ta).toHaveValue("@uom | join:@ '11'");
        await expect(sends).toHaveText('EA11');
        // (typed by hand: at @ the list opens with "the value so far" first, and Enter keeps the @, never the first
        // column in its place. James, 2026-12-11: "the @ is not working. its just adding text to the END")
        await type("@uom | join:'ACAU-'");
        await ta.pressSequentially(' @');
        const firstLine = p.locator('.dbmn-fx-pop .dbmn-fx-opt').first();
        await expect(firstLine).toContainText('the value so far');
        await expect(firstLine).toHaveClass(/is-hi/);
        await ta.press('Enter');
        await expect(ta).toHaveValue("@uom | join:'ACAU-' @ ");
        await expect(sends).toHaveText('ACAU-EA');
        const apply = p.locator('.dbmn-modal-footer button', { hasText: 'Apply' });
        await type("@uom | join 'ACAU-' @");
        await expect(sends).toHaveText('ACAU-EA');
        await apply.click();
        await expect.poll(() => p.evaluate(() => window.result)).toEqual({ text: "@uom | join:'ACAU-' @" });
    });

    test("typing the next function: found after a list's values with no | typed, written with its |; join: typed out is written as from the list; a mistake said never moves the table (James, 2026-12-11)", async ({ page: p }) => {
        const ta = await open(p, "@uom | list:'EA' 'CS'");
        // (how far the table is under the bar: the window itself is centred, so it moves as the table's rows change)
        const tableTop = () => p.evaluate(() => Math.round(document.querySelector('.dbmn-fx-table').getBoundingClientRect().top - document.querySelector('.dbmn-fx-bar').getBoundingClientRect().bottom));
        // (measured once the window has finished opening: it scales in, and sizes read during that are a little small)
        await p.evaluate(() => Promise.all(document.querySelector('.dbmn-modal').getAnimations().map(x => x.finished)));
        const top = await tableTop();
        await ta.click();
        await ta.press('End');
        // ("i start typing join, does not show join": the word was read as one of list's values)
        await ta.pressSequentially(' joi');
        const first = p.locator('.dbmn-fx-pop .dbmn-fx-opt').first();
        await expect(first).toContainText('Join text');
        await ta.press('Enter');
        await expect(ta).toHaveValue("@uom | list:'EA' 'CS' | join:@ ''");
        expect(await ta.evaluate(t => [t.selectionStart, t.selectionEnd])).toEqual([32, 32]);
        await p.keyboard.type('-x');
        await expect(p.locator('td.dbmn-fx-col-final').first()).toHaveText(/^[A-Z]+-x$/);
        // (join: typed out, its | left out: the same text, the cursor in the quotes)
        await ta.fill("@uom | list:'EA' 'CS'");
        await ta.press('End');
        await ta.pressSequentially(' join:');
        await expect(ta).toHaveValue("@uom | list:'EA' 'CS' | join:@ ''");
        expect(await ta.evaluate(t => [t.selectionStart, t.selectionEnd])).toEqual([32, 32]);
        // (typed on by habit, quotes and all: the pair written is used, never doubled)
        await ta.pressSequentially("'-y' 7");
        await expect(ta).toHaveValue("@uom | list:'EA' 'CS' | join:@ '-y' 7");
        await expect(p.locator('td.dbmn-fx-col-final').first()).toHaveText(/^[A-Z]+-y7$/);
        // (and after a | it is not written twice)
        await ta.fill('@uom | upper');
        await ta.press('End');
        await ta.pressSequentially(' | join:');
        await expect(ta).toHaveValue("@uom | upper | join:@ ''");
        // (a mistake said: in the keys line's place, the table where it was)
        await ta.fill('@uom | upper nope');
        await ta.press('Home');
        await expect(p.locator('.dbmn-fx-said .dbmn-fx-err')).toBeVisible();
        expect(await tableTop()).toBe(top);
        await expect(p.locator('.dbmn-fx-keys kbd').first()).toBeHidden();
        await ta.fill('@uom | upper');
        await expect(p.locator('.dbmn-fx-said .dbmn-fx-err')).toHaveCount(0);
        await expect(p.locator('.dbmn-fx-keys kbd').first()).toBeVisible();
        expect(await tableTop()).toBe(top);
    });

    test("every function's name and colon typed out is written as from the list, with its | when left out: join is not special (James, 2026-12-11)", async ({ page: p }) => {
        const ta = await open(p, '@onHand');
        const typed = async (start, keys) => {
            await ta.fill(start);
            await ta.click();
            await ta.press('End');
            await ta.pressSequentially(keys);
            return ta.evaluate(t => [t.value, t.selectionStart, t.selectionEnd]);
        };
        // (a number: selected, to type over)
        expect(await typed('@onHand', ' round:')).toEqual(['@onHand | round:2', 16, 17]);
        await ta.pressSequentially('1');
        await expect(ta).toHaveValue('@onHand | round:1');
        expect(await typed('@sku | trim', ' first:')).toEqual(['@sku | trim | first:4', 20, 21]);
        // (text: empty quotes, the cursor in the first; typed on by habit, quotes and the space between, nothing doubles)
        expect(await typed('@sku', ' replace:')).toEqual(["@sku | replace:'' ''", 16, 16]);
        await ta.pressSequentially("'-' '+'");
        await expect(ta).toHaveValue("@sku | replace:'-' '+'");
        // (a choice: selected, to pick another)
        expect(await typed('@sku', ' if:')).toEqual(["@sku | if:blank ''", 10, 15]);
        expect(await typed('@uom', ' | lookup:')).toEqual(['@uom | lookup:table from to', 14, 27]);
        await ta.pressSequentially('uom tms wms');
        await expect(ta).toHaveValue('@uom | lookup:uom tms wms');
        // (no values to write: it stays as typed, with the | it was missing)
        expect(await typed("@uom | list:'EA' 'CS'", ' upper:')).toEqual(["@uom | list:'EA' 'CS' | upper:", 30, 30]);
        await expect(p.locator('.dbmn-fx-said .dbmn-fx-err')).toHaveCount(0);
        // (inside text it is words; in front of values already there it is left alone)
        expect((await typed("@sku | replace:'see ", 'first:'))[0]).toBe("@sku | replace:'see first:");
        await ta.fill('@sku | first 2');
        await ta.evaluate(t => t.setSelectionRange(12, 12));
        await ta.pressSequentially(':');
        await expect(ta).toHaveValue('@sku | first: 2');
    });

    test("the samples table on a slow host: typed on after Enter, before the rows are worked out, nothing is lost (James, 2026-12-11)", async ({ page: p }) => {
        await p.setContent(page());
        await p.exposeFunction('analyse', async ask => {
            await new Promise(r => setTimeout(r, 400));
            return answerFormula(ask, { columns: [], inputs: true, rows: (ask.tests || []).map(t => ({ values: {}, self: t })), tables: [], self: true, selfName: 'quantityOnHand', result: 'Sends', startNote: 'A value to try' });
        });
        await p.evaluate(() => window.openIt('upper', { title: 'Functions on quantityOnHand', tries: true, samples: [] }));
        await expect(p.locator('dbmn-table tbody.dbmn-table-body tr')).toHaveCount(1);
        await p.locator('td[data-col="start"]').last().click();
        // (one after another, no waiting: each answer is 400 ms away)
        await p.keyboard.type('ab');
        await p.keyboard.press('Enter');
        await p.keyboard.type('cd');
        await p.keyboard.press('Enter');
        await p.keyboard.type('ef');
        await expect(p.locator('dbmn-table tbody.dbmn-table-body tr')).toHaveCount(3);
        // (the third is still being typed when the answers for the first two land: its box and its text stay)
        await expect(p.locator('td.dbmn-fx-col-final').nth(1)).toHaveText('CD');
        await expect(p.locator('td[data-col="start"] input')).toHaveValue('ef');
        await expect(p.locator('td[data-col="start"] input')).toBeFocused();
        await p.keyboard.press('Enter');
        await expect(p.locator('dbmn-table tbody.dbmn-table-body tr')).toHaveCount(4);
        await expect.poll(() => p.locator('td.dbmn-fx-col-final').allTextContents()).toEqual(['AB', 'CD', 'EF', '']);
        // (a sample changed, Enter, and typed on in the next one down: the same)
        await p.locator('td[data-col="start"]').first().dblclick();
        await p.keyboard.type('gh');
        await p.keyboard.press('Enter');
        await p.keyboard.type('ij');
        await p.waitForTimeout(600);
        await p.keyboard.press('Enter');
        await expect.poll(() => p.locator('td.dbmn-fx-col-final').allTextContents()).toEqual(['GH', 'IJ', 'EF', '']);
    });

    test('a slow host: Enter after typing takes from the list for what was typed, never the list before it', async ({ page: p }) => {
        // (2026-12-08: "| vlookup" Enter, "Na" Enter gave "lookup:table from to" again, the old pick
        // written back over the typing, because the host's answer for "Na" hadn't come yet)
        await p.setContent(page());
        await p.exposeFunction('analyse', async ask => { await new Promise(r => setTimeout(r, 400)); return answerFormula(ask, CTX); });
        await p.evaluate(() => window.openIt('@uom'));
        const ta = bar(p);
        await expect(p.locator('.dbmn-fx-builder')).toBeVisible();
        await ta.click();
        await ta.press('End');
        await ta.pressSequentially(' | vlookup');
        await expect(p.locator('.dbmn-fx-pop .dbmn-fx-opt').first()).toContainText('Lookup');
        await ta.press('Enter');
        await ta.pressSequentially('uo');   // at once: the answer for it is 400 ms away
        await ta.press('Enter');
        await expect(ta).toHaveValue(/^@uom \| lookup:uom /);
    });
});
