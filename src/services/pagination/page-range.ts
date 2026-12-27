// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * More pages into a paged batch: the next `count` pages after the highest it has, made as its requests (pending), for
 * the batch engine to send. Moved out of the Console (2026-12-27) so a saved query's run fetches every page of a GET
 * with no Console open; the Console's Get pages and its Next page come here as well, unchanged: the engine still
 * starts once the first new page is made (afterFirst).
 *
 * The page goes in the body or the query parameters, wherever the endpoint asks for it (#245); `pageSize` is the size
 * the API sends when it sends fewer than asked (#446). The batch's request count is raised first, so the engine knows
 * how many to wait for. The caller starts the engine (executeBatch is idempotent, #266) and says what happened.
 */
import * as path from 'path';
import type { APIEndpointConfig } from '../../data-loading/types';
import type { ExecutionMetadata } from '../../storage/execution-metadata';
import { readRunFile, writeRunFile } from '../run-content/run-content-store';
import { PaginationDetectorService } from './pagination-detector.service';
import { pagesAt, rowsIn } from './paging-rule';
import { batchMemberFileName } from '../transaction-preparation/helpers/path-generator.helper';
import type { ITransactionHandler } from '../transaction-preparation/handlers/transaction-handler.interface';
import { flattenHeaders, flattenQueryParams } from '../../utils/jwt-validation';

export interface PageRangePorts {
    metadata: {
        getExecution(id: string): Promise<ExecutionMetadata | null>;
        getBatchMemberExecutions(batchId: string): Promise<ExecutionMetadata[]>;
        updateExecution(id: string, updates: Partial<ExecutionMetadata>): Promise<void>;
        createExecutionBatch?(metadataArray: Array<Omit<ExecutionMetadata, 'id'>>): Promise<string[]>;
    };
    /** Makes one request of the batch (its file and its record): BatchMemberTransactionHandler. */
    members: ITransactionHandler;
}

export interface PageRange {
    fromPage: number;
    toPage: number;
    memberIds: string[];
}

/**
 * Makes the next `count` pages of the paged batch as its pending requests. Throws in words when it can't.
 * `afterFirst`: called once the first new page is made, before the rest (the Console starts the engine there, so the
 * next page goes at once while the others are made, as Get pages always has).
 */
export async function addPages(ports: PageRangePorts, batchId: string, count: number, pageSize?: number, afterFirst?: () => void): Promise<PageRange> {
    const { metadata, members } = ports;
    const batch = await metadata.getExecution(batchId);
    if (!batch) throw new Error(`Batch ${batchId} not found`);
    const endpoint = batch.endpointConfig as APIEndpointConfig | undefined;
    if (!endpoint) throw new Error('Batch does not have endpoint configuration');
    const detector = new PaginationDetectorService();
    const paging = detector.detectPagination(endpoint);
    if (!paging.enabled) throw new Error('Batch does not have pagination enabled');

    const existing = await metadata.getBatchMemberExecutions(batchId);
    let workspaceRoot = batch.requestFile ? path.dirname(batch.requestFile) : '';
    if (!workspaceRoot && existing.length > 0 && existing[0].requestFile) workspaceRoot = path.dirname(existing[0].requestFile);
    if (!workspaceRoot) throw new Error('Could not determine batch folder location');

    // The highest page it has, from its requests (never a page's own idea of where it is)
    let highest: number;
    if (paging.location === 'body') {
        // (#245: a page in the body: a request per page)
        highest = paging.startValue + existing.length - 1;
    } else {
        highest = paging.startValue - 1;
        for (const member of existing) {
            const value = (member.requestQueryParams as Record<string, string> | undefined)?.[paging.paramKey];
            const page = value ? parseInt(String(value), 10) : NaN;
            if (!isNaN(page) && page > highest) highest = page;
        }
    }
    const fromPage = highest + 1;
    const toPage = fromPage + count - 1;

    // The batch's request count first: the engine waits for this many
    await metadata.updateExecution(batchId, { status: 'pending', rows: String(existing.length + count) });

    const endpointFor = (page: number) => detector.endpointForPage(endpoint, page, pageSize);
    let index = existing.length;
    const make = (page: number) => members.createTransaction({
        endpoint: endpointFor(page),
        environment: batch.environment,
        environmentId: batch.environmentId,
        environmentFolder: undefined,
        organization: batch.organization || '',
        workspaceRoot,
        batchId,
        csvRowData: [['page'], [String(page)]],
        transactionIndex: index,
        rowStart: index + 1
    });
    const first = await make(fromPage);
    index++;
    const memberIds = [first.executionId];
    afterFirst?.();

    if (count > 1 && (paging.location === 'body' || !metadata.createExecutionBatch)) {
        // (#245: a page in the body: each its own body, made by the handler)
        for (let page = fromPage + 1; page <= toPage; page++) {
            memberIds.push((await make(page)).executionId);
            index++;
        }
    } else if (count > 1) {
        // The same body for every page, only the query parameters differ: one write each, one insert for all
        let body = '{}';
        if (first.requestFilePath) {
            try { body = readRunFile(first.requestFilePath); } catch { /* an empty body */ }
        }
        const headers = flattenHeaders(endpoint.headers || {});
        const rest: Array<Omit<ExecutionMetadata, 'id'>> = [];
        for (let page = fromPage + 1; page <= toPage; page++) {
            const params = flattenQueryParams(detector.replacePaginationTemplate(endpoint.queryParams || {}, paging, page, pageSize));
            // (named by the rule the handler named the first by, 1-based: a 0-based name once lost a page on disk)
            const requestFile = path.join(first.directoryPath, batchMemberFileName(index));
            writeRunFile(requestFile, body);
            rest.push({
                executionType: 'batch_member' as const,
                status: 'pending',
                batchId,
                environment: batch.environment,
                environmentId: batch.environmentId,
                organization: batch.organization,
                endpointId: endpoint.id || '',
                endpointName: endpoint.name,
                endpointMethod: endpoint.method || 'GET',
                endpointPath: endpoint.path,
                requestHeaders: headers,
                requestQueryParams: params,
                requestFile,
                rows: '1',
                rowStart: index + 1,
                createdAt: new Date()
            } as Omit<ExecutionMetadata, 'id'>);
            index++;
        }
        memberIds.push(...await metadata.createExecutionBatch!(rest));
    }
    return { fromPage, toPage, memberIds };
}

/**
 * How many pages a paged batch has in all, from its first page's answer (as the Console's batchOffer works it out),
 * and the page size to ask for after it (the API's, when it sends fewer than asked, #446). Undefined: it can't be told.
 */
export function pagesInAll(endpoint: APIEndpointConfig, firstPage: unknown): { pages: number; pageSize?: number } | undefined {
    const detector = new PaginationDetectorService();
    const paging = detector.detectPagination(endpoint);
    if (!paging.enabled || !paging.totalCountPath) return undefined;
    let total = detector.extractTotalCount(firstPage, paging.totalCountPath);
    if (total === null && paging.totalCountPath.startsWith('data.')) total = detector.extractTotalCount(firstPage, paging.totalCountPath.slice(5));
    if (total === null) return undefined;
    const size = detector.detectSize(endpoint);
    const asked = paging.location === 'body' ? detector.extractPageSizeFromBody(endpoint.body) : detector.extractPageSize(endpoint.queryParams || {});
    const sized = detector.pagesFor(total, asked, firstPage, size.enabled ? size.sizePath : undefined);
    const fewer = detector.sizeToAsk(endpoint, firstPage);
    if (sized) return { pages: sized.totalPages, ...(fewer ? { pageSize: fewer.sent } : {}) };
    // (no size asked or said: a rule's GET at the API's own size. The rows its first page sent are its page size,
    //  as the rule's offer counts them)
    const rows = rowsIn(firstPage);
    return rows > 0 ? { pages: pagesAt(total, rows) } : undefined;
}
