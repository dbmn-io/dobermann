// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { test, expect } from '../harness/fixtures';
import type { Page } from '@playwright/test';

// The Settings page (James, 2026-12-28): a tab a subject, a line a setting, Systems a table (hub/hub-settings.js)
const open = async (page: Page, tab?: string) => {
    await page.locator('.hub-nav-item[data-section="settings"]').click();
    if (tab) await page.locator('#settingsTabs').getByRole('tab', { name: tab }).click();
};
const row = (page: Page, name: string) => page.locator('#hubSystemsTable tbody tr', { has: page.locator('td[data-col="name"]', { hasText: new RegExp(`^${name}`) }) });
const lastName = (page: Page) => page.locator('#hubSystemsTable tbody tr').last().locator('td[data-col="name"]');

test.describe('Settings', () => {
    test('a tab shows its own settings, and each fits without scrolling', async ({ dbmn, page }) => {
        await dbmn.openHub();
        await open(page);
        const panes = page.locator('[data-settings-pane]:visible');
        await expect(panes).toHaveAttribute('data-settings-pane', 'runs');
        for (const [name, id, control] of [['Lists', 'lists', '#catalogueGroupBy'], ['Appearance', 'appearance', '#showDesignSystem'], ['Systems', 'systems', '#hubSystemsTable'], ['Storage', 'storage', '#logsKeepDays'], ['Runs', 'runs', '#maxCsvRows']]) {
            await open(page, name);
            await expect(panes).toHaveCount(1);
            await expect(panes).toHaveAttribute('data-settings-pane', id);
            if (id !== 'appearance') await expect(page.locator(control)).toBeVisible();
            expect(await page.locator('.hub-settings').evaluate(el => el.scrollHeight <= el.clientHeight), name).toBe(true);
        }
        // Not offered by this host: no tab
        await expect(page.locator('#settingsTabs').getByRole('tab', { name: 'AI assistant' })).toBeHidden();
    });

    test('the footer says whether a number typed is saved', async ({ dbmn, page }) => {
        await dbmn.openHub();
        await open(page);
        const status = page.locator('#settingsStatus');
        await expect(status).toHaveText('Saved');
        await page.locator('#maxCsvRows').fill('0');
        await expect(status).toHaveText('Not saved: 1 or more');
        await page.locator('#maxCsvRows').fill('250');
        await expect(status).toHaveText('Saved');
        expect((await dbmn.waitForSent('setDbmnSetting')).message).toMatchObject({ key: 'execution.maxCsvRows', value: 250 });
    });

    test('Systems: a name and a Type typed in the last row makes one; a name typed over renames it', async ({ dbmn, page }) => {
        await dbmn.openHub();
        await open(page, 'Systems');
        await lastName(page).click();
        await page.keyboard.type('Reports');
        await page.keyboard.press('Enter');
        await expect(page.locator('#settingsStatus')).toHaveText('Choose a Type to add reports');
        await page.keyboard.type('Postgre');
        await page.keyboard.press('Enter');
        expect((await dbmn.waitForSent('createSystem')).message).toMatchObject({ name: 'reports', systemType: 'postgresql' });
        await expect(row(page, 'reports')).toHaveCount(1);
        await expect(row(page, 'reports').locator('td[data-col="type"]')).toHaveText('PostgreSQL');
        await expect(lastName(page)).toHaveText('');
        await expect(page.locator('#settingsStatus')).toHaveText('Saved');

        await row(page, 'reports').locator('td[data-col="name"]').click();
        await page.keyboard.press('Control+A');
        await page.keyboard.type('billing');
        await page.keyboard.press('Enter');
        expect((await dbmn.waitForSent('renameSystem')).message).toMatchObject({ newName: 'billing' });
        await expect(row(page, 'billing')).toHaveCount(1);
        expect(await dbmn.sent('createSystem')).toHaveLength(1);
    });

    test('Systems: a name that can\'t be is refused, and the one it had stays', async ({ dbmn, page }) => {
        await dbmn.openHub();
        await open(page, 'Systems');
        const name = row(page, 'dbmn').locator('td[data-col="name"]');
        await name.click();
        await page.keyboard.press('Control+A');
        await page.keyboard.type('two words');
        await page.keyboard.press('Enter');
        await expect(page.locator('.dbmn-toast')).toContainText('lowercase letters and digits only');
        await expect(row(page, 'dbmn')).toHaveCount(1);
        expect(await dbmn.sent('renameSystem')).toHaveLength(0);
    });

    test('Systems: one in use is merged, an unused one deleted, a Standard one neither', async ({ dbmn, page }) => {
        dbmn.seed.systems.push({ ...dbmn.seed.systems[0], id: 'spare', name: 'spare' }, { ...dbmn.seed.systems[0], id: 'std', name: 'standardone', scope: 'global' } as never);
        await dbmn.openHub();
        await open(page, 'Systems');
        await row(page, 'spare').hover();
        await row(page, 'spare').getByRole('button', { name: 'Delete spare' }).click();
        expect((await dbmn.waitForSent('deleteSystem')).message).toMatchObject({ systemId: 'spare' });
        await expect(row(page, 'standardone')).toContainText('Standard');
        await expect(row(page, 'standardone').getByRole('button')).toHaveCount(0);
        await row(page, 'dbmn').hover();
        await row(page, 'dbmn').getByRole('button', { name: /^Merge/ }).click();
        await expect(page.locator('dialog, .dbmn-modal').filter({ hasText: 'Merge System' }).first()).toBeVisible();
    });

    test('a list opened over Systems covers the table, its heading too', async ({ dbmn, page }) => {
        await dbmn.openHub();
        await open(page, 'Systems');
        const head = (await page.locator('#hubSystemsTable th[data-col="name"], #hubSystemsTable thead th').first().boundingBox())!;
        await page.locator('.hub-nav-item[data-section="environments"]').click();
        await dbmn.settle();
        const drawer = (await page.locator('.hub-main').boundingBox())!;
        expect(head.x, 'the panel is over the heading').toBeLessThan(drawer.x + drawer.width);
        const at = { x: (Math.max(head.x, drawer.x) + Math.min(head.x + head.width, drawer.x + drawer.width)) / 2, y: head.y + head.height / 2 };
        expect(await page.evaluate(p => !!document.elementFromPoint(p.x, p.y)?.closest('.hub-main'), at)).toBe(true);
    });

    test('narrow, a setting\'s help goes under its control and nothing runs off the side', async ({ dbmn, page }) => {
        await page.setViewportSize({ width: 520, height: 900 });
        await dbmn.openHub();
        await open(page);
        const control = await page.locator('#maxCsvRows').boundingBox();
        const help = await page.locator('.hub-setting-row:has(#maxCsvRows) .hub-setting-help').boundingBox();
        expect(help!.y).toBeGreaterThan(control!.y + control!.height - 1);
        expect(await page.locator('.hub-settings').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    });
});
