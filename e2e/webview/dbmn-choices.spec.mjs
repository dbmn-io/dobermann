// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * <dbmn-choices> (shared/dbmn-choices.js) on the design system page, built by the page's own builder (compiled by
 * `npm run build`), its files served from src/: the views inside a screen, the words going first when narrow, then
 * the counts; counts ticking in place; picked by click or arrow keys (issue #46).
 */
import { test, expect } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const builder = join(ROOT, 'out/screens/design-system/design-system-page.js');
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

async function open(page) {
    const { buildDesignSystemPage } = createRequire(import.meta.url)(builder);
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.route('http://dbmn.test/**', route => {
        const url = new URL(route.request().url());
        if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: buildDesignSystemPage(rel => `/webviews/${rel}`) });
        const file = join(ROOT, 'src', url.pathname);
        return existsSync(file) ? route.fulfill({ contentType: TYPES[extname(file)] || 'application/octet-stream', body: readFileSync(file) }) : route.fulfill({ status: 404, body: '' });
    });
    await page.goto('http://dbmn.test/#choices');
    // (a dark theme's colours, as a host would set them, so the screenshots show the look: Matte Black's)
    await page.addStyleTag({ content: ':root { --vscode-foreground: #bebebe; --vscode-editor-background: #121212; --vscode-panel-border: #333333; --vscode-focusBorder: #e68e0d; --vscode-font-family: system-ui, sans-serif; } body { background: #121212; color: #bebebe; font-family: system-ui, sans-serif; }' });
    await page.evaluate(() => document.body.classList.add('vscode-dark'));
    return errors;
}
// What each shown choice shows: its word and count if visible
const shown = page => page.locator('#dsChoices .dbmn-choice:visible').evaluateAll(bs => bs.map(b => {
    const vis = s => { const n = b.querySelector(s); return n && n.offsetParent !== null ? n.textContent : null; };
    return [vis('.dbmn-choice-label'), vis('.dbmn-choice-count'), !!b.querySelector('.dbmn-choice-icon svg')];
}));

test.beforeEach(() => { test.skip(!existsSync(builder), 'run `npm run build` first'); });

test('wide: icon, word and count; the open one marked', async ({ page }) => {
    const errors = await open(page);
    expect(await shown(page)).toEqual([['Requests', '180', true], ['Input', null, true], ['Completed', '172', true], ['Errors', '8', true], ['Links', '2', true]]);
    await expect(page.locator('#dsChoices')).toHaveAttribute('role', 'tablist');
    await expect(page.locator('#dsChoices .dbmn-choice.is-on')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#dsChoices .dbmn-choice.is-on')).toHaveAttribute('title', 'Errors: 8');
    await expect(page.locator('#dsChoices')).toHaveAttribute('data-fit', 'full');
    await page.locator('#choices').screenshot({ path: test.info().outputPath('choices-wide.png') });
    expect(errors).toEqual([]);
});

test('narrower: the words go first, then the counts; wider again, they come back', async ({ page }) => {
    await open(page);
    const width = page.locator('#dsChoicesWidth');
    await width.fill('330');
    await expect(page.locator('#dsChoices')).toHaveAttribute('data-fit', 'counts');
    expect(await shown(page)).toEqual([[null, '180', true], [null, null, true], [null, '172', true], [null, '8', true], [null, '2', true]]);
    await page.locator('#dsChoicesBox').screenshot({ path: test.info().outputPath('choices-counts.png') });
    await width.fill('200');
    await expect(page.locator('#dsChoices')).toHaveAttribute('data-fit', 'icons');
    expect(await shown(page)).toEqual([[null, null, true], [null, null, true], [null, null, true], [null, null, true], [null, null, true]]);
    await page.locator('#dsChoicesBox').screenshot({ path: test.info().outputPath('choices-icons.png') });
    await width.fill('640');
    await expect(page.locator('#dsChoices')).toHaveAttribute('data-fit', 'full');
    // Never wider than its box
    const fits = await page.locator('#dsChoices').evaluate(el => el.scrollWidth <= el.clientWidth + 1);
    expect(fits).toBe(true);
});

test('counts tick in place: the same buttons, the new numbers', async ({ page }) => {
    await open(page);
    const before = await page.locator('#dsChoices .dbmn-choice').first().elementHandle();
    await page.locator('#dsChoicesCount').click();
    expect(await shown(page)).toEqual([['Requests', '205', true], ['Input', null, true], ['Completed', '194', true], ['Errors', '11', true], ['Links', '2', true]]);
    expect(await before.evaluate(b => b.isConnected)).toBe(true);
});

test('picked by a click or the arrow keys; a choice with no icon keeps its word', async ({ page }) => {
    await open(page);
    await page.locator('#dsChoices .dbmn-choice[data-choice="completed"]').click();
    await expect(page.locator('#dsChoicesSaid')).toHaveText('Showing: completed');
    await expect(page.locator('#dsChoices .dbmn-choice.is-on')).toHaveAttribute('data-choice', 'completed');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#dsChoices .dbmn-choice.is-on')).toHaveAttribute('data-choice', 'errors');
    await page.keyboard.press('Home');
    await expect(page.locator('#dsChoices .dbmn-choice.is-on')).toHaveAttribute('data-choice', 'requests');
    // Small: words only, all three showing
    await expect(page.locator('#dsChoicesSmall .dbmn-choice-label:visible')).toHaveText(['Raw', 'Render', 'Text']);
    await page.locator('#dsChoicesSmall .dbmn-choice[data-choice="render"]').click();
    await expect(page.locator('#dsChoicesSmall .dbmn-choice.is-on')).toHaveText('Render');
});
