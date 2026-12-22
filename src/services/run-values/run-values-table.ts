// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Where what runs were given is kept: the run_values table, beside the runs in the workspace's executions.db
 * (SqlJsExecutionStorage), so the web app and VS Code on the same workspace folder share it, as they share the runs
 * (James, 2026-12-22: "stuff in the web app should be visible in VS Code on the same machine… They are using the same
 * database"). Portable: no vscode, no DOM.
 */

/** 'values': a Run API's or an SQL endpoint's values; 'batch': a Run Batch's rows. */
export type RunValuesKind = 'values' | 'batch';

export interface RunValuesEntryInput {
    endpointId: string;
    kind: RunValuesKind;
    /** JSON: { values: { name: value } } or { source, rows, columns, csv } */
    data: string;
    /** Unix ms; now when left out. */
    at?: number;
}

export interface RunValuesEntry {
    id: string;
    endpointId: string;
    kind: RunValuesKind;
    at: number;
    data: string;
}

/** The slice of the runs' storage this needs (SqlJsExecutionStorage, DatabaseAdapter). */
export interface RunValuesTable {
    addRunValues(entry: RunValuesEntryInput): Promise<string>;
    listRunValues(kind: RunValuesKind, options: { limit: number; endpointId?: string }): Promise<RunValuesEntry[]>;
    dropRunValues(ids: string[]): Promise<void>;
}
