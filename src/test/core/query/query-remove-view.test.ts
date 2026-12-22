// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A view taken out of a query (query-store removeView). A view that has runs hands everything to its next run:
 * its name, its join, the joins that matched on it and its columns (James, 2026-12-17: a result swapped by adding
 * the new one and removing the old "wipes all the joins… I've lost my whole query"). A view with no runs goes with
 * its join, the pairs on it and its columns, as it always did.
 *   npm run test:core
 */
import * as assert from 'assert';
import { removeView, renameView, repairQuery, type SavedQuery } from '../../../services/query/query-store';
import { alignCompareJoins, runJoin } from '../../../services/query/query-compare';
import type { QueryJoin, QueryKey } from '../../../services/query/query-types';

const key = (view: string, column: string): QueryKey => ({ parts: [{ view, column }] });
const src = (id: string, name: string, more: Record<string, unknown> = {}) => ({ id, name, endpointId: `e-${name}`, endpointName: name, view: 'DEFAULT', executionId: `x-${id}`, isBatch: true, environment: 'DEV', executedAt: '', ...more });
const said = (q: SavedQuery) => q.joins.map(j => `${j.view}:${j.kind}[${j.on.map(p => `${p.left.parts.map(x => `${x.view}.${x.column}`).join('+')}=${p.right.parts.map(x => `${x.view}.${x.column}`).join('+')}`).join(' & ')}]`);

/** location, a file joined to it, and assignments joined to both: the query as it was built. */
function built(): SavedQuery {
    const q = {
        id: 'q', name: 'q', createdAt: '', updatedAt: '', reached: 2,
        sources: [src('L', 'location', { endpointId: 'loc' }), src('M', 'Migration', { endpointId: '', file: { name: 'm.csv' } }), src('A', 'assignment', { endpointId: 'lia' })],
        joins: [
            { view: 'M', kind: 'left', on: [{ left: key('L', 'locationId'), right: { ...key('M', 'LOCATION'), chain: '@LOCATION | trim' } }] },
            { view: 'A', kind: 'left', on: [{ left: key('M', 'SKU_ID'), right: key('A', 'itemId') }, { left: key('L', 'locationId'), right: key('A', 'locationId') }] }
        ],
        select: [{ view: 'L', column: 'locationId' }, { view: 'L', column: 'zone', chain: '@zone | upper' }, { view: 'M', column: 'SKU_ID' }],
        calc: [{ name: 'where', expr: 'location.zone' }]
    } as unknown as SavedQuery;
    repairQuery(q);
    return q;
}
/** Another result of `of`'s endpoint added, as Add another run does: a run, compared with it on `column`. */
function addRun(q: SavedQuery, id: string, of: string, column: string): void {
    const head = q.sources.find(s => s.id === of)!;
    q.sources.push({ ...head, id, name: `${head.name}_C1`, runOf: of, run: 'C1', environment: 'SIT' });
    const join: QueryJoin = runJoin(q.joins, id, of);
    join.on = join.on.map(p => ({ left: p.left.parts[0]?.column ? p.left : key(of, column), right: key(id, column) }));
    q.joins = [...q.joins.filter(j => j.view !== id), join];
    alignCompareJoins(q.joins, new Map(q.sources.filter(s => s.runOf).map(s => [s.id, s.runOf as string])));
    repairQuery(q);
}

describe('Query: a view renamed (renameView)', () => {
    it('calculated columns that name its columns follow, quoted names too; other views\' are left', () => {
        const q = built();
        q.calc = [
            { name: 'Loc', chain: "@Migration.LOCATION | if:'GTP' @assignment.locationId @location.locationId" },
            { name: 'Both', chain: '@"location.zone id" | join:@ \' \' @location.zone' }
        ];
        assert.strictEqual(renameView(q, 'L', 'LOC'), '');
        assert.strictEqual(renameView(q, 'M', 'Inventory'), '');
        assert.deepStrictEqual(q.calc.map(c => c.chain), [
            "@Inventory.LOCATION | if:'GTP' @assignment.locationId @LOC.locationId",
            '@"LOC.zone id" | join:@ \' \' @LOC.zone'
        ]);
    });
});

describe('Query: the key is in a report whose columns were picked (repairQuery)', () => {
    it('a join pair with neither column in the report: its first column goes in, at the front', () => {
        const q = built();
        // (as James's query was: joined on locationId and on SKU_ID, the report had SKU_ID and no locationId)
        q.select = [{ view: 'M', column: 'WAREHOUSE' }, { view: 'M', column: 'SKU_ID' }];
        assert.strictEqual(repairQuery(q), true);
        assert.deepStrictEqual(q.select, [{ view: 'L', column: 'locationId' }, { view: 'M', column: 'WAREHOUSE' }, { view: 'M', column: 'SKU_ID' }]);
        // (said once: nothing more to do the next time)
        assert.strictEqual(repairQuery(q), false);
    });
    it('a hidden view\'s key is not put in: shown again, it is', () => {
        const q = built();
        q.select = [{ view: 'M', column: 'WAREHOUSE' }, { view: 'M', column: 'SKU_ID' }];
        q.sources[0].off = true;
        repairQuery(q);
        assert.deepStrictEqual(q.select, [{ view: 'M', column: 'WAREHOUSE' }, { view: 'M', column: 'SKU_ID' }]);
        delete q.sources[0].off;
        repairQuery(q);
        assert.deepStrictEqual(q.select![0], { view: 'L', column: 'locationId' });
    });
    it('a pair shown by either of its columns is left alone; so is a report with no columns picked', () => {
        const q = built();
        q.select = [{ view: 'M', column: 'LOCATION' }, { view: 'A', column: 'itemId' }];
        repairQuery(q);
        assert.deepStrictEqual(q.select, [{ view: 'M', column: 'LOCATION' }, { view: 'A', column: 'itemId' }]);
        delete q.select;
        repairQuery(q);
        assert.strictEqual(q.select, undefined);
    });
});

describe('Query: a view taken out (removeView)', () => {
    it('the first view swapped for another result (the new one added, the old one removed): every join, column and name is the new one\'s', () => {
        const q = built();
        const before = said(q);
        addRun(q, 'L2', 'L', 'locationId');
        removeView(q, 'L');
        repairQuery(q);
        assert.deepStrictEqual(q.sources.map(s => [s.id, s.name, s.runOf ?? '']), [['L2', 'location', ''], ['M', 'Migration', ''], ['A', 'assignment', '']]);
        // The joins as they were built, L2 where L was (the file's function on its key too); no compare is left
        assert.deepStrictEqual(said(q), before.map(t => t.split('L.').join('L2.')));
        // (a function on a key is the join's text now, keyFormulasToText: under the new view's name, nothing dropped)
        assert.deepStrictEqual(q.joins.find(j => j.view === 'M')!.written, ['@location.locationId = @Migration.LOCATION | trim']);
        assert.deepStrictEqual(q.select, [{ view: 'L2', column: 'locationId' }, { view: 'L2', column: 'zone', chain: '@zone | upper' }, { view: 'M', column: 'SKU_ID' }]);
        // (a calculated column that names the view still reads: the run has the view's name)
        assert.strictEqual(q.calc![0].expr, 'location.zone');
        assert.strictEqual(q.sources[0].environment, 'SIT');
    });

    it('a later view swapped the same way: no pair is lost', () => {
        const q = built();
        addRun(q, 'A2', 'A', 'itemId');
        removeView(q, 'A');
        repairQuery(q);
        // (adding its second result made a compare, and a compare's views lead: the view is first now. Every pair that
        // matched the views is still there, turned round to fit the order, the new result where the old one was)
        assert.deepStrictEqual(q.sources.map(s => [s.id, s.name]), [['A2', 'assignment'], ['L', 'location'], ['M', 'Migration']]);
        assert.deepStrictEqual(said(q), ['L:left[A2.locationId=L.locationId]', 'M:left[L.locationId=M.LOCATION & A2.itemId=M.SKU_ID]']);
    });

    it('a compared column of the two results is left as the one that stays, shown', () => {
        const q = built();
        addRun(q, 'L2', 'L', 'locationId');
        q.select = [{ view: 'L', column: 'zone', group: 'zone' }, { view: 'L2', column: 'zone', group: 'zone' }, { view: 'L', column: 'aisle' }];
        removeView(q, 'L');
        assert.deepStrictEqual(q.select, [{ view: 'L2', column: 'zone' }, { view: 'L2', column: 'aisle' }]);
    });

    it('a run taken out: its view, and every join, stay as they were', () => {
        const q = built();
        const before = said(q);
        addRun(q, 'L2', 'L', 'locationId');
        removeView(q, 'L2');
        repairQuery(q);
        assert.deepStrictEqual(q.sources.map(s => s.id), ['L', 'M', 'A']);
        assert.deepStrictEqual(said(q), before);
    });

    it('a view with no runs: it goes with its join, the pairs that matched on it and its columns', () => {
        const q = built();
        removeView(q, 'M');
        repairQuery(q);
        assert.deepStrictEqual(q.sources.map(s => s.id), ['L', 'A']);
        assert.deepStrictEqual(said(q), ['A:left[L.locationId=A.locationId]']);
        assert.deepStrictEqual(q.select, [{ view: 'L', column: 'locationId' }, { view: 'L', column: 'zone', chain: '@zone | upper' }]);
    });
});
