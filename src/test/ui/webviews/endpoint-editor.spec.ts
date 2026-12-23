// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { test, expect } from '../harness/fixtures';

test.describe('Endpoint editor (standalone)', () => {
    test('populates the form for an existing endpoint', async ({ dbmn, page }) => {
        await dbmn.openEndpointEditor('test-endpoint-001');

        // (the redone editor, 2026-12-23: the request on the first line, the name under it, a POST opens on Body)
        await expect(page.locator('#endpointMethod')).toHaveAttribute('data-method', 'POST');
        await expect(page.locator('#endpointTabs [role="tab"][aria-selected="true"]')).toContainText('Body');
        await expect(page.locator('#endpointName')).toHaveValue('Test API Endpoint');
        await expect(page.locator('#endpointPath')).toHaveValue('/api/test');
        await expect(page.locator('#endpointMethod')).toHaveValue('POST');
        await expect(page.locator('#endpointDescription')).toHaveValue('Test endpoint for unit testing');

        // Boot handshake: ready → systemsList + populateEndpointData, then the
        // inherited-headers lookup.
        expect((await dbmn.sent('ready')).length).toBe(1);
        expect((await dbmn.sent('getCurrentEnvironment')).length).toBe(1);
        await dbmn.waitForReceived('populateEndpointData');
        await dbmn.waitForReceived('currentEnvironmentData');

        await expect(page).toHaveScreenshot('existing-endpoint.png', {
            mask: [page.locator('#monacoEditorContainer')]
        });
    });

    test('starts empty for a new endpoint', async ({ dbmn, page }) => {
        await dbmn.openEndpointEditor();

        await expect(page.locator('#endpointName')).toHaveValue('');
        await expect(page.locator('#endpointPath')).toHaveValue('');
        await expect(page.locator('body')).toHaveAttribute('data-endpoint-id', 'NEW');
        await dbmn.waitForReceived('systemsList');

        await expect(page).toHaveScreenshot('new-endpoint.png', {
            mask: [page.locator('#monacoEditorContainer')]
        });
    });

    test('a template with a mistake saves, and says Run API and Run Batch won\'t run until it is fixed (James, 2026-12-04)', async ({ dbmn, page }) => {
        await dbmn.openEndpointEditor('test-endpoint-002');
        await dbmn.waitForReceived('populateEndpointData');
        await page.locator('#endpointPath').fill('/api/minimal-v2');
        await page.locator('#httpMethod, #endpointMethod, select').first().selectOption('POST');
        await page.waitForFunction(() => !!(window as unknown as { monacoEditor?: unknown }).monacoEditor);
        await page.evaluate(() => (window as unknown as { monacoEditor: { setValue(v: string): void } }).monacoEditor.setValue('{\n  "qty": "{{qty:numbr}}"\n}'));
        await page.waitForTimeout(600);
        const before = await dbmn.sentCount();
        await page.getByRole('button', { name: 'Save Endpoint' }).click();
        const save = await dbmn.waitForSent('saveEndpoint', { after: before });
        expect(JSON.stringify(save.message.endpoint)).toContain('numbr');
        await expect(page.locator('body')).toContainText("Saved. Run API and Run Batch won't run until this is fixed: {{qty:numbr}}");
    });

    test('saves edits through the host and reflects them in the store', async ({ dbmn, page }) => {
        await dbmn.openEndpointEditor('test-endpoint-002');
        await dbmn.waitForReceived('populateEndpointData');

        const name = page.locator('#endpointName');
        await name.fill('Minimal Test Endpoint (renamed)');
        await name.dispatchEvent('input');
        await page.locator('#endpointPath').fill('/api/minimal-v2');

        const before = await dbmn.sentCount();
        await page.getByRole('button', { name: 'Save Endpoint' }).click();
        const save = await dbmn.waitForSent('saveEndpoint', { after: before });
        expect(save.message.endpoint).toMatchObject({
            id: 'test-endpoint-002',
            name: 'Minimal Test Endpoint (renamed)',
            path: '/api/minimal-v2',
            method: 'GET'
        });

        await dbmn.waitForReceived('endpointSaved');
        const state = await dbmn.state();
        expect(state.endpoints.find(e => e.id === 'test-endpoint-002')).toMatchObject({
            name: 'Minimal Test Endpoint (renamed)',
            path: '/api/minimal-v2'
        });
    });

    test('Save shows it is saving at once: a barber pole on the button and Saving… in the status, gone when saved (James, 2026-12-18)', async ({ dbmn, page }) => {
        await dbmn.openEndpointEditor('test-endpoint-002');
        await dbmn.waitForReceived('populateEndpointData');
        await page.locator('#endpointPath').fill('/api/minimal-v3');
        const btn = page.locator('#save-endpoint-btn');
        await expect(btn).toBeEnabled();
        const box = await btn.boundingBox();

        // (read in the same task as the click: the pole is on before the save's own work starts)
        const pressed = await page.evaluate(() => {
            const b = document.getElementById('save-endpoint-btn') as HTMLButtonElement;
            b.click();
            return { saving: b.classList.contains('is-saving'), busy: b.getAttribute('aria-busy'), label: b.textContent?.trim(), status: document.getElementById('endpointStatus')?.textContent };
        });
        expect(pressed).toEqual({ saving: true, busy: 'true', label: 'Save Endpoint', status: 'Saving…' });
        const during = await btn.boundingBox();
        expect(during?.width).toBe(box?.width);

        await dbmn.waitForReceived('endpointSaved');
        await expect(btn).not.toHaveClass(/is-saving/);
        await expect(btn).toBeDisabled();
        await expect(page.locator('#endpointStatus')).toHaveText('Saved');
    });

    // #432: suggestions from the tags in use (the seed: 'smoke' on two endpoints, 'orders' on one)
    test('suggests tags in use as one is typed; Enter adds the highlighted one, "New tag" adds what was typed', async ({ dbmn, page }) => {
        await dbmn.openEndpointEditor('test-endpoint-002');
        await dbmn.waitForReceived('tagsList');
        const input = page.locator('#endpointTagsInput');
        const options = page.locator('.tag-suggest .tag-suggest-option');

        await input.click();
        await input.pressSequentially('or');
        await expect(options).toHaveText(['orders', 'New tag or']);
        await expect(page.locator('.tag-suggest-option.active')).toHaveText('orders');
        await page.keyboard.press('Enter');
        await expect(page.locator('#endpointTagsChips .tag-chip')).toHaveText(['smoke×', 'orders×']);
        await expect(page.locator('.tag-suggest')).toBeHidden();

        // Already on it: not offered again. A new one through "New tag".
        await input.pressSequentially('or');
        await expect(options).toHaveText(['New tag or']);
        await page.keyboard.press('Tab');
        await expect(page.locator('#endpointTagsChips .tag-chip')).toHaveText(['smoke×', 'orders×', 'or×']);
        await expect(input, 'focus stays for the next tag').toBeFocused();
    });
});

test.describe('Endpoint editor before its code editor is ready', () => {
    // Found by the full VS Code e2e run, 2026-11-13: on a busy machine the name and path were typed
    // before Monaco loaded; Monaco then re-took the "nothing changed" snapshot, typing included, and
    // Save Endpoint stayed disabled. A slow laptop does the same to a quick typist.
    test('what was typed before the code editor loaded is still unsaved, and Save is on', async ({ dbmn, page }) => {
        const release = dbmn.holdMonaco();
        await dbmn.openEndpointEditor();
        expect(await page.evaluate(() => Boolean((window as unknown as { monacoEditor?: unknown }).monacoEditor)), 'Monaco held back').toBe(false);
        await page.locator('#endpointName').fill('Get Carriers');
        await page.locator('#endpointPath').fill('/reference/carriers');
        release();
        await page.waitForFunction(() => Boolean((window as unknown as { monacoEditor?: unknown }).monacoEditor), undefined, { timeout: 30_000 });
        await page.waitForTimeout(500);
        await expect(page.locator('#save-endpoint-btn')).toBeEnabled();
        await expect(page.locator('#run-api-btn'), 'not runnable until saved').toBeDisabled();
    });

    test('an untouched new endpoint still starts with Save off once the code editor loads', async ({ dbmn, page }) => {
        const release = dbmn.holdMonaco();
        await dbmn.openEndpointEditor();
        release();
        await page.waitForFunction(() => Boolean((window as unknown as { monacoEditor?: unknown }).monacoEditor), undefined, { timeout: 30_000 });
        await page.waitForTimeout(500);
        await expect(page.locator('#save-endpoint-btn')).toBeDisabled();
    });
});

// 2026-11-25: replaces the web spec endpoint-headers-warning, which walked the Hub, a save and a reload for this
test.describe('Endpoint editor: a header kept on the endpoint is warned about', () => {
    const WARNING = 'The DBMN way: keep headers on the environment, not the endpoint. DBMN adds them to each request.';

    test('none until a header row is added; the row removed, it goes', async ({ dbmn, page }) => {
        await dbmn.openEndpointEditor();
        await dbmn.waitForReceived('systemsList');
        const warning = page.locator('#endpointHeadersWarning');
        await expect(warning, 'no header of its own: nothing to warn about').toBeHidden();
        await page.locator('#endpointTabs [role="tab"]', { hasText: 'Headers' }).click();
        // (no Add line: an empty row is always last, and what is typed in it is a row)
        await expect(page.locator('#headersTable .dbmn-table-add-row')).toBeHidden();
        await page.locator('#headersTable tbody tr').last().locator('td[data-col="name"]').dblclick();
        await page.keyboard.type('X-Trace');
        await page.keyboard.press('Enter');
        await expect(page.locator('#headersTable tbody tr'), 'the typed row, and an empty one after it').toHaveCount(2);
        await expect(warning, 'as soon as the endpoint has a header row').toBeVisible();
        await expect(warning).toContainText(WARNING);
        await page.locator('#headersTable tbody tr').first().locator('.dbmn-row-delete').dispatchEvent('mousedown', { button: 0 });
        await expect(warning, 'the header removed: the warning goes').toBeHidden();
    });

    test('an endpoint saved with a header of its own is warned about when it opens', async ({ dbmn, page }) => {
        const endpoint = dbmn.seed.endpoints.find(e => e.id === 'test-endpoint-002');
        if (!endpoint) throw new Error('the seed has no test-endpoint-002');
        // (as the editor saves a header: its value and whether it is on)
        endpoint.headers = { 'X-Trace': { value: 'on', enabled: true } } as unknown as typeof endpoint.headers;
        await dbmn.openEndpointEditor('test-endpoint-002');
        await dbmn.waitForReceived('populateEndpointData');
        await page.locator('#endpointTabs [role="tab"]', { hasText: 'Headers' }).click();
        await expect(page.locator('#headersTable tbody tr').first()).toContainText('X-Trace', { timeout: 15_000 });
        await expect(page.locator('#endpointHeadersWarning')).toBeVisible();
    });
});

// James, 2026-12-24: one headers table, the hierarchy plain to see. Each of the environment's headers is a row with
// its own tick, Source "Environment", never typed in; its Override button (on hover) adds this endpoint's override, a
// row right under it (└─,
// Source "Override"). A ticked override is sent and the environment's row reads "Environment · not sent"; the override
// unticked, the environment's is sent; both unticked, nothing. The environment's rows have no bin; an override's
// takes it away. An empty row is always last.
test.describe("Endpoint editor: the environment's headers in the headers table", () => {
    test("each env row has its tick; Override adds a row under it to type in; the ticks say what is sent", async ({ dbmn, page }) => {
        const env = dbmn.seed.environments.find(e => e.isActive) || dbmn.seed.environments[0];
        (env as unknown as { headers: unknown }).headers = { org: { value: '{{ENV:org}}', enabled: true }, sentDate: { value: '{{A8:datetime}}', enabled: true } };
        const endpoint = dbmn.seed.endpoints.find(e => e.id === 'test-endpoint-002');
        if (!endpoint) throw new Error('the seed has no test-endpoint-002');
        endpoint.headers = { Accept: { value: 'application/json', enabled: true } } as unknown as typeof endpoint.headers;
        await dbmn.openEndpointEditor('test-endpoint-002');
        await dbmn.waitForReceived('populateEndpointData');
        const tab = page.locator('#endpointTabs [role="tab"]', { hasText: 'Headers' });
        await tab.click();
        const rows = page.locator('#headersTable tbody tr');
        type Req = { EndpointRequest: { list(k: string): unknown; envChoice(): unknown } };
        const own = () => page.evaluate(() => (window as unknown as Req).EndpointRequest.list('headers'));
        const choice = () => page.evaluate(() => (window as unknown as Req).EndpointRequest.envChoice());
        const source = (n: number) => rows.nth(n).locator('td[data-col="source"]');
        await expect(rows, 'two env rows, the endpoint\'s Accept, the empty last row').toHaveCount(4, { timeout: 15_000 });
        await expect(page.locator('#useEnvironmentHeaders'), 'no all-or-nothing box any more').toHaveCount(0);
        await expect(source(0)).toHaveText('Environment');
        await expect(source(2), "this endpoint's own: no source").toHaveText('');
        await expect(rows.nth(0).locator('.ep-tick'), 'an env row has its own tick').toBeChecked();
        await expect(rows.nth(0).locator('.dbmn-row-delete'), 'an env row is never deleted here').toHaveCount(0);
        await expect(rows.nth(0).locator('td[data-col="value"]'), 'an env value is never typed in').toHaveClass(/dbmn-cell-readonly/);
        await expect(rows.nth(0).locator('.dbmn-row-action'), 'its Override button').toHaveText('Override');
        await expect(rows.nth(2).locator('.dbmn-row-action'), "the endpoint's own row: a bin, no Override").toHaveCount(0);
        await expect(rows.nth(3).locator('.ep-hint')).toHaveText('Add a header');
        await expect(tab).toContainText('3');

        // Override: a row under it, ticked, its value open to type in; the environment's row not sent
        await rows.nth(0).hover();
        await expect(rows.nth(0).locator('.dbmn-row-action')).toBeVisible();
        await rows.nth(0).locator('.dbmn-row-action').dispatchEvent('mousedown', { button: 0 });
        await expect(rows).toHaveCount(5);
        await page.keyboard.press('Control+a');
        await page.keyboard.type('880');
        await page.keyboard.press('Enter');
        await expect(rows.nth(1), 'the override sits right under its env row').toContainText('880');
        await expect(rows.nth(0).locator('.dbmn-row-action'), 'overridden: no second Override').toHaveCount(0);
        await expect(rows.nth(1).locator('.ep-under-name')).toContainText('org');
        await expect(source(1)).toHaveText('Override');
        await expect(rows.nth(0), 'the env row keeps its value').not.toContainText('880');
        await expect(rows.nth(0)).toHaveClass(/ep-replaced/);
        await expect(source(0)).toHaveText('Environment · not sent');
        expect(await own(), "the override is the endpoint's own header").toEqual([{ name: 'org', value: '880', on: true }, { name: 'Accept', value: 'application/json', on: true }]);
        await expect(tab, 'org once, sentDate, Accept').toContainText('3');

        // The override unticked: the environment's is sent again
        await rows.nth(1).locator('td[data-col="on"]').click();
        await expect(rows.nth(1).locator('.ep-tick')).not.toBeChecked();
        await expect(rows.nth(0)).not.toHaveClass(/ep-off/);
        await expect(source(0)).toHaveText('Environment');

        // The environment's unticked too: nothing sent for org, kept by name on the endpoint
        await rows.nth(0).locator('td[data-col="on"]').click();
        await expect(rows.nth(0)).toHaveClass(/ep-off/);
        expect(await choice()).toEqual({ useEnvironmentHeaders: true, environmentHeadersOff: ['org'] });

        // The override's bin takes it away
        await rows.nth(1).locator('.dbmn-row-delete').dispatchEvent('mousedown', { button: 0 });
        await expect(rows).toHaveCount(4);
        expect(await own()).toEqual([{ name: 'Accept', value: 'application/json', on: true }]);
    });

    test('an endpoint that sent none of the environment\'s headers opens with every env row unticked', async ({ dbmn, page }) => {
        const env = dbmn.seed.environments.find(e => e.isActive) || dbmn.seed.environments[0];
        (env as unknown as { headers: unknown }).headers = { org: { value: '1', enabled: true }, sentDate: { value: '2', enabled: true } };
        const endpoint = dbmn.seed.endpoints.find(e => e.id === 'test-endpoint-002');
        if (!endpoint) throw new Error('the seed has no test-endpoint-002');
        (endpoint as unknown as { useEnvironmentHeaders: boolean }).useEnvironmentHeaders = false;
        await dbmn.openEndpointEditor('test-endpoint-002');
        await dbmn.waitForReceived('populateEndpointData');
        await page.locator('#endpointTabs [role="tab"]', { hasText: 'Headers' }).click();
        const rows = page.locator('#headersTable tbody tr');
        await expect(rows.nth(0).locator('.ep-tick')).not.toBeChecked({ timeout: 15_000 });
        await expect(rows.nth(1).locator('.ep-tick')).not.toBeChecked();
        expect(await page.evaluate(() => (window as unknown as { EndpointRequest: { envChoice(): unknown } }).EndpointRequest.envChoice())).toEqual({ useEnvironmentHeaders: false });
    });
});

test.describe('Endpoint editor: Rules and fx in the Request Body (dobermann#30, James 2026-12-02)', () => {
    test('Rules sets opt or null after the type, one at a time, and takes it off; fx is beside each variable, filled with a formula', async ({ dbmn, page }) => {
        await dbmn.openEndpointEditor('test-endpoint-001');
        await page.waitForFunction(() => !!(window as unknown as { monacoEditor?: unknown }).monacoEditor);
        const value = () => page.evaluate(() => (window as unknown as { monacoEditor: { getValue(): string } }).monacoEditor.getValue());
        await page.evaluate(() => {
            const ed = (window as unknown as { monacoEditor: { setValue(v: string): void; setPosition(p: { lineNumber: number; column: number }): void; focus(): void } }).monacoEditor;
            ed.setValue('{\n  "sku": "{{sku}}", //"SKU-1"\n  "qty": "{{qty:number >=0 | round:0}}"\n}');
            ed.setPosition({ lineNumber: 2, column: 13 });
            ed.focus();
        });
        await expect(page.locator('.tmpl-fx-glyph')).toHaveCount(2);
        await expect(page.locator('.tmpl-fx-glyph.is-on')).toHaveCount(1);
        // (fx pressed the way a person does, down, a moment, up: the builder opens on the release and stays open)
        const fx = await page.locator('.tmpl-fx-glyph').first().boundingBox();
        await page.mouse.move(fx!.x + fx!.width / 2, fx!.y + fx!.height / 2);
        const before = await dbmn.sentCount();
        await page.mouse.down();
        await page.waitForTimeout(150);
        expect((await dbmn.sent('template.fxChain')).length).toBe(0);
        await page.mouse.up();
        const ask = await dbmn.waitForSent('template.fxChain', { after: before });
        await dbmn.push({ type: 'template.fxChain', seq: ask.message.seq, chain: '' });
        await page.waitForTimeout(150);
        await expect(page.locator('.dbmn-fx-bar')).toBeVisible();
        // (the value in the line's comment is the first sample, its quotes off: James, 2026-12-04)
        const view = await dbmn.waitForSent('template.fxView', { after: before });
        expect((view.message as { tests?: string[] }).tests).toEqual(['SKU-1']);
        await page.keyboard.press('Escape');
        await expect(page.locator('.dbmn-fx-bar')).toHaveCount(0);
        // (no value in its comment: one made up for its type, in the field to change. James, 2026-12-04)
        const before2 = await dbmn.sentCount();
        await page.locator('.tmpl-fx-glyph').nth(1).click();
        const ask2 = await dbmn.waitForSent('template.fxChain', { after: before2 });
        await dbmn.push({ type: 'template.fxChain', seq: ask2.message.seq, chain: 'round:0' });
        const view2 = await dbmn.waitForSent('template.fxView', { after: before2 });
        expect((view2.message as { tests?: string[] }).tests).toEqual(['12.5']);
        await page.keyboard.press('Escape');
        await expect(page.locator('.dbmn-fx-bar')).toHaveCount(0);

        const pick = async (word: string) => {
            await page.locator('#modifierBtn').click();
            await page.locator(`#modifierDropdownMenu [data-modifier="${word}"]`).click();
        };
        await expect(page.locator('#modifierBtn')).toBeEnabled();
        await pick('opt');
        expect(await value()).toContain('"{{sku:string opt}}", //"SKU-1"');
        await expect(page.locator('#rulesBtnLabel')).toHaveText('Rules · opt');
        await pick('null');
        expect(await value()).toContain('"{{sku:string null}}"');
        await pick('null');
        expect(await value()).toContain('"{{sku:string}}"');

        // (the cursor anywhere on a variable's line, on its key: Rules and Formula are on, and act on that variable)
        await page.evaluate(() => (window as unknown as { monacoEditor: { setPosition(p: { lineNumber: number; column: number }): void } }).monacoEditor.setPosition({ lineNumber: 2, column: 5 }));
        await expect(page.locator('#modifierBtn')).toBeEnabled();
        await expect(page.locator('#fxTemplateBtn')).toBeEnabled();
        await pick('opt');
        expect(await value()).toContain('"{{sku:string opt}}"');
        await pick('opt');
        expect(await value()).toContain('"{{sku:string}}"');

        // (a check shows x or y where its number goes; taken, the number is selected to type over, before the flags)
        await page.evaluate(() => (window as unknown as { monacoEditor: { setPosition(p: { lineNumber: number; column: number }): void } }).monacoEditor.setPosition({ lineNumber: 3, column: 5 }));
        await page.locator('#modifierBtn').click();
        await expect(page.locator('#modifierDropdownMenu')).toContainText('more than x');
        await page.locator('#modifierDropdownMenu [data-modifier="<=y"]').click();
        await page.keyboard.type('50');
        expect(await value()).toContain('"{{qty:number >=0 <=50 | round:0}}"');
        await page.keyboard.press('Control+z');
        await page.keyboard.press('Control+z');
        expect(await value()).toContain('"{{qty:number >=0 | round:0}}"');

        // (a variable with checks and steps: the flag after the checks, the steps kept)
        await page.evaluate(() => (window as unknown as { monacoEditor: { setPosition(p: { lineNumber: number; column: number }): void } }).monacoEditor.setPosition({ lineNumber: 3, column: 15 }));
        await pick('opt');
        expect(await value()).toContain('"{{qty:number >=0 opt | round:0}}"');
    });

    test('after | the editor offers the formula builder, then fx\'s functions (not the old flags); one taken goes in as fx writes it, before the next step', async ({ dbmn, page }) => {
        await dbmn.openEndpointEditor('test-endpoint-001');
        await page.waitForFunction(() => !!(window as unknown as { monacoEditor?: unknown }).monacoEditor);
        type Ed = { setValue(v: string): void; getValue(): string; setPosition(p: { lineNumber: number; column: number }): void; focus(): void; trigger(s: string, id: string, a: unknown): void };
        await page.evaluate(() => {
            (window as unknown as { dbmnFxFunctions: unknown }).dbmnFxFunctions = [
                { name: 'trim', label: 'Trim spaces', group: 'Text', description: '', typed: 'trim', snippet: 'trim' },
                { name: 'replace', label: 'Replace text', group: 'Text', description: '', typed: "replace:'find' 'with'", snippet: "replace:'${1:}' ''" },
                { name: 'list', label: 'In a list', group: 'Lookup', description: '', typed: 'list:<table>', snippet: 'list:', tables: true }
            ];
            const ed = (window as unknown as { monacoEditor: Ed }).monacoEditor;
            ed.setValue('{\n  "uom": "{{uom:string | list:uom wms}}"\n}');
            ed.setPosition({ lineNumber: 2, column: 26 });   // after "| "
            ed.focus();
            ed.trigger('test', 'editor.action.triggerSuggest', {});
        });
        const rows = page.locator('.monaco-editor .suggest-widget .monaco-list-row');
        await expect(rows.first()).toContainText('Open the formula builder');
        await expect(page.locator('.monaco-editor .suggest-widget')).not.toContainText('opt');
        await page.keyboard.type('repl');
        await expect(rows.first()).toContainText('replace');
        await page.keyboard.press('Tab');
        await expect.poll(() => page.evaluate(() => (window as unknown as { monacoEditor: Ed }).monacoEditor.getValue()))
            .toContain(`"{{uom:string | replace:'' '' | list:uom wms}}"`);
    });
    test('a space opens what can go there: the type\'s checks and flags, a function\'s values, then | for the next function', async ({ dbmn, page }) => {
        await dbmn.openEndpointEditor('test-endpoint-001');
        await page.waitForFunction(() => !!(window as unknown as { monacoEditor?: unknown }).monacoEditor);
        type Ed = { setValue(v: string): void; getValue(): string; setPosition(p: { lineNumber: number; column: number }): void; focus(): void };
        const value = () => page.evaluate(() => (window as unknown as { monacoEditor: Ed }).monacoEditor.getValue());
        await page.evaluate(() => {
            const operand = (label: string, starting: string, optional?: true) => ({ label, kind: 'operand', what: '', starting, ...(optional ? { optional } : {}) });
            (window as unknown as { dbmnFxFunctions: unknown }).dbmnFxFunctions = [
                { name: 'upper', label: 'Upper case', group: 'Text', description: '', typed: 'upper', snippet: 'upper', args: [], example: '' },
                { name: 'round', label: 'Round', group: 'Numbers', description: '', typed: 'round:<places>', snippet: 'round:${1:2}', args: [{ label: 'Places', kind: 'places', what: '', starting: '2' }], example: '' },
                { name: 'if', label: 'If', group: 'Conditions', description: '', typed: 'if:<test> <then> <otherwise>', snippet: "if:blank ''", example: '',
                    args: [{ label: 'Test', kind: 'test', what: '', starting: 'blank', options: [{ typed: 'blank', label: 'is blank' }, { typed: '>', label: 'is more than' }] }, operand('Then', "''"), operand('Otherwise', "''", true)] }
            ];
            const ed = (window as unknown as { monacoEditor: Ed }).monacoEditor;
            ed.setValue('{\n  "uom": "{{uom:string}}",\n  "qty": "{{qty:number}}"\n}');
            ed.setPosition({ lineNumber: 2, column: 23 });   // after "string"
            ed.focus();
        });
        const widget = page.locator('.monaco-editor .suggest-widget');
        const rows = widget.locator('.monaco-list-row');
        const labels = () => rows.evaluateAll(els => els.map(e => (e.querySelector('.label-name')?.textContent || '').trim()));

        // After the type: its checks, its flags, then |
        await page.keyboard.type(' ');
        await expect(widget).toBeVisible();
        expect(await labels()).toEqual(expect.arrayContaining(['..y', 'x..y', 'opt', 'null', 'noTrim', '|']));
        await page.screenshot({ path: 'test-results/space-autocomplete-type.png' });
        await page.keyboard.type('op');
        await page.keyboard.press('Enter');
        expect(await value()).toContain('"{{uom:string opt}}"');
        // (taken once: the next space offers the length, not opt or null again)
        await page.keyboard.type(' ');
        await expect(widget).toBeVisible();
        expect(await labels()).not.toContain('opt');
        expect(await labels()).not.toContain('null');

        // | takes you to the functions; one with nothing to give, a space: | again
        await page.keyboard.type('|');
        await expect(rows.first()).toContainText('Open the formula builder');
        await page.keyboard.type('upp');
        await page.keyboard.press('Enter');
        expect(await value()).toContain('"{{uom:string opt | upper}}"');
        await page.keyboard.type(' ');
        await expect(widget).toBeVisible();
        expect(await labels()).toEqual(['|']);

        // A function's values: round's places; a space where the colon goes still works
        await page.evaluate(() => { const ed = (window as unknown as { monacoEditor: Ed }).monacoEditor; ed.setPosition({ lineNumber: 3, column: 23 }); ed.focus(); });
        await page.keyboard.type(' | round ');
        await expect(widget).toBeVisible();
        expect(await labels()).toEqual(expect.arrayContaining(['0', '2']));
        await page.keyboard.type('0');
        await page.keyboard.press('Enter');
        expect(await value()).toContain('"{{qty:number | round:0}}"');
        await page.keyboard.type(' ');
        await expect(widget).toBeVisible();
        expect(await labels()).toEqual(['|']);

        // if: its tests, then Then (blank, text, the template's other variables), then Otherwise or |
        await page.keyboard.press('Enter');
        await page.keyboard.type('if:');
        await expect(widget).toBeVisible();
        expect(await labels()).toEqual(['blank', '>']);
        await page.keyboard.press('Enter');
        await page.keyboard.type(' ');
        await expect(widget).toBeVisible();
        expect(await labels()).toEqual(expect.arrayContaining(["''", "'…'", '@uom']));
        // (the hint over it, as a code editor's: the function as typed, the value the cursor is on in bold)
        await expect(page.locator('.monaco-editor .parameter-hints-widget')).toContainText('if:<test> <then> [otherwise]');
        await expect(page.locator('.monaco-editor .parameter-hints-widget .parameter.active')).toHaveText('<then>');
        await page.screenshot({ path: 'test-results/space-autocomplete-if.png' });
        await page.keyboard.type('@u');
        await expect(rows.first()).toContainText('@uom');
        await page.keyboard.press('Enter');
        await page.keyboard.type(' ');
        await expect(widget).toBeVisible();
        expect(await labels()).toEqual(expect.arrayContaining(["''", '|']));
        expect(await value()).toContain('"{{qty:number | round:0 | if:blank @uom }}"');
    });

    test('Format writes every old spelling the new way (as Quick Fix would), lays out the spacing, and Undo takes it back', async ({ dbmn, page }) => {
        await dbmn.openEndpointEditor('test-endpoint-001');
        await page.waitForFunction(() => !!(window as unknown as { monacoEditor?: unknown }).monacoEditor);
        type Ed = { setValue(v: string): void; getValue(): string; trigger(s: string, id: string, a: unknown): void; focus(): void };
        const value = () => page.evaluate(() => (window as unknown as { monacoEditor: Ed }).monacoEditor.getValue());
        const before = '[{"qty": "{{quantityOnHand:number|>=0}}",\n "code": "{{code:string|3-50|upper}}", "d": "{{d:date:iso}}", "u": "{{uom:string | list:\'EA\' \'CH\'}}", "r": "{{reason:string}}"}]';
        await page.evaluate(b => (window as unknown as { monacoEditor: Ed }).monacoEditor.setValue(b), before);
        await page.locator('#formatJsonBtn').click();
        const after = await value();
        expect(after).toContain('"{{quantityOnHand:number >=0}}"');
        expect(after).toContain('"{{code:string 3..50 | upper}}"');
        expect(after).toContain('"{{d:date iso}}"');
        expect(after).toContain('"{{uom:string | list:\'EA\' \'CH\'}}"');
        expect(after).toContain('"{{reason:string}}"');
        expect(after).toContain('\n    "qty"');
        await expect(page.locator('.dbmn-toast, .toast').filter({ hasText: 'Format wrote 3 variables the new way' })).toBeVisible();
        await page.evaluate(() => { const ed = (window as unknown as { monacoEditor: Ed }).monacoEditor; ed.focus(); ed.trigger('test', 'undo', null); });
        expect(await value()).toBe(before);
    });

    test('Variable, Rules, Formula in that order; Variable\'s menu sets Input, Generated or Environment, and removes; Rules and Formula only in a variable; Comment is one toggle icon; no fx on a line commented out', async ({ dbmn, page }) => {
        await dbmn.openEndpointEditor('test-endpoint-001');
        await page.waitForFunction(() => !!(window as unknown as { monacoEditor?: unknown }).monacoEditor);
        type Ed = { setValue(v: string): void; getValue(): string; setPosition(p: { lineNumber: number; column: number }): void; focus(): void };
        const value = () => page.evaluate(() => (window as unknown as { monacoEditor: Ed }).monacoEditor.getValue());
        const at = (lineNumber: number, column: number) => page.evaluate(([l, c]) => { const ed = (window as unknown as { monacoEditor: Ed }).monacoEditor; ed.setPosition({ lineNumber: l, column: c }); ed.focus(); }, [lineNumber, column]);
        await page.evaluate(() => {
            (window as unknown as { currentActiveEnvironment: unknown }).currentActiveEnvironment = { variables: {} };
            (window as unknown as { monacoEditor: Ed }).monacoEditor.setValue('{\n  "qty": 12,\n  "ref": "A1"\n}');
        });
        const order = await page.locator('.editor-toolbar > *').evaluateAll(els => els.map(e => e.id || e.querySelector('button')?.id));
        expect(order.slice(0, 3)).toEqual(['variableDropdown', 'modifierDropdown', 'fxTemplateBtn']);

        await at(2, 5);
        await expect(page.locator('#modifierBtn')).toBeDisabled();
        await expect(page.locator('#fxTemplateBtn')).toBeDisabled();
        await page.locator('#lineVariableBtn').click();
        await expect(page.locator('[data-sub="env"] > .var-item')).toBeDisabled();
        await expect(page.locator('[data-sub="env"]')).toContainText('none in this environment');
        await page.locator('[data-sub="input"] > .var-item').hover();
        await expect(page.locator('[data-var="input:number"]')).toContainText('this value');
        await page.locator('[data-var="input:number"]').click();
        expect(await value()).toContain('"qty": "{{qty:number}}", //12');
        await expect(page.locator('#modifierBtn')).toBeEnabled();
        await expect(page.locator('#fxTemplateBtn')).toBeEnabled();

        // (in a variable: a ticked type; Generated in its place; Remove brings the value back)
        await page.locator('#lineVariableBtn').click();
        await page.locator('[data-sub="generated"] > .var-item').click();
        await page.locator('[data-var="A8:sequence"]').click();
        expect(await value()).toContain('"qty": "{{A8:sequence}}", //12');
        await page.locator('#lineVariableBtn').click();
        await page.locator('[data-var="remove"]').click();
        expect(await value()).toContain('"qty": 12,');

        // (an environment with names: Environment › one)
        await page.evaluate(() => { (window as unknown as { currentActiveEnvironment: unknown }).currentActiveEnvironment = { variables: { org: 'X' } }; });
        await at(3, 5);
        await page.locator('#lineVariableBtn').click();
        await page.locator('[data-sub="env"] > .var-item').hover();
        await page.locator('[data-var="ENV:org"]').click();
        expect(await value()).toContain('"ref": "{{ENV:org}}" //"A1"');

        await at(2, 5);
        await page.locator('#lineMenuBtn').click();
        await expect(page.locator('#commentBtn')).toHaveAttribute('aria-pressed', 'false');
        await expect(page.locator('#commentBtn .var-label')).toHaveText('Comment');
        await page.locator('#commentBtn').click();
        await page.locator('#lineMenuBtn').click();
        await expect(page.locator('#commentBtn')).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('#commentBtn [data-icon="comment-toggle"]')).toHaveCount(1);
        await expect(page.locator('#commentBtn .var-label')).toHaveText('Uncomment');
        await page.keyboard.press('Escape');

        // (James 2026-12-04: no fx on a line commented out; no hover on a check, as the hint strip explains it)
        await page.evaluate(() => (window as unknown as { monacoEditor: Ed }).monacoEditor.setValue('{\n  "d": "{{d:string 2}}",\n  "e": "{{e:string}}"\n}'));
        await expect(page.locator('.tmpl-fx-glyph')).toHaveCount(2);
        await at(3, 5);
        await page.keyboard.press('Control+/');
        expect(await value()).toMatch(/\/\/ ?"e"/);
        await expect(page.locator('.tmpl-fx-glyph')).toHaveCount(1);
        // (the type still has its hover, so hovers are working; the check beside it has none)
        await page.locator('.monaco-editor .view-line span', { hasText: /^string$/ }).first().hover();
        await expect(page.locator('.monaco-hover').filter({ hasText: 'Type: string' }).first()).toBeVisible();
        await page.locator('.monaco-editor .view-line span', { hasText: /^2$/ }).first().hover();
        await page.waitForTimeout(1200);
        await expect(page.locator('.monaco-hover:visible').filter({ hasText: /Modifiers|Exactly 2 characters/ })).toHaveCount(0);
    });

    test('the toolbar: the template\'s three, Line ▾, then Undo, Redo, Format on the right; right-click is the same; a plain value\'s line shows (x), which opens Variable\'s menu there', async ({ dbmn, page }) => {
        await dbmn.openEndpointEditor('test-endpoint-001');
        await page.waitForFunction(() => !!(window as unknown as { monacoEditor?: unknown }).monacoEditor);
        type Ed = { setValue(v: string): void; getValue(): string; setPosition(p: { lineNumber: number; column: number }): void; focus(): void };
        const value = () => page.evaluate(() => (window as unknown as { monacoEditor: Ed }).monacoEditor.getValue());
        await page.evaluate(() => {
            (window as unknown as { currentActiveEnvironment: unknown }).currentActiveEnvironment = { variables: {} };
            const ed = (window as unknown as { monacoEditor: Ed }).monacoEditor;
            ed.setValue('{\n  "qty": 12,\n  "ref": "{{ref}}"\n}');
            ed.setPosition({ lineNumber: 3, column: 5 });
        });
        const order = await page.locator('.editor-toolbar > *').evaluateAll(els => els.filter(e => (e as HTMLElement).offsetParent !== null).map(e => e.id || e.querySelector('button')?.id));
        expect(order).toEqual(['variableDropdown', 'modifierDropdown', 'fxTemplateBtn', 'lineDropdown', 'undoBtn', 'redoBtn', 'formatJsonBtn', 'varsOnlyBtn', 'fullscreenBtn']);
        await expect(page.locator('#lineMenuBtn [data-icon="square-pen"] svg')).toHaveCount(1);
        await page.locator('#lineMenuBtn').click();
        await expect(page.locator('#lineDropdownMenu')).toBeVisible();
        await expect(page.locator('#lineDropdownMenu')).toContainText('Comment');
        await expect(page.locator('#lineDropdownMenu')).toContainText('Encode (Base64)');
        await expect(page.locator('#lineDropdownMenu')).toContainText('Delete line');
        await page.mouse.click(5, 5);
        await expect(page.locator('#lineDropdownMenu')).toBeHidden();

        // Right-click: the same words in the same order
        await page.locator('.monaco-editor .view-line').nth(2).click({ button: 'right' });
        const ctx = page.locator('.monaco-menu-container, .context-view .monaco-menu');
        await expect(ctx.first()).toBeVisible();
        const words = await ctx.first().locator('.action-label').evaluateAll(els => els.map(e => (e.textContent || '').trim()).filter(Boolean));
        expect(words.slice(0, 7)).toEqual(['Variable…', 'Rules…', 'Formula…', 'Comment / uncomment', 'Encode (Base64)', 'Delete line', 'Format']);
        await page.keyboard.press('Escape');

        // (x) on the plain value's line, under the mouse: Variable's menu there, Input open with the value's type marked
        await expect(page.locator('.tmpl-var-glyph')).toHaveCount(0);
        await page.locator('.monaco-editor .view-line').nth(1).hover();
        await expect(page.locator('.tmpl-var-glyph')).toHaveCount(1);
        // (pressed the way a person does: down, a moment, up; the menu opens on the click and stays open)
        const g = await page.locator('.tmpl-var-glyph').boundingBox();
        await page.mouse.move(g!.x + g!.width / 2, g!.y + g!.height / 2);
        await page.mouse.down();
        await page.waitForTimeout(150);
        await page.mouse.up();
        await page.waitForTimeout(150);
        await expect(page.locator('#variableDropdown')).toHaveClass(/open/);
        await expect(page.locator('#variableDropdown')).toHaveClass(/at-point/);
        // (pressed again: it closes, as Variable ▾ does; a third press opens it again)
        await page.mouse.down();
        await page.waitForTimeout(150);
        await page.mouse.up();
        await page.waitForTimeout(150);
        await expect(page.locator('#variableDropdown')).not.toHaveClass(/open/);
        await page.mouse.down();
        await page.waitForTimeout(150);
        await page.mouse.up();
        await page.waitForTimeout(150);
        await expect(page.locator('#variableDropdown')).toHaveClass(/open/);
        await expect(page.locator('#variableDropdown')).toHaveClass(/at-point/);
        await expect(page.locator('[data-var="input:number"]')).toBeVisible();
        await expect(page.locator('[data-var="input:number"]')).toContainText('this value');
        await page.screenshot({ path: 'test-results/gutter-variable-menu.png' });
        await expect(page.locator('[data-var="input:number"]')).toBeFocused();
        await page.keyboard.press('Enter');
        expect(await value()).toContain('"qty": "{{qty:number}}", //12');
        await expect(page.locator('#variableDropdown')).not.toHaveClass(/open/);
    });
    test('the eye: only the lines with a variable (generated ones too) and what holds them; the line numbers kept, each gap said; still edited; open again shows every line (James, 2026-12-04)', async ({ dbmn, page }) => {
        await dbmn.openEndpointEditor('test-endpoint-001');
        await page.waitForFunction(() => !!(window as unknown as { monacoEditor?: unknown }).monacoEditor);
        type Ed = { setValue(v: string): void; getValue(): string; setPosition(p: { lineNumber: number; column: number }): void; focus(): void };
        const body = [
            '{',                                          // 1
            '  "Payload": {',                             // 2
            '    "Context": {',                           // 3
            '      "Messages": null,',                    // 4
            '      "Location": "{{ENV:org}}" //"840"',    // 5
            '    },',                                     // 6
            '    "CurrentPage": 1,',                      // 7
            '    "Docs": [',                              // 8
            '      {',                                    // 9
            '        "Description": "Adjustment",',       // 10
            '        "TransactionNumber": "888{{A8:sequence}}",', // 11
            '        "Item": {',                          // 12
            '          "SeasonYear": "",',                // 13
            '          "ItemId": "ACAU-{{ItemId}}",',     // 14
            '          "Style": ""',                      // 15
            '        },',                                 // 16
            '        "Extended": { "Host": "ACAU" }',     // 17
            '      }',                                    // 18
            '    ]',                                      // 19
            '  }',                                        // 20
            '}'                                           // 21
        ].join('\n');
        await page.evaluate(b => (window as unknown as { monacoEditor: Ed }).monacoEditor.setValue(b), body);
        const numbers = () => page.locator('.monaco-editor .margin-view-overlays .line-numbers').evaluateAll(els => els.map(e => Number(e.textContent)).sort((a, b) => a - b));
        await expect.poll(numbers).toEqual(Array.from({ length: 21 }, (_, i) => i + 1));
        const eye = page.locator('#varsOnlyBtn');
        await expect(eye.locator('[data-icon="eye"]')).toHaveCount(1);
        await eye.click();
        await expect(eye).toHaveAttribute('aria-pressed', 'true');
        await expect(eye.locator('[data-icon="eye-closed"]')).toHaveCount(1);
        await expect.poll(numbers).toEqual([1, 2, 3, 5, 6, 8, 9, 11, 12, 14, 16, 18, 19, 20, 21]);
        await expect(page.locator('.tmpl-hidden-note').first()).toBeVisible();
        const notes = await page.locator('.tmpl-hidden-note').allTextContents();
        expect(notes.length).toBe(6);
        expect(notes.every(t => t.trim() === '⋯')).toBe(true);
        // (pointed at, the ⋯ shows the lines it stands for)
        await page.locator('.tmpl-hidden-note').first().hover();
        await expect(page.locator('.monaco-hover:visible')).toContainText('"Messages": null,');
        await page.screenshot({ path: 'test-results/eye-hover.png' });
        await page.mouse.move(5, 5);
        await page.screenshot({ path: 'test-results/eye-closed.png' });
        // (still edited: a variable typed on a shown line; a line that gains one comes into view)
        await page.evaluate(() => {
            const ed = (window as unknown as { monacoEditor: Ed }).monacoEditor;
            ed.setValue(ed.getValue().replace('"Style": ""', '"Style": "{{Style}}"'));
        });
        await expect.poll(numbers).toContain(15);
        await eye.click();
        await expect(eye).toHaveAttribute('aria-pressed', 'false');
        await expect.poll(numbers).toEqual(Array.from({ length: 21 }, (_, i) => i + 1));
        await expect(page.locator('.tmpl-hidden-note')).toHaveCount(0);
    });
    test('one scroll: the editor is as tall as the template and the page scrolls; a cursor moved far is brought into the window; sticky scroll only in full window (James, 2026-12-04: "I really hate double scroll")', async ({ dbmn, page }) => {
        await dbmn.openEndpointEditor('test-endpoint-001');
        await page.waitForFunction(() => !!(window as unknown as { monacoEditor?: unknown }).monacoEditor);
        type Ed = { setValue(v: string): void; setPosition(p: { lineNumber: number; column: number }): void; focus(): void; getScrollTop(): number; getContentHeight(): number; getOption(id: number): unknown };
        const lines = ['{'].concat(Array.from({ length: 200 }, (_, i) => `  "k${i}": "{{v${i}}}",`), ['  "end": 1', '}']);
        await page.evaluate(b => (window as unknown as { monacoEditor: Ed }).monacoEditor.setValue(b), lines.join('\n'));
        const sizes = () => page.evaluate(() => {
            const ed = (window as unknown as { monacoEditor: Ed }).monacoEditor;
            const c = document.getElementById('monacoEditorContainer')!;
            return { box: c.getBoundingClientRect().height, content: ed.getContentHeight(), inner: ed.getScrollTop(), win: window.innerHeight };
        });
        await expect.poll(async () => { const z = await sizes(); return z.box >= z.content; }).toBe(true);
        expect((await sizes()).box).toBeGreaterThan((await sizes()).win);
        // (the wheel over the editor scrolls the page, never the editor)
        await page.locator('.monaco-editor .view-lines').hover();
        await page.mouse.wheel(0, 1500);
        await page.waitForTimeout(300);
        expect((await sizes()).inner).toBe(0);
        // (a cursor moved far down, as Find or Go to line do: its line is in the window)
        await page.evaluate(() => { const ed = (window as unknown as { monacoEditor: Ed }).monacoEditor; ed.setPosition({ lineNumber: 195, column: 3 }); ed.focus(); });
        await expect.poll(() => page.evaluate(() => {
            const ln = Array.from(document.querySelectorAll('.monaco-editor .margin-view-overlays .line-numbers')).find(e => e.textContent === '195');
            if (!ln) return false;
            const r = ln.getBoundingClientRect();
            return r.top >= 0 && r.bottom <= window.innerHeight;
        })).toBe(true);
        // (Find, scrolled far down the editor: its box at the window's top, not off at the editor's)
        await page.keyboard.press('Control+f');
        await expect(page.locator('.find-widget.visible')).toHaveCount(1);
        await expect.poll(async () => { const b = await page.locator('.find-widget.visible').boundingBox(); return !!b && b.y >= 0 && b.y < 200; }).toBe(true);
        await page.screenshot({ path: 'test-results/one-scroll-find.png' });
        await page.keyboard.press('Escape');
        // (sticky scroll: off inline, on in full window)
        const sticky = () => page.evaluate(() => {
            const ed = (window as unknown as { monacoEditor: Ed; monaco: { editor: { EditorOption: { stickyScroll: number } } } });
            return (ed.monacoEditor.getOption(ed.monaco.editor.EditorOption.stickyScroll) as { enabled: boolean }).enabled;
        });
        expect(await sticky()).toBe(false);
        await page.locator('#fullscreenBtn').click();
        await expect.poll(sticky).toBe(true);
        await page.keyboard.press('Escape');
        await expect.poll(sticky).toBe(false);
    });
    test('sticky lines inline: scrolled past the editor\'s top, the toolbar stays at the window\'s top and under it the lines opening the blocks around the top line; a click goes to one (James, 2026-12-04)', async ({ dbmn, page }) => {
        await dbmn.openEndpointEditor('test-endpoint-001');
        await page.waitForFunction(() => !!(window as unknown as { monacoEditor?: unknown }).monacoEditor);
        type Ed = { setValue(v: string): void; getPosition(): { lineNumber: number } };
        // line 1 {, 2 "Payload": {, 3 "Docs": [, 4 {, 5 "Lines": [, then 150 values, then closes
        const body = ['{', '  "Payload": {', '    "Docs": [', '      {', '        "Lines": [']
            .concat(Array.from({ length: 150 }, (_, i) => `          "{{v${i}}}",`), ['          "end"', '        ]', '      }', '    ]', '  }', '}']);
        await page.evaluate(b => (window as unknown as { monacoEditor: Ed }).monacoEditor.setValue(b), body.join('\n'));
        await expect(page.locator('#stickyLines .sticky-line')).toHaveCount(0);
        // (scrolled so line ~80 is at the window's top)
        await page.evaluate(() => {
            const c = document.getElementById('monacoEditorContainer')!;
            const ed = (window as unknown as { monacoEditor: { getTopForLineNumber(n: number): number } }).monacoEditor;
            const y = c.getBoundingClientRect().top + ed.getTopForLineNumber(80);
            (document.scrollingElement as HTMLElement).scrollBy({ top: y });
            let p: HTMLElement | null = c.parentElement;
            while (p) { const o = getComputedStyle(p).overflowY; if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight) { p.scrollBy({ top: y }); break; } p = p.parentElement; }
        });
        await expect(page.locator('#stickyLines .sticky-line').first()).toBeVisible();
        const bar = await page.locator('#bodySection .editor-toolbar').boundingBox();
        expect(Math.round(bar!.y)).toBe(0);
        await expect.poll(() => page.locator('#stickyLines .sticky-line-number').allTextContents()).toEqual(['1', '2', '3', '4', '5']);
        await expect(page.locator('#stickyLines .sticky-line').nth(4)).toContainText('"Lines": [');
        // (the strip sits under the toolbar, not over it)
        const strip = await page.locator('#stickyLines .sticky-line').first().boundingBox();
        expect(strip!.y).toBeGreaterThanOrEqual(bar!.y + bar!.height - 1);
        await page.screenshot({ path: 'test-results/sticky-lines.png' });
        // (a click goes to the line: the cursor is on it, and it is in the window under the toolbar)
        await page.locator('#stickyLines .sticky-line', { hasText: '"Docs"' }).click();
        await expect.poll(() => page.evaluate(() => (window as unknown as { monacoEditor: Ed }).monacoEditor.getPosition().lineNumber)).toBe(3);
        // (here every block opens at the top: line 3 lands under lines 1 and 2 drawn as themselves, so no strip)
        await expect(page.locator('#stickyLines .sticky-line')).toHaveCount(0);
        await expect.poll(async () => {
            const bar2 = await page.locator('#bodySection .editor-toolbar').boundingBox();
            const ln = page.locator('.monaco-editor .line-numbers', { hasText: /^3$/ });
            const b = await ln.boundingBox();
            return !!b && !!bar2 && b.y >= bar2.y + bar2.height - 1 && b.y < bar2.y + bar2.height + 60;
        }).toBe(true);
        // (back at the top, no strip)
        await page.evaluate(() => { document.querySelectorAll('*').forEach(e => { if ((e as HTMLElement).scrollTop) (e as HTMLElement).scrollTop = 0; }); (document.scrollingElement as HTMLElement).scrollTop = 0; });
        await expect(page.locator('#stickyLines .sticky-line')).toHaveCount(0);
    });

    test('the margin\'s (x) is never drawn inside Monaco\'s own events: no "deltaDecorations recursively", none left behind (James, 2026-12-05)', async ({ dbmn, page }) => {
        const warned: string[] = [];
        page.on('console', m => { if (/deltaDecorations recursively/.test(m.text())) warned.push(m.text()); });
        await dbmn.openEndpointEditor('test-endpoint-001');
        await page.waitForFunction(() => !!(window as unknown as { monacoEditor?: unknown }).monacoEditor);
        const lines = ['{'];
        for (let i = 2; i < 20; i++) lines.push(`  "k${i}": ${i},`);
        lines.push('  "z": "{{z}}"', '}');
        type Ed = { executeEdits(s: string, e: unknown[]): void; getModel(): { getFullModelRange(): unknown; getAllDecorations(): Array<{ range: { startLineNumber: number }; options: { glyphMarginClassName?: string } }> } };
        await page.evaluate(t => { const ed = (window as unknown as { monacoEditor: Ed }).monacoEditor; ed.executeEdits('paste', [{ range: ed.getModel().getFullModelRange(), text: t }]); }, lines.join('\n'));
        await page.locator('.monaco-editor .view-line').nth(11).click();
        await page.keyboard.type('abc');
        await page.keyboard.press('Enter');
        await page.keyboard.press('Backspace');
        await page.keyboard.press('Control+z');
        await page.keyboard.press('Control+z');
        await page.locator('#formatJsonBtn').click();
        const at = await page.locator('.monaco-editor .view-line').nth(5).boundingBox();
        await page.mouse.move(at!.x + 20, at!.y + 5);
        await page.waitForTimeout(200);
        expect(warned).toEqual([]);
        // (the cursor's line and the mouse's, at most: none left over)
        const marked = await page.evaluate(() => (window as unknown as { monacoEditor: Ed }).monacoEditor.getModel().getAllDecorations().filter(d => /tmpl-var-glyph/.test(d.options.glyphMarginClassName || '')).length);
        expect(marked).toBeLessThanOrEqual(2);
    });
});
