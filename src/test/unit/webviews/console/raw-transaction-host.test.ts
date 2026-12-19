// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Host side of the Raw transaction card (Issues #306, #296):
 * - Reprocess on a batch member reprocesses it in its batch; on an
 *   individual transaction (no batch) it re-runs the transaction in place.
 * - A request file holding `{}` reads back as no body.
 */
import { expect } from 'chai';
import * as sinon from 'sinon';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ConsoleController } from '../../../../screens/console/console.controller';
import { ScreenSession } from '../../../../screens/screen-session';
import { ServiceTokens } from '../../../../container/service-container.interface';
import { ExecutionServiceTokens } from '../../../../container/execution-service-registry';

describe('Console host: Raw transaction card (Issues #306, #296)', () => {
    let sandbox: sinon.SinonSandbox;
    let services: Map<unknown, unknown>;
    let manager: ConsoleController;

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        services = new Map();
        // The Console's services, looked up as the tests set them
        const ports = {
            get metadata() { return services.get(ExecutionServiceTokens.ExecutionMetadataService); },
            get batchEngine() { return services.get(ServiceTokens.BatchExecutionEngine); },
            get endpoints() { return services.get(ServiceTokens.EndpointManager); },
            state: { get: sandbox.stub(), update: sandbox.stub() },
            logger: { log: () => undefined, error: () => undefined },
            toast: { info: sandbox.stub(), warn: sandbox.stub(), error: sandbox.stub() }
        };
        const session = new ScreenSession({ post: () => undefined }, { openExternal: () => undefined });
        manager = new ConsoleController(session, ports as any, { type: 'individual', responseFiles: [] } as any);
    });

    afterEach(() => sandbox.restore());

    describe('retryMember', () => {
        it('reprocesses a batch member in its batch', async () => {
            const reprocessMembersInBatch = sandbox.stub().resolves(1);
            services.set(ServiceTokens.BatchExecutionEngine, { reprocessMembersInBatch });
            const rerun = sandbox.stub(manager as any, 'handleRerunTransaction').resolves({ success: true });

            await (manager as any).handleRetryMember({ type: 'retryMember', correlationId: 'c1', payload: { executionId: 'm-7', batchId: 'batch-1' } });

            expect(reprocessMembersInBatch.calledOnceWith('batch-1', ['m-7'])).to.equal(true);
            expect(rerun.called).to.equal(false);
        });

        it('re-runs an individual transaction in place (it has no batch)', async () => {
            const reprocessMembersInBatch = sandbox.stub().resolves(0);
            services.set(ServiceTokens.BatchExecutionEngine, { reprocessMembersInBatch });
            const rerun = sandbox.stub(manager as any, 'handleRerunTransaction').resolves({ success: true });

            await (manager as any).handleRetryMember({ type: 'retryMember', correlationId: 'c2', payload: { executionId: 'exec-1', batchId: '' } });

            expect(rerun.calledOnce).to.equal(true);
            expect(rerun.firstCall.args[0].payload).to.deep.equal({ executionId: 'exec-1' });
            expect(reprocessMembersInBatch.called).to.equal(false);
        });

        // James, 2026-12-19: a failed request's JSON edited in the transaction window and sent again
        it('sends an edited request in its batch, the JSON passed to the engine', async () => {
            const reprocessMembersInBatch = sandbox.stub().resolves(1);
            services.set(ServiceTokens.BatchExecutionEngine, { reprocessMembersInBatch });

            await (manager as any).handleRetryMember({ type: 'retryMember', correlationId: 'c3', payload: { executionId: 'm-7', batchId: 'batch-1', body: '{"qty":5}' } });

            expect(reprocessMembersInBatch.calledOnce).to.equal(true);
            expect(reprocessMembersInBatch.firstCall.args).to.deep.equal(['batch-1', ['m-7'], { body: '{"qty":5}' }]);
        });

        it('sends an edited single run on its own, with its JSON', async () => {
            const rerun = sandbox.stub(manager as any, 'handleRerunTransaction').resolves({ success: true });

            await (manager as any).handleRetryMember({ type: 'retryMember', correlationId: 'c4', payload: { executionId: 'exec-1', batchId: '', body: '[1]' } });

            expect(rerun.firstCall.args[0].payload).to.deep.equal({ executionId: 'exec-1', body: '[1]' });
        });

        it('sends nothing when the edit is not JSON, and says why', async () => {
            const reprocessMembersInBatch = sandbox.stub().resolves(1);
            services.set(ServiceTokens.BatchExecutionEngine, { reprocessMembersInBatch });
            const rerun = sandbox.stub(manager as any, 'handleRerunTransaction').resolves({ success: true });

            await (manager as any).handleRetryMember({ type: 'retryMember', correlationId: 'c5', payload: { executionId: 'm-7', batchId: 'batch-1', body: '{"qty":' } });

            expect(reprocessMembersInBatch.called).to.equal(false);
            expect(rerun.called).to.equal(false);
            const toast = (manager as any).ports.toast.error as sinon.SinonStub;
            expect(String(toast.firstCall.args[0])).to.match(/isn't valid JSON/);
        });
    });

    describe('getNewToken: the environment the request went to signs in again, by its own sign-in', () => {
        const withEnvironment = (environment: { id: string; name: string; authMethod: string }) => {
            services.set(ExecutionServiceTokens.ExecutionMetadataService, { getExecution: sandbox.stub().resolves({ id: 'batch-1', environmentId: environment.id }) });
            const ports = (manager as any).ports;
            Object.defineProperty(ports, 'environments', { value: { getEnvironment: sandbox.stub().resolves(environment), getAllEnvironments: sandbox.stub().resolves([environment]) }, configurable: true });
            const requestNewToken = sandbox.stub().resolves();
            Object.defineProperty(ports, 'oauth', { value: { requestNewToken }, configurable: true });
            const openEnvironment = sandbox.stub().resolves();
            Object.defineProperty(ports, 'host', { value: { ...ports.host, openEnvironment }, configurable: true });
            return { requestNewToken, openEnvironment, toast: ports.toast };
        };

        it('OAuth: a new token asked for, as the environment\'s Request new token does', async () => {
            const { requestNewToken, openEnvironment } = withEnvironment({ id: 'env-1', name: 'Dev', authMethod: 'oauth' });
            await (manager as any).handleGetNewToken({ type: 'getNewToken', correlationId: 't1', payload: { executionId: 'm-1', batchId: 'batch-1' } });
            expect(requestNewToken.firstCall.args).to.deep.equal(['env-1']);
            expect(openEnvironment.called).to.equal(false);
        });

        it('a token typed in (JWT): the environment opened to put a new one in', async () => {
            const { requestNewToken, openEnvironment } = withEnvironment({ id: 'env-2', name: 'Test', authMethod: 'jwt' });
            await (manager as any).handleGetNewToken({ type: 'getNewToken', correlationId: 't2', payload: { executionId: 'm-1', batchId: 'batch-1' } });
            expect(openEnvironment.firstCall.args).to.deep.equal(['env-2']);
            expect(requestNewToken.called).to.equal(false);
        });
    });

    describe('splitMember (James, 2026-12-19: Split on one request, no confirm)', () => {
        it('splits the one request in its batch', async () => {
            const reprocessBatch = sandbox.stub().resolves('batch-1');
            services.set(ServiceTokens.BatchExecutionEngine, { reprocessBatch });
            services.set(ExecutionServiceTokens.ExecutionMetadataService, { getExecution: sandbox.stub().resolves({ id: 'batch-1' }) });

            await (manager as any).handleSplitMember({ type: 'splitMember', correlationId: 's1', payload: { executionId: 'm-3', batchId: 'batch-1' } });

            expect(reprocessBatch.firstCall.args).to.deep.equal(['batch-1', 'SPLIT', ['m-3']]);
        });

        describe('Reprocess on a request that holds several records asks: sent again, or split', () => {
            const many = async () => {
                const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbmn-reprocess-ask-'));
                const requestFile = path.join(dir, 'member-request.json');
                const { writeRunFile } = require('../../../../services/run-content/run-content-store');
                writeRunFile(requestFile, JSON.stringify([{ sku: 'A' }, { sku: 'B' }]));
                const reprocessBatch = sandbox.stub().resolves('batch-1');
                const reprocessMembersInBatch = sandbox.stub().resolves(1);
                services.set(ServiceTokens.BatchExecutionEngine, { reprocessBatch, reprocessMembersInBatch });
                services.set(ExecutionServiceTokens.ExecutionMetadataService, {
                    getExecution: sandbox.stub().callsFake(async (id: string) => id === 'batch-1' ? { id: 'batch-1' } : { id, requestFile })
                });
                sandbox.stub(manager as any, 'ensureBatchAuthenticated').resolves(true);
                return { reprocessBatch, reprocessMembersInBatch, dir };
            };
            const asked = (how: string | null) => sandbox.stub((manager as any).session, 'showModal').resolves(how ? { actionId: 'next', fields: { how } } : { actionId: 'cancel', fields: {} });

            it('Split array splits it', async () => {
                const { reprocessBatch, reprocessMembersInBatch, dir } = await many();
                const modal = asked('SPLIT');
                await (manager as any).handleRetryMember({ type: 'retryMember', correlationId: 'r1', payload: { executionId: 'm-3', batchId: 'batch-1', n: 3 } });
                expect(modal.firstCall.args[0].title).to.equal('Reprocess request #003');
                expect(modal.firstCall.args[0].fields[0].options.map((o: { value: string; icon: string }) => [o.value, o.icon])).to.deep.equal([['AGAIN', 'refresh-cw'], ['SPLIT', 'split']]);
                expect(reprocessBatch.firstCall.args).to.deep.equal(['batch-1', 'SPLIT', ['m-3']]);
                expect(reprocessMembersInBatch.called).to.equal(false);
                fs.rmSync(dir, { recursive: true, force: true });
            });

            it('Send it again sends it, and Cancel sends nothing', async () => {
                const { reprocessBatch, reprocessMembersInBatch, dir } = await many();
                const modal = asked('AGAIN');
                await (manager as any).handleRetryMember({ type: 'retryMember', correlationId: 'r2', payload: { executionId: 'm-3', batchId: 'batch-1' } });
                expect(reprocessMembersInBatch.firstCall.args).to.deep.equal(['batch-1', ['m-3'], {}]);
                modal.resolves({ actionId: 'cancel', fields: {} });
                await (manager as any).handleRetryMember({ type: 'retryMember', correlationId: 'r3', payload: { executionId: 'm-3', batchId: 'batch-1' } });
                expect(reprocessMembersInBatch.callCount).to.equal(1);
                expect(reprocessBatch.called).to.equal(false);
                fs.rmSync(dir, { recursive: true, force: true });
            });
        });

        it('splits a single run: a request per record under it, each sent, what failed said', async () => {
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbmn-split-single-'));
            const requestFile = path.join(dir, 'single-request.json');
            const { writeRunFile, readRunFile, forgetRunArchives } = require('../../../../services/run-content/run-content-store');
            writeRunFile(requestFile, JSON.stringify([{ sku: 'A', uom: 'EA' }, { sku: 'B', uom: 'XX' }]));
            const stored: Array<{ id: string; batchId: string; executionType: string; requestFile: string }> = [];
            const updateExecution = sandbox.stub().resolves();
            services.set(ExecutionServiceTokens.ExecutionMetadataService, {
                getExecution: sandbox.stub().resolves({ id: 'run-1', executionType: 'individual', status: 'error', requestFile, environment: 'Training Ground' }),
                storeBatchExecution: async (m: any) => { stored.push(m); return { success: true }; },
                updateExecution
            });
            const executeRequests = sandbox.stub().callsFake(async (ids: string[]) => ids.map((executionId, i) => ({ executionId, success: i === 0 })));
            const ports = (manager as any).ports;
            Object.defineProperty(ports, 'individualEngine', { value: { executeRequests }, configurable: true });
            Object.defineProperty(ports, 'transactionCreator', { value: {}, configurable: true });

            await (manager as any).handleSplitMember({ type: 'splitMember', correlationId: 's3', payload: { executionId: 'run-1', batchId: '' } });

            expect(stored.map(m => [m.batchId, m.executionType])).to.deep.equal([['run-1', 'batch_member'], ['run-1', 'batch_member']]);
            expect(JSON.parse(readRunFile(stored[1].requestFile))).to.deep.equal([{ sku: 'B', uom: 'XX' }]);
            expect(executeRequests.firstCall.args[0]).to.deep.equal(stored.map(m => m.id));
            expect(updateExecution.calledWithMatch('run-1', { status: 'split' })).to.equal(true);
            expect(String((ports.toast.error as sinon.SinonStub).firstCall.args[0])).to.equal('Split into 2 requests: 1 failed');
            forgetRunArchives(dir);
            fs.rmSync(dir, { recursive: true, force: true });
        });

        it('never splits a paginated batch\'s page', async () => {
            const reprocessBatch = sandbox.stub().resolves('batch-1');
            services.set(ServiceTokens.BatchExecutionEngine, { reprocessBatch });
            services.set(ExecutionServiceTokens.ExecutionMetadataService, {
                getExecution: sandbox.stub().resolves({ id: 'batch-1', endpointConfig: { method: 'GET', path: '/items', queryParams: { page: '{{A8:PAGE:1}}' } } })
            });

            await (manager as any).handleSplitMember({ type: 'splitMember', correlationId: 's2', payload: { executionId: 'm-3', batchId: 'batch-1' } });

            expect(reprocessBatch.called).to.equal(false);
            expect(String(((manager as any).ports.toast.error as sinon.SinonStub).firstCall.args[0])).to.match(/Paginated batches cannot be split/);
        });
    });

    describe('Input export with the Status filter (Issue #304)', () => {
        const input = ['A', 'B', 'C', 'D', 'E'].map(sku => ({ sku }));
        const extract = async (filter?: string) => {
            services.set(ExecutionServiceTokens.ExecutionMetadataService, {
                getBatchMemberExecutions: sandbox.stub().resolves([
                    { id: 'm-1', rowStart: 1, rows: 2, status: 'completed' },
                    { id: 'm-2', rowStart: 3, rows: 2, status: 'error' }
                ])
            });
            (manager as any).loadedRawData = { inputData: input, responses: [] };
            (manager as any).currentConfig = { batchId: 'batch-1', endpointId: 'ep-1' };
            const view = { name: 'All Columns', rowBasis: 'root', columns: [{ id: 'Result', source: 'current' }, { id: 'sku', source: 'current' }] };
            return (manager as any).extractTabData('input', null, undefined, undefined, view, filter);
        };

        it('exports only the rows with the chosen result, with their Result', async () => {
            const tabData = await extract('error');
            expect(tabData.data).to.deep.equal([{ Result: 'Error', sku: 'C' }, { Result: 'Error', sku: 'D' }]);
        });

        it('exports every row with its Result when the filter is All', async () => {
            const tabData = await extract('all');
            expect(tabData.data.map((r: any) => r.Result)).to.deep.equal(['Completed', 'Completed', 'Error', 'Error', 'Not processed']);
        });
    });

    describe('get_raw_transaction_content', () => {
        let dir: string;
        beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbmn-raw-')); });
        afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

        const contentFor = async (requestBody: string) => {
            const requestFile = path.join(dir, 'transaction-001-request.json');
            fs.writeFileSync(requestFile, requestBody);
            services.set(ExecutionServiceTokens.ExecutionMetadataService, {
                getExecution: sandbox.stub().resolves({ id: 'exec-1', requestFile })
            });
            const response = await (manager as any).handleGetRawTransactionContent({
                type: 'console.get_raw_transaction_content', correlationId: 'c3', payload: { executionIds: ['exec-1'] }
            });
            return response.data.contents[0].requestContent;
        };

        it('reads `{}` back as no body', async () => {
            expect(await contentFor('{}')).to.equal('');
            expect(await contentFor('  {\n}\n')).to.equal('');
        });

        it('keeps a real body, formatted', async () => {
            expect(await contentFor('{"sku":"A"}')).to.equal('{\n  "sku": "A"\n}');
        });
    });
});
