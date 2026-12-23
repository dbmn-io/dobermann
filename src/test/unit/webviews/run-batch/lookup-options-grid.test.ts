// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Validate's grid, a lookup with more than one match (James, 2026-12-23: "a very clear way to show that there's options in
 * that cell"): the cell has a drop-down button, "1 of 2", the first match used; one picked is what the run's rows hold,
 * Ctrl+Z brings the last back, and another value to look up lets the pick go.
 */
import { expect } from 'chai';
import { JSDOM } from 'jsdom';
import * as fs from 'fs';
import * as path from 'path';
import { stepsForRows, templateTables, type StepsRow } from '../../../../data-loading/template-steps';
import { steppedVariablesOf } from '../../../../webviews/run-batch/batch-template-variables';
import type { LookupTable } from '../../../../services/lookup-tables/lookup-tables';

const SHARED = path.resolve(__dirname, '../../../../../src/webviews/shared');
const SCRIPTS = ['dbmn-toast.js', 'icons.js', 'json-comment-stripper.js', 'template-rename.js', 'template-rules.js', 'dt-data-entry-grid.js', 'date-read.js',
    'dt-type-coercion.js', 'dt-data-ingestion.js', 'dt-data-preview.js', 'dt-mismatch-repair.js', 'dt-batch-config.js', 'data-transformer.js'];
const BODY = JSON.stringify({ store: '{{store}}', code: '{{shipCode | lookup:shipcodes store=@store code}}', uom: '{{uom | lookup:uom tms=@ wms}}' });
const TABLES: LookupTable[] = [
    { id: 'a', name: 'shipcodes', updatedAt: '', columns: [{ id: 's', name: 'store' }, { id: 'c', name: 'code' }], rows: [{ s: '123', c: 'SHIP-A' }, { s: '123', c: 'SHIP-B' }, { s: '9', c: 'SHIP-D' }] },
    { id: 'b', name: 'uom', updatedAt: '', columns: [{ id: 't', name: 'tms' }, { id: 'w', name: 'wms' }], rows: [{ t: 'EA', w: 'EACH' }, { t: 'EA', w: 'UNIT' }, { t: 'CS', w: 'CASE' }] }
];

async function load(rows: string[][]) {
    const dom = new JSDOM(`<!DOCTYPE html><body><button id="csvNextBtn">Next</button>
        <div id="csvDataValidationStep"><div class="csv-grid-entry" id="csvGridEntry"></div><div class="grid-hint"></div></div></body>`,
        { runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window as any;
    const endpoint = { method: 'POST', path: '/x', body: BODY };
    w.vscode = {
        postMessage: (m: { type: string; rows: StepsRow[] }) => {
            if (m.type === 'template.steps') setTimeout(() => w.DTDataEntryGrid.stepsAnswered({ rows: stepsForRows(steppedVariablesOf(endpoint), m.rows, templateTables(TABLES)) }), 0);
        }
    };
    for (const file of SCRIPTS) w.eval(fs.readFileSync(path.join(SHARED, file), 'utf8'));
    w.CSVHandler.setState({ modalStep: 3, endpointConfig: { id: 'ep', body: BODY } });
    w.DTDataEntryGrid.initializeDataEntryGrid({ body: BODY });
    const vars = w.CSVHandler.csvState.gridTemplateVariables.map((v: any) => ({ ...v, mappedTo: v.name }));
    w.DTDataEntryGrid.populateGridFromMappedData({ headers: ['store', 'shipCode', 'uom'], rows }, vars);
    const settle = () => new Promise(resolve => setTimeout(resolve, 150));
    await settle();
    const table = w.document.getElementById('validateGrid');
    const column = (name: string) => table.columns.find((c: any) => c.name === name);
    const row = (i: number) => w.CSVHandler.csvState.gridDataModel[i];
    return {
        w, table, row, settle,
        choice: (i: number, name: string) => column(name).choices(row(i)),
        pick: async (i: number, name: string, value: string) => {
            table.dispatchEvent(new w.CustomEvent('dbmn-table-pick', { bubbles: true, detail: { row: row(i), id: column(name).id, value } }));
            await settle();
        },
        csv: () => String(w.DTDataEntryGrid.getGridDataAsCSV()).split('\n')
    };
}

describe('Validate: a lookup with more than one match', () => {
    it('offers its matches, the first used; one match has nothing to pick', async () => {
        const g = await load([['123', '', 'EA'], ['9', '', 'CS']]);
        expect(g.choice(0, 'shipCode')).to.deep.equal({ options: ['SHIP-A', 'SHIP-B'], value: 'SHIP-A', text: 'SHIP-A' });
        expect(g.choice(0, 'uom')).to.deep.equal({ options: ['EACH', 'UNIT'], value: 'EACH', text: 'EA → EACH' });
        expect(g.choice(1, 'shipCode')).to.equal(null);
        expect(g.choice(1, 'uom')).to.equal(null);
        expect(g.w.document.querySelector('.grid-hint').textContent).to.contain('1 row has more than one match');
        expect(g.csv()).to.deep.equal(['store,shipCode,uom', '123,SHIP-A,EA', '9,,CS']);
    });

    it('one picked is what the run gets; Ctrl+Z puts the last back', async () => {
        const g = await load([['123', '', 'EA'], ['123', '', 'EA']]);
        await g.pick(0, 'shipCode', 'SHIP-B');
        await g.pick(0, 'uom', 'UNIT');
        expect(g.choice(0, 'shipCode').value).to.equal('SHIP-B');
        expect(g.choice(0, 'uom')).to.include({ value: 'UNIT', text: 'EA → UNIT' });
        expect(g.csv()).to.deep.equal(['store,shipCode,uom,lookup:uom', '123,SHIP-B,UNIT,EA', '123,SHIP-A,EA,']);
        const ctrlZ = async () => { g.w.document.dispatchEvent(new g.w.KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })); await g.settle(); };
        await ctrlZ();
        await ctrlZ();
        expect(g.choice(0, 'uom').value).to.equal('EACH');
        expect(g.choice(0, 'shipCode').value).to.equal('SHIP-A');
        expect(g.csv()[1]).to.equal('123,SHIP-A,EA');
    });

    it('another value to look up lets the pick go', async () => {
        const g = await load([['123', 'SHIP-B', 'EA']]);
        expect(g.choice(0, 'shipCode').value).to.equal('SHIP-B');
        await g.pick(0, 'uom', 'UNIT');
        const at = g.table.columns.find((c: any) => c.name === 'uom').id;
        const set = async (value: string) => {
            const changes = [{ row: g.row(0), id: at, index: 0, value, old: g.row(0)[at] }];
            g.table.dispatchEvent(new g.w.CustomEvent('dbmn-table-edit', { bubbles: true, cancelable: true, detail: { kind: 'edit', changes, left: 0 } }));
            g.row(0)[at] = value;
            g.w.DTDataEntryGrid.validateDataModelRow(g.row(0), 0);
            await g.settle();
        };
        await set('CS');
        expect(g.choice(0, 'uom')).to.equal(null);
        expect(g.csv()).to.deep.equal(['store,shipCode,uom', '123,SHIP-B,CS']);
        await set('EA');
        expect(g.choice(0, 'uom').value).to.equal('EACH');
    });

    it('a clean file reads Valid, not Fixed, once its lookups are in; no match says what was looked for', async () => {
        const g = await load([['123', '', 'CS'], ['77', '', 'CS']]);
        const errors = g.w.CSVHandler.csvState.gridValidationErrors;
        const status = g.table.columns.find((c: any) => c.name === 'Status');
        expect(status.render(undefined, g.row(0)).textContent).to.contain('Valid');
        expect(status.render(undefined, g.row(1)).textContent).to.contain('Invalid');
        expect(JSON.stringify(Array.from(errors.values()))).to.contain('shipcodes has no code for store 77');
    });

    it('Map does not ask for a column for a field filled from others', async () => {
        const g = await load([['123', '', 'EA']]);
        g.w.CSVHandler.csvState.templateVariables = ['store', 'shipCode', 'uom'].map((name, i) => ({ name, dataType: 'string', formatModifier: ['', 'lookup:shipcodes store=@store code', 'lookup:uom tms=@ wms'][i] }));
        expect(g.w.CSVHandler.getVariablesThatNeedMapping().map((v: any) => v.name)).to.deep.equal(['store', 'uom']);
    });
});
