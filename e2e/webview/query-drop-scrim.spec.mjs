/**
 * A run dragged from an unpinned History onto the query (James, 2026-12-16: "dragging is not working from History"):
 * the layer that dims the tab behind an open, unpinned list, and closes the list on a click, must let the pointer
 * through while a run is dragged, or the drop never reaches the query under it. The Hub's own stylesheet, its own
 * class names, and where the pointer lands.
 *
 *   npm run test:e2e:webview      (no backend needed)
 */
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const css = pathToFileURL(join(ROOT, 'src/webviews/shared/hub.css')).href;

test('unpinned list open: the layer takes a click; while a run is dragged, the pointer goes through to the tab', async ({ page: p }) => {
    // (a page of its own on disk: a blank page may not read a stylesheet from a file)
    const dir = join(ROOT, '.dev-local', 'query-drop-scrim');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'page.html'), `<!DOCTYPE html><link rel="stylesheet" href="${css}">
        <div class="hub-layout" id="layout"><div class="hub-drawer-scrim" id="scrim"></div></div>`);
    await p.goto(pathToFileURL(join(dir, 'page.html')).href);
    const takes = () => p.locator('#scrim').evaluate(n => getComputedStyle(n).pointerEvents);
    // (the stylesheet is read: no list open, the layer is off, by its own rule)
    expect(await p.locator('#scrim').evaluate(n => getComputedStyle(n).zIndex)).toBe('4');
    expect(await takes()).toBe('none');
    await p.evaluate(() => document.getElementById('layout').classList.add('drawer-open'));
    expect(await takes()).toBe('auto');
    await p.evaluate(() => document.body.classList.add('is-run-dragging'));
    expect(await takes()).toBe('none');
    await p.evaluate(() => document.body.classList.remove('is-run-dragging'));
    expect(await takes()).toBe('auto');
});
