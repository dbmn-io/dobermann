// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * `{{A8:date iso}}` is a date, `2026-02-17`, as `{{COL:date iso}}` is and as the docs say (James, 2026-12-11: "if
 * date is a date… Fix ISO"). It was sent as a whole timestamp, `2026-02-17T06:07:50.722Z`: the date's `iso` went to
 * the datetime's formatter. `{{A8:datetime iso}}` stays the whole timestamp.
 */
import { expect } from 'chai';
import { TemplateParser } from '../../../data-loading/template-parser';

describe('{{A8:date iso}} is a date', () => {
    const parser = new TemplateParser();

    it('gives YYYY-MM-DD, in either spelling, with a shift', async () => {
        const today = new Date().toISOString().slice(0, 10);
        expect(await parser.systemValue('A8:date iso')).to.equal(today);
        expect(await parser.systemValue('A8:date:iso')).to.equal(today);
        const shifted = await parser.systemValue('A8:date iso +2d');
        expect(shifted).to.match(/^\d{4}-\d{2}-\d{2}$/);
        expect(Math.round((Date.parse(shifted!) - Date.parse(today)) / 86_400_000)).to.equal(2);
    });

    it('leaves a datetime\'s iso the whole timestamp, and a date\'s other formats as they were', async () => {
        expect(await parser.systemValue('A8:datetime iso')).to.match(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
        expect(await parser.systemValue('A8:date')).to.match(/^\d{8}$/);
        expect(await parser.systemValue('A8:date DD-MM-YYYY')).to.match(/^\d{2}-\d{2}-\d{4}$/);
    });
});
