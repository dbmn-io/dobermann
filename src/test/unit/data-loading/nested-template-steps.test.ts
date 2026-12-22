// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A template with a header and lines inside it sends every value as its chain says, in Review and in Execute, as a flat
 * template does: `pad` on a header field, `asString` and `if:@a=@b 'OK'` on the lines. They were dropped there (the
 * nested path filled values by their type only): "pick_order_id": "A" for pad:15, quantities sent as numbers, reason
 * blank where Validate showed OK.
 */
import { expect } from 'chai';
import { planBatch, effectiveRepeatableArrays } from '../../../data-loading/batch-plan';
import { JsonGenerator } from '../../../data-loading/json-generator';
import { stripJsonCommentsSafe } from '../../../utils/json-comment-stripper';

// (as it is saved: comments after the values, and a line above)
const BODY = `// Needs Dobermann 0.5.1 or later
{
  "message_type": "pick_confirmation",
  "nested": [
    {
      "message_type": "pick_conf_header",
      "parameters": {
        "pick_order_id": "{{DO_Id:string | pad:15}}", //"00000999990000001518"
        "pick_tu_id": "{{pick_tu_id:string}}", //"TOTE02"
        "warehouse": "880"
      },
      "nested": [
        {
          "message_type": "pick_conf_line",
          "nested": [],
          "parameters": {
            "host_line_id": "{{DO_Line_Id:string}}", //"random_1"
            "inventory_status": "SG",
            "ordered_quantity": "{{ordered_qty:number >0 asString}}", //"2"
            "picked_quantity": "{{picked_qty:number <=@ordered_qty asString}}", //"2"
            "reason": "{{reason:string | list:'ERROR' 'DIRTY' 'EMPTY' | if:@picked_qty=@ordered_qty 'OK'}}", //"OK"
            "sku_id": "{{ItemId:string}}" //"ACAU-GTPPACKITEM1"
          }
        }
      ]
    }
  ]
}`;
const HEADERS = ['DO_Line_Id', 'ordered_qty', 'picked_qty', 'reason', 'ItemId', 'DO_Id', 'pick_tu_id'];
const ROWS = [['L1', '12', '11', 'EMPTY', 'ITEM1', 'A', 'T1'], ['L2', '12', '12', '', 'ITEM2', 'A', 'T1']];
const MAPPINGS = HEADERS.map(h => ({ variable: h, column: h, dataType: 'string' }));

const EXPECTED = {
    message_type: 'pick_confirmation',
    nested: [{
        message_type: 'pick_conf_header',
        parameters: { pick_order_id: '00000000000000A', pick_tu_id: 'T1', warehouse: '880' },
        nested: [
            { message_type: 'pick_conf_line', nested: [], parameters: { host_line_id: 'L1', inventory_status: 'SG', ordered_quantity: '12', picked_quantity: '11', reason: 'EMPTY', sku_id: 'ITEM1' } },
            { message_type: 'pick_conf_line', nested: [], parameters: { host_line_id: 'L2', inventory_status: 'SG', ordered_quantity: '12', picked_quantity: '12', reason: 'OK', sku_id: 'ITEM2' } }
        ]
    }]
};

describe('A header with lines inside it: each value as its chain says (Review and Execute)', () => {
    it('Review: pad on the header, asString and if on the lines', async () => {
        const plan = await planBatch({ endpoint: { method: 'POST', path: '/x', body: BODY }, headers: HEADERS, rows: ROWS, mappings: MAPPINGS, reps: 1 } as never);
        expect(plan.requests).to.have.length(1);
        expect(plan.requests[0].body).to.deep.equal(EXPECTED);
    });

    it('Execute sends the same', async () => {
        // (the app strips the comments before Execute: batch-member-transaction.handler)
        const template = stripJsonCommentsSafe(BODY);
        const result = await new JsonGenerator().generateBatchJsonFiles([HEADERS, ...ROWS].map(r => r.join(',')).join('\n'), {
            template, headers: HEADERS, mappings: MAPPINGS, repeatableArrays: effectiveRepeatableArrays(template, [])
        } as never) as unknown as { success: boolean; files: Array<{ content?: unknown; jsonData?: unknown }> };
        expect(result.success, JSON.stringify(result).slice(0, 300)).to.equal(true);
        const file = result.files[0];
        const sent = file.jsonData ?? (typeof file.content === 'string' ? JSON.parse(file.content) : file.content);
        expect(sent).to.deep.equal(EXPECTED);
    });

    it('a line value its checks refuse stops Review, as in a flat template (picked above ordered)', async () => {
        const rows = [['L1', '12', '13', 'EMPTY', 'ITEM1', 'A', 'T1']];
        let said = '';
        try { await planBatch({ endpoint: { method: 'POST', path: '/x', body: BODY }, headers: HEADERS, rows, mappings: MAPPINGS, reps: 1 } as never); }
        catch (error) { said = (error as Error).message; }
        expect(said).to.match(/picked_qty/);
    });

    it('a value with no steps, and text around a value, are sent as before', async () => {
        const body = JSON.stringify({ h: '{{h}}', Lines: [{ code: 'X-{{code:string | upper}}', n: '{{n:number}}', plain: '{{plain}}' }] });
        const plan = await planBatch({ endpoint: { method: 'POST', path: '/x', body }, headers: ['h', 'code', 'n', 'plain'],
            rows: [['H', 'ab', '2', 'p']], mappings: ['h', 'code', 'n', 'plain'].map(v => ({ variable: v, column: v })), reps: 1 } as never);
        expect(plan.requests[0].body).to.deep.equal({ h: 'H', Lines: [{ code: 'X-AB', n: 2, plain: 'p' }] });
    });
});
