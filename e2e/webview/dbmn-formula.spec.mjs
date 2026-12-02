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
    'shared/virtual-window.js', 'shared/dbmn-context-menu.js', 'shared/column-drag.js', 'shared/column-head.js', 'shared/dbmn-table.js', 'shared/dbmn-formula.js'];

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

    test('after |, any word finds a function with what it would do to the value; a pick selects its first value', async ({ page: p }) => {
        const ta = await open(p, '@sku');
        await ta.click();
        await ta.press('End');
        await ta.pressSequentially(' | caps');
        const hit = p.locator('.dbmn-fx-pop .dbmn-fx-opt').first();
        await expect(hit).toContainText('Upper case');
        await expect(hit).toContainText('SKU-WOOF');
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

    test('the table: a heading per step as typed, a column per value pulled in, True/False for if; each step\'s result always shown (no = button, James 2026-12-02)', async ({ page: p }) => {
        await open(p, "@onHand | subtract:@allocated | if:<50 'Reorder' 'OK'");
        await expect.poll(() => headings(p)).toEqual(expect.arrayContaining(['subtract:@allocated×', 'allocated', '=', "if:<50 'Reorder' 'OK'×", '<50 ?', 'Shows']));
        await expect(p.locator('dbmn-table td[data-col="s1t"]')).toHaveText(['False', 'True', 'True']);
        await expect(p.locator('dbmn-table td[data-col="s1r"]')).toHaveText(['OK', 'Reorder', 'Reorder']);
        await expect(p.locator('.dbmn-fx-eq')).toHaveCount(0);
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

    test('a click on a step\'s heading selects it in the bar; the cursor\'s step is marked', async ({ page: p }) => {
        const ta = await open(p, '@sku | trim | upper');
        await p.locator('dbmn-table th.dbmn-fx-step', { hasText: 'upper' }).click();
        await expect.poll(() => ta.evaluate(t => t.value.slice(t.selectionStart, t.selectionEnd))).toBe('upper');
        await expect(p.locator('dbmn-table th.dbmn-fx-step.is-cur')).toContainText('upper');
    });

    test('the list of functions: searched by any word; pointing previews it as a column; a click adds it after the cursor\'s step', async ({ page: p }) => {
        const ta = await open(p, '@sku | trim');
        await p.locator('.dbmn-fx-search').fill('caps');
        await expect(p.locator('.dbmn-fx-cat .dbmn-fx-opt')).toHaveCount(1);
        await p.locator('.dbmn-fx-cat .dbmn-fx-opt').hover();
        await expect(p.locator('dbmn-table td[data-col="preview"]').first()).toHaveText('SKU-WOOF');
        await expect(p.locator('.dbmn-fx-detail')).toContainText('Makes every letter a capital.');
        await p.locator('.dbmn-fx-cat .dbmn-fx-opt').click();
        await expect(ta).toHaveValue('@sku | trim | upper');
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
        // (the list beside the bar: its first section)
        await expect(p.locator('.dbmn-fx-cat h3').first()).toHaveText('Suggested for these values');
        await expect(p.locator('.dbmn-fx-cat .dbmn-fx-opt').first()).toContainText('1 of 3 have spaces at the ends');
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
        await p.locator('.dbmn-fx-cat .dbmn-fx-opt').first().click();
        await expect(ta).toHaveValue('@sku | trim');
    });
});

