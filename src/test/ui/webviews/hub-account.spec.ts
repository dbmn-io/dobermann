// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { test, expect } from '../harness/fixtures';
import type { Page } from '@playwright/test';
import { puppySchoolCourse } from '../../../services/badges/puppy-school';
import { catalogueStorageInfo, offlineCatalogueStorageInfo } from '../../../services/catalogue/catalogue-location';

// The Account page (James, 2026-12-29): Profile, Storage, Stats, Achievements (hub/account-frontend.js)
const LESSONS = [['ps_lesson_1', 'Shake', 'First Contact'], ['ps_lesson_2', 'Fetch', 'The Big Load'], ['ps_lesson_3', 'Roll Over', 'Handling Errors'], ['ps_lesson_4', 'Speak', 'Reporting'], ['ps_lesson_5', 'Jump', 'Your Own Template']];
function badges(done: number) {
    const earned = (i: number) => (i < done ? `2026-12-${String(3 + i * 2).padStart(2, '0')}T02:00:00Z` : null);
    const graduatedAt = done === 6 ? earned(5) : null;
    const state = {
        badges: [
            ...LESSONS.map(([id, name, lesson], i) => ({ id, name, description: `Puppy School Lesson ${i + 1} — ${lesson}`, category: 'puppy_school', earnedAt: earned(i) })),
            { id: 'ps_graduate', name: 'Puppy School Graduate', description: 'Complete all five Puppy School lessons', category: 'puppy_school', earnedAt: graduatedAt }
        ],
        puppySchool: { completed: LESSONS.slice(0, done).map((_, i) => `lesson_${i + 1}`), total: 5, nextLesson: done < 5 ? `lesson_${done + 1}` : null, graduatedAt }
    };
    return { type: 'badgeStateUpdate', state: { ...state, unseen: [] }, captions: {}, progressLabel: '', actionLabel: done === 6 ? 'Revisit Puppy School' : done ? 'Continue Puppy School' : 'Start Puppy School', course: puppySchoolCourse(state) };
}
const signedIn = {
    type: 'authStateUpdate', isAuthenticated: true, displayName: 'Sam Taylor', email: 'sam@example.com', connectivityStatus: 'ok', usage: { weekStart: '2026-12-28' },
    telemetryStats: { weekly: { apiCalls: 4218, batchRuns: 37, rowsProcessed: 61940, totalExecutionTimeMs: 2712000 }, alltime: { apiCalls: 318402, batchRuns: 2164, rowsProcessed: 5120388, totalExecutionTimeMs: 401400000 } }
};
type Dbmn = { openHub(): Promise<unknown>; push(message: Record<string, unknown>): Promise<unknown> };
async function open(dbmn: Dbmn, page: Page, auth: Record<string, unknown> = signedIn, done = 3): Promise<void> {
    await dbmn.openHub();
    await page.locator('.hub-nav-item[data-section="account"]').click();
    await dbmn.push(auth);
    await dbmn.push(badges(done));
    await dbmn.push({ type: 'statsRefreshing', refreshing: false });
}
const tab = (page: Page, name: string) => page.locator('#accountTabs').getByRole('tab', { name }).click();
const panes = (page: Page) => page.locator('[data-account-pane]:visible');

test.describe('Account', () => {
    test('Profile: who you are with your latest badge, and the course under way with what is next', async ({ dbmn, page }) => {
        await open(dbmn, page);
        await expect(panes(page)).toHaveAttribute('data-account-pane', 'profile');
        await expect(page.locator('#account-initials')).toHaveText('ST');
        await expect(page.locator('#account-badge svg')).toHaveCount(1);
        await expect(page.locator('#account-email')).toHaveText('sam@example.com');
        await expect(page.locator('#course-heading')).toHaveText('Courses under way');
        await expect(page.locator('#puppy-school-progress')).toHaveText('3 of 5 lessons done');
        await expect(page.locator('#course-lessons li.is-done')).toHaveCount(3);
        await expect(page.locator('#course-lessons li.is-next')).toHaveText(/^Reporting\s*Next$/);
        await expect(page.locator('#course-next')).toContainText('Next: Reporting');
        await expect(page.locator('#course-next')).toContainText('About 20 minutes');
        await expect(page.locator('#accountStatus')).toHaveText('Signed in');
        await page.locator('#puppy-school-btn').click();
        await dbmn.waitForSent('openPuppySchool');
    });

    test('a new user is offered the first lesson; a graduate has nothing next; an email that is the only name is said once', async ({ dbmn, page }) => {
        await open(dbmn, page, { ...signedIn, displayName: 'sam@example.com' }, 0);
        await expect(page.locator('#account-name')).toBeHidden();
        await expect(page.locator('#account-initials')).toHaveText('S');
        await expect(page.locator('#account-badge svg')).toHaveCount(0);
        await expect(page.locator('#course-next')).toContainText('Start with First Contact');
        await dbmn.push(badges(6));
        await expect(page.locator('#course-heading')).toHaveText('Courses finished');
        await expect(page.locator('#puppy-school-progress')).toContainText('Graduated');
        await expect(page.locator('#course-next')).toBeHidden();
    });

    test('Storage: where it is kept, and a table of how many of each and where', async ({ dbmn, page }) => {
        await open(dbmn, page);
        await dbmn.push({
            type: 'hubState', isSignedIn: true, endpoints: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], environments: [{ id: 'e', name: 'E' }], businessObjects: [],
            systems: [{ id: 's', name: 'wms' }, { id: 'g', name: 'training', scope: 'global' }], queries: [], transactions: [], transactionsTotal: 1204,
            lookupTables: [{ id: 'l', name: 'uom', columns: [], rows: 1, updatedAt: '' }, { id: 'm', name: 'mine', columns: [], rows: 1, updatedAt: '', localOnly: true }], catalogueStorage: catalogueStorageInfo('account')
        });
        await tab(page, 'Storage');
        await expect(panes(page)).toHaveAttribute('data-account-pane', 'storage');
        await expect(page.locator('#catalogueStorageWhere')).toHaveText('In your DBMN account');
        await expect(page.locator('#catalogueSaveToAccount')).toBeHidden();
        await expect(page.locator('#accountKept tbody tr')).toHaveCount(9);
        // (every line in view: the table has no scroll of its own)
        expect(await page.locator('#accountKept .dbmn-table-scroll').evaluate(box => box.scrollHeight - box.clientHeight)).toBeLessThanOrEqual(1);
        const line = (what: string) => page.locator('#accountKept tbody tr', { hasText: what });
        await expect(line('Endpoints')).toContainText(/2\s*Your DBMN account/);
        await expect(line('Systems')).toContainText(/1\s*Your DBMN account/);
        await expect(line('Lookup tables').first()).toContainText(/1\s*Your DBMN account/);
        await expect(line('Lookup tables').last()).toContainText(/1\s*This computer only/);
        await expect(line('Runs in History')).toContainText(/1,204\s*This computer only/);
        await expect(line('Passwords and tokens')).toContainText('This computer only, encrypted');
    });

    test('Storage: endpoints kept on this computer are saved to the account from here', async ({ dbmn, page }) => {
        await open(dbmn, page);
        await dbmn.push({ type: 'hubState', isSignedIn: true, endpoints: [], environments: [], systems: [], transactions: [], catalogueStorage: catalogueStorageInfo('device') });
        await tab(page, 'Storage');
        await expect(page.locator('#catalogueStorageWhere')).toHaveText('On this computer only');
        await page.locator('#catalogueSaveToAccount').click();
        await dbmn.waitForSent('saveCatalogueToAccount');
    });

    test('a lookup table offers "Keep on this computer only" when the catalogue is in the account', async ({ dbmn, page }) => {
        await dbmn.openHub();
        await dbmn.push({ type: 'hubState', isSignedIn: true, endpoints: [], environments: [], systems: [], queries: [], transactions: [], lookupTables: [{ id: 'l', name: 'uom', columns: [{ id: 'c', name: 'wms' }], rows: 1, updatedAt: '2026-12-01T00:00:00Z' }], catalogueStorage: catalogueStorageInfo('account') });
        await page.locator('.hub-nav-item[data-section="compare"]').click();
        await page.getByText('uom', { exact: true }).first().click({ button: 'right' });
        await expect(page.getByText('Keep on this computer only')).toBeVisible();
    });

    test('Stats: this week and all time; sharing off, this week is a dash', async ({ dbmn, page }) => {
        await open(dbmn, page);
        await tab(page, 'Stats');
        const line = (at: number) => page.locator('#accountStats tbody tr').nth(at).locator('td');
        await expect(page.locator('#accountStats thead th')).toHaveText(['What', 'This week', 'All time']);
        await expect(line(0)).toHaveText(['Rows', '61,940', '5,120,388']);
        await expect(line(3)).toHaveText(['Run time', '45m 12s', '4d 15h']);
        await page.locator('.hub-setting-row', { has: page.locator('#telemetryEnabled') }).locator('.hub-toggle').click();
        expect((await dbmn.waitForSent('setDbmnSetting')).message).toMatchObject({ key: 'telemetry.enabled', value: false });
        await page.evaluate(() => { document.body.classList.add('telemetry-off'); (window as unknown as { HubAccount: { refreshUsageState(): void } }).HubAccount.refreshUsageState(); });
        await expect(line(0)).toHaveText(['Rows', '–', '5,120,388']);
    });

    test('Achievements: an earned badge is its trick; one not earned is what earns it, and shows no art', async ({ dbmn, page }) => {
        await open(dbmn, page);
        await tab(page, 'Achievements');
        await expect(page.locator('#badge-count')).toHaveText('3 of 6 badges earned');
        await expect(page.locator('#badge-grid strong')).toHaveText(['Shake', 'Fetch', 'Roll Over', 'Reporting', 'Your Own Template', 'Puppy School Graduate']);
        await expect(page.locator('#badge-grid li.is-next small')).toHaveText('Next to earn');
    });

    test('an expired sign-in is said in the footer, with the button that mends it', async ({ dbmn, page }) => {
        await open(dbmn, page, { ...signedIn, connectivityStatus: 'auth_error' });
        await expect(page.locator('#accountStatus')).toContainText('Your sign-in has expired');
        await page.locator('#footer-refresh-session-btn').click();
        await dbmn.waitForSent('refreshSession');
    });

    test('signed out: the sign-in, and the account\'s copy on this computer can still be removed', async ({ dbmn, page }) => {
        await open(dbmn, page, { type: 'authStateUpdate', isAuthenticated: false, displayName: null, email: null, usage: null, telemetryStats: null }, 0);
        await expect(page.locator('#sign-in-btn')).toBeVisible();
        await expect(page.locator('#accountTabs')).toBeHidden();
        await expect(page.locator('#catalogueStorageRow')).toBeHidden();
        await dbmn.push({ type: 'hubState', isSignedIn: false, endpoints: [], environments: [], systems: [], transactions: [], catalogueStorage: offlineCatalogueStorageInfo(2) });
        await expect(page.locator('#catalogueStorageHelp')).toContainText('2 changes are waiting.');
        await page.locator('#catalogueRemoveFromDevice').click();
        await dbmn.waitForSent('removeCatalogueFromDevice');
    });

    test('every tab fits a wide window without scrolling, and nothing is cut in a narrow one', async ({ dbmn, page }) => {
        await open(dbmn, page);
        const body = page.locator('.hub-account');
        // (the tabs stand clear of the box under them, as Settings' do)
        const gap = await page.evaluate(() => document.querySelector('[data-account-pane="profile"]')!.getBoundingClientRect().top - document.getElementById('accountTabs')!.getBoundingClientRect().bottom);
        expect(gap).toBeGreaterThanOrEqual(12);
        for (const width of [1400, 620, 420]) {
            await page.setViewportSize({ width, height: 900 });
            for (const name of ['Profile', 'Storage', 'Stats', 'Achievements']) {
                await page.locator('#accountTabs').getByRole('tab').nth(['Profile', 'Storage', 'Stats', 'Achievements'].indexOf(name)).click();
                if (width === 1400) expect(await body.evaluate(el => el.scrollHeight <= el.clientHeight), name).toBe(true);
                expect(await body.evaluate(el => el.scrollWidth <= el.clientWidth), `${name} at ${width}`).toBe(true);
            }
        }
    });
});
