// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Inputs in a template (dobermann#30, James 2026-12-01). In a step `@name` is another variable of the template; a bare
 * `name` declares an input: Run Batch asks for it (Map offers it a column, Validate checks it), Run API prompts for it,
 * and it is never sent on its own. Text unless typed (`description:number`). A bare name that is already a variable, an
 * `@` that names none, and two types for one input are refused, in words.
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';
import { TemplateParser } from '../../../data-loading/template-parser';
import { templateInputs } from '../../../data-loading/template-inputs';
import { templateStepNotes } from '../../../data-loading/template-notes';
import { extractBatchTemplateVariables } from '../../../webviews/run-batch/batch-template-variables';
import { endpointInputVariables } from '../../../services/chain/endpoint-input-variables';
import { ParameterCollectionService } from '../../../services/parameter/parameter-collection.service';
import { FORMULA_FUNCTIONS, parseFormula } from '../../../services/formula';
import { TemplateRules } from '../../../data-loading/modifier-parser';
import { mapStepsToFormula } from '../../../screens/run-batch/map-functions';

const TEMPLATE = {
    id: '{{id:string}}',
    longText: "{{FX:longText:string | @id | join:@ ' ' description}}",
    qty: '{{qty:number}}',
    unitPrice: '{{unitPrice:number}}',
    totalCost: '{{FX:totalCost:number | @qty | multiply:@unitPrice}}',
    rate: '{{rate:number}}',
    price: '{{price:number | multiply:@rate}}'
};
const BODY = JSON.stringify(TEMPLATE);

async function run(body: string, row: Record<string, string>): Promise<Record<string, unknown> | string> {
    const result = await new TemplateParser().processTemplateAsync(body, row);
    return result.success ? JSON.parse(String(result.processedJson)) as Record<string, unknown> : `fails: ${String(result.error)}`;
}

describe('Template inputs (dobermann#30): a bare name in a step declares an input', () => {
    it('the examples: one input, description, text; @ names variables; nothing wrong', () => {
        expect(templateInputs(BODY)).to.deep.equal({ inputs: [{ name: 'description', type: 'string' }], problems: [] });
    });

    it('the run: the input is read from the row, never sent on its own; @ reads the variables', async () => {
        expect(await run(BODY, { id: 'A1', description: 'Blue lead', qty: '3', unitPrice: '2.5', rate: '2', price: '10' }))
            .to.deep.equal({ id: 'A1', longText: 'A1 Blue lead', qty: 3, unitPrice: 2.5, totalCost: 7.5, rate: 2, price: 20 });
    });

    it('typed: weight:number; declared twice, one input; two types refused', () => {
        const one = JSON.stringify({ a: '{{FX:a:number | weight:number | add:1}}', b: '{{FX:b:number | weight:number | multiply:2}}' });
        expect(templateInputs(one)).to.deep.equal({ inputs: [{ name: 'weight', type: 'number' }], problems: [] });
        const two = JSON.stringify({ a: '{{FX:a:number | weight:number | add:1}}', b: "{{FX:b:string | @a | join:@ ' ' weight}}" });
        expect(templateInputs(two).problems.map(p => p.message)).to.deep.equal(['weight is declared as number and as string: give it one type']);
    });

    it('refused in words, by the editor and the run: an @ that names no variable; a bare name that is a variable', async () => {
        const bad = JSON.stringify({ id: '{{id:string}}', t: "{{FX:t:string | @nope | join:@ ' ' id}}" });
        const said = templateInputs(bad).problems.map(p => p.message);
        expect(said).to.deep.equal(['id is already a variable: write @id', 'No variable called nope']);
        expect(templateStepNotes(bad).map(n => n.message)).to.include('id is already a variable: write @id');
        expect(String(await run(bad, { id: 'A1' }))).to.match(/^fails: .*id is already a variable: write @id/);
    });

    it('an FX: value starts from @x, an input or a value; a plain variable\'s chain starts from itself', async () => {
        expect(await run(JSON.stringify({ t: '{{FX:t:string | note | upper}}' }), { note: 'hi' })).to.deep.equal({ t: 'HI' });
        expect(templateInputs(JSON.stringify({ t: '{{FX:t:string | note | upper}}' })).inputs).to.deep.equal([{ name: 'note', type: 'string' }]);
        // (a typo where a function goes is still said: an unknown modifier, never an input)
        expect(templateStepNotes(JSON.stringify({ q: '{{q:string | uper}}' })).map(n => n.message)).to.deep.equal(['Unknown string modifier: uper']);
    });

    it('Run Batch\'s Map offers the input for a column; the endpoint asks for it; Run API prompts for it', () => {
        const endpoint = { method: 'POST', path: '/x', body: BODY };
        const vars = extractBatchTemplateVariables(endpoint);
        expect(vars.filter(v => v.input).map(v => [v.name, v.dataType])).to.deep.equal([['description', 'string']]);
        expect(vars.some(v => v.name === 'longText' || v.name === 'totalCost')).to.equal(false);
        expect(endpointInputVariables(endpoint as never).map(v => v.name)).to.include('description');
        const service = new ParameterCollectionService({ log() { /* */ }, debug() { /* */ }, info() { /* */ }, warn() { /* */ }, error() { /* */ } } as never);
        const asked = service.extractUserVariablesWithTypes(BODY).find(v => v.name === 'description');
        expect(asked).to.deep.include({ name: 'description', typeHint: 'string' });
    });

    it('Validate gives the input a column, checked by its type', () => {
        const dom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
        const w = dom.window as unknown as { eval(code: string): void; currentTemplateInputs: unknown; DTDataEntryGrid: {
            init(state: Record<string, unknown>, vscode: () => unknown): void;
            extractTemplateVariablesFromEndpoint(endpoint: unknown): { name: string }[];
            validateDataModelRow(row: string[], index: number): Array<{ error: string; variable: string }>;
        } };
        const shared = path.resolve(__dirname, '../../../../src/webviews/shared');
        for (const file of ['json-comment-stripper.js', 'lookup-value.js', 'template-rules.js', 'dt-data-entry-grid.js', 'date-read.js']) {
            const at = path.join(shared, file);
            if (fs.existsSync(at)) w.eval(fs.readFileSync(at, 'utf8'));
        }
        w.currentTemplateInputs = [{ name: 'weight', type: 'number' }];
        const endpoint = { body: JSON.stringify({ a: '{{FX:a:number | weight:number | add:1}}', q: '{{q:string}}' }) };
        const variables = w.DTDataEntryGrid.extractTemplateVariablesFromEndpoint(endpoint);
        expect(variables.map(v => v.name)).to.deep.equal(['a', 'q', 'weight']);
        w.DTDataEntryGrid.init({ gridTemplateVariables: variables, gridDataModel: [], sourceTypes: {} }, () => ({ postMessage() { /* */ } }));
        expect(w.DTDataEntryGrid.validateDataModelRow(['', 'x', 'heavy'], 0).map(e => e.variable)).to.include('weight');
        expect(w.DTDataEntryGrid.validateDataModelRow(['', 'x', '1.5'], 0).filter(e => e.variable === 'weight')).to.deep.equal([]);
    });

    it('Query: a bare name in a step is a mistake', () => {
        expect(parseFormula('@sku | join:@ \' \' uom', { columns: ['sku', 'uom'] }).problems.map(p => p.message)).to.deep.equal(["Put @ before a column's name, or single quotes round text"]);
    });

    it('a 0.5.0 Map step naming a file column no variable is mapped to: written as an input (the Description case)', () => {
        expect(mapStepsToFormula([{ fn: 'jointext', between: ' ', col: 'Description' }], { id: 'ID' })).to.deep.equal({ ok: true, text: "join:@ ' ' Description" });
    });

    it('every function name is a function, never an input, at an FX: value\'s start (the page\'s list kept to the formula\'s)', () => {
        for (const f of FORMULA_FUNCTIONS.filter(x => !x.mapOnly)) {
            expect(TemplateRules.readContent(`FX:t:string | ${f.name}`).error, f.name).to.match(/^An FX: value starts from/);
        }
        expect(TemplateRules.readContent('FX:t:string | description').error).to.equal(null);
    });
});
