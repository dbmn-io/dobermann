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
/** Puts Reason (and Severity and Rule) into a View the first time they apply to it; true when it changed. */
export function placeInView(view: { columns?: unknown[]; errorColumns?: string[]; isReadOnly?: boolean } | null | undefined, rows: Array<Record<string, unknown>>): boolean;
/** The Error tab's columns with Reason, Severity and Rule: kept where the columns have them, else first unless `given` lists them; each row gains their values from its `__response`. */
export function withReasonColumn<C extends { id: string }>(rows: Array<Record<string, unknown>>, columns: C[], given?: string[]): Array<C | { id: string; name: string; type: string; sortable: boolean; filterable: boolean; parent: null }>;
