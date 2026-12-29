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
    'shared/dt-mismatch-repair.js', 'shared/dt-batch-config.js', 'shared/dt-auto-advance.js', 'shared/dbmn-footer.js', 'shared/dbmn-recent-runs.js', 'run-batch/run-table.js', 'run-batch/batch-stepper.js',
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
    const { runs, openRuns = true, ...table } = message as { runs?: Array<{ rows: unknown[] } & Record<string, unknown>>; openRuns?: boolean } & Record<string, unknown>;
    if (onTable) win.RunTable.open({ values: {}, offered: {}, ...table });
    if (runs) {
        // (the host: the runs with their first rows; every row of one when it is asked for)
        win.RunTable.showRuns({ open: openRuns, runs: runs.map(r => ({ ...r, rows: r.rows.length, head: r.rows.slice(0, 20) })) });
        win.vscode.postMessage = (m: { type: string; ids?: string[]; again?: boolean }) => {
            posted.push(m);
            if (m.type === 'runBatch.loadRecent') win.RunTable.loadRows({ again: m.again, rows: m.ids!.flatMap(id => runs.find(r => r.id === id)!.rows) });
        };
    }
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
    it('opens on the grid with what the environment gives in its one row', async () => {
        const r = await run({ values: { site: 'S1', sku: 'WOOF' } });
        expect(r.win.CSVHandler.csvState.modalStep).to.equal(3);
        expect(r.$('csvDataValidationStep').classList.contains('hidden')).to.equal(false);
        expect(r.model()).to.deep.equal([['WOOF', '', 'S1']]);
        expect(r.$('csvBackBtn').classList.contains('hidden')).to.equal(true);
        expect(r.$('csvExecuteBtn').disabled).to.equal(false);
        expect(r.grid.getGridDataAsCSV()).to.equal('sku,note,site\nWOOF,,S1');
    });

    it('opened with a value in it, the row is New and the only one, not checked, until it is changed or executed', async () => {
        const need = { ...ITEM, body: '{"sku":"{{sku}}","qty":"{{qty:number}}"}', path: '/items' };
        const r = await run({ values: { sku: 'book' } }, need);
        expect(r.model()).to.deep.equal([['book', '']]);
        expect(r.grid.isNewRow(r.model()[0])).to.equal(true);
        expect(r.grid.validateGridForBlankCells().valid, 'qty is not asked for yet').to.equal(true);
        await r.type(0, 1, '4');
        expect(r.model(), 'changed: another follows').to.deep.equal([['book', '4'], ['', '']]);
        await r.type(0, 1, '');
        expect(r.model(), 'back as it opened').to.deep.equal([['book', '']]);
        r.grid.removeEmptyGridRows();   // (Execute, Next)
        expect(r.grid.validateGridForBlankCells().blankCells.map((c: { col: number }) => c.col), 'executed: checked').to.deep.equal([1]);
        expect(r.grid.filledRowCount(), 'and sent, once whole').to.equal(1);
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

    it('an empty cell whose blank is filled says what is sent, until it holds a value (James, 2026-12-29)', async () => {
        const body = '{"id":"{{id:string}}","ref":"{{ref:string | if:blank @id}}"}';
        const r = await run({}, { id: 'ep-1', name: 'Manifest', method: 'POST', path: '/x', body });
        const hints = () => Array.from(r.win.document.querySelectorAll('td.grid-cell') as ArrayLike<HTMLElement>).map(td => td.dataset.blankHint);
        expect(hints()).to.deep.equal([undefined, 'Blank sends id']);
        const wide = await run({}, { id: 'ep-1', name: 'Manifest', method: 'POST', path: '/x', body: body.replace(/id(?=[:}])/g, 'warehouseOrderNumber') });
        expect(wide.win.CSVHandler.csvState.dataEntryGrid.table.columns.find((c: { id: string }) => c.id === '1').minWidth, 'room for all of it').to.be.greaterThan(200);
        const filled = await run({ values: { id: 'A1', ref: 'X9' } }, { id: 'ep-1', name: 'Manifest', method: 'POST', path: '/x', body });
        expect((filled.win.document.querySelector('td.grid-cell[data-col="1"]') as HTMLElement).dataset.blankHint).to.equal(undefined);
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
        expect(r.model(), 'one row to type in').to.have.length(1);
        expect((await run({ timezone: 'Asia/Tokyo', values: { at: '2024-01-05T10:00:00' } }, dated)).model()[0][0]).to.equal('2024-01-05T10:00:00');
    });

    it('a parameter switched off has no column', async () => {
        const r = await run({}, { ...ITEM, queryParams: { q: { value: '{{term}}', enabled: false } } });
        expect(r.win.CSVHandler.csvState.gridTemplateVariables.map((v: { name: string }) => v.name)).to.deep.equal(['sku', 'note', 'site']);
    });

    it('what a name was given before is suggested, never forced', async () => {
        const at = Date.now() - 2 * 60_000;
        const r = await run({ offered: { sku: [{ value: 'WOOF', at, endpoint: 'Item master', here: false }, { value: 'WAG', at: at - 86_400_000, endpoint: 'Item', here: true }] }, open: 'sku' });
        const column = r.win.CSVHandler.csvState.dataEntryGrid.table.columns.find((c: { id: string }) => c.id === '0');
        expect(column.editor.options()).to.deep.equal([{ value: 'WOOF', hint: '2 min ago · Item master' }, { value: 'WAG', hint: 'yesterday · this endpoint' }]);
        expect(column.editor.anyValue).to.equal(true);
        // (one field to fill in: its list is open; a pick writes the value, not its hint)
        const options = Array.from(r.win.document.querySelectorAll('.dbmn-cell-option')) as HTMLElement[];
        expect(options.map(o => (o.querySelector('.dbmn-cell-option-hint') as HTMLElement).textContent)).to.deep.equal(['2 min ago · Item master', 'yesterday · this endpoint']);
        options[0].click();
        await settle();
        expect(r.model()).to.deep.equal([['WOOF', '', ''], ['', '', '']]);
    });

    describe('Recent inputs', () => {
        const A = { sku: 'A', note: 'x', site: 'S1' }, B = { sku: 'B', site: 'S2' };
        let runs: Array<{ id: string; at: number; requests: number; rows: Array<Record<string, string>> }>;
        beforeEach(() => { runs = [{ id: 'r1', at: Date.now(), requests: 1, rows: [A] }, { id: 'r2', at: Date.now() - 3_600_000, requests: 2, rows: [B, { ...B, sku: 'C' }] }]; });
        const parts = (r: Awaited<ReturnType<typeof run>>) => {
            const all = (css: string) => Array.from(r.win.document.querySelectorAll(css)) as HTMLElement[];
            return { all, texts: (css: string) => all(css).map(e => e.textContent), click: async (css: string, n = 0) => { all(css)[n].click(); await settle(); } };
        };

        it('open as the table does, a line for each; Load all puts every run in, and nothing typed is lost to a load', async () => {
            const r = await run({ runs });
            const p = parts(r);
            expect(p.texts('.dbmn-recent-title')).to.deep.equal(['A · x', 'B · S2 and 1 more']);
            expect(p.texts('.dbmn-recent-when')).to.deep.equal(['just now', '2 requests · 1 hour ago']);
            expect(p.texts('.dbmn-recent-load')).to.deep.equal(['Load all 2']);
            // (new JSON from the input: never in the words of the Console's Re-run, which sends the same JSON)
            expect(p.texts('.dbmn-recent-btn')).to.deep.equal(['Recent inputs']);
            expect(p.texts('.dbmn-recent-execute')).to.deep.equal(['Execute', 'Execute']);
            expect(p.texts('.dbmn-recent-head')[0]).to.contain('New JSON is built from it');
            expect(p.texts('.dbmn-recent-list')[0]).to.not.match(/again|re-?run/i);
            await p.click('.dbmn-recent-load');
            expect(p.all('.dbmn-recent-list')).to.have.length(0);
            const all = [['A', 'x', 'S1'], ['B', '', 'S2'], ['C', '', 'S2'], ['', '', '']];
            expect(r.model()).to.deep.equal(all);
            expect(r.win.BatchStepper.hasUnsavedWork(r.win.CSVHandler.csvState), 'loaded, not typed').to.equal(false);
            // (another load takes their place; after an edit it goes after them)
            await p.click('.dbmn-recent-btn');
            await p.click('.dbmn-recent-what');
            expect(r.model()).to.deep.equal([['A', 'x', 'S1'], ['', '', '']]);
            await r.type(0, 0, 'TYPED');
            await p.click('.dbmn-recent-btn');
            await p.click('.dbmn-recent-what');
            expect(r.model()).to.deep.equal([['TYPED', 'x', 'S1'], ['A', 'x', 'S1'], ['', '', '']]);
            expect(r.win.BatchStepper.hasUnsavedWork(r.win.CSVHandler.csvState)).to.equal(true);
        });

        it('ticked, only those load', async () => {
            const r = await run({ runs });
            const p = parts(r);
            await p.click('.dbmn-recent-tick', 1);
            expect(p.texts('.dbmn-recent-load')).to.deep.equal(['Load 1 ticked']);
            await p.click('.dbmn-recent-load');
            expect(r.model().map(row => row[0])).to.deep.equal(['B', 'C', '']);
        });

        it('typing in the table closes the list; none, no button', async () => {
            const r = await run({ runs });
            const p = parts(r);
            r.win.document.body.dispatchEvent(new r.win.KeyboardEvent('keydown', { key: 'a', bubbles: true }));
            expect(p.all('.dbmn-recent-list')).to.have.length(0);
            expect(((await run()).win.document.querySelector('dbmn-recent-runs') as HTMLElement).hidden).to.equal(true);
        });

        it('Execute on one sends that input only; rows typed are asked about first', async () => {
            const r = await run({ runs });
            const p = parts(r);
            let executed = 0, sure = false;
            r.win.CSVHandler.startDataLoading = () => { executed++; };
            r.win.DbmnModal = { confirm: async () => sure };
            await p.click('.dbmn-recent-execute', 1);
            expect(executed).to.equal(1);
            expect(r.model().map(row => row[0])).to.deep.equal(['B', 'C', '']);
            await r.type(0, 0, 'TYPED');
            await p.click('.dbmn-recent-btn');
            await p.click('.dbmn-recent-execute');
            expect(executed, 'said no: nothing sent').to.equal(1);
            expect(r.model()[0][0]).to.equal('TYPED');
            sure = true;
            await p.click('.dbmn-recent-btn');
            await p.click('.dbmn-recent-execute');
            expect(executed).to.equal(2);
            expect(r.model()).to.deep.equal([['A', 'x', 'S1'], ['', '', '']]);
        });

        it('an order\'s heading is what is outside its lines', async () => {
            const order = { id: 'ep-1', name: 'Order', method: 'POST', path: '/orders', body: '{"customer":"{{customer}}","lines":[{"sku":"{{sku}}","qty":"{{qty:number}}"}]}' };
            const rows = [{ customer: 'Fetch', sku: 'A', qty: '1' }, { customer: 'Fetch', sku: 'B', qty: '2' }];
            const p = parts(await run({ runs: [{ id: 'r', at: Date.now(), requests: 1, rows }] }, order));
            expect(p.texts('.dbmn-recent-title')).to.deep.equal(['Fetch']);
            expect(p.texts('.dbmn-recent-detail')).to.deep.equal(['A · 1,  B · 2']);
            expect(p.texts('.dbmn-recent-when')).to.deep.equal(['2 lines · just now']);
        });

        it('a run of a hundred orders says the first, how many more, and its size', async () => {
            const order = { id: 'ep-1', name: 'Order', method: 'POST', path: '/orders', body: '{"customer":"{{customer}}","lines":[{"sku":"{{sku}}"}]}' };
            const rows = Array.from({ length: 240 }, (_, i) => ({ customer: `C${Math.floor(i / 2)}`, sku: `S${i}` }));
            const p = parts(await run({ runs: [{ id: 'r', at: Date.now(), requests: 120, rows }] }, order));
            expect(p.texts('.dbmn-recent-title')).to.deep.equal(['C0 and 119 more']);
            expect(p.texts('.dbmn-recent-when')).to.deep.equal(['120 requests · 240 rows · just now']);
            expect(p.texts('.dbmn-recent-detail')[0]).to.match(/^C1, {2}C2/);
        });

        it('the list opens over a row holding only what the environment gave', async () => {
            const r = await run({ runs, values: { site: 'S1' } });
            expect(r.win.document.querySelector('.dbmn-recent-list')).to.not.equal(null);
        });

        it('typing before the runs arrive: the list waits for its button', async () => {
            const r = await run();
            await r.type(0, 0, 'TYPED');
            r.win.RunTable.showRuns({ open: true, runs: [{ id: 'r', at: Date.now(), rows: 1, head: [A] }] });
            expect(r.win.document.querySelector('.dbmn-recent-list')).to.equal(null);
            expect((r.win.document.querySelector('dbmn-recent-runs') as HTMLElement).hidden).to.equal(false);
        });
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
