// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * What a batch SENDS for a cell with a comma, a double quote, a line break or spaces around it (2026-11-25: a value
 * "BOX, 12" past the first chunk went as sku "BOX", quantity "12"). From the rows Run Batch hands the host
 * (run-orchestrator executeBulkLoad's csvArray), through the real preparation service and engine, to the body the API
 * receives: in the first chunk (the first 2 × threads requests, built at Execute) and past it (built by the engine's
 * refills, from the batch's CSV file); one row a request, rows per request above 1, a grouped template (header + lines)
 * and a nested one, the cell mid-request. Each case says what was sent.
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { RequestEnvironment } from '../../../services/execution/request-executor.interface';
import { APIEndpointConfig } from '../../../apiConfigManager';
import { buildCorePipeline, CorePipeline } from '../fixtures/core-pipeline';
import { startStubServer, StubServer } from '../fixtures/stub-server';

const THREADS = 2;                  // a first chunk of 4 requests: the rest are the refills'
/** [what, the cell, what is sent: the cell; trimmed, as every reader always trimmed (James, 2026-11-25: trimming stays)] */
const VALUES: Array<[string, string, string]> = [
    ['a comma', 'BOX, 12', 'BOX, 12'],
    ['a double quote', 'He said "hi"', 'He said "hi"'],
    ['a line break', 'first line\nsecond line', 'first line\nsecond line'],
    // (dobermann#19: a TAB inside a value was once seen going out as the two characters \t)
    ['a tab inside it', 'left\tright', 'left\tright'],
    ['spaces around it', '  padded  ', 'padded']
];
/** A line break inside a cell is not carried yet (2026-11-25: Import blocks such a file, saying so); its cases wait */
const NOT_YET = new Set(['a line break']);

interface Shape {
    name: string;
    endpoint: APIEndpointConfig;
    header: string[];
    /** Row i (0-based); `note` goes in the "note" column */
    row: (i: number, note: string) => string[];
    rowCount: number;
    /** The rows that make up the first chunk's requests (4 requests), and a row well past it */
    firstChunkRow: number;
    laterRow: number;
    /** Every note value the API received, with the row number it came with */
    sent: (bodies: unknown[]) => Array<{ n: string; note: string; after?: string }>;
}

const base = { id: 'endpoint-values', name: 'Values', path: '/values', method: 'POST', headers: {}, queryParams: {} };
const SHAPES: Shape[] = [
    {
        name: 'one row a request',
        endpoint: { ...base, body: '{ "n": "{{n}}", "note": "{{note}}", "after": "{{after}}" }' } as unknown as APIEndpointConfig,
        header: ['n', 'note', 'after'], row: (i, note) => [String(i + 1), note, 'END'], rowCount: 12, firstChunkRow: 2, laterRow: 9,
        sent: bodies => (bodies as Array<{ n: string; note: string; after: string }>).map(b => ({ n: b.n, note: b.note, after: b.after }))
    },
    {
        name: 'five rows a request',
        endpoint: { ...base, body: '{ "items": [ { "n": "{{n}}", "note": "{{note}}", "after": "{{after}}" } ] }',
            dataLoadingConfig: { repeatableArrays: [{ arrayPath: 'items', enabled: true, maxRepetitions: 5 }] } } as unknown as APIEndpointConfig,
        header: ['n', 'note', 'after'], row: (i, note) => [String(i + 1), note, 'END'], rowCount: 40, firstChunkRow: 7, laterRow: 32,
        sent: bodies => (bodies as Array<{ items: Array<{ n: string; note: string; after: string }> }>).flatMap(b => b.items.map(it => ({ n: it.n, note: it.note, after: it.after })))
    },
    {
        name: 'grouped (a header and its lines)',
        endpoint: { ...base, body: JSON.stringify({ po: '{{po}}', lines: [{ n: '{{n}}', note: '{{note}}', after: '{{after}}' }] }),
            dataLoadingConfig: { repeatableArrays: [{ arrayPath: 'lines', enabled: true, maxRepetitions: 1000 }] } } as unknown as APIEndpointConfig,
        header: ['po', 'n', 'note', 'after'], row: (i, note) => [`PO-${Math.floor(i / 3) + 1}`, String(i + 1), note, 'END'], rowCount: 36, firstChunkRow: 4, laterRow: 28,
        sent: bodies => (bodies as Array<{ lines: Array<{ n: string; note: string; after: string }> }>).flatMap(b => b.lines.map(it => ({ n: it.n, note: it.note, after: it.after })))
    },
    {
        name: 'nested (orders and their items)',
        endpoint: { ...base, body: JSON.stringify({ orders: [{ order: '{{order}}', items: [{ n: '{{n}}', note: '{{note}}', after: '{{after}}' }] }] }),
            dataLoadingConfig: { repeatableArrays: [{ arrayPath: 'orders', enabled: true, maxRepetitions: 2 }] } } as unknown as APIEndpointConfig,
        header: ['order', 'n', 'note', 'after'], row: (i, note) => [`O-${Math.floor(i / 3) + 1}`, String(i + 1), note, 'END'], rowCount: 48, firstChunkRow: 4, laterRow: 40,
        sent: bodies => (bodies as Array<{ orders: Array<{ items: Array<{ n: string; note: string; after: string }> }> }>)
            .flatMap(b => b.orders.flatMap(o => o.items.map(it => ({ n: it.n, note: it.note, after: it.after }))))
    }
];

describe('A batch sends each cell as it is in the file: commas, quotes, line breaks, spaces; in the first chunk and past it', function () {
    this.timeout(60_000);
    let tempDir: string;
    let server: StubServer;
    let pipeline: CorePipeline;
    let environment: RequestEnvironment;
    const report: string[] = [];

    beforeEach(async () => {
        tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'dbmn-values-'));
        server = await startStubServer({ status: 200, body: { ok: true } });
        environment = { id: 'env-stub', name: 'Stub API', baseUrl: server.url, authMethod: 'jwt' };
        pipeline = await buildCorePipeline(tempDir, environment, { token: 't' });
    });
    afterEach(async () => {
        pipeline?.close();
        await server.close();
        await fs.promises.rm(tempDir, { recursive: true, force: true });
    });
    after(() => console.log('\n' + report.join('\n')));

    for (const shape of SHAPES) {
        for (const [what, value, sentAs] of VALUES) {
            (NOT_YET.has(what) ? it.skip : it)(`${shape.name}: ${what} ("${value.replace('\n', '\\n')}"), in the first chunk and past it`, async () => {
                const csv = [shape.header, ...Array.from({ length: shape.rowCount }, (_, i) => shape.row(i, i === shape.firstChunkRow || i === shape.laterRow ? value : `plain-${i + 1}`))];
                const columnMappings = Object.fromEntries(shape.header.map(h => [h, h]));
                const prepared = await pipeline.preparation.prepareBatchTransactions({
                    endpoint: shape.endpoint, environment: environment.name, environmentId: environment.id, workspaceRoot: pipeline.workspaceRoot,
                    csvData: csv, columnMappings, batchConfig: { parallelProcessing: { enabled: true, maxConcurrency: THREADS } }, batchName: 'values'
                });
                await pipeline.engine.executeRecord(prepared.batchId!);
                const sent = shape.sent(server.requests.map(r => JSON.parse(r.body)));
                const at = (row: number) => sent.find(s => String(s.n) === String(row + 1));
                const first = at(shape.firstChunkRow), later = at(shape.laterRow);
                const fmt = (s?: { note: string; after?: string }) => (s ? JSON.stringify({ note: s.note, after: s.after }) : 'NOT SENT');
                report.push(`${shape.name} | ${what} | first chunk: ${fmt(first)} | past it: ${fmt(later)} | rows sent ${sent.length}/${shape.rowCount}`);
                expect({ first: first && { note: first.note, after: first.after }, later: later && { note: later.note, after: later.after }, rows: sent.length },
                    'sent as in the file').to.deep.equal({ first: { note: sentAs, after: 'END' }, later: { note: sentAs, after: 'END' }, rows: shape.rowCount });
            });
        }
    }
});
