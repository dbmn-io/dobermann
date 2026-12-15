// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A8 dates and sequences, however they are written (#484). Spellings that worked by luck or sent the wrong value:
 *  - `{{A8:date | +2 | yyyymmdd}}` failed the request ("Failed to process A8 variable")
 *  - `{{A8:date|+2d|yyyymmdd}}` sent today: the +2d was dropped
 *  - `{{A8:datetime|+1d|+4h}}` sent now: both shifts dropped
 *  - `{{A8:date yyyymmdd}}` sent `yyyy15dd`
 *  - `{{A8:datetime:YYYYMMDDD}}` sent `20261215D`
 *  - `{{A8:date +2}}` sent a datetime
 *  - `{{A8:sequence string}}` sent a number
 * Each is read as the one spelling it means, or refused with a message that says how to write it.
 */
import { expect } from 'chai';
import * as sinon from 'sinon';
import { JsonGenerator } from '../../../data-loading/json-generator';
import { TemplateRules } from '../../../data-loading/modifier-parser';

async function body(value: string): Promise<{ v?: unknown; error?: string }> {
    const r = await new JsonGenerator().generateSingleRowJson('', { template: JSON.stringify({ v: value }), headers: [], mappings: [], environmentVariables: {} });
    if (!r.success) return { error: r.error };
    const data = (typeof r.jsonData === 'string' ? JSON.parse(r.jsonData) : r.jsonData) as { v: unknown };
    return { v: data.v };
}

describe('A8 spellings (#484)', () => {
    let clock: sinon.SinonFakeTimers;
    beforeEach(() => { clock = sinon.useFakeTimers({ now: Date.UTC(2026, 11, 15, 22, 30, 45), toFake: ['Date'] }); });
    afterEach(() => clock.restore());

    describe('dates', () => {
        it('reads spaces around the pipes and a lower-case date format: {{A8:date | +2d | yyyymmdd}}', async () => {
            expect(await body('{{A8:date | +2d | yyyymmdd}}')).to.deep.equal({ v: '20261217' });
        });

        it('keeps the shift when a format follows it: {{A8:date|+2d|yyyymmdd}}', async () => {
            expect(await body('{{A8:date|+2d|yyyymmdd}}')).to.deep.equal({ v: '20261217' });
            expect(await body('{{A8:date|+2d|YYYYMMDD}}')).to.deep.equal({ v: '20261217' });
        });

        it('adds up several shifts: {{A8:datetime|+1d|+4h}}', async () => {
            expect(await body('{{A8:datetime|+1d|+4h}}')).to.deep.equal({ v: '2026-12-17T02:30:45' });
            expect(await body('{{A8:datetime +1d +4h}}')).to.deep.equal({ v: '2026-12-17T02:30:45' });
        });

        it('reads a lower-case date format as the date: {{A8:date yyyymmdd}}, {{A8:date dd/mm/yyyy}}', async () => {
            expect(await body('{{A8:date yyyymmdd}}')).to.deep.equal({ v: '20261215' });
            expect(await body('{{A8:date dd/mm/yyyy}}')).to.deep.equal({ v: '15/12/2026' });
        });

        it('still sends the spellings that worked', async () => {
            expect(await body('{{A8:date +2d}}')).to.deep.equal({ v: '20261217' });
            expect(await body('{{A8:date +2d YYYYMMDD}}')).to.deep.equal({ v: '20261217' });
            expect(await body('{{A8:date:YYYY-MM-DD|+2d}}')).to.deep.equal({ v: '2026-12-17' });
            expect(await body('{{A8:datetime:YYYY-MM-DDTHH:mm:ss}}')).to.deep.equal({ v: '2026-12-15T22:30:45' });
            expect(await body('{{A8:datetime iso}}')).to.deep.equal({ v: '2026-12-15T22:30:45.000Z' });
            expect(await body('{{A8:date iso +2d}}')).to.deep.equal({ v: '2026-12-17' });
        });

        it('refuses a shift with no unit, and says how to write it: {{A8:date +2}}', async () => {
            const r = await body('{{A8:date | +2 | yyyymmdd}}');
            expect(r.error).to.match(/\+2d/);
            expect((await body('{{A8:date +2}}')).error).to.match(/\+2d/);
        });

        it('sends a format\'s left-over letter as it is, as before: {{A8:datetime:YYYYMMDDD}} (it may be meant)', async () => {
            expect(await body('{{A8:datetime:YYYYMMDDD}}')).to.deep.equal({ v: '20261215D' });
        });
    });

    describe('sequences', () => {
        it('sends text when asked for: {{A8:sequence string}}', async () => {
            const r = await body('{{A8:sequence string}}');
            expect(r.v).to.be.a('string');
            expect(r.v).to.match(/^\d+$/);
            expect((await body('{{A8:sequence:string}}')).v).to.be.a('string');
        });

        it('still sends a number by default', async () => {
            expect((await body('{{A8:sequence}}')).v).to.be.a('number');
        });
    });

    describe('the editor offers the rewrite', () => {
        it('writes the old spellings the one way', () => {
            const now = (c: string): string => TemplateRules.readContent(c, null).newContent;
            expect(now('A8:date | +2d | yyyymmdd')).to.equal('A8:date YYYYMMDD +2d');
            expect(now('A8:date|+2d|yyyymmdd')).to.equal('A8:date YYYYMMDD +2d');
            expect(now('A8:datetime|+1d|+4h')).to.equal('A8:datetime +1d +4h');
        });

        it('marks the mistakes', () => {
            expect(TemplateRules.readContent('A8:date | +2 | yyyymmdd', null).error).to.match(/\+2d/);
            const odd = TemplateRules.readContent('A8:datetime:YYYYMMDDD', null);
            expect(odd.error).to.equal(null);
            expect(odd.a8?.warning).to.match(/YYYYMMDD\b/);
        });
    });
});
