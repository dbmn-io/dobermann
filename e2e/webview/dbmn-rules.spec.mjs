/**
 * <dbmn-rules> (shared/dbmn-rules.js, #62) in a real browser from the real files: a rules list as
 * the endpoint editor shows it, what each row offers, what its clicks report, and its text
 * readable in a dark and a light theme.
 *
 *   npm run test:e2e:webview      (no backend needed)
 */
import { test, expect } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { poorText } from './text-contrast.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = rel => readFileSync(join(ROOT, 'src/webviews', rel), 'utf8');
const THEMES = {
    dark: ':root{--vscode-foreground:#cccccc;--vscode-descriptionForeground:#9d9d9d;--vscode-editor-background:#1e1e1e;--vscode-panel-border:#3c3c3c;--vscode-errorForeground:#f48771;--vscode-editorWarning-foreground:#cca700;--vscode-button-secondaryBackground:#3a3d41;--vscode-button-secondaryForeground:#cccccc} body{background:#1e1e1e;color:#cccccc}',
    light: ':root{--vscode-foreground:#3b3b3b;--vscode-descriptionForeground:#616161;--vscode-editor-background:#ffffff;--vscode-panel-border:#e5e5e5;--vscode-errorForeground:#a1260d;--vscode-editorWarning-foreground:#bf8803;--vscode-button-secondaryBackground:#e5e5e5;--vscode-button-secondaryForeground:#3b3b3b} body{background:#ffffff;color:#3b3b3b}'
};
const page = theme => `<!doctype html><html><head><style>${THEMES[theme]}
${read('shared/atomic.css')}${read('shared/core.css')}${read('shared/buttons.css')}${read('shared/dbmn-rules.css')} body{margin:0;padding:16px;font:13px sans-serif}</style>
<script>${read('shared/icons.js')}</script><script>${read('shared/dbmn-rules.js')}</script></head><body>
<dbmn-rules id="r"></dbmn-rules>
<script>
window.said = [];
const r = document.getElementById('r');
r.addEventListener('dbmn-rules-action', e => window.said.push(e.detail));
r.view = { scope: 'endpoint', endpoint: { id: 'ep', name: 'Item facility config' }, system: { id: 'sys', name: 'erp' }, rows: [
  { id: 'own', when: '@data.SuccessCount<@data.TotalCount', reason: '@data.FailedRecords.ItemId', flag: 'error', enabled: true, place: 'endpoint', placeName: 'Item facility config', own: true, overriddenHere: false },
  { id: 'ov', when: '@exceptions.messageKey=ValidationException', flag: 'warning', enabled: true, place: 'endpoint', placeName: 'Item facility config', own: true, overriddenHere: false, overridesWhen: '@exceptions!=blank' },
  { id: 'sys', when: '@data.FailedCount>0, @success=false', reason: '@messages.Message.Description', flag: 'error', enabled: true, place: 'system', placeName: 'erp', own: false, overriddenHere: false },
  { id: 'off', when: '@messages.Message.Type=WARN', flag: 'warning', enabled: false, place: 'system', placeName: 'erp', own: false, overriddenHere: false },
  { id: 'dbmn', when: '@exceptions!=blank', reason: '@exceptions.message', flag: 'error', enabled: true, place: 'dbmn', placeName: 'DBMN', own: false, overriddenHere: true }
] };
</script></body></html>`;

test('a rules list: each row offers what can be done with it from here, and says so when clicked', async ({ page: p }) => {
    await p.setContent(page('dark'));
    const row = id => p.locator(`#r .dbmn-rules-row[data-rule-id="${id}"]`);
    await expect(p.locator('#r .dbmn-rules-row:not(.dbmn-rules-head)')).toHaveCount(5);
    // Saved here: Change and Delete. The System's: Change (for the System) and Override. Overridden here: nothing to override, no toggle.
    await expect(row('own').locator('button')).toHaveText(['Change', 'Delete']);
    await expect(row('sys').locator('button')).toHaveText(['Change', 'Override']);
    await expect(row('dbmn').locator('button')).toHaveCount(0);
    await expect(row('dbmn').locator('input[type=checkbox]')).toBeDisabled();
    await expect(row('dbmn').locator('.dbmn-rules-place')).toHaveText('DBMN');
    await expect(row('dbmn')).toContainText('overridden here');
    await expect(row('ov')).toContainText('overrides @exceptions!=blank');
    await expect(row('off')).toContainText('off here');
    await expect(row('own')).toContainText('This endpoint');
    await expect(row('ov').locator('.status-pill-generic')).toHaveText('Warning');

    await row('sys').getByRole('button', { name: 'Override' }).click();
    await row('off').locator('input[type=checkbox]').check();
    await row('own').getByRole('button', { name: 'Delete' }).click();
    await p.getByRole('button', { name: 'New rule' }).click();
    expect(await p.evaluate(() => window.said)).toEqual([
        { action: 'override', id: 'sys' }, { action: 'toggle', id: 'off' }, { action: 'delete', id: 'own' }, { action: 'new' }
    ]);
    // No System page: a System's rules are edited where they're listed (James, 2026-12-20)
    await expect(p.getByRole('button', { name: /^Open / })).toHaveCount(0);
});

test('no rules: one short line beside New rule, and no System button (James, 2026-12-20: "very wordy")', async ({ page: p }) => {
    await p.setContent(page('dark'));
    await p.evaluate(() => { document.getElementById('r').view = { scope: 'endpoint', endpoint: { id: 'ep', name: 'Items' }, system: { id: 'sys', name: 'erp', standard: false }, rows: [] }; });
    await expect(p.locator('#r .dbmn-rules-list')).toHaveCount(0);
    await expect(p.locator('#r .dbmn-rules-foot')).toHaveText(/^\s*No rules yet\.\s*New rule\s*or right-click a key in a response\s*$/);
    await expect(p.locator('#r button')).toHaveText(['New rule']);
    await expect.poll(() => poorText(p, '#r')).toEqual([]);
});

test('a System\'s list (the environment\'s Rules tab) only shows: rules are made in the Console, no New rule (James, 2026-12-20)', async ({ page: p }) => {
    await p.setContent(page('dark'));
    await p.evaluate(() => { document.getElementById('r').view = { scope: 'system', system: { id: 'sys', name: 'erp', standard: false }, rows: [],
        paging: { rule: { pageField: 'page', firstPage: 0, sizeField: 'size', totalPath: 'totalCount' }, own: false, dbmn: true } }; });
    await expect(p.locator('#r .dbmn-rules-foot')).toHaveText(/^\s*No rules yet\.\s*Rules are made in the Console: right-click a key in a response\.\s*$/);
    await expect(p.locator('#r button'), 'no New rule, and no paging here (the environment\'s own fields)').toHaveCount(0);
    await expect(p.locator('#r input')).toHaveCount(0);
    await expect.poll(() => poorText(p, '#r')).toEqual([]);
});

for (const theme of Object.keys(THEMES)) {
    test(`every word in the list is easy to read (${theme})`, async ({ page: p }) => {
        await p.setViewportSize({ width: 1100, height: 420 });
        await p.setContent(page(theme));
        await expect.poll(() => poorText(p, '#r')).toEqual([]);
        mkdirSync(join(ROOT, '.dev-local'), { recursive: true });
        await p.screenshot({ path: join(ROOT, `.dev-local/62-rules-list-${theme}.png`) });
    });
}
