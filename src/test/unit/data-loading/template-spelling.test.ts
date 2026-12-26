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
import { templateStepNotes } from '../../../data-loading/template-notes';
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

    it('a typed-in list is a step (James, 2026-12-01): values in single quotes, a space inside one allowed', () => {
        expect(TemplateRules.readContent("q:string | list:'EA' 'SET' 'BOX'").steps).to.deep.equal(["list:'EA' 'SET' 'BOX'"]);
        expect(TemplateRules.listOffer("list:'Each unit' 'Box'")).to.deep.equal({ kind: 'list', table: '', from: '', values: ['Each unit', 'Box'] });
    });

    it('A8: {{A8:sequence local}} and {{A8:datetime iso}} are named as the run reads them', () => {
        const names = extractVariablesFromJsonTemplate(JSON.stringify({ a: '{{A8:sequence local}}', b: '{{A8:datetime iso}}', c: '{{A8:date iso +2d}}' })).variables.map(v => v.resolvedName);
        expect(names).to.deep.equal(['A8:sequence:local', 'A8:datetime:iso', 'A8:date:iso|+2d']);
    });

    it('says what is wrong in words: an extra a type does not take, an unknown type', () => {
        expect(TemplateRules.readContent('q:number >0 lots').error).to.match(/^lots isn't a check on a number/);
        expect(TemplateRules.readContent('q:string abc').error).to.match(/^abc isn't a length/);
        expect(TemplateRules.readContent('q:boolean yes').error).to.match(/^boolean takes nothing/);
        expect(TemplateRules.readContent('q:lookup uom tms').error).to.match(/^lookup is a step now, not a type/);
        expect(TemplateRules.readContent('q:strng 3').error).to.match(/^Unknown type 'strng'/);
        expect(TemplateRules.readContent('q:date yyyy-mm-dd').error).to.equal("yyyy-mm-dd: write a date's format in capitals, YYYY-MM-DD (MM is the month, mm the minutes): date YYYY-MM-DD");
        expect(TemplateRules.readContent("q:datetime 'dd/mm/yyyy hh:mm'").error).to.match(/datetime 'DD\/MM\/YYYY HH:mm'$/);
    });

    it('list: as a type is a mistake too, with the step it is now', () => {
        expect(TemplateRules.readContent('q:list:uom:wms').error).to.equal('list is a step now, not a type: write | list:uom wms');
        expect(extractVariablesFromJsonTemplate(JSON.stringify({ a: '{{q:list:uom:wms}}' })).errors[0].message).to.match(/^list is a step now, not a type/);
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
        // (a flag is written after the type and its checks: James, 2026-12-02, "a param of the type, not a chain")
        ['q:number|>0|rnd(2)|opt', 'q:number >0 opt | round:2'],
        ['q:string|opt', 'q:string opt'],
        ['q:number|null', 'q:number null'],
        ['q:boolean|asString', 'q:boolean asString'],
        ['q:string|noTrim', 'q:string noTrim'],
        ['q:string | trim | opt', 'q:string opt | trim'],
        ['note | trim | opt', 'note:string opt | trim'],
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
                    const r = TemplateRules.applyModifiers(v, type, TemplateRules.extractModifiersFromFormat(chain, type).modifiers);
                    return JSON.stringify([r.success, r.value instanceof Date ? r.value.toISOString() : r.value, r.omitKey]);
                };
                for (const v of ['', ' ', '1.234', '7', 'abcd', '2026-02-28']) {
                    expect(judge(after.chain, after.dataType, v), `"${v}"`).to.equal(judge(read.chain, read.dataType, v));
                }
            }
            expect(TemplateRules.readContent(now).converts).to.deep.equal([]);
        });
    }

    const unchanged = ['q:string|upper', 'q:string|lower', 'q:string opt', 'q:number >=0 null', 'q:boolean asString', 'q:string noTrim | trim',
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
        // (the new place, and the old, send the same)
        expect(await send('q:number >0 opt', '')).to.equal(undefined);
        expect(await send('q:number >=0 null', '')).to.equal(null);
        expect(await send('q:number asString', '5')).to.equal('5');
        expect(String(await send('q:number >0', '0'))).to.match(/must be > 0/);
    });
});

describe('Template spelling (dobermann#30): @ another variable', () => {
    it('a loop is refused, naming the two (the formula engine finds it)', () => {
        const errors = extractVariablesFromJsonTemplate(JSON.stringify({ a: '{{a:number | multiply:@b}}', b: '{{b:number | add:@a}}' })).errors;
        expect(errors.map(e => e.message)).to.deep.equal(["a uses @b, and b uses @a: a value can't be worked out from itself. Take one of the @ out"]);
    });
    it('@x is another variable of the row, as mapped, before its own steps; brackets are worked out first', async () => {
        const send = async (body: Record<string, string>, row: Record<string, string>) => {
            const result = await new TemplateParser().processTemplateAsync(JSON.stringify(body), row);
            return result.success ? JSON.parse(String(result.processedJson)) : `fails: ${result.error}`;
        };
        expect(await send({ a: '{{a:number | multiply:@b}}', b: '{{b:number | add:100}}' }, { a: '2', b: '3' })).to.deep.equal({ a: 6, b: 103 });
        expect(await send({ t: '{{FX:t:number | @q | multiply:@p | round:2}}', q: '{{q:number >0}}', p: '{{p:number >0}}' }, { q: '3', p: '1.257' })).to.deep.equal({ t: 3.77, q: 3, p: 1.257 });
        expect(await send({ t: '{{FX:t:number | @q | subtract:(@q | multiply:0.1)}}', q: '{{q:number}}' }, { q: '50' })).to.deep.equal({ t: 45, q: 50 });
        expect(String(await send({ t: '{{FX:t:number | @q | divide:@p}}', q: '{{q:number}}', p: '{{p:number}}' }, { q: '5', p: '0' }))).to.match(/^fails: t: /);
        expect(TemplateRules.parseModifiers('dropzeros', 'string').steps).to.equal('dropzeros');
    });

});

describe('Template spelling (dobermann#30): what the body editor is told of the steps', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { templateStepNotes } = require('../../../data-loading/template-notes') as typeof import('../../../data-loading/template-notes');
    it('a step that cannot be read, an unknown modifier, a loop, and a check on a calculated value', () => {
        const notes = templateStepNotes(JSON.stringify({
            a: '{{a:number | multiply:}}', b: '{{b:string|foo}}', c: '{{c:number | add:@d}}', d: '{{d:number | add:@c}}',
            t: '{{FX:t:number >0 | @q | multiply:@p}}', q: '{{q:number}}', p: '{{p:number}}', ok: '{{ok:number | round:2}}',
            adj: '{{adj:number >0 | multiply:@p}}'
        }));
        const by = Object.fromEntries(notes.map(n => [n.content.replace(/^FX:/, '').split(':')[0], n]));
        expect(by.a.isWarning).to.not.equal(true);
        expect(by.b.message).to.equal('Unknown string modifier: foo');
        expect(by.c.message).to.match(/^c uses @d, and d uses @c/);
        expect(by.t.isWarning).to.equal(true);
        expect(by.t.message).to.match(/^A calculated value has no checks of its own: put them on its inputs \(@q, @p\)/);
        expect(by.ok).to.equal(undefined);
        // (a mapped value adjusted by another is not calculated: its checks are its own)
        expect(by.adj).to.equal(undefined);
    });
});

describe('Template spelling (dobermann#30): a variable\'s steps written into the template (Map\'s Update Endpoint Template)', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { writeVariableChain } = require('../../../data-loading/template-write') as typeof import('../../../data-loading/template-write');
    it('writes the steps in the new spelling, keeping the type, its extras and its flags', () => {
        expect(writeVariableChain('{"q":"{{qty:number|>0|rnd(2)|opt}}"}', 'qty', 'multiply:@price | round:2'))
            .to.equal('{"q":"{{qty:number >0 opt | multiply:@price | round:2}}"}');
        expect(writeVariableChain('{"s":"{{sku:string 3..10 | upper}}","t":"PRE-{{sku:string 3..10 | upper}}"}', 'sku', 'trim | lower'))
            .to.equal('{"s":"{{sku:string 3..10 | trim | lower}}","t":"PRE-{{sku:string 3..10 | trim | lower}}"}');
        expect(writeVariableChain('{"note":"{{note}}"}', 'note', "if:blank 'none'")).to.equal(`{"note":"{{note | if:blank 'none'}}"}`);
        expect(writeVariableChain('{"qty":"{{:number >0}}"}', 'qty', 'ceil')).to.equal('{"qty":"{{:number >0 | ceil}}"}');
        expect(writeVariableChain('{"u":"{{uom:string | lookup:uom tms wms}}"}', 'uom', 'trim | lookup:uom tms wms')).to.equal('{"u":"{{uom:string | trim | lookup:uom tms wms}}"}');
    });
    it('leaves other variables, A8 and ENV as they were, and reads back to the same rules', () => {
        const t = '{"a":"{{A8:sequence}}","e":"{{ENV:org}}","o":"{{other:string|3}}","q":"{{qty:number}}"}';
        const written = writeVariableChain(t, 'qty', 'round:2');
        expect(written).to.equal('{"a":"{{A8:sequence}}","e":"{{ENV:org}}","o":"{{other:string|3}}","q":"{{qty:number | round:2}}"}');
        expect(TemplateRules.readContent('qty:number | round:2').chain).to.equal('round:2');
    });
});

describe('Template spelling (dobermann#30): the synchronous path reads the new spelling', () => {
    it('TemplateParser.processTemplate finds and replaces placeholders written the new way, by where they are', () => {
        const parser = new TemplateParser();
        const r = parser.processTemplate(JSON.stringify({ q: '{{q:number >0 | round:2}}', s: 'PRE-{{s:string 2..5 | upper}}', d: '{{d:date iso +2d}}', o: '{{o:string | opt}}' }), { q: '1.234', s: 'ab', d: '2026-02-28', o: '' });
        expect(r.success, r.error).to.equal(true);
        expect(JSON.parse(String(r.processedJson))).to.deep.equal({ q: 1.23, s: 'PRE-AB', d: '2026-03-02' });
        const bad = parser.processTemplate(JSON.stringify({ q: '{{q:number >0}}' }), { q: '0' });
        expect(bad.success).to.equal(false);
        expect(String(bad.error)).to.match(/must be > 0/);
        const old = parser.processTemplate(JSON.stringify({ q: '{{q:number|>0|rnd(2)}}', a: '{{A8:sequence}}' }), { q: '1.239' });
        expect(JSON.parse(String(old.processedJson))).to.deep.equal({ q: 1.24, a: '{{A8:sequence}}' });
    });
});

describe('Template spelling (dobermann#30): FX:, a calculated value (James, 2026-12-01)', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { extractBatchTemplateVariables } = require('../../../webviews/run-batch/batch-template-variables') as typeof import('../../../webviews/run-batch/batch-template-variables');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { writeVariableChain } = require('../../../data-loading/template-write') as typeof import('../../../data-loading/template-write');
    it('is named without its prefix, keeps its type, and is never mapped', () => {
        const body = JSON.stringify({ q: '{{qty:number}}', t: '{{FX:totalCost:number | @qty | multiply:2}}' });
        const found = extractVariablesFromJsonTemplate(body).variables;
        expect(found.map(v => [v.resolvedName, v.dataType, !!v.isCalculated])).to.deep.equal([['qty', 'number', false], ['totalCost', 'number', true]]);
        expect(extractBatchTemplateVariables({ body }).map(v => v.name)).to.deep.equal(['qty']);
    });
    it('must start from @x or a typed value: the editor and the run say so', () => {
        expect(TemplateRules.readContent('FX:t:number | multiply:@p').error).to.match(/^An FX: value starts from another variable, an input or a value/);
        expect(TemplateRules.readContent("FX:t:string | 'ACME-' | join:@ @sku").error).to.equal(null);
        expect(TemplateRules.readContent('FX:t:number | 100 | subtract:@p').error).to.equal(null);
        expect(extractVariablesFromJsonTemplate(JSON.stringify({ t: '{{FX:t:number | multiply:@p}}' })).errors[0].message).to.match(/^An FX: value/);
    });
    it('is worked out at the run with no column of its own, and other variables name it @totalCost', async () => {
        const body = { q: '{{qty:number}}', t: '{{FX:totalCost:number | @qty | multiply:2}}', u: '{{FX:twice:number | @totalCost | multiply:2}}' };
        const r = await new TemplateParser().processTemplateAsync(JSON.stringify(body), { qty: '3' });
        expect(r.success, r.error).to.equal(true);
        expect(JSON.parse(String(r.processedJson))).to.deep.equal({ q: 3, t: 6, u: 12 });
    });
    it('starts from typed text or a number at the run, and is written back as typed', async () => {
        const run = async (body: Record<string, string>, row: Record<string, string>) => {
            const r = await new TemplateParser().processTemplateAsync(JSON.stringify(body), row);
            return r.success ? JSON.parse(String(r.processedJson)) as unknown : `fails: ${String(r.error)}`;
        };
        expect(await run({ d: '{{discount:number}}', p: '{{FX:pay:number | 100 | subtract:@discount}}' }, { discount: '15' })).to.deep.equal({ d: 15, p: 85 });
        expect(await run({ s: '{{sku}}', k: "{{FX:k:string | 'ACME-' | join:@ @sku}}" }, { sku: '42' })).to.deep.equal({ s: '42', k: 'ACME-42' });
        // (an input beside it; text that starts from a number, which is not a length; untyped; a negative)
        expect(await run({ p: '{{FX:pay:number | 100 | subtract:discount:number}}' }, { discount: '15' })).to.deep.equal({ p: 85 });
        expect(await run({ s: '{{sku}}', k: '{{FX:k:string | 50 | join:@ @sku}}' }, { sku: 'A' })).to.deep.equal({ s: 'A', k: '50A' });
        expect(await run({ s: '{{sku}}', k: "{{FX:k | 'A|B-' | join:@ @sku}}" }, { sku: '42' })).to.deep.equal({ s: '42', k: 'A|B-42' });
        expect(await run({ q: '{{qty:number}}', n: '{{FX:n:number | -1.5 | multiply:@qty}}' }, { qty: '2' })).to.deep.equal({ q: 2, n: -3 });
        for (const written of ["FX:k:string | 'ACME-' | join:@ @sku", 'FX:p:number | 100 | subtract:@d', "FX:k:string null | 50 | join:@ @sku"]) {
            expect(TemplateRules.readContent(written).newContent).to.equal(written);
        }
        // (only a calculated value: a mapped one starts from its own, and 50 is still its length)
        expect(TemplateRules.readContent('sku:string | 50').newContent).to.equal('sku:string 50');
        expect(await run({ s: "{{sku:string | 'ACME-' | upper}}" }, { sku: 'a' })).to.match(/^fails/);
        expect(templateStepNotes(JSON.stringify({ d: '{{discount:number}}', p: '{{FX:pay:number | 100 | subtract:@discount}}' }))).to.deep.equal([]);
        // (what is wrong after it is still said)
        expect(templateStepNotes(JSON.stringify({ p: '{{FX:pay:number | 100 | subtract:@nope}}' })).map(n => n.message)).to.deep.equal(['No variable called nope']);
    });
    it('Map writes its steps back with its prefix', () => {
        expect(writeVariableChain('{"d":"{{d:number}}","t":"{{FX:t:number | 100 | subtract:@d}}"}', 't', '100 | subtract:@d | round:2')).to.equal('{"d":"{{d:number}}","t":"{{FX:t:number | 100 | subtract:@d | round:2}}"}');
        expect(writeVariableChain('{"t":"{{FX:t:number | @q | add:1}}"}', 't', '@q | add:2')).to.equal('{"t":"{{FX:t:number | @q | add:2}}"}');
    });
});

describe('The body editor\'s Format: every placeholder in the one spelling, spacing only (James, 2026-12-01)', () => {
    const send = async (body: string, row: Record<string, string>) => {
        const result = await new TemplateParser().processTemplateAsync(body, row);
        return result.success ? String(result.processedJson) : `fails: ${String(result.error)}`;
    };
    // Every spelling: new and old, types, extras, steps, flags, A8, ENV, inputs, FX, quotes holding a pipe or spaces
    const contents = [
        'q', 'q:string', 'q:string|opt', 'q:string |opt', 'q:string| opt', 'q:string|upper|opt', 'q:string 3', 'q:string|3', 'q:string|3-',
        'q:string|5-100', 'q:string:3-5', 'q:number', 'q:number|>0', 'q:number >0 int', 'q:number|>0|rnd(2)|opt', 'q:number|null',
        'q:number | round:2|opt', 'q:boolean', 'q:boolean|asString', 'q:date:iso', 'q:date|+2d', 'q:date iso +2d', "q:string|ifblank:'x'",
        "q:string|ifblank:'a | b'", "q:string | replace:'|' '/'", "q|replace:'  two  ' 'one'", 'q:string|noTrim', "q:string|if:blank 'EA'|upper",
        'q:string|trim|upper|first:3', "q:string|join:@ ' ' @r", 'r:string', "FX:t:string|@q|join:@ '-' @r", 'A8:sequence', 'A8:sequence:local',
        'A8:datetime:iso', ' q:string|upper ', 'q:string | upper', "q:string|list:'A' 'B b'", 'q:string|||upper'
    ];
    const rows: Record<string, string>[] = [{ q: ' Ab ', r: 'z' }, { q: '', r: '' }, { q: '12.345', r: 'y' }, { q: '2026-02-28', r: 'x' }, { q: 'A', r: 'B b' }, { q: 'true', r: '' }];

    for (const content of contents) {
        it(`{{${content}}}: spaced, and sends exactly what it sent; an old spelling keeps its hint`, async () => {
            const spaced = TemplateRules.spacedContent(content);
            // (none at the ends; formatting twice changes nothing)
            expect(spaced).to.not.match(/^\s|\s$/);
            expect(TemplateRules.spacedContent(spaced)).to.equal(spaced);
            const body = JSON.stringify({ a: `{{${content}}}`, keep: '{{r:string}}' });
            const formatted = TemplateRules.spaceTemplate(body);
            for (const row of rows) expect(await send(formatted, row), JSON.stringify(row)).to.equal(await send(body, row));
            expect(TemplateRules.readContent(spaced.trim()).converts.length > 0, 'still an old spelling to convert').to.equal(TemplateRules.readContent(content.trim()).converts.length > 0);
            expect(TemplateRules.readContent(spaced.trim()).error).to.equal(TemplateRules.readContent(content.trim()).error);
        });
    }

    it('the examples: supplierSku, the pipes spaced, quotes and the text around placeholders left alone', () => {
        expect(TemplateRules.spaceTemplate('{ "s": "{{supplierSku:string|opt}}", "n": "x|y" }')).to.equal('{ "s": "{{supplierSku:string | opt}}", "n": "x|y" }');
        expect(TemplateRules.spacedContent("q:string|replace:'|' '/'|upper")).to.equal("q:string | replace:'|' '/' | upper");
        expect(TemplateRules.spacedContent('q:number   |  >0|rnd(2)')).to.equal('q:number | >0 | rnd(2)');
        expect(TemplateRules.spacedContent('q:string | upper')).to.equal('q:string | upper');
        expect(TemplateRules.spacedContent('q')).to.equal('q');
    });
});
