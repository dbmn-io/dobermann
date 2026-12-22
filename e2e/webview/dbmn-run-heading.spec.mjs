/**
 * <dbmn-run-heading> and <dbmn-guard-line> (design system, the Console / Run Batch epic #464, #470), in a real browser
 * from the real files.
 *
 *   npm run test:e2e:webview      (no backend needed)
 */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { poorText } from './text-contrast.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = rel => readFileSync(join(ROOT, 'src/webviews', rel), 'utf8');
// (buttons.css by name: core.css's @import of it points at nothing once the text is put in the page)
const STYLES = ['shared/atomic.css', 'shared/buttons.css', 'shared/core.css', 'shared/tables.css', 'shared/console.css', 'shared/search.css', 'shared/modals.css', 'shared/column-head.css', 'shared/column-drag.css', 'shared/dbmn-table.css'];
const SCRIPTS0 = ['shared/icons.js', 'shared/search-matcher.js', 'shared/value-formatter.js', 'shared/dbmn-modal.js', 'shared/dbmn-clipboard.js', 'shared/cell-detail.js',
    'shared/virtual-window.js', 'shared/dbmn-context-menu.js', 'shared/column-drag.js', 'shared/column-head.js', 'shared/dbmn-table.js'];

const MORE = ['shared/dbmn-name.js', 'shared/dbmn-choices.js', 'shared/dbmn-run-heading.js', 'shared/dbmn-guard-line.js'];
const page = () => `<!doctype html><html><head>
<style>:root{--dbmn-foreground:#ccc;--dbmn-editor-background:#1e1e1e;--dbmn-panel-border:#444;--vscode-foreground:#ccc;--vscode-editor-background:#1e1e1e;--vscode-panel-border:#444;--vscode-focusBorder:#007fd4}
${STYLES.concat(['shared/tabs.css', 'shared/dbmn-name.css']).map(read).join('\n')}
body{margin:0;padding:16px;width:1100px;background:#1e1e1e;color:#ccc;font:13px sans-serif}</style>
${['shared/icons.js'].concat(MORE).map(rel => `<script>${read(rel)}</script>`).join('\n')}</head><body class="vscode-dark">
<dbmn-run-heading id="h"></dbmn-run-heading>
<dbmn-guard-line id="g"></dbmn-guard-line>
<script>
  window.heard = [];
  ['dbmn-run-heading-tab', 'dbmn-run-heading-info', 'dbmn-run-heading-environment', 'dbmn-name-change', 'dbmn-run-heading-issues'].forEach(type =>
      document.addEventListener(type, e => window.heard.push([type, e.detail || null])));
  const h = document.getElementById('h');
  h.environment = { name: 'DBMN Local' };
  h.name = 'Inventory-Errors 20 Nov 20:14';
  window.tabs = (c = 1) => [{ id: 'input', label: 'Input', count: 1000 }, { id: 'requests', label: 'Requests', count: 5 },
      { id: 'success', label: 'Completed', count: c, tone: 'ok' }, { id: 'errors', label: 'Error', count: 1, tone: 'error' }];
  h.tabs = tabs();
  h.active = 'requests';
</script></body></html>`;
const heard = p => p.evaluate(() => window.heard.splice(0));

// James, 2026-12-17: the header values the run sent (org…) after the environment's name: one virtual environment from another
test('the run heading: the environment\'s header values after its name, each after a dot; none, the name alone', async ({ page: p }) => {
    await p.setContent(page());
    await expect(p.locator('#h .dbmn-run-env')).toHaveText('DBMN Local');
    await p.evaluate(() => { document.getElementById('h').environment = { name: 'Staging', headers: [{ name: 'org', value: '101-TEST' }, { name: 'loc', value: 'DC1' }, { name: 'empty', value: '' }] }; });
    await expect(p.locator('#h .dbmn-run-env')).toHaveText('Staging · 101-TEST · DC1');
    await expect(p.locator('#h .dbmn-run-env-header')).toHaveCount(2);
    await expect(p.locator('#h .dbmn-run-env')).toHaveAttribute('title', 'Open the environment Staging\norg: 101-TEST\nloc: DC1');
    await p.locator('#h .dbmn-run-env').click();
    expect(await heard(p)).toEqual([['dbmn-run-heading-environment', null]]);
});

// James, 2026-12-17: "the link for the actual endpoint is really hard to get to": its name, a link after ⓘ
test('the run heading: the endpoint as an icon between the environment and the name, its name in the tooltip, none until it is given; a click says so', async ({ page: p }) => {
    await p.setContent(page());
    await expect(p.locator('#h .dbmn-run-endpoint')).toBeHidden();
    await p.evaluate(() => {
        document.addEventListener('dbmn-run-heading-endpoint', e => window.heard.push(['dbmn-run-heading-endpoint', e.detail || null]));
        document.getElementById('h').endpoint = { name: 'Update ItemFacility Package' };
    });
    const link = p.locator('#h .dbmn-run-endpoint');
    await expect(link).toBeVisible();
    // (the icon alone: James, 2026-12-17, "It's just too much stuff here now")
    await expect(link).toHaveText('');
    await expect(link).toHaveAttribute('title', 'Open the endpoint Update ItemFacility Package');
    expect(await link.locator('svg').count()).toBe(1);
    // (in order: environment, its icon, the name, ⓘ)
    expect(await p.evaluate(() => [...document.querySelectorAll('#h .dbmn-run-title > *')].filter(e => !e.hidden).map(e => (e.tagName === 'DBMN-NAME' ? 'name' : e.className.split(' ')[0])).slice(0, 5))).toEqual(['dbmn-run-env', 'dbmn-run-sep', 'dbmn-run-endpoint', 'name', 'dbmn-run-info']);
    await link.click();
    expect(await heard(p)).toEqual([['dbmn-run-heading-endpoint', null]]);
    // (a deleted endpoint: no link)
    await p.evaluate(() => { document.getElementById('h').endpoint = null; });
    await expect(link).toBeHidden();
});

test('the run heading: the environment link, the name, ⓘ and the tabs say what was clicked; no count is coloured', async ({ page: p }) => {
    await p.setContent(page());
    await expect(p.locator('#h .dbmn-run-env')).toHaveText('DBMN Local');
    await expect(p.locator('#h .dbmn-run-tab')).toHaveText(['Input1000', 'Requests5', 'Completed1', 'Error1']);
    await expect(p.locator('#h .dbmn-run-tab.active')).toHaveText('Requests5');
    await p.locator('#h .dbmn-run-env').click();
    await p.locator('#h .dbmn-run-info').click();
    await p.locator('#h .dbmn-run-tab', { hasText: 'Completed' }).click();
    expect(await heard(p)).toEqual([['dbmn-run-heading-environment', null], ['dbmn-run-heading-info', null], ['dbmn-run-heading-tab', { id: 'success' }]]);
    // No colour (issue #46, James 2026-12-08: shapes, not colours): every count the same plain number, a tone or not;
    // each tab its icon, the name in its tooltip
    const look = sel => p.locator(sel).evaluate(e => [getComputedStyle(e).backgroundColor, getComputedStyle(e).color].join(' '));
    expect(await look('#h .dbmn-run-tab[data-tab="success"] .dbmn-run-count')).toBe(await look('#h .dbmn-run-tab[data-tab="input"] .dbmn-run-count'));
    expect(await look('#h .dbmn-run-tab[data-tab="errors"] .dbmn-run-count')).toBe(await look('#h .dbmn-run-tab[data-tab="input"] .dbmn-run-count'));
    // A count reads: never the page's own colour (buttons.css's pill text), quieter than the word but there
    expect(await p.locator('#h .dbmn-run-tab[data-tab="input"] .dbmn-run-count').evaluate(e => getComputedStyle(e).color)).not.toBe('rgb(30, 30, 30)');
    expect(await p.locator('#h .dbmn-run-tab[data-tab="input"] .dbmn-run-count').evaluate(e => getComputedStyle(e).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
    expect(await p.locator('#h .dbmn-run-tab .dbmn-choice-icon svg').count()).toBe(4);
    await expect(p.locator('#h .dbmn-run-tab[data-tab="errors"]')).toHaveAttribute('title', 'Error: 1');
    await p.locator('#h').screenshot({ path: test.info().outputPath('run-heading-wide.png') });
});

test('the run heading in a narrow panel: the words make way first, then the counts; the tab still says which it is', async ({ page: p }) => {
    await p.setContent(page());
    const fit = () => p.locator('#h .dbmn-run-tabs').getAttribute('data-fit');
    await expect.poll(fit).toBe('full');
    await p.evaluate(() => { document.body.style.width = '330px'; });
    await expect.poll(fit).toBe('counts');
    await expect(p.locator('#h .dbmn-run-tab[data-tab="input"] .dbmn-run-tab-label')).toBeHidden();
    await expect(p.locator('#h .dbmn-run-tab[data-tab="input"] .dbmn-run-count')).toBeVisible();
    await p.locator('#h').screenshot({ path: test.info().outputPath('run-heading-narrow.png') });
    await p.evaluate(() => { document.body.style.width = '1100px'; });
    await expect.poll(fit).toBe('full');
});

test('the run heading: a count that changes pulses once; the name renames in place (dbmn-name)', async ({ page: p }) => {
    await p.setContent(page());
    await p.evaluate(() => { h.tabs = tabs(2); });
    await expect(p.locator('#h .dbmn-run-tab[data-tab="success"] .dbmn-run-count')).toHaveClass(/is-changed/);
    await expect(p.locator('#h .dbmn-run-tab[data-tab="input"] .dbmn-run-count')).not.toHaveClass(/is-changed/);
    // Rename: the name is a dbmn-name
    await p.locator('#h dbmn-name').click();
    await p.keyboard.press('ControlOrMeta+a');
    await p.keyboard.type('Inventory fix-up');
    await p.keyboard.press('Enter');
    expect((await heard(p)).filter(x => x[0] === 'dbmn-name-change').map(x => x[1].name)).toEqual(['Inventory fix-up']);
});

test('the guard line: nothing for no guard; the line and Warning frequency when it asks; the line alone when it does not', async ({ page: p }) => {
    await p.setContent(page());
    await expect(p.locator('#g')).toBeHidden();
    expect(await p.evaluate(() => document.getElementById('g').minutes)).toBe(null);
    const freq = { label: 'Warning frequency', value: '0', options: [{ value: '0', label: 'Warn me every time' }, { value: '15', label: "Don't warn again for 15 minutes" }] };
    await p.evaluate(f => { document.getElementById('g').guard = { environment: 'Acme Prod', line: 'Acme Prod is a production environment.', ask: true, frequency: f }; }, freq);
    await expect(p.locator('#g .dbmn-guard-warning')).toHaveText(/Acme Prod is a production environment\./);
    await p.locator('#g select').selectOption('15');
    expect(await p.evaluate(() => document.getElementById('g').minutes)).toBe(15);
    await p.evaluate(f => { document.getElementById('g').guard = { environment: 'Acme Prod', line: 'Acme Prod is a production environment.', ask: false, frequency: f }; }, freq);
    await expect(p.locator('#g select')).toHaveCount(0);
    expect(await p.evaluate(() => document.getElementById('g').minutes)).toBe(null);
});

test('the run heading: setCount and setHidden change one tab as the run goes, the others kept; has() says what shows', async ({ page: p }) => {
    await p.setContent(page());
    await p.evaluate(() => { h.setHidden('errors', true); });
    await expect(p.locator('#h .dbmn-run-tab:not([hidden])')).toHaveCount(3);
    await expect(p.locator('#h .dbmn-run-tab[data-tab="errors"] .tab-count')).toHaveText('1');   // (kept unseen, its count right)
    expect(await p.evaluate(() => h.has('errors'))).toBe(false);
    await p.evaluate(() => { h.setCount('success', 3); h.setHidden('errors', false); h.setCount('errors', 2); });
    await expect(p.locator('#h .dbmn-run-tab')).toHaveText(['Input1000', 'Requests5', 'Completed3', 'Error2']);
    await expect(p.locator('#h .dbmn-run-tab.active')).toHaveText('Requests5');
    expect(await p.evaluate(() => h.has('errors'))).toBe(true);
});

test('the run heading: a live count keeps the same tab button (a click never lands on one being replaced); an amber issues count asks on its own', async ({ page: p }) => {
    await p.setContent(page());
    await p.evaluate(() => { window.before = document.querySelector('#h .dbmn-run-tab[data-tab="success"]'); h.setCount('success', 7); h.setIssues('input', 3); });
    expect(await p.evaluate(() => window.before === document.querySelector('#h .dbmn-run-tab[data-tab="success"]'))).toBe(true);
    await expect(p.locator('#h .dbmn-run-tab[data-tab="input"] .dbmn-run-issues')).toHaveText('3');
    await p.locator('#h .dbmn-run-tab[data-tab="input"] .dbmn-run-issues').click();
    await p.locator('#h .dbmn-run-tab[data-tab="input"] .dbmn-run-tab-label').click();
    expect((await heard(p)).map(x => x[0] + ':' + (x[1] && x[1].id))).toEqual(['dbmn-run-heading-issues:input', 'dbmn-run-heading-tab:input']);
    await p.evaluate(() => h.setIssues('input', 0));
    await expect(p.locator('#h .dbmn-run-issues')).toHaveCount(0);
});

test('we always test text: every word and count in the heading reads at 4.5:1, in a theme whose own grey does not (Matte Black)', async ({ page: p }) => {
    // (Matte Black's descriptionForeground is #333333 on #121212, 1.4:1: button-contrast.js lifts it, as the app does)
    const matte = page()
        .replace(/:root\{[^}]*\}/, ':root{--dbmn-foreground:#bebebe;--dbmn-editor-background:#121212;--dbmn-panel-border:#333;--vscode-foreground:#bebebe;--vscode-editor-background:#121212;--vscode-panel-border:#333;--vscode-focusBorder:#e68e0d;--vscode-descriptionForeground:#333333;--vscode-textLink-foreground:#e68e0d}')
        .replace('background:#1e1e1e;color:#ccc', 'background:#121212;color:#bebebe')
        .replace('</body>', `<script>${read('shared/button-contrast.js')}</script></body>`);
    await p.setContent(matte);
    await expect(p.locator('#h .dbmn-choice')).toHaveCount(4);
    // (polled: the choices fade their colour in over 0.15s)
    await expect.poll(() => poorText(p, '#h')).toEqual([]);
    // (and the check itself bites: without the lift the other tabs are the theme's #333333)
    // (the lift sits on <body style>; put the theme's own grey back there)
    await p.evaluate(() => document.body.style.setProperty('--vscode-descriptionForeground', '#333333'));
    await expect.poll(async () => (await poorText(p, '#h')).length).toBeGreaterThan(0);
});

test('a tab that arrives grows in: the track widens first, then the tab grows into its room; nothing before it moves (James, 2026-12-10, Review\'s Requests)', async ({ page: p }) => {
    await p.setContent(page());
    // As Run Batch's Validate has it: Input alone
    await p.evaluate(() => { h.tabs = [{ id: 'input', label: 'Input', count: 100010 }]; h.active = 'input'; });
    await p.waitForTimeout(100);
    const at = () => p.evaluate(() => {
        const r = e => { const b = e.getBoundingClientRect(); return { x: Math.round(b.left * 10) / 10, w: Math.round(b.width * 10) / 10 }; };
        const req = document.querySelector('.dbmn-run-tab[data-tab="requests"]');
        const label = req && req.querySelector('.dbmn-run-tab-label');
        return { name: r(document.querySelector('dbmn-name')), env: r(document.querySelector('.dbmn-run-env')), input: r(document.querySelector('.dbmn-run-tab[data-tab="input"]')),
            track: r(document.querySelector('.dbmn-run-tabs')), word: label ? Number(getComputedStyle(label).opacity) : null };
    });
    const before = await at();
    // Review: Requests arrives, and is the open one
    const frames = await p.evaluate(async () => {
        const out = [];
        h.tabs = [{ id: 'input', label: 'Input', count: 100010 }, { id: 'requests', label: 'Requests', count: 1001 }];
        h.active = 'requests';
        const t0 = performance.now();
        while (performance.now() - t0 < 700) {
            await new Promise(r => requestAnimationFrame(r));
            const req = document.querySelector('.dbmn-run-tab[data-tab="requests"]');
            const b = e => e.getBoundingClientRect();
            out.push({ t: Math.round(performance.now() - t0), name: b(document.querySelector('dbmn-name')).left, input: b(document.querySelector('.dbmn-run-tab[data-tab="input"]')).left,
                track: b(document.querySelector('.dbmn-run-tabs')).width, trackLeft: b(document.querySelector('.dbmn-run-tabs')).left,
                word: Number(getComputedStyle(req.querySelector('.dbmn-run-tab-label')).opacity) });
        }
        return out;
    });
    const after = await at();
    // Nothing before it moved, in any frame
    for (const f of frames) {
        expect(Math.abs(f.name - before.name.x), `name at ${f.t} ms`).toBeLessThan(0.5);
        expect(Math.abs(f.input - before.input.x), `Input at ${f.t} ms`).toBeLessThan(0.5);
        expect(Math.abs(f.trackLeft - before.track.x), `track's left at ${f.t} ms`).toBeLessThan(0.5);
    }
    // The track widened, never narrowed, from where it was to its new width, over several frames
    const widths = frames.map(f => f.track);
    expect(widths[0]).toBeLessThan(after.track.w - 20);
    widths.forEach((w, i) => { if (i) expect(w, `frame ${i}`).toBeGreaterThanOrEqual(widths[i - 1] - 0.5); });
    expect(new Set(widths.map(Math.round)).size).toBeGreaterThan(4);
    // The word stayed out of sight while the track grew, then came in
    const growing = frames.filter(f => f.track < after.track.w - 2);
    expect(growing.length).toBeGreaterThan(2);
    growing.forEach(f => expect(f.word, `word at ${f.t} ms`).toBe(0));
    expect(after.word).toBe(1);
    await expect(p.locator('.dbmn-run-tab[data-tab="requests"] .dbmn-run-tab-label')).toBeVisible();
    // The first drawing of a heading doesn't animate: a screen opens as it is
    const fresh = await p.context().newPage();
    await fresh.setContent(page());
    expect(await fresh.evaluate(() => document.querySelector('.dbmn-run-tab[data-tab="requests"]').getAnimations().filter(a => !(a instanceof CSSTransition) && !(a instanceof CSSAnimation)).length)).toBe(0);
    await fresh.close();
});
