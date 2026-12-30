// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { test, expect } from '../harness/fixtures';
import type { Page } from '@playwright/test';

// The AI page (James, 2026-12-28: "getting this separate AI rail"): hub/hub-ai.js
const ADDRESS = 'https://api.example.test/functions/v1/assistant';
const give = (page: Page, assistant: object | null, signedIn = true) => page.evaluate(([a, s]) => (window as never as { HubAi: { update(a: unknown, s: unknown): void } }).HubAi.update(a, s), [assistant, signedIn] as const);
const did = (page: Page, deeds: object[]) => page.evaluate(d => (window as never as { HubAi: { activity(d: unknown): void } }).HubAi.activity(d), deeds);
const rail = (page: Page) => page.locator('.hub-nav-item[data-section="ai"]');
const experimental = async (page: Page) => {
    await page.locator('.hub-nav-item[data-section="settings"]').click();
    await page.locator('#settingsTabs').getByRole('tab', { name: 'Experimental' }).click();
};
/** The switch (its box is drawn over), as a user flicks it. */
const flick = (page: Page) => page.locator('.hub-toggle:has(#experimentalAi)').click();
const open = async (page: Page) => {
    await experimental(page);
    await flick(page);
    await rail(page).click();
};
const way = (page: Page, name: string) => page.locator('#aiWays').getByRole('tab', { name, exact: true }).click();

// Experimental (James, 2026-12-30): nothing of AI shows until Settings → Experimental → AI is on
test.describe('AI', () => {
    test('off until it is switched on in Settings; off again, its page closes', async ({ dbmn, page }) => {
        await dbmn.openHub();
        await expect(rail(page)).toBeHidden();
        await expect(page.locator('[data-home-section="ai"]')).toBeHidden();
        await experimental(page);
        await expect(page.locator('#experimentalAi')).not.toBeChecked();
        await flick(page);
        expect((await dbmn.waitForSent('setDbmnSetting')).message).toMatchObject({ key: 'experimental.ai', value: true });
        await expect(rail(page)).toBeVisible();
        await expect(rail(page).locator('.hub-nav-flask svg')).toBeVisible();
        await rail(page).click();
        await expect(page.locator('.hub-section[data-section="ai"]')).toBeVisible();
        await page.locator('.hub-section[data-section="ai"] [data-open-experimental]').click();
        await expect(page.locator('#experimentalAi')).toBeChecked();
        await flick(page);
        await expect(rail(page)).toBeHidden();
        await expect(page.locator('.hub-section[data-section="ai"]')).toBeHidden();
        await expect(page.locator('#experimentalAi'), 'Settings stays').not.toBeChecked();
    });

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
        await expect(page.locator('#aiStatus'), 'a key nobody has used isn\'t connected').toHaveText('1 connected');
        await expect(page.locator('#aiTable tbody tr', { hasText: 'Claude' })).toContainText('Connected, last call');
        const codex = page.locator('#aiTable tbody tr', { hasText: 'Codex' });
        await expect(codex).toContainText('Waiting for its first call');
        await codex.hover();
        await codex.getByRole('button').click();
        expect((await dbmn.waitForSent('removeAssistantKey')).message).toMatchObject({ id: 'k2' });
        expect(await page.locator('.hub-section[data-section="ai"] .hub-settings').evaluate(el => el.scrollHeight <= el.clientHeight), 'fits without scrolling').toBe(true);
    });

    test('the steps stay until an AI calls, then fold away; Connect another AI brings them back', async ({ dbmn, page }) => {
        await dbmn.openHub();
        await open(page);
        const key = { id: 'k1', name: 'Claude', createdAt: '2026-12-28T01:00:00Z' };
        await give(page, { address: ADDRESS, keys: [key] });
        await expect(page.locator('#aiStatus')).toHaveText('Waiting for Claude\'s first call');
        await expect(page.locator('#aiSteps')).toBeVisible();
        await expect(page.locator('#aiAnother')).toBeHidden();
        await expect(page.locator('#aiActivity')).toBeHidden();

        await did(page, [{ at: Date.now(), who: 'Claude', key: 'k1', tool: 'look', did: 'Looked at what is here', result: 'Done', tone: 'ok' }]);
        await expect(page.locator('#aiStatus')).toHaveText('Claude is working');
        await expect(page.locator('#aiTable tbody tr')).toContainText('Working now');
        await expect(page.locator('#aiSteps')).toBeHidden();
        await page.locator('#aiAnother').click();
        await expect(page.locator('#aiSteps')).toBeVisible();
        await page.locator('#aiAnother').click();
        await expect(page.locator('#aiSteps')).toBeHidden();
    });

    test('what an AI did is listed; a line opens its run or endpoint; only a failure is coloured', async ({ dbmn, page }) => {
        await dbmn.openHub();
        await open(page);
        await give(page, { address: ADDRESS, keys: [{ id: 'k1', name: 'Claude', createdAt: '2026-12-28T01:00:00Z', lastUsedAt: '2026-12-28T02:00:00Z' }] });
        const at = Date.parse('2026-12-28T02:00:00Z');
        await did(page, [
            { at: at + 2, who: 'Claude', key: 'k1', tool: 'run_batch', did: 'Tried to run Create carrier on UAT', result: 'Refused: Training Ground only', tone: 'refused' },
            { at: at + 1, who: 'Claude', key: 'k1', tool: 'run_batch', did: 'Ran Create carrier on the Training Ground', result: '48 completed, 2 failed', tone: 'error', run: { id: 'batch_1', isBatch: true } },
            { at, who: 'Claude', key: 'k1', tool: 'save_endpoint', did: 'Added endpoint Create carrier', result: 'Done', tone: 'ok', endpointId: 'e1' }
        ]);
        const lines = page.locator('#aiActivityTable .dbmn-table-body tr:not(.dbmn-table-spacer)');
        await expect(lines).toHaveCount(3);
        await expect(page.locator('.hub-ai-failed')).toHaveText(['48 completed, 2 failed']);
        await lines.nth(1).locator('td').nth(2).click();
        expect((await dbmn.waitForSent('openTransaction')).message).toMatchObject({ id: 'batch_1', isBatch: true });
        await lines.nth(2).locator('td').nth(2).click();
        expect((await dbmn.waitForSent('openEndpointAsTab')).message).toMatchObject({ endpointId: 'e1' });
    });
});
