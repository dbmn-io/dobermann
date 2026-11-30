// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * dobermann#30, the template spelling: `{{ name : type extras | step | step | flag }}`. Every new spelling reads to the
 * same chain as the old one it replaces (so the run sends the same), every old spelling is still read and says how
 * it is written now, and what is unchanged stays so. The reader is template-rules.js, the one the run, Validate and
 * the body editor share (#29).
 */
import { expect } from 'chai';
import { TemplateRules } from '../../../data-loading/modifier-parser';
import { extractVariablesFromJsonTemplate } from '../../../data-loading/json-template-parser';
import { TemplateParser } from '../../../data-loading/template-parser';

const chainOf = (content: string) => TemplateRules.readContent(content).chain;
const nowOf = (content: string) => TemplateRules.readContent(content).newContent;

describe('Template spelling (dobermann#30): type extras after a space', () => {
    const same: Array<[string, string]> = [
        ['q:string 3', 'q:string|3'],
        ['q:string 3..', 'q:string|3-'],
        ['q:string ..10', 'q:string|-10'],
        ['q:string 5..100', 'q:string|5-100'],
        ['q:number >0', 'q:number|>0'],
        ['q:number <=100', 'q:number|<=100'],
        ['q:number int', 'q:number|int'],
        ['q:number >0 <=100 int', 'q:number|>0|<=100|int'],
        ['q:date iso', 'q:date:iso'],
        ['q:date +2d', 'q:date|+2d'],
        ['q:date iso +2d', 'q:date:iso|+2d'],
        ['q:list reasoncodes code', 'q:list|reasoncodes:code'],
        ['q:list sites', 'q:list|sites'],
        ['q:lookup uom tms wms', 'q:lookup|uom:tms>wms'],
        ['q:string 3 | upper | opt', 'q:string|3|upper|opt']
    ];
    for (const [now, old] of same) {
        it(`{{${now}}} reads as {{${old}}} always has`, () => {
            expect(chainOf(now)).to.equal(chainOf(old));
            expect(TemplateRules.readContent(now).error).to.equal(null);
        });
    }

    it('a number range is both ends, inclusive, as the search box writes it (#10)', () => {
        expect(chainOf('q:number 1..999')).to.equal('>=1|<=999');
        expect(chainOf('q:number 1..')).to.equal('>=1');
        expect(chainOf('q:number ..500')).to.equal('<=500');
    });

    it('extras in any order', () => {
        expect(chainOf('q:number int >0')).to.equal('int|>0');
        expect(chainOf('q:date +2d iso')).to.equal('+2d|iso');
    });

    it('a typed-in list: values in single quotes, a space inside one allowed (30 Nov)', () => {
        expect(chainOf("q:list 'EA' 'SET' 'BOX'")).to.equal("list:'EA' 'SET' 'BOX'");
        const mods = TemplateRules.parseModifiers(chainOf("q:list 'Each unit' 'Box'"), 'string').modifiers;
        expect(mods).to.deep.equal([{ kind: 'lookup', type: 'lookup', table: '', from: '', values: ['Each unit', 'Box'] }]);
        expect(TemplateRules.applyModifiers('Box', 'string', TemplateRules.parseModifiers("list:'Each unit' 'Box'", 'string'))).to.include({ success: true, value: 'Box' });
        expect(TemplateRules.applyModifiers('box', 'string', TemplateRules.parseModifiers("list:'Each unit' 'Box'", 'string')).error).to.equal("box isn't one of 'Each unit', 'Box'");
    });

    it('A8: {{A8:sequence local}} and {{A8:datetime iso}} are named as the run reads them', () => {
        const names = extractVariablesFromJsonTemplate(JSON.stringify({ a: '{{A8:sequence local}}', b: '{{A8:datetime iso}}', c: '{{A8:date iso +2d}}' })).variables.map(v => v.resolvedName);
        expect(names).to.deep.equal(['A8:sequence:local', 'A8:datetime:iso', 'A8:date:iso|+2d']);
    });

    it('says what is wrong in words: an extra a type does not take, an unknown type', () => {
        expect(TemplateRules.readContent('q:number >0 lots').error).to.match(/^lots isn't a check on a number/);
        expect(TemplateRules.readContent('q:string abc').error).to.match(/^abc isn't a length/);
        expect(TemplateRules.readContent('q:boolean yes').error).to.match(/^boolean takes nothing/);
        expect(TemplateRules.readContent('q:lookup uom tms').error).to.match(/^lookup needs a table and two columns/);
        expect(TemplateRules.readContent('q:strng 3').error).to.match(/^Unknown type 'strng'/);
    });

    it('an unfinished list is a hint while typing; list: is no longer accepted silently', () => {
        const unfinished = TemplateRules.readContent('q:list ');
        expect(unfinished.unfinished).to.match(/^now the table/);
        expect(TemplateRules.readContent('q:list:uom:wms').error).to.equal('Write the table after a space: {{name:list uom wms}}');
        expect(extractVariablesFromJsonTemplate(JSON.stringify({ a: '{{q:list:uom:wms}}' })).errors[0].message).to.match(/^Write the table after a space/);
    });
});

describe('Template spelling (dobermann#30): every old spelling is read, with how it is written now', () => {
    const converts: Array<[string, string]> = [
        ['q:string|3', 'q:string 3'],
        ['q:string|3-', 'q:string 3..'],
        ['q:string|-10', 'q:string ..10'],
        ['q:string|5-100', 'q:string 5..100'],
        ['q:string:3-5', 'q:string 3..5'],
        ['q:number|>0', 'q:number >0'],
        ['q:number|<=100', 'q:number <=100'],
        ['q:number|int', 'q:number int'],
        ['q:number:int|>=0', 'q:number int >=0'],
        ['q:number|rnd(2)', 'q:number | round:2'],
        ['q:date:iso', 'q:date iso'],
        ['q:date|+2d', 'q:date +2d'],
        ['q:date:iso|+2d', 'q:date iso +2d'],
        ["q:string|ifblank:'x'", "q:string | if:blank 'x'"],
        ['q:list|uom:wms', 'q:list uom wms'],
        ['q:lookup|uom:tms>wms', 'q:lookup uom tms wms'],
        ["q:lookup|uom:tms>wms|ifblank:'EA'", "q:lookup uom tms wms | if:blank 'EA'"],
        ['q:number|>0|rnd(2)|opt', 'q:number >0 | round:2 | opt'],
        ['A8:sequence:local', 'A8:sequence local'],
        ['A8:datetime:iso', 'A8:datetime iso']
    ];
    for (const [old, now] of converts) {
        it(`{{${old}}}: written now {{${now}}}, and read the same`, () => {
            const read = TemplateRules.readContent(old);
            expect(read.converts.length, 'a hint to convert').to.be.greaterThan(0);
            expect(nowOf(old)).to.equal(now);
            // (what it converts to judges every value the same way, and has nothing left to convert)
            if (read.kind === 'user') {
                const after = TemplateRules.readContent(now);
                const judge = (chain: string, type: typeof read.dataType, v: string) => {
                    const r = TemplateRules.applyModifiers(v, type, TemplateRules.extractModifiersFromFormat(chain, type).modifiers, { lookup: (_m, t) => ({ success: true, value: t + '!' }) });
                    return JSON.stringify([r.success, r.value instanceof Date ? r.value.toISOString() : r.value, r.omitKey]);
                };
                for (const v of ['', ' ', '1.234', '7', 'abcd', '2026-02-28']) {
                    expect(judge(after.chain, after.dataType, v), `"${v}"`).to.equal(judge(read.chain, read.dataType, v));
                }
            }
            expect(TemplateRules.readContent(now).converts).to.deep.equal([]);
        });
    }

    const unchanged = ['q:string|upper', 'q:string|lower', 'q:string|opt', 'q:number|null', 'q:boolean|asString', 'q:string|noTrim',
        'ENV:host', 'A8:PAGE:0', 'A8:SIZE:20', 'A8:sequence', 'q:number', 'q'];
    for (const content of unchanged) {
        it(`{{${content}}} is unchanged: no hint`, () => {
            expect(TemplateRules.readContent(content).converts).to.deep.equal([]);
        });
    }
});

describe('Template spelling (dobermann#30): what is sent', () => {
    const send = async (content: string, value: string) => {
        const result = await new TemplateParser().processTemplateAsync(JSON.stringify({ q: `{{${content}}}` }), { q: value });
        return result.success ? (JSON.parse(String(result.processedJson)) as { q?: unknown }).q : `fails: ${result.error}`;
    };
    it('steps run as written, then the type reads the value, then its checks', async () => {
        expect(await send('q:number int | ceil', '175.5')).to.equal(176);
        expect(await send('q:number | round:2', '1.239')).to.equal(1.24);
        expect(await send('q:string 2 | upper', 'ab')).to.equal('AB');
        expect(await send("q:string | if:blank 'none'", '')).to.equal('none');
        expect(await send("q:string | if:!blank 'set'", 'x')).to.equal('set');
        expect(await send('q:date iso +2d', '2026-02-28')).to.equal('2026-03-02');
        expect(await send('q:number >0 | opt', '')).to.equal(undefined);
        expect(String(await send('q:number >0', '0'))).to.match(/must be greater than 0/);
    });
});

describe('Template spelling (dobermann#30): @ another variable', () => {
    it('a loop is refused, naming the two (the formula engine finds it)', () => {
        const errors = extractVariablesFromJsonTemplate(JSON.stringify({ a: '{{a:number | multiply:@b}}', b: '{{b:number | add:@a}}' })).errors;
        expect(errors.map(e => e.message)).to.deep.equal(["a uses @b, and b uses @a: a value can't be worked out from itself. Take one of the @ out"]);
    });
    it('a step this reader cannot run yet stops the row in words, never sends the value without it', async () => {
        const result = await new TemplateParser().processTemplateAsync(JSON.stringify({ a: '{{a:number | multiply:@b}}', b: '{{b:number}}' }), { a: '2', b: '3' });
        expect(result.success).to.equal(false);
        expect(String(result.error)).to.match(/a step that uses another variable \(@b\) can't be run in a template yet/);
        const other = TemplateRules.parseModifiers('dropzeros:x', 'string').errors[0];
        expect(other).to.match(/can't be run in a template yet/);
    });
});
