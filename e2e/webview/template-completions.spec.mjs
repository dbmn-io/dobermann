/**
 * The template editor's checks and predictive text for the list and lookup types and ifblank
 * (src/webviews/endpoint/modules/template-completions.js), in a real browser; Monaco stood in for.
 *
 *   npm run test:e2e:webview      (no backend needed)
 */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = rel => readFileSync(join(ROOT, 'src/webviews', rel), 'utf8');
const page = () => `<!doctype html><html><head><script>
  window.monaco = { languages: { CompletionItemKind: { Text: 1, Module: 2, Field: 3, Keyword: 4, TypeParameter: 5, Function: 6, Variable: 7, Value: 8 }, CompletionItemInsertTextRule: { InsertAsSnippet: 4 } } };
  window.dbmnLookupTables = [{ name: 'UOM', columns: ['WMS', 'ERP', 'TMS'], samples: { WMS: ['EA', 'ST'], TMS: ['EA', 'SE'] } }, { name: 'Sites', columns: ['site'] }];
</script><script>${read('shared/template-rules.js')}</script><script>${read('endpoint/modules/template-completions.js')}</script></head><body></body></html>`;

test('list and lookup are steps (#30, James 2026-12-01): checked against the lookup tables; the old types are mistakes with a Quick Fix', async ({ page: p }) => {
    await p.setContent(page());
    const check = text => p.evaluate(t => { const r = window.TemplateCompletions.validate(t); return r.valid ? 'ok' : `${r.isWarning ? 'warn' : 'error'}: ${r.error}${r.convert ? ` [fix: ${r.convert.now}]` : ''}`; }, text);
    expect(await check('uom | list:uom wms')).toBe('ok');
    expect(await check('site | list:sites')).toBe('ok');
    expect(await check('uom:string | lookup:uom tms wms')).toBe('ok');
    expect(await check("uom:string | if:blank 'EA' | lookup:uom tms wms")).toBe('ok');
    expect(await check("uom:string | list:'EA' 'SET' 'BOX'")).toBe('ok');
    expect(await check('qty:number | lookup:uom tms wms')).toBe('ok');
    expect(await check("note | ifblank:'none'")).toBe('ok');
    expect(await check("note:string | ifblank:'none'")).toBe('ok');
    // (James, 2026-11-23: the text in quotes, only: single ones)
    expect(await check('note | ifblank:none')).toBe("error: Put the text in quotes: ifblank:'none'");
    expect(await check('note | ifblank:"none"')).toBe("error: Put the text in quotes: ifblank:'none'");
    // The tables, as the host gave them
    expect(await check('uom | list:units wms')).toBe('warn: No lookup table called units');
    expect(await check('uom | list:uom oms')).toBe('warn: UOM has no column called oms');
    expect(await check('uom | list:uom')).toBe('warn: UOM has 3 columns: name one, list:uom WMS');
    expect(await check('note | ifblank:')).toBe("error: ifblank needs the text a blank becomes, in quotes: ifblank:'none'");
    expect(await check('uom | lu:uom:tms>wms')).toMatch(/^error: lu is gone/);
    // The old types: a mistake, and Quick Fix writes the step
    expect(await check('uom:list|uom:wms')).toBe('error: list is a step now, not a type: write | list:uom wms [fix: uom:string | list:uom wms]');
    expect(await check('uom:lookup|uom:tms>wms')).toBe('error: lookup is a step now, not a type: write | lookup:uom tms wms [fix: uom:string | lookup:uom tms wms]');
    expect(await check('uom:list uom wms')).toBe('error: list is a step now, not a type: write | list:uom wms [fix: uom:string | list:uom wms]');
    expect(await check("uom:list 'EA' 'SET'")).toBe("error: list is a step now, not a type: write | list:'EA' 'SET' [fix: uom:string | list:'EA' 'SET']");
    expect(await check('uom:list:uom:wms')).toBe('error: list is a step now, not a type: write | list:uom wms [fix: uom:string | list:uom wms]');
    const spots = await p.evaluate(() => window.TemplateCompletions.oldSpellings('{ "a": "{{uom:list|uom:wms}}", "b": "{{x:string 3}}" }'));
    expect(spots.map(s => s.now)).toEqual(['uom:string | list:uom wms']);
});

test('#30: the new spelling reads; each old spelling has a hint to convert, and its new way', async ({ page: p }) => {
    await p.setContent(page());
    const check = text => p.evaluate(t => { const r = window.TemplateCompletions.validate(t); return r.valid ? (r.convert ? `convert: ${r.convert.now}` : r.hint ? `hint: ${r.hint}` : 'ok') : `${r.isWarning ? 'warn' : 'error'}: ${r.error}`; }, text);
    for (const ok of ['code:string 3', 'code:string 3..', 'code:string ..10', 'code:string 5..100', 'qty:number >0 <=100 int', 'qty:number 1..999',
        'ship:date iso +2d', 'reasonCode | list:reasoncodes code', 'site | list:sites', 'uom:string | lookup:uom tms wms', "uom:string | list:'EA' 'SET' 'BOX'",
        "uom:string | list:'Each unit' 'Box'", "uom:string | if:blank 'EA' | lookup:uom tms wms", 'qty:number opt | round:2', 'A8:sequence local', 'A8:datetime iso', 'ENV:host']) {
        const said = await check(ok);
        expect(said === 'ok' || said.startsWith('warn: No lookup table') || said.startsWith('warn: ENV'), `${ok}: ${said}`).toBe(true);
    }
    expect(await check('code:string|3')).toBe('convert: code:string 3');
    expect(await check('code:string|3-')).toBe('convert: code:string 3..');
    expect(await check('code:string|-10')).toBe('convert: code:string ..10');
    expect(await check('code:string|5-100')).toBe('convert: code:string 5..100');
    expect(await check('qty:number|>0|<=100|int')).toBe('convert: qty:number >0 <=100 int');
    expect(await check('qty:number|rnd(2)')).toBe('convert: qty:number | round:2');
    expect(await check('ship:date:iso')).toBe('convert: ship:date iso');
    expect(await check('ship:date:iso|+2d')).toBe('convert: ship:date iso +2d');
    expect(await check("note:string|ifblank:'x'")).toBe("convert: note:string | if:blank 'x'");
    expect(await check('A8:sequence:local')).toBe('convert: A8:sequence local');
    expect(await check('A8:datetime:iso')).toBe('convert: A8:datetime iso');
    // (a flag after a pipe: after the type now, James 2026-12-02; steps stay after their pipe)
    expect(await check('qty:number | round:2 | opt')).toBe('convert: qty:number opt | round:2');
    expect(await check('code:string|upper|opt')).toBe('convert: code:string opt | upper');
    // Unchanged: upper, lower, ENV, A8 PAGE and SIZE
    expect(await check('code:string | upper')).toBe('ok');
    expect(await check('A8:PAGE:0')).toBe('ok');
    expect(await check('A8:SIZE:20')).toBe('ok');
    expect(await check('qty:number >0 lots')).toMatch(/^error: lots isn't a check on a number/);
    const spots = await p.evaluate(() => window.TemplateCompletions.oldSpellings('{ "a": "{{code:string|3}}", "b": "{{ qty:number|>0 }}", "c": "{{x:string 3}}" }'));
    expect(spots.map(s => s.now)).toEqual(['code:string 3', 'qty:number >0']);
});

test('#30 predictive text: after list or lookup and a space the tables, then that table\'s columns with samples, then the other columns', async ({ page: p }) => {
    await p.setContent(page());
    const offer = (type, typed) => p.evaluate(([ty, t]) => (window.TemplateCompletions.listSuggestions(ty, t, {}) || []).map(s => s.label), [type, typed]);
    // (a list's own values first, James 2026-12-01: list:'EA' 'CS' 'BOX')
    expect(await offer('list', ' ')).toEqual(["'…' Type the values", 'UOM', 'Sites']);
    expect(await offer('lookup', ' uom ')).toEqual(['WMS', 'ERP', 'TMS']);
    expect(await offer('lookup', ' uom tms ')).toEqual(['WMS', 'ERP']);
    expect(await offer('list', ' uom wms ')).toEqual([]);
    const detail = await p.evaluate(() => window.TemplateCompletions.listSuggestions('list', ' uom ', {})[0].detail);
    expect(detail).toContain('EA, ST');
    await p.evaluate(() => { window.dbmnLookupTables = []; });
    expect(await offer('list', ' ')).toEqual(["'…' Type the values", 'No lookup tables yet']);
});
