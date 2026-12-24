/**
 * A menu opened while a screen slides in stays where it opened (2026-12-24): `body.editor-slide-in` animates a transform
 * on <body>, which makes body the box a fixed menu is placed against, so the menu slid with it and landed by the body's
 * scroll; a scroll then closed it. The object page's variant menu closed as it opened, right after its tab was shown.
 *
 *   npm run test:e2e:webview      (no backend needed)
 */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = rel => readFileSync(join(ROOT, 'src/webviews', rel), 'utf8');

const html = `<!doctype html><html><head>
<style>${['shared/atomic.css', 'shared/core.css', 'shared/modals.css'].map(read).join('\n')}
  /* (slow, so the menu opens while it runs) */ body.editor-slide-in { animation-duration: 3s; }</style>
<script>${read('shared/icons.js')}</script><script>${read('shared/dbmn-context-menu.js')}</script>
</head><body class="editor-slide-in"><div style="height:2000px"><button id="anchor" style="margin:200px 40px">Variants</button></div></body></html>`;

test('a menu opened while body slides in does not move, and stays open', async ({ page }) => {
    await page.setContent(html);
    await page.evaluate(() => { document.scrollingElement.scrollTop = 0; });
    expect(await page.evaluate(() => document.body.getAnimations().length), 'the slide is running').toBeGreaterThan(0);
    await page.evaluate(() => window.DbmnContextMenu.show(document.getElementById('anchor'), [{ id: 'a', label: 'Create PO' }, { id: 'b', label: 'Cancel PO' }], () => undefined));
    const item = page.locator('.dbmn-context-menu-item', { hasText: 'Create PO' });
    const at = await item.boundingBox();
    await page.waitForTimeout(400);
    const later = await item.boundingBox();
    expect(Math.abs(later.x - at.x), 'the item did not slide').toBeLessThan(1);
    expect(Math.abs(later.y - at.y)).toBeLessThan(1);
    expect(await page.evaluate(() => window.DbmnContextMenu.isOpen)).toBe(true);
    await item.click();
    expect(await page.evaluate(() => window.DbmnContextMenu.isOpen), 'chosen: closed').toBe(false);
});
