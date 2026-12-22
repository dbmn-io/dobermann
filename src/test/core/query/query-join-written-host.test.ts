// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Query: a join written in Advanced, through the host (James, 2026-12-17: "we can edit the join and do all sorts of
 * things"). The page sends the join's lines; the host reads them before saving anything, keeps a join the dropdowns
 * can make as the dropdowns make it, says each line back for the Join step to draw, and works the window's sample out.
 */
import * as assert from 'assert';
import { QueryController } from '../../../screens/query/query.controller';
import { ScreenSession } from '../../../screens/screen-session';
import { keyFormulasToText, type SavedQuery } from '../../../services/query/query-store';

type Msg = { type: string } & Record<string, unknown>;
function memory() {
    const data = new Map<string, unknown>();
    return { get: <T>(k: string) => data.get(k) as T | undefined, update: async (k: string, v: unknown) => { data.set(k, v); } };
}
const FILES: Record<string, { columns: string[]; rows: Record<string, unknown>[] }> = {
    'stock.csv': { columns: ['sku', 'qty'], rows: [{ sku: 'A1', qty: 4 }, { sku: 'B2', qty: 1 }, { sku: 'C3', qty: 7 }] },
    'lia.csv': { columns: ['item', 'type', 'loc'], rows: [{ item: 'X-A1', type: 'GTP', loc: 'G-01' }, { item: 'X-A1', type: 'BULK', loc: 'B-17' }, { item: 'X-B2', type: 'BULK', loc: 'B-03' }] }
};
const file = (id: string, name: string, of: string) => ({ id, name, endpointId: '', endpointName: of, view: '', executionId: '', isBatch: false, environment: '', executedAt: '', file: { name: of } });
const QUERY = () => ({
    id: 'qry-w', name: 'Pick face', reached: 2, createdAt: '2026-12-16T00:00:00Z', updatedAt: '2026-12-16T00:00:00Z',
    sources: [file('vS', 'Stock', 'stock.csv'), file('vL', 'LIA', 'lia.csv')],
    joins: [{ view: 'vL', kind: 'left', on: [{ left: { parts: [{ view: 'vS', column: 'sku' }] }, right: { parts: [{ view: 'vL', column: 'item' }] } }] }]
}) as unknown as SavedQuery;

/** A lookup table: an item's code in LIA for each sku's (C3 is not in it). */
const CODES = { id: 't1', name: 'Codes', updatedAt: '2026-12-17T00:00:00Z', columns: [{ id: 'c1', name: 'item' }, { id: 'c2', name: 'sku' }], rows: [{ c1: 'X-A1', c2: 'A1' }, { c1: 'X-B2', c2: 'B2' }] };
function PORTS(state: ReturnType<typeof memory>, warned: string[] = []) {
    return {
        lookups: { list: async () => [{ id: CODES.id, name: CODES.name, columns: CODES.columns, rows: CODES.rows.length, updatedAt: CODES.updatedAt }], get: async () => CODES, onChange: () => () => { /* */ } },
        metadata: { getUnifiedExecutionHistory: async () => [], getExecution: async () => null, getBatchExecution: async () => null, getExecutionsByEndpoint: async () => [] },
        environments: { getEnvironment: async () => undefined, getEnvironments: async () => [], listEnvironments: async () => [] },
        endpoints: { getEndpoint: async () => undefined, updateEndpoint: async () => undefined },
        state, toast: { info() { /* */ }, warn(t: string) { warned.push(t); }, error() { /* */ } }, logger: { log() { /* */ }, error() { /* */ } },
        host: { close() { /* */ }, openConsole: async () => { /* */ } },
        queryFiles: { read: async (_q: string, source: string) => FILES[source === 'vS' ? 'stock.csv' : 'lia.csv'], save: async () => { /* */ }, remove: async () => { /* */ } }
        };
}

async function open() {
    const state = memory();
    await state.update('queries', [QUERY()]);
    const seen: Msg[] = [], warned: string[] = [];
    const session = new ScreenSession({ post: (m: Msg) => { seen.push(m); } } as never, { openExternal() { /* */ } } as never);
    const ports = PORTS(state, warned);
    const controller = new QueryController(session, ports as never, { queryId: 'qry-w' });
    await controller.handleMessage({ type: 'query.ready' } as never);
    const last = (type: string) => [...seen].reverse().find(m => m.type === type);
    const saved = () => (state.get<SavedQuery[]>('queries') ?? [])[0];
    const join = () => (last('query.state') as Msg & { joins: Record<string, unknown>[] }).joins[0];
    return { controller, seen, warned, last, saved, join };
}
const WRITTEN = ["@Stock.sku | join:'X-' @ = @LIA.item", 'and @LIA.type = GTP'];

describe('Query: a join written in Advanced (the host)', function () {
    this.timeout(20000);

    it('a plain join says its text, for Advanced to open with', async () => {
        const { controller, join } = await open();
        assert.deepStrictEqual(join().text, ['@Stock.sku = @LIA.item']);
        assert.strictEqual(join().written, undefined);
        controller.dispose();
    });

    it('a query saved with steps on a join key (0.5.0): once they are a formula, they are the join\'s text; nothing is dropped', async () => {
        const state = memory();
        const q = QUERY();
        (q.joins[0].on[0].right as unknown as { fns: unknown[] }).fns = [{ fn: 'trim' }];
        await state.update('queries', [q]);
        const seen: Msg[] = [];
        const session = new ScreenSession({ post: (m: Msg) => { seen.push(m); } } as never, { openExternal() { /* */ } } as never);
        const controller = new QueryController(session, PORTS(state) as never, { queryId: 'qry-w' });
        await controller.handleMessage({ type: 'query.ready' } as never);
        const saved = (state.get<SavedQuery[]>('queries') ?? [])[0];
        assert.deepStrictEqual(saved.joins[0].written, ['@Stock.sku = @LIA.item | trim']);
        assert.deepStrictEqual(saved.joins[0].on[0].right, { parts: [{ view: 'vL', column: 'item' }] });
        const join = ([...seen].reverse().find(m => m.type === 'query.state') as Msg & { joins: { written: { right: { text: string } }[] }[] }).joins[0];
        assert.strictEqual(join.written[0].right.text, '@item | trim');
        controller.dispose();
    });

    it('a key formula that does not start from its own column stays on its key: the text could not say it, and nothing is dropped', () => {
        const q = QUERY();
        q.joins[0].on[0].right.chain = "'X-' | join:@item";
        assert.strictEqual(keyFormulasToText(q), false);
        assert.strictEqual(q.joins[0].written, undefined);
        assert.strictEqual(q.joins[0].on[0].right.chain, "'X-' | join:@item");
    });

    it('written: saved as typed with its keys\' plain columns, and each line said back under its views', async () => {
        const { controller, saved, join, warned } = await open();
        await controller.handleMessage({ type: 'query.setJoin', view: 'vL', kind: 'left', written: WRITTEN } as never);
        assert.deepStrictEqual(warned, []);
        assert.deepStrictEqual(saved().joins[0].written, WRITTEN);
        assert.deepStrictEqual(saved().joins[0].on.map(p => [p.left.parts[0].column, p.right.parts[0].column]), [['sku', 'item']]);
        const lines = join().written as { shape: string; view: string; text: string; left?: { view: string; column: string; text: string }; right?: { column: string } }[];
        assert.deepStrictEqual(lines.map(l => l.shape), ['pair', 'right']);
        // (a side with a function is shown as written, its view's name left off; a plain side is its column)
        assert.deepStrictEqual([lines[0].left?.view, lines[0].left?.column, lines[0].left?.text, lines[0].right?.column], ['vS', '', "@sku | join:'X-' @", 'item']);
        assert.deepStrictEqual([lines[1].view, lines[1].text], ['vL', '@type = GTP']);
        assert.strictEqual(join().problem, undefined);
        controller.dispose();
    });

    it('lines that are only pairs of columns are saved as pairs, not as text', async () => {
        const { controller, saved } = await open();
        await controller.handleMessage({ type: 'query.setJoin', view: 'vL', kind: 'left', written: WRITTEN } as never);
        await controller.handleMessage({ type: 'query.setJoin', view: 'vL', kind: 'inner', written: ['@Stock.sku = @LIA.loc'] } as never);
        assert.strictEqual(saved().joins[0].written, undefined);
        assert.strictEqual(saved().joins[0].kind, 'inner');
        assert.deepStrictEqual(saved().joins[0].on.map(p => [p.left.parts[0].column, p.right.parts[0].column]), [['sku', 'loc']]);
        controller.dispose();
    });

    it('text that doesn\'t read is never saved: the join stays, and why is said', async () => {
        const { controller, saved, warned } = await open();
        await controller.handleMessage({ type: 'query.setJoin', view: 'vL', kind: 'left', written: ['@Stock.sku = @LIA.nope'] } as never);
        assert.strictEqual(warned.length, 1);
        assert.strictEqual(saved().joins[0].written, undefined);
        assert.strictEqual(saved().joins[0].on[0].right.parts[0].column, 'item');
        controller.dispose();
    });

    it('Compare is refused on a written join', async () => {
        const { controller, saved, warned } = await open();
        await controller.handleMessage({ type: 'query.setJoin', view: 'vL', kind: 'left', written: WRITTEN } as never);
        await controller.handleMessage({ type: 'query.setJoin', view: 'vL', kind: 'compare' } as never);
        assert.match(warned[0], /Compare matches on keys only/);
        assert.strictEqual(saved().joins[0].kind, 'left');
        controller.dispose();
    });

    it('the Join step\'s dropdown and × on a written join: that side repicked, that line taken out', async () => {
        const { controller, saved } = await open();
        await controller.handleMessage({ type: 'query.setJoin', view: 'vL', kind: 'left', written: WRITTEN } as never);
        await controller.handleMessage({ type: 'query.joinSide', view: 'vL', line: 0, side: 'right', column: 'loc' } as never);
        assert.deepStrictEqual(saved().joins[0].written, ["@Stock.sku | join:'X-' @ = @LIA.loc", 'and @LIA.type = GTP']);
        await controller.handleMessage({ type: 'query.joinLineOut', view: 'vL', line: 1 } as never);
        assert.deepStrictEqual(saved().joins[0].written, ["@Stock.sku | join:'X-' @ = @LIA.loc"]);
        controller.dispose();
    });

    it('the window\'s sample: each row of the first view with what it meets, and a mistake said with its line', async () => {
        const { controller, last, saved } = await open();
        await controller.handleMessage({ type: 'query.joinPreview', seq: 1, view: 'vL', lines: WRITTEN, find: '', functions: true } as never);
        const got = last('query.joinPreview') as Msg & { preview: { rows: { status: string }[]; counts: Record<string, number>; baseName: string; joiningName: string }; written: boolean; functions: unknown[] };
        assert.strictEqual(got.written, true);
        assert.deepStrictEqual([got.preview.baseName, got.preview.joiningName], ['Stock', 'LIA']);
        // A1: its GTP row joins, its BULK row is left out; B2: only BULK, left out; C3: no row of LIA
        assert.deepStrictEqual(got.preview.rows.map(r => r.status), ['joined', 'out', 'out', 'none']);
        assert.ok(got.functions.length > 5);
        // (nothing is saved by looking)
        assert.strictEqual(saved().joins[0].written, undefined);
        // The search is the app's one search: @ a column of either view (its own name, or with its view's), a space and
        const found = async (find: string) => {
            await controller.handleMessage({ type: 'query.joinPreview', seq: 9, view: 'vL', lines: ['@Stock.sku | join:\'X-\' @ = @LIA.item'], find } as never);
            return (last('query.joinPreview') as Msg & { preview: { rows: { cells: { left: string }[] }[] } }).preview.rows.map(r => r.cells[0].left);
        };
        assert.deepStrictEqual(await found('@type=bulk'), ['X-A1', 'X-A1', 'X-B2']);
        assert.deepStrictEqual(await found('@LIA.type=bulk @qty>3'), ['X-A1', 'X-A1']);
        assert.deepStrictEqual(await found('b-03'), ['X-B2']);
        assert.deepStrictEqual(await found('@qty=7'), ['X-C3']);
        await controller.handleMessage({ type: 'query.joinPreview', seq: 2, view: 'vL', lines: ['@Stock.sku = @LIA.item', 'and @LIA.nope = 1'], find: '' } as never);
        const bad = last('query.joinPreview') as Msg;
        assert.strictEqual(bad.line, 1);
        assert.match(String(bad.error), /nope/);
        controller.dispose();
    });

    it('a lookup written in a join is looked up: in the window\'s sample, and among the tables the query loads to run', async () => {
        const { controller, last } = await open();
        const lines = ['@Stock.sku = @LIA.item | lookup:Codes item sku'];
        await controller.handleMessage({ type: 'query.joinPreview', seq: 1, view: 'vL', lines, find: '' } as never);
        const got = last('query.joinPreview') as Msg & { preview: { rows: { status: string; cells: { left: string; right: string | null }[] }[] } };
        // LIA's X-A1 is looked up to A1, so Stock's A1 meets it (twice: two LIA rows); C3 meets nothing
        assert.deepStrictEqual(got.preview.rows.map(r => `${r.cells[0].left}=${r.cells[0].right}:${r.status}`), ['A1=A1:joined', 'A1=A1:joined', 'B2=B2:joined', 'C3=null:none']);
        await controller.handleMessage({ type: 'query.setJoin', view: 'vL', kind: 'join', written: lines } as never);
        await new Promise(r => setTimeout(r, 300));
        // (and when the join is counted: the engine has the table too)
        const stats = (last('query.state') as Msg & { joins: { stats: { leftMatched: number; rightMatched: number } }[] }).joins[0].stats;
        assert.deepStrictEqual([stats.leftMatched, stats.rightMatched], [2, 3]);
        controller.dispose();
    });
});
