// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { expect } from 'chai';
import { JSDOM } from 'jsdom';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Run Batch's Map with functions (James, 2026-11-25): the Transform drop-down is gone; each mapped column has the fx
 * button (white to add, yellow with steps); a column with steps shows In above Out in its Sample, worked out by the
 * host (map-functions.ts: answered here as the host would); a column without steps is as before; the steps are
 * remembered with the column.
 *
 * Loads the REAL src/webviews/shared/data-transformer.js and its modules into JSDOM.
 */
const SHARED = path.resolve(__dirname, '../../../../../src/webviews/shared');
const SCRIPTS = ['json-comment-stripper.js', 'template-rename.js', 'template-rules.js', 'dt-data-entry-grid.js', 'date-read.js', 'dt-type-coercion.js', 'dt-data-ingestion.js',
    'dt-data-preview.js', 'dt-mismatch-repair.js', 'dt-batch-config.js', 'dbmn-formula.js', 'data-transformer.js'];
const HEADERS = ['sku', 'uom', 'qty'];
const ROWS = [['SKU-1', ' ea ', '5'], ['SKU-2', 'CS', '7']];
const UOM_STEPS = [{ fn: 'trim' }, { fn: 'upper' }, { fn: 'ifis', is: 'EA', then: 'EACH', else: '' }];

type Posted = { type: string; seq?: number; variable?: string; fns?: unknown; formula?: string; mapping?: Record<string, string>; endpoint?: { dataLoadingConfig?: Record<string, unknown> } };

function load(dataLoadingConfig: Record<string, unknown>) {
    const dom = new JSDOM(`<!DOCTYPE html><body>
        <div id="csvMappingStep"><div id="columnMappingTable"></div>
            <div id="updateTemplateOption" class="hidden"><input type="checkbox" id="updateTemplateCheckbox"><span id="updateTemplateRenames"></span></div>
        </div>
        <select id="batchErrorModeSelect"><option value="continue" selected>Continue processing</option></select>
    </body>`, { runScripts: 'outside-only' });
    const win = dom.window as unknown as Window & { CSVHandler: any; vscode: { postMessage: (m: Posted) => void } };
    const posted: Posted[] = [];
    win.vscode = { postMessage: (m: Posted) => { posted.push(m); } };
    for (const file of SCRIPTS) { dom.window.eval(fs.readFileSync(path.join(SHARED, file), 'utf8')); }
    const variable = (name: string) => ({ name, dataType: 'string', mapped: false, mappedTo: null, column: null });
    win.CSVHandler.setState({
        endpointId: 'ep-1',
        endpointConfig: { id: 'ep-1', name: 'Inventory', dataLoadingConfig: { detectArrays: true, repeatableArrays: [], ...dataLoadingConfig } },
        currentHeaders: HEADERS,
        currentParsedData: { headers: HEADERS, rows: ROWS },
        templateVariables: ['sku', 'uom', 'qty'].map(variable)
    });
    const row = (name: string) => dom.window.document.querySelector(`#columnMappingTable tr[data-variable="${name}"]`) as HTMLElement;
    /** The host's answers, as map-functions.ts gives them: the list, then each sample asked for. */
    const answer = async () => {
        await new Promise(r => setTimeout(r, 0));
        if (posted.some(m => m.type === 'map.functions')) {
            win.CSVHandler.handleMessage({ type: 'map.functionsList', functions: [{ id: 'trim', label: 'Trim spaces', sql: ['TRIM(', 'x', ')'] }], defaults: {} });
        }
        await new Promise(r => setTimeout(r, 0));
        posted.filter(m => m.type === 'map.functionsSample').forEach(m => {
            win.CSVHandler.handleMessage({ type: 'map.functionsSample', seq: m.seq, variable: m.variable,
                rows: [{ before: ' ea ', steps: ['ea', 'EA', 'EACH'], after: 'EACH' }, { before: 'CS', steps: ['CS', 'CS', 'CS'], after: 'CS' }] });
        });
        await new Promise(r => setTimeout(r, 0));
    };
    const save = () => { win.CSVHandler.updateEndpointConfiguration(); return posted.filter(m => m.type === 'saveEndpoint').pop()?.endpoint?.dataLoadingConfig; };
    return { win, dom, posted, row, answer, save };
}

describe('Run Batch — Map with functions (fx)', () => {
    it('the Transform drop-down is gone; each mapped column has the fx button, white with no steps', () => {
        const { win, row } = load({});
        win.CSVHandler.populateColumnMappingTable();
        expect(row('sku').querySelector('.source-format-select')).to.equal(null);
        const fx = row('sku').querySelector('.map-fx-slot .dbmn-fx-btn') as HTMLElement;
        expect(fx, 'fx on a mapped column').to.not.equal(null);
        expect(fx.textContent).to.equal('fx');
        expect(fx.classList.contains('is-on')).to.equal(false);
        // (no steps: the Sample as before, one value)
        expect(row('sku').querySelector('.map-sample-cell')!.classList.contains('has-fx')).to.equal(false);
    });

    it('steps remembered with the column come back: yellow fx, and the Sample shows In above Out from the host', async () => {
        const { win, row, posted, answer } = load({ columnMappings: { uom: 'uom' }, columnFunctions: { uom: UOM_STEPS } });
        win.CSVHandler.populateColumnMappingTable();
        await answer();
        expect(win.CSVHandler.csvState.functionSteps.uom).to.deep.equal(UOM_STEPS);
        const asked = posted.filter(m => m.type === 'map.functionsSample' && m.variable === 'uom').pop();
        expect(asked?.fns).to.deep.equal(UOM_STEPS);
        const cell = row('uom').querySelector('.map-sample-cell')!;
        expect(cell.classList.contains('has-fx')).to.equal(true);
        expect(cell.querySelector('.source-sample-cell')!.textContent).to.equal('In ea ');
        expect(cell.querySelector('.target-sample-cell')!.textContent).to.equal('OutEACH');
        expect(cell.querySelector('.target-sample-cell .map-io-v')!.classList.contains('is-changed')).to.equal(true);
        // (and In stays shown once the table's watcher has run: it took the two cells, with no text of their own, for
        // the same value and hid In. James, 2026-11-26: "we've lost the in out")
        await new Promise(resolve => setTimeout(resolve, 10));
        expect(cell.classList.contains('sample-same'), 'In is not hidden').to.equal(false);
        expect(row('uom').querySelector('.map-fx-slot .dbmn-fx-btn')!.classList.contains('is-on')).to.equal(true);
        expect(row('uom').querySelector('.status-cell .status-indicator')!.textContent).to.equal('✓');
        // (sku has no steps: no sample asked for it)
        expect(posted.some(m => m.type === 'map.functionsSample' && m.variable === 'sku')).to.equal(false);
    });

    it('a save remembers each mapped variable\'s steps with its column; a variable whose steps were removed forgets them', () => {
        const { win, save } = load({ columnFunctions: { qty: [{ fn: 'readnum', as: 'cobol' }] } });
        win.CSVHandler.setState({ templateVariables: [{ name: 'uom', mappedTo: 'uom' }, { name: 'qty', mappedTo: 'qty' }, { name: 'sku', mappedTo: null }] });
        win.CSVHandler.csvState.functionSteps = { uom: UOM_STEPS, qty: [] };
        const saved = save();
        expect(saved?.columnFunctions).to.deep.equal({ uom: UOM_STEPS });
        expect(saved?.columnMappings).to.deep.equal({ uom: 'uom', qty: 'qty' });
    });

    it('a formula applied on Map is the variable\'s chain this run (dobermann#30): the fx coloured, the Sample asked with it, never kept with the mapping', async () => {
        const { win, row, posted, answer, save } = load({ columnMappings: { uom: 'uom' } });
        win.CSVHandler.setState({ formulas: { uom: 'trim | upper' } });
        win.CSVHandler.populateColumnMappingTable();
        await answer();
        const asked = posted.filter(m => m.type === 'map.functionsSample' && m.variable === 'uom').pop();
        expect(asked?.formula).to.equal('trim | upper');
        expect(asked?.mapping).to.include({ uom: 'uom' });
        const fx = row('uom').querySelector('.map-fx-slot .dbmn-fx-btn') as HTMLElement;
        expect(fx.classList.contains('is-on')).to.equal(true);
        expect(fx.title).to.equal('trim | upper');
        expect(save()?.columnFormulas).to.equal(undefined);
    });

    it('the builder\'s table: a file value changed and a sample added are tried on, the file never changed (James, 2026-12-04)', async () => {
        const { win, row, posted, answer } = load({ columnMappings: { uom: 'uom' } });
        win.CSVHandler.populateColumnMappingTable();
        await answer();
        type Opened = { ownSamples?: { canEdit(c: string): boolean }; analyse(ask: unknown): Promise<unknown> };
        let opened: Opened | null = null;
        (win as unknown as { DbmnFormula: { open(o: Opened): Promise<null> } }).DbmnFormula.open = o => { opened = o; return new Promise(() => undefined); };
        (row('uom').querySelector('.map-fx-slot .dbmn-fx-btn') as HTMLElement).click();
        // (the template's own chain asked first: none)
        await new Promise(r => setTimeout(r, 0));
        const chainAsk = posted.filter(m => m.type === 'map.templateChain').pop();
        if (chainAsk) win.CSVHandler.handleMessage({ type: 'map.templateChain', seq: chainAsk.seq, chain: '' });
        for (let i = 0; i < 5 && !opened; i++) await new Promise(r => setTimeout(r, 0));
        const o = opened as unknown as Opened;
        expect(o, 'the builder opened').to.not.equal(null);
        expect(o.ownSamples?.canEdit('uom')).to.equal(true);
        expect(o.ownSamples?.canEdit('(trim)')).to.equal(false);
        void o.analyse({ text: 'trim', pos: null, samples: { edits: [{ index: 1, column: 'uom', value: 'pk' }], added: [{ column: 'uom', value: ' bx ' }] } });
        const sent = posted.filter(m => m.type === 'map.formula').pop() as unknown as { rows: unknown[][] };
        expect(sent.rows).to.deep.equal([['SKU-1', ' ea ', '5'], ['SKU-2', 'pk', '7'], ['', ' bx ', '']]);
        expect(ROWS[1]).to.deep.equal(['SKU-2', 'CS', '7']);
    });

    it('steps that change nothing (a list only checks) show the value once, no In and Out (James, 2026-12-01)', async () => {
        const { win, row, posted } = load({ columnMappings: { uom: 'uom' } });
        win.CSVHandler.setState({ formulas: { uom: "list:'EA' 'CS'" } });
        win.CSVHandler.populateColumnMappingTable();
        await new Promise(r => setTimeout(r, 0));
        posted.filter(m => m.type === 'map.functionsSample').forEach(m => {
            win.CSVHandler.handleMessage({ type: 'map.functionsSample', seq: m.seq, variable: m.variable, rows: [{ before: 'EA', steps: ['EA'], after: 'EA' }] });
        });
        await new Promise(r => setTimeout(r, 10));
        const cell = row('uom').querySelector('.map-sample-cell')!;
        expect(cell.classList.contains('sample-same')).to.equal(true);
        expect(cell.querySelector('.map-io')).to.equal(null);
        expect(cell.querySelector('.target-sample-cell')!.textContent).to.equal('EA');
        expect(row('uom').querySelector('.status-cell .status-indicator')!.textContent).to.equal('✓');
    });

    it('the template\'s own chain lights the fx too (James, 2026-12-01: "this IS a formula"), unless this run replaced it', () => {
        const { win, row } = load({ columnMappings: { uom: 'uom' } });
        win.CSVHandler.setState({ templateVariables: [{ name: 'uom', dataType: 'string', formatModifier: 'string | list:uom wms', mapped: true, mappedTo: 'uom', column: null }] });
        win.CSVHandler.populateColumnMappingTable();
        const fx = row('uom').querySelector('.map-fx-slot .dbmn-fx-btn') as HTMLElement;
        expect(fx.classList.contains('is-on')).to.equal(true);
        expect(fx.title).to.equal('list:uom wms');
        // (a formula applied as empty replaces it: the fx goes quiet)
        win.CSVHandler.setState({ formulas: { uom: '' } });
        win.CSVHandler.populateColumnMappingTable();
        expect((row('uom').querySelector('.map-fx-slot .dbmn-fx-btn') as HTMLElement).classList.contains('is-on')).to.equal(false);
    });

    it('Update Endpoint Template offers to write a formula into the template, ticked to start with; ticked at Next, the batch carries it (dobermann#30)', async () => {
        const { win, dom, answer } = load({ columnMappings: { uom: 'uom' } });
        win.CSVHandler.setState({ formulas: { uom: 'trim | upper' } });
        win.CSVHandler.populateColumnMappingTable();
        await answer();
        win.CSVHandler.refreshUpdateTemplateOption && win.CSVHandler.refreshUpdateTemplateOption();
        const option = dom.window.document.getElementById('updateTemplateOption')!;
        expect(option.classList.contains('hidden')).to.equal(false);
        // (ticked: opt out, James 2026-12-02; unticked by hand, it stays unticked)
        const box = dom.window.document.getElementById('updateTemplateCheckbox') as HTMLInputElement;
        expect(box.checked, 'ticked once a formula is applied').to.equal(true);
        box.checked = false;
        box.dispatchEvent(new dom.window.Event('change'));
        win.CSVHandler.refreshUpdateTemplateOption();
        expect(box.checked, 'left as unticked').to.equal(false);
    });

    it('ticked, Next: Validate saves the formula into the template at once, not after the batch (James, 2026-12-02)', async () => {
        const { win, posted, answer } = load({ columnMappings: { uom: 'uom' } });
        win.CSVHandler.setState({ formulas: { uom: 'trim | upper' }, modalStep: 2 });
        win.CSVHandler.populateColumnMappingTable();
        await answer();
        win.CSVHandler.refreshUpdateTemplateOption();
        try { win.CSVHandler.goToNextStep(); } catch { /* Validate's grid isn't in this page: only what Next posts is checked */ }
        const saved = posted.filter(m => m.type === 'map.saveTemplateChains');
        expect(saved).to.have.length(1);
        expect(saved[0]).to.deep.include({ endpointId: 'ep-1' });
        expect((saved[0] as unknown as { chains: Record<string, string> }).chains).to.deep.equal({ uom: 'trim | upper' });
        // (nothing left for the run to write again)
        expect(win.CSVHandler.csvState.pendingTemplateChains).to.equal(null);
    });
});

