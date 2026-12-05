// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * list and lookup are steps (dobermann#30, James 2026-12-01), with the same colon as every function, whatever the type:
 *   {{uom | list:uom wms}}                   no type is text; must be in uom's wms column, sent as it is
 *   {{uom:string | list:'EA' 'SET' 'BOX'}}   must be one of these (a space inside quotes is fine)
 *   {{uom:string | lookup:uom tms wms}}      found in tms, sent as its wms
 *   {{qty:number | lookup:packs code units}} steps first, then the type reads the result
 * A value not there stops the row, said where. The old types (`{{x:list|t:c}}`, `{{x:lookup|t:f>t}}`, `list t c` as a
 * type, `list:` as a type) are not read: each is a mistake, with the step it is now (Quick Fix writes it), and the run
 * refuses it with the same words.
 */
import { expect } from 'chai';
import { extractVariablesFromJsonTemplate } from '../../../data-loading/json-template-parser';
import { TemplateParser } from '../../../data-loading/template-parser';
import { listOffer, TemplateRules } from '../../../data-loading/modifier-parser';
import { lookupTablesNamed, lookupValuesOf, setTemplateLookupTables, templateUsesLookups } from '../../../data-loading/template-lookups';
import { ParameterCollectionService } from '../../../services/parameter/parameter-collection.service';
import type { LookupTable } from '../../../services/lookup-tables/lookup-tables';

const UOM: LookupTable = {
    id: 'lkp-uom', name: 'uom', updatedAt: '',
    columns: [{ id: 'c1', name: 'wms' }, { id: 'c2', name: 'tms' }],
    rows: [{ c1: 'EA', c2: 'EA' }, { c1: 'ST', c2: 'SE' }, { c1: 'CS', c2: 'CA' }]
};
const PACKS: LookupTable = { id: 'lkp-p', name: 'packs', updatedAt: '', columns: [{ id: 'a', name: 'code' }, { id: 'b', name: 'units' }], rows: [{ a: 'DZ', b: '12' }, { a: 'PR', b: '2' }] };
const SITES: LookupTable = { id: 'lkp-sites', name: 'sites', updatedAt: '', columns: [{ id: 's', name: 'site' }], rows: [{ s: 'DC01' }, { s: 'DC02' }] };
const THREE: LookupTable = { id: 'lkp-3', name: 'depots', updatedAt: '', columns: [{ id: 'a', name: 'code' }, { id: 'b', name: 'name' }, { id: 'c', name: 'city' }], rows: [{ a: 'D1', b: 'North', c: 'SYD' }] };

async function sends(template: Record<string, string>, row: Record<string, string>): Promise<Record<string, unknown> | string> {
    const result = await new TemplateParser().processTemplateAsync(JSON.stringify(template), row);
    return result.success ? JSON.parse(String(result.processedJson)) as Record<string, unknown> : `fails: ${String(result.error)}`;
}

describe('Template list and lookup steps (dobermann#30)', () => {
    beforeEach(() => setTemplateLookupTables([UOM, PACKS, SITES, THREE]));
    afterEach(() => setTemplateLookupTables([]));

    it('the four examples: list checks and sends as it is; lookup swaps; steps first, then the type reads the result', async () => {
        const t = { a: '{{a | list:uom wms}}', b: "{{b:string | list:'EA' 'SET' 'BOX'}}", c: '{{c:string | lookup:uom tms wms}}', d: '{{d:number | lookup:packs code units}}' };
        expect(await sends(t, { a: 'CS', b: 'SET', c: 'CA', d: 'DZ' })).to.deep.equal({ a: 'CS', b: 'SET', c: 'CS', d: 12 });
    });

    it('a value not there stops the row, said where; a one-column table needs no column named', async () => {
        expect(String(await sends({ a: '{{a | list:uom wms}}' }, { a: 'PL' }))).to.match(/PL isn't in uom's wms/);
        expect(String(await sends({ b: "{{b:string | list:'EA' 'SET'}}" }, { b: 'BOX' }))).to.match(/BOX isn't one of 'EA', 'SET'/);
        expect(String(await sends({ c: '{{c:string | lookup:uom tms wms}}' }, { c: 'XX' }))).to.match(/XX isn't in uom's tms/);
        expect(await sends({ s: '{{s | list:sites}}' }, { s: 'DC02' })).to.deep.equal({ s: 'DC02' });
        expect(String(await sends({ s: '{{s | list:depots}}' }, { s: 'D1' }))).to.match(/depots has 3 columns: name one, list:depots code/);
    });

    it('old spellings are not read: a mistake with the step it is now, and the run refuses with the same words', async () => {
        const cases: [string, string, string][] = [
            ['uom:list|uom:wms', 'list is a step now, not a type: write | list:uom wms', 'uom:string | list:uom wms'],
            ['uom:lookup|uom:tms>wms', 'lookup is a step now, not a type: write | lookup:uom tms wms', 'uom:string | lookup:uom tms wms'],
            ['uom:list uom wms', 'list is a step now, not a type: write | list:uom wms', 'uom:string | list:uom wms'],
            ["uom:lookup uom tms wms | if:blank 'EA'", 'lookup is a step now, not a type: write | lookup:uom tms wms', "uom:string | if:blank 'EA' | lookup:uom tms wms"],
            ["uom:list 'EA' 'SET'", "list is a step now, not a type: write | list:'EA' 'SET'", "uom:string | list:'EA' 'SET'"],
            ['uom:list:uom:wms', 'list is a step now, not a type: write | list:uom wms', 'uom:string | list:uom wms']
        ];
        for (const [content, error, now] of cases) {
            const read = TemplateRules.readContent(content);
            expect(read.error, content).to.equal(error);
            expect(read.newContent, content).to.equal(now);
            expect(read.converts.length, content).to.equal(1);
        }
        expect(String(await sends({ a: '{{a:list|uom:wms}}' }, { a: 'CS' }))).to.match(/list is a step now, not a type: write \| list:uom wms/);
    });

    it('what a list or lookup step offers: Validate\'s list of valid values (#32) and the Run API dialog\'s', () => {
        expect(listOffer(['trim', 'list:uom wms'])).to.deep.equal({ kind: 'list', table: 'uom', from: 'wms' });
        expect(listOffer("list:'EA' 'Each unit'")).to.deep.equal({ kind: 'list', table: '', from: '', values: ['EA', 'Each unit'] });
        expect(listOffer('lookup:uom tms wms')).to.deep.equal({ kind: 'lookup', table: 'uom', from: 'tms', to: 'wms' });
        expect(lookupValuesOf({ table: 'uom', from: 'tms' })).to.deep.equal(['EA', 'SE', 'CA']);
        expect(lookupValuesOf({ table: 'sites', from: '' })).to.deep.equal(['DC01', 'DC02']);
        expect(lookupValuesOf({ table: '', from: '', values: ['EA', 'SET'] })).to.deep.equal(['EA', 'SET']);
        const service = new ParameterCollectionService({ log() { /* */ }, debug() { /* */ }, info() { /* */ }, warn() { /* */ }, error() { /* */ } } as never) as unknown as { buildModalField(v: unknown): { suggestions?: string[] } };
        expect(service.buildModalField({ name: 'uom', isAutoGenerated: false, typeHint: 'string', formatModifier: 'lookup:uom tms wms' }).suggestions).to.deep.equal(['EA', 'SE', 'CA']);
    });

    it('a template that uses them, and the tables it names (read first, before a run)', () => {
        const text = JSON.stringify({ a: '{{a | list:uom wms}}', b: '{{b:string | lookup:Packs code units}}', c: "{{c | list:'EA'}}" });
        expect(templateUsesLookups(text)).to.equal(true);
        expect([...lookupTablesNamed(text)]).to.deep.equal(['uom', 'packs']);
        expect(templateUsesLookups(JSON.stringify({ a: '{{a:string | upper}}' }))).to.equal(false);
        expect(extractVariablesFromJsonTemplate(text).errors).to.deep.equal([]);
    });
});
