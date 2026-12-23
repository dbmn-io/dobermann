/**
 * <dbmn-table> scrolled: the rows are there before the view reaches them (issue #25: the Console's Completed tab
 * showed an empty table for up to a second after a scroll, 10,900 rows × 17 columns). A browser scrolls first and
 * tells the page after, so what counts is what is already drawn when the view moves: checked here in the same task
 * as the scroll, before the table has heard of it.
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

const ROWS = 10000, COLUMNS = 17, VIEW = 800;

/** A 10,000-row, 17-column table in a box 800px high. `paged`: its rows stay with the screen (`source`), answered a moment later. */
const tablePage = (paged = false) => `<!doctype html><html><head>
<style>:root{--vscode-foreground:#ccc;--vscode-editor-background:#1e1e1e;--vscode-panel-border:#444;--vscode-input-background:#2a2a2a}
${STYLES.map(read).join('\n')}
body{margin:0;padding:16px;background:#1e1e1e;color:#ccc;font:13px sans-serif}
#box{width:1400px;height:${VIEW}px;display:flex;flex-direction:column}
#t{flex:1;min-height:0;display:flex;flex-direction:column}
#t .dbmn-table-scroll{flex:1;min-height:0;max-height:none;margin:0}</style>
${SCRIPTS.map(rel => `<script>${read(rel)}</script>`).join('\n')}</head><body>
<div id="box"><dbmn-table id="t" label="Results"></dbmn-table></div>
<script>
  const t = document.getElementById('t');
  const ids = Array.from({ length: ${COLUMNS} }, (_, k) => 'c' + k);
  const rowAt = i => Object.fromEntries(ids.map((id, k) => [id, k === 0 ? 'row-' + i : 'value ' + i + '.' + k]));
  t.columns = ids.map(id => ({ id, name: id }));
  window.asked = [];
  /** The page's answers come "30 ms later": on the real clock, or (window.manual) on a clock the test moves with
      advance(), so a run of notches 40 ms apart costs no real time (2026-12-23: 100 round trips took 6 s). */
  window.manual = false; window.now = 0; window.queue = [];
  window.later = (fn, ms) => window.manual ? window.queue.push({ at: window.now + ms, fn }) : setTimeout(fn, ms);
  window.advance = async ms => {
    window.now += ms;
    const due = window.queue.filter(q => q.at <= window.now); window.queue = window.queue.filter(q => q.at > window.now);
    due.forEach(q => q.fn());
    await new Promise(r => setTimeout(r, 0));   // (the answers' promises settle, and the table draws them)
  };
  /** Notches on the test's clock: each moves the view, looks before the table hears of it, lets it hear, then waits. */
  window.pagedSteps = async (moves, wait) => {
    window.manual = true;
    const box = t.querySelector('.dbmn-table-scroll'), out = [];
    for (const by of moves) {
      box.scrollTop += by;
      out.push(window.look());
      box.dispatchEvent(new Event('scroll'));
      await window.advance(wait);
    }
    return out;
  };
  if (${paged}) {
    t.rowKey = row => row.c0;
    t.source = { total: ${ROWS}, page: (start, count) => { window.asked.push(start); return new Promise(done => window.later(() => done(Array.from({ length: Math.min(count, ${ROWS} - start) }, (_, i) => rowAt(start + i))), 30)); } };
  }
  else t.rows = Array.from({ length: ${ROWS} }, (_, i) => rowAt(i));

  /** Scrolls by a distance, and says at once (before the table hears of it) how the rows drawn sit against the view. */
  window.scrollAndLook = by => {
    const box = t.querySelector('.dbmn-table-scroll');
    box.scrollTop += by;
    return window.look();
  };
  window.look = () => {
    const box = t.querySelector('.dbmn-table-scroll');
    const rows = t.querySelectorAll('.dbmn-table-body tr');
    const view = box.getBoundingClientRect();
    // (the headings stay in view as the rows scroll: the rows show from under the last heading cell)
    const head = t.querySelector('thead tr:last-child th').getBoundingClientRect();
    const first = rows[0].getBoundingClientRect(), last = rows[rows.length - 1].getBoundingClientRect();
    const waiting = Array.from(rows).filter(tr => tr.classList.contains('dbmn-table-waiting')).map(tr => tr.getBoundingClientRect()).filter(r => r.bottom > head.bottom && r.top < view.top + box.clientHeight).length;
    return { top: box.scrollTop, view: box.clientHeight, drawn: rows.length, above: head.bottom - first.top, below: last.bottom - (view.top + box.clientHeight), waiting,
        atStart: box.scrollTop <= 0, atEnd: box.scrollTop >= box.scrollHeight - box.clientHeight - 1 };
  };
  /** The rows drawn are the rows of their places, in order, and under the spacer for the rows above them. */
  window.inOrder = () => {
    const rows = Array.from(t.querySelectorAll('.dbmn-table-body tr'));
    const first = Number(rows[0].cells[0].textContent.replace('row-', ''));
    const wrong = rows.findIndex((tr, i) => tr.cells[0].textContent !== 'row-' + (first + i));
    const spacer = t.querySelector('tbody.dbmn-table-spacer').querySelector('td');   // (the first one: the rows above)
    return { first, wrong, above: spacer ? parseFloat(spacer.style.height) : 0, rowHeight: rows[0].getBoundingClientRect().height, even: first % 2 === 0 };
  };
  /** How many rows the table builds, counted from now. */
  window.countBuilt = () => { window.built = 0; if (!t.__counted) { const row = t._row.bind(t); t._row = r => { window.built++; return row(r); }; t.__counted = true; } };
  /** A run of scrolls in one go (2026-12-23: one round trip and two frames a step took 3 to 10 s a test). Each step:
      the view moves, the rows are looked at before the table hears of it, then the table hears of it (the same
      handler the browser's scroll event calls), and the rows are looked at again. */
  window.scrollSteps = (moves, opts = {}) => {
    const box = t.querySelector('.dbmn-table-scroll');
    return moves.map(by => {
      if (opts.built) window.built = 0;
      box.scrollTop += by;
      const before = window.look();
      box.dispatchEvent(new Event('scroll'));
      const step = { by, before };
      if (opts.after) { step.after = window.look(); step.order = window.inOrder(); }
      if (opts.built) step.built = window.built;
      if (opts.marked) step.marked = Array.from(t.querySelectorAll('.dbmn-table-body tr')).some(r => r.__mark === true);
      return step;
    });
  };
</script></body></html>`;

const settled = page => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));

test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 1500, height: 900 }); });

test('a wheel scroll down the table always lands on rows already drawn', async ({ page }) => {
    await page.setContent(tablePage());
    await expect(page.locator('#t .dbmn-table-body tr').first()).toBeVisible();
    for (const { before: seen } of await page.evaluate(() => window.scrollSteps(Array(120).fill(120)))) {
        expect(seen.above, `rows above the view at ${seen.top}px`).toBeGreaterThanOrEqual(0);
        expect(seen.below, `rows below the view at ${seen.top}px`).toBeGreaterThanOrEqual(0);
    }
});

test('a fast scroll (more than a screenful at a time) still lands on rows already drawn, down and back up', async ({ page }) => {
    await page.setContent(tablePage());
    await expect(page.locator('#t .dbmn-table-body tr').first()).toBeVisible();
    // (turning round, a screenful is drawn behind: the first notch back is an ordinary one, then fast again)
    const moves = [...Array(40).fill(1000), -120, ...Array(40).fill(-1000)];
    for (const { by, before: seen } of await page.evaluate(m => window.scrollSteps(m), moves)) {
        if (!seen.atStart) expect(seen.above, `rows above the view at ${seen.top}px (by ${by})`).toBeGreaterThanOrEqual(0);
        if (!seen.atEnd) expect(seen.below, `rows below the view at ${seen.top}px (by ${by})`).toBeGreaterThanOrEqual(0);
    }
});

test('the table under test is the size the bug was seen at: a view about 800px high', async ({ page }) => {
    await page.setContent(tablePage());
    await expect(page.locator('#t .dbmn-table-body tr').first()).toBeVisible();
    const seen = await page.evaluate(() => window.look());
    expect(seen.view).toBeGreaterThan(VIEW - 60);
    expect(seen.view).toBeLessThanOrEqual(VIEW);
});

test('at rest there is at least a screenful of rows drawn below the view, and never thousands of rows', async ({ page }) => {
    await page.setContent(tablePage());
    await expect(page.locator('#t .dbmn-table-body tr').first()).toBeVisible();
    await page.evaluate(() => window.scrollAndLook(5000));
    await settled(page);
    await page.evaluate(() => window.scrollAndLook(120));
    await settled(page);
    const seen = await page.evaluate(() => window.look());
    expect(seen.below).toBeGreaterThanOrEqual(VIEW);
    expect(seen.above).toBeGreaterThanOrEqual(VIEW / 2);
    // (bounded: the view, 3000px ahead and a screenful behind, at about 22px a row)
    expect(seen.drawn).toBeLessThan(320);
});

test('a scrollbar drag to the far end draws the last rows, without drawing thousands on the way', async ({ page }) => {
    await page.setContent(tablePage());
    await expect(page.locator('#t .dbmn-table-body tr').first()).toBeVisible();
    await page.evaluate(() => { document.querySelector('#t .dbmn-table-scroll').scrollTop = 1e9; });
    await settled(page);
    const seen = await page.evaluate(() => window.look());
    expect(seen.atEnd).toBe(true);
    expect(seen.below).toBeGreaterThanOrEqual(0);
    expect(seen.above).toBeGreaterThanOrEqual(0);
    expect(seen.drawn).toBeLessThan(320);
    await expect(page.locator('#t .dbmn-table-body tr').last()).toContainText(`row-${ROWS - 1}`);
});

test('rows that stay with the screen: the page ahead is asked for before the view reaches it', async ({ page }) => {
    await page.setContent(tablePage(true));
    await expect(page.locator('#t .dbmn-table-body tr').first()).toContainText('row-0');
    // Scrolled a wheel notch at a time, each answered in 30ms: no row in view is ever still on its way
    for (const seen of await page.evaluate(() => window.pagedSteps(Array(100).fill(120), 40))) {
        expect(seen.below, `rows below the view at ${seen.top}px`).toBeGreaterThanOrEqual(0);
        expect(seen.waiting, `rows in view still on their way at ${seen.top}px`).toBe(0);
    }
    // (and only the pages near the view were asked for: 100 notches is 12,000px, about 550 rows, so a handful of 200-row pages)
    const asked = await page.evaluate(() => window.asked.length);
    expect(asked).toBeLessThanOrEqual(8);
});

/* A live list that grew (`setRows(rows, { kept: true })`): the rows on screen are not drawn again. */

const marked = page => page.evaluate(() => {
    const tr = Array.from(document.querySelectorAll('#t .dbmn-table-body tr')).find(r => r.getBoundingClientRect().top > 200);
    tr.__mark = true;
    return tr.cells[0].textContent;
});
const stillMarked = page => page.evaluate(() => Array.from(document.querySelectorAll('#t .dbmn-table-body tr')).some(r => r.__mark === true));
const scrollHeight = page => page.evaluate(() => document.querySelector('#t .dbmn-table-scroll').scrollHeight);

test('more rows added to a live list: the rows on screen stay as drawn, and the table grows under them', async ({ page }) => {
    await page.setContent(tablePage());
    await expect(page.locator('#t .dbmn-table-body tr').first()).toBeVisible();
    await page.evaluate(() => window.scrollAndLook(40000));
    await settled(page);
    const text = await marked(page);
    const before = await page.evaluate(() => window.look());
    const tall = await scrollHeight(page);
    await page.evaluate(() => { const rows = t.rows.slice(); for (let i = 0; i < 500; i++) rows.push(rowAt(10000 + i)); t.setRows(rows, { kept: true }); });
    expect(await stillMarked(page), `the row drawn (${text}) is the same one`).toBe(true);
    const after = await page.evaluate(() => window.look());
    expect(after.top).toBe(before.top);
    expect(after.above).toBe(before.above);
    expect(await scrollHeight(page)).toBeGreaterThan(tall + 500 * 15);
    await expect(page.locator('#t .dbmn-table-count')).toHaveText('10,500 rows');
    // ...and the new rows are there to scroll to
    await page.evaluate(() => { document.querySelector('#t .dbmn-table-scroll').scrollTop = 1e9; });
    await settled(page);
    await expect(page.locator('#t .dbmn-table-body tr').last()).toContainText('row-10499');
});

test('kept, but a row on screen is another row now: that row is drawn again in its place, the others stay', async ({ page }) => {
    // (2026-12-09: a running batch's Requests tab drew its whole screenful again for the one request on it that finished)
    await page.setContent(tablePage());
    await expect(page.locator('#t .dbmn-table-body tr').first()).toBeVisible();
    await page.evaluate(() => window.scrollAndLook(40000));
    await settled(page);
    const drawn = await page.evaluate(() => { const trs = Array.from(document.querySelectorAll('#t .dbmn-table-body tr')); trs.forEach(tr => { tr.__mark = true; }); return trs.length; });
    const at = await page.evaluate(() => Math.floor(document.querySelector('#t .dbmn-table-scroll').scrollTop / t._rowH) + 5);
    const before = await page.evaluate(() => window.look());
    await page.evaluate(i => { const rows = t.rows.slice(); rows[i] = Object.assign({}, rows[i], { c0: 'changed-row' }); t.setRows(rows, { kept: true }); }, at);
    const seen = await page.evaluate(() => {
        const trs = Array.from(document.querySelectorAll('#t .dbmn-table-body tr'));
        const fresh = trs.filter(tr => tr.__mark !== true);
        return { drawn: trs.length, fresh: fresh.map(tr => tr.cells[0].textContent), placed: trs.findIndex(tr => tr.__mark !== true) };
    });
    expect(seen.fresh, 'only the changed row is a new element').toEqual(['changed-row']);
    expect(seen.drawn, 'the same number of rows drawn').toBe(drawn);
    expect(await page.evaluate(() => window.look().above)).toBe(before.above);
    await expect(page.locator('#t .dbmn-table-body')).toContainText('changed-row');
});

test('kept, and the row height is not what the rows on screen were drawn at: drawn whole, the spacers from the new height', async ({ page }) => {
    await page.setContent(tablePage());
    await expect(page.locator('#t .dbmn-table-body tr').first()).toBeVisible();
    await page.evaluate(() => window.scrollAndLook(40000));
    await settled(page);
    // A patch in place: the space above the rows drawn is their first place × the row height
    await page.evaluate(() => { const rows = t.rows.slice(); const i = t._drawnAt.start + 3; rows[i] = Object.assign({}, rows[i], { c0: 'patched' }); t.setRows(rows, { kept: true }); });
    const patched = await page.evaluate(() => ({ above: t._above.getBoundingClientRect().height, want: t._drawnAt.start * t._rowH }));
    expect(Math.abs(patched.above - patched.want)).toBeLessThanOrEqual(1);
    // The row height measured again (as when the first rows' cells grow): nothing kept, every row drawn, spacers from the new height
    await page.evaluate(() => { document.querySelectorAll('#t .dbmn-table-body tr').forEach(tr => { tr.__mark = true; }); t._rowH = t._rowH + 8; });
    await page.evaluate(() => { const rows = t.rows.slice(); const i = t._drawnAt.start + 3; rows[i] = Object.assign({}, rows[i], { c0: 'patched again' }); t.setRows(rows, { kept: true }); });
    const whole = await page.evaluate(() => ({
        kept: Array.from(document.querySelectorAll('#t .dbmn-table-body tr')).some(tr => tr.__mark === true),
        above: t._above.getBoundingClientRect().height, want: t._drawnAt.start * t._rowH, rowH: t._drawnAt.rowH === t._rowH
    }));
    expect(whole.kept, 'every row drawn again').toBe(false);
    expect(whole.rowH).toBe(true);
    expect(Math.abs(whole.above - whole.want)).toBeLessThanOrEqual(1);
});

test('kept, at the end of the list: the new rows are drawn (there was nothing below to scroll into)', async ({ page }) => {
    await page.setContent(tablePage());
    await expect(page.locator('#t .dbmn-table-body tr').first()).toBeVisible();
    await page.evaluate(() => { document.querySelector('#t .dbmn-table-scroll').scrollTop = 1e9; });
    await settled(page);
    await page.evaluate(() => { const rows = t.rows.slice(); for (let i = 0; i < 500; i++) rows.push(rowAt(10000 + i)); t.setRows(rows, { kept: true }); });
    await expect(page.locator('#t .dbmn-table-body')).toContainText('row-10000');
    const seen = await page.evaluate(() => window.look());
    expect(seen.below).toBeGreaterThanOrEqual(VIEW);
});

test('rows given the ordinary way are drawn again, as before (a row changed in place shows its new value)', async ({ page }) => {
    await page.setContent(tablePage());
    await expect(page.locator('#t .dbmn-table-body tr').first()).toBeVisible();
    await page.evaluate(() => { const rows = t.rows; rows[3].c1 = 'edited in place'; t.rows = rows; });
    await expect(page.locator('#t .dbmn-table-body tr').nth(3)).toContainText('edited in place');
});

/* A scroll moves the window over the rows drawn: the ones still in it are left alone (2026-12-08: drawn whole each
   time, a draw held the page 50 to 130 ms and the view scrolled on past the rows: headings over an empty table). */

/** How many rows the table builds, counted from now. */
const countBuilt = page => page.evaluate(() => { window.built = 0; if (!t.__counted) { const row = t._row.bind(t); t._row = r => { window.built++; return row(r); }; t.__counted = true; } });
/** The rows drawn are the rows of their places, in order, and under the spacer for the rows above them. */
const inOrder = page => page.evaluate(() => {
    const rows = Array.from(t.querySelectorAll('.dbmn-table-body tr'));
    const first = Number(rows[0].cells[0].textContent.replace('row-', ''));
    const wrong = rows.findIndex((tr, i) => tr.cells[0].textContent !== 'row-' + (first + i));
    const spacer = t.querySelector('tbody.dbmn-table-spacer').querySelector('td');   // (the first one: the rows above)
    return { first, wrong, above: spacer ? parseFloat(spacer.style.height) : 0, rowHeight: rows[0].getBoundingClientRect().height, even: first % 2 === 0 };
});

test('a wheel notch builds only the rows that came into the window, and the rows on screen are the same elements', async ({ page }) => {
    await page.setContent(tablePage());
    await expect(page.locator('#t .dbmn-table-body tr').first()).toBeVisible();
    await page.evaluate(() => window.scrollAndLook(20000));
    await settled(page);
    await page.evaluate(() => window.scrollAndLook(120));
    await settled(page);
    const text = await marked(page);
    await page.evaluate(() => window.countBuilt());
    const steps = await page.evaluate(() => window.scrollSteps(Array(30).fill(120), { built: true, marked: true }));
    steps.forEach(({ before: seen }) => expect(seen.below, `rows below the view at ${seen.top}px`).toBeGreaterThanOrEqual(0));
    expect(steps[2].marked, `the row drawn (${text}) is the same element three notches on`).toBe(true);
    // (a notch is 120px, five or six rows: never the 200 and more of the whole window)
    expect(Math.max(...steps.map(s => s.built)), 'rows built by one notch').toBeLessThanOrEqual(16);
    await settled(page);
    const seen = await inOrder(page);
    expect(seen.wrong, 'every row drawn is the row of its place').toBe(-1);
    expect(seen.above, 'the rows sit under the space of the rows above them').toBeCloseTo(seen.first * seen.rowHeight, 0);
    expect(seen.even, 'an even first row: the stripes stay where they were').toBe(true);
});

test('scrolled down, back up and to both ends a notch or a screenful at a time: always the right rows, in order, covering the view', async ({ page }) => {
    await page.setContent(tablePage());
    await expect(page.locator('#t .dbmn-table-body tr').first()).toBeVisible();
    const moves = [...Array(30).fill(120), ...Array(10).fill(700), ...Array(12).fill(-120), 700, ...Array(20).fill(-700), ...Array(40).fill(-120), 1e9, ...Array(10).fill(-120), ...Array(10).fill(120)];
    // (turning round, a screenful is drawn behind: each turn here is no more than that)
    for (const { by, before: seen, after, order: drawn } of await page.evaluate(m => window.scrollSteps(m, { after: true }), moves)) {
        // (a jump of more than was drawn, to the far end, is drawn when the table hears of it)
        if (Math.abs(by) < 1e6) {
            if (!seen.atStart) expect(seen.above, `rows above the view at ${seen.top}px (by ${by})`).toBeGreaterThanOrEqual(0);
            if (!seen.atEnd) expect(seen.below, `rows below the view at ${seen.top}px (by ${by})`).toBeGreaterThanOrEqual(0);
        }
        expect(drawn.wrong, `every row drawn is the row of its place (by ${by})`).toBe(-1);
        expect(drawn.above, `the rows sit under the space of the rows above them (by ${by})`).toBeCloseTo(drawn.first * drawn.rowHeight, 0);
        expect(after.drawn, 'never thousands of rows').toBeLessThan(320);
        if (!after.atEnd) expect(after.below).toBeGreaterThanOrEqual(0);
        if (!after.atStart) expect(after.above).toBeGreaterThanOrEqual(0);
    }
    await settled(page);
    await expect(page.locator('#t .dbmn-table-body tr').first()).toContainText(/row-\d+/);
});

test('at the very top and the very end the first and the last rows are drawn, however small the last move', async ({ page }) => {
    await page.setContent(tablePage());
    await expect(page.locator('#t .dbmn-table-body tr').first()).toBeVisible();
    await page.evaluate(() => { document.querySelector('#t .dbmn-table-scroll').scrollTop = 1e9; });
    await settled(page);
    for (const by of [-60, 20, 20, 20, 1e9]) { await page.evaluate(distance => window.scrollAndLook(distance), by); await settled(page); }
    await expect(page.locator('#t .dbmn-table-body tr').last()).toContainText(`row-${ROWS - 1}`);
    await page.evaluate(() => { document.querySelector('#t .dbmn-table-scroll').scrollTop = 600; });
    await settled(page);
    for (const by of [-200, -200, -100, -60, -40]) { await page.evaluate(distance => window.scrollAndLook(distance), by); await settled(page); }
    await expect(page.locator('#t .dbmn-table-body tr').first()).toContainText('row-0');
    expect((await inOrder(page)).wrong).toBe(-1);
});

test('rows that stay with the screen, scrolled a notch at a time: the right rows in order once their pages are in', async ({ page }) => {
    await page.setContent(tablePage(true));
    await expect(page.locator('#t .dbmn-table-body tr').first()).toContainText('row-0');
    await page.evaluate(async () => { await window.pagedSteps(Array(60).fill(120), 40); await window.advance(100); });
    const seen = await inOrder(page);
    expect(seen.wrong).toBe(-1);
    expect(seen.first).toBeGreaterThan(200);
});
