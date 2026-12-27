// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { test, expect } from '../harness/fixtures';

test.describe('Hub rail and page size', () => {
    // Issue #353: core.css pads every body; the Hub fills its webview, so it
    // must not be taller than the viewport (code could scroll the header away).
    test('the Hub is exactly as tall as its webview', async ({ dbmn, page }) => {
        await page.setViewportSize({ width: 900, height: 500 });
        await dbmn.openHub();
        await dbmn.settle();
        const [scrollHeight, viewport] = await page.evaluate(() => [document.scrollingElement!.scrollHeight, innerHeight]);
        expect(scrollHeight).toBe(viewport);
    });

    // Issue #293: in a short window rail icons keep their size; what doesn't
    // fit goes behind `…`, and Account / Settings stay put.
    test('a short rail moves items behind … instead of squashing them', async ({ dbmn, page }) => {
        await page.setViewportSize({ width: 900, height: 900 });
        await dbmn.openHub();
        await dbmn.settle();
        const more = page.locator('#hubNavMore');
        await expect(more).toBeHidden();
        const fullHeight = await page.locator('.hub-nav-item[data-section="environments"]').evaluate(el => el.getBoundingClientRect().height);

        await page.setViewportSize({ width: 900, height: 400 });
        await expect(more).toBeVisible();
        // (Logs, Account and Settings are pinned: they never move)
        for (const section of ['environments', 'logs', 'account', 'settings']) {
            const item = page.locator(`.hub-nav-item[data-section="${section}"]`);
            await expect(item).toBeVisible();
            expect(await item.evaluate(el => el.getBoundingClientRect().height)).toBe(fullHeight);
        }
        await expect(page.locator('.hub-nav-item[data-section="catalogue"]')).toBeHidden();
        await expect(page.locator('.hub-nav-item[data-section="importExport"]')).toBeHidden();

        await more.click();
        const popup = page.locator('#hubNavMorePopup');
        await expect(popup).toBeVisible();
        // Logs pinned beside Account and Settings, under the tab bar's corner, leaves room for one top item at this height
        await expect(popup.locator('.hub-env-popup-item')).toHaveText(['Endpoints', 'Objects', 'History', 'Reporting', 'Import / Export', 'AI']);
        // Import / Export is a screen of its own (dbmn-platform#482): its item asks the host for the tab
        await popup.locator('.hub-env-popup-item[data-section="importExport"]').click();
        await expect(popup).toBeHidden();
        expect((await dbmn.sent('openImportExport')).some(s => s.message.mode === 'import')).toBe(true);
        // A list behind … that is open: … carries the highlight
        await more.click();
        await popup.locator('.hub-env-popup-item[data-section="transactions"]').click();
        await expect(more).toHaveClass(/is-active/);

        // Room again: everything back on the rail, … gone
        await page.setViewportSize({ width: 900, height: 900 });
        await expect(more).toBeHidden();
        await expect(page.locator('.hub-nav-item[data-section="importExport"]')).toBeVisible();
    });
});
