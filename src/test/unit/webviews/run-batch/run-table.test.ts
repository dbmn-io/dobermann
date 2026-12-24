// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { expect } from 'chai';
import { JSDOM, VirtualConsole } from 'jsdom';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Run's table (James, 2026-12-24): straight to the grid, its first row filled in, always an empty row last (never sent
 * or counted), two steps. The real page scripts, table and footer in JSDOM; the host is a list of what was posted.
 */
const ROOT = path.resolve(__dirname, '../../../../..');
const SCRIPTS = ['shared/json-comment-stripper.js', 'shared/template-rename.js', 'shared/row-paste.js', 'shared/template-rules.js', 'shared/search-matcher.js', 'shared/virtual-window.js', 'shared/column-head.js', 'shared/dbmn-table.js',
    'shared/dt-data-entry-grid.js', 'shared/date-read.js', 'shared/dt-type-coercion.js', 'shared/dt-data-ingestion.js', 'shared/dt-data-preview.js',
    'shared/dt-mismatch-repair.js', 'shared/dt-batch-config.js', 'shared/dt-auto-advance.js', 'shared/dbmn-footer.js', 'run-batch/run-table.js', 'run-batch/batch-stepper.js',
    'run-batch/execute-count.js', 'shared/data-transformer.js'];
const settle = (ms = 30) => new Promise(resolve => setTimeout(resolve, ms));
const ITEM = { id: 'ep-1', name: 'Item', method: 'POST', path: '/{{site}}/items', body: '{"sku":"{{sku}}","note":"{{note:string|opt}}"}' };

async function run(message: Record<string, unknown> = {}, endpoint: Record<string, unknown> = ITEM, onTable = true) {
    const source = fs.readFileSync(path.join(ROOT, 'src/screens/run-batch/run-batch-page.ts'), 'utf8');
    const markup = source.slice(source.indexOf('<div id="csvUploadStep"'), source.indexOf('<!-- Monaco Editor -->'));
    const dom = new JSDOM(`<!DOCTYPE html><body data-endpoint-id="ep-1"${onTable ? ' data-start="table"' : ''}>${markup}</body>`, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const win = dom.window as any;
    win.CSS = { escape: (text: string) => text };   // (jsdom has none)
    const posted: Array<Record<string, unknown>> = [];
    const notes: string[] = [];
    win.vscode = { postMessage: (m: Record<string, unknown>) => posted.push(m) };
    win.DbmnToast = { info: () => undefined, warn: () => undefined, error: () => undefined };
    for (const file of SCRIPTS) dom.window.eval(fs.readFileSync(path.join(ROOT, 'src/webviews', file), 'utf8'));
    win.CSVHandler.showModalNotification = (_: string, text: string) => notes.push(text);
    win.CSVHandler.csvState.endpointConfig = endpoint;
    win.CSVHandler.csvState.endpointId = 'ep-1';
    win.DTDataEntryGrid.initializeDataEntryGrid(endpoint);
    if (onTable) win.RunTable.open({ values: {}, offered: {}, ...message });
    await settle();
    const grid = win.DTDataEntryGrid;
    const $ = (id: string) => dom.window.document.getElementById(id) as HTMLButtonElement;
    const model = () => win.CSVHandler.csvState.gridDataModel as string[][];
    const type = async (place: number, col: number, value: string) => {
        win.CSVHandler.csvState.dataEntryGrid.table.write([{ row: model()[place], id: String(col), value }], 'edit');
        await settle();
    };
    return { win, $, grid, model, type, notes, posted };
}

describe('Run\'s table', () => {
    // (the grid's columns are in the template's order: the body's, then the path's: sku, note, site)
    it('opens on the grid with the last values in its first row and an empty one after it', async () => {
        const r = await run({ values: { site: 'S1', sku: 'WOOF' } });
        expect(r.win.CSVHandler.csvState.modalStep).to.equal(3);
        expect(r.$('csvDataValidationStep').classList.contains('hidden')).to.equal(false);
        expect(r.model()).to.deep.equal([['WOOF', '', 'S1'], ['', '', '']]);
        expect(r.$('csvBackBtn').classList.contains('hidden')).to.equal(true);
        expect(r.$('csvExecuteBtn').disabled).to.equal(false);
        expect(r.grid.getGridDataAsCSV()).to.equal('sku,note,site\nWOOF,,S1');
    });

    it('two steps: Enter data, Review', async () => {
        const r = await run();
        await settle();
        const labels = Array.from(r.win.document.querySelectorAll('#batchStepper .dbmn-step-label')).map(e => (e as HTMLElement).textContent);
        expect(labels).to.deep.equal(['Enter data', 'Review']);
    });

    it('typed in, the empty row is a row and another follows; emptied, only one is left', async () => {
        const r = await run();
        expect(r.$('csvExecuteBtn').disabled, 'nothing to send yet').to.equal(true);
        await r.type(0, 0, 'A');
        expect(r.model()).to.deep.equal([['A', '', ''], ['', '', '']]);
        await r.type(1, 0, 'B');
        expect(r.model()).to.have.length(3);
        expect(r.grid.rowTotal()).to.equal(2);
        expect(r.win.document.querySelector('.grid-hint').textContent).to.match(/^2 rows/);
        r.grid.deleteGridRow(2);
        expect(r.model(), 'the empty row stays').to.have.length(3);
        await r.type(1, 0, '');
        expect(r.model()).to.deep.equal([['A', '', ''], ['', '', '']]);
    });

    it('sorted, the empty row stays last; searched, it is not there and not counted', async () => {
        const r = await run();
        r.grid.pasteIntoGrid('B\tx\tS1\nA\ty\tS1', 0, 0);
        const table = r.win.CSVHandler.csvState.dataEntryGrid.table;
        const skus = () => table.shown.map((row: string[]) => row[0]);
        const said: Array<{ shown: number; total: number }> = [];
        table.addEventListener('dbmn-table-shown', (e: { detail: { shown: number; total: number } }) => said.push(e.detail));
        table._sortBy(table.columns.find((c: { id: string }) => c.id === '0'), 'asc');   // (as a click on the heading does)
        await settle();
        expect(skus()).to.deep.equal(['A', 'B', '']);
        const box = r.win.document.body.appendChild(r.win.document.createElement('input'));   // (Validate's own box, validate-search.js)
        table.searchWith(box, null);
        table.search = 'B';
        await settle(400);
        expect(skus()).to.deep.equal(['B']);
        expect(said.at(-1)).to.include({ shown: 1, total: 2 });
    });

    it('pasted with headings: by name, in any order, over the row it opened on, and what has no field is said', async () => {
        const r = await run({ values: { site: 'S1', sku: 'WOOF' } });
        r.grid.pasteIntoGrid('Site\tSKU\tColour\nS2\tA\tred\nS3\tB\tblue\n', 0, 0);
        expect(r.model()).to.deep.equal([['A', '', 'S2'], ['B', '', 'S3'], ['', '', '']]);
        expect(r.notes[0]).to.match(/^Left out: Colour\./);
    });

    it('pasted without headings: across and down; too many columns stays here and points at Run file', async () => {
        const r = await run();
        r.grid.pasteIntoGrid('A\tx\tS1\nB\ty\tS2', 0, 0);
        expect(r.model()).to.deep.equal([['A', 'x', 'S1'], ['B', 'y', 'S2'], ['', '', '']]);
        r.grid.pasteIntoGrid('1\t2\t3\t4', 0, 0);
        expect(r.notes[0]).to.match(/4 columns.*Run file/);
        expect(r.win.CSVHandler.csvState.modalStep).to.equal(3);
        expect(r.model()[0][0]).to.equal('A');
    });

    it('only optional columns and nothing typed: Execute sends one request with none of them', async () => {
        const r = await run({}, { id: 'ep-1', name: 'Orders', method: 'GET', path: '/orders', queryParams: { status: '{{status:string|opt}}' } });
        expect(r.$('csvExecuteBtn').disabled).to.equal(false);
        expect(r.grid.getGridDataAsCSV()).to.equal('status\n""');
    });

    it('a date or time never given a value opens at now: a datetime in the environment\'s timezone, a day by this clock', async () => {
        const dated = { id: 'ep-1', name: 'Dated', method: 'POST', path: '/x', body: '{"at":"{{at:datetime}}","utc":"{{utc:datetime|iso}}","day":"{{day:date}}"}' };
        const wall = (timeZone?: string) => new Date().toLocaleString('sv-SE', timeZone ? { timeZone } : {}).replace(' ', 'T');
        const r = await run({ timezone: 'Asia/Tokyo' }, dated);
        const [at, utc, day] = r.model()[0];
        const apart = (a: string, b: string) => Math.abs(Date.parse(a + 'Z') - Date.parse(b + 'Z'));
        expect(apart(at, wall('Asia/Tokyo'))).to.be.lessThan(60_000);
        expect(apart(utc, wall('UTC'))).to.be.lessThan(60_000);
        expect(day).to.equal(wall().slice(0, 10));
        expect(r.model()[1], 'the empty row has none').to.deep.equal(['', '', '']);
        expect((await run({ timezone: 'Asia/Tokyo', values: { at: '2024-01-05T10:00:00' } }, dated)).model()[0][0]).to.equal('2024-01-05T10:00:00');
    });

    it('a parameter switched off has no column', async () => {
        const r = await run({}, { ...ITEM, queryParams: { q: { value: '{{term}}', enabled: false } } });
        expect(r.win.CSVHandler.csvState.gridTemplateVariables.map((v: { name: string }) => v.name)).to.deep.equal(['sku', 'note', 'site']);
    });

    it('what a name was given before is suggested, never forced', async () => {
        const r = await run({ offered: { sku: ['WOOF', 'WAG'] } });
        const column = r.win.CSVHandler.csvState.dataEntryGrid.table.columns.find((c: { id: string }) => c.id === '0');
        expect(column.editor.options()).to.deep.equal(['WOOF', 'WAG']);
        expect(column.editor.anyValue).to.equal(true);
    });

    it('typed values with no work done since it opened are not "unsaved"', async () => {
        const r = await run({ values: { sku: 'WOOF', site: 'S1' } });
        const state = r.win.CSVHandler.csvState;
        expect(r.win.BatchStepper.hasUnsavedWork(state)).to.equal(false);
        await r.type(0, 0, 'WAG');
        expect(r.win.BatchStepper.hasUnsavedWork(state)).to.equal(true);
    });

    it('Run file is as it was: Source first, no Enter Data, four steps, no empty row added', async () => {
        const r = await run({}, ITEM, false);
        expect(r.$('csvEnterDataBtn')).to.equal(null);
        const labels = Array.from(r.win.document.querySelectorAll('#batchStepper .dbmn-step-label')).map(e => (e as HTMLElement).textContent);
        expect(labels).to.deep.equal(['Source', 'Map', 'Validate', 'Review']);
        r.grid.populateGridFromMappedData({ headers: ['sku', 'note', 'site'], rows: [['A', '', 'S1']] }, ['sku', 'note', 'site'].map(n => ({ name: n, mappedTo: n })));
        expect(r.model()).to.deep.equal([['A', '', 'S1']]);
    });
});
