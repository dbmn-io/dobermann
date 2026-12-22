// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * pad:<width> [fill] (James, 2026-12-16): a value padded on the left to a fixed width, zeros unless a fill is given.
 * One function for templates, Map and Query; on {{A8:sequence}} too: "D{{A8:sequence | pad:5}}" is D00001 … D99999.
 *
 * Rules, from what other languages got wrong: never cut a value that is too long (SQL's LPAD does): it fails, saying
 * so; a blank stays blank (no invented 00000); a sign fails; one fill character; the result is text, so the zeros
 * stay, also on a number ({{qty:number | pad:5}} sends "00012").
 */

import { expect } from 'chai';
import { describe, it } from 'mocha';
import { formatStep, parseSteps } from '../../../services/formula';
import { runTemplateSteps } from '../../../data-loading/template-steps';
import { planBatch } from '../../../data-loading/batch-plan';

type Json = Record<string, unknown>;

async function bodies(body: unknown, headers: string[], rows: string[][]): Promise<Json[]> {
    const plan = await planBatch({ endpoint: { method: 'POST', path: '/p', body: JSON.stringify(body) }, headers, rows,
        mappings: headers.map(h => ({ variable: h, column: h })), reps: 1, previewCount: 50 });
    return plan.requests.map(r => r.body as Json);
}

async function refused(body: unknown, headers: string[], rows: string[][]): Promise<string> {
    try { await bodies(body, headers, rows); } catch (e) { return String((e as Error).message); }
    return '(sent)';
}

describe('pad: the step', () => {
    it('is read and written back: pad:5, pad:5 x, a space in quotes', () => {
        for (const [typed, now] of [['pad:5', 'pad:5'], ['pad:5 x', 'pad:5 x'], ["pad:5 'x'", 'pad:5 x'], ["pad:8 ' '", "pad:8 ' '"], ['pad:5 0', 'pad:5']]) {
            const parsed = parseSteps(typed);
            expect(parsed.problems, typed).to.deep.equal([]);
            expect(formatStep(parsed.chain!.steps[0]), typed).to.equal(now);
        }
    });

    it('a width of 0, or a fill of more than one character, is a mistake said in the editor', () => {
        expect(parseSteps('pad:0').problems[0].message).to.equal('Width is a whole number, 1 or more');
        expect(parseSteps('pad:5 xy').problems[0].message).to.equal("Fill is one character: pad:5 0, pad:5 x, or pad:5 ' ' for a space");
    });

    it('pads on the left, zeros unless told', () => {
        expect(runTemplateSteps('pad:5', '42', {})).to.deep.equal({ value: '00042' });
        expect(runTemplateSteps('pad:5 x', '1', {})).to.deep.equal({ value: 'xxxx1' });
        expect(runTemplateSteps('pad:5', '12345', {})).to.deep.equal({ value: '12345' });
        expect(runTemplateSteps('pad:5', 'AB', {})).to.deep.equal({ value: '000AB' });
    });

    it('too long fails, never cut; a sign fails; a blank stays blank', () => {
        expect(runTemplateSteps('pad:5', '123456', {})).to.deep.equal({ failed: "'123456' is more than 5 characters" });
        expect(runTemplateSteps('pad:5', '-12', {})).to.deep.equal({ failed: "'-12' has a sign: pad needs a value without one" });
        expect(runTemplateSteps('pad:5', '', {})).to.deep.equal({ value: '' });
    });
});

describe('pad in a template', () => {
    it('a code: a 12-digit UPC as a 14-digit GTIN', async () => {
        expect(await bodies({ gtin: '{{upc:string | pad:14}}' }, ['upc'], [['036000291452']])).to.deep.equal([{ gtin: '00036000291452' }]);
    });

    it('a number keeps its zeros: sent as text, and still checked as a number', async () => {
        expect(await bodies({ qty: '{{qty:number | pad:5}}' }, ['qty'], [['12']])).to.deep.equal([{ qty: '00012' }]);
        expect(await refused({ qty: '{{qty:number | pad:5}}' }, ['qty'], [['abc']])).to.contain('abc');
    });

    it('too long: the row is refused, saying why', async () => {
        expect(await refused({ id: '{{id | pad:5}}' }, ['id'], [['123456']])).to.contain("'123456' is more than 5 characters");
    });
});

describe('pad on {{A8:sequence}}', () => {
    it('a padded number per request, as text', async () => {
        const sent = await bodies({ pick_tu_id: 'D{{A8:sequence | pad:5}}', id: '{{id}}' }, ['id'], [['a'], ['b'], ['c']]);
        expect(sent.map(b => b.pick_tu_id)).to.deep.equal(['D01001', 'D01002', 'D01003']);
    });

    it('alone in a value: text, the zeros kept', async () => {
        const sent = await bodies({ n: '{{A8:sequence:global | pad:3}}', id: '{{id}}' }, ['id'], [['a'], ['b']]);
        expect(sent.map(b => b.n)).to.deep.equal(['001', '002']);
    });

    it('a number past the width fails the request, saying so', async () => {
        expect(await refused({ n: '{{A8:sequence | pad:3}}', id: '{{id}}' }, ['id'], [['a']])).to.contain("'1001' is more than 3 characters");
    });
});
