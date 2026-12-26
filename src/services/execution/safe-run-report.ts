// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * How a batch is going, with nothing in it from the data: for a caller that must not see rows, responses or
 * credentials. Made from a fixed list of fields that can't hold a value:
 * counts, request numbers, HTTP status codes, times. Never from a message with the values taken out: error messages
 * quote cells and responses, a rule's condition can name a value, and a server writes its own status text, so none of
 * them is here. A new field goes in only if it can't hold any of those (safe-run-report.test.ts plants a marker in every
 * one of them).
 */
import type { IExecutionMetadataService } from './execution-metadata.interface';
import { BatchStatusSchema, UnifiedExecutionStatusSchema } from '../../types/unified-execution-status';

/** Why requests failed: the server's status, a failure rule, or no answer at all. */
export type SafeFailureCode = 'HTTP_ERROR' | 'RULE_ERROR' | 'RULE_WARNING' | 'NO_RESPONSE';

export interface SafeFailure {
    code: SafeFailureCode;
    /** The status it answered with; none when it didn't answer. */
    httpStatus?: number;
    count: number;
    /** The first of them, numbered from 1 in the order they were made. */
    requests: number[];
}

export interface SafeRunReport {
    runId: string;
    status: string;
    /** Requests the batch is to send, and those made so far by status (`warning`: a rule flagged it as a Warning). */
    planned: number;
    counts: Record<string, number>;
    failures: SafeFailure[];
    startedAt?: string;
    completedAt?: string;
    /** Time spent running, pauses left out. */
    runTimeMs?: number;
}

/** Request numbers listed for each kind of failure. */
export const SAFE_REQUESTS_LISTED = 20;

type RunRecords = Pick<IExecutionMetadataService, 'getExecution' | 'countBatchMembersByStatus' | 'getBatchMemberRequestRows'>;

const COUNTED = new Set<string>([...UnifiedExecutionStatusSchema.options, 'warning']);

const httpStatusOf = (value: unknown): number | undefined =>
    (typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 599 ? value : undefined);

const timeOf = (value: unknown): string | undefined =>
    (value instanceof Date && !Number.isNaN(value.getTime()) ? value.toISOString() : undefined);

/** The report for a batch; undefined when there is no batch of that id. */
export async function buildSafeRunReport(records: RunRecords, batchId: string): Promise<SafeRunReport | undefined> {
    const batch = await records.getExecution(batchId);
    if (!batch || batch.executionType !== 'batch') return undefined;

    const counts: Record<string, number> = {};
    for (const [status, n] of Object.entries(await records.countBatchMembersByStatus(batchId, { warnings: true }))) {
        const known = COUNTED.has(status) ? status : 'other';
        counts[known] = (counts[known] ?? 0) + n;
    }

    const failures = new Map<string, SafeFailure>();
    // (every request is read only when some failed: a big batch going well is asked about often)
    if (counts.error || counts.warning) {
        const rows = (await records.getBatchMemberRequestRows?.(batchId)) ?? [];
        rows.forEach((row, i) => {
            if (row.status !== 'error') return;
            const httpStatus = httpStatusOf(row.httpStatus);
            const code: SafeFailureCode = row.rule ? (row.rule.flag === 'warning' ? 'RULE_WARNING' : 'RULE_ERROR')
                : httpStatus === undefined ? 'NO_RESPONSE' : 'HTTP_ERROR';
            const key = `${code} ${httpStatus ?? ''}`;
            const failure = failures.get(key) ?? { code, ...(httpStatus === undefined ? {} : { httpStatus }), count: 0, requests: [] };
            failure.count++;
            if (failure.requests.length < SAFE_REQUESTS_LISTED) failure.requests.push(i + 1);
            failures.set(key, failure);
        });
    }

    const startedAt = timeOf(batch.startedAt);
    const completedAt = timeOf(batch.completedAt);
    const made = Object.values(counts).reduce((sum, n) => sum + n, 0);
    return {
        runId: batchId,
        status: BatchStatusSchema.safeParse(batch.status).success ? batch.status : 'other',
        // ("103(300)": 103 requests of 300 rows)
        planned: Math.max(made, Number(/^\d+/.exec(String(batch.rows ?? ''))?.[0] ?? 0)),
        counts,
        failures: [...failures.values()].sort((a, b) => b.count - a.count),
        ...(startedAt ? { startedAt } : {}),
        ...(completedAt ? { completedAt } : {}),
        ...(typeof batch.runTime === 'number' ? { runTimeMs: batch.runTime } : {})
    };
}
