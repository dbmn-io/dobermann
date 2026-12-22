// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Review shows {{A8:sequence}} counting on through the batch, as Execute sends it.
 *
 * Review builds its requests with no counter (drawing from the account's would spend numbers on a look). Each draw
 * fell back to the start value, so every request on Review showed the same number (2026-12-16, seen live). With no
 * counter the generator now counts on from the start value itself: Review shows a number per request, and a later
 * page of Review shows the numbers the whole batch would have there.
 */

import { expect } from 'chai';
import { describe, it } from 'mocha';
import { planBatch, planRequests, BatchPlanInput } from '../../../data-loading/batch-plan';

type Json = Record<string, unknown>;

function input(body: unknown, headers: string[], rows: string[][], reps = 1): BatchPlanInput {
    return { endpoint: { method: 'POST', path: '/p', body: JSON.stringify(body, null, 2) }, headers, rows,
        mappings: headers.map(h => ({ variable: h, column: h })), reps, previewCount: 50 };
}

const ROWS = [['L1'], ['L2'], ['L3']];

describe('Review: {{A8:sequence}} counts on through the requests', () => {
    it('a request per row: each its own number, from the start value', async () => {
        const plan = await planBatch(input({ parameters: { pick_tu_id: 'D0000{{A8:sequence}}', id: '{{id}}' } }, ['id'], ROWS));
        expect(plan.requests.map(r => ((r.body as Json).parameters as Json).pick_tu_id)).to.deep.equal(['D00001001', 'D00001002', 'D00001003']);
    });

    it(':global the same, from 1', async () => {
        const plan = await planBatch(input({ n: '{{A8:sequence:global}}', id: '{{id}}' }, ['id'], ROWS));
        expect(plan.requests.map(r => (r.body as Json).n)).to.deep.equal([1, 2, 3]);
    });

    it('one number shared by every place in a request', async () => {
        const plan = await planBatch(input({ a: '{{A8:sequence}}', b: 'X{{A8:sequence}}', id: '{{id}}' }, ['id'], ROWS));
        expect(plan.requests.map(r => [(r.body as Json).a, (r.body as Json).b])).to.deep.equal([[1001, 'X1001'], [1002, 'X1002'], [1003, 'X1003']]);
    });

    it('lines: each line its own number, counting on into the next request', async () => {
        const plan = await planBatch(input({ items: [{ id: '{{id}}', n: '{{A8:sequence}}' }] }, ['id'], [...ROWS, ['L4']], 2));
        expect(plan.requests.map(r => ((r.body as Json).items as Json[]).map(i => i.n))).to.deep.equal([[1001, 1002], [1003, 1004]]);
    });

    it(':local still starts again at 1 in each request (its rule)', async () => {
        const plan = await planBatch(input({ n: '{{A8:sequence:local}}', id: '{{id}}' }, ['id'], ROWS));
        expect(plan.requests.map(r => (r.body as Json).n)).to.deep.equal([1, 1, 1]);
    });

    it('a later page shows the numbers the whole batch has there', async () => {
        const i = input({ n: '{{A8:sequence}}', id: '{{id}}' }, ['id'], [...ROWS, ['L4'], ['L5']]);
        const page = await planRequests(i, 3, 2);
        expect(page.map(r => (r.body as Json).n)).to.deep.equal([1004, 1005]);
    });
});
