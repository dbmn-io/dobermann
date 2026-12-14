// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { test, expect, openList } from '../harness/fixtures';

// Dobermann issue 61: one search. The header's box is every list's search: the lists have no box of their own, the
// rail shows how many of each list's rows match, and a list the search is not part of has no count at all.
// Unpinned, the results drop under the box as before; with a list pinned open, that list is the answer.
test.describe('One search', () => {
    const rail = (section: string) => `.hub-nav-item[data-section="${section}"]`;
    const count = (section: string) => `.hub-nav-item[data-section="${section}"] .hub-nav-count`;

    test.beforeEach(async ({ dbmn }) => {
        const run = (id: string, status: string) => ({ id, endpointId: 'test-endpoint-002', endpointName: 'Minimal Test Endpoint', status, createdAt: '2026-11-23T10:00:00Z', completedAt: '2026-11-23T10:00:05Z' });
        dbmn.seed.transactions = [run('tx-ok', 'completed'), run('tx-bad', 'failed')] as typeof dbmn.seed.transactions;
    });

    test('the lists have no box of their own', async ({ dbmn, page }) => {
        await dbmn.openHub();
        for (const section of ['catalogue', 'transactions'] as const) {
            await openList(page, section);
            await expect(page.locator(`.hub-section[data-section="${section}"] .catalogue-search`)).toBeHidden();
        }
    });

    test('unpinned: the results drop under the box, and the rail counts each list; closed, the lists hold the search', async ({ dbmn, page }) => {
        await dbmn.openHub();
        await page.locator('#hubSearchTrigger').click();
        const layer = page.locator('.usearch-layer');
        await expect(layer).toBeVisible();
        await expect(layer).not.toHaveClass(/is-lists/);
        await page.locator('#usearchInput').fill('minimal');
        await expect(page.locator('.usearch-section[data-list="endpoints"] .catalogue-row')).toHaveCount(1);
        await expect(page.locator(count('catalogue'))).toHaveText('1');
        await expect(page.locator(count('transactions'))).toHaveText('2');
        await expect(page.locator(count('compare'))).toHaveText('0');
        await expect(page.locator(rail('compare'))).toHaveClass(/is-search-none/);

        // (a click away closes it; Escape would clear the text first, the box's own rule)
        await page.mouse.click(700, 650);
        await expect(layer).toBeHidden();
        await expect(page.locator('#hubSearchTrigger .hub-usearch-trigger-label'), 'the closed box shows the search').toHaveText('minimal');
        await openList(page, 'catalogue');
        await expect(page.locator('#catalogueList .catalogue-row[data-endpoint-id]')).toHaveCount(1);
        await expect(page.locator(count('catalogue')), 'the counts stay').toHaveText('1');
    });

    test('pinned: the box drops nothing and the pinned list is the answer; the other lists are still counted', async ({ dbmn, page }) => {
        await dbmn.openHub();
        await openList(page, 'catalogue');
        await page.locator('#hubDrawerPin').click();
        await expect(page.locator('.hub-layout')).toHaveClass(/drawer-docked/);
        const rows = page.locator('#catalogueList .catalogue-row[data-endpoint-id]');
        const all = await rows.count();
        expect(all).toBeGreaterThan(1);

        await page.locator('#hubSearchTrigger').click();
        await expect(page.locator('.usearch-layer')).toHaveClass(/is-lists/);
        await expect(page.locator('.usearch-results')).toBeHidden();
        await page.locator('#usearchInput').fill('minimal');
        await expect(rows).toHaveCount(1);
        await expect(page.locator('.hub-layout'), 'the list stays open').toHaveClass(/drawer-open/);
        await expect(page.locator(count('catalogue'))).toHaveText('1');
        await expect(page.locator(count('transactions'))).toHaveText('2');

        // A click in the list goes to it, and closes the box; the search stays
        await page.locator('#catalogueList').click({ position: { x: 5, y: 5 } });
        await expect(page.locator('.usearch-layer')).toBeHidden();
        await expect(rows).toHaveCount(1);
    });

    test('a field a list does not have leaves it out of the search: no count, and it says so', async ({ dbmn, page }) => {
        await dbmn.openHub();
        await openList(page, 'catalogue');
        await page.locator('#hubDrawerPin').click();
        await page.locator('#hubSearchTrigger').click();
        await page.locator('#usearchInput').fill('@status=failed');
        await expect(page.locator(count('transactions'))).toHaveText('1');
        await expect(page.locator(count('catalogue')), 'no count, not a 0').toBeHidden();
        await expect(page.locator(rail('catalogue'))).toHaveClass(/is-search-out/);
        await expect(page.locator('.hub-section[data-section="catalogue"] .hub-search-out-note')).toHaveText('Endpoints can’t be searched by @status.');
        await expect(page.locator('#catalogueList')).toBeHidden();

        await page.locator('#usearchInput').fill('');
        await expect(page.locator(count('catalogue')), 'no search, no counts').toBeHidden();
        await expect(page.locator('.hub-section[data-section="catalogue"] .hub-search-out-note')).toBeHidden();
        await expect(page.locator('#catalogueList')).toBeVisible();
    });
});
