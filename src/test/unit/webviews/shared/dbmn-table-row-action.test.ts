// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { expect } from 'chai';
import { JSDOM } from 'jsdom';
import * as fs from 'fs';
import * as path from 'path';

/**
 * A table's own button for a row (`row-delete="end"` with rowAction, the endpoint's Override) sits in a column
 * rowActionWidth wide. The endpoint's Headers table gives that width after its columns, and the column kept the
 * 32px it had when they were set: the button showed as "Ove", cut at the table's edge (James, 2026-12-26).
 */
const SHARED = path.resolve(__dirname, '../../../../../src/webviews/shared');

function load() {
    const dom = new JSDOM('<!DOCTYPE html><body><dbmn-table id="t" editable row-delete="end"></dbmn-table></body>',
        { runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window as unknown as { eval(code: string): void; document: Document };
    for (const file of ['icons.js', 'dbmn-table.js']) w.eval(fs.readFileSync(path.join(SHARED, file), 'utf8'));
    return w.document.getElementById('t') as unknown as { columns: Array<{ id: string; width?: number }>; _columns: Array<{ id: string; width?: number }>; rowActionWidth?: number };
}
/** The button's column: the last the table draws (its own, so not among the screen's `columns`). */
const endColumn = (t: ReturnType<typeof load>) => t._columns[t._columns.length - 1];

describe('dbmn-table: the column for a row\'s own button', () => {
    it('is as wide as rowActionWidth, even when that is given after the columns', () => {
        const t = load();
        t.columns = [{ id: 'name' }, { id: 'value' }];
        t.rowActionWidth = 96;
        expect(endColumn(t).width).to.equal(96);
    });

    it('is 32px, the bin\'s, when the screen gives no width', () => {
        const t = load();
        t.columns = [{ id: 'name' }];
        expect(endColumn(t).width).to.equal(32);
    });
});
