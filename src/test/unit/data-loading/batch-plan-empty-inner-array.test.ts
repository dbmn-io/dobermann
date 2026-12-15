// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * An empty array inside the repeated item is sent as written; it is not a level of nesting.
 *
 * A message whose lines each carry an empty `"nested": []` was read as three levels deep. The third
 * level had no item to build from, so nesting was dropped and the top array (the header) was repeated
 * once per row, each copy holding one line, where one header holding every line was meant.
 */

import { expect } from 'chai';
import { describe, it } from 'mocha';
import { planBatch } from '../../../data-loading/batch-plan';
import { JsonGenerator } from '../../../data-loading/json-generator';

type Line = { nested: unknown[]; parameters: Record<string, string>; message_type: string };
type Header = { nested: Line[]; parameters: Record<string, string>; message_type: string };
type Message = { nested: Header[]; message_type: string };

function template(headerVariables: boolean): string {
    return JSON.stringify({
        nested: [{
            nested: [{
                nested: [],
                parameters: { sku_id: '{{sku}}', confirmed_qty: '{{qty}}', location: 'GTP' },
                message_type: 'line'
            }],
            parameters: { tu_id: headerVariables ? '{{tu}}' : 'TU1', warehouse: '880' },
            message_type: 'header'
        }],
        message_type: 'message'
    }, null, 2);
}

const mappings = [{ variable: 'tu', column: 'tu' }, { variable: 'sku', column: 'sku' }, { variable: 'qty', column: 'qty' }];

async function bodies(body: string, rows: string[][]): Promise<Message[]> {
    const plan = await planBatch({ endpoint: { method: 'POST', path: '/p', body }, headers: ['tu', 'sku', 'qty'], rows, mappings, reps: 10 });
    return plan.requests.map(r => r.body as Message);
}

describe('Run Batch: an empty array inside a repeated item', () => {
    it('is not counted as a level: header and lines are two levels', () => {
        const analysis = new JsonGenerator().analyzeNestedArrays(template(true));
        expect(analysis.hasNestedArrays).to.equal(true);
        expect(analysis.nestingLevel).to.equal(2);
        expect(analysis.nestingPath).to.equal('nested[].nested');
        expect(analysis.outerVariables).to.deep.equal(['tu']);
        expect(analysis.innerVariables).to.deep.equal(['sku', 'qty']);
    });

    it('a header with no variables: the lines group by their first variable (the static-wrapper rule), lines kept whole', async () => {
        const [message, ...more] = await bodies(template(false), [['', 'A', '1'], ['', 'A', '2'], ['', 'C', '3']]);
        expect(more).to.have.length(0);
        expect(message.nested.map(h => h.parameters.tu_id)).to.deep.equal(['TU1', 'TU1']);
        expect(message.nested.map(h => h.nested.map(l => l.parameters.confirmed_qty))).to.deep.equal([['1', '2'], ['3']]);
        expect(message.nested.flatMap(h => h.nested).every(l => Array.isArray(l.nested) && l.nested.length === 0)).to.equal(true);
    });

    it('variables in the header too: a header per value, its lines under it', async () => {
        const all = await bodies(template(true), [['T1', 'A', '1'], ['T1', 'B', '2'], ['T2', 'C', '3']]);
        const headers = all.flatMap(m => m.nested);
        expect(headers.map(h => h.parameters.tu_id)).to.deep.equal(['T1', 'T2']);
        expect(headers.map(h => h.nested.map(l => l.parameters.sku_id))).to.deep.equal([['A', 'B'], ['C']]);
        expect(headers.flatMap(h => h.nested).every(l => Array.isArray(l.nested) && l.nested.length === 0)).to.equal(true);
    });
});
