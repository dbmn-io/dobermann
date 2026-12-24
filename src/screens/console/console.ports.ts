// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * What the Console needs from its host. The run history, engines and catalogue are core
 * services; the host supplies them, and what only it can do: save and open files, open other
 * screens, sign in.
 */
import type { RunInputRef } from '../../services/run-values/recent-runs';
import type { ResponseRule } from '../../services/response-rules/response-rules';
import type { APIEndpointConfig } from '../../apiConfigManager';
import type { APIEndpointManager } from '../../apiEndpointManager';
import type { BusinessObject } from '../../data-loading/business-objects';
import type { EnvironmentManager } from '../../environmentManager';
import type { IKeyValueStore } from '../../platform/interfaces/key-value-store.interface';
import type { ChainHandoff } from '../../services/chain/chain-types';
import type { IDbmnAuthService } from '../../services/dbmn-auth/dbmn-auth.interface';
import type { IBatchExecutionEngine } from '../../services/execution/batch-execution-engine.interface';
import type { IExecutionMetadataService } from '../../services/execution/execution-metadata.interface';
import type { IIndividualExecutionEngine } from '../../services/execution/individual-execution-engine.interface';
import type { IExecutionLoggingService } from '../../services/logging/execution-logging.interface';
import type { ITransactionCreator } from '../../services/transaction-creator/transaction-creator.interface';
import type { TextClipboard } from '../../services/ui/clipboard-bridge';
import type { HubSettings } from '../hub/hub.ports';

/** What a delete confirmation shows (VS Code's own confirmation panel, or a DbmnModal). */
export interface DeleteConfirmation {
    message: string;
    executionLabel: string;
    executionType: string;
    executionId: string;
    filesToDelete: string[];
}

export interface ConsoleFiles {
    /** Where to write an export (a path), or undefined when the user cancelled. */
    chooseSaveTarget(defaultName: string, filters: Record<string, string[]>, title: string): Promise<string | undefined>;
    /** The export is written at `path`: the browser hands it over as a download. */
    exported?(path: string): Promise<void>;
    /** Open a file, or show a folder, where the host can. */
    open?(path: string): Promise<void>;
    /** Show a run file's content (#358: it lives in the run's archive, not a file of its own). */
    openContent?(name: string, content: string): Promise<void>;
    reveal?(path: string): Promise<void>;
}

export interface ConsoleHost {
    /** The Console's tab closes (its run was deleted). */
    close(): void;
    openEndpoint(endpointId: string): Promise<void>;
    openEnvironment(environmentId: string): Promise<void>;
    /** dobermann#74: the object a run sent, opened on the variant it sent. */
    openObject?(objectId: string, variantId?: string): Promise<void>;
    openConsole(executionId: string, isBatch: boolean): Promise<void>;
    openRunBatch(endpoint: APIEndpointConfig, chain: ChainHandoff): Promise<void>;
    /** Open input in Run: a run's own rows in Run's table, for new JSON in the active environment (nothing is sent). */
    openRunInput?(endpointId: string, input: RunInputRef, variantId?: string): Promise<void>;
    /** #298: a compare started from the Completed tab (saved already): its tab opens on Match. */
    openCompare?(compareId: string): Promise<void>;
    runApi(endpoint: APIEndpointConfig): Promise<void>;
    /** A host's own delete confirmation; without one the Console asks in a DbmnModal. */
    confirmDelete?(data: DeleteConfirmation): Promise<{ confirmed: boolean; dontAskAgain: boolean }>;
}

export interface ConsolePorts {
    metadata: IExecutionMetadataService;
    /** The links between runs (#247), from the execution store. */
    links?: { getExecution?(id: string): Promise<unknown>; getExecutionLinks?(id: string): Promise<unknown> };
    /** dobermann#74: the business objects, for Chain to send the rows as one. */
    objects?: { getAllObjects(): Promise<BusinessObject[]> };
    batchEngine?: IBatchExecutionEngine;
    individualEngine?: IIndividualExecutionEngine;
    /** Cancel a single (non-batch) run. */
    cancelExecution?(executionId: string): Promise<void>;
    executionLogging?: IExecutionLoggingService;
    /** Builds the next page's transaction (pagination). */
    transactionCreator?: ITransactionCreator;
    endpoints: APIEndpointManager;
    environments: EnvironmentManager;
    /** #62: the Systems, for a rule saved on the endpoint's System (the rule window). */
    systems?: { getSystem(id: string): Promise<{ id: string; name: string; rules?: unknown; paging?: unknown; scope?: 'global'; config?: Record<string, unknown>; description?: string; treeTrimPrefix?: string; defaultEnvironmentId?: string } | undefined>; updateSystem(id: string, updates: { rules?: ResponseRule[]; paging?: unknown }): Promise<unknown> };
    /** Issue #311: the environment's sign-in before a batch resumes or reprocesses. */
    authGate?: { ensureAuthenticatedForBatch(batch: { environmentId?: string; environment?: string }): Promise<boolean> };
    /**
     * The environment's OAuth sign-in, as its own page runs it (Get new token in the transaction window, James
     * 2026-12-19: "it should be the exact same functions we do").
     */
    oauth?: { requestNewToken(environmentId: string): Promise<void> };
    /** The DBMN account, when the host has one (#418: nothing is gated on it). */
    dbmnAuth?: Pick<IDbmnAuthService, 'isAuthenticated'>;
    /** Small persistent state (the views registry). */
    state: Pick<IKeyValueStore, 'get' | 'update'>;
    settings: HubSettings;
    clipboard: TextClipboard;
    logger: { log(message: string): void; error(message: string, error?: Error): void };
    toast: { info(message: string): void; warn(message: string): void; error(message: string): void };
    files: ConsoleFiles;
    host: ConsoleHost;
    /**
     * The run's files, when the host reads them from somewhere slow (the web app on the workspace folder: a batch's
     * requests are only listed as its Console opens). `load`: these files, before they are read; `whole`: every
     * request's, with how far it has got. Unset (VS Code, the desktop app): every file is there to read.
     */
    runFiles?: {
        load(paths: string[]): Promise<void>;
        whole(onProgress: (done: number, total: number) => void): Promise<void>;
    };
}
