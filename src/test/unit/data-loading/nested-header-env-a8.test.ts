// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A header with lines inside it fills its ENV and A8 values, in text too, as a flat template does:
 * `"message_id": "DBMN{{env:user}}{{A8:sequence | pad:6}}"`, `"{{A8:datetime}} +1000"`. Written `env:` (not `ENV:`),
 * the header's values were sent as written, in Review and Execute alike: the nested path named only `ENV:` (a flat
 * template reads either), and the A8 pass that failed on what was left gave the header back unchanged, saying nothing.
 */
import { expect } from 'chai';
import { planBatch, effectiveRepeatableArrays } from '../../../data-loading/batch-plan';
import { JsonGenerator } from '../../../data-loading/json-generator';

const body = (mid: string): string => JSON.stringify({
    message_type: 'pick_confirmation',
    nested: [{
        parameters: { pick_order_id: '{{DO_Id}}', message_id: mid, message_timestamp: '{{A8:datetime YYYY-MM-DD}} +1000' },
        nested: [{ parameters: { sku_id: '{{ItemId}}' } }]
    }]
});
const HEADERS = ['DO_Id', 'ItemId'];
const ROWS = [['ABC', 'AA'], ['ABC', 'AB']];
const MAPPINGS = HEADERS.map(h => ({ variable: h, column: h, dataType: 'string' }));
const ENV = { user: 'jim' };
const TODAY = /^\d{4}-\d{2}-\d{2} \+1000$/;

async function review(mid: string, env: Record<string, string> = ENV): Promise<Record<string, unknown>> {
    const plan = await planBatch({ endpoint: { method: 'POST', path: '/x', body: body(mid) }, headers: HEADERS, rows: ROWS, mappings: MAPPINGS, reps: 1, environmentVariables: env } as never);
    return (plan.requests[0].body as { nested: Array<{ parameters: Record<string, unknown> }> }).nested[0].parameters;
}

async function execute(mid: string, env: Record<string, string> = ENV): Promise<{ success: boolean; error?: string; header?: Record<string, unknown> }> {
    const template = body(mid);
    let n = 41;
    const sequenceManager = { getNextSequence: async () => ++n, getNextArraySequence: async () => ++n };
    const result = await new JsonGenerator().generateBatchJsonFiles([HEADERS, ...ROWS].map(r => r.join(',')).join('\n'), {
        template, headers: HEADERS, mappings: MAPPINGS, repeatableArrays: effectiveRepeatableArrays(template, []), environmentVariables: env, sequenceManager, endpointId: 'e1'
    } as never) as unknown as { success: boolean; error?: string; files?: Array<{ content?: unknown; jsonData?: unknown }> };
    if (!result.success || !result.files || !result.files.length) return { success: false, error: result.error };
    const file = result.files[0];
    const sent = (file.jsonData ?? (typeof file.content === 'string' ? JSON.parse(file.content) : file.content)) as { nested: Array<{ parameters: Record<string, unknown> }> };
    return { success: true, header: sent.nested[0].parameters };
}

describe('A header with lines inside it: ENV and A8 in text (Review and Execute)', () => {
    for (const env of ['env', 'ENV']) {
        it(`{{${env}:user}} and {{A8:sequence | pad:6}} in one value, and {{A8:datetime}} with text after it: Review`, async () => {
            const header = await review(`DBMN{{${env}:user}}{{A8:sequence | pad:6}}`);
            expect(header.pick_order_id).to.equal('ABC');
            expect(String(header.message_id)).to.match(/^DBMNjim\d{6}$/);
            expect(String(header.message_timestamp)).to.match(TODAY);
        });

        it(`the same, ${env}: Execute`, async () => {
            const sent = await execute(`DBMN{{${env}:user}}{{A8:sequence | pad:6}}`);
            expect(sent.success, sent.error).to.equal(true);
            expect(String(sent.header?.message_id)).to.match(/^DBMNjim\d{6}$/);
            expect(String(sent.header?.message_timestamp)).to.match(TODAY);
        });
    }

    it('an ENV value the environment does not have: not sent as written, said, as in a flat template', async () => {
        let said = '';
        try { await review('DBMN{{ENV:nobody}}{{A8:sequence}}'); } catch (error) { said = (error as Error).message; }
        expect(said).to.match(/nobody/);
        const sent = await execute('DBMN{{ENV:nobody}}{{A8:sequence}}');
        expect(sent.success).to.equal(false);
        expect(String(sent.error)).to.match(/nobody/);
    });
});
