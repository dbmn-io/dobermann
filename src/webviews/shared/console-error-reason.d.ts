/** Types for core's import of console-error-reason.js (#428, shared with the Console page). */
export const REASON_COLUMN_ID: string;
export function isError(tx: unknown): boolean;
export const SEVERITY_COLUMN_ID: string;
export const RULE_COLUMN_ID: string;
/** #62: the response rule that flagged this error, or null. */
export function ruleOf(tx: unknown): { when: string; flag: 'error' | 'warning'; savedOn?: string } | null;
/** #62: 'Error' or 'Warning' for an error a rule flagged; '' for any other. */
export function severityOf(tx: unknown): string;
export function reasonFor(tx: unknown): string;
/** The Error tab's columns with Reason first (then Severity and Rule when a rule flagged any); each row gains its `__reason` from its `__response`. */
export function withReasonColumn<C extends { id: string }>(rows: Array<Record<string, unknown>>, columns: C[]): Array<C | { id: string; name: string; type: string; sortable: boolean; filterable: boolean; parent: null }>;
