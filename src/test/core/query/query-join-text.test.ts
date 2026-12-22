// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A join, written (James, 2026-12-17: "join: 'PREFIX-' @m.SKU_ID=@b.ItemId"; "@m.skuId | trim = @b.ItemId"; "join on
 * SKU and location equals GTP"). Read line by line into keys and conditions, run by the engine, and worked out on
 * sample rows for the Edit join window. What is not built yet (a line starting with "or"; a sign other than =
 * between two views) is refused in words.
 *   npm run test:core
 */
import * as assert from 'assert';
import { repairQuery, type SavedQuery } from '../../../services/query/query-store';
import { QueryEngine } from '../../../services/engine/engine';
import { buildQuery, loadView, resultRows } from '../../../services/query/query-new-engine';
import { isWrittenJoin, joinFirst, joinPreview, joinTextPairs, JoinTextError, pairsAsText, readJoinText } from '../../../services/query/query-join-text';
import type { QuerySpec } from '../../../services/query/query-types';
import { lookupNamesUsed } from '../../../services/query/query-columns';

const VIEWS = [{ id: 'vI', name: 'Inventory', columns: ['sku', 'site'] }, { id: 'vA', name: 'LIA', columns: ['item', 'type', 'loc'] }];
const INV = [{ sku: 'A1', site: 'North' }, { sku: 'B2', site: 'North' }, { sku: ' C3 ', site: 'South' }, { sku: 'D4', site: 'North' }];
// A1 has a GTP and a BULK assignment; B2 only BULK; C3 only gtp (small letters); D4 none
const LIA = [{ item: 'X-A1', type: 'GTP', loc: 'G-01' }, { item: 'X-A1', type: 'BULK', loc: 'B-01' }, { item: 'X-B2', type: 'BULK', loc: 'B-02' }, { item: 'X-C3', type: 'gtp', loc: 'G-03' }];
const read = (...lines: string[]) => readJoinText(lines, VIEWS, 'vA');
const refuses = (lines: string[], line: number, words: RegExp) => assert.throws(() => read(...lines), (e: unknown) => e instanceof JoinTextError && e.line === line && words.test(e.message));

describe('Query: a join, written', () => {
    async function rows(kind: 'left' | 'inner', written: string[]): Promise<string[]> {
        const engine = new QueryEngine();
        loadView(engine, 'vI', ['sku', 'site'], INV);
        loadView(engine, 'vA', ['item', 'type', 'loc'], LIA);
        const spec: QuerySpec = {
            views: VIEWS,
            joins: [{ view: 'vA', kind, on: joinTextPairs(read(...written)), written }],
            select: [{ view: 'vI', column: 'sku' }, { view: 'vA', column: 'loc' }]
        };
        const { query, layout } = buildQuery(spec);
        const out = await engine.run(query);
        assert.ok('result' in out, JSON.stringify(out));
        return resultRows(engine.read(out.result, 0, 999).rows, layout).rows.map(r => `${String(r[0] ?? '').trim()}>${r[1] ?? ''}`).sort();
    }
    const said = (r: string[]) => r;

    it('reads a key with a formula on one side, and a condition, as James wrote them', () => {
        const r = read("@Inventory.sku | join:'X-' @ = @LIA.item", 'and @LIA.type = GTP');
        assert.deepStrictEqual(r.lines.map(l => l.shape), ['pair', 'right']);
        assert.strictEqual(r.lines[0].tests[0].left.plain, undefined);
        assert.deepStrictEqual(r.lines[0].tests[0].right.plain, { view: 'vA', column: 'item' });
        assert.strictEqual(isWrittenJoin(r), true);
        assert.deepStrictEqual(joinTextPairs(r), [{ left: { parts: [{ view: 'vI', column: 'sku' }] }, right: { parts: [{ view: 'vA', column: 'item' }] } }]);
    });

    it('a key reads either way round, with or without spaces at the sign', () => {
        const r = read('@LIA.item=@Inventory.sku');
        assert.deepStrictEqual(r.lines[0].tests[0].left.plain, { view: 'vI', column: 'sku' });
        assert.strictEqual(isWrittenJoin(r), false);
    });

    it('plain pairs are written as text, and read back the same', () => {
        const text = pairsAsText([{ left: { view: VIEWS[0], column: 'sku' }, right: { view: VIEWS[1], column: 'item' } }]);
        assert.deepStrictEqual(text, ['@Inventory.sku = @LIA.item']);
        assert.strictEqual(isWrittenJoin(read(...text)), false);
    });

    it('a function on the key: the text in front, and the spaces trimmed', async () => {
        assert.deepStrictEqual(said(await rows('inner', ["@Inventory.sku | join:'X-' @ = @LIA.item"])), ['A1>B-01', 'A1>G-01', 'B2>B-02']);
        assert.deepStrictEqual(said(await rows('inner', ["@Inventory.sku | trim | join:'X-' @ = @LIA.item"])), ['A1>B-01', 'A1>G-01', 'B2>B-02', 'C3>G-03']);
    });

    it('a condition limits what matches: a LEFT JOIN keeps the rows that find none', async () => {
        const written = ["@Inventory.sku | trim | join:'X-' @ = @LIA.item", 'and @LIA.type = GTP'];
        assert.deepStrictEqual(said(await rows('left', written)), ['A1>G-01', 'B2>', 'C3>G-03', 'D4>']);
        assert.deepStrictEqual(said(await rows('inner', written)), ['A1>G-01', 'C3>G-03']);
    });

    it('"or" inside a line, on one view; other signs; a condition on the earlier view', async () => {
        const key = "@Inventory.sku | trim | join:'X-' @ = @LIA.item";
        assert.deepStrictEqual(said(await rows('inner', [key, 'and @LIA.type == GTP or @LIA.loc ~ b-02'])), ['A1>G-01', 'B2>B-02']);
        assert.deepStrictEqual(said(await rows('inner', [key, 'and @LIA.type != GTP'])), ['A1>B-01', 'B2>B-02']);
        assert.deepStrictEqual(said(await rows('left', [key, 'and @Inventory.site = South'])), ['A1>', 'B2>', 'C3>G-03', 'D4>']);
    });

    it('says what does not read, with its line', () => {
        // (join always writes @ for the value so far: Argot's own rule, said in its own words)
        refuses(['@Inventory.sku = @LIA.item', 'and @LIA.kind = GTP'], 1, /kind/);
        refuses(['@Inventory.sku = @LIA.item', 'and @LIA.type'], 1, /sign/);
        refuses(['@Inventory.sku = @LIA.item', 'and GTP = BULK'], 1, /names no column/);
        refuses(['@LIA.type = GTP'], -1, /needs one line that matches a column of each view/);
    });

    it('refuses what is not built yet, in words', () => {
        refuses(['@Inventory.sku = @LIA.item', 'or @LIA.loc ~ G'], 1, /starts with "or"/);
        refuses(['@Inventory.sku = @LIA.item', 'and @Inventory.site != @LIA.loc'], 1, /Only = can match two views/);
        refuses(['@Inventory.sku = @LIA.item', 'and @Inventory.site = North or @LIA.type = GTP'], 1, /keep each "or" line to one view/);
    });

    it('the sample: each row tried, with the rows that joined and the ones a line left out', () => {
        const p = joinPreview(read("@Inventory.sku | trim | join:'X-' @ = @LIA.item", 'and @LIA.type = GTP'), v => (v === 'vI' ? INV : LIA));
        assert.deepStrictEqual(p.heads.map(h => `${h.word} ${h.left} ${h.op} ${h.right}`.trim()), ["@Inventory.sku | trim | join:'X-' @ = @LIA.item", 'and @LIA.type = GTP']);
        assert.deepStrictEqual(p.rows.map(r => `${r.cells[0].left}:${r.status}${r.fails ? ` line ${r.fails.join()}` : ''}`), ['X-A1:joined', 'X-A1:out line 2', 'X-B2:out line 2', 'X-C3:joined', 'X-D4:none']);
        assert.deepStrictEqual(p.counts, { tried: 4, matched: 2, joined: 2, out: 2, none: 2 });
        assert.deepStrictEqual(p.rows[1].cells[1], { left: 'BULK', right: 'GTP', pass: false });
        assert.deepStrictEqual(p.rows[4].cells, [{ left: 'X-D4', right: null, pass: false }, { left: null, right: null, pass: null }]);
    });

    it('the sample searched: rows of either view with the text', () => {
        const p = joinPreview(read("@Inventory.sku | trim | join:'X-' @ = @LIA.item"), v => (v === 'vI' ? INV : LIA), { find: 'g-03' });
        assert.deepStrictEqual(p.rows.map(r => `${r.cells[0].left}:${r.status}`), ['X-C3:joined']);
        // (found in a column the join doesn't show: which one is said)
        assert.ok(p.rows[0].found && /g-03/i.test(p.rows[0].found.value) && p.rows[0].found.column !== 'item');
    });

    it('a key saved with a formula of its own becomes the join\'s text when the query is opened, and leaves the pair; a compare\'s key keeps its own', () => {
        const source = (id: string, name: string) => ({ id, name, endpointId: '', endpointName: name, view: '', executionId: '', isBatch: false, environment: '', executedAt: '' });
        const pair = () => [{ left: { parts: [{ view: 'a', column: 'sku', chain: '@sku | trim' }] }, right: { parts: [{ view: 'b', column: 'item code' }] } }];
        const query = { id: 'q', name: 'q', reached: 2, createdAt: '', updatedAt: '', sources: [source('a', 'Stock'), source('b', 'LIA')], joins: [{ view: 'b', kind: 'left', on: pair() }] } as unknown as SavedQuery;
        repairQuery(query);
        assert.deepStrictEqual(query.joins[0].written, ['@Stock.sku | trim = @"LIA.item code"']);
        assert.deepStrictEqual(query.joins[0].on, [{ left: { parts: [{ view: 'a', column: 'sku' }] }, right: { parts: [{ view: 'b', column: 'item code' }] } }]);
        // (and it reads)
        const read = readJoinText(query.joins[0].written!, [{ id: 'a', name: 'Stock', columns: ['sku'] }, { id: 'b', name: 'LIA', columns: ['item code'] }], 'b');
        assert.strictEqual(read.lines[0].shape, 'pair');
        const compare = { ...query, joins: [{ view: 'b', kind: 'compare', on: pair() }] } as unknown as SavedQuery;
        repairQuery(compare);
        assert.strictEqual(compare.joins[0].written, undefined);
        assert.strictEqual(compare.joins[0].on[0].left.parts[0].chain, '@sku | trim');
    });

    it('a side that starts with join is its pieces put together, from the first column it names', () => {
        assert.strictEqual(joinFirst("join: 'ACAU' @akennelB.sku"), "@akennelB.sku | join:'ACAU' @");
        assert.strictEqual(joinFirst("|join: 'A|B' @\"Stock.item code\" '-x' | lower"), "@\"Stock.item code\" | join:'A|B' @ '-x' | lower");
        // (Argot's own form, and a join with no column, are left as typed)
        assert.strictEqual(joinFirst("@a.sku | join:'X-' @"), "@a.sku | join:'X-' @");
        assert.strictEqual(joinFirst("join:'A' 'B'"), "join:'A' 'B'");
        const views = [{ id: 'b', name: 'akennelB', columns: ['sku'] }, { id: 'a', name: 'akennelA', columns: ['sku'] }];
        const read = readJoinText(["|join: 'ACAU' @akennelB.sku = @akennelA.sku | lower"], views, 'a');
        assert.deepStrictEqual([read.lines[0].shape, read.lines[0].tests[0].left.first, read.lines[0].tests[0].left.text], ['pair', { view: 'b', column: 'sku' }, "|join: 'ACAU' @akennelB.sku"]);
    });

    it('the lookup tables a query names include the ones written in a join (they are loaded to run it)', () => {
        const view = (id: string, name: string, columns: string[]) => ({ id, name, columns });
        const spec = { views: [view('a', 'Stock', ['sku']), view('b', 'LIA', ['item'])], select: [],
            joins: [{ view: 'b', kind: 'left', on: [{ left: { parts: [{ view: 'a', column: 'sku' }] }, right: { parts: [{ view: 'b', column: 'item' }] } }], written: ['@Stock.sku = @LIA.item | lookup:Codes item sku'] }] } as unknown as QuerySpec;
        assert.deepStrictEqual(lookupNamesUsed(spec), ['Codes']);
    });
});
