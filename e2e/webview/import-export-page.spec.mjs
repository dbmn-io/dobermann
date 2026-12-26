// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The Import / Export screen (dbmn-platform#482): the real page (import-export-page.ts, its files served from src/)
 * talking to the real controller (import-export.screen.ts, compiled by `npm run build`) over the real service, with
 * the stores faked. A Postman collection in: reviewed, tagged, its update shown side by side, imported; then an
 * export, and that export read back. Text is measured at every step.
 */
import { test, expect } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { poorText } from './text-contrast.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const out = rel => join(ROOT, 'out', rel);
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

const COLLECTION = JSON.stringify({
    info: { name: 'Orders', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
    item: [{
        name: 'Outbound', event: [{ listen: 'prerequest', script: { exec: ['pm.variables.set("OrderType", "STD")'] } }],
        item: [
            { name: 'Create order', request: { method: 'POST', url: { raw: '{{url}}/orders/save', path: ['orders', 'save'] }, body: { mode: 'raw', raw: '{"type": "{{OrderType}}", "qty": 2}' } } },
            { name: 'Get order', request: { method: 'GET', url: { raw: '{{url}}/orders', path: ['orders'] } } },
            { name: 'Ship order', request: { method: 'POST', url: { raw: '{{url}}/orders/ship', path: ['orders', 'ship'] }, body: { mode: 'raw', raw: '{"id": 1}' } } },
            { name: 'Nothing here', request: { method: 'GET' } }
        ]
    }]
});

async function open(page, more = {}) {
    const require = createRequire(import.meta.url);
    const { buildImportExportPage } = require(out('screens/import-export/import-export-page.js'));
    const { createImportExportScreen } = require(out('screens/import-export/import-export.screen.js'));
    const { ImportExportService } = require(out('services/import-export/import-export.service.js'));
    const world = {
        endpoints: [{ id: 'mine', name: 'Get order', method: 'GET', path: '/orders/old', body: '', headers: {}, queryParams: {}, tags: ['kept'], systemId: 'tms' }, ...(more.endpoints || [])],
        environments: [{ id: 'env', name: 'Staging', baseUrl: 'https://staging.example.com', systemId: 'wms' }],
        saved: undefined, shown: undefined, errors: []
    };
    const systems = [{ id: 'wms', name: 'WMS' }, { id: 'tms', name: 'TMS' }];
    const quiet = { info() {}, error() {}, debug() {}, warn() {} };
    const service = new ImportExportService({
        getAllEndpoints: async () => world.endpoints,
        addEndpoint: async e => { const made = { ...e, id: `new${world.endpoints.length}` }; world.endpoints.push(made); return made; },
        updateEndpoint: async (id, e) => { world.endpoints = world.endpoints.map(x => (x.id === id ? { ...x, ...e } : x)); }
    }, { getAllEnvironments: async () => world.environments, addEnvironment: async e => e, updateEnvironment: async () => undefined },
    null, { extension: { packageJSON: { version: '0.0.0-test' } } }, quiet,
    { save: async request => { world.saved = request; return { saved: true, path: `/downloads/${request.suggestedName}` }; } },
    { getAllSystems: async () => systems, addSystem: async s => s });
    const screen = createImportExportScreen({
        post: message => { void page.evaluate(m => window.postMessage(m, '*'), message).catch(() => undefined); },
        service, endpoints: async () => world.endpoints, environments: async () => world.environments,
        systems: async () => systems, activeSystemId: async () => 'wms', reveal: async () => undefined,
        showEndpoints: search => { world.shown = search; },
        ...(more.objects ? { objects: { getAllObjects: async () => more.objects, setObjects: async () => undefined } } : {})
    });
    page.on('pageerror', e => world.errors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error') world.errors.push(m.text()); });
    await page.exposeFunction('__toHost', message => screen.handle(message));
    await page.addInitScript(() => { window.acquireVsCodeApi = () => ({ postMessage: m => window.__toHost(m), getState: () => ({}), setState: () => undefined }); });
    await page.route('http://dbmn.test/**', route => {
        const url = new URL(route.request().url());
        if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: buildImportExportPage(rel => `/webviews/${rel}`) });
        const file = join(ROOT, 'src', url.pathname);
        return existsSync(file) ? route.fulfill({ contentType: TYPES[extname(file)] || 'application/octet-stream', body: readFileSync(file) }) : route.fulfill({ status: 404, body: '' });
    });
    await page.setViewportSize({ width: 1400, height: 860 });
    await page.goto('http://dbmn.test/');
    // (a dark theme, as a host sets it: the test harness's)
    await page.addStyleTag({ content: readFileSync(join(ROOT, 'src/test/ui/harness/vscode-theme.css'), 'utf8') });
    await page.evaluate(() => document.body.classList.add('vscode-dark'));
    return world;
}
const cells = (page, table, column) => page.locator(`${table} tbody tr`).evaluateAll((rows, i) => rows.map(r => (r.cells[i] ? r.cells[i].textContent.trim() : '')), column);
const give = (page, name, body) => page.locator('#ieDrop .dbmn-dropzone-input').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(body) });

test.beforeEach(() => { test.skip(!existsSync(out('screens/import-export/import-export.screen.js')), 'run `npm run build` first'); });

test('a Postman collection: reviewed, tagged, its update shown beside yours, imported', async ({ page }) => {
    // (text is measured at rest: the footer's buttons fade 0.25 s when they change, buttons.css)
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const world = await open(page);
    // the app's one box for a file, as Run Batch's
    await expect(page.locator('#ieDrop .dropzone-text')).toHaveText('Drag & drop a file here, or click to browse');
    await expect(page.locator('#ieDrop .dropzone-hint').first()).toHaveText('A DBMN file (.dbmn), a DBMN export (.dbmn.zip) or a Postman collection (.json)');
    await page.screenshot({ path: test.info().outputPath('file.png') });
    await expect(page.locator('#ieSteps')).toContainText('File');
    expect(await poorText(page, 'body')).toEqual([]);

    await give(page, 'Orders.postman_collection.json', COLLECTION);
    await expect(page.locator('.ie-file')).toHaveText('Orders');
    await expect(page.locator('#ieReview tbody tr')).toHaveCount(4);
    // Status first, then what an update would replace
    expect(await cells(page, '#ieReview', 1)).toEqual(['New', 'Update', 'New', 'Left out']);
    expect(await cells(page, '#ieReview', 2)).toEqual(['', 'Path', '', '']);
    await expect(page.locator('#ieImport')).toHaveText('Import 3 endpoints');
    // help mode: each part of the step has its own section of the docs page
    const helpOf = async sel => { await page.evaluate(() => { if (!window.HelpMode.isOn()) window.HelpMode.toggle(); }); const h = await page.locator(sel).first().getAttribute('data-help'); return h; };
    expect(await helpOf('#ieReview')).toBe('import-export#review');
    expect(await helpOf('#ieSystem')).toBe('import-export#review');
    expect(await helpOf('#ieWork .ie-checks')).toBe('import-export#importing-from-postman-collections');
    await page.evaluate(() => { if (window.HelpMode.isOn()) window.HelpMode.toggle(); });
    // it starts tagged with the collection's name, on the Hub's System
    await expect(page.locator('.tag-chip-input .tag-chip-label')).toHaveText(['orders']);
    await expect(page.locator('#ieSystem')).toHaveValue('wms');
    // a cell's text sits where the box it opens in puts it: opening a cell moves nothing
    const textTop = () => page.locator('#ieReview tbody tr').nth(1).locator('td').nth(3).evaluate(td => {
        const input = td.querySelector('.dbmn-cell-input');
        if (input) { const r = input.getBoundingClientRect(), cs = getComputedStyle(input); const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2; return { top: Math.round(r.top + (r.height - lh) / 2), left: Math.round(r.left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth)), va: '', h: Math.round(r.height) }; }
        const range = document.createRange(); range.selectNodeContents(td); const r = range.getBoundingClientRect();
        return { top: Math.round(r.top), left: Math.round(r.left), va: getComputedStyle(td).verticalAlign, h: Math.round(td.getBoundingClientRect().height), th: Math.round(r.height) };
    });
    const closed = await textTop();
    await page.locator('#ieReview tbody tr').nth(1).locator('td').nth(3).click();
    const opened = await textTop();
    await page.keyboard.press('Escape');
    expect(Math.abs(opened.top - closed.top), JSON.stringify([closed, opened])).toBeLessThanOrEqual(1);
    expect(Math.abs(opened.left - closed.left)).toBeLessThanOrEqual(1);
    // row by row: no choice for the whole file; and how DBMN treats headers is said beside the Headers box
    await expect(page.locator('#ieExisting')).toHaveCount(0);
    // ticking Headers draws the step again: the strip stays on Review throughout (it never starts over from File)
    await page.evaluate(() => { window.__steps = []; new MutationObserver(() => { const c = document.querySelector('#ieSteps [aria-current], #ieSteps .is-current, #ieSteps .current'); window.__steps.push(c ? c.textContent.trim() : document.querySelector('#ieSteps').textContent.trim()); }).observe(document.querySelector('#ieSteps'), { subtree: true, childList: true, attributes: true }); });
    const optionBoxes = () => page.locator('.ie-options, .ie-options > .ie-field, #ieHeadersInfo, #ieReview').evaluateAll(ns => ns.map(n => { const r = n.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)].join(','); }));
    const before = await optionBoxes();
    await page.locator('.ie-checks label', { hasText: 'Headers' }).locator('input').check();
    await expect(page.locator('.ie-checks label', { hasText: 'Headers' }).locator('input')).toBeChecked();
    // ticking it moves nothing: the choices stay where they were, and the explanation is a dialog behind the info button
    // (polled: ticking draws the step again, and a box read in the middle of that is 0,0,0,0)
    await expect.poll(optionBoxes).toEqual(before);
    await page.locator('#ieHeadersInfo').click();
    await expect(page.locator('.ie-help')).toContainText('headers and sign-in belong to the environment');
    await expect(page.locator('.ie-help a')).toHaveAttribute('href', 'https://dbmn.io/docs/import-export/#importing-from-postman-collections');
    expect(await poorText(page, '.ie-help')).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.locator('.ie-help')).toHaveCount(0);
    expect(await poorText(page, '.ie-options')).toEqual([]);
    await page.locator('.ie-checks label', { hasText: 'Headers' }).locator('input').uncheck();
    await expect(page.locator('#ieReview tbody tr')).toHaveCount(4);
    expect((await page.evaluate(() => window.__steps)).filter(t => !/Review/.test(t))).toEqual([]);
    // the choices are one line; nothing is said about headers until they are asked for
    const tops = await page.locator('.ie-options > .ie-field').evaluateAll(fs => fs.map(f => Math.round(f.getBoundingClientRect().top + f.getBoundingClientRect().height / 2)));
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(2);
    await expect(page.locator('.ie-options .ie-info')).toHaveCount(0);
    // the heading's tick box sits over the rows' boxes
    const boxX = sel => page.locator(sel).first().evaluate(n => { const r = n.getBoundingClientRect(); return Math.round(r.left + r.width / 2); });
    // (polled: the table sizes its columns after the rows are drawn; measured at once it could be a frame early)
    await expect.poll(async () => Math.abs(await boxX('#ieReview .dbmn-pick-all') - await boxX('#ieReview .dbmn-pick-box'))).toBeLessThanOrEqual(1);
    expect(await poorText(page, 'body')).toEqual([]);
    await page.screenshot({ path: test.info().outputPath('review.png') });

    // a tag typed is added to every row
    await page.locator('#ieTagInput').fill('From Sam');
    await page.locator('#ieTagInput').press('Enter');
    await expect(page.locator('.tag-chip-input .tag-chip-label')).toHaveText(['orders', 'from sam']);
    await expect(page.locator('#ieReview tbody tr').first().locator('.tag-chip.is-new')).toHaveText(['outbound', 'orders', 'from sam']);
    await expect(page.locator('#ieTagInput')).toBeFocused();

    // a click on a row shows what the file holds for it: a new one, as it will be imported
    await page.locator('#ieReview tbody tr').first().locator('td').nth(5).click();
    await expect(page.locator('.dbmn-modal')).toContainText('What will be imported.');
    await expect(page.locator('.dbmn-modal .ie-diff-part')).toHaveText(['Method', 'Path', 'Body']);
    await expect(page.locator('.dbmn-modal')).toContainText("{{OrderType | if:blank 'STD'}}");
    await page.locator('.dbmn-modal-footer button', { hasText: 'Close' }).click();
    // an update: yours beside the file's for the part that changes, the others marked the same
    await page.locator('#ieReview .ie-link').click();
    await expect(page.locator('.dbmn-modal')).toContainText('Get order');
    await expect(page.locator('.dbmn-modal .ie-diff-part')).toHaveText(['MethodSame', 'PathChanges']);
    await expect(page.locator('.ie-diff-line.is-gone')).toHaveText(['/orders/old']);
    await expect(page.locator('.ie-diff-line.is-new')).toHaveText(['/orders']);
    expect(await poorText(page, '.dbmn-modal')).toEqual([]);
    await page.screenshot({ path: test.info().outputPath('changes.png') });
    await page.locator('.dbmn-modal-footer button', { hasText: 'Close' }).click();

    // unticking the one already here: Skip, left alone and not counted; ticked again, an Update
    await page.locator('#ieReview tbody tr').nth(1).locator('.dbmn-pick-box').click();
    await expect(page.locator('#ieImport')).toHaveText('Import 2 endpoints');
    expect(await cells(page, '#ieReview', 1)).toEqual(['New', 'Skip', 'New', 'Left out']);
    await page.locator('#ieReview tbody tr').nth(1).locator('.dbmn-pick-box').click();
    await expect(page.locator('#ieImport')).toHaveText('Import 3 endpoints');
    expect(await cells(page, '#ieReview', 1)).toEqual(['New', 'Update', 'New', 'Left out']);
    // renamed to a name that is not here, it is New; back to its own name, an Update again
    const nameCell = page.locator('#ieReview tbody tr').nth(1).locator('td').nth(3);
    const own = (await nameCell.textContent()).trim();
    await nameCell.click(); await page.keyboard.press('Control+A'); await page.keyboard.type(own + ' from Sam'); await page.keyboard.press('Enter');
    await expect.poll(() => cells(page, '#ieReview', 1)).toEqual(['New', 'New', 'New', 'Left out']);
    await nameCell.click(); await page.keyboard.press('Control+A'); await page.keyboard.type(own); await page.keyboard.press('Enter');
    await expect.poll(() => cells(page, '#ieReview', 1)).toEqual(['New', 'Update', 'New', 'Left out']);

    await page.keyboard.press('Escape');
    // unticking a row takes it out; a click in its name cell does not tick it back (it edits)
    await page.locator('#ieReview tbody tr').nth(2).locator('.dbmn-pick-box').click();
    await expect(page.locator('#ieImport')).toHaveText('Import 2 endpoints');
    await page.locator('#ieReview tbody tr').nth(2).locator('td').nth(3).click();
    await expect(page.locator('#ieImport')).toHaveText('Import 2 endpoints');
    await page.keyboard.press('Escape');

    await page.locator('#ieImport').click();
    await expect(page.locator('.ie-done-title')).toHaveText('2 items imported');
    expect(await cells(page, '#ieDone', 0)).toEqual(['Imported', 'Updated', 'Not imported', 'Left out']);
    await expect(page.locator('#ieSteps')).toContainText('Done');
    expect(await poorText(page, 'body')).toEqual([]);
    await page.screenshot({ path: test.info().outputPath('done.png') });

    // what was written: the script's value as a default, the tags added, the update on its own System
    const made = world.endpoints.find(e => e.name === 'Create order');
    expect(JSON.parse(made.body)).toEqual({ type: "{{OrderType | if:blank 'STD'}}", qty: 2 });
    expect(made.tags).toEqual(['outbound', 'orders', 'from sam']);
    expect(made.systemId).toBe('wms');
    const mine = world.endpoints.find(e => e.id === 'mine');
    expect([mine.path, mine.systemId, mine.tags]).toEqual(['/orders', 'tms', ['kept', 'outbound', 'orders', 'from sam']]);
    expect(world.endpoints.map(e => e.name)).toEqual(['Get order', 'Create order']);

    await page.locator('#ieShow').click();
    await expect.poll(() => world.shown).toBe('@tag=orders');
    expect(world.errors).toEqual([]);
});

test('export: ticked from a table, saved as a file Import reads back', async ({ page }) => {
    const world = await open(page);
    await page.locator('#ieMode .dbmn-choice', { hasText: 'Export' }).click();
    await expect(page.locator('#ieExport tbody tr')).toHaveCount(1);
    await expect(page.locator('#ieExportGo')).toBeDisabled();
    await page.locator('#ieExport tbody tr').first().locator('.dbmn-pick-box').click();
    await page.locator('#ieExportKind .dbmn-choice', { hasText: 'Environments' }).click();
    await expect(page.locator('#ieExport tbody tr')).toHaveCount(1);
    await expect(page.locator('#ieExport')).toContainText('Left out');
    await page.locator('#ieExport tbody tr').first().locator('.dbmn-pick-box').click();
    await expect(page.locator('#ieExportGo')).toHaveText('Export 1 endpoint, 1 environment');
    expect(await poorText(page, 'body')).toEqual([]);
    await page.screenshot({ path: test.info().outputPath('export.png') });

    await page.locator('#ieExportGo').click();
    await expect(page.locator('.ie-done-title')).toHaveText('Exported 1 endpoint, 1 environment');
    await expect(page.locator('.ie-work')).toContainText('passwords and tokens left out');
    expect(world.saved.suggestedName).toMatch(/^dbmn-export-\d{4}-\d{2}-\d{2}\.dbmn\.zip$/);
    expect(await poorText(page, 'body')).toEqual([]);

    // that file, imported: the same two, each an update that changes nothing
    await page.locator('#ieMode .dbmn-choice', { hasText: 'Import' }).click();
    await give(page, world.saved.suggestedName, Buffer.from(world.saved.data));
    await expect(page.locator('#ieReview tbody tr')).toHaveCount(2);
    expect(await cells(page, '#ieReview', 1)).toEqual(['Update', 'Update']);
    await expect(page.locator('#ieReview tbody tr').first()).toContainText('Same as yours');
    await expect(page.locator('#ieSystem')).toHaveValue('');
    expect(world.errors).toEqual([]);
});

// James, 2026-12-24: an endpoint ticked takes the objects it sends, and ticks the other endpoints that send them;
// what isn't wanted is unticked (and stays unticked)
test('export: an object goes with the endpoint that sends it, and the others that send it are ticked too', async ({ page }) => {
    const PO = { id: 'po', name: 'Purchase order', systemId: 'wms', variants: [
        { id: 'v1', name: 'Create PO', body: '{"PO":"{{po}}"}', tags: [] }, { id: 'v2', name: 'Cancel PO', body: '{"PO":"{{po}}","x":1}', tags: [] }] };
    const sends = (id, name) => ({ id, name, method: 'POST', path: '/po/' + id, body: '"{{object: Purchase order}}"', headers: {}, queryParams: {}, tags: [], systemId: 'wms' });
    const world = await open(page, { objects: [PO], endpoints: [sends('save', 'Save PO'), sends('update', 'Update PO'), sends('check', 'Check PO')] });
    await page.locator('#ieMode .dbmn-choice', { hasText: 'Export' }).click();
    await expect(page.locator('#ieExport tbody tr')).toHaveCount(4);
    await expect(page.locator('#ieObjects')).toBeHidden();
    await page.locator('#ieExport tbody tr', { hasText: 'Save PO' }).locator('.dbmn-pick-box').click();
    await expect(page.locator('#ieExport tbody tr.is-picked')).toHaveCount(3);
    await expect(page.locator('#ieExportGo')).toHaveText('Export 3 endpoints, 0 environments');
    await expect(page.locator('#ieObjects')).toContainText('Purchase order (2 variants)');
    await expect(page.locator('#ieObjects')).toContainText('sent by Save PO, Update PO, Check PO');
    expect(await poorText(page, 'body')).toEqual([]);
    await page.screenshot({ path: test.info().outputPath('export-objects.png') });
    // unticked, it stays unticked
    await page.locator('#ieExport tbody tr', { hasText: 'Check PO' }).locator('.dbmn-pick-box').click();
    await expect(page.locator('#ieExport tbody tr.is-picked')).toHaveCount(2);
    await expect(page.locator('#ieObjects')).toContainText('sent by Save PO, Update PO');
    await page.locator('#ieExportGo').click();
    await expect(page.locator('.ie-done-title')).toHaveText('Exported 2 endpoints, 0 environments, 1 business object');
    expect(world.errors).toEqual([]);
});
