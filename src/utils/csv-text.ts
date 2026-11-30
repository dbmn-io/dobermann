// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * One reader and one writer for a CSV record, used wherever rows travel as CSV text (2026-11-25). Rows went through
 * comma-joined text and back with a plain split on ',', which split a value with a comma
 * ("BOX, 12" sent as "BOX" and the next column "12") and removed every double quote (He said "hi" sent as He said hi):
 * at Import's conversion, in the request builder, the first chunk, the engine's refills, Run API and Review's preview.
 *
 * RFC 4180 quoting within one record: a cell with the delimiter or a double quote is written quoted, its quotes doubled;
 * read back, a quoted cell keeps its delimiters and its quotes. Each cell is trimmed, as every reader trimmed before.
 * A line break inside a cell is not carried: records are still one line each (Import says so; not supported yet).
 */

/** One record's cells, read with RFC 4180 quotes: `a,"b, c","say ""hi"""` → ['a', 'b, c', 'say "hi"']. Each trimmed. */
export function csvCells(line: string, delimiter = ','): string[] {
    const cells: string[] = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (quoted) {
            if (ch === '"') {
                if (line[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
            } else cell += ch;
        } else if (ch === '"' && cell.trim() === '') {
            // (a quote opens a quoted cell only at its start, spaces before it aside; elsewhere it is the character)
            cell = '';
            quoted = true;
        } else if (ch === delimiter) {
            cells.push(cell.trim());
            cell = '';
        } else cell += ch;
    }
    cells.push(cell.trim());
    return cells;
}

/** A row as one record: a cell holding the delimiter, a double quote or a line break is quoted, its quotes doubled. */
export function csvLine(row: readonly unknown[], delimiter = ','): string {
    return row.map(value => {
        const text = value === null || value === undefined ? '' : String(value);
        return text.includes(delimiter) || /["\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    }).join(delimiter);
}
