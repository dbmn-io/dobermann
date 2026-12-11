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

async function open(page) {
    const require = createRequire(import.meta.url);
    const { buildImportExportPage } = require(out('screens/import-export/import-export-page.js'));
    const { createImportExportScreen } = require(out('screens/import-export/import-export.screen.js'));
    const { ImportExportService } = require(out('services/import-export/import-export.service.js'));
    const world = {
        endpoints: [{ id: 'mine', name: 'Get order', method: 'GET', path: '/orders/old', body: '', headers: {}, queryParams: {}, tags: ['kept'], systemId: 'tms' }],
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
        showEndpoints: search => { world.shown = search; }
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
    const world = await open(page);
    // the app's one box for a file, as Run Batch's
    await expect(page.locator('#ieDrop .dropzone-text')).toHaveText('Drag & drop a file here, or click to browse');
    await expect(page.locator('#ieDrop .dropzone-hint').first()).toHaveText('A DBMN export (.dbmn.zip) or a Postman collection (.json)');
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
    // it starts tagged with the collection's name, on the Hub's System
    await expect(page.locator('.tag-chip-input .tag-chip-label')).toHaveText(['orders']);
    await expect(page.locator('#ieSystem')).toHaveValue('wms');
    await expect(page.locator('.ie-field .ie-label').filter({ hasText: 'Already here' })).toHaveText('Already here (1)');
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

    // Skip: the one already here is left alone, and is not counted
    await page.locator('#ieExisting .dbmn-choice', { hasText: 'Skip' }).click();
    await expect(page.locator('#ieImport')).toHaveText('Import 2 endpoints');
    expect(await cells(page, '#ieReview', 1)).toEqual(['New', 'Skip', 'New', 'Left out']);
    await page.locator('#ieExisting .dbmn-choice', { hasText: 'Update' }).click();
    await expect(page.locator('#ieImport')).toHaveText('Import 3 endpoints');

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
