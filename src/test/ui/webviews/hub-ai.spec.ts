// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { test, expect } from '../harness/fixtures';
import type { Page } from '@playwright/test';

// The AI page (James, 2026-12-28: "getting this separate AI rail"): hub/hub-ai.js
const ADDRESS = 'https://api.example.test/functions/v1/assistant';
const give = (page: Page, assistant: object | null, signedIn = true) => page.evaluate(([a, s]) => (window as never as { HubAi: { update(a: unknown, s: unknown): void } }).HubAi.update(a, s), [assistant, signedIn] as const);
const open = (page: Page) => page.locator('.hub-nav-item[data-section="ai"]').click();
const way = (page: Page, name: string) => page.locator('#aiWays').getByRole('tab', { name, exact: true }).click();

test.describe('AI', () => {
    test('signed out, it asks for a sign-in; signed in, it shows the steps', async ({ dbmn, page }) => {
        await dbmn.openHub();
        await open(page);
        await give(page, null, false);
        await expect(page.locator('#aiConnect')).toBeHidden();
        await page.locator('#aiSignIn').click();
        await dbmn.waitForSent('signIn');
        await give(page, { address: ADDRESS, keys: [] });
        await expect(page.locator('#aiSignedOut')).toBeHidden();
        await expect(page.locator('[data-ai-way]:visible')).toHaveAttribute('data-ai-way', 'claude');
        await expect(page.locator('[data-ai-address]:visible')).toHaveText(ADDRESS);
        await expect(page.locator('#aiStatus')).toHaveText('Nothing connected');
    });

    test('a key is made, then copied, and is never on the page', async ({ dbmn, page }) => {
        await dbmn.openHub();
        await open(page);
        await give(page, { address: ADDRESS, keys: [] });
        for (const [name, id, what] of [['Claude', 'claude', 'key'], ['Claude Code', 'code', 'command'], ['Another AI', 'other', 'key']]) {
            await way(page, name);
            const pane = page.locator('[data-ai-way]:visible');
            await expect(pane.locator(`[data-ai-copy="${what}"]`)).toBeHidden();
            if (id === 'other') {
                await pane.locator('[data-ai-make]').click();
                await expect(page.locator('#aiKeyName'), 'a name first').toBeFocused();
                await page.locator('#aiKeyName').fill('Codex');
            }
            await pane.locator('[data-ai-make]').click();
            await expect.poll(async () => (await dbmn.sent('makeAssistantKey')).map(s => s.message)).toContainEqual(expect.objectContaining({ way: id, name: id === 'other' ? 'Codex' : name }));
            await page.evaluate(w => window.postMessage({ type: 'assistantKeyMade', way: w, ok: true }, '*'), id);
            await pane.locator(`[data-ai-copy="${what}"]`).click();
            await expect.poll(async () => (await dbmn.sent('copyAssistant')).map(s => s.message)).toContainEqual(expect.objectContaining({ what, way: id }));
        }
        expect(await page.content()).not.toContain('dbmn_ai_');
    });

    test('what is connected is listed, and can be removed', async ({ dbmn, page }) => {
        await dbmn.openHub();
        await open(page);
        await give(page, { address: ADDRESS, keys: [{ id: 'k1', name: 'Claude', createdAt: '2026-12-28T01:00:00Z', lastUsedAt: '2026-12-28T02:00:00Z' }, { id: 'k2', name: 'Codex', createdAt: '2026-12-28T01:00:00Z' }] });
        await expect(page.locator('#aiStatus')).toHaveText('2 connected');
        const codex = page.locator('#aiTable tbody tr', { hasText: 'Codex' });
        await expect(codex).toContainText('Not used yet');
        await codex.hover();
        await codex.getByRole('button').click();
        expect((await dbmn.waitForSent('removeAssistantKey')).message).toMatchObject({ id: 'k2' });
        expect(await page.locator('.hub-section[data-section="ai"] .hub-settings').evaluate(el => el.scrollHeight <= el.clientHeight), 'fits without scrolling').toBe(true);
    });
});
