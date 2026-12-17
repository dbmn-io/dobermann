/**
 * Query's Columns step (src/webviews/query/query-columns.js) in a real browser from the real
 * files, on the lanes grid, with the page's own line() and at() as query-page.js has them and a
 * made-up compare (the mock-up's "runs, plus another endpoint and a file"): Stock's BL and C1,
 * Items and Counts in the compare, Suppliers brought in to show. The host is faked: what is sent
 * comes back as the report's columns.
 *
 *   npm run test:e2e:webview      (no backend needed)
 */
import { test, expect } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = rel => readFileSync(join(ROOT, 'src/webviews', rel), 'utf8');
const STYLES = ['shared/atomic.css', 'shared/core.css', 'shared/buttons.css', 'shared/compare.css', 'shared/dbmn-lanes.css', 'shared/query.css', 'shared/query-columns.css', 'shared/dbmn-formula.css'];
const SCRIPTS = ['shared/icons.js', 'shared/dbmn-context-menu.js', 'shared/relation-glyph.js', 'shared/dbmn-lanes.js', 'shared/dbmn-formula.js', 'query/query-columns.js'];

const VIEWS = [
    { id: 's1', name: 'Stock', run: '', runOf: '', columns: ['sku', 'gtin', 'description', 'quantityOnHand', 'uom', 'status'] },
    { id: 's2', name: 'Stock', run: 'C1', runOf: 's1', columns: ['sku', 'gtin', 'description', 'quantityOnHand', 'uom', 'status'] },
    { id: 'i1', name: 'Items', run: '', runOf: '', columns: ['itemCode', 'itemDesc', 'unitOfMeasure', 'qtyOnHand', 'supplierId'] },
    { id: 'c1', name: 'Counts', run: '', runOf: '', columns: ['SKU', 'Description', 'Qty Counted', 'Bin'] },
    { id: 'p1', name: 'Suppliers', run: '', runOf: '', columns: ['id', 'name', 'leadTimeDays'] }
];
const SAMPLE = {
    s1: { sku: 'WOOF-033', gtin: '00012345600012', description: 'Kibble 10 kg', quantityOnHand: '54', uom: 'EA', status: 'ACTIVE' },
    s2: { sku: 'WOOF-033', gtin: '00012345600012', description: 'Kibble 10 kg', quantityOnHand: '52', uom: 'EA', status: 'ACTIVE' },
    i1: { itemCode: 'WOOF-033', itemDesc: 'Kibble 10kg', unitOfMeasure: 'each', qtyOnHand: '54', supplierId: 'S-118' },
    c1: { SKU: '0WOOF-033', Description: 'Kibble 10 kg', 'Qty Counted': '52', Bin: 'A-01-02' },
    p1: { id: 'S-118', name: 'Acme Pet Supply', leadTimeDays: '14' }
};
const STATE = {
    views: VIEWS.map(v => ({ id: v.id, name: v.name, run: v.run, runOf: v.runOf, columns: v.columns.map(name => ({ name, sample: SAMPLE[v.id][name] })) })),
    compare: { baseline: 's1', views: ['s1', 's2', 'i1', 'c1'] },
    joins: [
        { view: 's2', kind: 'compare', on: [{ left: { view: 's1', column: 'sku' }, right: { view: 's2', column: 'sku' } }] },
        { view: 'i1', kind: 'compare', on: [{ left: { view: 's1', column: 'sku' }, right: { view: 'i1', column: 'itemCode' } }] },
        { view: 'c1', kind: 'compare', on: [{ left: { view: 's1', column: 'sku' }, right: { view: 'c1', column: 'SKU' } }] },
        { view: 'p1', kind: 'left', on: [{ left: { view: 'i1', column: 'supplierId' }, right: { view: 'p1', column: 'id' } }] }
    ],
    keyColumns: [{ view: 'p1', column: 'id', sameView: 'i1', sameColumn: 'supplierId' }],
    columns: [{ view: 's1', column: 'sku' }],
    sampleRow: [],
    columnCells: []
};

const page = (state = STATE) => `<!doctype html><html><head>
<style>:root{--vscode-foreground:#d8dce1;--vscode-editor-background:#1e1f22;--vscode-panel-border:#3a3e44;--vscode-focusBorder:#4f9be0;--vscode-descriptionForeground:#969da6;
--vscode-charts-blue:#4f8fd8;--vscode-charts-green:#57b07a;--vscode-charts-purple:#a77ad6;--vscode-charts-orange:#d9894a;--vscode-charts-yellow:#c2a73f;--vscode-charts-red:#c06a9a;
--vscode-textLink-foreground:#4f9be0;--vscode-input-background:#2a2a2a;--vscode-editor-font-family:monospace}
${STYLES.map(read).join('\n')}
body{margin:0;padding:16px;background:#1e1f22;color:#d8dce1;font:13px sans-serif}</style>
${SCRIPTS.map(rel => `<script>${read(rel)}</script>`).join('\n')}</head><body>
<div id="queryColumns" class="dbmn-lanes query-cols"></div>
<script>
(() => {
  window.posted = [];
  const ui = { state: ${JSON.stringify(state)} };
  // The page's own helpers, as query-page.js has them
  function el(tagName, className, content) { const n = document.createElement(tagName); if (className) n.className = className; if (content !== undefined) n.textContent = content; return n; }
  function laneGroups() {
      const all = ui.state.views; const out = []; const seen = new Set();
      all.forEach(v => { const head = v.runOf ? all.find(x => x.id === v.runOf) || v : v; if (seen.has(head.id)) return; const group = [head, ...all.filter(x => x.runOf === head.id && x !== head)]; group.forEach(x => seen.add(x.id)); out.push(group); });
      return out;
  }
  function views() { return laneGroups().flat(); }
  function view(id) { return views().find(v => v.id === id); }
  function viewAt(id) { return views().findIndex(v => v.id === id); }
  function colour(id) { const g = laneGroups(); for (let li = 0; li < g.length; li++) { const ri = g[li].findIndex(v => v.id === id); if (ri >= 0) return 'dbmn-view-' + (li % 6) + ' dbmn-run-' + ri; } return ''; }
  function at(id, className) { return el('div', 'query-at dbmn-lane-run ' + colour(id) + (className ? ' ' + className : '')); }
  function line(className, cells, says, lead) {
      const row = el('div', 'dbmn-lanes-row query-line' + (className ? ' ' + className : ''));
      row.dataset.line = (className || 'line').split(' ')[0].replace(/^query-/, '');
      const start = el('div', 'dbmn-lanes-gutter query-lead'); start.dataset.gutter = '';
      (lead || []).forEach(n => { if (n) start.append(n); }); row.appendChild(start);
      if (cells && cells.__span) { const span = el('div', 'dbmn-lanes-span query-span'); span.append(cells.__span); row.appendChild(span); }
      else laneGroups().forEach((group, li) => {
          const lane = el('div', 'dbmn-lane dbmn-view-' + (li % 6) + ' dbmn-runs-' + group.length); lane.dataset.lane = String(li);
          group.forEach((v, ri) => { const cell = (cells && cells[v.id]) || at(v.id); cell.classList.add('dbmn-lane-run'); cell.dataset.run = String(ri); cell.dataset.view = v.id; lane.appendChild(cell); });
          row.appendChild(lane);
      });
      const end = el('div', 'dbmn-lanes-end query-says'); end.dataset.end = '';
      (says || []).forEach(n => { if (n) end.appendChild(n); }); row.appendChild(end);
      return row;
  }
  // The host, faked: what is picked comes back as the report's columns
  function post(m) {
      window.posted.push(m);
      if (m.type === 'query.setSelect') {
          // As the host works out Columns' cells: each value, amber where it differs from its column's first cell in slot order
          const samples = ${JSON.stringify(state.samples || SAMPLE)};
          const value = c => (samples[c.view] || {})[c.column] || '';
          const columnCells = m.select.map(c => {
              if (!c.group) return { value: value(c), differs: false };
              const mates = m.select.filter(x => x.group === c.group).sort((a, b) => viewAt(a.view) - viewAt(b.view));
              const differs = mates.length > 1 && value(c) !== value(mates[0]);
              // (the host says how a cell differs only by unseen characters: here, a stand-in for its rule, only trailing spaces)
              const hidden = differs && value(c).trimEnd() === value(mates[0]).trimEnd() ? 'differs only by a space at the end' : '';
              return Object.assign({ value: value(c), differs }, hidden ? { hidden } : {});
          });
          ui.state = Object.assign({}, ui.state, { columns: m.select, columnCells });
          setTimeout(() => step.render(), 0);
      }
  }
  DbmnLanes.apply(document.getElementById('queryColumns'), laneGroups().map(g => ({ runs: g.length })));
  const step = QueryColumns.create({
      el, at, line, views, view, viewAt, colour, post, setBusy: () => {}, count: n => String(n), CALC_VIEW: '',
      injectIcons: root => { if (window.Icons) window.Icons.injectIcons(root); },
      state: () => ui.state, openCalc: () => {}, pickFns: () => {}, ownFns: c => (c.chain ? { chain: c.chain } : c.fns && c.fns.length ? { fns: c.fns } : {})
  });
  step.render();
  window.columnsStep = step;
})();
</script></body></html>`;

const selects = p => p.evaluate(() => window.posted.filter(m => m.type === 'query.setSelect').map(m => m.select));
const rowNamed = (p, text) => p.locator('#queryColumns .dbmn-lanes-row', { has: p.locator('.dbmn-lanes-gutter', { hasText: text }) }).first();

test('the report: no heading, the Key first (its value in every view of the compare, blank where a view only shows), and "Nothing to compare yet"', async ({ page: p }) => {
    await p.setViewportSize({ width: 1500, height: 950 });
    await p.setContent(page());
    const rows = p.locator('#queryColumns .dbmn-lanes-row');
    // (no "In the report" over it, James 2026-11-22: it is plain what the report's columns are)
    await expect(p.locator('#queryColumns')).not.toContainText('In the report');
    const key = rows.nth(0);
    await expect(key.locator('.query-rep-what')).toHaveText('Key');
    await expect(key.locator('.dbmn-lanes-gutter')).toContainText('sku');
    expect(await key.locator('.dbmn-cell-value').allTextContents()).toEqual(['WOOF-033', 'WOOF-033', 'WOOF-033', '0WOOF-033']);
    await expect(key.locator('[data-view="p1"]')).toHaveClass(/is-blank/);
    // (the view that only shows is joined on its own key: a Key line of its own, under the two views it links)
    const shows = rows.nth(1);
    await expect(shows.locator('.query-rep-what')).toHaveText('Key');
    await expect(shows.locator('.dbmn-lanes-gutter')).toContainText('supplierId');
    expect(await shows.locator('.dbmn-cell-value').allTextContents()).toEqual(['S-118', 'S-118']);
    // (a few words; the how-to on hover)
    await expect(rows.nth(2).locator('.query-rep-none')).toHaveText('Nothing to compare yet');
    await expect(rows.nth(2).locator('.query-rep-none')).toHaveAttribute('title', 'Click a cell below to show it, or the Compare icon beside a row’s name to compare the row.');
});

test('not used: + fx on a bold line, "Not used" just under it at the left; never a key column; a cell per view, blank where a view has none', async ({ page: p }) => {
    await p.setContent(page());
    const free = p.locator('#queryColumns .query-free-row');
    // (James, 2026-11-22: + fx close to the line, "Not used" very close under it)
    const rows = p.locator('#queryColumns > .dbmn-lanes-row');
    const lines = await rows.evaluateAll(rs => rs.map(r => r.dataset.line));
    expect(lines.indexOf('unused-line')).toBe(lines.indexOf('rep-rule') + 1);
    await expect(p.locator('#queryColumns .query-rep-rule #queryCalcBtn')).toHaveText('+ fx');
    await expect(p.locator('#queryColumns .query-unused-line .query-unused-title')).toHaveText('Not used');
    const [rule, title] = await Promise.all([p.locator('#queryColumns .query-rep-rule .dbmn-lanes-rule').boundingBox(), p.locator('#queryColumns .query-unused-title').boundingBox()]);
    expect(title.y - rule.y).toBeLessThan(30);
    expect(await p.locator('#queryColumns .query-unused-title').count()).toBe(1);
    const names = await free.locator('.query-rep-label').allTextContents();
    for (const key of ['sku', 'itemCode', 'SKU', 'id', 'supplierId']) expect(names).not.toContain(key);
    expect(names).toContain('gtin');
    const gtin = rowNamed(p, 'gtin');
    await expect(gtin.locator('[data-view="i1"]')).toHaveClass(/is-blank/);
    expect(await gtin.locator('button.dbmn-cell .dbmn-cell-value').allTextContents()).toEqual(['00012345600012', '00012345600012']);
});

test('the Compare icon: only beside a row with two or more free cells, one of them in the compare', async ({ page: p }) => {
    await p.setContent(page());
    await expect(rowNamed(p, 'gtin').locator('.query-free-compare')).toHaveCount(1);          // BL and C1
    await expect(rowNamed(p, 'Bin').locator('.query-free-compare')).toHaveCount(0);           // Counts alone
    await expect(rowNamed(p, 'leadTimeDays').locator('.query-free-compare')).toHaveCount(0);  // Suppliers alone, not in the compare
    // One colour, whatever the row
    const colours = await p.locator('#queryColumns .query-free-compare').evaluateAll(bs => [...new Set(bs.map(b => getComputedStyle(b).color))]);
    expect(colours).toHaveLength(1);
});

test('a run\'s cell below, clicked, is shown as "column (C1)"; the key stays first in what is sent; the new row is lit', async ({ page: p }) => {
    await p.setContent(page());
    await rowNamed(p, 'gtin').locator('[data-view="s2"]').click();
    await expect.poll(() => selects(p).then(s => s.length)).toBe(1);
    const [select] = await selects(p);
    expect(select[0]).toEqual({ view: 's1', column: 'sku' });
    expect(select[1]).toEqual({ view: 's2', column: 'gtin', group: 'gtin (C1)' });
    const shown = p.locator('#queryColumns .query-rep-row:not(.query-rep-key)');
    await expect(shown).toHaveCount(1);
    await expect(shown.locator('.query-rep-name')).toHaveValue('gtin (C1)');
    await expect(shown).toHaveClass(/is-new/);
    // BL's gtin is still free below; C1's is not
    await expect(rowNamed(p, 'gtin').locator('[data-view="s2"]')).toHaveClass(/is-blank/);
});

test('+ in an empty place: only in a lane that can take part, listing that view\'s columns but the key and those in the row, under its name', async ({ page: p }) => {
    await p.setContent(page());
    await rowNamed(p, 'description').locator('[data-view="s1"]').click();
    const row = p.locator('#queryColumns .query-rep-row:not(.query-rep-key)').first();
    await expect(row).toBeVisible();
    await expect(row.locator('[data-view="p1"]')).toHaveClass(/is-blank/);   // Suppliers: to show, not in the compare
    await expect(row.locator('button.is-add[data-view="i1"]')).toHaveCount(1);
    await row.locator('button.is-add[data-view="i1"]').click();
    const menu = p.locator('.dbmn-context-menu, [role="menu"]').last();
    await expect(menu).toContainText('Items’ columns');
    await expect(menu).toContainText('itemDesc');
    await expect(menu).not.toContainText('itemCode');      // the key
    await expect(menu).not.toContainText('supplierId');    // Suppliers' join key
    await menu.getByText('itemDesc', { exact: true }).click();
    await expect.poll(() => selects(p).then(s => s.length)).toBe(2);
    const select = (await selects(p))[1];
    expect(select.filter(c => c.group === 'description').map(c => c.view + '.' + c.column)).toEqual(['s1.description', 'i1.itemDesc']);
    await expect(p.locator('#queryColumns .query-rep-row.is-compared')).toHaveClass(/is-new/);
});

test('every line on the same tracks: each view\'s cells under the same edges on every row, at 1100 and 1500px; screenshots beside the mock-up', async ({ page: p }) => {
    const out = join(ROOT, '..', 'audits', 'query-2026-11-21', 'round-columns');
    mkdirSync(out, { recursive: true });
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    for (const width of [1100, 1500]) {
        await p.setViewportSize({ width, height: 950 });
        await p.setContent(page());
        expect(errors).toEqual([]);
        await rowNamed(p, 'quantityOnHand').locator('.query-free-compare').click();
        await expect(p.locator('#queryColumns .query-rep-row.is-compared')).toHaveCount(1);
        const edges = await p.evaluate(() => [...document.querySelectorAll('#queryColumns .dbmn-lanes-row')]
            .filter(r => r.querySelector('.dbmn-lane'))
            .map(r => [...r.querySelectorAll('.dbmn-lane-run')].map(c => Math.round(c.getBoundingClientRect().left))));
        edges.forEach(e => e.forEach((x, i) => expect(Math.abs(x - edges[0][i])).toBeLessThanOrEqual(1)));
        await p.waitForTimeout(1300);   // (the lit row fades)
        await p.screenshot({ path: join(out, `columns-mixed-${width}.png`), fullPage: true });
    }
});

test('a compared row: a cell that differs from the first cell in slot order is amber (the host\'s flag), the first and the same ones are not', async ({ page: p }) => {
    await p.setContent(page());
    await rowNamed(p, 'quantityOnHand').locator('.query-free-compare').click();
    const row = p.locator('#queryColumns .query-rep-row.is-compared');
    await expect(row).toHaveCount(1);
    await expect(row.locator('[data-view="s2"]')).toHaveClass(/is-diff/);       // C1's 52 against BL's 54
    await expect(row.locator('[data-view="s1"]')).not.toHaveClass(/is-diff/);
    const colours = await row.evaluate(r => ['s1', 's2'].map(v => getComputedStyle(r.querySelector(`[data-view="${v}"] .dbmn-cell-value`)).color));
    expect(colours[1]).not.toBe(colours[0]);
});

test('a compared cell that differs only by a space you can\'t see: marked as Results marks it, and its hover says why; a real difference stays plain', async ({ page: p }) => {
    // (James, 2026-11-23, kennel demo: kennelB's "Biscuit " was amber with no clue why; "YES!" to marking it)
    const samples = { ...SAMPLE, s2: { ...SAMPLE.s2, description: 'Kibble 10 kg ' } };
    const state = { ...STATE, samples, views: STATE.views.map(v => (v.id === 's2' ? { ...v, columns: v.columns.map(c => (c.name === 'description' ? { ...c, sample: 'Kibble 10 kg ' } : c)) } : v)) };
    await p.setContent(page(state));
    // (the marks' script and look, as the Query page loads them)
    await p.addScriptTag({ content: read('shared/dbmn-table.js') });
    await p.addStyleTag({ content: read('shared/dbmn-table.css') });
    await rowNamed(p, 'description').locator('.query-free-compare').click();
    const cell = p.locator('#queryColumns .query-rep-row.is-compared [data-view="s2"]');
    await expect(cell).toHaveClass(/is-diff/);
    await expect(cell).toHaveAttribute('title', /Stock · description: differs only by a space at the end\./);
    // (every space marked, as Results' ¶ marks them: the two between the words and the one at the end)
    await expect(cell.locator('.dbmn-cell-value .dbmn-sc')).toHaveCount(3);
    await cell.screenshot({ path: join(ROOT, '.dev-local', 'query-columns-hidden-cell.png') });
    await expect(cell.locator('.dbmn-cell-value')).toContainText('Kibble 10 kg');
    // (BL's own cell, and a real difference (C1's 52 against 54): no marks)
    await expect(p.locator('#queryColumns .query-rep-row.is-compared [data-view="s1"] .dbmn-sc')).toHaveCount(0);
    await rowNamed(p, 'quantityOnHand').locator('.query-free-compare').click();
    const qty = p.locator('#queryColumns .query-rep-row.is-compared').filter({ hasText: '52' }).locator('[data-view="s2"]');
    await expect(qty.locator('.dbmn-sc')).toHaveCount(0);
    await expect(qty).toHaveAttribute('title', /quantityOnHand: 52\./);
});

test('one view, no join, no key: every column taken out leaves the step empty, sends nothing (never "every column"), and says it is empty; a column put back ends it', async ({ page: p }) => {
    const one = {
        views: [{ id: 's1', name: 'Stock', run: '', runOf: '', columns: [{ name: 'sku', sample: 'WOOF-033' }, { name: 'gtin', sample: '00012345600012' }] }],
        compare: null, joins: [], keyColumns: [], columns: [{ view: 's1', column: 'sku' }], sampleRow: [], columnCells: []
    };
    await p.setContent(page(one));
    expect(await p.evaluate(() => window.columnsStep.isEmpty())).toBe(false);
    await p.locator('#queryColumns .query-rep-row').first().locator('.dbmn-cell').first().click({ button: 'right' });
    await p.locator('.dbmn-context-menu').getByText('Take it out of the report').click();
    await expect(p.locator('#queryColumns .query-rep-none')).toHaveText('Nothing here yet');
    expect(await selects(p)).toEqual([]);
    expect(await p.evaluate(() => window.columnsStep.isEmpty())).toBe(true);
    // Both columns are free below; putting one back sends it alone
    await rowNamed(p, 'gtin').locator('[data-view="s1"]').click();
    await expect.poll(() => selects(p)).toEqual([[{ view: 's1', column: 'gtin' }]]);
    await expect.poll(() => p.evaluate(() => window.columnsStep.isEmpty())).toBe(false);
});

test('the Key is a line for each pair the views are matched on (James, 2026-12-16): three views on two keys show both, each under the views it links', async ({ page: p }) => {
    const views = [
        { id: 'a', name: 'Assignments', columns: [['LocationId', 'SSIE000001'], ['ItemId', 'A1046985'], ['Qty', '500']] },
        { id: 'b', name: 'Locations', columns: [['LocationId', 'SSIE000001'], ['LocationTypeId', 'STORAGE']] },
        { id: 'c', name: 'Migration', columns: [['SKU', 'A1046985'], ['WAREHOUSE', '880']] }
    ];
    await p.setContent(page({
        views: views.map(v => ({ id: v.id, name: v.name, run: '', runOf: '', columns: v.columns.map(([name, sample]) => ({ name, sample })) })),
        joins: [
            { view: 'b', kind: 'left', on: [{ left: { view: 'a', column: 'LocationId' }, right: { view: 'b', column: 'LocationId' } }] },
            { view: 'c', kind: 'left', on: [{ left: { view: 'a', column: 'ItemId' }, right: { view: 'c', column: 'SKU' } }] }
        ],
        keyColumns: [{ view: 'b', column: 'LocationId', sameView: 'a', sameColumn: 'LocationId' }, { view: 'c', column: 'SKU', sameView: 'a', sameColumn: 'ItemId' }],
        columns: [{ view: 'a', column: 'Qty' }],
        sampleRow: [],
        columnCells: []
    }));
    const keys = p.locator('#queryColumns .query-rep-key');
    await expect(keys).toHaveCount(2);
    await expect(keys.nth(0).locator('.query-rep-label')).toHaveText('LocationId');
    await expect(keys.nth(0).locator('[data-view="a"]')).toHaveText('SSIE000001');
    await expect(keys.nth(0).locator('[data-view="b"]')).toHaveText('SSIE000001');
    await expect(keys.nth(0).locator('[data-view="c"]')).toHaveClass(/is-blank/);
    await expect(keys.nth(1).locator('.query-rep-label')).toHaveText('ItemId');
    await expect(keys.nth(1).locator('[data-view="a"]')).toHaveText('A1046985');
    await expect(keys.nth(1).locator('[data-view="b"]')).toHaveClass(/is-blank/);
    await expect(keys.nth(1).locator('[data-view="c"]')).toHaveText('A1046985');
});

/**
 * Drag and drop on Columns (James, 2026-12-17: "I should be able to just drag columns up and include them in the
 * results… when I drag a column that's already in the results, show a drag here to remove… just at the top of not
 * used"). The drags are the page's own events, sent by hand: `where` is the half of the target the pointer is over.
 */
const dragRow = (p, from, to, where = 'after') => p.evaluate(async ([from, to, where]) => {
    const row = text => Array.from(document.querySelectorAll('#queryColumns > .dbmn-lanes-row')).find(r => (r.dataset.line === text) || Array.from(r.querySelectorAll('.dbmn-lanes-gutter .query-rep-label, .dbmn-lanes-gutter .query-rep-name')).some(n => (n.value || n.textContent) === text));
    // The step drawn after the last change, and every line at rest: a row is aimed at where it is, not at a place it
    // is still sliding through (the page reads where rows are laid out; a pointer aimed mid-slide would miss)
    for (let i = 0; i < 100; i++) {
        const lines = Array.from(document.querySelectorAll('#queryColumns > .dbmn-lanes-row'));
        if (row(from) && row(to) && lines.every(x => !x.style.transform && !x.style.transition)) break;
        await new Promise(r => setTimeout(r, 30));
    }
    const a = row(from), b = row(to);
    const data = new DataTransfer();
    const fire = (el, type, y) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data, clientX: 10, clientY: y }));
    fire(a, 'dragstart', 0);
    await new Promise(r => setTimeout(r, 30));
    const rect = b.getBoundingClientRect();
    const y = where === 'before' ? rect.top + 2 : rect.bottom - 2;
    const taken = !fire(b, 'dragover', y);
    const shown = getComputedStyle(document.querySelector('#queryColumns .query-remove-here')).display !== 'none';
    // The one line that says where it will land, and the rows that have made room (their shift, by name)
    const line = document.querySelectorAll('#queryColumns > .query-drop-line').length;
    const moved = Array.from(document.querySelectorAll('#queryColumns > .query-rep-row:not(.query-rep-key)')).filter(r => r.style.transform).map(r => r.querySelector('.query-rep-name').value);
    if (taken) fire(b, 'drop', y);
    fire(a, 'dragend', y);
    return { taken, shown, line, moved, left: document.querySelectorAll('#queryColumns > .query-drop-line').length };
}, [from, to, where]);
const names = p => p.locator('#queryColumns .query-rep-row:not(.query-rep-key) .query-rep-name').evaluateAll(ns => ns.map(n => n.value));

test('a row of "Not used" dragged up: onto the line under the report it goes last, onto a row it goes beside it; a row with a Compare icon comes up compared', async ({ page: p }) => {
    await p.setContent(page());
    // gtin is free in BL and C1, both in the compare: one compared column
    expect((await dragRow(p, 'gtin', 'rep-rule')).taken).toBe(true);
    await expect.poll(() => selects(p).then(s => s.length)).toBe(1);
    expect((await selects(p))[0]).toEqual([{ view: 's1', column: 'sku' }, { view: 's1', column: 'gtin', group: 'gtin' }, { view: 's2', column: 'gtin', group: 'gtin' }]);
    await expect.poll(() => names(p)).toEqual(['gtin']);
    // Bin is free in one view only: shown, above gtin when dropped on its top half
    // (one line shows where it will land; gtin has moved down to make room; the line is gone once the drag is over)
    expect(await dragRow(p, 'Bin', 'gtin', 'before')).toMatchObject({ taken: true, line: 1, moved: ['gtin'], left: 0 });
    await expect.poll(() => names(p)).toEqual(['Bin', 'gtin']);
    expect((await selects(p)).pop().map(c => c.column)).toEqual(['sku', 'Bin', 'gtin', 'gtin']);
    // No "Drag here to remove" while a row of "Not used" is dragged
    expect((await dragRow(p, 'uom', 'gtin')).shown).toBe(false);
    await expect.poll(() => names(p)).toEqual(['Bin', 'gtin', 'uom']);
});

test('a column of the report dragged: "Drag here to remove" shows beside "Not used", and dropped there, or on a line under it, it is out of the report', async ({ page: p }) => {
    await p.setContent(page());
    await dragRow(p, 'gtin', 'rep-rule');
    await dragRow(p, 'Bin', 'rep-rule');
    await expect.poll(() => names(p)).toEqual(['gtin', 'Bin']);
    await expect(p.locator('#queryColumns .query-remove-here')).toBeHidden();
    await expect(p.locator('#queryColumns .query-remove-here')).toHaveText('Drag here to remove');
    const first = await dragRow(p, 'gtin', 'unused-line');
    // (over "Not used": no landing line, and no row makes room)
    expect(first).toEqual({ taken: true, shown: true, line: 0, moved: [], left: 0 });
    await expect.poll(() => names(p)).toEqual(['Bin']);
    // (gone from sight again once the drag is over; and a row of "Not used" takes the drop too)
    await expect(p.locator('#queryColumns .query-remove-here')).toBeHidden();
    expect((await dragRow(p, 'Bin', 'uom')).taken).toBe(true);
    await expect.poll(() => names(p)).toEqual([]);
    expect((await selects(p)).pop()).toEqual([{ view: 's1', column: 'sku' }]);
});

test('a row let go by hand lands where it was shown: no rise from "Not used", no light, nothing sliding', async ({ page: p }) => {
    await p.setContent(page());
    await dragRow(p, 'gtin', 'rep-rule');
    await expect.poll(() => names(p)).toEqual(['gtin']);
    const landed = await p.evaluate(() => Array.from(document.querySelectorAll('#queryColumns > .dbmn-lanes-row'))
        .filter(r => r.classList.contains('is-new') || r.classList.contains('is-rising') || r.style.transform || r.style.transition).length);
    expect(landed).toBe(0);
    // (and moved by hand within the report: the same)
    await dragRow(p, 'Bin', 'gtin', 'before');
    await expect.poll(() => names(p)).toEqual(['Bin', 'gtin']);
    expect(await p.evaluate(() => Array.from(document.querySelectorAll('#queryColumns > .dbmn-lanes-row')).filter(r => r.classList.contains('is-new') || r.style.transform).length)).toBe(0);
});

test('the list scrolled down: a column still lands under the pointer, not that far above it', async ({ page: p }) => {
    await p.setContent(page());
    await dragRow(p, 'gtin', 'rep-rule');
    await dragRow(p, 'Bin', 'rep-rule');
    await dragRow(p, 'uom', 'rep-rule');
    await expect.poll(() => names(p)).toEqual(['gtin', 'Bin', 'uom']);
    // A short box, scrolled so the report's last column is at its foot
    await p.addStyleTag({ content: '#queryColumns { height: 120px; flex: none; }' });
    const scrolled = await p.evaluate(() => {
        const box = document.querySelector('#queryColumns');
        const rows = Array.from(box.querySelectorAll(':scope > .query-rep-row:not(.query-rep-key)'));
        rows[rows.length - 1].scrollIntoView({ block: 'end' });
        return box.scrollTop;
    });
    expect(scrolled).toBeGreaterThan(40);
    // gtin carried under uom: it goes last
    expect((await dragRow(p, 'gtin', 'uom')).taken).toBe(true);
    await expect.poll(() => names(p)).toEqual(['Bin', 'uom', 'gtin']);
});

test('a column of the report carried to another place: the rows between make room as it goes, one line marks the place, and let go it is there', async ({ page: p }) => {
    await p.setContent(page());
    await dragRow(p, 'gtin', 'rep-rule');
    await dragRow(p, 'Bin', 'rep-rule');
    await dragRow(p, 'uom', 'rep-rule');
    await expect.poll(() => names(p)).toEqual(['gtin', 'Bin', 'uom']);
    // uom carried above gtin: gtin and Bin move down a row, uom itself moves up into the place
    const up = await dragRow(p, 'uom', 'gtin', 'before');
    expect(up).toMatchObject({ taken: true, line: 1, left: 0 });
    expect(up.moved.sort()).toEqual(['Bin', 'gtin', 'uom']);
    await expect.poll(() => names(p)).toEqual(['uom', 'gtin', 'Bin']);
    // Let go where it already is: nothing is sent
    const sent = (await selects(p)).length;
    await dragRow(p, 'uom', 'uom', 'before');
    expect((await selects(p)).length).toBe(sent);
});
