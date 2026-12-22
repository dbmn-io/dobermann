// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/** Execute's window: a padded sequence running past its width in this run, said (sequence-width.ts). */
import { expect } from 'chai';
import { describe, it } from 'mocha';
import { sequenceWidthWarnings } from '../../../../screens/run-batch/sequence-width';

const picking = `{
  "nested": [],
  "parameters": {
    "pick_tu_id": "D{{A8:sequence | pad:5}}", //6 digit
    "pick_order_id": "{{oLPNID:string}}"
  }
}`;

describe('sequenceWidthWarnings', () => {
    it('the requests past the width, by number, from the counter as read (comments in the template)', () => {
        expect(sequenceWidthWarnings({ template: picking, requests: 50, rows: 50, next: 99990 })).to.deep.equal([
            'pick_tu_id: pad:5 fits sequence numbers up to 99,999. The next is 99,990, so requests 11 to 50 will fail.'
        ]);
    });

    it('nothing said while the run fits, to the last number', () => {
        expect(sequenceWidthWarnings({ template: picking, requests: 10, rows: 10, next: 99990 })).to.deep.equal([]);
        expect(sequenceWidthWarnings({ template: picking, requests: 3, rows: 3, next: 1 })).to.deep.equal([]);
    });

    it('one request: said as that one', () => {
        expect(sequenceWidthWarnings({ template: picking, requests: 11, rows: 11, next: 99990 })).to.deep.equal([
            'pick_tu_id: pad:5 fits sequence numbers up to 99,999. The next is 99,990, so request 11 will fail.'
        ]);
    });

    it('a counter already past the width: every request', () => {
        expect(sequenceWidthWarnings({ template: picking, requests: 4, rows: 4, next: 100000 })).to.deep.equal([
            'pick_tu_id: pad:5 fits sequence numbers up to 99,999. The next is 100,000, so all 4 requests will fail.'
        ]);
    });

    it('inside an array: one number per row', () => {
        const t = JSON.stringify({ lines: [{ line: '{{A8:sequence | pad:2}}', sku: '{{sku}}' }] });
        expect(sequenceWidthWarnings({ template: t, requests: 1, rows: 120, next: 1 })).to.deep.equal([
            'line: pad:2 fits sequence numbers up to 99. The next is 1, so rows 100 to 120 will fail.'
        ]);
    });

    it('not the endpoint counter, or no pad: nothing said', () => {
        for (const v of ['{{A8:sequence:local | pad:2}}', '{{A8:sequence:global | pad:2}}', '{{A8:sequence}}', '{{id | pad:2}}']) {
            expect(sequenceWidthWarnings({ template: JSON.stringify({ x: v }), requests: 500, rows: 500, next: 1 }), v).to.deep.equal([]);
        }
    });
});
