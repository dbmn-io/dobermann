// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * dobermann#29: Validate's verdict on a cell is the run's. Validate (the REAL dt-data-entry-grid.js, in a page) and the
 * run (TemplateParser.processTemplateAsync, what JsonGenerator calls for every request) are given the same template
 * and value, and must agree: both refuse it, or both let it through and Validate lets through what is sent.
 *
 * The pairs are #29's tables (found 26 Nov 2026 by comparing the two readers), then a few that already agreed, then the
 * new spelling of #30 (type extras after a space), which both must read the same way too.
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';
import { TemplateParser } from '../../../../data-loading/template-parser';
import { setTemplateLookupTables } from '../../../../data-loading/template-lookups';
import { stepsForRows, templateTables, type StepsRow } from '../../../../data-loading/template-steps';
import { steppedVariablesOf } from '../../../../webviews/run-batch/batch-template-variables';
import type { LookupTable } from '../../../../services/lookup-tables/lookup-tables';

const SHARED = path.resolve(__dirname, '../../../../../src/webviews/shared');
const SCRIPTS = ['json-comment-stripper.js', 'lookup-value.js', 'template-rules.js', 'dt-data-entry-grid.js', 'date-read.js'];

const UOM: LookupTable = {
    id: 'lkp-uom', name: 'UOM', updatedAt: '',
    columns: [{ id: 'c1', name: 'WMS' }, { id: 'c2', name: 'TMS' }],
    rows: [{ c1: 'EA', c2: 'EA' }, { c1: 'ST', c2: 'SE' }, { c1: 'CS', c2: 'CA' }]
};

interface GridVariable { name: string; dataType: string; modifiers: Record<string, unknown> }
interface Grid {
    init(state: Record<string, unknown>, vscode: () => unknown): void;
    setLookupTables(tables: unknown[]): void;
    extractTemplateVariablesFromEndpoint(endpoint: unknown): GridVariable[];
    validateDataModelRow(row: string[], index: number): Array<{ error: string }>;
    validateGridForBlankCells(): { valid: boolean };
    stepsAnswered(message: unknown): void;
    stepsPending(): number;
}

/**
 * Validate's answer: null when the cell passes, else what it says. A template's steps are worked out by the app, as
 * the page asks it (`template.steps`): here the host's own answer, given back to the page.
 */
async function validateSays(content: string, value: string): Promise<string | null> {
    const dom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
    const w = dom.window as unknown as { eval(code: string): void; DTDataEntryGrid: Grid };
    const endpoint = { method: 'POST', path: '/x', body: JSON.stringify({ q: `{{${content}}}` }) };
    const asked: StepsRow[] = [];
    for (const file of SCRIPTS) {
        const at = path.join(SHARED, file);
        if (fs.existsSync(at)) w.eval(fs.readFileSync(at, 'utf8'));
    }
    const grid = w.DTDataEntryGrid;
    const variables = grid.extractTemplateVariablesFromEndpoint(endpoint);
    const row = [value];
    const state: Record<string, unknown> = { gridTemplateVariables: variables, gridDataModel: [row], sourceTypes: {} };
    grid.init(state, () => ({ postMessage(m: { type: string; rows: StepsRow[] }) { if (m.type === 'template.steps') asked.push(...m.rows); } }));
    grid.setLookupTables([UOM]);
    let errors = grid.validateDataModelRow(row, 0);
    if (grid.stepsPending() > 0) {
        await new Promise(resolve => setTimeout(resolve, 5));
        grid.stepsAnswered({ rows: stepsForRows(steppedVariablesOf(endpoint), asked, templateTables([UOM])) });
        errors = grid.validateDataModelRow(row, 0);
    }
    if (errors.length) return errors[0].error;
    // (a required cell left blank: Validate's blank-cell check)
    if (!grid.validateGridForBlankCells().valid) return 'Required';
    return null;
}

/** The run's answer: what is sent, or why it fails. */
async function runSends(content: string, value: string): Promise<{ sent?: unknown; omitted?: boolean; fails?: string }> {
    setTemplateLookupTables([UOM]);
    const result = await new TemplateParser().processTemplateAsync(JSON.stringify({ q: `{{${content}}}` }), { q: value });
    setTemplateLookupTables([]);
    if (!result.success) return { fails: String(result.error) };
    const body = JSON.parse(String(result.processedJson)) as Record<string, unknown>;
    return 'q' in body ? { sent: body.q } : { omitted: true };
}

interface Pair { content: string; value: string; sends?: unknown; refused?: true }
const pairs: Array<[string, Pair[]]> = [
    ['#29: Validate passed, the run refused', [
        { content: 'q:string:3-5', value: 'ab', refused: true },
        { content: 'q:string:5', value: 'abcd', refused: true },
        { content: 'q:number', value: '1,428', refused: true },
        { content: 'q:number', value: '12abc', refused: true },
        { content: 'q:boolean', value: 'maybe', refused: true },
        { content: 'q:boolean', value: '', refused: true },
        { content: 'q:datetime', value: 'tomorrow', refused: true }
    ]],
    ['#29: Validate refused, the run would send', [
        { content: 'q:number|ceil|int', value: '175.5', sends: 176 },
        { content: 'q:number|floor|int', value: '175.5', sends: 175 },
        { content: 'q:number|rnd(0)|int', value: '175.5', sends: 176 },
        { content: 'q:string|notrim|3', value: ' ab', sends: ' ab' }
    ]],
    ['#29: the run was the lenient one', [
        { content: 'q:date', value: '2026-02-30', refused: true }
    ]],
    ['already agreed, and still do', [
        { content: 'q:string|3-5', value: 'abcd', sends: 'abcd' },
        { content: 'q:number|>0', value: '0', refused: true },
        { content: 'q:number:int|>=0', value: '175.5', refused: true },
        { content: 'q:number|>=0|<=10', value: '10', sends: 10 },
        { content: 'q:string|upper', value: 'ab', sends: 'AB' },
        { content: 'q:date', value: '2026-02-28', sends: '20260228' },
        { content: 'q:boolean', value: 'yes', sends: true },
        { content: 'q:string|opt', value: '', refused: undefined },
        { content: 'q | list:UOM WMS', value: 'ST', sends: 'ST' },
        { content: 'q | list:UOM WMS', value: 'XX', refused: true },
        { content: 'q:string | lookup:UOM TMS WMS', value: 'SE', sends: 'ST' },
        { content: "q:string|ifblank:'none'", value: '', sends: 'none' }
    ]],
    ['#30: the new spelling, read the same way by both', [
        { content: 'q:string 3', value: 'abc', sends: 'abc' },
        { content: 'q:string 3', value: 'ab', refused: true },
        { content: 'q:string 3..', value: 'ab', refused: true },
        { content: 'q:string ..3', value: 'abcd', refused: true },
        { content: 'q:string 2..4', value: 'abcd', sends: 'abcd' },
        { content: 'q:string 2..4', value: 'abcde', refused: true },
        { content: 'q:number >0 <=100 int', value: '100', sends: 100 },
        { content: 'q:number >0 <=100 int', value: '0', refused: true },
        { content: 'q:number >0 <=100 int', value: '5.5', refused: true },
        { content: 'q:number 1..999', value: '999', sends: 999 },
        { content: 'q:number 1..999', value: '1000', refused: true },
        { content: 'q:number | round:2', value: '1.234', sends: 1.23 },
        { content: 'q:number int | ceil', value: '175.5', sends: 176 },
        { content: 'q:date iso', value: '2026-02-28', sends: '2026-02-28' },
        { content: 'q:date iso +2d', value: '2026-02-28', sends: '2026-03-02' },
        { content: 'q:date iso', value: '2026-02-30', refused: true },
        { content: 'q | list:uom wms', value: 'ST', sends: 'ST' },
        { content: 'q | list:uom wms', value: 'SE', refused: true },
        { content: 'q:string | lookup:uom tms wms', value: 'SE', sends: 'ST' },
        { content: "q:string | if:blank 'EA' | lookup:uom tms wms", value: '', sends: 'EA' },
        { content: "q:string | list:'EA' 'SET' 'BOX'", value: 'SET', sends: 'SET' },
        { content: "q:string | list:'EA' 'SET' 'BOX'", value: 'set', refused: true },
        { content: "q:string | list:'Each unit' 'Box'", value: 'Each unit', sends: 'Each unit' },
        { content: "q:string | if:blank 'none'", value: '', sends: 'none' },
        { content: 'q:string 2 | upper', value: 'ab', sends: 'AB' },
        { content: 'q:boolean | opt', value: '', refused: undefined }
    ]]
];

describe('Validate says what the run does (dobermann#29: one reader, one verdict)', () => {
    for (const [group, list] of pairs) {
        describe(group, () => {
            for (const pair of list) {
                const expected = pair.refused ? 'refuses' : pair.sends === undefined ? 'lets it through' : `sends ${JSON.stringify(pair.sends)}`;
                it(`{{${pair.content}}} with ${JSON.stringify(pair.value)}: ${expected}, on Validate and at the run`, async () => {
                    const validate = await validateSays(pair.content, pair.value);
                    const run = await runSends(pair.content, pair.value);
                    const runRefuses = run.fails !== undefined;
                    expect(validate !== null, `Validate ${validate === null ? 'passes' : 'refuses: ' + validate}; the run ${runRefuses ? 'refuses: ' + run.fails : 'sends ' + JSON.stringify(run.sent)}`)
                        .to.equal(runRefuses);
                    if (pair.refused) expect(runRefuses, 'the run refuses').to.equal(true);
                    else if (pair.sends !== undefined) expect(run.sent).to.deep.equal(pair.sends);
                    else expect(runRefuses, 'the run lets it through').to.equal(false);
                });
            }
        });
    }
});

/** Validate on one row of a template with several variables: what each cell says (null: nothing), and what a calculated cell shows. */
async function validateRow(body: Record<string, string>, values: string[]): Promise<{ says: Array<string | null>; calculated: Record<string, string>; heads: string[] }> {
    const dom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
    const w = dom.window as unknown as { eval(code: string): void; DTDataEntryGrid: Grid & { gridColumnsFor?: unknown } };
    for (const file of SCRIPTS) w.eval(fs.readFileSync(path.join(SHARED, file), 'utf8'));
    const grid = w.DTDataEntryGrid;
    const endpoint = { method: 'POST', path: '/x', body: JSON.stringify(body) };
    const variables = grid.extractTemplateVariablesFromEndpoint(endpoint);
    const row = values.slice();
    const asked: StepsRow[] = [];
    grid.init({ gridTemplateVariables: variables, gridDataModel: [row], sourceTypes: {} }, () => ({ postMessage(m: { type: string; rows: StepsRow[] }) { if (m.type === 'template.steps') asked.push(...m.rows); } }));
    grid.setLookupTables([UOM]);
    let errors = grid.validateDataModelRow(row, 0);
    if (grid.stepsPending() > 0) {
        await new Promise(resolve => setTimeout(resolve, 5));
        grid.stepsAnswered({ rows: stepsForRows(steppedVariablesOf(endpoint), asked, templateTables([UOM])) });
        errors = grid.validateDataModelRow(row, 0);
    }
    const says = variables.map((_v, col) => { const e = errors.find(x => (x as unknown as { col: number }).col === col); return e ? e.error : null; });
    const calculated: Record<string, string> = {};
    for (const r of stepsForRows(steppedVariablesOf(endpoint), [{ id: 1, values: Object.fromEntries(variables.map((v, i) => [v.name, row[i]])) }], templateTables([UOM]))) {
        for (const [name, a] of Object.entries(r.answers)) calculated[name] = 'value' in a ? String(a.value ?? '') : `fails: ${a.failed}`;
    }
    return { says, calculated, heads: variables.map(v => v.name) };
}

describe('Calculated values on Validate (#30, 30 Nov): worked out by the app, as the run does', () => {
    const BODY = { qty: '{{qty:number >0}}', unitPrice: '{{unitPrice:number >0}}', totalCost: '{{FX:totalCost:number | @qty | multiply:@unitPrice | round:2}}' };
    it('worked out from its inputs, as the run works it out', async () => {
        const v = await validateRow(BODY, ['3', '2.5', '']);
        expect(v.says).to.deep.equal([null, null, null]);
        expect(v.calculated.totalCost).to.equal('7.5');
        const run = await new TemplateParser().processTemplateAsync(JSON.stringify(BODY), { qty: '3', unitPrice: '2.5', totalCost: '' });
        expect(JSON.parse(String(run.processedJson))).to.deep.equal({ qty: 3, unitPrice: 2.5, totalCost: 7.5 });
    });
    it('blank, and nothing red, until its inputs have values; never Required', async () => {
        expect((await validateRow(BODY, ['3', '', ''])).says).to.deep.equal([null, null, null]);
    });
    it('only the input is Invalid, counted once', async () => {
        expect((await validateRow(BODY, ['abc', '2.5', ''])).says).to.deep.equal([`Invalid number: 'abc'`, null, null]);
        expect((await validateRow(BODY, ['0', '2.5', ''])).says).to.deep.equal(['must be greater than 0', null, null]);
    });
    it("a calculation that can't be worked out at all: couldn't work out, which stops the row (and Next)", async () => {
        const v = await validateRow({ q: '{{q:number}}', p: '{{p:number}}', r: '{{FX:r:number | @q | divide:@p}}' }, ['5', '0', '']);
        expect(v.says[2]).to.match(/^couldn't work out: /);
        const run = await new TemplateParser().processTemplateAsync(JSON.stringify({ q: '{{q:number}}', p: '{{p:number}}', r: '{{FX:r:number | @q | divide:@p}}' }), { q: '5', p: '0', r: '' });
        expect(run.success).to.equal(false);
    });
    it('a lookup step that does not find the value: the row fails, on Validate and at the run', async () => {
        const v = await validateRow({ u: '{{u:string | lookup:uom tms wms}}' }, ['ZZ']);
        expect(v.says[0]).to.be.a('string');
        expect((await validateRow({ u: '{{u:string | lookup:uom tms wms}}' }, ['SE'])).says).to.deep.equal([null]);
        const run = await new TemplateParser().processTemplateAsync(JSON.stringify({ u: '{{u:string | lookup:uom tms wms}}' }), { u: 'ZZ' });
        expect(run.success).to.equal(false);
    });
});

describe('A mapped value adjusted by another (#30): no FX:, so mapped, and its checks apply', () => {
    it('{{price:number >0 | multiply:@rate}} starts from its own value; a check on it still stops the row, on Validate and at the run', async () => {
        const body = { price: '{{price:number >0 | multiply:@rate}}', rate: '{{rate:number}}' };
        expect((await validateRow(body, ['10', '1.5'])).says).to.deep.equal([null, null]);
        expect((await validateRow(body, ['10', '-1'])).says[0]).to.equal('must be greater than 0');
        const run = await new TemplateParser().processTemplateAsync(JSON.stringify(body), { price: '10', rate: '-1' });
        expect(run.success).to.equal(false);
        const sent = await new TemplateParser().processTemplateAsync(JSON.stringify(body), { price: '10', rate: '1.5' });
        expect(JSON.parse(String(sent.processedJson))).to.deep.equal({ price: 15, rate: 1.5 });
    });
});
