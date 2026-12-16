// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Every body Run Batch builds keeps the template's key order, at every level, so a sent body reads (and compares)
 * like the template. The nested shapes used to add the repeated array back last, and BASE64 put its key last.
 */

import { expect } from 'chai';
import { describe, it } from 'mocha';
import { planBatch } from '../../../data-loading/batch-plan';
import { encodeBase64Fields } from '../../../utils/encoding';

type Json = Record<string, unknown>;

async function firstBody(body: unknown, headers: string[], rows: string[][], reps = 10, extra: Array<{ variable: string; column: string }> = []): Promise<Json> {
    const plan = await planBatch({
        endpoint: { method: 'POST', path: '/p', body: JSON.stringify(body, null, 2) },
        headers, rows, mappings: [...headers.map(h => ({ variable: h, column: h })), ...extra], reps
    });
    return plan.requests[0].body as Json;
}

/** Key order at every level, arrays read through their first item. */
function keyOrder(value: unknown, path = ''): string[] {
    if (Array.isArray(value)) return value.length > 0 ? keyOrder(value[0], `${path}[]`) : [];
    if (!value || typeof value !== 'object') return [];
    const keys = Object.keys(value);
    return [`${path || '$'}: ${keys.join(',')}`, ...keys.flatMap(k => keyOrder((value as Json)[k], path ? `${path}.${k}` : k))];
}

describe('Run Batch keeps the template\'s key order', () => {
    it('2 levels, the array first in each item', async () => {
        const template = {
            nested: [{
                nested: [{ nested: [], parameters: { sku: '{{sku}}', qty: '{{qty}}' }, message_type: 'line' }],
                parameters: { tu: '{{tu}}' },
                message_type: 'header'
            }],
            message_type: 'message'
        };
        const body = await firstBody(template, ['tu', 'sku', 'qty'], [['T1', 'A', '1'], ['T1', 'B', '2']]);
        expect(keyOrder(body)).to.deep.equal(keyOrder(template));
    });

    it('2 levels through an object, the array in the middle', async () => {
        const template = {
            messages: [{ id: '{{po}}', data: { a: 'x', items: [{ item: '{{item}}' }], z: 'y' }, after: 'k' }],
            sent: 'now'
        };
        const body = await firstBody(template, ['po', 'item'], [['P1', 'I1'], ['P1', 'I2']]);
        expect(keyOrder(body)).to.deep.equal(keyOrder(template));
    });

    it('3 levels, each array first', async () => {
        const template = {
            shipments: [{ packages: [{ items: [{ sku: '{{sku}}' }], pkg: '{{pkg}}' }], ship: '{{ship}}' }]
        };
        const body = await firstBody(template, ['ship', 'pkg', 'sku'], [['S1', 'K1', 'A'], ['S1', 'K1', 'B'], ['S1', 'K2', 'C']]);
        expect(keyOrder(body)).to.deep.equal(keyOrder(template));
    });

    it('lines under root variables, the array first', async () => {
        const template = { lines: [{ item: '{{item}}' }], order: '{{order}}', site: 'S' };
        const body = await firstBody(template, ['order', 'item'], [['O1', 'A'], ['O1', 'B']]);
        expect(keyOrder(body)).to.deep.equal(keyOrder(template));
    });

    it('rows per request, the array first', async () => {
        const template = { items: [{ item: '{{item}}', qty: '{{qty}}' }], source: 'file' };
        const body = await firstBody(template, ['item', 'qty'], [['A', '1'], ['B', '2']], 2);
        expect(keyOrder(body)).to.deep.equal(keyOrder(template));
    });

    it('a request per row', async () => {
        const template = { z: '{{z}}', inner: { b: '{{b}}', a: 'x' }, a: 'y' };
        const body = await firstBody(template, ['z', 'b'], [['1', '2']]);
        expect(keyOrder(body)).to.deep.equal(keyOrder(template));
    });

    it('a key left out by |opt does not move the others', async () => {
        const template = { z: '{{z}}', note: '{{note|opt}}', a: 'y' };
        const body = await firstBody(template, ['z', 'note'], [['1', '']], 10, [{ variable: 'note|opt', column: 'note' }]);
        expect(Object.keys(body)).to.deep.equal(['z', 'a']);
    });
});

describe('BASE64 keeps its key where the template has it', () => {
    it('the encoded key stays first', () => {
        const encoded = JSON.parse(encodeBase64Fields(JSON.stringify({ 'data:BASE64': { id: 1 }, attributes: { a: 1 }, last: 'x' })).encodedJson);
        expect(Object.keys(encoded)).to.deep.equal(['data', 'attributes', 'last']);
    });

    it('nested inside an array item', () => {
        const encoded = JSON.parse(encodeBase64Fields(JSON.stringify({ messages: [{ a: 1, 'data:BASE64': { id: 1 }, z: 2 }] })).encodedJson);
        expect(Object.keys(encoded.messages[0])).to.deep.equal(['a', 'data', 'z']);
    });
});
