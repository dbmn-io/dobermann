// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { expect } from 'chai';
import * as InputInOut from '../../../../webviews/shared/input-in-out.js';

// Dobermann issue 18: a column with functions keeps the file's value with the run, as `in:<variable>` just before
// the variable's own column. One definition of that name for Run Batch, the Console page and its export.
describe('A column with functions: the file\'s value kept with the run (InputInOut, #18)', () => {
    it('names a variable\'s In column, and reads the variable back from it', () => {
        expect(InputInOut.inKey('uom')).to.equal('in:uom');
        expect(InputInOut.variableOf('in:uom')).to.equal('uom');
        expect(InputInOut.variableOf('uom')).to.equal(null);
        expect(InputInOut.variableOf('in:')).to.equal(null);
        expect(InputInOut.variableOf(undefined)).to.equal(null);
    });

    it('a pair is a variable with both columns; an In with no Out is a column like any other', () => {
        expect([...InputInOut.paired(['sku', 'in:uom', 'uom', 'in:gone'])]).to.deep.equal(['uom']);
    });

    it('orders each In just before its Out, wherever the file had it', () => {
        expect(InputInOut.ordered(['sku', 'uom', 'qty', 'in:uom', 'in:gone', 'Result'])).to.deep.equal(['sku', 'in:uom', 'uom', 'qty', 'in:gone', 'Result']);
    });

    it('outside the table In is name.in, and Out keeps the plain name', () => {
        const keys = ['sku', 'in:uom', 'uom'];
        expect(keys.map(k => InputInOut.label(k, keys))).to.deep.equal(['sku', 'uom.in', 'uom']);
        expect(InputInOut.label('in:gone', keys)).to.equal('in:gone');
    });

    it('adds the file\'s values to the rows on their way to the run, In before Out, Out untouched', () => {
        const rows = [{ sku: 'A-1', uom: 'EA', qty: '4' }, { sku: 'A-2', uom: 'CS', qty: '1' }];
        const made = InputInOut.withFileValues(rows, { uom: ['each', ' Case '] });
        expect(made).to.deep.equal([{ sku: 'A-1', 'in:uom': 'each', uom: 'EA', qty: '4' }, { sku: 'A-2', 'in:uom': ' Case ', uom: 'CS', qty: '1' }]);
        expect(Object.keys(made[0])).to.deep.equal(['sku', 'in:uom', 'uom', 'qty']);
        expect(rows[0]).to.deep.equal({ sku: 'A-1', uom: 'EA', qty: '4' });
    });

    it('a list that is not one for one with the rows is left out: never a value beside the wrong row', () => {
        const rows = [{ uom: 'EA' }, { uom: 'CS' }];
        expect(InputInOut.withFileValues(rows, { uom: ['each'] })).to.equal(rows);
        expect(InputInOut.withFileValues(rows, null)).to.equal(rows);
    });

    it('a row added on Validate has no file value: its In is empty', () => {
        expect(InputInOut.withFileValues([{ uom: 'EA' }], { uom: [null] })).to.deep.equal([{ 'in:uom': '', uom: 'EA' }]);
    });
});
