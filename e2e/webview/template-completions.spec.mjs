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
  window.monaco = { languages: { CompletionItemKind: { Text: 1, Module: 2, Field: 3, Keyword: 4, TypeParameter: 5, Function: 6, Variable: 7, Value: 8 } } };
  window.dbmnLookupTables = [{ name: 'UOM', columns: ['WMS', 'ERP', 'TMS'], samples: { WMS: ['EA', 'ST'], TMS: ['EA', 'SE'] } }, { name: 'Sites', columns: ['site'] }];
</script><script>${read('shared/template-rules.js')}</script><script>${read('endpoint/modules/template-completions.js')}</script></head><body></body></html>`;

test('list and lookup: checked against the lookup tables; ifblank and {{name | …}} read; an old lu said what it is now', async ({ page: p }) => {
    // James, 2026-11-23: list and lookup are types; "if a lu table has only one column, could we use shorthand?"
    await p.setContent(page());
    const check = text => p.evaluate(t => { const r = window.TemplateCompletions.validate(t); return r.valid ? 'ok' : `${r.isWarning ? 'warn' : 'error'}: ${r.error}`; }, text);
    expect(await check('uom:list|uom:wms')).toBe('ok');
    expect(await check('site:list|sites')).toBe('ok');
    expect(await check('uom:lookup|uom:tms>wms')).toBe('ok');
    expect(await check("uom:lookup|uom:tms>wms|ifblank:'EA'")).toBe('ok');
    expect(await check("note | ifblank:'none'")).toBe('ok');
    expect(await check("note:string | ifblank:'none'")).toBe('ok');
    // (James, 2026-11-23: the text in quotes, only: single ones)
    expect(await check('note | ifblank:none')).toBe("error: Put the text in quotes: ifblank:'none'");
    expect(await check('note | ifblank:"none"')).toBe("error: Put the text in quotes: ifblank:'none'");
    // #30: an unfinished list is a hint, not a mistake; the old list: is no longer accepted silently
    expect(await check('uom:list')).toBe('ok');
    expect(await check('uom:lookup|uom:tms')).toBe('error: lookup needs a table and two columns: {{name:lookup table from to}}');
    expect(await check('uom:list:uom:wms')).toBe('error: Write the table after a space: {{name:list uom wms}}');
    expect(await check('uom:list|units:wms')).toBe('warn: No lookup table called units');
    expect(await check('uom:list|uom:oms')).toBe('warn: UOM has no column called oms');
    expect(await check('uom:list|uom')).toBe('warn: UOM has more than one column: say which, e.g. list uom wms');
    expect(await check('note | ifblank:')).toBe("error: ifblank needs the text a blank becomes, in quotes: ifblank:'none'");
    expect(await check('uom | lu:uom:tms>wms')).toMatch(/^error: lu is now a type/);
});

test('predictive text: after list| the tables, after the table\'s colon its columns, after > the other columns, after | the modifiers', async ({ page: p }) => {
    await p.setContent(page());
    const offer = (type, typed) => p.evaluate(([ty, t]) => (window.TemplateCompletions.listSuggestions(ty, t, {}) || []).map(s => s.label), [type, typed]);
    expect(await offer('list', '')).toEqual(['UOM', 'Sites']);
    expect(await offer('lookup', 'uom:')).toEqual(['WMS', 'ERP', 'TMS']);
    expect(await offer('lookup', 'uom:tms>')).toEqual(['WMS', 'ERP']);
    expect(await offer('list', 'uom:wms>')).toEqual([]);
    expect(await offer('lookup', 'uom:tms>wms|')).toContain("ifblank:''");
});

test('#30: the new spelling reads; each old spelling has a hint to convert, and its new way', async ({ page: p }) => {
    await p.setContent(page());
    const check = text => p.evaluate(t => { const r = window.TemplateCompletions.validate(t); return r.valid ? (r.convert ? `convert: ${r.convert.now}` : r.hint ? `hint: ${r.hint}` : 'ok') : `${r.isWarning ? 'warn' : 'error'}: ${r.error}`; }, text);
    for (const ok of ['code:string 3', 'code:string 3..', 'code:string ..10', 'code:string 5..100', 'qty:number >0 <=100 int', 'qty:number 1..999',
        'ship:date iso +2d', 'reasonCode:list reasoncodes code', 'site:list sites', 'uom:lookup uom tms wms', "uom:list 'EA' 'SET' 'BOX'",
        "uom:list 'Each unit' 'Box'", "uom:lookup uom tms wms | if:blank 'EA'", 'qty:number | round:2 | opt', 'A8:sequence local', 'A8:datetime iso', 'ENV:host']) {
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
    expect(await check('uom:list|uom:wms')).toBe('convert: uom:list uom wms');
    expect(await check('uom:lookup|uom:tms>wms')).toBe('convert: uom:lookup uom tms wms');
    expect(await check('A8:sequence:local')).toBe('convert: A8:sequence local');
    expect(await check('A8:datetime:iso')).toBe('convert: A8:datetime iso');
    // Unchanged: upper, lower, the flags, ENV, A8 PAGE and SIZE
    expect(await check('code:string|upper|opt')).toBe('ok');
    expect(await check('A8:PAGE:0')).toBe('ok');
    expect(await check('A8:SIZE:20')).toBe('ok');
    expect(await check('uom:list ')).toMatch(/^hint: now the table/);
    expect(await check('qty:number >0 lots')).toMatch(/^error: lots isn't a check on a number/);
    const spots = await p.evaluate(() => window.TemplateCompletions.oldSpellings('{ "a": "{{code:string|3}}", "b": "{{ qty:number|>0 }}", "c": "{{x:string 3}}" }'));
    expect(spots.map(s => s.now)).toEqual(['code:string 3', 'qty:number >0']);
});

test('#30 predictive text: after list or lookup and a space the tables, then that table\'s columns with samples, then the other columns', async ({ page: p }) => {
    await p.setContent(page());
    const offer = (type, typed) => p.evaluate(([ty, t]) => (window.TemplateCompletions.listSuggestions(ty, t, {}) || []).map(s => s.label), [type, typed]);
    expect(await offer('list', ' ')).toEqual(['UOM', 'Sites']);
    expect(await offer('lookup', ' uom ')).toEqual(['WMS', 'ERP', 'TMS']);
    expect(await offer('lookup', ' uom tms ')).toEqual(['WMS', 'ERP']);
    expect(await offer('list', ' uom wms ')).toEqual([]);
    const detail = await p.evaluate(() => window.TemplateCompletions.listSuggestions('list', ' uom ', {})[0].detail);
    expect(detail).toContain('EA, ST');
    await p.evaluate(() => { window.dbmnLookupTables = []; });
    expect(await offer('list', ' ')).toEqual(['No lookup tables yet']);
});
