// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Three levels of arrays with objects between them.
 *
 * A message whose packages sit inside its encoded data, `messages[].data:BASE64.payload.request.packages[].lines[]`,
 * was read as one array to repeat: the 3-level reading took the first key after `messages[]` (`data:BASE64`) for the
 * middle array, failed, and fell back to a message per row, each holding one package with one line. Two-level
 * templates already walked through objects between their arrays; three-level ones now do too.
 */

import { expect } from 'chai';
import { describe, it } from 'mocha';
import { planBatch } from '../../../data-loading/batch-plan';
import { JsonGenerator } from '../../../data-loading/json-generator';

type Line = { lineId: string; qty: string; uom: string };
type Package = { packageId: string; weight: string; kind: string; lines: Line[] };
type Request = { orderId: string; site: string; source: string; pallets: unknown[]; packages: Package[] };
type Message = { attributes: { type: string }; 'data:BASE64': { payload: { request: Request; headers: Array<{ id: null }> } } };

const body = JSON.stringify({
    messages: [{
        attributes: { type: 'SHIP' },
        'data:BASE64': {
            payload: {
                request: {
                    orderId: '{{orderId:string}}',
                    site: '{{site:string}}',
                    source: 'WMS',
                    pallets: [],
                    packages: [{
                        packageId: '{{packageId:string}}',
                        weight: '{{weight:number}}',
                        kind: 'TOTE',
                        lines: [{ lineId: '{{lineId:string}}', qty: '{{qty:number}}', uom: 'EA' }]
                    }]
                },
                headers: [{ id: null }]
            }
        }
    }]
}, null, 2);

const headers = ['orderId', 'site', 'packageId', 'weight', 'lineId', 'qty'];
const mappings = headers.map(h => ({ variable: h, column: h }));

async function messages(rows: string[][], reps = 100): Promise<Message[][]> {
    const plan = await planBatch({ endpoint: { method: 'POST', path: '/topics/t:publish', body }, headers, rows, mappings, reps });
    expect(plan.shape).to.equal('nested-3');
    return plan.requests.map(r => (r.body as { messages: Message[] }).messages);
}

const request = (m: Message) => m['data:BASE64'].payload.request;

describe('Run Batch: three levels of arrays with objects between them', () => {
    it('is read as three levels: messages, packages (through data:BASE64.payload.request), lines', () => {
        const analysis = new JsonGenerator().analyzeNestedArrays(body);
        expect(analysis.hasNestedArrays).to.equal(true);
        expect(analysis.nestingLevel).to.equal(3);
        expect(analysis.outerArray).to.equal('messages');
        expect(analysis.middleArray).to.equal('packages');
        expect(analysis.innerArray).to.equal('lines');
        expect(analysis.outerVariables).to.have.members(['orderId', 'site']);
        expect(analysis.middleVariables).to.have.members(['packageId', 'weight']);
        expect(analysis.innerVariables).to.have.members(['lineId', 'qty']);
    });

    it('five rows of one package: one message, one package, five lines; the rest kept as written', async () => {
        const rows = ['1', '2', '3', '4', '5'].map(n => ['DO1', 'S9', 'P1', '7.4', `L${n}`, n]);
        const all = await messages(rows);
        expect(all).to.have.length(1);
        const [only] = all;
        expect(only).to.have.length(1);
        const m = only[0];
        expect(m.attributes).to.deep.equal({ type: 'SHIP' });
        expect(m['data:BASE64'].payload.headers).to.deep.equal([{ id: null }]);
        const r = request(m);
        expect([r.orderId, r.site, r.source]).to.deep.equal(['DO1', 'S9', 'WMS']);
        expect(r.pallets).to.deep.equal([]);
        expect(r.packages).to.have.length(1);
        expect([r.packages[0].packageId, r.packages[0].weight, r.packages[0].kind]).to.deep.equal(['P1', 7.4, 'TOTE']);
        expect(r.packages[0].lines.map(l => [l.lineId, l.qty, l.uom])).to.deep.equal(
            [['L1', 1, 'EA'], ['L2', 2, 'EA'], ['L3', 3, 'EA'], ['L4', 4, 'EA'], ['L5', 5, 'EA']]);
    });

    it('a message per order, a package per package under it, its lines under that', async () => {
        const rows = [
            ['DO1', 'S9', 'P1', '1', 'L1', '1'],
            ['DO1', 'S9', 'P1', '1', 'L2', '2'],
            ['DO1', 'S9', 'P2', '2', 'L3', '3'],
            ['DO2', 'S9', 'P3', '3', 'L4', '4']
        ];
        const all = (await messages(rows)).flat();
        expect(all.map(m => request(m).orderId)).to.deep.equal(['DO1', 'DO2']);
        expect(all.map(m => request(m).packages.map(p => p.packageId))).to.deep.equal([['P1', 'P2'], ['P3']]);
        expect(all.map(m => request(m).packages.map(p => p.lines.map(l => l.lineId)))).to.deep.equal([[['L1', 'L2'], ['L3']], [['L4']]]);
    });

    it('Rows per request still counts messages: 1 per request gives a request per order', async () => {
        const rows = [['DO1', 'S9', 'P1', '1', 'L1', '1'], ['DO2', 'S9', 'P2', '1', 'L2', '1']];
        const all = await messages(rows, 1);
        expect(all.map(ms => ms.map(m => request(m).orderId))).to.deep.equal([['DO1'], ['DO2']]);
    });
});
