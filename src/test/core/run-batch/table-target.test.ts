// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/** Run Batch into a lookup table: the table as its target, and the rows as they are loaded (James, 2026-12-24). */
import { expect } from 'chai';
import { memoryStoreContext } from '../../../platform/memory/memory-store-context';
import { RunBatchController } from '../../../screens/run-batch/run-batch.controller';
import type { RunBatchPorts } from '../../../screens/run-batch/run-batch.ports';
import { columnsFromHeadings, loadIntoTable, matchColumns, tableAsEndpoint, tableForFile, tableOfTabRef, tableTabRef, targetOf } from '../../../screens/run-batch/table-target';
import { ScreenSession } from '../../../screens/screen-session';
import { LookupTablesStore, type LookupTable } from '../../../services/lookup-tables/lookup-tables';
import { extractBatchTemplateVariables } from '../../../webviews/run-batch/batch-template-variables';

type Message = Record<string, unknown>;

async function open(rows?: Array<[string, string]>) {
    const store = new LookupTablesStore(memoryStoreContext().globalState);
    let table: LookupTable | undefined;
    if (rows) {
        const made = await store.create('shipcodes', ['store', 'code']);
        table = await store.save({ ...made, rows: rows.map(([c1, c2]) => ({ c1, c2 })) });
    }
    const posted: Message[] = [];
    const events: string[] = [];
    const target = targetOf(table);
    const ports = {
        lookups: store,
        endpoints: { getEndpoint: async () => undefined, getAllEndpoints: async () => [] },
        environments: { getActiveEnvironment: async () => undefined },
        settings: { get: (_s: string, _k: string, d: unknown) => d },
        toast: { info: (m: string) => events.push(m), warn: (m: string) => events.push(m), error: (m: string) => events.push(m) },
        host: { close: () => events.push('closed'), openTable: async (id: string) => { events.push(`opened ${(await store.get(id))?.name}`); } }
    } as unknown as RunBatchPorts;
    const endpoint = tableAsEndpoint(target);
    const controller = new RunBatchController(new ScreenSession({ post: m => posted.push(m) }, { openExternal: () => undefined }), ports,
        { context: 'runBatch', endpointId: endpoint.id, endpointName: endpoint.name, endpoint, table: target } as never);
    const say = (m: Message) => controller.handleMessage(m as never);
    const last = (type: string) => posted.filter(m => m.type === type).pop() as Record<string, any>;
    const load = async (m: Message) => { await say({ type: 'runBatch.loadTable', how: 'add', ...m }); return last('runBatch.tableLoaded'); };
    const kept = async (name = 'shipcodes') => { const t = await store.findByName(name); return t && t.rows.map(r => t.columns.map(c => r[c.id])); };
    return { store, table, events, say, last, load, kept };
}

describe('Run Batch into a lookup table', () => {
    it("reads the table's columns as its fields, whatever they are called", () => {
        const names = ['type', 'Order Type', 'Qty (EA)', 'a.b', 'x|y', 'a:b'];
        const endpoint = tableAsEndpoint({ name: 't', rows: 0, columns: names.map((name, i) => ({ id: `c${i}`, name })) });
        expect(extractBatchTemplateVariables(endpoint).map(v => v.name)).to.deep.equal(names);
    });

    it('a tab is a table\'s, a new table\'s, or an endpoint\'s', () => {
        expect(tableOfTabRef(tableTabRef('lkp-1'))).to.equal('lkp-1');
        expect(tableOfTabRef(tableTabRef())).to.equal('');
        expect(tableOfTabRef('ep-1')).to.equal(undefined);
    });

    it("a new table's columns are the file's headings, with no spaces, cut to length and each different", () => {
        expect(columnsFromHeadings(['Store', 'store', '', 'Order Type', 'Max Weight (kg)', 'A very long heading indeed', 'A very long heading i']).map(c => c.name))
            .to.deep.equal(['store', 'store_2', 'column_3', 'order_type', 'max_weight_kg', 'a_very_long_heading', 'a_very_long_headin_2']);
    });

    it("maps a file to the table's columns, with no body or path to group them by", async () => {
        const t = await open([]);
        await t.say({ type: 'requestEndpointConfig' });
        expect(t.last('endpointConfigLoaded').endpoint.table).to.include({ name: 'shipcodes', rows: 0 });
        await t.say({ type: 'verifyCSVCompatibility', csvData: 'Store,Ship Code,Carrier\n0123,SHIP-A,N' });
        const vars = t.last('csvCompatibilityVerified').mappingStatus.variables;
        expect(vars.map((v: Message) => [v.name, v.column, v.sources, v.leftOut])).to.deep.equal([['store', 'Store', undefined, false], ['code', 'Ship Code', undefined, false]]);
    });

    it('a new table takes the first five of a wider file, the rest left out until mapped', async () => {
        const t = await open();
        await t.say({ type: 'verifyCSVCompatibility', csvData: 'a,"b, c",d,e,f,g\n1,2,3,4,5,6' });
        const vars = t.last('csvCompatibilityVerified').mappingStatus.variables;
        expect(vars.map((v: Message) => [v.name, v.leftOut])).to.deep.equal([['a', false], ['b_c', false], ['d', false], ['e', false], ['f', false], ['g', true]]);
    });

    const tableOf = (name: string, ...columns: string[]): LookupTable => ({ id: name, name, columns: columns.map((c, i) => ({ id: `c${i + 1}`, name: c })), rows: [] } as unknown as LookupTable);

    it('matches headings to columns by name, then by words where only one fits', () => {
        const at = (columns: string[], headings: string[]) => matchColumns(tableOf('t', ...columns).columns, headings).at;
        expect(at(['order_type', 'store_code', 'ship_code'], ['Ship_Code', 'Type', 'Store'])).to.deep.equal([1, 2, 0]);
        expect(at(['ship_code'], ['shipCode'])).to.deep.equal([0]);
        expect(at(['store_code', 'ship_code'], ['Code', 'Other'])).to.deep.equal([-1, -1]);
        expect(at(['a', 'b'], ['', 'b'])).to.deep.equal([-1, 1]);
    });

    it('finds the table a file belongs in', () => {
        const ship = tableOf('ship', 'order_type', 'store_code', 'ship_code');
        const loose = tableOf('loose', 'type', 'store', 'code');
        const find = (headings: string[], ...tables: LookupTable[]) => tableForFile(tables, headings)?.name;
        expect(find(['Ship_Code', 'Type', 'Store'], ship)).to.equal('ship');
        expect(find(['Order Type', 'Store Code', 'Ship Code'], loose, ship)).to.equal('ship');
        expect(find(['Order Type', 'Store Code', 'Ship Code', 'Updated'], ship)).to.equal('ship');
        expect(find(['Type', 'Store', 'Ship Code', 'Updated'], ship)).to.equal(undefined);
        expect(find(['Order Type', 'Store Code'], ship)).to.equal(undefined);
    });

    it('Import a table picks the table with the file\'s columns; Map can pick a new one, until another file', async () => {
        const t = await open();
        const made = await t.store.create('shipcodes', ['order_type', 'store_code', 'ship_code']);
        await t.store.save({ ...made, rows: [{ c1: 'RETAIL', c2: '0123', c3: 'A' }] });
        const csvData = 'Ship_Code,Type,Store\nB,RETAIL,0123';
        const into = () => t.last('endpointConfigLoaded').endpoint.table;
        await t.say({ type: 'verifyCSVCompatibility', csvData });
        expect(into()).to.deep.include({ id: made.id, found: true, choices: [{ id: made.id, name: 'shipcodes', rows: 1 }] });
        expect(t.last('csvCompatibilityVerified').mappingStatus.variables.map((v: Message) => [v.name, v.column, v.headingAt]))
            .to.deep.equal([['order_type', 'Type', 1], ['store_code', 'Store', 2], ['ship_code', 'Ship_Code', 0]]);
        await t.say({ type: 'verifyCSVCompatibility', csvData, intoTable: '' });
        await t.say({ type: 'verifyCSVCompatibility', csvData });   // (Back to Source and Next again: the pick holds)
        expect(into().id).to.equal(undefined);
        expect(into().columns.map((c: Message) => c.name)).to.deep.equal(['ship_code', 'type', 'store']);
        await t.say({ type: 'verifyCSVCompatibility', csvData: 'Order Type,Store Code,Ship Code\nRETAIL,0123,B' });
        expect(into().id).to.equal(made.id);
        await t.load({ columns: ['order_type', 'store_code', 'ship_code'], rows: [['RETAIL', '0123', 'A'], ['RETAIL', '0123', 'B']] });
        expect(await t.kept()).to.deep.equal([['RETAIL', '0123', 'A'], ['RETAIL', '0123', 'B']]);
    });

    it('adds the rows, leaves out the ones it has, keeps leading zeros, then shows the table', async () => {
        const t = await open([['0123', 'SHIP-A']]);
        const said = await t.load({ columns: ['code', 'store'], rows: [['SHIP-A', '0123'], ['SHIP-B', '0123'], ['SHIP-B', '0123'], ['', '']] });
        expect(said.error).to.equal(undefined);
        expect(await t.kept()).to.deep.equal([['0123', 'SHIP-A'], ['0123', 'SHIP-B']]);
        expect(t.events).to.deep.equal(['shipcodes: 1 row loaded, 2 rows left out as repeats.', 'opened shipcodes', 'closed']);
    });

    it('a column named with a quote still gets its values', async () => {
        const t = await open();
        const made = await t.store.create('q', ['say"hi"', 'b']);
        const { table } = await loadIntoTable(t.store, targetOf(made), { how: 'add', columns: ['b', 'say\\"hi\\"'], rows: [['1', '2']] });
        expect(table.rows).to.deep.equal([{ c1: '2', c2: '1' }]);
    });

    it('replaces the rows when asked', async () => {
        const t = await open([['0099', 'OLD']]);
        await t.load({ how: 'replace', columns: ['store', 'code'], rows: [['0123', 'SHIP-A']] });
        expect(await t.kept()).to.deep.equal([['0123', 'SHIP-A']]);
    });

    it('makes a new table from the columns mapped', async () => {
        const t = await open();
        await t.load({ name: 'carriers', columns: ['store', 'ship_code'], rows: [['0123', 'SHIP-A']] });
        const made = await t.store.findByName('carriers');
        expect(made?.columns.map(c => c.name)).to.deep.equal(['store', 'ship_code']);
        expect(await t.kept('carriers')).to.deep.equal([['0123', 'SHIP-A']]);
    });

    it('over 10,000 rows, a name taken, or a table deleted since: said why, nothing changed, the tab stays', async () => {
        const t = await open([['0099', 'OLD']]);
        const many = Array.from({ length: 10000 }, (_, i) => [String(i), 'X']);
        expect((await t.load({ columns: ['store', 'code'], rows: many })).error).to.match(/up to 10,000 rows, and this would make 10,001/);
        expect(await t.kept()).to.deep.equal([['0099', 'OLD']]);
        const fresh = await open();
        await fresh.store.create('taken', ['a']);
        expect((await fresh.load({ name: 'Taken', columns: ['a'], rows: [['1']] })).error).to.match(/called Taken already/);
        expect((await fresh.load({ name: 'big', columns: ['a'], rows: Array.from({ length: 10001 }, (_, i) => [String(i)]) })).error).to.match(/10,000/);
        expect(await fresh.store.findByName('big')).to.equal(undefined);
        await t.store.remove(t.table!.id);
        expect((await t.load({ columns: ['store', 'code'], rows: [['1', '2']] })).error).to.equal('This lookup table has been deleted.');
        expect(t.events.concat(fresh.events)).to.deep.equal([]);
    });
});
