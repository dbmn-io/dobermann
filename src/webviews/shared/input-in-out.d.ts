/** Types for core's import of input-in-out.js (shared with Run Batch and the Console page). */
export const PREFIX: string;
export function inKey(variable: string): string;
export function variableOf(key: unknown): string | null;
export function paired(keys: string[]): Set<string>;
export function ordered(keys: string[]): string[];
export function label(key: string, keys?: string[]): string;
export function withFileValues<T extends Record<string, unknown>>(rows: T[], kept: Record<string, unknown[]> | null | undefined): T[];
