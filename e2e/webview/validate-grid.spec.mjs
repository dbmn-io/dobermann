/**
 * Run Batch's Validate grid (shared/dt-data-entry-grid.js) on the design system's table, in a real
 * browser from the real files: typing, Tab adding a row, Ctrl+D, the row bin, Ctrl+Z, amber cells
 * with their reason on hover, the errors filter, dates, tick boxes and paste.
 *
 *   npm run test:e2e:webview      (no backend needed)
 */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
// #30: a template's steps are worked out by the app (template-steps.ts), which the page asks: here the app's own code,
// as compiled (npm run compile), answers for it
const requireOut = createRequire(join(ROOT, 'out/'));
const { stepsForRows, templateTables } = requireOut('./data-loading/template-steps.js');
const { steppedVariablesOf } = requireOut('./webviews/run-batch/batch-template-variables.js');
test.beforeEach(async ({ page }) => {
    // (the lookup tables the screen gave the page are the app's too: Run Batch gives both the same ones)
    await page.exposeFunction('dbmnTemplateSteps', (rows, body, tables) => stepsForRows(steppedVariablesOf({ body }), rows, templateTables(tables || [])));
});
const read = rel => readFileSync(join(ROOT, 'src/webviews', rel), 'utf8');
const STYLES = ['shared/atomic.css', 'shared/core.css', 'shared/tables.css', 'shared/console.css', 'shared/search.css', 'shared/modals.css', 'shared/column-head.css',
    'shared/column-drag.css', 'shared/dbmn-table.css', 'shared/data-transformer.css'];
const SCRIPTS = ['shared/icons.js', 'shared/search-matcher.js', 'shared/value-formatter.js', 'shared/dbmn-modal.js', 'shared/dbmn-clipboard.js', 'shared/cell-detail.js',
    'shared/virtual-window.js', 'shared/dbmn-context-menu.js', 'shared/column-drag.js', 'shared/column-head.js', 'shared/dbmn-table.js', 'shared/lookup-value.js', 'shared/template-rules.js', 'shared/dt-data-entry-grid.js',
    'shared/dbmn-saved-searches.js', 'run-batch/validate-search.js'];

// gtin: exactly 14 characters; uom: upper case; qty: a whole number, 0 or more; due: a date, optional; active: yes/no
const BODY = JSON.stringify({ items: [{ gtin: '{{gtin:string|14}}', uom: '{{uom:string|upper}}', qty: '{{qty:number|int|>=0}}', due: '{{due:date|opt}}', active: '{{active:boolean}}' }] });

const gridPage = (body = BODY) => `<!doctype html><html><head>
<style>:root{--vscode-foreground:#ccc;--vscode-editor-background:#1e1e1e;--vscode-panel-border:#444;--vscode-input-background:#2a2a2a;--vscode-input-border:#555;--vscode-focusBorder:#4daafc}
${STYLES.map(read).join('\n')}
body{margin:0;padding:16px;width:1000px;background:#1e1e1e;color:#ccc;font:13px sans-serif}
#csvDataValidationStep{height:420px}</style>
${SCRIPTS.map(rel => `<script>${read(rel)}</script>`).join('\n')}</head><body>
<button id="csvNextBtn">Next</button>
<div id="gridTools" class="dbmn-toolbar grid-tools"><div class="toggle-group dbmn-switch-stack"><button type="button" class="toggle-btn active" id="gridColsAll">All columns</button><button type="button" class="toggle-btn" id="gridColsInvalid">Invalid only</button></div><button type="button" class="dbmn-toggle" id="gridSpecial" aria-pressed="false">¶</button><button type="button" class="dbmn-toggle" id="gridClearFilters" disabled>Clear</button><div class="search-container"><div class="search-input-wrapper"><div id="gridSearchMirror" class="search-input-mirror"></div><input type="text" id="gridSearch" class="search-input" placeholder="Search rows, or @column=value"><dbmn-saved-searches id="gridSaved" class="search-box-saved" hidden></dbmn-saved-searches></div></div><span id="gridRowCount" class="grid-row-count"></span></div>
<div id="csvDataValidationStep"><div id="gridEntryContainer" class="grid-entry-container"><div id="csvGridEntry" class="csv-grid-entry"></div></div><p class="grid-hint"></p></div>
<script>
  window.state = { modalStep: 3 };
  // (validate-search.js reads Run Batch's state, and posts to the host: both stood in for)
  window.CSVHandler = { csvState: window.state };
  window.posted = [];
  window.vscode = { postMessage: m => window.posted.push(m) };
  // (the run heading's Input tab, stood in for: its amber count as validate-search.js sets it)
  window.issuesSet = [];
  const heading = document.createElement('div'); heading.id = 'run-heading';
  heading.setIssues = (id, n) => window.issuesSet.push([id, n]);
  document.body.prepend(heading);
  // (the app: Validate asks it for a template's steps, template.steps)
  const app = { postMessage: m => { if (m.type === 'template.steps') window.dbmnTemplateSteps(m.rows, ${JSON.stringify(body)}, window.dbmnTables).then(rows => DTDataEntryGrid.stepsAnswered({ rows })); } };
  DTDataEntryGrid.init(window.state, () => app);
  const giveTables = DTDataEntryGrid.setLookupTables;
  DTDataEntryGrid.setLookupTables = tables => { window.dbmnTables = tables; giveTables(tables); };
  DTDataEntryGrid.initializeDataEntryGrid({ body: ${JSON.stringify(body)} });
  ValidateSearch.wire();
  // (slice 5: the toolbar's grid:colsAll / grid:colsInvalid / grid:special / grid:clearFilters)
  document.getElementById('gridColsAll').addEventListener('click', () => DTDataEntryGrid.setInvalidColsOnly(false));
  document.getElementById('gridColsInvalid').addEventListener('click', () => DTDataEntryGrid.setInvalidColsOnly(true));
  document.getElementById('gridSpecial').addEventListener('click', () => DTDataEntryGrid.toggleGridSpecial());
  document.getElementById('gridClearFilters').addEventListener('click', () => DTDataEntryGrid.clearGridFilters());
  window.load = rows => {
    const vars = window.state.gridTemplateVariables.map(v => Object.assign({}, v, { mappedTo: v.name }));
    DTDataEntryGrid.populateGridFromMappedData({ headers: ['gtin', 'uom', 'qty', 'due', 'active'], rows }, vars);
  };
</script></body></html>`;

const GOOD = ['00012345600012', 'EA', '5', '2026-11-20', 'true'];
const rowsOf = page => page.evaluate(() => window.state.gridDataModel.map(r => r.slice()));
const body = page => page.locator('#validateGrid .dbmn-table-body tr:not(.dbmn-table-spacer)');
// A cell by its row among those shown and its column: 0 is the row number, then gtin, uom, qty, due, active
// (Status sits between the number and gtin since slice 5, #470: Validate in Results' style)
const td = (page, row, col) => body(page).nth(row).locator('td').nth(col === 0 ? 0 : col + 1);
const statusCell = (page, row) => body(page).nth(row).locator('td').nth(1);
const loaded = async (page, rows) => {
    await page.evaluate(r => window.load(r), rows);
    await expect(page.locator('#csvNextBtn')).toHaveText('Next');   // the background check has finished
    await expect.poll(() => page.evaluate(() => DTDataEntryGrid.stepsPending())).toBe(0);   // (and the app's answers on the steps)
    await page.waitForTimeout(60);   // (drawn with them)
};

test('the grid is the shared table: a row number, a column per variable, ○ on an optional one, the rules on a heading\'s hover', async ({ page }) => {
    await page.setContent(gridPage());
    await expect(page.locator('#validateGrid thead .column-name')).toHaveText(['#', 'Status', 'gtin', 'uom', 'qty', 'due', 'active']);
    await expect(page.locator('#validateGrid thead th').nth(5).locator('.grid-header-optional-indicator')).toHaveText('○');
    await expect(page.locator('#validateGrid thead th').nth(2)).toHaveClass(/grid-header-has-validation/);
    await expect(body(page)).toHaveCount(1);
    await expect(td(page, 0, 0)).toHaveText('1');
});

test('typing: one click and type, in the column\'s case; Tab on the last cell adds a row, its first cell open; Ctrl+D; Ctrl+Z undoes', async ({ page }) => {
    await page.setContent(gridPage());
    // A data-entry grid: every cell a box, a text cursor, one click to type
    expect(await td(page, 0, 1).evaluate(el => getComputedStyle(el).cursor)).toBe('text');
    await td(page, 0, 1).click();
    await expect(td(page, 0, 1).locator('input.dbmn-cell-input')).toBeFocused();
    await page.keyboard.type('00012345600012');
    await page.keyboard.press('Tab');
    await page.keyboard.type('ea');
    await page.keyboard.press('Tab');
    await page.keyboard.type('1x2');
    await page.keyboard.press('Enter');
    expect((await rowsOf(page))[0].slice(0, 3)).toEqual(['00012345600012', 'EA', '12']);
    // The last cell, then Tab: a new row, its first cell held
    await td(page, 0, 4).click();
    await page.keyboard.press('Tab');
    await expect(td(page, 0, 5)).toHaveClass(/dbmn-cell-active/);
    await page.keyboard.press('Tab');
    await expect(body(page)).toHaveCount(2);
    await expect(td(page, 1, 1).locator('input.dbmn-cell-input')).toBeFocused();
    // Ctrl+D: the value above, then on to the next cell
    await page.keyboard.press('Control+d');
    await expect(td(page, 1, 1)).toHaveText('00012345600012');
    await expect(td(page, 1, 2).locator('input.dbmn-cell-input')).toBeFocused();
    await page.keyboard.press('Control+z');   // the copy
    await expect(td(page, 1, 1)).toHaveText('');
    await page.keyboard.press('Control+z');   // qty
    await page.keyboard.press('Control+z');   // uom
    expect((await rowsOf(page))[0].slice(0, 3)).toEqual(['00012345600012', '', '']);
});

test('a yes/no cell is a tick box a click turns over; a date opens the browser\'s date box', async ({ page }) => {
    await page.setContent(gridPage());
    await td(page, 0, 5).click();
    expect((await rowsOf(page))[0][4]).toBe('true');
    await expect(td(page, 0, 5).locator('input.grid-checkbox')).toBeChecked();
    await page.keyboard.press('Space');
    expect((await rowsOf(page))[0][4]).toBe('false');
    await td(page, 0, 4).click();
    await expect(td(page, 0, 4).locator('input.dbmn-cell-input')).toHaveAttribute('type', 'date');
    await td(page, 0, 4).locator('input').fill('2026-12-01');
    await page.keyboard.press('Enter');
    expect((await rowsOf(page))[0][3]).toBe('2026-12-01');
});

test('loaded rows: the rows to fix show first, amber, the reason on hover; Clear all filters shows every row; fixing one checks again', async ({ page }) => {
    await page.setContent(gridPage());
    await loaded(page, [GOOD, ['123', 'EA', '5', '', 'false'], GOOD, ['00012345600043', 'CS', '-1', '', 'true'], ['', 'PL', '3', '', 'true']]);
    // Opening a cell moves nothing: the cell, its row and its text stay where they were
    const before = await td(page, 1, 3).boundingBox();
    const textAt = async () => td(page, 1, 3).evaluate(el => {
        const box = el.querySelector('input.dbmn-cell-input');
        if (!box) { const r = document.createRange(); r.selectNodeContents(el); return Math.round(r.getBoundingClientRect().left); }
        return Math.round(box.getBoundingClientRect().left + parseFloat(getComputedStyle(box).paddingLeft) + parseFloat(getComputedStyle(box).borderLeftWidth));
    });
    const textBefore = await textAt();
    await td(page, 1, 3).click();
    await expect(td(page, 1, 3).locator('input.dbmn-cell-input')).toBeFocused();
    expect(await td(page, 1, 3).boundingBox()).toEqual(before);
    expect(Math.abs(await textAt() - textBefore)).toBeLessThanOrEqual(1);
    await page.keyboard.press('Escape');
    await expect(body(page)).toHaveCount(3);
    await expect(page.locator('#gridClearFilters')).toBeEnabled();
    await expect(page.locator('.grid-hint')).toHaveText(/^Showing the 3 rows that need fixing, of 5\./);
    await expect(body(page).locator('td.grid-row-num')).toHaveText(['2', '4', '5']);
    await expect(td(page, 0, 1)).toHaveClass(/grid-cell-error/);
    await expect(td(page, 0, 1)).toHaveAttribute('title', /gtin must be exactly 14 characters/);
    await expect(td(page, 1, 3)).toHaveClass(/grid-cell-error/);
    await expect(td(page, 2, 1)).toHaveClass(/grid-cell-blank-warning/);
    // The optional date may be empty
    await expect(td(page, 0, 4)).not.toHaveClass(/grid-cell-blank-warning/);

    await page.locator('#gridClearFilters').click();
    await expect(body(page)).toHaveCount(5);
    await expect(page.locator('.grid-hint')).toHaveText('5 rows, 3 to fix (highlighted).');
    // Back to the rows to fix: Status's menu, Only INVALID
    await page.locator('#validateGrid thead th[data-col="__status"] .dbmn-head-btn').click();
    await page.locator('.dbmn-filter-menu .dbmn-filter-line', { hasText: 'Invalid' }).locator('.dbmn-filter-only input').click();
    await page.keyboard.press('Escape');
    await expect(body(page)).toHaveCount(3);

    // Fix row 4's qty: once typing stops it is checked again (no longer amber) but stays in view, in the grid or out
    // of it (James, 2026-11-30: "I just don't want it to until I press next… I want to see all the things I fixed")
    await td(page, 1, 3).click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type('7');
    await page.keyboard.press('Enter');
    await expect(td(page, 1, 3)).not.toHaveClass(/grid-cell-error/);
    await expect(page.locator('#gridClearFilters')).toBeEnabled();
    await expect(body(page)).toHaveCount(3);
    // (the cell below is open: Esc gives it up, Esc again leaves the grid; then a press outside it, and the check's wait)
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.locator('.grid-hint').click();
    await page.waitForTimeout(900);
    await expect(body(page)).toHaveCount(3);
    await expect(body(page).locator('td.grid-row-num')).toHaveText(['2', '4', '5']);
    // …and its Status is Fixed, not Valid: what has just been done stays seen
    await expect(statusCell(page, 1)).toHaveText('Fixed');
    await expect(page.locator('.grid-hint')).toHaveText(/^Showing the 2 rows that need fixing, and 1 row fixed since, of 5\./);
    // Tab to the next cell and back: still there
    await td(page, 1, 3).click();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await page.waitForTimeout(900);
    await expect(body(page)).toHaveCount(3);
    // Next's check (every row, in full) leaves only the rows still to fix
    await page.evaluate(() => DTDataEntryGrid.refreshGridIssues());
    await expect(body(page)).toHaveCount(2);
    await expect(page.locator('.grid-hint')).toHaveText(/^Showing the 2 rows that need fixing, of 5\./);
    // It is still Fixed after Next's check (never turned to Valid), and Status filters on it
    await page.locator('#gridClearFilters').click();
    await expect(body(page)).toHaveCount(5);
    await expect(body(page).locator('td.grid-status-cell')).toHaveText(['Valid', 'Invalid', 'Valid', 'Fixed', 'Invalid']);
    await page.locator('#validateGrid th', { hasText: 'Status' }).locator('.dbmn-filter-btn, .col-filter-btn, button').first().click();
    const fixedLine = page.locator('.dbmn-filter-menu .dbmn-filter-line', { hasText: 'Fixed' });
    await expect(fixedLine).toContainText('1');
    await fixedLine.locator('.dbmn-filter-only input').click();
    await page.keyboard.press('Escape');
    await expect(body(page).locator('td.grid-row-num')).toHaveText(['4']);
    await expect(page.locator('.grid-hint')).toHaveText(/^Showing the 1 row fixed, of 5\./);
    // Broken again, it is Invalid again
    await td(page, 0, 3).click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type('-4');
    await page.keyboard.press('Enter');
    await expect(statusCell(page, 0)).toHaveText('Invalid');
});

test('the last row fixed stays in view with the others fixed: no jump to every row; Next goes on (James, 2026-12-21)', async ({ page }) => {
    await page.setContent(gridPage());
    // three to fix, two fine: it opens on the three
    await loaded(page, [GOOD, ['00012345600029', 'EA', '-1', '', 'true'], GOOD, ['00012345600043', 'CS', '-2', '', 'true'], ['00012345600050', 'PL', '-3', '', 'true']]);
    await expect(body(page).locator('td.grid-row-num')).toHaveText(['2', '4', '5']);
    const fix = async (row, value) => {
        await td(page, row, 3).click();
        await page.keyboard.press('Control+a');
        await page.keyboard.type(value);
        await page.keyboard.press('Tab');   // (tabbing out, as James does)
        await page.keyboard.press('Escape');
        await page.locator('.grid-hint').click();
        await page.waitForTimeout(900);   // (the check after typing stops)
    };
    await fix(0, '1');
    await fix(1, '2');
    await expect(body(page).locator('td.grid-status-cell')).toHaveText(['Fixed', 'Fixed', 'Invalid']);
    // the last one: still the same three rows, every one Fixed
    await fix(2, '3');
    await expect(body(page)).toHaveCount(3);
    await expect(body(page).locator('td.grid-row-num')).toHaveText(['2', '4', '5']);
    await expect(body(page).locator('td.grid-status-cell')).toHaveText(['Fixed', 'Fixed', 'Fixed']);
    await expect(page.locator('.grid-hint')).toHaveText('All fixed: showing 3 rows of 5.');
    await expect(page.locator('#gridClearFilters')).toBeEnabled();
    // Invalid only with nothing left to fix: every column, never none
    await page.locator('#gridColsInvalid').click();
    await expect(page.locator('#validateGrid thead .column-name')).toHaveText(['#', 'Status', 'gtin', 'uom', 'qty', 'due', 'active']);
    // Clear all filters: every row
    await page.locator('#gridClearFilters').click();
    await expect(body(page)).toHaveCount(5);
    // Next's check finds nothing to fix
    expect(await page.evaluate(() => DTDataEntryGrid.refreshGridIssues().valid)).toBe(true);
});

test('a variable with no column on Map is an empty column to type into; a required one is a row to fix until it is typed (#31)', async ({ page }) => {
    await page.setContent(gridPage());
    // gtin (required) and due (optional) have no column in the file
    await page.evaluate(rows => {
        const vars = window.state.gridTemplateVariables.map(v => Object.assign({}, v, v.name === 'gtin' || v.name === 'due' ? { mapped: false, mappedTo: null } : { mappedTo: v.name }));
        DTDataEntryGrid.populateGridFromMappedData({ headers: ['uom', 'qty', 'active'], rows }, vars);
    }, [['EA', '5', 'true'], ['CS', '2', 'false']]);
    await expect(page.locator('#csvNextBtn')).toHaveText('Next');
    expect(await rowsOf(page)).toEqual([['', 'EA', '5', '', 'true'], ['', 'CS', '2', '', 'false']]);
    // Both rows are rows to fix, for gtin only: the optional date may stay empty
    await expect(page.locator('.grid-hint')).toHaveText(/^Showing the 2 rows that need fixing, of 2\./);
    await expect(td(page, 0, 1)).toHaveClass(/grid-cell-blank-warning/);
    await expect(td(page, 0, 4)).not.toHaveClass(/grid-cell-blank-warning/);
    // Typed by hand, the row is good
    await td(page, 0, 1).click();
    await page.keyboard.type('00012345600012');
    await page.keyboard.press('Enter');
    await page.keyboard.type('00012345600029');
    await page.keyboard.press('Enter');
    expect((await rowsOf(page)).map(r => r[0])).toEqual(['00012345600012', '00012345600029']);
    await expect(page.locator('.grid-cell-blank-warning, .grid-cell-error')).toHaveCount(0);
});

test('one value for many rows: Ctrl+Shift+↓ and Fill down fill the rows shown below; Set every row shown… sets them all; the rows filtered out are left (#33)', async ({ page }) => {
    // James, 2026-11-30: "we only want to fill the filtered rows… it's just the values that have currently filtered and shown"
    await page.setContent(gridPage());
    const G = '00012345600012';
    await loaded(page, [[G, 'EA', '5', '', 'true'], [G, '', '5', '', 'true'], [G, 'CS', '5', '', 'true'], [G, '', '5', '', 'true'], [G, '', '5', '', 'true']]);
    const col = async n => (await rowsOf(page)).map(r => r[n]);
    const item = text => page.locator('.dbmn-context-menu-item', { hasText: text });
    // The rows to fix are the three with no uom: rows 2, 4 and 5
    await expect(body(page).locator('td.grid-row-num')).toHaveText(['2', '4', '5']);

    // Typed and filled in one go: the value is kept in its cell (in the column's case) and goes to the rows shown below
    await td(page, 0, 2).click();
    await page.keyboard.type('pl');
    await page.keyboard.press('Control+Shift+ArrowDown');
    await expect.poll(() => col(1)).toEqual(['EA', 'PL', 'CS', 'PL', 'PL']);
    // One Ctrl+Z takes the fill away (the typing is its own step)
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+z');
    await expect.poll(() => col(1)).toEqual(['EA', 'PL', 'CS', '', '']);

    // A right-click on the cell: Fill down
    await td(page, 0, 2).click({ button: 'right' });
    await expect(item('Set every row shown…')).toBeVisible();
    await item('Fill down').click();
    await expect.poll(() => col(1)).toEqual(['EA', 'PL', 'CS', 'PL', 'PL']);
    // …on a cell being typed in, what its box holds
    await td(page, 1, 2).click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type('bx');
    await td(page, 1, 2).locator('input.dbmn-cell-input').click({ button: 'right' });
    await item('Fill down').click();
    await expect.poll(() => col(1)).toEqual(['EA', 'PL', 'CS', 'BX', 'BX']);
    // The last row shown has none below it
    await page.keyboard.press('Escape');
    await td(page, 2, 3).click({ button: 'right' });
    await expect(item('Fill down')).toHaveAttribute('aria-disabled', 'true');

    // Set every row shown…: one dialog, the three rows shown, the two filtered out left as they were
    await item('Set every row shown…').click();
    const dialog = page.locator('.dbmn-modal');
    await expect(dialog).toContainText('Set qty');
    await expect(dialog).toContainText('The 3 rows shown get this value.');
    await dialog.locator('#dbmn-modal-field-value').fill('9');
    await dialog.locator('button[data-action-id="set"]').click();
    await expect.poll(() => col(2)).toEqual(['5', '9', '5', '9', '9']);

    // # and Status have no such menu
    await td(page, 0, 0).click({ button: 'right' });
    await expect(page.locator('.dbmn-context-menu-item')).toHaveCount(0);
});

test('a row\'s number turns into a bin on hover: it deletes the row, Ctrl+Z puts it back', async ({ page }) => {
    await page.setContent(gridPage());
    await loaded(page, [GOOD, ['', 'PL', '3', '', 'true'], ['00012345600050', 'CS', '2', '', 'false']]);
    await body(page).nth(0).hover();
    const bin = td(page, 0, 0).locator('.row-delete-btn');
    await expect(bin).toBeVisible();
    await bin.click();
    await expect(page.locator('#gridClearFilters'), 'nothing to fix: no filter').toBeDisabled();
    await expect(body(page)).toHaveCount(2);
    await expect(body(page).locator('td.grid-row-num')).toHaveText(['1', '2']);
    await page.keyboard.press('Control+z');
    // back, and it needs fixing again: marked, with the rows that were in view (nothing is filtered by itself)
    await expect(body(page)).toHaveCount(3);
    await expect(td(page, 1, 1)).toHaveClass(/grid-cell-blank-warning/);
    await expect(page.locator('.grid-hint')).toHaveText(/^3 rows, 1 to fix \(highlighted\)\./);
    expect((await rowsOf(page))[1]).toEqual(['', 'PL', '3', '', 'true']);
});

test('a block pasted from a spreadsheet fills from the held cell, adding rows; one Ctrl+Z takes it away', async ({ page }) => {
    await page.setContent(gridPage());
    await td(page, 0, 1).click();
    await page.evaluate(() => {
        const data = new DataTransfer();
        data.setData('text/plain', '00012345600012\tea\t5\r\n00012345600043\tcs\t6\r\n');
        document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expect(body(page)).toHaveCount(2);
    expect((await rowsOf(page)).map(r => r.slice(0, 3))).toEqual([['00012345600012', 'EA', '5'], ['00012345600043', 'CS', '6']]);
    await page.keyboard.press('Control+z');
    // (a typed row's yes/no is unticked, and holds false: what it shows is what is sent, #29)
    expect(await rowsOf(page)).toEqual([['', '', '', '', 'false']]);
});

test('many rows: only the rows in view are drawn', async ({ page }) => {
    await page.setContent(gridPage());
    await loaded(page, Array.from({ length: 20000 }, (_, i) => [String(10000000000000 + i), 'EA', String(i % 9), '', 'true']));
    await expect(page.locator('.grid-hint')).toHaveText(/^20,000 rows\./);
    expect(await body(page).count()).toBeLessThan(120);
});

test('typed rows: deleting one keeps every other row in view, numbered again (the filter is for rows loaded)', async ({ page }) => {
    await page.setContent(gridPage());
    // Row 1 complete; rows 2 and 3 empty (New: nothing typed, so nothing to fix; left out at Next. James, 2026-12-17)
    await td(page, 0, 1).click();
    await page.keyboard.type('00012345600012');
    await page.keyboard.press('Tab');
    await page.keyboard.type('EA');
    await page.keyboard.press('Tab');
    await page.keyboard.type('5');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await page.evaluate(() => { DTDataEntryGrid.addGridRow({ skipFocus: true }); DTDataEntryGrid.addGridRow({ skipFocus: true }); });
    await expect(body(page)).toHaveCount(3);
    await body(page).nth(1).hover();
    await td(page, 1, 0).locator('.row-delete-btn').click();
    await expect(body(page)).toHaveCount(2);
    await page.waitForTimeout(800);   // (the checks after the delete)
    await expect(body(page)).toHaveCount(2);
    await expect(body(page).locator('td.grid-row-num')).toHaveText(['1', '2']);
    await expect(td(page, 0, 1)).toHaveText('00012345600012');
    // (typed rows: no filter; the empty one is New, not a row to fix)
    await expect(page.locator('#gridClearFilters')).toBeDisabled();
    await expect(td(page, 1, 1)).not.toHaveClass(/grid-cell-blank-warning/);
    await expect(page.locator('.grid-hint')).toHaveText('2 rows. Edit any cell, or delete a row from its number.');
});

// An order and its lines: orderId once per order (level 1), sku and qty per line (level 2)
const NESTED = JSON.stringify({ orderId: '{{orderId}}', customer: '{{customer}}', lines: [{ sku: '{{sku}}', qty: '{{qty:number}}' }] });

test('nested data entry: Tab on the last cell adds a row; the next Tab copies the order\'s fields from the row above and goes to the line\'s', async ({ page }) => {
    await page.setContent(gridPage(NESTED));
    // (the line's columns under the array's name, `lines`: James, 2026-12-18)
    await expect(page.locator('#validateGrid thead .column-name')).toHaveText(['#', 'Status', 'orderId', 'customer', 'lines', 'sku', 'qty']);
    await td(page, 0, 1).click();
    for (const value of ['SO-1', 'Harbour Foods', 'A-1']) { await page.keyboard.type(value); await page.keyboard.press('Tab'); }
    await page.keyboard.type('5');
    await page.keyboard.press('Tab');   // the last cell: a new row
    await expect(body(page)).toHaveCount(2);
    await expect(page.locator('#progressiveCopyHint')).toHaveText('Tab to copy orderId and customer from row above');
    await expect(td(page, 1, 1).locator('input.dbmn-cell-input')).toBeFocused();
    await page.keyboard.press('Tab');   // copies the order, on to the line
    expect((await rowsOf(page))[1]).toEqual(['SO-1', 'Harbour Foods', '', '']);
    await expect(td(page, 1, 3).locator('input.dbmn-cell-input')).toBeFocused();
    await page.keyboard.type('B-2');
    await page.keyboard.press('Tab');
    await page.keyboard.type('7');
    await page.keyboard.press('Enter');
    expect((await rowsOf(page))[1]).toEqual(['SO-1', 'Harbour Foods', 'B-2', '7']);
    await expect(page.locator('#progressiveCopyHint')).toHaveCount(0);
});

// (James's pick confirmation, 2026-12-18: the order's fields and the lines' each one step down, in `parameters`)
const PICK = JSON.stringify({
    message_type: 'pick_confirmation',
    nested: [{ parameters: { pick_order_id: '{{oLPNId:string}}', pick_tu_id: '{{crossreferenceLPNId:string}}' },
        nested: [{ parameters: { host_line_id: '{{OrderLineId:string}}', sku_id: '{{ItemId:string}}' } }] }]
});

test('nested data entry, fields one step down in objects: the levels are found; Tab past the last cell adds a row, then Tab on its first cell copies the order and goes to the line; each level\'s columns sit under the array\'s name, in its colour (James, 2026-12-18)', async ({ page }) => {
    await page.setContent(gridPage(PICK));
    // (each level's columns under one heading, the array's name, as Query's results under a field)
    const group = id => page.locator(`#validateGrid thead th[data-group="${id}"]:not([data-col])`);
    await expect(group('level:2')).toContainText('nested');
    await expect(group('level:3')).toContainText('nested › nested');
    const sub = id => page.locator(`#validateGrid thead th[data-col="${id}"]`);
    await expect(sub('0')).toHaveClass(/grid-level-2/);
    await expect(sub('1')).toHaveClass(/grid-level-2/);
    await expect(sub('2')).toHaveClass(/grid-level-3/);
    await expect(sub('3')).toHaveClass(/grid-level-3/);
    await expect(sub('0')).toContainText('oLPNId');
    await expect(sub('3')).toContainText('ItemId');
    await td(page, 0, 1).click();
    for (const value of ['123', 'xxx', '1']) { await page.keyboard.type(value); await page.keyboard.press('Tab'); }
    await page.keyboard.type('ABC');
    // (no + Add Row button: Tab past the last cell adds the row. James, 2026-12-21)
    await expect(page.locator('.grid-add-row-btn')).toHaveCount(0);
    await page.keyboard.press('Tab');
    await expect(body(page)).toHaveCount(2);
    await td(page, 1, 1).click();
    await page.keyboard.press('Tab');   // copies the order, on to the line
    expect((await rowsOf(page))[1]).toEqual(['123', 'xxx', '', '']);
    await expect(td(page, 1, 3).locator('input.dbmn-cell-input')).toBeFocused();
});

test('a value the template fills in the last column: Tab from the field it reads does not leave its list open over the value (James, 2026-12-18)', async ({ page }) => {
    const LAST = JSON.stringify({ items: [{ ordered: '{{ordered:number}}', picked: '{{picked:number}}', reason: "{{reason:string | list:'FULL' 'SHORT' | if:@picked=@ordered 'OK'}}" }] });
    await page.setContent(gridPage(LAST));
    await td(page, 0, 1).click();
    await page.keyboard.type('11');
    await page.keyboard.press('Tab');
    await page.keyboard.type('11');
    await page.keyboard.press('Tab');   // reason is OK now: filled, not edited
    await expect(td(page, 0, 3)).toHaveText('OK');
    await expect(td(page, 0, 3)).toHaveClass(/grid-filled-by-template/);
    await expect(page.locator('.dbmn-cell-options')).toHaveCount(0);
    await expect(page.locator('#validateGrid input.dbmn-cell-input')).toHaveCount(0);
});

test('list and lookup steps: a value not in the lookup table is a row to fix, saying why; one in it twice takes the first row, the others offered; the tables come from the screen', async ({ page }) => {
    // The manager for James, 2026-11-23: "if we're looking up, we pick the first one": a note, not to fix
    // James, 2026-11-23: "any failed lookup returns as a validate failure in step 3"; list and lookup are steps (2026-12-01)
    const LU = JSON.stringify({ items: [{ uom: '{{uom:string | lookup:uom tms wms}}', check: '{{code | list:uom wms}}' }] });
    await page.setContent(gridPage(LU));
    // The screen gives the tables (Run Batch: templateLookups)
    await page.evaluate(() => DTDataEntryGrid.setLookupTables([{
        id: 'lkp-uom', name: 'UOM', columns: [{ id: 'c1', name: 'WMS' }, { id: 'c3', name: 'TMS' }],
        rows: [{ c1: 'EA', c3: 'EA' }, { c1: 'ST', c3: 'SE' }, { c1: 'CS', c3: 'CA' }, { c1: 'BX', c3: 'CA' }]
    }]));
    await page.evaluate(rows => {
        const vars = window.state.gridTemplateVariables.map(v => Object.assign({}, v, { mappedTo: v.name }));
        DTDataEntryGrid.populateGridFromMappedData({ headers: ['uom', 'code'], rows }, vars);
    }, [['SE', 'ST'], ['DZ', 'EA'], ['CA', 'EA'], ['EA', 'XX']]);
    await expect(page.locator('#csvNextBtn')).toHaveText('Next');
    await expect(page.locator('.grid-hint')).toHaveText(/^Showing the 2 rows that need fixing, of 4\./);
    await expect(body(page).locator('td.grid-row-num')).toHaveText(['2', '4']);
    await expect(td(page, 0, 1)).toHaveAttribute('title', /^uom DZ isn't in uom's tms$/);
    await expect(td(page, 1, 2)).toHaveAttribute('title', /^code XX isn't in uom's wms$/);
    await expect(td(page, 1, 1)).not.toHaveClass(/grid-cell-error/);
    // CA is in TMS twice: the first row's WMS (CS) unless another is picked on its cell, not a row to fix (James, 2026-12-23)
    expect(await page.evaluate(() => document.getElementById('validateGrid').columns.find(c => c.name === 'uom').choices(window.state.gridDataModel[2])))
        .toEqual({ options: ['CS', 'BX'], value: 'CS', text: 'CA → CS' });
    await expect(page.locator('.grid-hint')).toContainText('1 row has more than one match');
    // The heading: underlined, its valid values on hover
    await expect(page.locator('#validateGrid thead th').nth(2)).toHaveClass(/grid-header-has-validation/);
    await expect(page.locator('#validateGrid thead th').nth(2)).toHaveAttribute('title', /^uom: a lookup in UOM: TMS → WMS\. One of EA, SE, CA\n/);
    // A cell opened to fix: its box offers the valid values (typing filters them); picking one fixes the row
    await td(page, 0, 1).click();
    const box = td(page, 0, 1).locator('input.dbmn-cell-input');
    await expect(box).toBeFocused();
    await expect(page.locator('.dbmn-cell-options .dbmn-cell-option')).toHaveText(['EA', 'SE', 'CA']);
    await box.fill('SE');
    await box.press('Enter');
    await expect(page.locator('.grid-hint')).toHaveText(/^Showing the 1 row that needs fixing, and 1 row fixed since, of 4\./);
});

test('Tab into a list cell opens its list: ↓ and Enter pick from it (James, 2026-12-17)', async ({ page }) => {
    const LU = JSON.stringify({ items: [{ reason: '{{reason | list:reasons code}}', qty: '{{qty:number}}' }] });
    await page.setContent(gridPage(LU));
    await page.evaluate(() => DTDataEntryGrid.setLookupTables([{
        id: 'lkp-r', name: 'Reasons', columns: [{ id: 'c1', name: 'Code' }], rows: [{ c1: 'DAMAGED' }, { c1: 'EXPIRED' }]
    }]));
    await page.evaluate(rows => {
        const vars = window.state.gridTemplateVariables.map(v => Object.assign({}, v, { mappedTo: v.name }));
        DTDataEntryGrid.populateGridFromMappedData({ headers: ['reason', 'qty'], rows }, vars);
    }, [['DAMAGED', '1'], ['DAMAGED', '2']]);
    await td(page, 0, 2).click();
    await page.keyboard.press('Tab');
    await expect(page.locator('.dbmn-cell-options .dbmn-cell-option')).toHaveText(['DAMAGED', 'EXPIRED']);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => window.state.gridDataModel.map(r => r[0]))).toEqual(['DAMAGED', 'EXPIRED']);
});

test('a list cell\'s valid values are a list of the table\'s own: it opens every time, the keys and a click pick from it, and it stays put (#32)', async ({ page }) => {
    // James, 2026-11-27: "I go to click on the drop-down list and drop-down list disappears… I press space bar, brings up
    // the list, then it closes the list, then it enters a space in the text field". It was the browser's own list on a text box.
    const LU = JSON.stringify({ items: [{ reason: '{{reason | list:reasons code}}', qty: '{{qty:number}}' }] });
    await page.setContent(gridPage(LU));
    await page.evaluate(() => DTDataEntryGrid.setLookupTables([{
        id: 'lkp-r', name: 'Reasons', columns: [{ id: 'c1', name: 'Code' }], rows: [{ c1: 'DAMAGED' }, { c1: 'EXPIRED' }, { c1: 'RECALL' }, { c1: 'RETURN' }]
    }]));
    await page.evaluate(rows => {
        const vars = window.state.gridTemplateVariables.map(v => Object.assign({}, v, { mappedTo: v.name }));
        DTDataEntryGrid.populateGridFromMappedData({ headers: ['reason', 'qty'], rows }, vars);
    }, [['BROKEN', '1'], ['OLD', '2'], ['WORN', '3']]);
    const options = page.locator('.dbmn-cell-options .dbmn-cell-option');
    const active = page.locator('.dbmn-cell-options .dbmn-cell-option.is-active');
    const reasons = () => page.evaluate(() => window.state.gridDataModel.map(r => r[0]));
    const cell = text => body(page).locator('td', { hasText: text }).first();
    const box = page.locator('input.dbmn-cell-input');

    // A click on a cell holding a value that isn't valid: every valid value is offered, not none
    await cell('BROKEN').click();
    await expect(box).toBeFocused();
    await expect(options).toHaveText(['DAMAGED', 'EXPIRED', 'RECALL', 'RETURN']);
    await expect(active).toHaveCount(0);
    // Down and Up move through the list (not to the next row); Enter takes the one marked
    await box.press('ArrowDown');
    await expect(active).toHaveText('DAMAGED');
    await box.press('ArrowDown');
    await box.press('ArrowDown');
    await box.press('ArrowUp');
    await expect(active).toHaveText('EXPIRED');
    await expect(box).toHaveValue('BROKEN');
    await box.press('Enter');
    expect(await reasons()).toEqual(['EXPIRED', 'OLD', 'WORN']);
    // Enter went down a row, as it does in any column: arriving by a key, the list waits, so ↓ still moves rows
    await expect(box).toHaveValue('OLD');
    await expect(page.locator('.dbmn-cell-options')).toHaveCount(0);

    // Typing narrows it, any case, the ones that start with it first; Enter takes the first, ↓ the next
    await page.keyboard.type('re');
    await expect(options).toHaveText(['RECALL', 'RETURN', 'EXPIRED']);
    await expect(active).toHaveText('RECALL');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    expect(await reasons()).toEqual(['EXPIRED', 'RETURN', 'WORN']);

    // Space on a value not typed over opens the list and types nothing; Esc closes the list and keeps the box
    await expect(box).toHaveValue('WORN');
    await page.keyboard.press(' ');
    await expect(options).toHaveCount(4);
    await expect(box).toHaveValue('WORN');
    await page.keyboard.press('Escape');
    await expect(page.locator('.dbmn-cell-options')).toHaveCount(0);
    await expect(box).toBeFocused();
    await page.keyboard.press(' ');
    await expect(options).toHaveCount(4);
    // The pointer going to the list does not lose it; a click takes the value
    await options.nth(0).hover();
    await expect(options).toHaveCount(4);
    await expect(box).toBeFocused();
    await options.nth(0).click();
    await expect(page.locator('.dbmn-cell-options')).toHaveCount(0);
    expect(await reasons()).toEqual(['EXPIRED', 'RETURN', 'DAMAGED']);

    // On a held cell (the click took the value and gave the box up), Enter and F2 open the box with its list;
    // Esc closes the list, then the box
    await expect(box).toHaveCount(0);
    for (const key of ['Enter', 'F2']) {
        await page.keyboard.press(key);
        await expect(box).toBeFocused();
        await expect(options).toHaveCount(4);
        await page.keyboard.press('Escape');
        await expect(page.locator('.dbmn-cell-options')).toHaveCount(0);
        await expect(box).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(box).toHaveCount(0);
        expect(await reasons()).toEqual(['EXPIRED', 'RETURN', 'DAMAGED']);
    }
    // Space on a held cell is the list too
    await page.keyboard.press(' ');
    await expect(options).toHaveCount(4);
    await expect(box).toHaveValue('DAMAGED');
    // Text that isn't in the list still goes (a paste from a spreadsheet must): Validate marks it
    await page.keyboard.type('zzz');
    await expect(options).toHaveCount(0);
    await page.keyboard.press('Enter');
    expect(await reasons()).toEqual(['EXPIRED', 'RETURN', 'zzz']);
    // A column with no list has none
    await td(page, 0, 2).click();
    await expect(box).toBeFocused();
    await expect(box).toHaveValue('1');
    await expect(page.locator('.dbmn-cell-options')).toHaveCount(0);
});

test('ifblank: a blank (or spaces only) is not a row to fix: it becomes the text; with notrim, spaces stay', async ({ page }) => {
    // James, 2026-11-23: "{{note | ifblank:'none'}}" (the text in single quotes)
    const IB = JSON.stringify({ items: [{ sku: '{{sku:string|3-10}}', note: "{{note | ifblank:'none'}}", uom: "{{uom | if:blank 'EA' | list:uom wms}}" }] });
    await page.setContent(gridPage(IB));
    await page.evaluate(() => DTDataEntryGrid.setLookupTables([{ id: 'lkp-uom', name: 'UOM', columns: [{ id: 'c1', name: 'WMS' }], rows: [{ c1: 'EA' }] }]));
    await page.evaluate(rows => {
        const vars = window.state.gridTemplateVariables.map(v => Object.assign({}, v, { mappedTo: v.name }));
        DTDataEntryGrid.populateGridFromMappedData({ headers: ['sku', 'note', 'uom'], rows }, vars);
    }, [['SKU001', '', ''], ['SKU002', '   ', 'EA'], ['SKU003', 'rush', 'DZ']]);
    await expect(page.locator('#csvNextBtn')).toHaveText('Next');
    // Only row 3 (DZ) is to fix: the blank notes and the blank uom (→ EA, in UOM) are fine
    await expect(page.locator('.grid-hint')).toHaveText(/^Showing the 1 row that needs? fixing, of 3\./);
    await expect(td(page, 0, 3)).toHaveAttribute('title', /uom DZ isn't in uom's wms/);
});

test('a number checked against another column: picked over ordered is a row to fix, saying both; changing ordered checks it again', async ({ page }) => {
    // James, 2026-12-16: "picked is never more than ordered"
    const CMP = JSON.stringify({ items: [{ ordered: '{{ordered:number}}', picked: '{{picked:number <=@ordered}}' }] });
    await page.setContent(gridPage(CMP));
    await page.evaluate(rows => {
        const vars = window.state.gridTemplateVariables.map(v => Object.assign({}, v, { mappedTo: v.name }));
        DTDataEntryGrid.populateGridFromMappedData({ headers: ['ordered', 'picked'], rows }, vars);
    }, [['10', '7'], ['10', '12'], ['10', '10']]);
    await expect(page.locator('#csvNextBtn')).toHaveText('Next');
    await expect(page.locator('.grid-hint')).toHaveText(/^Showing the 1 row that needs? fixing, of 3\./);
    // (columns: # then ordered, picked)
    await expect(td(page, 0, 2)).toHaveClass(/grid-cell-error/);
    await expect(td(page, 0, 2)).toHaveAttribute('title', /picked must be \u2264 ordered \(10\)/);
    await expect(td(page, 0, 1)).not.toHaveClass(/grid-cell-error/);
    // Ordered 12: picked 12 is fine now (the row is checked again, and stays in view)
    await td(page, 0, 1).click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type('12');
    await page.keyboard.press('Enter');
    await expect(td(page, 0, 2)).not.toHaveClass(/grid-cell-error/);
    await page.keyboard.press('Escape');
});

test('list of a one-column table needs no column named; once the table has two, Validate says which to name', async ({ page }) => {
    // James, 2026-11-23: "if a lu table has only one column, could we use shorthand?" ({{site | list:sites}} since 2026-12-01)
    const SH = JSON.stringify({ items: [{ site: '{{site | list:sites}}' }] });
    await page.setContent(gridPage(SH));
    await page.evaluate(() => DTDataEntryGrid.setLookupTables([{ id: 's', name: 'Sites', columns: [{ id: 'c', name: 'site' }], rows: [{ c: 'DC01' }] }]));
    await page.evaluate(rows => {
        const vars = window.state.gridTemplateVariables.map(v => Object.assign({}, v, { mappedTo: v.name }));
        DTDataEntryGrid.populateGridFromMappedData({ headers: ['site'], rows }, vars);
    }, [['DC01'], ['DC09']]);
    await expect(page.locator('#csvNextBtn')).toHaveText('Next');
    await expect(td(page, 0, 1)).toHaveAttribute('title', /^site DC09 isn't in sites's site$/);
    // The table gains a second column: the shorthand is said to need one named, never guessed
    await page.evaluate(() => DTDataEntryGrid.setLookupTables([{ id: 's', name: 'Sites', columns: [{ id: 'c', name: 'site' }, { id: 'd', name: 'region' }], rows: [{ c: 'DC01', d: 'N' }] }]));
    // (the rows shown stay put, the Invalid filter kept: both are now to fix. James, 2026-12-21: a filter is never
    //  dropped by itself while rows are in view)
    await expect(page.locator('.grid-hint')).toHaveText(/^Showing the 2 rows that need fixing, of 2\./);
    await expect(td(page, 0, 1)).toHaveAttribute('title', /sites has 2 columns: name one, list:sites site/);
});



/* ---------- Slice 5 (#470): Validate in Results' style ---------- */

const LOADED = [GOOD, ['123', 'EA', '5', '', 'false'], GOOD, ['00012345600043', 'CS', '-1', '', 'true'], ['', 'PL', '3', '', 'true']];
// A heading by its column (the count sits inside the heading's name): # , Status, then the variables by their place
const COL = { Status: '__status', gtin: '0', uom: '1', qty: '2', due: '3', active: '4' };
const head = (page, name) => page.locator(`#validateGrid thead th[data-col="${COL[name]}"]`);
const names = page => page.locator('#validateGrid thead th').evaluateAll(ths => ths.map(th => { const n = th.querySelector('.column-name'); return n ? (n.firstChild && n.firstChild.nodeType === 3 ? n.firstChild.textContent : n.textContent).trim() : ''; }));

test('Status: INVALID with the columns to fix, VALID otherwise; loaded rows open on INVALID, its filter lit', async ({ page }) => {
    await page.setContent(gridPage());
    await loaded(page, LOADED);
    await expect(body(page)).toHaveCount(3);
    await expect(statusCell(page, 0).locator('.grid-status-pill.is-invalid')).toHaveText('Invalid');
    // (the pill alone, on one line; the columns to fix are in its hover: James, 2026-11-26, "would rather we just show
    // invalid, and HOVER shows columns that are invalid. if we have 5 columns… its going to get messy")
    await expect(statusCell(page, 0).locator('.grid-status')).toHaveText('Invalid');
    await expect(statusCell(page, 0).locator('.grid-status')).toHaveAttribute('title', 'To fix: gtin');
    await expect(statusCell(page, 1).locator('.grid-status')).toHaveAttribute('title', 'To fix: qty');
    await expect(statusCell(page, 2).locator('.grid-status')).toHaveAttribute('title', 'To fix: gtin');
    await expect(head(page, 'Status').locator('.dbmn-head-funnel')).toBeVisible();
    await expect(page.locator('#gridClearFilters')).toBeEnabled();
    await page.screenshot({ path: join(ROOT, '.dev-local', 'validate-status.png') });
    // Status's menu: INVALID and VALID, counted; Only VALID shows the two good rows
    await head(page, 'Status').locator('.dbmn-head-btn').click();
    const menu = page.locator('.dbmn-filter-menu');
    const lines = () => menu.locator('.dbmn-filter-line:not(.dbmn-filter-heading)').evaluateAll(ls => ls.map(l => `${l.querySelector('.dbmn-filter-name').textContent.trim()} ${l.querySelector('.dbmn-filter-count').textContent.trim()}`));
    await expect.poll(lines).toEqual(['Invalid 3', 'Fixed 0', 'Valid 2']);
    await menu.locator('.dbmn-filter-line', { hasText: 'Valid' }).last().locator('.dbmn-filter-only input').click();
    await expect(body(page).locator('td.grid-row-num')).toHaveText(['1', '3']);
    await expect(statusCell(page, 0).locator('.grid-status-pill.is-valid')).toHaveText('Valid');
    await expect(page.locator('.grid-hint'), 'the line says what is shown').toHaveText('Showing the 2 rows with nothing to fix, of 5.');
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
});

test('a column\'s count: its rows to fix, lit with a funnel; Status counts among them; the funnel shows every row', async ({ page }) => {
    await page.setContent(gridPage());
    await loaded(page, LOADED);
    await page.locator('#gridClearFilters').click();
    await expect(body(page)).toHaveCount(5);
    await expect(page.locator('#gridClearFilters')).toBeDisabled();
    const gtin = head(page, 'gtin');
    await expect(gtin.locator('.dbmn-head-count')).toHaveText('2');
    await expect(head(page, 'qty').locator('.dbmn-head-count')).toHaveText('1');
    await expect(head(page, 'uom').locator('.dbmn-head-count')).toHaveCount(0);
    const widths = await page.locator('#validateGrid thead th').evaluateAll(ths => ths.map(th => Math.round(th.getBoundingClientRect().width)));
    await expect(page.locator('.grid-hint')).toHaveText('5 rows, 3 to fix (highlighted).');
    await gtin.locator('.dbmn-head-count').click();
    await expect(body(page).locator('td.grid-row-num')).toHaveText(['2', '5']);
    await expect(page.locator('.grid-hint')).toHaveText('Showing the 2 rows with something to fix in gtin, of 5. Fix the highlighted cells, or delete a row from its number.');
    await expect(gtin.locator('.dbmn-head-count')).toHaveClass(/is-active/);
    expect(await page.locator('#validateGrid thead th').evaluateAll(ths => ths.map(th => Math.round(th.getBoundingClientRect().width)))).toEqual(widths);
    await head(page, 'Status').locator('.dbmn-head-btn').click();
    await expect.poll(() => page.locator('.dbmn-filter-menu .dbmn-filter-count').allTextContents()).toEqual(['2 of 3', '0', '0']);
    await page.keyboard.press('Escape');
    await gtin.locator('.dbmn-head-funnel').click();
    await expect(body(page)).toHaveCount(5);
});

test('Invalid only: just the columns with something to fix (and # and Status); All columns brings the rest back', async ({ page }) => {
    await page.setContent(gridPage());
    await loaded(page, LOADED);
    await page.locator('#gridColsInvalid').click();
    await expect.poll(() => names(page)).toEqual(['#', 'Status', 'gtin', 'qty']);
    await expect(page.locator('#gridColsInvalid')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#gridColsAll').click();
    await expect.poll(() => names(page)).toEqual(['#', 'Status', 'gtin', 'uom', 'qty', 'due', 'active']);
});

test('the toolbar\'s funnel clears Status and the counts together; ¶ marks hidden characters', async ({ page }) => {
    await page.setContent(gridPage());
    await loaded(page, LOADED);
    await head(page, 'qty').locator('.dbmn-head-count').click();
    await expect(body(page)).toHaveCount(1);
    await page.locator('#gridClearFilters').click();
    await expect(body(page)).toHaveCount(5);
    await expect(page.locator('#validateGrid .dbmn-head-funnel')).toHaveCount(0);
    await page.locator('#gridSpecial').click();
    await expect(page.locator('#gridSpecial')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => page.evaluate(() => document.getElementById('validateGrid').specialCharacters)).toBe(true);
});

test('the search box with ★: it searches what the filters leave, the count says how many of all, the ★ keeps the Input tab\'s list', async ({ page }) => {
    await page.setContent(gridPage());
    await loaded(page, LOADED);
    await expect(page.locator('#gridRowCount')).toHaveText('3 of 5 rows');   // (INVALID only, as rows load)
    await page.locator('#gridClearFilters').click();
    await expect(page.locator('#gridRowCount')).toHaveText('5 rows');
    await page.locator('#gridSearch').fill('@qty=-1');
    await expect(body(page)).toHaveCount(1);
    await expect(page.locator('#gridRowCount')).toHaveText('1 of 5 rows');
    await expect(body(page).locator('td.grid-row-num')).toHaveText(['4']);
    await page.locator('#gridSearch').fill('');
    await expect(body(page)).toHaveCount(5);
    // The ★: asked for the list once, given it by the host, and a save goes back as the whole list
    expect(await page.evaluate(() => window.posted.filter(m => m.type === 'runBatch.inputSearches.load').length)).toBe(1);
    await page.evaluate(() => window.postMessage({ type: 'runBatch.inputSearches', searches: [{ name: 'Bad qty', text: '@qty=-1' }] }, '*'));
    await expect(page.locator('#gridSaved')).toBeVisible();
    await page.evaluate(() => document.getElementById('gridSaved').dispatchEvent(new CustomEvent('dbmn-saved-change', { detail: { searches: [{ name: 'Bad qty', text: '@qty=-1' }, { name: 'EA', text: '@uom=EA' }] } })));
    expect(await page.evaluate(() => window.posted.filter(m => m.type === 'runBatch.inputSearches.save').pop().searches.length)).toBe(2);
});

test('the Input tab\'s amber count is the rows to fix; its click shows only them; Status fits its widest tag, each column in its own case', async ({ page }) => {
    await page.setContent(gridPage());
    await loaded(page, LOADED);
    await page.locator('#gridClearFilters').click();
    expect((await page.evaluate(() => window.issuesSet)).pop()).toEqual(['input', 3]);
    await page.evaluate(() => document.getElementById('run-heading').dispatchEvent(new CustomEvent('dbmn-run-heading-issues', { bubbles: true, detail: { id: 'input' } })));
    await expect(body(page)).toHaveCount(3);
    await expect(statusCell(page, 1).locator('.grid-status')).toHaveAttribute('title', 'To fix: qty');
    // (a row is one line however many columns it has to fix: its Status is the pill, as tall as a Valid row's)
    const heights = await body(page).evaluateAll(rows => rows.map(r => Math.round(r.getBoundingClientRect().height)));
    expect(Math.max(...heights) - Math.min(...heights), `row heights ${heights}`).toBeLessThanOrEqual(1);
    await expect(head(page, 'Status')).not.toHaveText(/…/);
});

test('a column with functions is its name over In and Out: @name searches both, @name.in and @name.out the one, and @ offers those names (#34)', async ({ page }) => {
    await page.setContent(gridPage());
    // (Map keeps the file's values for a column with functions: uom typed in lower case, qty with spaces)
    await page.evaluate(() => { window.state.inputOriginals = { uom: ['ea', 'cs', 'ea'], qty: [' 5 ', '7', '50'] }; });
    await loaded(page, [GOOD, ['00012345600029', 'CS', '7', '2026-11-21', 'false'], ['00012345600036', 'EA', '50', '2026-11-22', 'true']]);
    await expect(page.locator('#validateGrid thead .column-name')).toHaveText(['#', 'Status', 'gtin', 'uom', 'qty', 'due', 'active', 'In', 'Out', 'In', 'Out']);   // (the names' row, then In and Out under uom and qty)
    const search = page.locator('#gridSearch');
    const numbers = () => body(page).locator('td.grid-row-num').allTextContents();
    // The name on top: In or Out (5 is Out's on row 1, 50 both on row 3)
    await search.fill('@qty=5*');
    await expect.poll(numbers).toEqual(['1', '3']);
    await search.fill('@qty.out=5');
    await expect.poll(numbers).toEqual(['1']);
    // In is the file's value, which only the search of that column reaches
    await search.fill('@qty.in=" 5 "');
    await expect.poll(numbers).toEqual(['1']);
    await search.fill('@uom.in=cs');
    await expect.poll(numbers).toEqual(['2']);
    await search.fill('@uom.out=EA @qty.out>10');
    await expect.poll(numbers).toEqual(['3']);
    // Nothing the table knows is red in the box
    expect(await page.locator('#gridSearchMirror .search-tok-col-unknown').count()).toBe(0);
    // @ tells the two Outs apart
    await search.fill('@');
    const offered = await page.locator('.column-suggest-option .column-suggest-text').allTextContents();
    expect(offered).toEqual(expect.arrayContaining(['@gtin', '@uom', '@uom.In', '@uom.Out', '@qty', '@qty.In', '@qty.Out']));
    expect(offered).not.toContain('@Out');
    expect(offered).not.toContain('@In');
});

test('never stretched across a wide window, starting at the band\'s left edge; a short heading still has room to type in (James, 2026-12-18, 2026-12-21)', async ({ page }) => {
    await page.setContent(gridPage());
    await loaded(page, [GOOD]);
    await page.evaluate(() => { document.getElementById('csvDataValidationStep').style.width = '2400px'; window.dispatchEvent(new Event('resize')); });
    await page.waitForTimeout(300);
    const grid = await page.locator('#validateGrid table').first().boundingBox();
    expect(grid.width, 'as wide as its columns, not the window').toBeLessThan(1400);
    // (James, 2026-12-21: "Columns should be left aligned… they grow to the right": the band's left edge in its box)
    const edge = await page.locator('#validateGrid').evaluate(t => {
        const box = t.parentElement, cs = getComputedStyle(box);
        const room = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        return box.getBoundingClientRect().left + parseFloat(cs.paddingLeft) + Math.max(0, (room - 1280) / 2);
    });
    const host = await page.locator('#validateGrid').boundingBox();
    expect(Math.abs(host.x - edge), 'at the band\'s left edge').toBeLessThanOrEqual(2);
    const w = name => page.locator(`#validateGrid thead th[data-col]`).filter({ has: page.locator('.column-name', { hasText: new RegExp(`^${name}$`) }) }).first()
        .evaluate(th => Math.round(th.getBoundingClientRect().width));
    expect(await w('uom'), 'uom: a short heading, room to type').toBeGreaterThanOrEqual(119);
    expect(await w('active'), 'a yes/no needs less').toBeGreaterThanOrEqual(79);
});

test('# and Status stay in view as the columns scroll sideways, solid over what goes under them, the headings too', async ({ page }) => {
    await page.setContent(gridPage());
    await loaded(page, [GOOD, ['123', 'EA', '5', '', 'true'], GOOD]);
    // A window narrower than the columns
    await page.evaluate(() => { document.getElementById('csvDataValidationStep').style.width = '360px'; window.dispatchEvent(new Event('resize')); });
    const table = page.locator('#validateGrid');
    await expect(table).toHaveAttribute('data-pins', '2');
    const scroll = table.locator('.dbmn-table-scroll');
    const lefts = () => page.evaluate(() => {
        const x = el => Math.round(el.getBoundingClientRect().left);
        const row = document.querySelector('#validateGrid .dbmn-table-body tr:not(.dbmn-table-spacer)');
        const heads = [...document.querySelectorAll('#validateGrid thead tr:first-child th')];
        return { num: x(row.children[0]), status: x(row.children[1]), gtin: x(row.children[2]), headNum: x(heads[0]), headStatus: x(heads[1]), headGtin: x(heads[2]) };
    });
    const before = await lefts();
    expect(await scroll.evaluate(el => el.scrollWidth > el.clientWidth), 'the columns are wider than the window').toBe(true);
    await scroll.evaluate(el => { el.scrollLeft = 150; });
    const after = await lefts();
    expect({ num: after.num, status: after.status, headNum: after.headNum, headStatus: after.headStatus }, '# and Status where they were')
        .toEqual({ num: before.num, status: before.status, headNum: before.headNum, headStatus: before.headStatus });
    expect(after.gtin, 'the other columns scrolled').toBe(before.gtin - 150);
    expect(after.headGtin).toBe(before.headGtin - 150);
    // Solid: what scrolls under does not show through; and on top of it
    const fill = await statusCell(page, 0).evaluate(el => getComputedStyle(el).backgroundColor);
    expect(fill).toBe('rgb(30, 30, 30)');
    const onTop = await page.evaluate(() => {
        const cell = document.querySelector('#validateGrid .dbmn-table-body tr:not(.dbmn-table-spacer)').children[1];
        const box = cell.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return cell === hit || cell.contains(hit);
    });
    expect(onTop, 'Status is over the column scrolled under it').toBe(true);
    await page.screenshot({ path: '.dev-local/validate-sticky.png' });
});
