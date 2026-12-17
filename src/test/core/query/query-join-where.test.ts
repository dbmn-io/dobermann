// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A join that asks for a value ("and only where": James, 2026-12-17, "join on SKU and location equals GTP. So one of
 * the sides is just a value, not a join to the table"). Only rows whose column has the value can match; it limits
 * what matches and is not a filter on the result, so a LEFT JOIN keeps the rows that find no match. The value is
 * plain text (capitals don't count) with no signs of its own; the column takes functions, as a key's does. A line on
 * an earlier view works the same way. The join's own figures (rows that match) follow it. Saved, repaired and taken over with the query.
 *   npm run test:core
 */
import * as assert from 'assert';
import { QueryEngine } from '../../../services/engine/engine';
import { buildQuery, loadView, resultRows } from '../../../services/query/query-new-engine';
import { removeView, repairQuery, type SavedQuery } from '../../../services/query/query-store';
import type { QuerySpec, QueryWhere } from '../../../services/query/query-types';

const key = (view: string, column: string) => ({ parts: [{ view, column }] });

describe('Query: a join that asks for a value ("and only where")', () => {
    function engineWith(): QueryEngine {
        const engine = new QueryEngine();
        loadView(engine, 'vI', ['sku', 'site'], [{ sku: 'A1', site: 'North' }, { sku: 'B2', site: 'North' }, { sku: 'C3', site: 'South' }, { sku: 'D4', site: 'North' }]);
        // A1 has a GTP and a BULK assignment; B2 only BULK; C3 only gtp (small letters); D4 none
        loadView(engine, 'vA', ['item', 'type', 'loc'], [
            { item: 'A1', type: 'GTP', loc: 'G-01' }, { item: 'A1', type: 'BULK', loc: 'B-01' }, { item: 'B2', type: 'BULK', loc: 'B-02' }, { item: 'C3', type: 'gtp', loc: 'G-03' }
        ]);
        return engine;
    }
    const spec = (kind: 'left' | 'inner', where?: QueryWhere[]): QuerySpec => ({
        views: [{ id: 'vI', name: 'Inventory', columns: ['sku', 'site'] }, { id: 'vA', name: 'LIA', columns: ['item', 'type', 'loc'] }],
        joins: [{ view: 'vA', kind, on: [{ left: key('vI', 'sku'), right: key('vA', 'item') }], ...(where ? { where } : {}) }],
        select: [{ view: 'vI', column: 'sku' }, { view: 'vA', column: 'loc' }]
    });
    async function rows(s: QuerySpec): Promise<string[]> {
        const engine = engineWith();
        const { query, layout } = buildQuery(s);
        const out = await engine.run(query);
        assert.ok('result' in out, JSON.stringify(out));
        return resultRows(engine.read(out.result, 0, 999).rows, layout).rows.map(r => r.map(v => v ?? '').join(':')).sort();
    }

    it('with no value line: every assignment matches', async () => {
        assert.deepStrictEqual(await rows(spec('left')), ['A1:B-01', 'A1:G-01', 'B2:B-02', 'C3:G-03', 'D4:']);
    });

    it('type = GTP on the joining view: only GTP assignments match, capitals not counting; a LEFT JOIN keeps the rows with no match', async () => {
        assert.deepStrictEqual(await rows(spec('left', [{ view: 'vA', column: 'type', value: 'GTP' }])), ['A1:G-01', 'B2:', 'C3:G-03', 'D4:']);
        // an inner join: the rows that find one, no more
        assert.deepStrictEqual(await rows(spec('inner', [{ view: 'vA', column: 'type', value: 'gtp' }])), ['A1:G-01', 'C3:G-03']);
    });

    it('the value is plain text, with no signs of its own; anything more is the column\'s functions', async () => {
        // (| and ! are characters of the value, not "any of" and "not")
        assert.deepStrictEqual(await rows(spec('inner', [{ view: 'vA', column: 'type', value: 'GTP|BULK' }])), []);
        assert.deepStrictEqual(await rows(spec('inner', [{ view: 'vA', column: 'type', value: '!GTP' }])), []);
        // the first two letters of type are BU: the column's formula, then the value
        assert.deepStrictEqual(await rows(spec('inner', [{ view: 'vA', column: 'type', value: 'bu', chain: '@type | first:2' }])), ['A1:B-01', 'B2:B-02']);
    });

    it('a line on the earlier view: only its rows with the value look for a match; two lines, both must hold', async () => {
        assert.deepStrictEqual(await rows(spec('left', [{ view: 'vI', column: 'site', value: 'North' }])), ['A1:B-01', 'A1:G-01', 'B2:B-02', 'C3:', 'D4:']);
        assert.deepStrictEqual(await rows(spec('left', [{ view: 'vI', column: 'site', value: 'North' }, { view: 'vA', column: 'type', value: 'GTP' }])), ['A1:G-01', 'B2:', 'C3:', 'D4:']);
    });

    it('a line half-written (no column, or no value) asks nothing yet', async () => {
        const all = await rows(spec('left'));
        assert.deepStrictEqual(await rows(spec('left', [{ view: 'vA', column: '', value: 'GTP' }])), all);
        assert.deepStrictEqual(await rows(spec('left', [{ view: 'vA', column: 'type', value: '  ' }])), all);
    });

    it('the join\'s own figures follow the value: rows that find a match, and the joining view\'s records used', async () => {
        const engine = engineWith();
        const out = await engine.run(buildQuery(spec('left', [{ view: 'vA', column: 'type', value: 'GTP' }])).query);
        assert.ok('result' in out);
        const stats = await engine.stats(out.result, 'join1') as unknown as { leftRows: number; leftMatched: number; rightMatched: number };
        assert.deepStrictEqual([stats.leftRows, stats.leftMatched, stats.rightMatched], [4, 2, 2]);
    });

    it('saved with the query: kept as it opens, dropped with a view no longer there, and a view\'s next run takes its lines', () => {
        const src = (id: string, more: Record<string, unknown> = {}) => ({ id, name: id, endpointId: 'e', endpointName: id, view: 'V', executionId: `x${id}`, isBatch: true, environment: 'DEV', executedAt: '', ...more });
        const q = { id: 'q', name: 'q', createdAt: '', updatedAt: '', sources: [src('vI'), src('vA')],
            joins: [{ view: 'vA', kind: 'left', on: [{ left: key('vI', 'sku'), right: key('vA', 'item') }], where: [{ view: 'vA', column: 'type', value: 'GTP' }, { view: 'vGone', column: 'x', value: '1' }] }] } as unknown as SavedQuery;
        repairQuery(q);
        assert.deepStrictEqual(q.joins[0].where, [{ view: 'vA', column: 'type', value: 'GTP' }]);
        // the earlier view swapped for another result of its endpoint: a line on it is the new one's
        q.joins[0].where!.push({ view: 'vI', column: 'site', value: 'North' });
        q.sources.push(src('vI2', { runOf: 'vI', run: 'C1' }) as never);
        q.joins.push({ view: 'vI2', kind: 'compare', on: [{ left: key('vI', 'sku'), right: key('vI2', 'sku') }] });
        repairQuery(q);
        removeView(q, 'vI');
        repairQuery(q);
        assert.deepStrictEqual(q.joins.find(j => j.view === 'vA')!.where, [{ view: 'vA', column: 'type', value: 'GTP' }, { view: 'vI2', column: 'site', value: 'North' }]);
    });
});
