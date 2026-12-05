// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Run API never sends the template as it was (James, 2026-12-04). 0.5.0 caught the JSON generator's failure and sent
 * the body as written, `{{…}}` and all. Now a body with variables that can't be filled stops: no request is created.
 * A body with no variables may still be sent as written.
 */
import { expect } from 'chai';
import * as sinon from 'sinon';
import { IndividualTransactionHandler } from '../../../../services/transaction-preparation/handlers/individual-transaction.handler';

describe('Run API: a body that could not be filled is not sent', () => {
    const endpoint = (body: string) => ({ id: 'e', name: 'E', path: '/x', method: 'POST' as const, headers: {}, queryParams: {}, body, dataLoadingConfig: { enabled: false, repeatableArrays: [] } });
    const context = (body: string) => ({ endpoint: endpoint(body), environment: 'T', organization: 'o', workspaceRoot: '/w', userParameters: { NAME: 'asdf' } });
    let creator: { createTransaction: sinon.SinonStub };
    let handler: IndividualTransactionHandler;
    let failing: sinon.SinonStub;

    beforeEach(() => {
        creator = { createTransaction: sinon.stub().resolves({ executionId: 'x', requestFilePath: '/r.json' }) };
        failing = sinon.stub().resolves({ success: false, error: "{{QTY:number int >0}} wasn't filled in, so nothing was sent.", metadata: {} });
        handler = new IndividualTransactionHandler(
            creator as never,
            { generateDirectoryPath: () => '/w/d', generateFileName: () => 'f.json' } as never,
            { generateSingleRowJson: failing } as never
        );
    });
    afterEach(() => sinon.restore());

    it('variables that could not be filled: it stops with the reason, and no request is made', async () => {
        let error: unknown;
        try { await handler.createTransaction(context('{"qty":"{{QTY:number int >0}}","name":"{{NAME}}"}') as never); } catch (e) { error = e; }
        expect(String(error)).to.contain("wasn't filled in, so nothing was sent");
        expect(creator.createTransaction.called).to.equal(false);
        // (and the generator was asked to refuse a variable left in: forSending)
        expect(failing.firstCall.args[1].forSending).to.equal(true);
    });

    it('a body with no variables is still sent as written when the generator fails', async () => {
        await handler.createTransaction(context('{"a":1}') as never);
        expect(creator.createTransaction.calledOnce).to.equal(true);
    });
});
