// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Run Batch's Earlier Batches tab (earlier-inputs.js), on the REAL page with no host (James, 2026-12-22: "show me the
 * last things that we run the batch for… reprocessing an order… push it in push it in"): the endpoint's last batches'
 * rows, the Source step opened on them; a click on one puts its rows in as a paste and goes on; a file chosen while
 * it is open goes to its own tab, so Import Data reads it; with none kept, no tab.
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
const { buildRunBatchPage } = load('src/screens/run-batch/run-batch-page.ts', { '../pages': pages });
const asset = rel => pathToFileURL(join(ROOT, 'src/webviews', rel)).href;

const now = Date.now();
const INPUTS = [
    { at: now - 60_000, source: 'orders.csv', rows: 2, columns: 2, csv: 'order,qty\nO1,2\nO2,5' },
    { at: now - 3 * 86_400_000, source: 'Chained from Get Orders 19 Dec 09:10', rows: 1, columns: 2, csv: 'order,qty\nO9,1' }
];

async function open(p) {
    await p.setViewportSize({ width: 1280, height: 900 });
    await p.addInitScript(() => { window.sent = []; window.acquireVsCodeApi = () => ({ postMessage: m => window.sent.push(m), getState: () => null, setState: () => {} }); });
    const dir = join(ROOT, '.dev-local', 'run-batch-earlier');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'run-batch.html');
    writeFileSync(file, buildRunBatchPage(asset, { endpointId: 'ep-1', endpointName: 'Create Order' }));
    await p.goto(pathToFileURL(file).href);
    await p.waitForFunction(() => window.CSVHandler && window.EarlierInputs);
}
const tell = (p, inputs) => p.evaluate(inputs => window.postMessage({ type: 'runBatch.earlierInputs', inputs }, '*'), inputs);
const tabs = p => p.locator('#data-input-tabs .tab-item .tab-label').allTextContents();
const activeTab = p => p.locator('#data-input-tabs .tab-item.active').getAttribute('data-tab');

test('earlier batches: the first tab, opened on, newest first; a click puts that batch\'s rows in and goes on', async ({ page: p }) => {
    await open(p);
    await tell(p, INPUTS);
    await expect.poll(() => tabs(p)).toEqual(['Earlier Batches', 'Upload File', 'Paste Text']);
    expect(await activeTab(p)).toBe('earlier');
    await expect(p.locator('#tabPanelEarlier')).toBeVisible();
    await expect(p.locator('#tabPanelFile')).toBeHidden();
    const rows = p.locator('#tabPanelEarlier dbmn-table tbody tr');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('orders.csv');
    await expect(rows.nth(0)).toContainText(/Today \d{1,2}:\d{2}/);
    await expect(rows.nth(1)).toContainText('Chained from Get Orders');
    await p.screenshot({ path: join(ROOT, '.dev-local', 'run-batch-earlier', 'earlier-tab.png') });

    await rows.nth(0).locator('td').nth(1).click();
    await expect.poll(() => p.locator('#csvPasteArea').inputValue()).toBe('order,qty\nO1,2\nO2,5');
    expect(await activeTab(p)).toBe('paste');
    // (Execute then says where the rows came from, while they are still the input)
    expect(await p.evaluate(() => window.EarlierInputs.sourceOf())).toBe('orders.csv');
    await p.locator('#csvPasteArea').fill('order,qty\nO3,1');
    expect(await p.evaluate(() => window.EarlierInputs.sourceOf())).toBe(undefined);
});

test('a file chosen, or rows pasted, while Earlier Batches is open: their own tab, so Import Data reads them', async ({ page: p }) => {
    await open(p);
    await tell(p, INPUTS);
    await expect.poll(() => activeTab(p)).toBe('earlier');
    await p.locator('#csvModalFileInput').setInputFiles({ name: 'new.csv', mimeType: 'text/csv', buffer: Buffer.from('order,qty\nO4,3\n') });
    await expect.poll(() => activeTab(p)).toBe('file');
});

test('none kept: no Earlier Batches tab, the Source step as it always was', async ({ page: p }) => {
    await open(p);
    await tell(p, []);
    await p.waitForTimeout(200);
    expect(await tabs(p)).toEqual(['Upload File', 'Paste Text']);
    expect(await activeTab(p)).toBe('file');
});

test('what Execute keeps: the rows as CSV, small batches only', async ({ page: p }) => {
    await open(p);
    const kept = await p.evaluate(() => [
        window.EarlierInputs.batchInput('order,qty\nO1,2\n\n', 1, 2),
        window.EarlierInputs.batchInput('order\n' + 'x'.repeat(70 * 1024), 1, 1)
    ]);
    expect(kept[0]).toEqual({ csv: 'order,qty\nO1,2', rows: 1, columns: 2 });
    expect(kept[1] ?? null, 'over 64 KB: nothing kept').toBe(null);
});
