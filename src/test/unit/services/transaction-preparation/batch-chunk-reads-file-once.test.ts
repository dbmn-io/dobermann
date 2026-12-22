// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Issue #25: a running batch held the web app's page for most of the run (140 long tasks, 38.8 s of 60 s, on 1,000
 * requests from a 67,000-row file). Each chunk of 2 × threads requests read the batch's whole input file again,
 * parsed every line of it, and worked out every request's rows again, to take the next few. In the web app that is
 * on the page's own thread, so the Console could not draw while it scrolled.
 *
 * Now the file's rows, and the rows of each request, are kept between a batch's chunks: read and worked out once,
 * let go when preparation is complete, the batch is cancelled, another batch's file is asked for, or nothing has
 * asked for a while.
 */
import { expect } from 'chai';
import { stub, useFakeTimers } from 'sinon';
import { TransactionPreparationService } from '../../../../services/transaction-preparation/transaction-preparation.service';
import { JsonGenerator } from '../../../../data-loading/json-generator';
import { createMockLogger } from '../../../helpers/logging/mock-logger';

const TEMPLATE = JSON.stringify({ sku: '{{sku:string}}', quantity: '{{quantity:number}}' });
const csvOf = (rows: number, prefix = 'SKU'): string[][] => [['sku', 'quantity'], ...Array.from({ length: rows }, (_, i) => [`${prefix}-${i + 1}`, String(i + 1)])];

/** A service on batches whose state moves as chunks are prepared (as the stored batch's does). */
function serviceWith(files: Record<string, string[][]>) {
    const sent: Array<{ sku: string }> = [];
    const reads: string[] = [];
    const batches = new Map<string, any>();
    const batch = (id: string) => {
        if (!batches.has(id)) {
            const rows = files[`/ws/${id}/input.csv`].length - 1;
            batches.set(id, {
                preparationState: { totalRows: rows, totalTransactions: rows, preparedTransactions: 0, nextCsvRowIndex: 1, chunkSize: 4, isComplete: false },
                requestFile: `/ws/${id}/input.csv`, endpointConfig: { id: 'ep-1', body: TEMPLATE, dataLoadingConfig: { repeatableArrays: [] } },
                batchConfiguration: { parallelProcessing: { enabled: true, maxConcurrency: 2 } }, environment: 'local'
            });
        }
        return batches.get(id);
    };
    const analyse = stub().resolves({});
    // (each request's rows, under the file's headings: as the real helper gives them)
    const group = stub().callsFake((rows: string[][]) => rows.slice(1).map(r => [rows[0], r]));
    const deps: any = {
        jsonGenerator: new JsonGenerator(),
        batchMemberHandler: { createTransaction: stub().callsFake(async (args: any) => { sent.push(args.preGeneratedJson); return { executionId: `m${sent.length}`, requestFilePath: '/ws/b/r.json' }; }) },
        executionMetadataService: {
            updateExecution: stub().callsFake(async (id: string, change: any) => { Object.assign(batch(id), change); }),
            getExecution: stub().callsFake(async (id: string) => batch(id))
        },
        arrayRepetitionHelper: { analyzeArrayRepetition: analyse, groupRowsForTransactions: group },
        executionLoggingService: { logBatchEvent: stub().resolves() }, transactionCreator: {}
    };
    const service = new TransactionPreparationService(deps, createMockLogger());
    (service as any).readCsvFromFile = async (path: string) => { reads.push(path); return files[path]; };
    return { service, sent, reads, analyse, group, batch };
}

describe('A batch\'s input file is read once for all its chunks (Issue #25)', () => {
    it('five chunks of a batch: the file is read once, and its requests worked out once', async () => {
        const { service, reads, analyse, group, sent } = serviceWith({ '/ws/b/input.csv': csvOf(20) });
        for (let chunk = 0; chunk < 5; chunk++) expect(await service.prepareNextChunk('b'), `chunk ${chunk + 1}`).to.equal(4);
        expect(reads).to.deep.equal(['/ws/b/input.csv']);
        expect(analyse.callCount).to.equal(1);
        expect(group.callCount).to.equal(1);
        // ...and every row was sent once, in the file's order
        expect(sent.map(body => body.sku)).to.deep.equal(Array.from({ length: 20 }, (_, i) => `SKU-${i + 1}`));
    });

    it('preparation complete: the rows are let go', async () => {
        const { service, batch } = serviceWith({ '/ws/b/input.csv': csvOf(8) });
        await service.prepareNextChunk('b');
        expect((service as any).keptInput, 'kept between chunks').to.not.equal(null);
        await service.prepareNextChunk('b');
        expect(batch('b').preparationState.isComplete).to.equal(true);
        expect((service as any).keptInput, 'let go once every request is prepared').to.equal(null);
    });

    it('cancelled: the rows are let go', async () => {
        const { service } = serviceWith({ '/ws/b/input.csv': csvOf(20) });
        await service.prepareNextChunk('b');
        service.cancelBatchPreparation('b');
        expect((service as any).keptInput).to.equal(null);
    });

    it('another batch\'s file: that one is kept instead (one file\'s rows at a time), and each batch still gets its own rows', async () => {
        const { service, reads, sent } = serviceWith({ '/ws/b/input.csv': csvOf(20, 'B'), '/ws/c/input.csv': csvOf(20, 'C') });
        await service.prepareNextChunk('b');
        await service.prepareNextChunk('c');
        await service.prepareNextChunk('c');
        await service.prepareNextChunk('b');
        expect(reads).to.deep.equal(['/ws/b/input.csv', '/ws/c/input.csv', '/ws/b/input.csv']);
        expect(sent.map(body => body.sku)).to.deep.equal(['B-1', 'B-2', 'B-3', 'B-4', 'C-1', 'C-2', 'C-3', 'C-4', 'C-5', 'C-6', 'C-7', 'C-8', 'B-5', 'B-6', 'B-7', 'B-8']);
    });

    it('nothing asked for a while (a paused batch): the rows are let go, and read again when it goes on', async () => {
        const clock = useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        try {
            const { service, reads } = serviceWith({ '/ws/b/input.csv': csvOf(20) });
            await service.prepareNextChunk('b');
            clock.tick(20_000);
            await service.prepareNextChunk('b');
            expect(reads, 'still kept 20 s on').to.have.lengthOf(1);
            clock.tick(61_000);
            expect((service as any).keptInput).to.equal(null);
            expect(await service.prepareNextChunk('b')).to.equal(4);
            expect(reads).to.have.lengthOf(2);
        } finally {
            clock.restore();
        }
    });
});
