// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A System's paging rule: a GET runs as written, its response says how many rows there are, and
 * the Console offers the rest; getting pages runs the request as sent with the rule's fields added.
 */
import { expect } from 'chai';
import {
    runsAsWritten,
    pagedEndpoint, pagesAt, pagesByRule, pagingOffer, pagingRuleOf, readPagingRule, rowsIn, type PagingRule
} from '../../../services/pagination/paging-rule';
import { PaginationDetectorService } from '../../../services/pagination/pagination-detector.service';
import { sanitizeSystemConfig, SYSTEM_PREFERENCE_FIELDS } from '../../../data-loading/system-schema';
import type { APIEndpointConfig } from '../../../data-loading/types';

const rule: PagingRule = { pageField: 'page', firstPage: 0, sizeField: 'size', totalPath: 'header.totalCount', sizePath: 'header.size' };
const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i }));
const locations = (sent: number, total: number | string, size?: number) =>
    ({ header: { totalCount: total, page: 0, ...(size !== undefined ? { size } : {}) }, data: rows(sent) });

describe('A System\'s paging rule', () => {
    describe('reading it', () => {
        it('a whole rule, its size path optional', () => {
            expect(readPagingRule(rule)).to.deep.equal(rule);
            const { sizePath: _, ...noSize } = rule;
            expect(readPagingRule(noSize)).to.deep.equal(noSize);
        });

        it('one that does not parse is no rule', () => {
            expect(readPagingRule(undefined)).to.equal(undefined);
            expect(readPagingRule({ ...rule, pageField: ' ' })).to.equal(undefined);
            expect(readPagingRule({ ...rule, firstPage: 2 })).to.equal(undefined);
            expect(readPagingRule({ ...rule, totalPath: undefined })).to.equal(undefined);
        });

        it('the user\'s rule on a System wins over DBMN\'s', () => {
            const dbmn = { ...rule, totalPath: 'meta.total' };
            const standard = { scope: 'global' as const, config: { paging: dbmn } };
            expect(pagingRuleOf(standard)).to.deep.equal(dbmn);
            expect(pagingRuleOf({ ...standard, paging: rule })).to.deep.equal(rule);
            // an own System has no DBMN configuration
            expect(pagingRuleOf({ config: { paging: dbmn } })).to.equal(undefined);
            expect(pagingRuleOf(undefined)).to.equal(undefined);
        });

        it('kept on a System, and the user\'s own on a Standard System', () => {
            const kept = sanitizeSystemConfig({ name: 'wms', paging: rule });
            expect(kept.paging).to.deep.equal(rule);
            expect(sanitizeSystemConfig({ name: 'wms' })).to.not.have.property('paging');
            expect(SYSTEM_PREFERENCE_FIELDS).to.include('paging');
        });

        it('GETs only, for now', () => {
            expect(pagesByRule('GET')).to.equal(true);
            expect(pagesByRule('get')).to.equal(true);
            expect(pagesByRule('POST')).to.equal(false);
            expect(pagesByRule('DELETE')).to.equal(false);
        });
    });

    describe('what a response offers', () => {
        it('the API\'s own page size: 50 of 75,874 rows, 1,518 pages', () => {
            expect(pagingOffer(rule, locations(50, '75874', 50), 20_000)).to.deep.equal({
                total: 75874, rows: 50, pageSize: 50, pages: 1518, bytesPerRow: 400
            });
        });

        it('Get pages sends the System\'s page size override; without one, no size at all', () => {
            expect(pagingOffer({ ...rule, pageSize: 500 }, locations(100, '6988', 100))).to.deep.include({ pageSize: 100, askSize: 500 });
            expect(pagingOffer(rule, locations(100, '6988', 100))).to.not.have.property('askSize');
            expect(readPagingRule({ ...rule, pageSize: 0 }), 'a size of 0').to.equal(undefined);
            expect(readPagingRule({ ...rule, pageSize: 500 })).to.deep.include({ pageSize: 500 });
        });

        it('no size in the response: the rows sent are the page size', () => {
            expect(pagingOffer(rule, locations(20, 100))).to.deep.include({ pageSize: 20, pages: 5 });
            const { sizePath: _, ...noSize } = rule;
            expect(pagingOffer(noSize, locations(20, 100, 50))).to.deep.include({ pageSize: 20, pages: 5 });
        });

        it('nothing more: everything sent, or no total', () => {
            expect(pagingOffer(rule, locations(50, 50, 50))).to.equal(undefined);
            expect(pagingOffer(rule, locations(12, 12, 50))).to.equal(undefined);
            expect(pagingOffer(rule, { data: rows(50) })).to.equal(undefined);
            expect(pagingOffer(rule, { header: { totalCount: 'lots' }, data: rows(50) })).to.equal(undefined);
            expect(pagingOffer(rule, undefined)).to.equal(undefined);
        });

        it('a total but no rows to count and no size: nothing to page by', () => {
            const { sizePath: _, ...noSize } = rule;
            expect(pagingOffer(noSize, { header: { totalCount: 10 } })).to.equal(undefined);
        });

        it('a path written from the saved file ("data.…") is read on the body', () => {
            expect(pagingOffer({ ...rule, totalPath: 'data.header.totalCount' }, locations(50, 200, 50))).to.deep.include({ total: 200, pages: 4 });
        });

        it('rows: the longest list a few levels down', () => {
            expect(rowsIn(rows(3))).to.equal(3);
            expect(rowsIn({ data: { items: rows(7) }, other: rows(2) })).to.equal(7);
            expect(rowsIn({ a: { b: { c: { d: rows(9) } } } })).to.equal(0);
            expect(rowsIn('text')).to.equal(0);
        });

        it('pages at a size, a short last page included', () => {
            expect(pagesAt(75874, 1000)).to.equal(76);
            expect(pagesAt(1000, 1000)).to.equal(1);
            expect(pagesAt(0, 1000)).to.equal(0);
            expect(pagesAt(10, 0)).to.equal(0);
        });
    });

    describe('the request Get pages runs', () => {
        const endpoint = {
            id: 'e1', name: 'Locations', method: 'GET', path: '/locations',
            queryParams: { status: '{{status}}', off: { value: 'x', enabled: false } }
        } as unknown as APIEndpointConfig;

        it('the query as it was sent, with the rule\'s page from the first page, and no size', () => {
            const paged = pagedEndpoint(endpoint, { status: 'Active', page: '3' }, rule);
            expect(paged.queryParams).to.deep.equal({ status: 'Active', page: '{{A8:PAGE:0:header.totalCount}}' });
            expect(paged.id).to.equal('e1');
            expect(endpoint.queryParams).to.have.property('status', '{{status}}');
        });

        it('the System\'s page size override, and only that, becomes the size', () => {
            const paged = pagedEndpoint(endpoint, { status: 'Active', page: '3', size: '20' }, { ...rule, pageSize: 1000 });
            expect(paged.queryParams).to.deep.equal({
                status: 'Active',
                page: '{{A8:PAGE:0:header.totalCount}}',
                size: '{{A8:SIZE:1000:header.size}}'
            });
            expect(paged.id).to.equal('e1');
            expect(endpoint.queryParams).to.have.property('status', '{{status}}');
        });

        it('pages as today\'s templates do (the paged batch reads them back)', () => {
            const detector = new PaginationDetectorService();
            const sized = pagedEndpoint(endpoint, { status: 'Active' }, { ...rule, firstPage: 1, sizePath: undefined, pageSize: 500 });
            expect(detector.detectPagination(sized)).to.deep.include({ enabled: true, paramKey: 'page', startValue: 1, totalCountPath: 'header.totalCount' });
            expect(detector.totalPagesFromResponse(sized, locations(500, 1200))).to.equal(3);
            // no size sent: the pages at the size the API sends
            const own = pagedEndpoint(endpoint, { status: 'Active' }, rule);
            expect(detector.totalPagesFromResponse(own, locations(50, 1200, 50))).to.equal(24);
        });

        it('no sent query: the endpoint\'s own, its switched-off parameters left out', () => {
            expect(pagedEndpoint(endpoint, undefined, rule).queryParams).to.have.all.keys('status', 'page');
            expect(pagedEndpoint(endpoint, undefined, { ...rule, pageSize: 50 }).queryParams).to.have.all.keys('status', 'page', 'size');
        });
    });

    describe('Run API on a GET with the old page and size templates', () => {
        const old = {
            id: 'e1', name: 'List items', path: '/items', method: 'GET', systemId: 's1',
            queryParams: {
                page: { value: '{{A8:PAGE:0:totalCount}}', enabled: true },
                size: '{{A8:SIZE:1000:pageSize}}',
                status: { value: 'open', enabled: true }
            }
        } as unknown as APIEndpointConfig;

        it('leaves them out on a System with a rule: the GET runs as written', () => {
            const sent = runsAsWritten(old, { paging: rule });
            expect(Object.keys(sent.queryParams || {})).to.deep.equal(['status']);
            expect(new PaginationDetectorService().detectPagination(sent).enabled).to.equal(false);
        });

        it('keeps them on a System with no rule, and on a POST', () => {
            expect(runsAsWritten(old, {})).to.equal(old);
            expect(runsAsWritten(old, undefined)).to.equal(old);
            const post = { ...old, method: 'POST' } as APIEndpointConfig;
            expect(runsAsWritten(post, { paging: rule })).to.equal(post);
        });

        it('leaves a GET with no templates as it is', () => {
            const plain = { ...old, queryParams: { status: 'open' } } as APIEndpointConfig;
            expect(runsAsWritten(plain, { paging: rule })).to.equal(plain);
        });

        it('Get pages from such a run asks only for the rule\'s page and size', () => {
            expect(pagedEndpoint(old, undefined, rule).queryParams).to.deep.equal({
                status: 'open',
                page: '{{A8:PAGE:0:header.totalCount}}'
            });
            expect(pagedEndpoint(old, undefined, { ...rule, pageSize: 500 }).queryParams).to.deep.equal({
                status: 'open',
                page: '{{A8:PAGE:0:header.totalCount}}',
                size: '{{A8:SIZE:500:header.size}}'
            });
        });
    });
});
