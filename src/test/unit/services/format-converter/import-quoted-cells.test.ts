// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Import keeps a quoted cell whole (2026-11-25): a CSV's "BOX, 12" was split at the comma by Import's conversion and the
 * row called mismatched (9 columns of 8), so a good file couldn't be run. A cell with a double quote, CSV or .xlsx, is
 * read as it is. A line break inside a cell is not carried yet: Import still flags it. Then the shared reader and writer.
 */
import { expect } from 'chai';
import * as XLSX from 'xlsx';
import { FormatConverterService } from '../../../../services/format-converter/format-converter.service';
import { SupportedFormat } from '../../../../services/format-converter/format-converter.interface';
import { detectColumnMismatches } from '../../../../utils/csv-mismatch';
import { csvCells, csvLine } from '../../../../utils/csv-text';

const HEADER = ['sku', 'description', 'qty'];
const csvOf = (rows: string[][]) => rows.map(r => csvLine(r)).join('\n');
const xlsxOf = (rows: string[][]) => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Inventory');
    return new Uint8Array(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
};

describe('Import keeps a quoted cell whole: commas and quotes, CSV and .xlsx', () => {
    const service = new FormatConverterService();
    const cases: Array<[string, string]> = [['a comma', 'BOX, 12'], ['a double quote', 'He said "hi"']];
    for (const [format, make] of [['CSV', (rows: string[][]) => csvOf(rows)], ['.xlsx', xlsxOf]] as const) {
        for (const [what, value] of cases) {
            it(`${format}, ${what}: read as it is, no mismatch`, async () => {
                const rows = [HEADER, ['SKU-1', 'Plain', '1'], ['SKU-2', value, '2']];
                const converted = await service.convertToCSV(make(rows), format === 'CSV' ? SupportedFormat.CSV : SupportedFormat.EXCEL);
                expect(detectColumnMismatches(converted.csvData).rows, 'Import\'s column check').to.deep.equal([]);
                const back = converted.csvData.split('\n').filter(Boolean).map(line => csvCells(line));
                expect(back[2], 'the row as the file has it').to.deep.equal(['SKU-2', value, '2']);
            });
        }
        it(`${format}, a line break in a cell: still flagged at Import (not carried yet)`, async () => {
            const rows = [HEADER, ['SKU-1', 'first line\nsecond line', '1']];
            const converted = await service.convertToCSV(make(rows), format === 'CSV' ? SupportedFormat.CSV : SupportedFormat.EXCEL);
            const found = detectColumnMismatches(converted.csvData);
            expect(found.rows.length, 'flagged').to.be.greaterThan(0);
            expect(found.notice, 'said plainly, naming the row').to.equal('Row 2 has a line break inside a cell: not supported yet. Remove it in the file and import again.');
        });
    }
});

describe('The CSV record reader and writer (utils/csv-text)', () => {
    it('reads quoted cells whole: commas, doubled quotes; trims each cell as every reader did', () => {
        expect(csvCells('a,"b, c","say ""hi""", d ')).to.deep.equal(['a', 'b, c', 'say "hi"', 'd']);
        expect(csvCells('5",in')).to.deep.equal(['5"', 'in']);              // a quote mid-cell is the character
        expect(csvCells('x;"y;z"', ';')).to.deep.equal(['x', 'y;z']);
        expect(csvCells('')).to.deep.equal(['']);
    });
    it('writes only what needs it quoted, and reads back what it wrote', () => {
        const row = ['plain', 'BOX, 12', 'He said "hi"', '', 42, null];
        expect(csvLine(row)).to.equal('plain,"BOX, 12","He said ""hi""",,42,');
        expect(csvCells(csvLine(row))).to.deep.equal(['plain', 'BOX, 12', 'He said "hi"', '', '42', '']);
    });
});
