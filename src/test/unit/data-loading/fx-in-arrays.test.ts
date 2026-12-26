// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A calculated value ({{FX:…}}) in a template with a repeating array (2026-12-26).
 *
 * A flat template worked FX out (template-parser, withCalculated), but a template with an array is filled by the
 * generator, which read "FX" as the name of a column: the value went out as the raw "{{FX:…}}" text, and a nested
 * template stopped with "Column 'FX' not found in CSV header". Review (planBatch) and Execute (the generator) are both
 * checked, at one, two and three levels; an FX value never starts a group by itself.
 */
import { expect } from 'chai';
import { planBatch } from '../../../data-loading/batch-plan';
import { JsonGenerator } from '../../../data-loading/json-generator';

type Json = Record<string, unknown>;

const review = async (body: string, headers: string[], rows: string[][], reps = 100, arrayPath: string | null = null) =>
    (await planBatch({ endpoint: { method: 'POST', path: '/x', body }, headers, rows,
        mappings: headers.map(h => ({ variable: h, column: h, dataType: 'string' })),
        reps, arrayPath, environmentVariables: {} })).requests.map(r => r.body as Json);

const execute = async (body: string, headers: string[], rows: string[][], arrayPath: string, reps = 100) => {
    const result = await new JsonGenerator().generateBatchJsonFiles([headers, ...rows].map(r => r.join(',')).join('\n'), {
        template: body, headers, mappings: headers.map(h => ({ variable: h, column: h, dataType: 'string' })),
        repeatableArrays: [{ arrayPath, maxRepetitions: reps, enabled: true }], environmentVariables: {}, forSending: true
    } as never) as unknown as { success: boolean; error?: string; files?: Array<{ content: Json }> };
    expect(result.error, 'generator error').to.equal(undefined);
    return (result.files ?? []).map(f => f.content);
};

/** Both ways in, the same requests. */
const both = async (body: string, headers: string[], rows: string[][], arrayPath: string) => {
    const shown = await review(body, headers, rows, 100, arrayPath);
    const sent = await execute(body, headers, rows, arrayPath);
    expect(JSON.stringify(sent), 'Execute sends what Review shows').to.equal(JSON.stringify(shown));
    expect(JSON.stringify(sent)).to.not.include('{{');
    return sent;
};

describe('FX in a template with a repeating array', () => {
    it('one array: each line works out its own value, from an input not in the body', async () => {
        const body = '{"po":"{{po}}","L":[{"q":"{{q:number}}","t":"{{FX:t:number | @q | multiply:c:number}}"}]}';
        const sent = await both(body, ['po', 'q', 'c'], [['1', '2', '3'], ['1', '4', '5']], 'L');
        expect(sent).to.deep.equal([{ po: '1', L: [{ q: 2, t: 6 }, { q: 4, t: 20 }] }]);
    });

    it('a flat array of rows (no header): each element its own value', async () => {
        const body = '[{"q":"{{q:number}}","t":"{{FX:t:number | @q | multiply:2}}"}]';
        const shown = await review(body, ['q'], [['2'], ['5']]);
        expect(shown).to.deep.equal([[{ q: 2, t: 4 }, { q: 5, t: 10 }]]);
    });

    it('two levels, FX in the middle level', async () => {
        const body = '{"po":"{{po}}","L":[{"q":"{{q:number}}","t":"{{FX:t:number | @q | multiply:2}}","S":[{"s":"{{s}}"}]}]}';
        const sent = await both(body, ['po', 'q', 's'], [['1', '2', 'a'], ['1', '2', 'b'], ['1', '3', 'c']], 'L');
        expect(sent).to.deep.equal([{ po: '1', L: [
            { q: 2, t: 4, S: [{ s: 'a' }, { s: 'b' }] },
            { q: 3, t: 6, S: [{ s: 'c' }] }
        ] }]);
    });

    it('two levels, FX in the header reads header fields only', async () => {
        const body = '{"po":"{{po}}","t":"{{FX:t:string | @po | upper}}","L":[{"q":"{{q:number}}","S":[{"s":"{{s}}"}]}]}';
        const sent = await both(body, ['po', 'q', 's'], [['ab', '2', 'x'], ['ab', '2', 'y'], ['cd', '3', 'z']], 'L');
        expect(sent.map(r => [r.po, r.t])).to.deep.equal([['ab', 'AB'], ['cd', 'CD']]);
    });

    it('two levels, FX in the innermost array', async () => {
        const body = '{"po":"{{po}}","L":[{"q":"{{q:number}}","S":[{"s":"{{s}}","t":"{{FX:t:string | @s | lower}}"}]}]}';
        const sent = await both(body, ['po', 'q', 's'], [['1', '2', 'AB'], ['1', '2', 'Cd']], 'L');
        expect(sent).to.deep.equal([{ po: '1', L: [{ q: 2, S: [{ s: 'AB', t: 'ab' }, { s: 'Cd', t: 'cd' }] }] }]);
    });

    it('three levels, FX at each, one reading another through @', async () => {
        const body = JSON.stringify({
            sh: '{{sh}}', shU: '{{FX:shU:string | @sh | upper}}',
            P: [{ p: '{{p}}', pTag: '{{FX:pTag:string | @shU | lower}}', I: [{ q: '{{q:number}}', t: '{{FX:t:number | @q | multiply:c:number}}' }] }]
        });
        const sent = await both(body, ['sh', 'p', 'q', 'c'], [['s1', 'p1', '2', '10'], ['s1', 'p1', '3', '10'], ['s1', 'p2', '4', '1']], 'P');
        expect(sent).to.have.length(1);
        const r = sent[0] as { shU: string; P: Array<{ p: string; pTag: string; I: Array<{ q: number; t: number }> }> };
        expect(r.shU).to.equal('S1');
        expect(r.P.map(p => p.pTag)).to.deep.equal(['s1', 's1']);
        expect(r.P.map(p => p.I.map(i => i.t))).to.deep.equal([[20, 30], [4]]);
    });

    it('an FX value never starts a group by itself: lines differing only in an input stay one entry', async () => {
        // (c is read only by the line's FX: two rows with the same q make two lines, as rows always do in the
        //  innermost array, but at the middle level only the variables written there group)
        const body = '{"po":"{{po}}","t":"{{FX:t:number | @n | multiply:2}}","L":[{"q":"{{q}}"}]}';
        const sent = await both(body, ['po', 'n', 'q'], [['1', '1', 'a'], ['1', '2', 'b']], 'L');
        expect(sent).to.have.length(1);
        expect((sent[0] as { L: unknown[] }).L).to.have.length(2);
    });
});
