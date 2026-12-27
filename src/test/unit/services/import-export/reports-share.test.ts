// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { expect } from 'chai';
import { lookupKey, lookupsReadBy, planLookup, readLookupsFile, readQueriesFile, relinkLookups, reviewReports, type SharedLookup } from '../../../../services/import-export/reports-share';
import type { LookupTable } from '../../../../services/lookup-tables/lookup-tables';
import type { QueryCopy } from '../../../../services/query/query-store';

const table = (id: string, name: string, rows: string[][], names = ['old', 'new']): LookupTable => ({
    id, name, updatedAt: '', columns: names.map((n, i) => ({ id: `c${i + 1}`, name: n })),
    rows: rows.map(r => Object.fromEntries(r.map((v, i) => [`c${i + 1}`, v])))
});
const copy = (query: Record<string, unknown>): QueryCopy => ({ kind: 'dbmn.query', version: 1, copiedAt: '', query: { sources: [], joins: [], ...query } } as unknown as QueryCopy);

describe('Queries and lookup tables in a DBMN export', () => {
    it('reads a file written by hand: numbers become text, what is not a table or a query is left out', () => {
        const tables = readLookupsFile({ tables: [{ id: 'x', name: ' uom ', columns: [{ id: 'a', name: 'old' }], rows: [{ a: 12 }, {}] }, { name: 'no id' }, { id: 'y', name: 'UOM', columns: [{ id: 'a', name: 'old' }], rows: [] }] });
        expect(tables).to.deep.equal([{ id: 'x', name: 'uom', columns: [{ id: 'a', name: 'old' }], rows: [{ a: '12' }, { a: '' }] }]);
        expect(readQueriesFile({ queries: [copy({}), { kind: 'other' }, null] })).to.have.length(1);
        expect(readQueriesFile(undefined)).to.deep.equal([]);
    });

    it('the lookup tables a template or a query reads: named in a formula, or by a Translate values step', () => {
        const all = [{ id: 'lkp-1', name: 'uom' }, { id: 'lkp-2', name: 'Site codes' }, { id: 'lkp-3', name: 'carriers' }];
        expect(lookupsReadBy('{"u": "{{uom:string | lookup:UOM old new}}"}', all)).to.deep.equal(['lkp-1']);
        expect(lookupsReadBy({ calc: [{ chain: '@a | lookup:"Site codes" old new' }], joins: [{ fns: [{ fn: 'translate', table: 'lkp-3', from: 'c1', to: 'c2' }] }] }, all)).to.deep.equal(['lkp-2', 'lkp-3']);
        expect(lookupsReadBy('{"lookup": "uom"}', all)).to.deep.equal([]);
    });

    it('a table not here is new; one here gains the rows it lacks, and a code both have keeps the value here', () => {
        const file = table('lkp-f', 'uom', [['EACH', 'EA'], ['CASE', 'CS'], ['PALLET', 'PL']]);
        expect(planLookup(file, []).status).to.equal('New');
        const plan = planLookup(file, [table('lkp-h', 'UOM', [['EACH', 'EA'], ['CASE', 'CASE']])]);
        expect(plan).to.deep.include({ status: 'Adds rows', kept: 1, rows: [{ c1: 'PALLET', c2: 'PL' }] });
        expect(planLookup(file, [file]).status).to.equal('Already here');
    });

    it('columns are matched by name, whatever their order; one that is missing here leaves the table out', () => {
        const file: SharedLookup = { id: 'f', name: 'uom', columns: [{ id: 'n', name: 'new' }, { id: 'o', name: 'old' }], rows: [{ n: 'PL', o: 'PALLET' }] };
        const here = table('lkp-h', 'uom', [['EACH', 'EA']]);
        const plan = planLookup(file, [here]);
        expect(plan.rows).to.deep.equal([{ c1: 'PALLET', c2: 'PL' }]);
        expect([...plan.columns]).to.deep.equal([['n', 'c2'], ['o', 'c1']]);
        expect(planLookup({ ...file, columns: [...file.columns, { id: 'z', name: 'site' }] }, [here])).to.deep.include({ status: 'Left out', problem: 'Yours has no column site' });
    });

    it('a table looked up by several columns repeats a code: rows are told apart by all of them', () => {
        const here = table('h', 'uom', [['EACH', 'BNE', 'EA'], ['EACH', 'MEL', 'E']], ['old', 'site', 'new']);
        const plan = planLookup(table('f', 'uom', [['EACH', 'BNE', 'EA'], ['EACH', 'SYD', 'EA']], ['old', 'site', 'new']), [here]);
        expect(plan).to.deep.include({ status: 'Adds rows', kept: 0, rows: [{ c1: 'EACH', c2: 'SYD', c3: 'EA' }] });
    });

    it('Translate values is moved onto the table and columns here', () => {
        const moved = relinkLookups(copy({ select: [{ fns: [{ fn: 'translate', table: 'f', from: 'o', to: 'n' }, { fn: 'trim' }] }] }),
            new Map([['f', { id: 'lkp-h', columns: new Map([['o', 'c1'], ['n', 'c2']]) }]]));
        expect((moved.query.select as unknown as Array<{ fns: unknown[] }>)[0].fns).to.deep.equal([{ fn: 'translate', table: 'lkp-h', from: 'c1', to: 'c2' }, { fn: 'trim' }]);
    });

    it('the review says what a query needs that is neither here nor in the file', () => {
        const q = copy({ name: 'Stock', sources: [
            { id: 'a', name: 'stock', endpointId: 'e1', endpointName: 'Get stock', environment: 'STAGING', fetch: { environmentId: 'gone' } },
            { id: 'b', name: 'gone', endpointId: 'e9', endpointName: 'Get gone' }, { id: 'c', name: 'list', file: { name: 'list.csv' } }] });
        const here = { tables: [], queries: [], endpoints: [{ id: 'x', name: 'Get stock' }], environments: [] };
        const [row] = reviewReports([q], [], here);
        expect(row.status).to.equal('New');
        expect(row.note).to.equal('3 views · Needs an endpoint you don\'t have: Get gone · Needs an environment you don\'t have: STAGING. Add it first · Add its file again: list.csv');
        expect(reviewReports([q], [table('t', 'Uom', [])], { ...here, queries: ['stock'] }).map(r => [r.key, r.status])).to.deep.equal([['query:0', 'Already here'], [lookupKey('uom'), 'New']]);
    });
});
