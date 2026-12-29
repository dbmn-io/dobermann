// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A Console copy or export, as the table shows it (James, 2026-12-29):
 *
 *   - A column of records (each row's value a list of them, as a shipment's lines) is a heading over `#` and either
 *     the one field's sum or Details on screen. In the file: `<name> #`, how many records, then `<name> <field>`, the
 *     sum, in place of the records when they show one field only and it is numbers; else `<name> #` then the records
 *     as they were (JSON), under the column's own name.
 *   - With Totals on, a Total row at the bottom: the sum of every column of numbers (and of those the user treats as
 *     numbers), "Total" in the first column when it has no sum of its own. Text is never summed.
 *
 * The rule is the page's own (column-summary.js recordsShape, as-number.js), so the file says what the screen does.
 * JSON and SQL exports are data, and never come here. Pure.
 */
import * as columnSummaryScript from '../../webviews/shared/column-summary.js';
import * as asNumberScript from '../../webviews/shared/as-number.js';
import { sharedScript } from '../../utils/shared-script';
import type { ColumnDefinition } from '../../types/console-messages';

type ColumnSummaryApi = typeof columnSummaryScript;
type AsNumberApi = typeof asNumberScript;
const columnSummary = (): ColumnSummaryApi => sharedScript<ColumnSummaryApi>(columnSummaryScript, 'ColumnSummary');
const asNumber = (): AsNumberApi => sharedScript<AsNumberApi>(asNumberScript, 'AsNumber');

type Row = Record<string, unknown>;

export interface ShapedExport {
    data: Row[];
    columns: ColumnDefinition[];
}

export interface ShapeOptions {
    /** Totals on: a Total row at the bottom. */
    totals?: boolean;
    /** The columns the user treats as numbers ("Treat as number"): summed in the Total row as the screen sums them. */
    numberColumns?: string[];
}

const blank = (value: unknown): boolean => value === null || value === undefined || value === '';

/** The new columns' ids, as the page names them (a records column's # and sum). */
const countId = (id: string): string => `${id}::count`;
const sumId = (id: string): string => `${id}::sum`;

/** The rows and columns as the table shows them: records columns as # and sum or # and Details, a Total row with Totals. */
export function shapeForExport(data: Row[], columns: ColumnDefinition[], options: ShapeOptions = {}): ShapedExport {
    const summary = columnSummary();
    const outColumns: ColumnDefinition[] = [];
    const records = new Map<string, string | null>();
    const number = (id: string, name: string): ColumnDefinition => ({ id, name, type: 'number', sortable: true, filterable: true });
    for (const column of columns) {
        const shape = summary.recordsShape(data.map(row => row[column.id]));
        if (!shape.records) { outColumns.push(column); continue; }
        records.set(column.id, shape.single);
        const name = column.name || column.id;
        outColumns.push(number(countId(column.id), `${name} #`));
        if (shape.single) outColumns.push(number(sumId(column.id), `${name} ${shape.single}`));
        else outColumns.push(column);
    }

    const outData = !records.size ? data : data.map(row => {
        const out: Row = { ...row };
        records.forEach((single, id) => {
            out[countId(id)] = summary.recordsCount(row[id]);
            if (single) out[sumId(id)] = summary.recordsSum(row[id], single);
        });
        return out;
    });
    if (!options.totals) return { data: outData, columns: outColumns };

    // The Total row: each column of numbers summed (JSON numbers, or text the user treats as numbers)
    const asNumbers = new Set(options.numberColumns || []);
    const an = asNumber();
    const total: Row = {};
    let any = false;
    for (const column of outColumns) {
        const values = outData.map(row => row[column.id]);
        if (asNumbers.has(column.id)) {
            const t = an.total(values);
            if (t.any && !t.bad) { total[column.id] = t.sum; any = true; }
            continue;
        }
        const counter = summary.counter();
        for (const value of values) counter.add(value);
        const stats = counter.stats();
        if (stats.numbers) { total[column.id] = stats.numbers.sum; any = true; }
    }
    if (!any) return { data: outData, columns: outColumns };
    const first = outColumns[0];
    if (first && blank(total[first.id])) total[first.id] = 'Total';
    return { data: [...outData, total], columns: outColumns };
}
