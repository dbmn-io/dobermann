// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { expect } from 'chai';
import { JSDOM, VirtualConsole } from 'jsdom';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Execute on Validate (James, 2026-12-24: "an option just to go direct to execute"): Validate's checks, then the run,
 * with no window unless the host says to ask. The real footer and Review markup and the real page scripts in JSDOM;
 * the host is a list of what was posted, answered by hand.
 */
const ROOT = path.resolve(__dirname, '../../../../..');
const SCRIPTS = ['shared/json-comment-stripper.js', 'shared/template-rename.js', 'shared/batch-explainer.js', 'shared/request-preview.js', 'shared/template-rules.js',
    'shared/dt-data-entry-grid.js', 'shared/date-read.js', 'shared/dt-type-coercion.js', 'shared/dt-data-ingestion.js', 'shared/dt-data-preview.js',
    'shared/dt-mismatch-repair.js', 'shared/dt-batch-config.js', 'run-batch/run-batch-confirm.js', 'run-batch/execute-count.js', 'shared/data-transformer.js'];
const PLAN = { method: 'POST', urlTemplate: '/stock', shape: 'flat', arrayPath: null, arrayCandidates: [], reps: { applies: false, label: '', value: 1 }, totals: { rows: 2, requests: 2 }, requests: [], groups: null };
const settle = (ms = 30) => new Promise(resolve => setTimeout(resolve, ms));

type Posted = Record<string, unknown> & { type: string };

async function validate(issues: { valid: boolean; rowCount: number; lines: string[] } = { valid: true, rowCount: 0, lines: [] }) {
    const source = fs.readFileSync(path.join(ROOT, 'src/screens/run-batch/run-batch-page.ts'), 'utf8');
    const markup = source.slice(source.indexOf('<div id="csvJsonPreviewStep"'), source.indexOf('<!-- Monaco Editor -->'));
    const dom = new JSDOM(`<!DOCTYPE html><body data-endpoint-id="ep-1"><div id="csvDataValidationStep"></div>${markup}</body>`, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const win = dom.window as any;
    const posted: Posted[] = [];
    const windows: Array<{ title: string; fields?: unknown }> = [];
    let answer: unknown = { actionId: 'cancel' };
    win.vscode = { postMessage: (m: Posted) => posted.push(m) };
    win.DbmnModal = { show: (spec: { title: string }) => { windows.push(spec); return Promise.resolve(answer); }, alert: (spec: { title: string }) => windows.push(spec) };
    for (const file of SCRIPTS) dom.window.eval(fs.readFileSync(path.join(ROOT, 'src/webviews', file), 'utf8'));
    win.DTDataEntryGrid.refreshGridIssues = () => issues;
    win.DTDataEntryGrid.hasGridData = () => true;
    win.DTDataEntryGrid.getGridDataAsCSV = () => 's\nA\nB';
    win.DTDataEntryGrid.getGridDataAsCSVBatched = undefined;
    win.CSVHandler.setState({ endpointId: 'ep-1', endpointConfig: { id: 'ep-1', name: 'Stock', method: 'POST', path: '/stock' }, gridInitialized: true, gridDataModel: [['A'], ['B']],
        gridTemplateVariables: [{ name: 's', dataType: 'string' }], sourceType: 'grid', modalStep: 3 });
    win.CSVHandler.updateCSVNavigationButtons();
    const $ = (id: string) => dom.window.document.getElementById(id) as HTMLButtonElement;
    const host = async (data: Record<string, unknown>) => { win.dispatchEvent(new win.MessageEvent('message', { data })); await settle(); };
    const of = (type: string) => posted.filter(m => m.type === type);
    return { win, $, host, of, windows, press: async () => { win.CSVHandler.startDataLoading(); await settle(60); }, answers: (value: unknown) => { answer = value; } };
}

/** Review's plan made, and the endpoint saved, as the host answers. */
async function planned(v: Awaited<ReturnType<typeof validate>>) {
    await v.host({ type: 'bulkJsonGenerated', mode: 'preview', plan: PLAN, jsonPreview: '', detectedArrays: [] });
    expect(v.of('saveEndpoint'), 'the run starts once it is planned').to.have.length(1);
    await v.host({ type: 'endpointSaved', endpoint: { id: 'ep-1', name: 'Stock', method: 'POST', path: '/stock' } });
    expect(v.of('runBatch.executeAsk')).to.have.length(1);
}

describe('Run Batch: Execute on Validate', () => {
    it('Validate has Execute as its main button, and Next: Review beside it', async () => {
        const v = await validate();
        expect(v.$('csvExecuteBtn').classList.contains('hidden')).to.equal(false);
        expect(v.$('csvExecuteBtn').disabled).to.equal(false);
        expect(v.$('csvNextBtn').textContent).to.equal('Next: Review');
        expect(v.$('csvNextBtn').className).to.contain('btn-secondary').and.not.to.contain('btn-primary');
    });

    it('one click runs it: checked, planned, sent, with no window', async () => {
        const v = await validate();
        await v.press();
        expect(v.of('executeBulkLoadCommand'), 'not before it is planned').to.have.length(0);
        await planned(v);
        await v.host({ type: 'runBatch.executeConfirm', summary: { ask: false, sentence: '2 rows as 2 requests', guard: null, warnings: [] } });
        expect(v.windows).to.have.length(0);
        expect(v.of('executeBulkLoadCommand')).to.have.length(1);
        expect(v.of('executeBulkLoadCommand')[0].jsonData).to.deep.equal([{ s: 'A' }, { s: 'B' }]);
    });

    it('rows to fix: it stops on Validate and says so, and Execute comes back', async () => {
        const v = await validate({ valid: false, rowCount: 1, lines: ['s is empty'] });
        await v.press();
        expect(v.windows.map(w => w.title)).to.deep.equal(['Can\'t continue yet']);
        expect(v.of('generateBulkJson')).to.have.length(0);
        expect(v.$('csvExecuteBtn').textContent).to.equal('Execute');
        expect(v.$('csvExecuteBtn').disabled).to.equal(false);
    });

    it('a plan that cannot be made: nothing is sent, Review says why, and a later plan does not run by itself', async () => {
        const v = await validate();
        await v.press();
        await v.host({ type: 'bulkJsonGenerated', error: 'user is not in the environment' });
        expect(v.$('requestPreviewList').textContent).to.contain('user is not in the environment');
        expect(v.$('csvExecuteBtn').disabled).to.equal(false);
        await v.host({ type: 'bulkJsonGenerated', mode: 'preview', plan: PLAN, jsonPreview: '', detectedArrays: [] });
        expect(v.of('saveEndpoint')).to.have.length(0);
    });

    it('Review still waits for its own Execute', async () => {
        const v = await validate();
        v.win.CSVHandler.goToNextStep();
        await settle(60);
        await v.host({ type: 'bulkJsonGenerated', mode: 'preview', plan: PLAN, jsonPreview: '', detectedArrays: [] });
        expect(v.of('saveEndpoint')).to.have.length(0);
        await v.press();
        expect(v.of('saveEndpoint')).to.have.length(1);
    });

    it('production asks first: Cancel sends nothing; Execute sends its yes', async () => {
        const guard = { ask: true, environment: 'Prod' };
        const summary = { ask: true, sentence: '2 rows as 2 requests to Prod', guard, warnings: [] };
        const cancelled = await validate();
        await cancelled.press();
        await planned(cancelled);
        await cancelled.host({ type: 'runBatch.executeConfirm', summary });
        expect(cancelled.windows).to.have.length(1);
        expect(cancelled.windows[0].fields, 'no choices to make').to.equal(undefined);
        expect(cancelled.of('executeBulkLoadCommand')).to.have.length(0);

        const agreed = await validate();
        agreed.answers({ actionId: 'execute' });
        await agreed.press();
        await planned(agreed);
        await agreed.host({ type: 'runBatch.executeConfirm', summary });
        expect(agreed.of('executeBulkLoadCommand')).to.have.length(1);
    });

    it('says how many requests it sends, once the host has counted them; an answer to older rows is dropped', async () => {
        const v = await validate();
        v.win.ExecuteCount.changed();
        await settle(300);
        const asked = v.of('runBatch.count');
        expect(asked).to.have.length(1);
        expect(asked[0].parsedData).to.deep.equal({ headers: ['s'], rows: [['A'], ['B']] });
        await v.host({ type: 'runBatch.count', ask: 0, requests: 9 });
        expect(v.$('csvExecuteBtn').textContent).to.equal('Execute');
        await v.host({ type: 'runBatch.count', ask: asked[0].ask, requests: 1 });
        expect(v.$('csvExecuteBtn').textContent).to.equal('Execute 1 request');
    });

    it('a large file is not counted', async () => {
        const v = await validate();
        v.win.CSVHandler.setState({ gridDataModel: Array.from({ length: 5001 }, () => ['A']) });
        v.win.ExecuteCount.changed();
        await settle(300);
        expect(v.of('runBatch.count')).to.have.length(0);
        expect(v.$('csvExecuteBtn').textContent).to.equal('Execute');
    });
});
