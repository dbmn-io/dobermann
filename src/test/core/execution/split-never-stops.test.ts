// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A split is there to find which rows of a failed request are bad, so every request it makes is sent: an error on one
 * never stops the batch, whatever "Stop on first error" says. A critical error (401) still does. And the stop message
 * names the request as the Console numbers it, not by how many this run has sent ("Transaction 1" for request 035).
 */
import { expect } from 'chai';
import { stub } from 'sinon';
import { BatchExecutionEngine } from '../../../services/execution/batch-execution-engine.service';
import { BatchExecutionEngineDependencies } from '../../../services/execution/batch-execution-engine.interface';
import { createMockLogger } from '../../helpers/logging/mock-logger';

interface State {
    batchId: string; status: string; totalMembers: number; completedMembers: number; successfulMembers: number;
    failedMembers: number; totalExecutionDuration: number; toleranceConfig?: { mode: 'absolute' | 'percentage'; limit: number };
}
interface Member { id: string; splitFromMemberId?: string; createdAt: string }
interface Result { success: boolean; duration: number; httpStatus: number; errorMessage: string }
interface Internals {
    batchStates: Map<string, State>;
    sendStatusUpdateToReport(batchId: string, status: string, errorMessage?: string): Promise<void>;
    executeSingleMember(batchId: string, batchState: State, batchMetadata: object, member: Member, progressCallback: undefined,
        token: undefined, activeExecutions: Map<string, Promise<void>>, memberIndex: number): Promise<void>;
}
const QUIET = ['logBatchEvent', 'broadcastBatchEvent', 'updateBatchMetadata', 'updateBatchStatusBar', 'sendMemberResultToReport',
    'recordMemberTelemetry', 'trackCompletion'] as const;

const bad: Result = { success: false, duration: 5, httpStatus: 400, errorMessage: 'HTTP 400: Bad Request' };
const unauthorised: Result = { success: false, duration: 5, httpStatus: 401, errorMessage: 'HTTP 401: Unauthorized' };

/** The batch as James had it: 34 requests, the last split into children 035–044. */
const batch: Member[] = [
    ...Array.from({ length: 34 }, (_, i) => ({ id: `r${i + 1}`, createdAt: new Date(2026, 11, 26, 9, 0, i).toISOString() })),
    ...Array.from({ length: 10 }, (_, i) => ({ id: `s${i + 1}`, splitFromMemberId: 'r34', createdAt: new Date(2026, 11, 26, 9, 5, i).toISOString() }))
];

/** Sends the members one after another, with "Stop on first error" on, as a run after the split does (counting from 1). */
async function run(members: Member[], results: Result[]) {
    const executeRecord = stub();
    results.forEach((r, i) => executeRecord.onCall(i).resolves({ ...r, executionId: members[i].id }));
    const deps = {
        executionMetadataService: { getBatchMemberExecutions: async () => [...batch].reverse() },
        executionService: { executeRecord }
    } as unknown as BatchExecutionEngineDependencies;
    const engine = new BatchExecutionEngine(deps, createMockLogger()) as unknown as Internals;
    const quiet = engine as unknown as Record<string, () => unknown>;
    for (const name of QUIET) stub(quiet, name).resolves();
    stub(quiet, 'closeRunSession').returns(0);
    const statuses = stub(engine, 'sendStatusUpdateToReport').resolves();
    const state: State = {
        batchId: 'b1', status: 'running', totalMembers: 44, completedMembers: 0, successfulMembers: 0,
        failedMembers: 0, totalExecutionDuration: 0, toleranceConfig: { mode: 'absolute', limit: 0 }
    };
    engine.batchStates.set('b1', state);
    for (let i = 0; i < members.length; i++) {
        await engine.executeSingleMember('b1', state, { environmentId: 'env-1' }, members[i], undefined, undefined, new Map(), i + 1);
    }
    return { state, executeRecord, stopped: statuses.getCalls().filter(c => c.args[1] === 'stopped') };
}

describe('Split sends every request it makes', () => {
    const children = batch.slice(34);

    it('"Stop on first error": a split request that fails does not stop the batch, and the rest are sent', async () => {
        const { state, stopped, executeRecord } = await run(children, children.map(() => bad));
        expect(stopped).to.have.length(0);
        expect(state.status).to.equal('running');
        expect(executeRecord.callCount).to.equal(10);
        expect(state.failedMembers).to.equal(10);
    });

    it('a critical error (401) from a split request still stops it', async () => {
        const { state, stopped } = await run(children.slice(0, 1), [unauthorised]);
        expect(state.status).to.equal('stopped');
        expect(stopped).to.have.length(1);
    });

    it('a request that was not split still stops at the first error', async () => {
        const { state, stopped } = await run(batch.slice(0, 1), [bad]);
        expect(state.status).to.equal('stopped');
        expect(stopped).to.have.length(1);
    });

    it('the stop message names the request as the Console numbers it, not by this run\'s count', async () => {
        // r34 sent again on its own (Reprocess): first of this run, but request #034 of the batch
        const { stopped } = await run([batch[33]], [bad]);
        expect(stopped[0].args[2]).to.equal('Batch stopped: request #034 failed - HTTP 400: Bad Request');
    });
});
