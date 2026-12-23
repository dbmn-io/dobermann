// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { test, expect, openList } from '../harness/fixtures';

// Help mode, DBMN-wide: one button in the Hub header turns it on for the Hub and every tab;
// documented controls are outlined and open their dbmn.io section instead of doing their job.
test.describe('Help mode', () => {
    test('the Hub button turns it on in the Hub and the open tab; Esc in the tab turns it off everywhere', async ({ dbmn, page }) => {
        await dbmn.openHub();
        await openList(page, 'catalogue');
        await page.locator('.catalogue-row[data-endpoint-id="test-endpoint-001"]').first().click();
        await dbmn.waitForSent('openEndpointAsTab');
        const tab = await dbmn.waitForTab('endpoint:test-endpoint-001');

        const toggle = page.locator('#hubHelpToggle');
        await expect(toggle).toBeVisible();
        await toggle.click();
        await expect(page.locator('body')).toHaveClass(/help-mode/);
        await expect(toggle).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('.help-mode-banner')).toBeVisible();

        // The tab follows the Hub, and outlines its documented controls (no banner of its own).
        await expect(tab.locator('body')).toHaveClass(/help-mode/);
        await expect(tab.locator('#save-endpoint-btn')).toHaveClass(/help-mode-target/);
        await expect(tab.locator('.help-mode-banner')).toHaveCount(0);

        // The Hub's own controls are documented too, and the button itself is not a target.
        await expect(page.locator('#hubEnvSelector')).toHaveClass(/help-mode-target/);
        await expect(toggle).not.toHaveClass(/help-mode-target/);

        // Esc while the tab has focus ends it for the Hub too.
        // (the Body tab, since the redone editor of 2026-12-23: the heading it replaced carried the link)
        const bodyTab = tab.locator('#endpointTabs .dbmn-choice[data-choice="body"]');
        await expect(bodyTab).toHaveAttribute('data-help', 'endpoints#request-body');
        await expect(bodyTab).toHaveClass(/help-mode-target/);
        await bodyTab.hover();
        await tab.locator('body').press('Escape');
        await expect(page.locator('body')).not.toHaveClass(/help-mode/);
        await expect(tab.locator('body')).not.toHaveClass(/help-mode/);
        await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    });

    test('a list outlines only its first visible row, plus the add row\'s Select, Add and Paste', async ({ dbmn, page }) => {
        await dbmn.openHub();
        await openList(page, 'catalogue');
        await page.locator('#hubHelpToggle').click();
        const rows = page.locator('#catalogueList .catalogue-row.help-mode-target');
        await expect(rows).toHaveCount(1);
        await expect(page.locator('#catalogueList .catalogue-row').first()).toHaveClass(/help-mode-target/);
        await expect(page.locator('#catalogueList .catalogue-row-run-api.help-mode-target')).toHaveCount(1);
        await expect(page.locator('#catalogueList .hub-add-split-select')).toHaveClass(/help-mode-target/);
        await expect(page.locator('#catalogueList .hub-add-split-primary')).toHaveClass(/help-mode-target/);
        await expect(page.locator('#catalogueList .hub-add-split-alt')).toHaveClass(/help-mode-target/);

        // Every list works the same way: Environments outlines one environment, not all.
        await page.keyboard.press('Escape');
        await page.locator('.hub-nav-item[data-section="environments"]').click();
        await page.locator('#hubHelpToggle').click();
        expect(await page.locator('#hubEnvironmentList [data-env-id]').count()).toBeGreaterThan(1);
        await expect(page.locator('#hubEnvironmentList [data-env-id].help-mode-target')).toHaveCount(1);
        await expect(page.locator('#hubAddEnvironment')).toHaveClass(/help-mode-target/);
    });

    test('a documented control opens its docs instead of running', async ({ dbmn, page }) => {
        await dbmn.openHub();
        await page.locator('#hubHelpToggle').click();
        await page.locator('.hub-nav-item[data-section="transactions"]').click();
        const opened = await dbmn.waitForSent('openExternalUrl');
        expect(JSON.stringify(opened)).toContain('https://dbmn.io/docs/hub/#history');
        // The rail did not open the History list.
        await expect(page.locator('.hub-layout')).not.toHaveClass(/drawer-open/);
        await expect(page.locator('.hub-nav-item[data-section="transactions"]')).not.toHaveClass(/is-active/);
    });

    // #372: an editor's buttons run through DbmnActions (data-click), not inline handlers. Help mode
    // still decides first: Save opens its docs and saves nothing.
    test('an editor\'s action button opens its docs in help mode, and does not run', async ({ dbmn, page }) => {
        await dbmn.openHub();
        await openList(page, 'catalogue');
        await page.locator('.catalogue-row[data-endpoint-id="test-endpoint-001"]').first().click();
        const tab = await dbmn.waitForTab('endpoint:test-endpoint-001');
        await expect(tab.locator('#save-endpoint-btn')).toHaveAttribute('data-click', 'saveEndpoint');
        await page.locator('#hubHelpToggle').click();
        await expect(tab.locator('#save-endpoint-btn')).toHaveClass(/help-mode-target/);

        await tab.locator('#save-endpoint-btn').evaluate(button => { (button as HTMLButtonElement).disabled = false; });
        const before = await dbmn.sentCount();
        await tab.locator('#save-endpoint-btn').click();
        await dbmn.waitForSent('openExternalUrl', { after: before });
        expect((await dbmn.sent('saveEndpoint')).length, 'nothing saved').toBe(0);
    });
});

// James, 2026-12-05: "ensure context help allows us to still open the Line menu, to get inside to the lowest option".
// A control that opens a menu opens it in help mode; what is in the menu, down to a submenu's last item, opens its docs.
// A control that is off (Rules, Formula before the cursor is in a variable) still opens its docs.
test.describe('Help mode in the Request Body', () => {
    type Ed = { setValue(v: string): void; getValue(): string; setPosition(p: { lineNumber: number; column: number }): void };
    const urls = async (dbmn: { sent(type: string): Promise<unknown[]> }) => (await dbmn.sent('openExternalUrl')).map(m => JSON.stringify(m));

    test('menus open; their items, a submenu\'s too, open their docs and change nothing; a control that is off opens its docs', async ({ dbmn, page }) => {
        await dbmn.openEndpointEditor('test-endpoint-001');
        await page.waitForFunction(() => !!(window as unknown as { monacoEditor?: unknown }).monacoEditor);
        await page.evaluate(() => {
            (window as unknown as { currentActiveEnvironment: unknown }).currentActiveEnvironment = { variables: {} };
            const ed = (window as unknown as { monacoEditor: Ed }).monacoEditor;
            ed.setValue('{\n  "qty": 12,\n  "ref": "{{ref}}"\n}');
            ed.setPosition({ lineNumber: 2, column: 3 });
        });
        const value = () => page.evaluate(() => (window as unknown as { monacoEditor: Ed }).monacoEditor.getValue());
        const before = await value();
        await page.evaluate(() => (window as unknown as { HelpMode: { toggle(v: boolean): void } }).HelpMode.toggle(true));
        await expect(page.locator('body')).toHaveClass(/help-mode/);

        // Every toolbar control is outlined, Line ▾ and the right-hand ones included
        for (const id of ['lineVariableBtn', 'modifierBtn', 'fxTemplateBtn', 'lineMenuBtn', 'undoBtn', 'redoBtn', 'formatJsonBtn', 'varsOnlyBtn', 'fullscreenBtn']) {
            await expect(page.locator('#' + id), id).toHaveClass(/help-mode-target/);
        }

        // Line ▾ opens; Delete line opens its docs, and deletes nothing
        await page.locator('#lineMenuBtn').click();
        await expect(page.locator('#lineDropdownMenu')).toBeVisible();
        await page.locator('#deleteLineBtn').click();
        await expect.poll(async () => (await urls(dbmn)).join()).toContain('https://dbmn.io/docs/endpoints/#editor-toolbar');
        expect(await value()).toBe(before);

        // Variable ▾ opens, Input opens, and its last type opens the docs of the types; the line stays as it was
        await page.locator('#lineVariableBtn').click();
        await expect(page.locator('#variableDropdownMenu')).toBeVisible();
        await page.locator('#variableDropdownMenu .toolbar-submenu[data-sub="input"] > button').click();
        const types = page.locator('#variableDropdownMenu .toolbar-submenu[data-sub="input"] .toolbar-submenu-menu button');
        await expect(types.last()).toBeVisible();
        await expect(types.last()).toHaveClass(/help-mode-target/);
        await types.last().click();
        await expect.poll(async () => (await urls(dbmn)).join()).toContain('https://dbmn.io/docs/argot-templates/#data-types');
        expect(await value()).toBe(before);

        // Rules and Formula are off here (no variable on the line): they still open their docs
        await expect(page.locator('#modifierBtn')).toBeDisabled();
        await page.locator('#fxTemplateBtn').click({ force: true });
        await expect.poll(async () => (await urls(dbmn)).join()).toContain('https://dbmn.io/docs/argot-templates/#modifier-toolbar');

        // The Argot icon on Request Body's heading opens how a template is written
        await page.locator('.section-doc-link').click();
        await expect.poll(async () => (await urls(dbmn)).filter(u => /docs\/argot-templates\/"/.test(u)).length).toBeGreaterThan(0);
    });

    test('out of help mode the Argot icon on the heading still opens the docs; the margin\'s fx opens its docs in help mode, not the builder', async ({ dbmn, page }) => {
        await dbmn.openEndpointEditor('test-endpoint-001');
        await page.waitForFunction(() => !!(window as unknown as { monacoEditor?: unknown }).monacoEditor);
        await page.evaluate(() => (window as unknown as { monacoEditor: Ed }).monacoEditor.setValue('{\n  "ref": "{{ref}}"\n}'));
        await page.locator('.section-doc-link').click();
        await expect.poll(async () => (await urls(dbmn)).join()).toContain('docs/argot-templates/');

        await page.evaluate(() => (window as unknown as { HelpMode: { toggle(v: boolean): void } }).HelpMode.toggle(true));
        const glyph = page.locator('.tmpl-fx-glyph').first();
        await expect(glyph).toBeVisible();
        await glyph.click();
        await expect.poll(async () => (await urls(dbmn)).join()).toContain('https://dbmn.io/docs/argot-templates/#modifier-toolbar');
        await expect(page.locator('.dbmn-fx-modal, dbmn-formula')).toHaveCount(0);
    });

});
