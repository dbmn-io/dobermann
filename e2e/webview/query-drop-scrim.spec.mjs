/**
 * A run dragged from an unpinned History onto the query (James, 2026-12-16: "dragging is not working from History"):
 * the layer that dims the tab behind an open, unpinned list, and closes the list on a click, must let the pointer
 * through while a run is dragged, or the drop never reaches the query under it. The Hub's own stylesheet, its own
 * class names, and where the pointer lands.
 *
 *   npm run test:e2e:webview      (no backend needed)
 */
import { test, expect } from '@playwright/test';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const css = pathToFileURL(join(ROOT, 'src/webviews/shared/hub.css')).href;

test('unpinned list open: the layer takes a click; while a run is dragged, the pointer goes through to the tab', async ({ page: p }) => {
    await p.setContent(`<link rel="stylesheet" href="${css}">
        <div class="hub-layout drawer-open"><div class="hub-drawer-scrim" id="scrim"></div></div>`);
    const takes = () => p.locator('#scrim').evaluate(n => getComputedStyle(n).pointerEvents);
    expect(await takes()).toBe('auto');
    await p.evaluate(() => document.body.classList.add('is-run-dragging'));
    expect(await takes()).toBe('none');
    await p.evaluate(() => document.body.classList.remove('is-run-dragging'));
    expect(await takes()).toBe('auto');
});
