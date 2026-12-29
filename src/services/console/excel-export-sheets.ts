// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Which rows go on each sheet of a Console Excel export.
 *
 * The Excel export writes three sheets — Input, Success, Errors — from the host's own
 * re-extraction of the response files (nothing tabular crosses the webview bridge). The
 * webview describes what it is showing on the CURRENT tab: its visible columns, its row
 * basis, its in-memory view and the search box. Those apply to that tab's sheet only; the
 * other two sheets are exported whole, as they always were.
 *
 * Pure, so the decision is testable without a webview or VS Code. The Excel branch used to
 * inline this and forgot two of the five arguments (the search term and the view), so a
 * filtered Completed tab reading "991 of 74,979 rows" exported all 74,979 while CSV and
 * Copy, which took the same message, exported 991.
 */
export type ConsoleTab = 'input' | 'success' | 'errors';

/** What the webview sends with `console.export_data` (see exportCurrentTab in console.html). */
export interface ExportRequestPayload {
    tab?: ConsoleTab | string;
    visibleColumnIds?: string[] | null;
    currentPath?: string;
    searchTerm?: string;
    view?: unknown;
    /** The Input tab's Result filter: the statuses ticked in its heading (completed, error, running, cancelled, not_processed); one status or 'all' from an older page. */
    inputStatusFilter?: string | string[];
    /** Totals on, on Completed or Errors (export-totals.ts): its sheet gets a Total row. */
    totals?: boolean;
}

/** The arguments for one ConsoleWebviewManager.extractTabData() call, in its order. */
export interface SheetExtraction {
    sheetName: 'Input' | 'Success' | 'Errors';
    tab: ConsoleTab;
    visibleColumnIds: string[] | null;
    overridePath: string | undefined;
    searchTerm: string | undefined;
    view: unknown;
    /** Issue #304: the Input sheet follows the Input tab's Result filter. */
    inputStatusFilter: string | string[] | undefined;
    /** Totals on: this sheet (the current tab's, never Input) gets Totals' figures. */
    totals: boolean;
}

const SHEETS: ReadonlyArray<{ sheetName: SheetExtraction['sheetName']; tab: ConsoleTab }> = [
    { sheetName: 'Input', tab: 'input' },
    { sheetName: 'Success', tab: 'success' },
    { sheetName: 'Errors', tab: 'errors' }
];

export function excelSheetExtractions(payload: ExportRequestPayload): SheetExtraction[] {
    return SHEETS.map(({ sheetName, tab }) => {
        // Input is the raw CSV: never column-filtered — but exported from the
        // Input tab it keeps that tab's search (Issue #304: `@Result=Error` →
        // Excel is the list of rows to send back; the search box replaced the
        // Result drop-down, James 2026-11-24). The Result heading's filter
        // narrows it too (James, 2026-12-09: "all filters should apply to export and copy").
        const current = tab !== 'input' && payload.tab === tab;
        const fromInput = tab === 'input' && payload.tab === 'input';
        const inputStatusFilter = fromInput && payload.inputStatusFilter
            && payload.inputStatusFilter !== 'all' ? payload.inputStatusFilter : undefined;
        return {
            sheetName,
            tab,
            visibleColumnIds: current && payload.visibleColumnIds ? payload.visibleColumnIds : null,
            overridePath: current && payload.currentPath ? payload.currentPath : undefined,
            searchTerm: (current || fromInput) && payload.searchTerm && payload.searchTerm.trim() !== '' ? payload.searchTerm : undefined,
            view: current ? payload.view : undefined,
            inputStatusFilter,
            totals: current && payload.totals === true
        };
    });
}
