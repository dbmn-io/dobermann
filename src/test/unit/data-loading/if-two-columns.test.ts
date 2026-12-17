// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * if's test may start with a column (James, 2026-12-16): `if:@picked=@ordered 'OK'` compares two columns, where
 * `if:=@ordered 'OK'` compares the value so far. The same comparisons; Then and Otherwise as before (left out, the
 * value goes on as it is). `{{reason | if:@picked=@ordered 'OK' | list:'OK' 'UNDER' 'DIRTY' 'BROKEN'}}`: OK when all
 * was picked, else the reason the user gave, which must be one of the list.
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

describe('if: a test that starts with a column', () => {
    it('is read and written back as typed, spaces round the comparison allowed', () => {
        for (const [typed, now] of [
            ["if:@picked=@ordered 'OK'", "if:@picked=@ordered 'OK'"],
            ["if:@picked = @ordered 'OK' 'NO'", "if:@picked=@ordered 'OK' 'NO'"],
            ["if:@qty>=10 'big'", "if:@qty>=10 'big'"],
            ["if:@\"on hand\"<@ordered 'short'", "if:@\"on hand\"<@ordered 'short'"]
        ]) {
            const parsed = parseSteps(typed);
            expect(parsed.problems, typed).to.deep.equal([]);
            expect(formatStep(parsed.chain!.steps[0]), typed).to.equal(now);
        }
    });

    it('the old forms read as before: the value so far on the left', () => {
        const parsed = parseSteps("if:=@ordered 'OK'");
        expect(parsed.problems).to.deep.equal([]);
        expect(parsed.chain!.steps[0]).to.include({ fn: 'if' });
        expect((parsed.chain!.steps[0] as { test: { left?: unknown } }).test.left).to.equal(undefined);
    });

    it('a column with no comparison after it keeps its meaning: the value so far = that column', () => {
        const parsed = parseSteps("if:@ordered 'OK'");
        expect(parsed.problems).to.deep.equal([]);
        expect(runTemplateSteps("if:@ordered 'OK'", '10', { ordered: '10' })).to.deep.equal({ value: 'OK' });
    });

    it('works it out on the row: both sides columns, numbers compared as numbers', () => {
        const row = { picked: '10', ordered: '10' };
        expect(runTemplateSteps("if:@picked=@ordered 'OK'", '', row)).to.deep.equal({ value: 'OK' });
        expect(runTemplateSteps("if:@picked=@ordered 'OK'", 'UNDER', { picked: '7', ordered: '10' })).to.deep.equal({ value: 'UNDER' });
        expect(runTemplateSteps("if:@picked<@ordered 'short' 'full'", 'x', { picked: '7', ordered: '10' })).to.deep.equal({ value: 'short' });
        expect(runTemplateSteps("if:@picked<@ordered 'short' 'full'", 'x', { picked: '10', ordered: '9' })).to.deep.equal({ value: 'full' });
    });

    it('a blank on either side is nothing to compare: = and != both fail (a new row is not OK)', () => {
        expect(runTemplateSteps("if:@picked=@ordered 'OK'", '', { picked: '', ordered: '' })).to.deep.equal({ value: '' });
        expect(runTemplateSteps("if:@picked=@ordered 'OK'", '', { picked: '10', ordered: '' })).to.deep.equal({ value: '' });
        expect(runTemplateSteps("if:@picked!=@ordered 'SHORT'", '', { picked: '', ordered: '10' })).to.deep.equal({ value: '' });
        expect(runTemplateSteps("if:@picked!=@ordered 'SHORT'", '', { picked: '7', ordered: '10' })).to.deep.equal({ value: 'SHORT' });
        // (a value compared with a fixed one is unchanged: blank = '' still holds)
        expect(runTemplateSteps("if:='' 'NONE'", '', {})).to.deep.equal({ value: 'NONE' });
    });
});

describe('if on two columns in a template', () => {
    const body = { picked: '{{picked:number}}', ordered: '{{ordered:number}}', reason: "{{reason:string | if:@picked=@ordered 'OK' | list:'OK' 'UNDER' 'DIRTY' 'BROKEN'}}" };

    it('all picked: OK, whatever was entered; short: the reason given', async () => {
        const sent = await bodies(body, ['picked', 'ordered', 'reason'], [['10', '10', ''], ['7', '10', 'UNDER']]);
        expect(sent.map(b => b.reason)).to.deep.equal(['OK', 'UNDER']);
    });

    it('short with no reason, or one not in the list: the row is refused, saying why', async () => {
        expect(await refused(body, ['picked', 'ordered', 'reason'], [['7', '10', 'LOST']])).to.contain('LOST');
    });
});
