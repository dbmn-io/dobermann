// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import type { RunValuesEntry, RunValuesEntryInput, RunValuesKind, RunValuesTable } from '../../../services/run-values/run-values-table';

/** The run_values table as SqlJsExecutionStorage keeps it, in memory: newest first, by time then by when it was added. */
export function memoryRunValues(): RunValuesTable & { rows: RunValuesEntry[] } {
    const rows: RunValuesEntry[] = [];
    let n = 0;
    return {
        rows,
        addRunValues: async (entry: RunValuesEntryInput) => {
            const id = `values_${String(++n).padStart(6, '0')}`;
            rows.push({ id, endpointId: entry.endpointId, kind: entry.kind, at: entry.at ?? Date.now(), data: entry.data });
            return id;
        },
        listRunValues: async (kind: RunValuesKind, options: { limit: number; endpointId?: string }) => rows
            .filter(r => r.kind === kind && (options.endpointId === undefined || r.endpointId === options.endpointId))
            .sort((a, b) => b.at - a.at || b.id.localeCompare(a.id))
            .slice(0, options.limit)
            .map(r => ({ ...r })),
        dropRunValues: async (ids: string[]) => {
            for (const id of ids) {
                const i = rows.findIndex(r => r.id === id);
                if (i >= 0) rows.splice(i, 1);
            }
        }
    };
}
