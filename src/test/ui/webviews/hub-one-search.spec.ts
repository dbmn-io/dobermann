// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { test, expect, openList } from '../harness/fixtures';

// Dobermann issue 61: one search. The header's box is every list's search: the lists have no box of their own, the
// rail shows how many of each list's rows match, and a list the search is not part of has no count at all.
// Unpinned, the results drop under the box as before; with a list pinned open, that list is the answer.
test.describe('One search', () => {
    const choice = (section: string) => `.usearch-lists .dbmn-choice[data-choice="${section}"]`;

    test.beforeEach(async ({ dbmn }) => {
        const run = (id: string, status: string) => ({ id, endpointId: 'test-endpoint-002', endpointName: 'Minimal Test Endpoint', status, createdAt: '2026-11-23T10:00:00Z', completedAt: '2026-11-23T10:00:05Z' });
        dbmn.seed.transactions = [run('tx-ok', 'completed'), run('tx-bad', 'failed')] as typeof dbmn.seed.transactions;
    });

    test('the lists have no box of their own, and the rail no counts', async ({ dbmn, page }) => {
        await dbmn.openHub();
        for (const section of ['catalogue', 'transactions'] as const) {
            await openList(page, section);
            await expect(page.locator(`.hub-section[data-section="${section}"] .catalogue-search`)).toBeHidden();
        }
        await page.locator('#hubSearchTrigger').click();
        await page.locator('#usearchInput').fill('minimal');
        await expect(page.locator(choice('catalogue'))).toBeVisible();
        await expect(page.locator('.hub-nav .hub-nav-count')).toHaveCount(0);
    });

    test('unpinned: the lists with matches sit under the box; ↓ reaches them, → moves, Enter opens one with its matches', async ({ dbmn, page }) => {
        await dbmn.openHub();
        await page.locator('#hubSearchTrigger').click();
        const layer = page.locator('.usearch-layer');
        await expect(layer).toBeVisible();
        await expect(layer).not.toHaveClass(/is-lists/);
        const box = page.locator('#usearchInput');
        await box.fill('minimal');
        await expect(page.locator('.usearch-section[data-list="endpoints"] .catalogue-row')).toHaveCount(1);
        await expect(page.locator(choice('catalogue') + ' .dbmn-choice-count')).toHaveText('1');
        await expect(page.locator(choice('transactions') + ' .dbmn-choice-count')).toHaveText('2');
        await expect(page.locator(choice('compare')), 'no reports match: not offered').toBeHidden();

        // ↓ the lists, ↓ the first result, ↑ the lists again, ↑ the box
        await box.press('ArrowDown');
        await expect(page.locator(choice('catalogue'))).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(box).toBeFocused();
        await expect(page.locator('.usearch-item.is-active')).toHaveCount(1);
        await page.keyboard.press('ArrowUp');
        await expect(page.locator(choice('catalogue'))).toBeFocused();
        await expect(page.locator('.usearch-item.is-active')).toHaveCount(0);
        await page.keyboard.press('ArrowUp');
        await expect(box).toBeFocused();
        await expect(box).toHaveValue('minimal');

        // → History, Enter: History opens with just the matches, the box keeps the search
        await box.press('ArrowDown');
        await page.keyboard.press('ArrowRight');
        await expect(page.locator(choice('transactions'))).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(layer).toBeHidden();
        await expect(page.locator('.hub-section[data-section="transactions"]')).toBeVisible();
        await expect(page.locator('#transactionsList .tx-row')).toHaveCount(2);
        await expect(page.locator('#hubSearchTrigger .hub-usearch-trigger-label'), 'the closed box shows the search').toHaveText('minimal');
        // the keys are in History now: its first row, and ↓ ↑ move along it (James, 2026-12-15)
        const txRows = page.locator('#transactionsList .tx-row');
        await expect(txRows.nth(0)).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(txRows.nth(1)).toBeFocused();
        await page.keyboard.press('ArrowUp');
        await expect(txRows.nth(0)).toBeFocused();
    });

    test('pinned: the lists float under the box, the pinned one raised; the pinned list is the answer, and another is a click away', async ({ dbmn, page }) => {
        await dbmn.openHub();
        await openList(page, 'catalogue');
        await page.locator('#hubDrawerPin').click();
        await expect(page.locator('.hub-layout')).toHaveClass(/drawer-docked/);
        const rows = page.locator('#catalogueList .catalogue-row[data-endpoint-id]');
        expect(await rows.count()).toBeGreaterThan(1);

        await page.locator('#hubSearchTrigger').click();
        await expect(page.locator('.usearch-layer')).toHaveClass(/is-lists/);
        await expect(page.locator('.usearch-results')).toBeHidden();
        await page.locator('#usearchInput').fill('minimal');
        await expect(rows).toHaveCount(1);
        await expect(page.locator(choice('catalogue'))).toHaveClass(/is-on/);
        await expect(page.locator(choice('transactions') + ' .dbmn-choice-count')).toHaveText('2');

        await page.locator(choice('transactions')).click();
        await expect(page.locator('.hub-section[data-section="transactions"]')).toBeVisible();
        await expect(page.locator('.hub-layout'), 'still pinned').toHaveClass(/drawer-docked/);
        await expect(page.locator('#transactionsList .tx-row')).toHaveCount(2);
        // picked: the box closes, the search stays, and the keys are in the list
        await expect(page.locator('.usearch-layer')).toBeHidden();
        await expect(page.locator('#transactionsList .tx-row').first()).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(page.locator('#transactionsList .tx-row').nth(1)).toBeFocused();
    });

    test('a field a list does not have leaves it out of the search: not offered, and the list says so', async ({ dbmn, page }) => {
        await dbmn.openHub();
        await openList(page, 'catalogue');
        await page.locator('#hubDrawerPin').click();
        await page.locator('#hubSearchTrigger').click();
        await page.locator('#usearchInput').fill('@status=failed');
        await expect(page.locator(choice('transactions') + ' .dbmn-choice-count')).toHaveText('1');
        await expect(page.locator(choice('catalogue')), 'not offered').toBeHidden();
        await expect(page.locator('.hub-section[data-section="catalogue"] .hub-search-out-note')).toHaveText('Showing all endpoints: they can\u2019t be searched by @status.');
        const all = await page.locator('#catalogueList .catalogue-row[data-endpoint-id]').count();
        expect(all, 'every endpoint still shows').toBeGreaterThan(1);
        // a funnel on History's rail icon (filtered), none on Endpoints' (showing everything): James, 2026-12-15
        await expect(page.locator('.hub-nav-item[data-section="transactions"] .hub-nav-filter')).toBeVisible();
        await expect(page.locator('.hub-nav-item[data-section="transactions"]')).toHaveAttribute('title', 'History, filtered by @status=failed: 1 shown');
        await expect(page.locator('.hub-nav-item[data-section="catalogue"] .hub-nav-filter')).toHaveCount(0);
        await page.locator('#catalogueList').click({ position: { x: 5, y: 5 } });
        await expect(page.locator('.usearch-layer'), 'box closed').toBeHidden();
        await expect(page.locator('.hub-nav-item[data-section="transactions"] .hub-nav-filter'), 'and still there with the box closed').toBeVisible();

        // the funnel is the table's: a button that clears the search (James, 2026-12-15), and the list stays as it was
        const funnel = page.locator('.hub-nav-item[data-section="transactions"] .hub-nav-filter');
        await expect(funnel).toHaveAttribute('title', 'Clear the search (Shift+Esc)');
        await funnel.click();
        await expect(page.locator('.hub-nav .hub-nav-filter'), 'cleared: no funnels').toHaveCount(0);
        await expect(page.locator('#hubSearchTrigger .hub-usearch-trigger-label')).toHaveText('Search');
        await expect(page.locator('.hub-section[data-section="catalogue"]'), 'the list open stays open').toBeVisible();
        await expect(page.locator('.hub-section[data-section="catalogue"] .hub-search-out-note')).toBeHidden();

        // Shift+Esc clears it from anywhere: in a list, or in the box
        await page.locator('#hubSearchTrigger').click();
        await page.locator('#usearchInput').fill('@status=failed');
        await expect(funnel).toBeVisible();
        await page.locator('#catalogueList').click({ position: { x: 5, y: 5 } });
        await page.locator('#catalogueList .catalogue-row').first().focus();
        await page.keyboard.press('Shift+Escape');
        await expect(page.locator('.hub-nav .hub-nav-filter'), 'Shift+Esc in a list').toHaveCount(0);
        await page.locator('#hubSearchTrigger').click();
        await page.locator('#usearchInput').fill('@status=failed');
        await expect(funnel).toBeVisible();
        await page.keyboard.press('Shift+Escape');
        await expect(page.locator('#usearchInput'), 'Shift+Esc in the box').toHaveValue('');
        await expect(page.locator('.hub-nav .hub-nav-filter')).toHaveCount(0);
        await page.locator('#usearchInput').fill('@status=failed');

        await page.locator('#usearchInput').fill('');
        await expect(page.locator('.usearch-lists'), 'no search, no lists').toBeHidden();
        await expect(page.locator('.hub-section[data-section="catalogue"] .hub-search-out-note')).toBeHidden();
        await expect(page.locator('#catalogueList')).toBeVisible();
        await expect(page.locator('.hub-nav .hub-nav-filter'), 'no search, no funnels').toHaveCount(0);
    });

    test('the old lists\' saved searches join the one list, once; History has no Show setting', async ({ dbmn, page }) => {
        dbmn.seed.hubPreferences = { savedSearches: {
            universal: [{ name: 'Failed adjustments', text: 'adjust' }],
            endpoints: [{ name: 'Shipping', text: 'shipping' }],
            history: [{ name: 'Failed adjustments', text: '@status=failed' }, { name: 'Same text', text: 'adjust' }]
        } };
        await dbmn.openHub();
        await page.locator('#hubSearchTrigger').click();
        const names = page.locator('.usearch-section[data-list="saved"] .usearch-saved-name');
        await expect(names, 'a taken name gets its list after it; the same search is not added twice')
            .toHaveText(['Failed adjustments', 'Shipping', 'Failed adjustments (History)']);
        await expect(page.locator('#transactionsShow')).toHaveCount(0);
    });
});
