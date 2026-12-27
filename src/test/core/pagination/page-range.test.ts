// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * More pages into a paged batch (page-range.ts, moved out of the Console 2026-12-27 so a saved query's run can fetch
 * every page with no Console open), and how many pages a batch has in all from its first page.
 *   npm run test:core
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { addPages, pagesInAll } from '../../../services/pagination/page-range';
import type { ExecutionMetadata } from '../../../storage/execution-metadata';

function batchWorld(endpoint: Record<string, unknown>, have: number) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbmn-pages-'));
    const batch = { id: 'b1', status: 'completed', executionType: 'batch', requestFile: path.join(dir, 'batch.json'), environment: 'STAGING', environmentId: 'env-stg', organization: '880', endpointConfig: endpoint } as unknown as ExecutionMetadata;
    const members: ExecutionMetadata[] = Array.from({ length: have }, (_, i) => ({ id: `m${i}`, requestFile: path.join(dir, `transaction-00${i + 1}.json`), requestQueryParams: { page: String(i) } } as unknown as ExecutionMetadata));
    const updates: Array<Partial<ExecutionMetadata>> = [];
    const made: Array<{ page: string; index: number; params: unknown; body: unknown }> = [];
    const bulk: Array<Omit<ExecutionMetadata, 'id'>> = [];
    const ports = {
        metadata: {
            getExecution: async () => batch,
            getBatchMemberExecutions: async () => members,
            updateExecution: async (_id: string, u: Partial<ExecutionMetadata>) => { updates.push(u); },
            createExecutionBatch: async (rows: Array<Omit<ExecutionMetadata, 'id'>>) => { bulk.push(...rows); return rows.map((_, i) => `bulk${i}`); }
        },
        members: {
            createTransaction: async (c: { endpoint: { queryParams?: unknown; body?: unknown }; csvRowData: string[][]; transactionIndex: number }) => {
                made.push({ page: c.csvRowData[1][0], index: c.transactionIndex, params: c.endpoint.queryParams, body: c.endpoint.body });
                const file = path.join(dir, `transaction-${String(c.transactionIndex + 1).padStart(3, '0')}.json`);
                fs.writeFileSync(file, '{}');
                return { executionId: `made${c.transactionIndex}`, requestFilePath: file, directoryPath: dir };
            }
        }
    } as unknown as Parameters<typeof addPages>[0];
    return { ports, updates, made, bulk };
}

const BY_QUERY = { id: 'ep', name: 'Items', method: 'GET', path: '/items', queryParams: { page: '{{A8:PAGE:0:header.totalCount}}', size: '{{A8:SIZE:10}}' } };

describe('More pages into a paged batch', () => {
    it('the next pages after the highest it has: the first made by the handler, the rest in one insert', async () => {
        const w = batchWorld(BY_QUERY, 2);
        const range = await addPages(w.ports, 'b1', 3);
        expect(range).to.deep.equal({ fromPage: 2, toPage: 4, memberIds: ['made2', 'bulk0', 'bulk1'] });
        expect(w.updates[0]).to.deep.equal({ status: 'pending', rows: '5' });
        expect(w.made.map(m => [m.page, m.index])).to.deep.equal([['2', 2]]);
        expect(w.bulk.map(b => [b.requestQueryParams?.page, path.basename(String(b.requestFile)), b.rowStart])).to.deep.equal([['3', 'transaction-004.json', 4], ['4', 'transaction-005.json', 5]]);
        expect(w.bulk.every(b => b.batchId === 'b1' && b.environmentId === 'env-stg' && b.status === 'pending')).to.equal(true);
    });

    it('afterFirst runs once the first new page is made, before the rest (the Console starts sending there)', async () => {
        const w = batchWorld(BY_QUERY, 1);
        const order: string[] = [];
        const create = w.ports.members.createTransaction.bind(w.ports.members);
        (w.ports.members as { createTransaction: unknown }).createTransaction = async (c: never) => { order.push('made'); return create(c); };
        const bulk = w.ports.metadata.createExecutionBatch!.bind(w.ports.metadata);
        w.ports.metadata.createExecutionBatch = async rows => { order.push(`bulk ${rows.length}`); return bulk(rows); };
        await addPages(w.ports, 'b1', 3, undefined, () => order.push('started'));
        expect(order).to.deep.equal(['made', 'started', 'bulk 2']);
    });

    it('the API\'s smaller page size is asked for on the new pages', async () => {
        const w = batchWorld(BY_QUERY, 1);
        await addPages(w.ports, 'b1', 2, 5);
        expect((w.made[0].params as Record<string, string>).size).to.equal('5');
        expect(w.bulk[0].requestQueryParams?.size).to.equal('5');
    });

    it('a page in the body: every page made by the handler, each its own body', async () => {
        const w = batchWorld({ id: 'ep', name: 'Search', method: 'POST', path: '/search', body: JSON.stringify({ page: '{{A8:PAGE:1:total}}', size: 10 }) }, 1);
        const range = await addPages(w.ports, 'b1', 2);
        expect(range.fromPage).to.equal(2);
        expect(w.made.map(m => m.page)).to.deep.equal(['2', '3']);
        expect(w.bulk).to.have.length(0);
    });

    it('a batch that doesn\'t page is refused in words', async () => {
        const w = batchWorld({ id: 'ep', name: 'Items', method: 'GET', path: '/items' }, 1);
        let said = '';
        try { await addPages(w.ports, 'b1', 1); } catch (e) { said = (e as Error).message; }
        expect(said).to.equal('Batch does not have pagination enabled');
        expect(w.updates).to.have.length(0);
    });
});

describe('How many pages in all, from the first page', () => {
    const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ i }));

    it('by the size asked', () => {
        expect(pagesInAll(BY_QUERY as never, { header: { totalCount: 25 }, data: rows(10) })).to.deep.equal({ pages: 3 });
    });

    it('no size asked or said: by the rows the first page sent', () => {
        const ep = { ...BY_QUERY, queryParams: { page: '{{A8:PAGE:0:header.totalCount}}' } };
        expect(pagesInAll(ep as never, { header: { totalCount: 25 }, data: rows(10) })).to.deep.equal({ pages: 3 });
    });

    it('no total in the answer: can\'t be told', () => {
        expect(pagesInAll(BY_QUERY as never, { data: rows(10) })).to.equal(undefined);
    });
});
