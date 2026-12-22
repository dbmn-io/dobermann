// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A list or lookup in the builder (dobermann#30, James 2026-12-01: "if we've just got a list, a finite list, then we
 * should just show the list and then show where there's any mismatches, and enable the add on this screen"): one line
 * per distinct value, its rows counted, the ones not in the list first, each with what "+ Add" needs.
 *   npm run test:core
 */
import * as assert from 'assert';
import { analyseFormula, type BuilderContext } from '../../../services/formula';
import { addLookupRow, type LookupTableSummary } from '../../../services/lookup-tables/lookup-tables';

const UOMS = ['EA', 'EA', 'CS', 'XX', 'EA', 'BX', 'CS'];
const MAP: BuilderContext = {
    columns: [],
    rows: UOMS.map(u => ({ values: {}, self: u })),
    tables: [{ name: 'UOM', columns: [{ id: 'w', name: 'wms' }], rows: [{ w: 'EA' }, { w: 'CS' }, { w: 'DZ' }] }],
    self: true, selfName: 'uom', result: 'Sends', startNote: ''
};
const view = (text: string, ctx: BuilderContext = MAP) => analyseFormula({ text, pos: null }, ctx);
const shown = (text: string, ctx?: BuilderContext) => {
    const v = view(text, ctx);
    // (a value the list holds that no row uses has no start: its value is in the list's own column, James 2026-12-02)
    const first = (r: typeof v.table.rows[number]) => r.start ?? Object.values(r).find(c => c.unused);
    return v.table.rows.map(r => `${first(r)?.value && 'text' in first(r)!.value! ? (first(r)!.value as { text: string }).text : '?'}×${r.count && r.count.value && 'number' in r.count.value ? r.count.value.number : '?'}`);
};

describe('Formula builder: a list shows each distinct value once (#30)', () => {
    it('a table\'s list: the ones not in it first, then by how many rows, each counted', () => {
        // (then DZ, which the table holds and no row uses: 0 rows, a full outer join, James 2026-12-02)
        assert.deepStrictEqual(shown("list:uom wms"), ['XX×1', 'BX×1', 'EA×3', 'CS×2', 'DZ×0']);
        const v = view('list:uom wms');
        assert.deepStrictEqual(v.table.groups, [[3], [5], [0, 1, 4], [2, 6], []]);
        assert.strictEqual(v.table.columns[v.table.columns.length - 1].kind, 'count');
        assert.match(v.table.summary, /2 not in UOM's wms · 4 distinct · 1 in UOM's wms not used$/);
    });

    it('a value not in a table\'s list says so, and carries what + Add puts in the table', () => {
        const v = view('list:uom wms');
        const cell = v.table.rows[0].s0r;
        assert.strictEqual(cell.notIn, "XX isn't in UOM's wms");
        assert.deepStrictEqual(cell.miss, { table: 'UOM', from: 'wms', value: 'XX' });
    });

    it('a typed list: + Add writes the value into the formula, after the last one', () => {
        const text = "list:'EA' 'CS'";
        const cell = view(text).table.rows[0].s0r;
        assert.deepStrictEqual(cell.miss, { table: '', from: '', value: 'XX', insert: { at: text.length, text: " 'XX'" } });
        assert.strictEqual(text.slice(0, cell.miss!.insert!.at) + cell.miss!.insert!.text + text.slice(cell.miss!.insert!.at), "list:'EA' 'CS' 'XX'");
    });

    it('a list after other steps: the lines are the distinct rows, every step alike', () => {
        assert.deepStrictEqual(shown('lower | upper | list:uom wms'), ['XX×1', 'BX×1', 'EA×3', 'CS×2', 'DZ×0']);
    });

    it('with no list or lookup, every row as before; one row is never grouped', () => {
        const v = view('trim');
        assert.strictEqual(v.table.groups, undefined);
        assert.strictEqual(v.table.rows.length, UOMS.length);
        assert.strictEqual(view('list:uom wms', { ...MAP, rows: [{ values: {}, self: 'EA' }] }).table.groups, undefined);
    });
});

describe('+ Add: a row for a value a list or lookup did not have (#30)', () => {
    const store = (added: Array<{ id: string; row: Record<string, string> }>) => ({
        list: async (): Promise<LookupTableSummary[]> => [{ id: 't1', name: 'UOM', columns: [{ id: 'w', name: 'wms' }, { id: 'm', name: 'tms' }], rows: 2, updatedAt: '' }],
        addRow: async (id: string, row: Record<string, string>) => { added.push({ id, row }); return { id, name: 'UOM', columns: [], rows: [], createdAt: '', updatedAt: '' } as never; }
    });

    it('a list\'s value goes in its column as it is (names as the formula writes them, capitals aside)', async () => {
        const added: Array<{ id: string; row: Record<string, string> }> = [];
        assert.deepStrictEqual(await addLookupRow(store(added), { table: 'uom', from: 'wms', value: 'XX' }), { ok: true });
        assert.deepStrictEqual(added, [{ id: 't1', row: { w: 'XX' } }]);
    });

    it('a lookup\'s has what it becomes; a column that isn\'t there is said', async () => {
        const added: Array<{ id: string; row: Record<string, string> }> = [];
        await addLookupRow(store(added), { table: 'uom', from: 'wms', to: 'tms', value: 'XX', out: 'EACH' });
        assert.deepStrictEqual(added, [{ id: 't1', row: { w: 'XX', m: 'EACH' } }]);
        assert.deepStrictEqual(await addLookupRow(store([]), { table: 'uom', from: 'nope', value: 'XX' }), { ok: false, error: "There's no lookup table uom with a column nope." });
    });
});
