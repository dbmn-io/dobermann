// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Flags after the type (dobermann#30, James 2026-12-02: "a param of the type, not a chain"): {{code:string ..10 opt}}.
 * The old place ({{code:string | opt}}) still runs; saved endpoints are moved once (APIEndpointManager 1.2.0), sending
 * exactly the same; fx's When blank writes opt or null there.
 *   npm run test:core
 */
import * as assert from 'assert';
import { endpointFlagsAfterType, flagsAfterType, writeVariableChain } from '../../../data-loading/template-write';
import { TemplateParser } from '../../../data-loading/template-parser';

const send = async (template: string, values: Record<string, string>) => {
    const r = await new TemplateParser().processTemplateAsync(template, values);
    return r.success ? String(r.processedJson) : `fails: ${r.error}`;
};

describe('Template flags after the type (#30)', () => {
    it('moves a flag from after a pipe to after the type and checks; the rest of the text is untouched', () => {
        const before = '{"a":"{{code:string | opt}}","b":"{{qty:number|>=0|null}}","c":"{{note | trim | opt}}","d":"{{sku}}","e":"{{x:string | upper}}","f":"{{ENV:org}}"}';
        assert.strictEqual(flagsAfterType(before),
            '{"a":"{{code:string opt}}","b":"{{qty:number >=0 null}}","c":"{{note:string opt | trim}}","d":"{{sku}}","e":"{{x:string | upper}}","f":"{{ENV:org}}"}');
    });

    it('what is sent is the same, blank and not, before and after', async () => {
        const before = '{"a":"{{code:string | opt}}","b":"{{qty:number|>=0|null}}","c":"{{note | trim | opt}}","r":"{{ref:number | asString}}"}';
        const after = flagsAfterType(before);
        for (const values of [{ code: '', qty: '', note: '', ref: '5' }, { code: 'X1', qty: '3', note: '  hi ', ref: '12' }]) {
            assert.strictEqual(await send(after, values), await send(before, values), JSON.stringify(values));
        }
    });

    it('a placeholder with a mistake is left as it was', () => {
        assert.strictEqual(flagsAfterType('{{q:nmber | opt}}'), '{{q:nmber | opt}}');
    });

    it('a saved endpoint: every string moved (body, flavours, path, query); one with nothing to move is the same object', () => {
        const ep = { id: 'e1', body: '{"a":"{{a:string | opt}}"}', flavours: [{ body: '{"b":"{{b | null}}"}' }], queryParams: { c: '{{c:string|opt}}' }, path: '/x/{{id}}' };
        const moved = endpointFlagsAfterType(ep);
        assert.strictEqual(moved.body, '{"a":"{{a:string opt}}"}');
        assert.strictEqual(moved.flavours[0].body, '{"b":"{{b:string null}}"}');
        assert.strictEqual(moved.queryParams.c, '{{c:string opt}}');
        const none = { id: 'e2', body: '{"a":"{{a:string opt}}"}' };
        assert.strictEqual(endpointFlagsAfterType(none), none);
    });

    it('fx\'s When blank: opt or null in place of either, or neither; the checks kept', () => {
        assert.strictEqual(writeVariableChain('{{q:number >=0 null | round:0}}', 'q', 'round:0', 'opt'), '{{q:number >=0 opt | round:0}}');
        assert.strictEqual(writeVariableChain('{{q:number >=0 opt}}', 'q', '', ''), '{{q:number >=0}}');
        assert.strictEqual(writeVariableChain('{{sku}}', 'sku', 'trim', 'opt'), '{{sku:string opt | trim}}');
        assert.strictEqual(writeVariableChain('{{sku}}', 'sku', 'trim'), '{{sku | trim}}');
    });
});
