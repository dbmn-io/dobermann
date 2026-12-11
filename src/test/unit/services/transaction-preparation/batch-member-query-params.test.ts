// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Run Batch fills a row's values into the query parameters, as it does the path.
 * Before this, `barcode={{barcode}}` went out as the literal `{{barcode}}` on every row,
 * while Run API filled it in.
 */
import { expect } from 'chai';
import * as sinon from 'sinon';
import { BatchMemberTransactionHandler } from '../../../../services/transaction-preparation/handlers/batch-member-transaction.handler';
import { TransactionHandlerContext } from '../../../../services/transaction-preparation/handlers/transaction-handler.interface';

describe('BatchMemberTransactionHandler: row values in query parameters', () => {
    let creator: { createTransaction: sinon.SinonStub };
    let handler: BatchMemberTransactionHandler;

    beforeEach(() => {
        creator = { createTransaction: sinon.stub().resolves({ executionId: 'e1', requestFilePath: '/r.json' }) };
        const paths = { generateDirectoryPath: sinon.stub().returns('/ws/batch'), generateFileName: sinon.stub().returns('transaction-001.json') };
        handler = new BatchMemberTransactionHandler(creator as never, paths as never, {} as never, {} as never);
    });
    afterEach(() => sinon.restore());

    function context(queryParams: Record<string, unknown>, extra: Partial<TransactionHandlerContext> = {}): TransactionHandlerContext {
        return {
            endpoint: { id: 'ep', name: 'Items by barcode', method: 'GET', path: '/items/byBarcode', headers: {}, queryParams } as never,
            environment: 'TEST', organization: 'org', workspaceRoot: '/ws', batchId: 'b1', transactionIndex: 0,
            csvRowData: [['Barcode', 'Other'], ['00123 A&B', 'x']],
            columnMappings: { barcode: 'Barcode' },
            preGeneratedJson: {},
            ...extra
        } as TransactionHandlerContext;
    }
    const sentQuery = () => creator.createTransaction.firstCall.args[0].endpoint.queryParams;

    it('fills {{barcode}} from the row, leaving the A8 paging parameters for paging', async () => {
        await handler.createTransaction(context({
            barcode: { enabled: true, value: '{{barcode}}' },
            page: { enabled: true, value: '{{A8:PAGE:0:header.totalCount}}' },
            size: { enabled: true, value: '{{A8:SIZE:100}}' }
        }));
        expect(sentQuery()).to.deep.equal({
            barcode: { enabled: true, value: '00123 A&B' },
            page: { enabled: true, value: '{{A8:PAGE:0:header.totalCount}}' },
            size: { enabled: true, value: '{{A8:SIZE:100}}' }
        });
    });

    it('fills plain string parameters, and a typed {{name:type}} one', async () => {
        await handler.createTransaction(context({ barcode: '{{barcode:string}}', fixed: 'yes' }));
        expect(sentQuery()).to.deep.equal({ barcode: '00123 A&B', fixed: 'yes' });
    });

    it('fills the other parameters alongside a repeated one (#108)', async () => {
        await handler.createTransaction(context({}, { queryParams: { ids: '1,2', barcode: '{{barcode}}' } }));
        expect(sentQuery()).to.deep.equal({ ids: '1,2', barcode: '00123 A&B' });
    });
});
