// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Generate in the formula builder (#30, James 2026-12-04): samples for the variable's type, rules and steps, the
 * ordinary ones first and then the awkward ones.
 */
import { expect } from 'chai';
import { generateSamples, SAMPLES_AT_A_TIME } from '../../../data-loading/sample-values';

const today = new Date(2026, 11, 4, 9, 5);

describe('sample-values: samples made up for a variable', () => {
    it('text: an ordinary value, then spaces, capitals, blank and one too long', () => {
        const v = generateSamples({ dataType: 'string', today });
        expect(v[0]).to.equal('ABC123');
        expect(v).to.include.members(['  abc 123  ', 'Mixed Case Value', '']);
        expect(v.some(x => x.length > 30)).to.equal(true);
        expect(v.length).to.be.at.most(SAMPLES_AT_A_TIME);
    });

    it('a length rule: one that fits, one too long, one too short', () => {
        const v = generateSamples({ dataType: 'string', checks: ['3..5'], today });
        expect(v[0]).to.have.length(5);
        expect(v.some(x => x.length === 6)).to.equal(true);
        expect(v.some(x => x.length === 2)).to.equal(true);
    });

    it('first:N: one longer than N', () => {
        const v = generateSamples({ dataType: 'string', chain: 'trim | first:4', today });
        expect(v.some(x => x.length === 8)).to.equal(true);
    });

    it('a number: ordinary, decimals, the first one >0 refuses, text with a comma, blank, not a number', () => {
        expect(generateSamples({ dataType: 'number', today })).to.deep.equal(['12.5', '3.14159', '-3', ' 7 ', '1,428', '']);
        const int = generateSamples({ dataType: 'number', checks: ['int', '>0'], today });
        expect(int.slice(0, 3)).to.deep.equal(['12', '1428', '0']);
        expect(generateSamples({ dataType: 'number', checks: ['>=5'], today })[2]).to.equal('4');
    });

    it('dates, datetimes and booleans', () => {
        expect(generateSamples({ dataType: 'date', today })).to.deep.equal(['2026-12-04', '2026-02-30', '04/12/2026', ' 2026-12-04 ', '']);
        expect(generateSamples({ dataType: 'datetime', today })[0]).to.equal('2026-12-04T09:05:00');
        expect(generateSamples({ dataType: 'boolean', today })).to.deep.equal(['true', 'false', 'TRUE', 'yes', '']);
    });

    it('a list: one of its values, another in small letters, one it doesn\'t hold; from the step or its table', () => {
        expect(generateSamples({ dataType: 'string', chain: "list:'EA' 'CS'", today }).slice(0, 3)).to.deep.equal(['EA', 'cs', 'XYZ']);
        const tables = [{ name: 'uom', columns: [{ id: 'a', name: 'tms' }, { id: 'b', name: 'wms' }], rows: [{ a: 'EA', b: 'EACH' }, { a: 'CS', b: 'CASE' }] }];
        expect(generateSamples({ dataType: 'string', chain: 'list:uom wms', tables, today }).slice(0, 3)).to.deep.equal(['EACH', 'case', 'XYZ']);
        expect(generateSamples({ dataType: 'string', chain: 'lookup:uom tms wms', tables, today }).slice(0, 2)).to.deep.equal(['EA', 'cs']);
    });

    it('nothing already in the table is made again', () => {
        const v = generateSamples({ dataType: 'boolean', have: ['true', ''], today });
        expect(v).to.deep.equal(['false', 'TRUE', 'yes']);
    });
});
