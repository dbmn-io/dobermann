// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A blank cell is judged after its steps, as the run sends it. `{{status | list:… | if:@picked=@ordered 'OK'}}` fills a
 * blank status with OK when the pick is complete: that cell isn't Required. When the pick is short the steps leave it
 * blank, and it is Required: the user picks from the list. Validate (the real dt-data-entry-grid.js, in a page) asks the
 * app for the steps' answer, as it does in Run Batch.
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';
import { stepsForRows, templateTables, type StepsRow } from '../../../../data-loading/template-steps';
import { steppedVariablesOf } from '../../../../webviews/run-batch/batch-template-variables';

const SHARED = path.resolve(__dirname, '../../../../../src/webviews/shared');
const SCRIPTS = ['json-comment-stripper.js', 'lookup-value.js', 'template-rules.js', 'dt-data-entry-grid.js', 'date-read.js'];

interface Grid {
    init(state: Record<string, unknown>, vscode: () => unknown): void;
    extractTemplateVariablesFromEndpoint(endpoint: unknown): Array<{ name: string }>;
    validateDataModelRow(row: string[], index: number): Array<{ variable: string; error: string }>;
    validateGridForBlankCells(): { valid: boolean; blankCells: Array<{ row: number; col: number }> };
    stepsAnswered(message: unknown): void;
    stepsPending(): number;
}

const BODY = JSON.stringify({
    ordered: '{{ordered:number}}',
    picked: '{{picked:number}}',
    status: "{{status:string | list:'ERROR' 'DIRTY' 'EMPTY' | if:@picked=@ordered 'OK'}}"
});

/** What Validate says of the status cell on one row: its error, 'Required', or null when it passes. */
async function statusSays(ordered: string, picked: string, status: string): Promise<string | null> {
    const dom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
    const w = dom.window as unknown as { eval(code: string): void; DTDataEntryGrid: Grid };
    for (const file of SCRIPTS) {
        const at = path.join(SHARED, file);
        if (fs.existsSync(at)) w.eval(fs.readFileSync(at, 'utf8'));
    }
    const endpoint = { method: 'POST', path: '/x', body: BODY };
    const asked: StepsRow[] = [];
    const grid = w.DTDataEntryGrid;
    const variables = grid.extractTemplateVariablesFromEndpoint(endpoint);
    const at = (name: string) => variables.findIndex(v => v.name === name);
    const row: string[] = [];
    row[at('ordered')] = ordered; row[at('picked')] = picked; row[at('status')] = status;
    grid.init({ gridTemplateVariables: variables, gridDataModel: [row], sourceTypes: {} },
        () => ({ postMessage(m: { type: string; rows: StepsRow[] }) { if (m.type === 'template.steps') asked.push(...m.rows); } }));
    grid.validateDataModelRow(row, 0);
    grid.validateGridForBlankCells();
    await new Promise(resolve => setTimeout(resolve, 5));
    grid.stepsAnswered({ rows: stepsForRows(steppedVariablesOf(endpoint), asked, templateTables([])) });
    expect(grid.stepsPending()).to.equal(0);
    const error = grid.validateDataModelRow(row, 0).find(e => e.variable === 'status');
    if (error) return error.error;
    return grid.validateGridForBlankCells().blankCells.some(c => c.col === at('status')) ? 'Required' : null;
}

describe('A blank the steps fill is not Required (Validate)', () => {
    it('picked = ordered, status blank: passes (it is sent as OK)', async () => {
        expect(await statusSays('10', '10', '')).to.equal(null);
    });
    it('a short pick, status blank: Required (the user picks one)', async () => {
        expect(await statusSays('10', '7', '')).to.equal('Required');
    });
    it('a short pick, status from the list: passes', async () => {
        expect(await statusSays('10', '7', 'DIRTY')).to.equal(null);
    });
    it('a short pick, status OK: refused, OK is not in the list', async () => {
        expect(await statusSays('10', '7', 'OK')).to.match(/OK isn't one of/);
    });
    it('a plain text field left blank is still Required', async () => {
        expect(await statusSays('10', '', '')).to.equal('Required');
    });
});

describe('A cell the template fills shows its value, and follows the row as it changes', () => {
    it('picked = ordered: OK, filled; picked short: the list again; back to equal: OK; what was typed is kept', async () => {
        const dom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
        const w = dom.window as unknown as { eval(code: string): void; DTDataEntryGrid: Grid & { filledValue(row: string[], name: string): string | null } };
        for (const file of SCRIPTS) {
            const at = path.join(SHARED, file);
            if (fs.existsSync(at)) w.eval(fs.readFileSync(at, 'utf8'));
        }
        const endpoint = { method: 'POST', path: '/x', body: BODY };
        let asked: StepsRow[] = [];
        const grid = w.DTDataEntryGrid;
        const variables = grid.extractTemplateVariablesFromEndpoint(endpoint);
        const at = (name: string) => variables.findIndex(v => v.name === name);
        const row: string[] = [];
        row[at('ordered')] = '12'; row[at('picked')] = '12'; row[at('status')] = 'DIRTY';
        grid.init({ gridTemplateVariables: variables, gridDataModel: [row], sourceTypes: {} },
            () => ({ postMessage(m: { type: string; rows: StepsRow[] }) { if (m.type === 'template.steps') asked.push(...m.rows); } }));
        const answer = async () => {
            grid.validateDataModelRow(row, 0);
            await new Promise(resolve => setTimeout(resolve, 5));
            grid.stepsAnswered({ rows: stepsForRows(steppedVariablesOf(endpoint), asked, templateTables([])) });
            asked = [];
            return grid.filledValue(row, 'status');
        };
        expect(await answer()).to.equal('OK');
        row[at('picked')] = '11';
        expect(await answer()).to.equal(null);
        expect(row[at('status')]).to.equal('DIRTY');
        row[at('picked')] = '12';
        expect(await answer()).to.equal('OK');
        expect(grid.filledValue(row, 'ordered')).to.equal(null);
    });

    it('waits until the fields it reads are typed in: nothing filled while picked or ordered is blank (James, 2026-12-18)', async () => {
        const dom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
        const w = dom.window as unknown as { eval(code: string): void; DTDataEntryGrid: Grid & { filledValue(row: string[], name: string): string | null } };
        for (const file of SCRIPTS) {
            const at = path.join(SHARED, file);
            if (fs.existsSync(at)) w.eval(fs.readFileSync(at, 'utf8'));
        }
        const endpoint = { method: 'POST', path: '/x', body: BODY };
        let asked: StepsRow[] = [];
        const grid = w.DTDataEntryGrid;
        const variables = grid.extractTemplateVariablesFromEndpoint(endpoint);
        const at = (name: string) => variables.findIndex(v => v.name === name);
        const row: string[] = [];
        row[at('ordered')] = ''; row[at('picked')] = ''; row[at('status')] = '';
        grid.init({ gridTemplateVariables: variables, gridDataModel: [row], sourceTypes: {} },
            () => ({ postMessage(m: { type: string; rows: StepsRow[] }) { if (m.type === 'template.steps') asked.push(...m.rows); } }));
        const answer = async () => {
            grid.validateDataModelRow(row, 0);
            await new Promise(resolve => setTimeout(resolve, 5));
            grid.stepsAnswered({ rows: stepsForRows(steppedVariablesOf(endpoint), asked, templateTables([])) });
            asked = [];
            return grid.filledValue(row, 'status');
        };
        expect(await answer(), 'both blank').to.equal(null);
        row[at('ordered')] = '12';
        expect(await answer(), 'picked still blank').to.equal(null);
        row[at('picked')] = '12';
        expect(await answer(), 'both typed, equal').to.equal('OK');
    });
});

describe('Tab after an edit waits for the filled values of its row (the table settle hook)', () => {
    it('a changed row: kept once the app answers, and by then the cell is filled; an answered row: nothing to wait for', async () => {
        const dom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
        const w = dom.window as unknown as { eval(code: string): void; DTDataEntryGrid: Grid & {
            filledValue(row: string[], name: string): string | null; stepsSettle(row: string[]): Promise<void> | null } };
        for (const file of SCRIPTS) {
            const at = path.join(SHARED, file);
            if (fs.existsSync(at)) w.eval(fs.readFileSync(at, 'utf8'));
        }
        const endpoint = { method: 'POST', path: '/x', body: BODY };
        let asked: StepsRow[] = [];
        const grid = w.DTDataEntryGrid;
        const variables = grid.extractTemplateVariablesFromEndpoint(endpoint);
        const at = (name: string) => variables.findIndex(v => v.name === name);
        const row: string[] = [];
        row[at('ordered')] = '12'; row[at('picked')] = '11'; row[at('status')] = 'DIRTY';
        grid.init({ gridTemplateVariables: variables, gridDataModel: [row], sourceTypes: {} },
            () => ({ postMessage(m: { type: string; rows: StepsRow[] }) { if (m.type === 'template.steps') asked.push(...m.rows); } }));
        const answer = async () => {
            await new Promise(resolve => setTimeout(resolve, 5));
            grid.stepsAnswered({ rows: stepsForRows(steppedVariablesOf(endpoint), asked, templateTables([])) });
            asked = [];
        };

        // (the user types 12 in picked and presses Tab)
        row[at('picked')] = '12';
        const wait = grid.stepsSettle(row);
        expect(wait, 'a promise while the app works it out').to.not.equal(null);
        let kept = false;
        wait!.then(() => { kept = true; });
        await new Promise(resolve => setTimeout(resolve, 20));
        expect(kept, 'not before the answer').to.equal(false);
        await answer();
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(kept).to.equal(true);
        expect(grid.filledValue(row, 'status'), 'Tab then skips the filled cell').to.equal('OK');
        expect(grid.stepsSettle(row), 'answered: Tab moves at once').to.equal(null);

        // (and back: the pick short again, the cell is the user's once more)
        row[at('picked')] = '7';
        const back = grid.stepsSettle(row);
        expect(back).to.not.equal(null);
        await answer();
        await back;
        expect(grid.filledValue(row, 'status')).to.equal(null);
    });
});

describe('A row nothing has been typed in is New: not checked, not counted, left out at Next', () => {
    it('an empty row has no Required cells and no rule errors; once something is typed it is checked as usual', () => {
        const dom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
        const w = dom.window as unknown as { eval(code: string): void; DTDataEntryGrid: Grid & { isNewRow(row: string[]): boolean } };
        for (const file of SCRIPTS) {
            const at = path.join(SHARED, file);
            if (fs.existsSync(at)) w.eval(fs.readFileSync(at, 'utf8'));
        }
        const endpoint = { method: 'POST', path: '/x', body: BODY };
        const grid = w.DTDataEntryGrid;
        const variables = grid.extractTemplateVariablesFromEndpoint(endpoint);
        const empty = variables.map(() => '');
        const typed = variables.map(() => '');
        typed[variables.findIndex(v => v.name === 'ordered')] = '12';
        grid.init({ gridTemplateVariables: variables, gridDataModel: [empty, typed], sourceTypes: {} }, () => ({ postMessage() { /* */ } }));
        expect(grid.isNewRow(empty)).to.equal(true);
        expect(grid.isNewRow(typed)).to.equal(false);
        const blanks = grid.validateGridForBlankCells().blankCells;
        expect(blanks.some(c => c.row === 0), 'the new row').to.equal(false);
        expect(blanks.some(c => c.row === 1), 'the typed row').to.equal(true);
    });
});

describe('The row being typed in: only the cells left are checked, the whole row once it is left', () => {
    it('arrive at an empty row, leave ordered blank for picked: only ordered is Required; go to another row: all of it', () => {
        const dom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
        const w = dom.window as unknown as { eval(code: string): void; DTDataEntryGrid: Grid & {
            isNewRow(row: string[]): boolean; gridHeld(detail: { row: string[]; id: string }): void } };
        for (const file of SCRIPTS) {
            const at = path.join(SHARED, file);
            if (fs.existsSync(at)) w.eval(fs.readFileSync(at, 'utf8'));
        }
        const endpoint = { method: 'POST', path: '/x', body: BODY };
        const grid = w.DTDataEntryGrid;
        const variables = grid.extractTemplateVariablesFromEndpoint(endpoint);
        const col = (name: string) => variables.findIndex(v => v.name === name);
        const other = variables.map(() => '');
        other[col('ordered')] = '1'; other[col('picked')] = '1';
        const row = variables.map(() => '');
        grid.init({ gridTemplateVariables: variables, gridDataModel: [other, row], sourceTypes: {} }, () => ({ postMessage() { /* */ } }));
        const required = () => grid.validateGridForBlankCells().blankCells.filter(c => c.row === 1).map(c => variables[c.col].name).sort();

        grid.gridHeld({ row, id: String(col('ordered')) });          // (arrived: nothing in it)
        row[col('picked')] = '5';                                     // (typed in picked by a paste, still in ordered)
        expect(grid.isNewRow(row), 'still New while typed in').to.equal(true);
        expect(required()).to.deep.equal([]);
        grid.gridHeld({ row, id: String(col('picked')) });           // (Tab: ordered left blank)
        expect(required()).to.deep.equal(['ordered']);
        grid.gridHeld({ row: other, id: String(col('ordered')) });   // (another row: the whole row)
        expect(grid.isNewRow(row)).to.equal(false);
        expect(required()).to.deep.equal(['ordered', 'status']);
    });
});
