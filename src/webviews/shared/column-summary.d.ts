// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/** Types for core's import of column-summary.js (shared with the Console and Query pages). */
export interface SummaryStats {
    rows: number;
    blanks: number;
    numbers?: { count: number; sum: number; min: number; max: number; places: number };
    values?: { distinct: number; many: boolean; top: [string, number][] };
}
export interface SummaryCounter { add(value: unknown, n?: number | null): void; stats(): SummaryStats }
export function counter(): SummaryCounter;
export function present(stats: SummaryStats | null | undefined, name: string): unknown;
export interface RecordsShape { records: boolean; keys: string[]; single: string | null }
export function recordsShape(values: Iterable<unknown>): RecordsShape;
export function recordsCount(value: unknown): number | null;
export function recordsSum(value: unknown, key: string): number | null;
export const TOP: number;
export const CAP: number;
