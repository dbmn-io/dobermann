// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A number's check may name another variable of the row: {{picked:number <=@ordered}} (James, 2026-12-16: "picked is
 * never more than ordered"). Before, a check took only a fixed number, and the only way round was a step that turned
 * the value into text so the type refused it ("Invalid number value: 12", which says nothing of why).
 */

import { expect } from 'chai';
import { describe, it } from 'mocha';
import { planBatch } from '../../../data-loading/batch-plan';
import { TemplateRules } from '../../../data-loading/modifier-parser';
import { applyModifiers } from '../../../data-loading/modifier-executor';
import { templateInputs } from '../../../data-loading/template-inputs';

const BODY = '{"ordered":"{{ordered:number}}","picked":"{{picked:number <=@ordered}}"}';

async function plan(ordered: string, picked: string) {
    return planBatch({ endpoint: { method: 'POST', path: '/p', body: BODY }, headers: ['ordered', 'picked'], rows: [[ordered, picked]],
        mappings: [{ variable: 'ordered', column: 'ordered' }, { variable: 'picked', column: 'picked' }], reps: 1 });
}

const parsed = (suffix: string) => TemplateRules.parseModifiers(TemplateRules.readSuffix(suffix).chain, 'number');

describe('A number check against another variable: number <=@ordered', () => {
    it('is read, written as it is, and names the variable it uses', () => {
        const read = TemplateRules.readSuffix('number <=@ordered');
        expect(read.error).to.equal(null);
        expect(read.now).to.equal('number <=@ordered');
        expect(read.refs).to.deep.equal(['ordered']);
    });

    it('a name that is no variable is said in the editor', () => {
        expect(templateInputs('{"ordered":"{{ordered:number}}","picked":"{{picked:number <=@orderd}}"}').problems)
            .to.deep.equal([{ content: 'picked:number <=@orderd', message: 'No variable called orderd', part: '@orderd' }]);
        expect(templateInputs(BODY).problems).to.deep.equal([]);
    });

    it('the old piped spelling still reads, said as it is written now', () => {
        const read = TemplateRules.readSuffix('number | <=@ordered');
        expect(read.error).to.equal(null);
        expect(read.now).to.equal('number <=@ordered');
    });

    it('below or equal is sent; more is refused, saying why', async () => {
        expect((await plan('10', '7')).requests[0].body).to.deep.equal({ ordered: 10, picked: 7 });
        expect((await plan('10', '10')).requests[0].body).to.deep.equal({ ordered: 10, picked: 10 });
        let error = '';
        try { await plan('10', '12'); } catch (e) { error = String((e as Error).message); }
        expect(error).to.contain('must be ≤ ordered (10)');
    });

    it('every comparison, from the row as mapped', () => {
        const verdict = (suffix: string, value: string, ordered: string) =>
            applyModifiers(value, 'number', parsed(suffix), { row: { ordered } });
        expect(verdict('number <@ordered', '10', '10').error).to.equal('must be < ordered (10)');
        expect(verdict('number >@ordered', '10', '10').error).to.equal('must be > ordered (10)');
        expect(verdict('number >=@ordered', '9', '10').error).to.equal('must be ≥ ordered (10)');
        expect(verdict('number >=@ordered', '10', '10').success).to.equal(true);
    });

    it('nothing to compare with (ordered blank): no verdict of its own; ordered not a number: said', () => {
        expect(applyModifiers('12', 'number', parsed('number <=@ordered'), { row: { ordered: '' } }).success).to.equal(true);
        expect(applyModifiers('12', 'number', parsed('number <=@ordered'), { row: { ordered: 'ten' } }).error)
            .to.equal("ordered isn't a number ('ten'), so it can't be compared");
    });

    it('Validate asks the same verdict, with the row\'s values', () => {
        const verdict = TemplateRules.applyModifiers('12', 'number', parsed('number <=@ordered'), { refValue: (name: string) => (name === 'ordered' ? '10' : undefined) });
        expect(verdict.success).to.equal(false);
        expect(verdict.stage).to.equal('check');
        expect(verdict.error).to.equal('must be ≤ ordered (10)');
    });
});
