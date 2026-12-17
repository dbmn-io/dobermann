// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #62: a response a rule flags as a Warning shows with the errors, but never stops a run and
 * never uses up its error limit. Only an Error does.
 */
import { expect } from 'chai';
import { stub } from 'sinon';
import { BatchExecutionEngine } from '../../../services/execution/batch-execution-engine.service';
import { BatchExecutionEngineDependencies } from '../../../services/execution/batch-execution-engine.interface';
import { createMockLogger } from '../../helpers/logging/mock-logger';

interface ToleranceConfig { mode: 'absolute' | 'percentage'; limit: number }
interface State {
    batchId: string; status: string; totalMembers: number; completedMembers: number; successfulMembers: number;
    failedMembers: number; warningMembers?: number; totalExecutionDuration: number; toleranceConfig?: ToleranceConfig;
}
interface Result { success: boolean; executionId: string; duration: number; httpStatus: number; errorMessage: string; warning?: boolean }
interface Internals {
    batchStates: Map<string, State>;
    sendStatusUpdateToReport(batchId: string, status: string, errorMessage?: string): Promise<void>;
    executeSingleMember(batchId: string, batchState: State, batchMetadata: object, member: { id: string }, progressCallback: undefined,
        token: undefined, activeExecutions: Map<string, Promise<void>>, memberIndex: number): Promise<void>;
}
const QUIET = ['logBatchEvent', 'broadcastBatchEvent', 'updateBatchMetadata', 'updateBatchStatusBar', 'sendMemberResultToReport',
    'recordMemberTelemetry', 'trackCompletion'] as const;

const warning: Result = { success: false, executionId: 'm', duration: 5, httpStatus: 200, errorMessage: 'Not authorized', warning: true };
const error: Result = { success: false, executionId: 'm', duration: 5, httpStatus: 200, errorMessage: 'FailedCount is 1' };

/** Runs the results one after another through a batch with the given error limit. */
async function run(limit: number, results: Result[]) {
    const executeRecord = stub();
    results.forEach((r, i) => executeRecord.onCall(i).resolves({ ...r, executionId: `m${i + 1}` }));
    const deps = { executionMetadataService: {}, executionService: { executeRecord } } as unknown as BatchExecutionEngineDependencies;
    const engine = new BatchExecutionEngine(deps, createMockLogger()) as unknown as Internals;
    const quiet = engine as unknown as Record<string, () => unknown>;
    for (const name of QUIET) stub(quiet, name).resolves();
    stub(quiet, 'closeRunSession').returns(0);
    const statuses = stub(engine, 'sendStatusUpdateToReport').resolves();
    const state: State = {
        batchId: 'b1', status: 'running', totalMembers: 10, completedMembers: 0, successfulMembers: 0,
        failedMembers: 0, totalExecutionDuration: 0, toleranceConfig: { mode: 'absolute', limit }
    };
    engine.batchStates.set('b1', state);
    for (let i = 0; i < results.length; i++) {
        await engine.executeSingleMember('b1', state, { environmentId: 'env-1' }, { id: `m${i + 1}` }, undefined, undefined, new Map(), i + 1);
    }
    return { state, stopped: statuses.getCalls().filter(c => c.args[1] === 'stopped') };
}

describe('A Warning never stops a run (#62)', () => {
    it('"stop at the first error": Warnings are counted with the errors and the run carries on', async () => {
        const { state, stopped } = await run(0, [warning, warning, warning]);
        expect(state.status).to.equal('running');
        expect(state.failedMembers).to.equal(3);
        expect(state.warningMembers).to.equal(3);
        expect(stopped).to.have.length(0);
    });

    it('"stop at the first error": an Error after Warnings still stops it, at the Error', async () => {
        const { state, stopped } = await run(0, [warning, error]);
        expect(state.status).to.equal('stopped');
        expect(stopped).to.have.length(1);
        expect(stopped[0].args[2]).to.equal('Batch stopped: Transaction 2 failed - FailedCount is 1');
    });

    it('an error limit of 1: Warnings use none of it, so a first Error is still within it', async () => {
        const { state, stopped } = await run(1, [warning, warning, error]);
        expect(state.status).to.equal('running');
        expect(stopped).to.have.length(0);
    });
});
