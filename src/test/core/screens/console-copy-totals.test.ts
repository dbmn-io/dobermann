// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The Console's copy (James, 2026-12-29):
 *  - a column of records showing one number field copies as # and its sum, as the table shows it; with Totals on a
 *    Total row ends it;
 *  - Copy CSV and Copy Markdown are text only (a table beside them made GitHub, Teams and Outlook paste the table);
 *    the Excel copy keeps its table, for the spreadsheet;
 *  - Totals turned off is kept for every Console.
 */
import * as assert from 'assert';
import { ConsoleController } from '../../../screens/console/console.controller';
import { ScreenSession } from '../../../screens/screen-session';

const shipment = (facility: string, qty: number[]) => ({
    httpStatus: 200, status: 'completed', metadata: { status: 'completed' },
    data: { Facility: facility, OlpnDetail: qty.map(q => ({ PackedQuantity: q })) }
});

function controller(state: Map<string, unknown> = new Map()) {
    const written: string[] = [];
    const ports = {
        state: { get: (k: string) => state.get(k), update: async (k: string, v: unknown) => { if (v === undefined) state.delete(k); else state.set(k, v); } },
        logger: { log: () => undefined, error: () => undefined },
        toast: { info: () => undefined, warn: () => undefined, error: () => undefined },
        clipboard: { writeText: async (text: string) => { written.push(text); }, readText: async () => '' }
    };
    const session = new ScreenSession({ post: () => undefined }, { openExternal: () => undefined });
    const c = new ConsoleController(session, ports as never, { type: 'batch', batchId: 'b1', responseFiles: [] } as never);
    const host = c as unknown as { loadedRawData: unknown; currentConfig: unknown };
    host.loadedRawData = { inputData: [], responses: [shipment('330', [1, 1, 1]), shipment('325', [2])] };
    host.currentConfig = { batchId: 'b1', endpointId: 'ep-1' };
    return { c, written, state };
}

const view = { name: 'Shipments', rowBasis: 'root', columns: [{ id: 'data.Facility', source: 'current' }, { id: 'data.OlpnDetail', source: 'current', groupType: 'array' }] };

type Ready = { data?: { content?: string; htmlContent?: string; clipboardWritten?: boolean } };
async function copy(c: ConsoleController, format: string, totals: boolean): Promise<Ready> {
    return (c as unknown as { handleExportToClipboard(m: unknown): Promise<Ready> }).handleExportToClipboard({
        type: 'console.export_to_clipboard', correlationId: 'x', timestamp: 0, source: 'webview', target: 'extension',
        payload: { tab: 'success', format, view, totals, options: {} }
    });
}

describe('Console copy: Totals and plain text', () => {
    it('Copy CSV is text only, written straight to the clipboard: no table beside it', async () => {
        const { c, written } = controller();
        const ready = await copy(c, 'csv', false);
        assert.strictEqual(ready.data?.htmlContent, undefined);
        assert.strictEqual(ready.data?.clipboardWritten, true);
        assert.match(written[0], /^data\.Facility,data\.OlpnDetail|Facility/);
    });

    it('Copy Markdown is text only too', async () => {
        const { c, written } = controller();
        const ready = await copy(c, 'markdown', false);
        assert.strictEqual(ready.data?.htmlContent, undefined);
        assert.ok(written[0].includes('|'));
    });

    it('the Excel copy keeps its table, for the spreadsheet', async () => {
        const { c } = controller();
        const ready = await copy(c, 'tsv', false);
        assert.ok(ready.data?.htmlContent, 'a table beside the text');
    });

    it('records showing one number field copy as # and its sum, as the table shows them', async () => {
        const { c, written } = controller();
        await copy(c, 'csv', false);
        const lines = written[0].trim().split(/\r?\n/);
        assert.match(lines[0], /OlpnDetail #,.*OlpnDetail PackedQuantity$/);
        assert.match(lines[1], /,3,3$/);
        assert.match(lines[2], /,1,2$/);
        assert.strictEqual(lines.length, 3, 'no Total row with Totals off');
        assert.ok(!/PackedQuantity":/.test(written[0]), 'no JSON of the records');
    });

    it('Totals on: a Total row at the end', async () => {
        const { c, written } = controller();
        await copy(c, 'csv', true);
        const lines = written[0].trim().split(/\r?\n/);
        assert.match(lines[3], /^"?Total"?,4,5$/);
    });

    it('Totals turned off is kept, and turned on again forgotten', async () => {
        const { c, state } = controller();
        await c.handle({ type: 'console.totals_set', on: false });
        assert.strictEqual(state.get('console.totalsOff'), true);
        await c.handle({ type: 'console.totals_set', on: true });
        assert.strictEqual(state.has('console.totalsOff'), false);
    });
});
