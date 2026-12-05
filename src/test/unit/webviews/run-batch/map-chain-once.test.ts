// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * dobermann#30: "When Map edits a variable's functions, it edits the template's chain for that variable". What Map's
 * builder applies replaces the template's chain: for this run when Update Endpoint Template isn't ticked, in the
 * template when it is. Validate and the run then use the one chain, never both.
 *
 * The template's chain here is `multiply:2`; Map's, `multiply:3`. A file's 5 must be sent as 15 (Map's chain once),
 * never 30 (both) or 10 (the template's). Validate (the REAL dt-data-entry-grid.js) and the run
 * (TemplateParser.processTemplateAsync, what JsonGenerator calls for each request) are given what each would be given.
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';
import { TemplateParser } from '../../../../data-loading/template-parser';
import { stepsForRows, templateTables, type StepsRow } from '../../../../data-loading/template-steps';
import { chainsIntoEndpoint, withoutChains } from '../../../../data-loading/template-write';
import { steppedVariablesOf } from '../../../../webviews/run-batch/batch-template-variables';
import { mapTranslate } from '../../../../screens/run-batch/map-functions';

const SHARED = path.resolve(__dirname, '../../../../../src/webviews/shared');
const SCRIPTS = ['json-comment-stripper.js', 'lookup-value.js', 'template-rules.js', 'dt-data-entry-grid.js', 'date-read.js'];
/** A step that can't run on the value Map gives: the template's chain, were it run too, would be said on Validate. */
const ENDPOINT = { method: 'POST', path: '/x', body: JSON.stringify({ qty: '{{qty:number | multiply:2}}', code: '{{code:string | if:=\'A\' 1 0 | divide:0}}' }) };
/** The run's own: qty alone (the template's code chain always fails, so the run is shown on qty). */
const RUN = { method: 'POST', path: '/x', body: JSON.stringify({ qty: '{{qty:number | multiply:2}}' }) };

/** The run, on an endpoint and a row: the body it sends. */
async function runSends(endpoint: { body: string }, row: Record<string, string | number>): Promise<Record<string, unknown>> {
    const result = await new TemplateParser().processTemplateAsync(endpoint.body, Object.fromEntries(Object.entries(row).map(([k, v]) => [k, String(v)])));
    expect(result.success, String(result.error)).to.equal(true);
    return JSON.parse(String(result.processedJson)) as Record<string, unknown>;
}

/** Validate on an endpoint and a row (values in the template's variable order), the chains Map replaced given: what it says. */
async function validateSays(endpoint: { body: string }, row: string[], replaced: string[]): Promise<{ errors: string[]; asked: number }> {
    const dom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
    const w = dom.window as unknown as { eval(code: string): void; DTDataEntryGrid: {
        init(state: Record<string, unknown>, vscode: () => unknown): void;
        extractTemplateVariablesFromEndpoint(endpoint: unknown): { name: string }[];
        validateDataModelRow(row: string[], index: number): Array<{ error: string }>;
        stepsAnswered(message: unknown): void;
        stepsPending(): number;
    } };
    for (const file of SCRIPTS) {
        const at = path.join(SHARED, file);
        if (fs.existsSync(at)) w.eval(fs.readFileSync(at, 'utf8'));
    }
    const grid = w.DTDataEntryGrid;
    const variables = grid.extractTemplateVariablesFromEndpoint(endpoint);
    const asked: StepsRow[] = [];
    grid.init({ gridTemplateVariables: variables, gridDataModel: [row], sourceTypes: {}, replacedChains: replaced },
        () => ({ postMessage(m: { type: string; rows: StepsRow[] }) { if (m.type === 'template.steps') asked.push(...m.rows); } }));
    let errors = grid.validateDataModelRow(row, 0);
    if (grid.stepsPending() > 0) {
        await new Promise(resolve => setTimeout(resolve, 5));
        // (the host answers from this run's endpoint: the replaced chains left out, as run-batch.controller does)
        grid.stepsAnswered({ rows: stepsForRows(steppedVariablesOf(withoutChains(endpoint, replaced)), asked, templateTables([])) });
        errors = grid.validateDataModelRow(row, 0);
    }
    return { errors: errors.map(e => e.error), asked: asked.length };
}

describe('Map replaces the template\'s chain: one chain runs, never two (dobermann#30)', () => {
    // Map's chains, worked out at Next on the file's values (map-functions.ts mapTranslate)
    const mapped = mapTranslate({ variables: [{ variable: 'qty', column: 'qty', formula: 'multiply:3' }, { variable: 'code', column: 'code', formula: 'upper' }], columns: { qty: ['5'], code: ['b'] }, mapping: { qty: 'qty', code: 'code' } });
    const row = { qty: mapped.values.qty[0] as number, code: mapped.values.code[0] as string };

    it('(the template\'s own chain, with nothing from Map, runs once: 5 is sent as 10)', async () => {
        expect((await runSends(RUN, { qty: '5' })).qty).to.equal(10);
    });

    it('unticked: this run leaves the template\'s chain out for the variables Map replaced: the run sends 15, not 30', async () => {
        expect(row).to.deep.equal({ qty: 15, code: 'B' });
        const sent = await runSends(withoutChains(ENDPOINT, ['qty', 'code']), row);
        expect(sent).to.deep.equal({ qty: 15, code: 'B' });
        // (without leaving it out, both would run: what this prevents)
        expect((await runSends(RUN, { qty: row.qty })).qty).to.equal(30);
        // The saved template is untouched: the next run has the template's chain again
        expect(ENDPOINT.body).to.contain('multiply:2');
    });

    it('unticked: Validate leaves it out too: nothing is asked of the template\'s chain, and its divide by 0 is never said', async () => {
        const replaced = await validateSays(ENDPOINT, ['15', 'B'], ['qty', 'code']);
        expect(replaced.errors).to.deep.equal([]);
        expect(replaced.asked).to.equal(0);
        // (not replaced: the template's chain is worked out, and says what it says)
        const own = await validateSays(ENDPOINT, ['5', 'A'], []);
        expect(own.asked).to.be.greaterThan(0);
        expect(own.errors.join(' ')).to.match(/divide by 0/);
    });

    it('ticked: Map\'s chain is written into the template in place of its own; the next run, with nothing from Map, sends 15', async () => {
        const saved = chainsIntoEndpoint(ENDPOINT, { qty: 'multiply:3', code: 'upper' });
        expect(saved.body).to.equal(JSON.stringify({ qty: '{{qty:number | multiply:3}}', code: '{{code:string | upper}}' }));
        expect(await runSends(saved, { qty: '5', code: 'b' })).to.deep.equal({ qty: 15, code: 'B' });
        // This run (the batch that ticked it): Map's values, the template it started with less the replaced chains: once
        expect(await runSends(withoutChains(ENDPOINT, ['qty', 'code']), row)).to.deep.equal({ qty: 15, code: 'B' });
        // Validate on the saved template, a later run: the one chain, worked out once
        expect((await validateSays(saved, ['5', 'b'], [])).errors).to.deep.equal([]);
    });
});
