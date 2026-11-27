// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { expect } from 'chai';
import { JSDOM } from 'jsdom';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Run Batch's Map: a variable can be set to "Enter by hand" instead of a column (#31).
 *
 * A file often has only some of the values; the rest are typed on Validate, where a list or
 * lookup column offers its values. Map used to refuse to go on until every needed variable had
 * a column, so the way through was to map it to an unrelated column and overwrite the cells.
 */
const SHARED = path.resolve(__dirname, '../../../../../src/webviews/shared');
const SCRIPTS = ['dbmn-toast.js', 'json-comment-stripper.js', 'template-rename.js', 'dt-data-entry-grid.js', 'date-read.js', 'dt-type-coercion.js', 'dt-data-ingestion.js',
    'dt-data-preview.js', 'dt-mismatch-repair.js', 'dt-batch-config.js', 'data-transformer.js'];
const HEADERS = ['sku', 'qty'];
const BY_HAND = '__dbmn_enter_by_hand__';

type Posted = { type: string; endpoint?: { dataLoadingConfig?: { columnMappings?: Record<string, string>; enteredByHand?: string[] } } };

function load(dataLoadingConfig: object = {}) {
    const dom = new JSDOM(`<!DOCTYPE html><body>
        <div id="csvMappingStep"><div id="columnMappingTable"></div>
            <div id="updateTemplateOption" class="hidden"><input type="checkbox" id="updateTemplateCheckbox"><span id="updateTemplateRenames"></span></div>
        </div>
    </body>`, { runScripts: 'outside-only' });
    const win = dom.window as unknown as Window & { CSVHandler: any; vscode: { postMessage: (m: Posted) => void } };
    const posted: Posted[] = [];
    win.vscode = { postMessage: (m: Posted) => { posted.push(m); } };
    for (const file of SCRIPTS) { dom.window.eval(fs.readFileSync(path.join(SHARED, file), 'utf8')); }
    win.CSVHandler.setState({
        endpointId: 'ep-1', endpointConfig: { id: 'ep-1', dataLoadingConfig },
        sourceType: 'file', currentHeaders: HEADERS,
        currentParsedData: { headers: HEADERS, rows: [['SKU-1', '5'], ['SKU-2', '7']] },
        // reasonCode has no column in the file; note is optional
        templateVariables: [
            { name: 'sku', dataType: 'string', mapped: false, mappedTo: null, column: null },
            { name: 'qty', dataType: 'number', mapped: false, mappedTo: null, column: null },
            { name: 'reasonCode', dataType: 'string', mapped: false, mappedTo: null, column: null },
            { name: 'note', dataType: 'string', formatModifier: 'opt', mapped: false, mappedTo: null, column: null }
        ]
    });
    win.CSVHandler.populateColumnMappingTable();
    return { win, posted };
}

const dropdown = (win: any, name: string) => win.document.querySelector(`#columnMappingTable tr[data-variable="${name}"] select.mapping-dropdown`) as HTMLSelectElement;
const missing = (win: any) => win.CSVHandler.getVariablesThatNeedMapping().filter((v: any) => !v.mapped).map((v: any) => v.name);
const choose = (win: any, name: string, value: string) => { dropdown(win, name).value = value; win.CSVHandler.updateVariableMapping(name, value); };

describe('Run Batch Map — a variable entered by hand on Validate (#31)', () => {
    it('a variable with no column stops Next, until it is set to Enter by hand', () => {
        const { win } = load();
        expect(missing(win), 'before').to.deep.equal(['reasonCode']);
        expect(win.CSVHandler.areAllRequiredVariablesMapped()).to.equal(false);

        const options = Array.from(dropdown(win, 'reasonCode').options).map(o => o.textContent);
        expect(options).to.include('Enter by hand');
        choose(win, 'reasonCode', BY_HAND);

        expect(missing(win), 'after').to.deep.equal([]);
        expect(win.CSVHandler.areAllRequiredVariablesMapped()).to.equal(true);
        // It has no column: Validate's grid gives it an empty one to type into
        const v = win.CSVHandler.getState().templateVariables.find((x: any) => x.name === 'reasonCode');
        expect(v.byHand).to.equal(true);
        expect(v.mappedTo || null).to.equal(null);
        expect(dropdown(win, 'reasonCode').classList.contains('unmapped-highlight')).to.equal(false);
    });

    it('choosing a column again forgets Enter by hand', () => {
        const { win } = load();
        choose(win, 'reasonCode', BY_HAND);
        choose(win, 'reasonCode', 'sku');
        const v = win.CSVHandler.getState().templateVariables.find((x: any) => x.name === 'reasonCode');
        expect(v.byHand).to.equal(false);
        expect(v.mappedTo).to.equal('sku');
        choose(win, 'reasonCode', '');
        expect(missing(win)).to.deep.equal(['reasonCode']);
    });

    it('is remembered with the endpoint\'s mapping, and a column it once had is dropped', () => {
        const { win, posted } = load({ columnMappings: { reasonCode: 'oldColumn' } });
        choose(win, 'reasonCode', BY_HAND);
        win.CSVHandler.saveRememberedMapping();
        const saved = posted.filter(m => m.type === 'saveEndpoint').pop();
        expect(saved, 'the endpoint is saved').to.not.equal(undefined);
        expect(saved!.endpoint!.dataLoadingConfig!.enteredByHand).to.deep.equal(['reasonCode']);
        expect(saved!.endpoint!.dataLoadingConfig!.columnMappings).to.deep.equal({ sku: 'sku', qty: 'qty' });
    });

    it('the next file for the endpoint starts with it set to Enter by hand', () => {
        const { win } = load({ enteredByHand: ['reasonCode'] });
        expect(dropdown(win, 'reasonCode').value).to.equal(BY_HAND);
        expect(missing(win)).to.deep.equal([]);
    });

    it('a remembered Enter by hand comes before a column of the same name, as a remembered column does', () => {
        const { win } = load({ enteredByHand: ['sku'] });
        expect(dropdown(win, 'sku').value).to.equal(BY_HAND);
    });
});
