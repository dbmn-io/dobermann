// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { test, expect } from '../harness/fixtures';

test.describe('Endpoint editor (standalone)', () => {
    test('populates the form for an existing endpoint', async ({ dbmn, page }) => {
        await dbmn.openEndpointEditor('test-endpoint-001');

        await expect(page.locator('#pageHeading')).toHaveText('POST: Test API Endpoint');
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

    test('none until a header row is added; the warning links to the docs; the row removed, it goes', async ({ dbmn, page }) => {
        await dbmn.openEndpointEditor();
        await dbmn.waitForReceived('systemsList');
        const warning = page.locator('#endpointHeadersWarning');
        await expect(warning, 'no header of its own: nothing to warn about').toBeHidden();
        await page.locator('#addHeaderBtn').click();
        await expect(warning, 'as soon as the endpoint has a header row').toBeVisible();
        await expect(warning).toContainText(WARNING);
        const link = warning.locator('a');
        await expect(link).toHaveText('Environment headers');
        await expect(link).toHaveAttribute('data-help-doc', 'environments');
        await expect(link).toHaveAttribute('data-help-section', 'headers');
        await page.locator('#headersContainer .header-row:not(.inherited) .remove-btn').click();
        await expect(warning, 'the header removed: the warning goes').toBeHidden();
    });

    test('an endpoint saved with a header of its own is warned about when it opens', async ({ dbmn, page }) => {
        const endpoint = dbmn.seed.endpoints.find(e => e.id === 'test-endpoint-002');
        if (!endpoint) throw new Error('the seed has no test-endpoint-002');
        // (as the editor saves a header: its value and whether it is on)
        endpoint.headers = { 'X-Trace': { value: 'on', enabled: true } } as unknown as typeof endpoint.headers;
        await dbmn.openEndpointEditor('test-endpoint-002');
        await dbmn.waitForReceived('populateEndpointData');
        await expect(page.locator('#headersContainer .header-row:not(.inherited) .header-key')).toHaveValue('X-Trace', { timeout: 15_000 });
        await expect(page.locator('#endpointHeadersWarning')).toBeVisible();
    });
});

test.describe('Endpoint editor: Rules and fx in the Request Body (dobermann#30, James 2026-12-02)', () => {
    test('Rules sets opt or null after the type, one at a time, and takes it off; fx is beside each variable, filled with a formula', async ({ dbmn, page }) => {
        await dbmn.openEndpointEditor('test-endpoint-001');
        await page.waitForFunction(() => !!(window as unknown as { monacoEditor?: unknown }).monacoEditor);
        const value = () => page.evaluate(() => (window as unknown as { monacoEditor: { getValue(): string } }).monacoEditor.getValue());
        await page.evaluate(() => {
            const ed = (window as unknown as { monacoEditor: { setValue(v: string): void; setPosition(p: { lineNumber: number; column: number }): void; focus(): void } }).monacoEditor;
            ed.setValue('{\n  "sku": "{{sku}}",\n  "qty": "{{qty:number >=0 | round:0}}"\n}');
            ed.setPosition({ lineNumber: 2, column: 13 });
            ed.focus();
        });
        await expect(page.locator('.tmpl-fx-glyph')).toHaveCount(2);
        await expect(page.locator('.tmpl-fx-glyph.is-on')).toHaveCount(1);

        const pick = async (word: string) => {
            await page.locator('#modifierBtn').click();
            await page.locator(`#modifierDropdownMenu [data-modifier="${word}"]`).click();
        };
        await expect(page.locator('#modifierBtn')).toBeEnabled();
        await pick('opt');
        expect(await value()).toContain('"{{sku:string opt}}"');
        await expect(page.locator('#rulesBtnLabel')).toHaveText('Rules · opt');
        await pick('null');
        expect(await value()).toContain('"{{sku:string null}}"');
        await pick('null');
        expect(await value()).toContain('"{{sku:string}}"');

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
    test('Variable, Rules, Formula in that order; Variable\'s menu sets Input, Generated or Environment, and removes; Rules and Formula only in a variable; Comment shows pen or pen-off', async ({ dbmn, page }) => {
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
        await expect(page.locator('#commentBtn')).toHaveAttribute('aria-pressed', 'false');
        await page.locator('#commentBtn').click();
        await expect(page.locator('#commentBtn')).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('#commentBtn [data-icon="pen-off"]')).toHaveCount(1);
    });
});
