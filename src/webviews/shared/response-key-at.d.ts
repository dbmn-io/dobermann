/** Types for core's import of response-key-at.js (#62: rule lines from a response's keys). */
export function keyAt(text: string, offset: number): { path: string[]; name: string; value: unknown } | null;
export function ruleLine(path: string[], value: unknown): string;
export function argotPath(path: string[]): string;
export function reasonPath(body: unknown): string | null;
