// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Results' search box on the new engine (query-search.ts, a filter step by the "search" row test):
 * row for row the rows the held-rows search kept, which read each row through search-matcher.js
 * (the design system's rules) as below. Words, a column's value, OR, ranges, wildcards, blanks,
 * dates, numbers; in this thread and through a port, as in the web app's worker.
 *   npm run test:core
 */
import * as assert from 'assert';
import * as searchMatcherScript from '../../../webviews/shared/search-matcher.js';
import { sharedScript } from '../../../utils/shared-script';
import { QueryEngine } from '../../../services/engine/engine';
import { remoteEngineHost, serveEngine, type EnginePort } from '../../../services/engine/engine-host';
import { loadView, readPage, runPaged } from '../../../services/query/query-new-engine';
import { resultColumns } from '../reference/query-sql';
import type { QuerySpec } from '../../../services/query/query-types';
import { QUERY_ROW_TESTS, searchColumns, searchTest } from '../../../screens/query/query-search';

const { parseSearchExpression, matchesRow } = sharedScript<typeof searchMatcherScript>(searchMatcherScript, 'SearchMatcher');

type Row = Record<string, unknown>;

const rows: Row[] = Array.from({ length: 3000 }, (_, i) => ({
    sku: i % 17 === 0 ? null : `SKU-${String(i).padStart(4, '0')}`,
    status: ['ACTIVE', 'HOLD', 'active', '', 'Closed'][i % 5],
    qty: i % 11 === 0 ? null : (i * 7) % 250,
    price: i % 3 ? (i % 90) + 0.5 : i % 90,
    when: `2026-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 27) + 1).padStart(2, '0')}`,
    note: i % 9 === 0 ? 'Café crème' : i % 4 === 0 ? 'blue widget, large' : i % 7 === 0 ? 'bulk-upload /inventory/export' : 'red widget',
    uom: ['EA', 'CS', 'PL', 'A|B'][i % 4],
    code: i % 13 === 0 ? 'A|B' : i % 6 === 0 ? '1..5' : `C${i % 40}`,
    // (dates near today, for the relative ones)
    placed: new Date(Date.now() - (i % 40) * 86_400_000).toISOString().slice(0, 10),
    flag: i % 2 ? 'true' : 'false'
}));
const spec: QuerySpec = { views: [{ id: 'inv', name: 'Inventory', columns: ['sku', 'status', 'qty', 'price', 'when', 'note', 'uom', 'code', 'placed', 'flag'] }], joins: [], select: [] };
const SEARCHES = [
    'widget', 'red widget', 'blue, red', 'hold', '@status=ACTIVE', '@status=hold', '@qty>100', '@qty>=100 @qty<200', '@price=45.5',
    'SKU-00*', '@sku=SKU-01*', 'café', '@note=blue*', '@status=', '!@status=', '@when>2026-06-01', '@inventory.qty<10', '"large"', 'nothing-here-xyz', '42',
    // The design system's review: leaving out, words across - _ . /, contains, any-of, ranges in a value, blanks,
    // commas with column terms, a column twice, relative dates, yes/no, terms that filter nothing
    '-widget', 'widget -red', '-"red widget"', 'sku -', 'bulk up', 'inventory export', '"bulk upload"',
    '@note~blue', '@note!~blue', '@uom=EA|CS', '@uom!=EA|CS', '@code="A|B"', '@code="1..5"',
    '@qty=10..90', '@qty=..90', '@qty=10..', '@qty!=10..90', '@qty>9', '@status=..H',
    '@status=""', '@status!=""', '@status=hold, @qty>40', 'crème, @status=hold', '@qty>10 @qty<20',
    '@placed>7d', '@placed=today', '@placed=2w', '@flag=true', '@status', '@@', '@nothere=1', '@@widget', '-@@widget'
];

describe('Results\' search box on the new engine', () => {
    /** The held-rows search, as query.controller.ts read every row before (its loop, kept here as the reference). */
    function heldSearch(all: unknown[][], search: string): number[] {
        const terms = parseSearchExpression(search);
        const cols = searchColumns(resultColumns(spec), new Map([['inv', 'Inventory']]));
        const get = (r: Record<string, unknown>, id: string) => r[id];
        const out: number[] = [];
        all.forEach((row, i) => {
            const flat: Record<string, string> = {};
            for (let c = 0; c < cols.length; c++) flat[cols[c].id] = row[c] === null || row[c] === undefined ? '' : String(row[c]);
            if (matchesRow(terms, flat, cols, get)) out.push(i);
        });
        return out;
    }

    async function check(host: Parameters<typeof runPaged>[0]) {
        const everything = (await runPaged(host, spec))!;
        const all = await readPage(host, everything, 0, everything.total);
        const cols = searchColumns(resultColumns(spec), new Map([['inv', 'Inventory']]));
        const counts: string[] = [];
        for (const search of SEARCHES) {
            const want = heldSearch(all, search).map(i => all[i]);
            const found = (await runPaged(host, spec, null, undefined, { search, cols }))!;
            const got = await readPage(host, found, 0, found.total);
            assert.deepStrictEqual(got, want, `"${search}": ${got.length} rows, the held search ${want.length}`);
            counts.push(`${search}=${got.length}`);
        }
        // (the searches find something, most of them, so the comparison is not empty against empty)
        assert.ok(counts.filter(c => !c.endsWith('=0')).length >= SEARCHES.length - 5, counts.join(' '));
    }

    it('row for row the rows the held search kept, for every kind of search', async () => {
        const engine = new QueryEngine(undefined, QUERY_ROW_TESTS);
        loadView(engine, 'inv', spec.views[0].columns, rows);
        await check(engine);
    });

    it('the same through a port, as in the web app\'s worker; a search the engine has no test for is refused', async () => {
        const handlers: [((m: unknown) => void)[], ((m: unknown) => void)[]] = [[], []];
        const port = (me: 0 | 1): EnginePort => ({
            post: message => { const copy = JSON.parse(JSON.stringify(message)); setTimeout(() => handlers[1 - me].forEach(h => h(copy)), 0); },
            listen: handler => { handlers[me].push(handler); }
        });
        const engine = new QueryEngine(undefined, QUERY_ROW_TESTS);
        loadView(engine, 'inv', spec.views[0].columns, rows);
        serveEngine(port(1), engine);
        await check(remoteEngineHost(port(0)));
        const bare = new QueryEngine();
        loadView(bare, 'inv', spec.views[0].columns, rows);
        await assert.rejects(runPaged(bare, spec, null, undefined, { search: 'x', cols: [] }), /no row test "search"/);
    });
    // #30: the engine holds a real null (asColumnValue). null stays apart from '': `@col=null` finds it, `blank` too,
    // `""` stays exact (nothing there: null or empty). The engine has no "no such key", so `missing` is null there
    describe('blank, null and missing (#30)', () => {
        const cols = searchColumns([{ view: 'a', column: 'sku' }, { view: 'a', column: 'note' }], new Map([['a', 'BL']]));
        const all = [['A', 'fragile'], ['B', ''], ['C', null], ['D', '   '], ['E', 'null'], ['F', 0], ['G', 'N/A'], ['H', '-']];
        const found = (search: string) => all.filter(searchTest({ search, cols })).map(r => r[0]).join('');

        it('@col=null finds the null cells, not empty text, nor the text null', () => {
            assert.strictEqual(found('@note=null'), 'C');
            assert.strictEqual(found('@note!=null'), 'ABDEFGH');
        });
        it('@col=blank finds null, empty and only-spaces; "" stays exact', () => {
            assert.strictEqual(found('@note=blank'), 'BCD');
            assert.strictEqual(found('@note=""'), 'BC');
            assert.strictEqual(found('@note=blank @note!=""'), 'D');
            assert.strictEqual(found('@note!=blank'), 'AEFGH');
        });
        it('missing: the engine cannot tell no such key from null, so it finds the null cells', () => {
            assert.strictEqual(found('@note=missing'), 'C');
            assert.strictEqual(found('@note!=missing'), 'ABDEFGH');
        });
        it('quoted, the text; a plain word is never found in a null cell', () => {
            assert.strictEqual(found('@note="null"'), 'E');
            assert.strictEqual(found('null'), 'E');
        });
        it('through the engine: Results\' search on a view with null cells', async () => {
            const engine = new QueryEngine(undefined, QUERY_ROW_TESTS);
            const nulls: QuerySpec = { views: [{ id: 'a', name: 'Notes', columns: ['sku', 'note'] }], joins: [], select: [] };
            loadView(engine, 'a', ['sku', 'note'], all.map(([sku, note]) => ({ sku, note })));
            const searchCols = searchColumns(resultColumns(nulls), new Map([['a', 'Notes']]));
            const run = async (search: string) => {
                const r = (await runPaged(engine, nulls, null, undefined, { search, cols: searchCols }))!;
                return (await readPage(engine, r, 0, r.total)).map(row => row[0]).join('');
            };
            assert.strictEqual(await run('@note=null'), 'C');
            assert.strictEqual(await run('@note=blank'), 'BCD');
            assert.strictEqual(await run('@note=""'), 'BC');
            assert.strictEqual(await run('@note=missing'), 'C');
        });
    });

    // #34: a compared column is drawn as a group, its name over BL and C1. The search knows the heading (every
    // cell under it); one side is @BL.column, as it always was
    it('a compared column answers to its heading, whatever each view calls its column; one side is @BL.column', () => {
        const letters = new Map([['a', 'BL'], ['b', 'C1']]);
        const cols = searchColumns([
            { view: 'a', column: 'sku' },
            { view: 'a', column: 'onHand', group: 'quantity' }, { view: 'b', column: 'qty_on_hand', group: 'quantity' },
            { view: '', column: 'total 1', group: 'total' }, { view: '', column: 'total 2', group: 'total' }
        ], letters);
        const all = [['A', 5, 5, 1, 1], ['B', 50, 7, 2, 9], ['C', 8, 60, 3, 3], ['D', 70, 80, 9, 4]];
        const found = (search: string) => all.filter(searchTest({ search, cols })).map(r => r[0]).join('');
        assert.strictEqual(found('@quantity>40'), 'BCD');
        assert.strictEqual(found('@total=9'), 'BD');
        assert.strictEqual(found('@BL.onHand>40'), 'BD');
        assert.strictEqual(found('@C1.qty_on_hand>40 @BL.onHand<10'), 'C');
        // (the heading and a place after a dot is Validate's form, not Compare's)
        assert.strictEqual(found('@quantity.BL>40'), '');
        // (as before: a column's own name, and its view's alias with it)
        assert.strictEqual(found('@onHand>40'), 'BD');
        assert.strictEqual(found('@C1.qty_on_hand>40'), 'CD');
    });
});

describe("Results' search and the columns it does not show (#14: a compare's hidden result)", () => {
    // BL and C1, the same two columns each; C1 is hidden on Results
    const columns = [{ view: 'bl', column: 'sku' }, { view: 'bl', column: 'note' }, { view: 'c1', column: 'sku' }, { view: 'c1', column: 'note' }];
    const letters = new Map([['bl', 'BL'], ['c1', 'C1']]);
    const cols = searchColumns(columns, letters, i => i >= 2);
    const row = ['A-1', 'red widget', 'A-1', 'blue widget'];
    const finds = (search: string, given = cols) => searchTest({ search, cols: given })(row);

    it('marks only the hidden columns', () => {
        assert.deepStrictEqual(cols.map(c => !!c.hidden), [false, false, true, true]);
        assert.ok(searchColumns(columns, letters).every(c => !c.hidden), 'none hidden when nothing is said');
    });
    it('a plain word looks only in the columns shown', () => {
        assert.strictEqual(finds('red'), true);
        assert.strictEqual(finds('blue'), false, 'blue is only in C1, which is hidden');
        assert.strictEqual(finds('blue', searchColumns(columns, letters)), true, 'found when C1 is shown');
    });
    it('@@word reads as the plain word here (@@ is the Hub\'s alone, James 2026-11-23)', () => {
        assert.strictEqual(finds('@@blue'), false);
        assert.strictEqual(finds('@@red'), true);
    });
    it('@name still reaches a hidden column', () => {
        assert.strictEqual(finds('@C1.note=blue*'), true);
        assert.strictEqual(finds('@note=blue*'), true);
    });
});
