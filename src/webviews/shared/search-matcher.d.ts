/** Types for core's import of search-matcher.js (shared with the Console page). */
/** `opts.deep`: @@word (the Hub's lists); `opts.nullIsMissing`: `missing` also finds null (rows that hold no "no such key": Query's engine). */
export function parseSearchExpression(expression: string, now?: number, opts?: { deep?: boolean; nullIsMissing?: boolean }): unknown;
export function matchesValue(terms: unknown, value: unknown): boolean;
export function matchesRow(terms: unknown, row: Record<string, unknown>, columns: unknown[], getValue: (row: Record<string, unknown>, columnId: string) => unknown): boolean;
export function tokenizeForDisplay(expression: string): unknown[];
export interface ColumnSuggestion { text: string; label?: string; start: number; end: number; op?: boolean; value?: boolean; hidden?: boolean; action?: 'list'; column?: string; values?: string[]; prefix?: string }
export interface SuggestedValue { value?: string; count?: number; label?: string; word?: 'blank' | 'null' | 'missing' }
export function columnSuggestions(
    typed: string, headings: string[],
    keysOf?: ((heading: string, path: string[]) => string[]) | null,
    typesOf?: ((heading: string, path: string[]) => string) | null,
    hidden?: string[] | null,
    valuesOf?: ((heading: string, rest: string) => SuggestedValue[]) | null,
    adds?: string[] | null,
    deep?: boolean,
    more?: { list?: boolean }
): ColumnSuggestion[];
/** The values in pasted text: split at new lines, tabs, commas, semicolons or |, else at spaces; trimmed, unquoted, no repeats. */
export function pastedValues(text: string): string[];
/** Values written as a term's list: `a|"b c"|d`. */
export function listValue(values: string[]): string;
/** A term's value split at the | outside quotes. */
export function valuePieces(value: string): Array<{ text: string; quoted: boolean }>;
/** The names a column under a group heading answers to besides its own: the heading, and heading.name (#34). */
export function groupNames(group: string | undefined, name: string): string[];
export const COLUMN_OPS: string[];
/**
 * Blank: nothing you can see (empty, null, no such key, or text of hidden characters only). The one
 * meaning of blank: the search's `blank`, the table's ¶, and a formula's `if:blank` (#30).
 */
export function isBlank(value: unknown): boolean;
/** Truly blank (`""` in a search): empty text, null, or no such key. */
export function isTrulyBlank(value: unknown): boolean;
/** No such key in the record. */
export function isMissing(value: unknown): boolean;
/** One hidden character: the list the table's ¶ marks. */
export const HIDDEN_CHARACTER: RegExp;
/** The words for what a cell is, after = or != and not in quotes: blank, null, missing. */
export const CELL_WORDS: Record<'blank' | 'null' | 'missing', { says: string; test(value: unknown): boolean }>;
/** For a search with `blank`: does a row it found hold a cell that only looks empty? null without `blank`. */
export function looksBlankTest(terms: unknown, columns: unknown[]): ((row: Record<string, unknown>, read: (row: Record<string, unknown>, columnId: string) => unknown) => boolean) | null;
export function hiddenCharacterKind(ch: string): 'space' | 'tab' | 'break' | 'nbsp' | 'code';
