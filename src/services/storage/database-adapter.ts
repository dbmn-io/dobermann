// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { BatchMemberFile, BatchMemberLogRow, BatchMemberRequestRow } from './execution-storage.interface';
import { Event, EventEmitter } from '../../platform/events';
import { SqlJsExecutionStorage } from './sqljs-execution-storage.service';
import { ExecutionMetadata, ExecutionFilters, TableOptions, ExecutionStats } from '../../storage/execution-metadata';
import { APIEndpointConfig } from '../../data-loading/types';
import { ExecutionLinkInput, ExecutionLinks } from '../chain/chain-types';
import type { RunValuesEntry, RunValuesEntryInput, RunValuesKind, RunValuesTable } from '../run-values/run-values-table';
import type { RunInput, RunInputsTable } from '../run-values/recent-runs';

/**
 * Adapter to make database storage compatible with SimpleExecutionMetadataManager interface
 * GitHub Issue #102: Database migration - Phase 1 integration
 * GitHub Issue #109: Migrated to sql.js for cross-platform compatibility
 *
 * This adapter allows database storage to be used as a drop-in replacement
 * for SimpleExecutionMetadataManager without changing existing code.
 */
export class DatabaseAdapter implements RunValuesTable, RunInputsTable {
    private storage: SqlJsExecutionStorage;
    private _onExecutionChanged: EventEmitter<ExecutionMetadata>;
    public readonly onExecutionChanged: Event<ExecutionMetadata>;

    /** Issue #324: takes the storage (in VS Code, `createVsCodeExecutionStorage(context)`). */
    constructor(storage: SqlJsExecutionStorage) {
        this.storage = storage;
        this._onExecutionChanged = new EventEmitter<ExecutionMetadata>();
        this.onExecutionChanged = this._onExecutionChanged.event;
    }

    async initialize(): Promise<void> {
        await this.storage.initialize();
    }

    async createExecution(metadata: Omit<ExecutionMetadata, 'id'>): Promise<string> {
        const id = await this.storage.createExecution(metadata);

        // Fire event for compatibility
        const execution = await this.storage.getExecution(id);
        if (execution) {
            this._onExecutionChanged.fire(execution);
        }

        return id;
    }

    async createExecutionFromEndpoint(
        endpointConfig: APIEndpointConfig,
        environment: string,
        organization?: string,
        batchId?: string,
        executionType?: 'individual' | 'batch' | 'batch_member',
        rowStart?: number,
        rows?: string
    ): Promise<string> {
        // Convert endpoint config to execution metadata
        const metadata: Omit<ExecutionMetadata, 'id'> = {
            // Use provided executionType, or infer from batchId (fallback logic)
            executionType: executionType || (batchId ? 'batch_member' as const : 'individual' as const),
            // Use provided rows value, or default to '1'
            rows: rows || '1',
            environment,
            environmentId: environment, // Always populate environmentId (matches JSON version)
            organization,
            endpointId: endpointConfig.id || `endpoint-${Date.now()}`,
            endpointName: endpointConfig.name,
            endpointMethod: endpointConfig.method || 'POST',
            endpointPath: endpointConfig.path,
            batchId,
            // NEW: Add rowStart field if provided (1-based CSV row index)
            rowStart: rowStart,
            // GitHub Issue #110: INSERT with 'preparing' to prevent race condition
            // Status will be updated to 'pending' after files are created
            status: 'preparing',
            createdAt: new Date()
        };

        const id = await this.createExecution(metadata);
        return id;
    }

    async updateExecution(id: string, updates: Partial<ExecutionMetadata>): Promise<void> {
        await this.storage.updateExecution(id, updates);

        // Fire event for compatibility
        const execution = await this.storage.getExecution(id);
        if (execution) {
            this._onExecutionChanged.fire(execution);
        }
    }

    async bulkUpdateExecutions(updates: Array<{ id: string; updates: Partial<ExecutionMetadata> }>): Promise<void> {
        await this.storage.bulkUpdateExecutions(updates);

        // Fire events for all updated executions
        for (const update of updates) {
            const execution = await this.storage.getExecution(update.id);
            if (execution) {
                this._onExecutionChanged.fire(execution);
            }
        }
    }

    async getExecution(id: string): Promise<ExecutionMetadata | null> {
        return this.storage.getExecution(id);
    }

    async getExecutions(filters?: ExecutionFilters): Promise<ExecutionMetadata[]> {
        return this.storage.getExecutions(filters);
    }

    async getExecutionTable(options?: TableOptions): Promise<any> {
        return this.storage.getExecutionTable(options);
    }

    async getExecutionStats(): Promise<ExecutionStats> {
        return this.storage.getExecutionStats();
    }

    async deleteExecution(id: string): Promise<void> {
        const gone = await this.storage.getExecution(id).catch(() => null);
        await this.storage.deleteExecution(id);
        this.told(gone);
    }

    async deleteExecutions(ids: string[]): Promise<number> {
        const gone = await Promise.all(ids.map(id => this.storage.getExecution(id).catch(() => null)));
        const count = await this.storage.deleteExecutions(ids);
        gone.forEach(execution => this.told(execution));
        return count;
    }

    /**
     * Tell whoever listens (the Hub: History, the header's activity chip) that this run changed, was made or went.
     * Every write of a run says so, not only createExecution and updateExecution: a paused batch deleted from its
     * Console left the header saying "1 paused" (James, 2026-12-07), and a batch marked failed by the batch-level
     * writes could leave it saying "running". A deleted run is sent as it was; the listener reads the history again.
     */
    private told(execution: ExecutionMetadata | null): void {
        if (execution) this._onExecutionChanged.fire(execution);
    }

    private async tell(id: string): Promise<void> {
        this.told(await this.storage.getExecution(id).catch(() => null));
    }

    async searchExecutionBodies(ids: string[], term: string, stopped?: () => boolean): Promise<string[]> {
        return this.storage.searchExecutionBodies(ids, term, stopped);
    }

    // Batch-specific methods
    async createBatch(metadata: Omit<ExecutionMetadata, 'id'>): Promise<string> {
        const id = await this.storage.createBatch(metadata);
        await this.tell(id);
        return id;
    }

    async updateBatch(batchId: string, updates: Partial<ExecutionMetadata>): Promise<void> {
        await this.storage.updateBatch(batchId, updates);
        await this.tell(batchId);
    }

    async getBatchExecution(batchId: string): Promise<ExecutionMetadata | null> {
        return this.storage.getBatchExecution(batchId);
    }

    async deleteBatch(batchId: string): Promise<void> {
        const gone = await this.storage.getExecution(batchId).catch(() => null);
        await this.storage.deleteBatch(batchId);
        this.told(gone);
    }

    async storeBatchExecution(batchExecution: ExecutionMetadata): Promise<{ success: boolean; errorMessage?: string }> {
        const result = await this.storage.storeBatchExecution(batchExecution);
        if (result.success) await this.tell(batchExecution.id);
        return result;
    }

    async updateBatchExecution(batchId: string, updates: Partial<ExecutionMetadata>): Promise<void> {
        await this.storage.updateBatchExecution(batchId, updates);
        await this.tell(batchId);
    }

    async storeBatchResumptionData(batchId: string, resumptionData: any): Promise<void> {
        return this.storage.storeBatchResumptionData(batchId, resumptionData);
    }

    async getBatchResumptionData(batchId: string): Promise<any | null> {
        return this.storage.getBatchResumptionData(batchId);
    }

    // Filtered query methods
    async getIndividualExecutions(): Promise<ExecutionMetadata[]> {
        return this.storage.getIndividualExecutions();
    }

    async getBatchExecutions(): Promise<ExecutionMetadata[]> {
        return this.storage.getBatchExecutions();
    }

    async getBatchMemberExecutions(batchId: string): Promise<ExecutionMetadata[]> {
        return this.storage.getBatchMemberExecutions(batchId);
    }

    async countBatchMembersByStatus(batchId: string, options?: { warnings?: boolean }): Promise<Record<string, number>> {
        return this.storage.countBatchMembersByStatus(batchId, options);
    }

    async getBatchMemberFiles(batchId: string): Promise<BatchMemberFile[]> {
        return this.storage.getBatchMemberFiles(batchId);
    }

    /** Dobermann issue 7: a slice of a batch's requests, as the Logs screen shows them. */
    async getBatchMemberLogRows(batchId: string, offset: number, limit: number): Promise<BatchMemberLogRow[]> {
        return this.storage.getBatchMemberLogRows(batchId, offset, limit);
    }

    /** #466: a batch's requests, only what the Console's Requests tab reads. */
    async getBatchMemberRequestRows(batchId: string): Promise<BatchMemberRequestRow[]> {
        return this.storage.getBatchMemberRequestRows(batchId);
    }

    /** What runs were given (services/run-values): kept with the runs. */
    async addRunValues(entry: RunValuesEntryInput): Promise<string> {
        return this.storage.addRunValues(entry);
    }

    async listRunValues(kind: RunValuesKind, options: { limit: number; endpointId?: string }): Promise<RunValuesEntry[]> {
        return this.storage.listRunValues(kind, options);
    }

    /** Batches and where their input is (run-values/recent-runs). */
    async listRunInputs(of: { endpointId: string; variantId?: string }, limit: number): Promise<RunInput[]> {
        return this.storage.listRunInputs(of, limit);
    }

    async dropRunValues(ids: string[]): Promise<void> {
        return this.storage.dropRunValues(ids);
    }

    /** GitHub Issue #247 */
    async addExecutionLink(link: ExecutionLinkInput): Promise<string> {
        return this.storage.addExecutionLink(link);
    }

    /** GitHub Issue #247 */
    async getExecutionLinks(executionId: string): Promise<ExecutionLinks> {
        return this.storage.getExecutionLinks(executionId);
    }

    async getActiveQueue(): Promise<ExecutionMetadata[]> {
        return this.storage.getActiveQueue();
    }

    /**
     * Every run, newest first: each individual run and each batch, never a batch's requests (the
     * Hub's History, Add a view, the Console's runs to compare). One list for the whole app, shared
     * by them all (James, 2026-11-23: "yes. NOW."), read from the database again only when it has
     * changed (changeStamp): a run started, finished, deleted, here or by another app on the same
     * workspace folder (refreshFromDisk first: one look at the file, a merge only when it changed).
     * Each caller gets its own array of the shared runs; nothing else is kept.
     */
    async getAllTransactions(): Promise<ExecutionMetadata[]> {
        return (await this.runList()).slice();
    }

    async getExecutionsByEndpoint(endpointId: string, options?: { runsOnly?: boolean }): Promise<ExecutionMetadata[]> {
        // (a run, not a batch's requests: from the shared list; with the requests, from the database)
        if (options?.runsOnly) return (await this.runList()).filter(e => e.endpointId === endpointId);
        return this.storage.getExecutionsByEndpoint(endpointId, options);
    }

    private runs: { stamp: string; list: Promise<ExecutionMetadata[]> } | undefined;

    private runList(): Promise<ExecutionMetadata[]> {
        try { this.storage.refreshFromDisk(); } catch { /* the file can't be looked at now: what we hold */ }
        const stamp = this.storage.changeStamp();
        if (stamp === undefined) return this.storage.getAllTransactions();
        if (this.runs?.stamp !== stamp) {
            const list = this.storage.getAllTransactions();
            this.runs = { stamp, list };
            // (a read that fails is not kept: the next one tries again)
            list.catch(() => { if (this.runs?.list === list) this.runs = undefined; });
        }
        return this.runs.list;
    }

    async getBatches(): Promise<ExecutionMetadata[]> {
        return this.storage.getBatches();
    }

    async getBatchExecutions_Legacy(batchId: string): Promise<ExecutionMetadata[]> {
        return this.storage.getBatchExecutions_Legacy(batchId);
    }

    // GitHub Issue #110: Atomic claim delegation for race condition fix
    async claimPendingBatchMembers(batchId: string, limit: number): Promise<ExecutionMetadata[]> {
        return this.storage.claimPendingBatchMembers(batchId, limit);
    }

    // GitHub Issue #198: Bulk-create execution records in a single transaction
    async createExecutionBatch(metadataArray: Array<Omit<ExecutionMetadata, 'id'>>): Promise<string[]> {
        return this.storage.createExecutionBatch(metadataArray);
    }

    /**
     * Close database connection — flushes pending writes and releases resources.
     * Called during extension deactivation to prevent data loss from debounced saves.
     */
    close(): void {
        this.storage.close();
    }
}
