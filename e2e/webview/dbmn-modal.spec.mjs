// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * DbmnModal (shared/dbmn-modal.js): one modal at a time, but a value opened in full
 * (cell-detail.js) opens over the dialog it came from and goes back to it.
 */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = rel => readFileSync(join(ROOT, 'src/webviews', rel), 'utf8');
const STYLES = ['shared/atomic.css', 'shared/core.css', 'shared/modals.css', 'shared/console.css'];
const SCRIPTS = ['shared/icons.js', 'shared/value-formatter.js', 'shared/dbmn-modal.js', 'shared/dbmn-clipboard.js', 'shared/cell-detail.js'];
const html = `<!doctype html><html><head>
<style>:root{--vscode-foreground:#ccc;--vscode-editor-background:#1e1e1e;--vscode-panel-border:#444;--vscode-input-background:#2a2a2a}
${STYLES.map(read).join('\n')}
body{margin:0;background:#1e1e1e;color:#ccc;font:13px sans-serif}</style>
${SCRIPTS.map(rel => `<script>${read(rel)}</script>`).join('\n')}</head><body>
<button id="opener" type="button">Open</button>
<script>
  window.answers = [];
  window.openRows = () => {
      const body = document.createElement('div');
      const cell = document.createElement('button');
      cell.type = 'button'; cell.id = 'cell'; cell.textContent = 'a long value';
      cell.addEventListener('click', () => window.CellDetail.open('{"a":1,"b":[1,2,3]}', { title: 'description' }));
      body.append(cell);
      window.DbmnModal.show({ title: 'inventory rows', body, size: 'lg', actions: [{ id: 'close', label: 'Close', variant: 'secondary' }] })
          .then(a => window.answers.push(a.actionId));
  };
  document.getElementById('opener').addEventListener('click', () => window.openRows());
</script></body></html>`;

const rowsDialog = page => page.locator('.dbmn-modal', { hasText: 'inventory rows' });
const valueWindow = page => page.locator('.dbmn-modal-cell-detail');

test('a value opened in full from a dialog opens over it, and closing it goes back to that dialog', async ({ page }) => {
    await page.setContent(html);
    await page.locator('#opener').click();
    await expect(rowsDialog(page)).toBeVisible();
    await page.locator('#cell').click();
    await expect(valueWindow(page)).toBeVisible();
    // The dialog waits behind it, untouched
    await expect(rowsDialog(page)).toHaveCount(1);
    expect(await page.evaluate(() => window.answers)).toEqual([]);
    // Its × closes it alone; focus is back on the cell it came from
    await valueWindow(page).locator('.dbmn-modal-close').click();
    await expect(valueWindow(page)).toHaveCount(0);
    await expect(rowsDialog(page)).toBeVisible();
    await expect(page.locator('#cell')).toBeFocused();
    // Escape too closes only the one on top
    await page.locator('#cell').click();
    await expect(valueWindow(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(valueWindow(page)).toHaveCount(0);
    await expect(rowsDialog(page)).toBeVisible();
    expect(await page.evaluate(() => window.answers)).toEqual([]);
    // Then the dialog's own Close closes it, as before
    await rowsDialog(page).locator('[data-action-id="close"]').click();
    await expect(rowsDialog(page)).toHaveCount(0);
    expect(await page.evaluate(() => window.answers)).toEqual(['close']);
});

test('a dialog shown without `over` still replaces every open one, those under it included', async ({ page }) => {
    await page.setContent(html);
    await page.locator('#opener').click();
    await page.locator('#cell').click();
    await expect(valueWindow(page)).toBeVisible();
    await page.evaluate(() => { window.DbmnModal.show({ title: 'something else', body: 'new' }).then(a => window.answers.push(a.actionId)); });
    await expect(page.locator('.dbmn-modal')).toHaveCount(1);
    await expect(page.locator('.dbmn-modal', { hasText: 'something else' })).toBeVisible();
    expect(await page.evaluate(() => window.answers)).toEqual(['dismiss']);
    await page.keyboard.press('Escape');
    await expect(page.locator('.dbmn-modal')).toHaveCount(0);
});

test('choices: a few set values as buttons, the one given chosen, a click or the arrow keys change it, read as the field (James, 2026-12-10: Threads "as buttons, NOT drop down")', async ({ page }) => {
    await page.setContent(html);
    await page.evaluate(() => {
        window.DbmnModal.show({
            title: 'Execute',
            fields: [{ id: 'threads', type: 'choices', label: 'Threads', value: '16', options: [1, 2, 4, 8, 16].map(n => ({ value: String(n), label: String(n) })) }],
            actions: [{ id: 'cancel', label: 'Cancel', variant: 'secondary' }, { id: 'execute', label: 'Execute', variant: 'primary' }]
        }).then(a => window.answers.push(a));
    });
    const choice = n => page.locator('.dbmn-modal-choices button', { hasText: new RegExp(`^${n}$`) });
    await expect(page.locator('.dbmn-modal-choices button')).toHaveText(['1', '2', '4', '8', '16']);
    await expect(page.locator('.dbmn-modal-choices')).toHaveAttribute('role', 'radiogroup');
    await expect(choice(16)).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('.dbmn-modal select')).toHaveCount(0);
    // One line, the buttons joined
    const tops = await page.locator('.dbmn-modal-choices button').evaluateAll(bs => bs.map(b => Math.round(b.getBoundingClientRect().top)));
    expect(new Set(tops).size).toBe(1);
    await choice(4).click();
    await expect(choice(4)).toHaveAttribute('aria-checked', 'true');
    await expect(choice(16)).toHaveAttribute('aria-checked', 'false');
    await page.keyboard.press('ArrowLeft');
    await expect(choice(2)).toHaveAttribute('aria-checked', 'true');
    await expect(choice(2)).toBeFocused();
    // Text on every button reads against what is behind it, chosen or not
    for (const n of [1, 2, 16]) {
        const ratio = await choice(n).evaluate(b => {
            const rgb = c => (c.match(/[\d.]+/g) || []).slice(0, 4).map(Number);
            const lum = ([r, g, bl]) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(bl); };
            const back = el => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c.length && (c[3] === undefined || c[3] > 0)) return c; } return [30, 30, 30]; };
            const a = lum(rgb(getComputedStyle(b).color)), bg = lum(back(b));
            return (Math.max(a, bg) + 0.05) / (Math.min(a, bg) + 0.05);
        });
        expect(ratio, `button ${n}`).toBeGreaterThanOrEqual(4.5);
    }
    await page.locator('.dbmn-modal button', { hasText: /^Execute$/ }).click();
    await expect.poll(() => page.evaluate(() => window.answers.length)).toBe(1);
    expect(await page.evaluate(() => window.answers[0].fields)).toEqual({ threads: '2' });
});
