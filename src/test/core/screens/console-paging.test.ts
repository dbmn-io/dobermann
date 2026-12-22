// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The Console's paging by a System's rule: a finished single GET is offered the rest of its rows,
 * and Get pages runs its request as it was sent, as a paged batch from the first page.
 */
import { expect } from 'chai';
import { ConsolePaging, type ConsolePagingDeps } from '../../../screens/console/console-paging';
import type { APIEndpointConfig } from '../../../data-loading/types';
import type { PagingRule } from '../../../services/pagination/paging-rule';

const rule: PagingRule = { pageField: 'page', firstPage: 0, sizeField: 'size', totalPath: 'header.totalCount', sizePath: 'header.size' };
const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ locationId: `L${i}` }));
const saved = (httpStatus: number, data: unknown) => JSON.stringify({ executionId: 'x1', httpStatus, data });

interface World {
    run: Record<string, unknown>;
    endpoint: Record<string, unknown>;
    system?: Record<string, unknown>;
    file?: string;
}

function setUp(world: Partial<World> = {}) {
    const w: World = {
        run: { endpointId: 'e1', status: 'completed', responseFile: '/runs/x1.json', endpointPath: '/locations/DC01', requestQueryParams: { status: 'Active' } },
        endpoint: { id: 'e1', name: 'Locations', method: 'GET', path: '/locations/{{dc}}', systemId: 's1', queryParams: { status: '{{status}}' } },
        system: { scope: 'global', config: { paging: rule } },
        file: saved(200, { header: { totalCount: '75874', size: 50 }, data: rows(50) }),
        ...world
    };
    const posted: Array<Record<string, unknown>> = [];
    const ran: APIEndpointConfig[] = [];
    const fetches: Array<[string, number | 'all']> = [];
    const deps: ConsolePagingDeps = {
        getExecution: async () => w.run as never,
        getEndpoint: async () => w.endpoint as unknown as APIEndpointConfig,
        getSystem: async () => w.system as never,
        readResponse: () => w.file,
        runApi: async endpoint => { ran.push(endpoint); },
        fetchAfterFirst: (id, more) => { fetches.push([id, more]); },
        post: message => { posted.push(message); }
    };
    return { paging: new ConsolePaging(deps), posted, ran, fetches };
}

describe('Console paging by a System\'s rule', () => {
    it('a GET that sent 50 of 75,874 rows is offered the rest', async () => {
        const { paging, posted } = setUp();
        await paging.send('x1');
        expect(posted).to.have.length(1);
        expect(posted[0]).to.deep.include({ type: 'pagingOffer', executionId: 'x1' });
        expect(posted[0].offer).to.deep.include({ total: 75874, rows: 50, pageSize: 50, pages: 1518 });
        expect((posted[0].offer as { bytesPerRow: number }).bytesPerRow).to.be.greaterThan(0);
    });

    it('nothing is offered when there is nothing more, or no rule, or it is not a plain finished GET', async () => {
        const none = async (world: Partial<World>) => (await setUp(world).paging.offerFor('x1'));
        expect(await none({ file: saved(200, { header: { totalCount: 20 }, data: rows(20) }) }), 'all sent').to.equal(undefined);
        expect(await none({ system: { scope: 'global', config: {} } }), 'no rule').to.equal(undefined);
        expect(await none({ system: undefined }), 'no System').to.equal(undefined);
        expect(await none({ endpoint: { id: 'e1', method: 'POST', systemId: 's1' } }), 'a POST').to.equal(undefined);
        expect(await none({ file: saved(500, { header: { totalCount: 900 }, data: rows(50) }) }), 'it failed').to.equal(undefined);
        expect(await none({ run: { endpointId: 'e1', status: 'error', responseFile: '/r' } }), 'not completed').to.equal(undefined);
        expect(await none({ run: { endpointId: 'e1', status: 'completed', responseFile: '/r', batchId: 'b1' } }), 'a batch page').to.equal(undefined);
        expect(await none({ file: 'not json' }), 'unreadable').to.equal(undefined);
    });

    it('a GET with the old page templates, run without them on a System with a rule, is offered the rest too', async () => {
        const { paging } = setUp({ endpoint: { id: 'e1', method: 'GET', systemId: 's1', queryParams: { page: '{{A8:PAGE:0:header.totalCount}}', size: '{{A8:SIZE:1000}}' } } });
        expect(await paging.offerFor('x1')).to.deep.include({ total: 75874, rows: 50, pageSize: 50 });
    });

    it('the user\'s own rule on the System is used over DBMN\'s', async () => {
        const { paging } = setUp({ system: { scope: 'global', config: { paging: { ...rule, totalPath: 'nowhere' } }, paging: rule } });
        expect(await paging.offerFor('x1')).to.deep.include({ total: 75874 });
    });

    it('Get pages: the request as sent, from the first page, no size, in the single run\'s tab', async () => {
        const { paging, posted, ran, fetches } = setUp();
        await paging.getPages('x1', 1518);
        expect(ran).to.have.length(1);
        expect(ran[0].path).to.equal('/locations/DC01');
        expect(ran[0].queryParams).to.deep.equal({ status: 'Active', page: '{{A8:PAGE:0:header.totalCount}}' });
        expect(fetches).to.deep.equal([['e1', 'all']]);
        expect(posted).to.deep.include({ type: 'pagingStarts', endpointId: 'e1' });
    });

    it('the System\'s page size override is sent, and the pages counted at it', async () => {
        const { paging, ran, fetches } = setUp({ system: { paging: { ...rule, pageSize: 1000 } } });
        await paging.getPages('x1', 76);
        expect(ran[0].queryParams).to.deep.include({ size: '{{A8:SIZE:1000:header.size}}' });
        expect(fetches).to.deep.equal([['e1', 'all']]);
    });

    it('fewer pages than all: that many, page 1 included', async () => {
        const { paging, fetches } = setUp();
        await paging.getPages('x1', 10);
        expect(fetches).to.deep.equal([['e1', 9]]);
    });

    it('one page: page 1, nothing after', async () => {
        const { paging, fetches, ran } = setUp();
        await paging.getPages('x1', 1);
        expect(fetches).to.deep.equal([]);
        expect(ran).to.have.length(1);
    });

    it('refused: no more pages, or pages that are not a whole number', async () => {
        const nothing = setUp({ file: saved(200, { header: { totalCount: 1 }, data: rows(1) }) });
        let error = await nothing.paging.getPages('x1', 2).catch((e: Error) => e);
        expect(String(error)).to.match(/no more pages/);
        const { paging, ran } = setUp();
        error = await paging.getPages('x1', 0).catch((e: Error) => e);
        expect(String(error)).to.match(/whole number/);
        error = await paging.getPages('x1', 2.5).catch((e: Error) => e);
        expect(String(error)).to.match(/whole number/);
        expect(ran).to.have.length(0);
    });
});

describe('Console paging: Get pages on a paged batch', () => {
    const pagedEndpoint = (size: string) => ({
        id: 'e1', name: 'Locations', method: 'GET', path: '/locations', systemId: 's1',
        queryParams: { status: 'Active', page: '{{A8:PAGE:0:header.totalCount}}', size }
    });
    function batchSetUp(size = '{{A8:SIZE:1000:header.size}}') {
        const first = saved(200, { header: { totalCount: '75874', size: 1000 }, data: rows(1000) });
        const members = [
            { id: 'p2', status: 'completed', responseFile: '/runs/p2.json', createdAt: '2026-12-19T01:00:02Z' },
            { id: 'p1', status: 'completed', responseFile: '/runs/p1.json', createdAt: '2026-12-19T01:00:01Z' },
            { id: 'p3', status: 'completed', responseFile: '/runs/p3.json', createdAt: '2026-12-19T01:00:03Z' },
            { id: 'p4', status: 'pending', createdAt: '2026-12-19T01:00:04Z' }
        ];
        const read: string[] = [];
        const ran: APIEndpointConfig[] = [];
        const fetches: Array<[string, number | 'all']> = [];
        const posted: Array<Record<string, unknown>> = [];
        let rest = 0;
        const deps: ConsolePagingDeps = {
            getExecution: async () => ({ id: 'b1', status: 'completed', endpointConfig: pagedEndpoint(size) }) as never,
            getBatchMembers: async () => members as never,
            getEndpoint: async () => pagedEndpoint(size) as unknown as APIEndpointConfig,
            readResponse: file => { read.push(file); return first; },
            runApi: async endpoint => { ran.push(endpoint); },
            fetchAfterFirst: (id, more) => { fetches.push([id, more]); },
            post: message => { posted.push(message); }
        };
        return { paging: new ConsolePaging(deps), read, ran, fetches, posted, rest: async () => { rest++; }, rests: () => rest };
    }

    it('offers what is left, from its first page: 3 of 76 pages fetched at 1,000 a page', async () => {
        const { paging, read } = batchSetUp();
        const offer = await paging.batchOffer('b1');
        expect(offer).to.deep.include({ total: 75874, pageSize: 1000, pages: 76, askSize: 1000, fetched: 3, rows: 3000, resizable: true });
        expect(read[0], 'the first page, by when it was made').to.equal('/runs/p1.json');
    });

    it('at its own size, only the pages still to get', async () => {
        const s = batchSetUp();
        await s.paging.getBatchPages('b1', 1000, s.rest);
        expect(s.rests()).to.equal(1);
        expect(s.ran).to.have.length(0);
        expect(s.fetches).to.deep.equal([]);
    });

    it('the next 5 of the 73 still to get; 73 or more is all of them', async () => {
        const s = batchSetUp();
        const asked: number[] = [];
        const next = async (pages: number) => { asked.push(pages); };
        await s.paging.getBatchPages('b1', 1000, s.rest, { pages: 5, next });
        expect(asked).to.deep.equal([5]);
        expect(s.rests()).to.equal(0);
        await s.paging.getBatchPages('b1', 1000, s.rest, { pages: 73, next });
        await s.paging.getBatchPages('b1', 1000, s.rest, { pages: 500, next });
        expect(asked).to.deep.equal([5]);
        expect(s.rests()).to.equal(2);
    });

    it('at another size, every page again from the first, in this tab', async () => {
        const s = batchSetUp();
        await s.paging.getBatchPages('b1', 500, s.rest);
        expect(s.rests()).to.equal(0);
        expect(s.ran).to.have.length(1);
        expect(s.ran[0].queryParams).to.deep.equal({ status: 'Active', page: '{{A8:PAGE:0:header.totalCount}}', size: '{{A8:SIZE:500:header.size}}' });
        expect(s.fetches).to.deep.equal([['e1', 'all']]);
        expect(s.posted).to.deep.include({ type: 'pagingStarts', endpointId: 'e1' });
    });

    it('a fixed size can\'t change; a size that is not a whole number is refused', async () => {
        const fixed = batchSetUp('1000');
        const offer = await fixed.paging.batchOffer('b1');
        expect(offer?.resizable).to.equal(false);
        expect(String(await fixed.paging.getBatchPages('b1', 500, fixed.rest).catch((e: Error) => e))).to.match(/fixed/);
        const s = batchSetUp();
        expect(String(await s.paging.getBatchPages('b1', 2.5, s.rest).catch((e: Error) => e))).to.match(/whole number/);
        expect(fixed.ran.length + s.ran.length).to.equal(0);
    });
});

/**
 * A Run Batch of a GET whose requests have more pages than they got (James, 2026-12-22): three items of 50 records at
 * the API's page of 20 gave 60 rows of 150, and nothing said so. Each request is paged on its own.
 */
describe('Console paging: a Run Batch\'s requests with pages still to get', () => {
    const page = (total: number, n: number) => saved(200, { header: { totalCount: total, size: 20 }, data: rows(n) });
    function batchWorld(members: Array<Record<string, unknown>>, files: Record<string, string>, world: { method?: string; system?: Record<string, unknown>; endpointPaging?: boolean } = {}) {
        const posted: Array<Record<string, unknown>> = [];
        const endpoint = { id: 'e1', name: 'Inventory', method: world.method ?? 'GET', path: '/inventory/{{item}}', systemId: 's1',
            queryParams: world.endpointPaging ? { page: '{{A8:PAGE:0:header.totalCount}}', size: '{{A8:SIZE:20}}' } : { status: '{{status}}' } };
        const deps: ConsolePagingDeps = {
            getExecution: async id => (id === 'b1' ? { endpointId: 'e1', status: 'completed', endpointConfig: endpoint } : undefined) as never,
            getBatchMembers: async () => members as never,
            getEndpoint: async () => endpoint as unknown as APIEndpointConfig,
            getSystem: async () => ('system' in world ? world.system : { scope: 'global', config: { paging: rule } }) as never,
            readResponse: file => files[file],
            runApi: async () => undefined,
            fetchAfterFirst: () => undefined,
            post: message => { posted.push(message); }
        };
        return { paging: new ConsolePaging(deps), posted };
    }
    const member = (i: number, item: string, extra: Record<string, unknown> = {}) => ({
        endpointId: 'e1', batchId: 'b1', status: 'completed', responseFile: `/r/${i}.json`, rowStart: i,
        endpointPath: `/inventory/${item}`, requestQueryParams: { status: 'Active' }, ...extra
    });
    const three = [member(1, 'A1'), member(2, 'A2'), member(3, 'A3')];
    const threeFiles = { '/r/1.json': page(50, 20), '/r/2.json': page(50, 20), '/r/3.json': page(50, 20) };

    it('3 items of 50 at a page of 20: 3 requests have more pages, 60 of 150 rows, 6 pages still to get', async () => {
        const { paging, posted } = batchWorld(three, threeFiles);
        await paging.sendRows('b1');
        expect(posted).to.have.length(1);
        expect(posted[0]).to.deep.include({ type: 'rowsPagingOffer', batchId: 'b1' });
        expect(posted[0].offer).to.deep.include({ requests: 3, rows: 60, total: 150, pages: 6, pageSize: 20 });
    });

    it('only the short requests: one with all its rows, and one that failed, are left out', async () => {
        const { paging } = batchWorld([member(1, 'A1'), member(2, 'A2'), member(3, 'A3', { status: 'error' })],
            { '/r/1.json': page(50, 20), '/r/2.json': page(12, 12), '/r/3.json': page(50, 20) });
        expect((await paging.rowsPaging('b1'))?.offer).to.deep.include({ requests: 1, rows: 20, total: 50, pages: 2 });
    });

    it('Get the rest: each short request\'s missing pages, as it was sent with the page field, for its input row', async () => {
        const { paging } = batchWorld([member(1, 'A1'), member(2, 'A2')], { '/r/1.json': page(50, 20), '/r/2.json': page(30, 20) });
        const added: Array<{ path?: string; query: unknown; row?: number }> = [];
        let ran = 0;
        const count = await paging.getRest('b1', async (endpoint, rowStart) => { added.push({ path: endpoint.path, query: endpoint.queryParams, row: rowStart }); }, async () => { ran++; });
        expect(count).to.equal(3);
        expect(ran).to.equal(1);
        expect(added).to.deep.equal([
            { path: '/inventory/A1', query: { status: 'Active', page: '1' }, row: 1 },
            { path: '/inventory/A1', query: { status: 'Active', page: '2' }, row: 1 },
            { path: '/inventory/A2', query: { status: 'Active', page: '1' }, row: 2 }
        ]);
    });

    it('item ids packed into one query (rows per request): each packed request is paged on its own, its query as sent', async () => {
        const ids = (from: number) => Array.from({ length: 50 }, (_, i) => `I${from + i}`).join('|');
        const packed = (i: number, from: number) => member(i, 'all', { endpointPath: '/inventory', requestQueryParams: { itemId: ids(from) } });
        const { paging } = batchWorld([packed(1, 0), packed(51, 50)], { '/r/1.json': page(50, 20), '/r/51.json': page(48, 20) });
        expect((await paging.rowsPaging('b1'))?.offer).to.deep.include({ requests: 2, rows: 40, total: 98, pages: 4 });
        const added: Array<{ query: Record<string, string>; row?: number }> = [];
        await paging.getRest('b1', async (endpoint, rowStart) => { added.push({ query: endpoint.queryParams as Record<string, string>, row: rowStart }); }, async () => undefined);
        expect(added.map(a => [a.query.itemId === ids(a.row === 1 ? 0 : 50), a.query.page, a.row])).to.deep.equal([
            [true, '1', 1], [true, '2', 1], [true, '1', 51], [true, '2', 51]
        ]);
    });

    it('pages got since count: after Get the rest, nothing more is offered', async () => {
        const members = [member(1, 'A1'), member(4, 'A1', { requestQueryParams: { status: 'Active', page: '1' } }), member(5, 'A1', { requestQueryParams: { status: 'Active', page: '2' } })];
        const { paging } = batchWorld(members, { '/r/1.json': page(50, 20), '/r/4.json': page(50, 20), '/r/5.json': page(50, 10) });
        expect(await paging.rowsPaging('b1')).to.equal(undefined);
        // one of its two missing pages got: one still to get
        const { paging: half } = batchWorld(members.slice(0, 2), { '/r/1.json': page(50, 20), '/r/4.json': page(50, 20) });
        expect((await half.rowsPaging('b1'))?.offer).to.deep.include({ requests: 1, rows: 40, total: 50, pages: 1 });
    });

    it('nothing offered: no rule, a POST, or a paged batch (its own Get pages)', async () => {
        expect(await batchWorld(three, threeFiles, { system: undefined }).paging.rowsPaging('b1'), 'no rule').to.equal(undefined);
        expect(await batchWorld(three, threeFiles, { method: 'POST' }).paging.rowsPaging('b1'), 'a POST').to.equal(undefined);
        expect(await batchWorld(three, threeFiles, { endpointPaging: true }).paging.rowsPaging('b1'), 'a paged batch').to.equal(undefined);
        const { paging, posted } = batchWorld(three, { '/r/1.json': page(20, 20), '/r/2.json': page(5, 5), '/r/3.json': page(0, 0) });
        await paging.sendRows('b1');
        expect(posted[0]).to.deep.include({ type: 'rowsPagingOffer', batchId: 'b1', offer: null });
        let threw = '';
        await paging.getRest('b1', async () => undefined, async () => undefined).catch(e => { threw = (e as Error).message; });
        expect(threw).to.match(/no more pages/);
    });
});
