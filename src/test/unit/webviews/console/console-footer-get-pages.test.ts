// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Get pages after page 1: the batch finished page 1 ("Execution Complete"), then runs again while its new pages load
 * into the Console. The footer said "Execution Complete" in the completed colour for the first pages, and turned to
 * running only on a later update (the Fetch all retest spec, red on main 2026-12-27). A status that comes while the
 * rows load was dropped, and the load put back page 1's state when it ended.
 * The real progress-handler.js and the page's updateExecutionStatus and paintBatchProgress, in JSDOM.
 */
import { expect } from 'chai';
import { JSDOM } from 'jsdom';
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '../../../../..');
const PAGE = fs.readFileSync(path.join(ROOT, 'src/webviews/console/console-page.js'), 'utf8');

/** A top-level function of the page, by name, up to the next top-level declaration. */
function pageFunction(name: string): string {
    const start = PAGE.indexOf(`function ${name}(`);
    const rest = PAGE.slice(start + 1);
    const end = rest.search(/\n(?:async )?function |\n\/\/ |\nconst |\nlet |\nclass /);
    return PAGE.slice(start, start + 1 + end);
}

/** A method of the page's report manager, by name, up to its closing brace at method depth. */
function pageMethod(name: string): string {
    const start = PAGE.indexOf(`\n    ${name}(`);
    const end = PAGE.indexOf('\n    }\n', start);
    return PAGE.slice(start, end + 7);
}

function load() {
    const dom = new JSDOM(`<!DOCTYPE html><body><h1 id="report-title"></h1><span id="status-badge"></span><div id="run-heading"></div><span id="info-duration"></span><button id="rerun-transaction-btn"></button><dbmn-progress id="progress-display"></dbmn-progress></body>`, { runScripts: 'outside-only', pretendToBeVisual: true });
    const win = dom.window as unknown as Record<string, unknown> & { eval(code: string): unknown };
    win.currentBatchId = 'batch-1';
    win.updateButtonVisibility = () => undefined;
    win.updateLogsTabIndicator = () => undefined;
    win.showFooterNotification = () => undefined;
    win.clearFooterNotification = () => undefined;
    win.getErrorCount = () => 0;
    win.discoverDataPaths = () => [];
    win.setExportButtonEnabled = () => undefined;
    win.formatDuration = () => '';
    win.formatIndividualDuration = () => '';
    for (const file of ['src/webviews/shared/time-formatter.js', 'src/webviews/shared/icons.js']) win.eval(fs.readFileSync(path.join(ROOT, file), 'utf8'));
    win.eval(fs.readFileSync(path.join(ROOT, 'src/webviews/console/modules/progress-handler.js'), 'utf8') + '\nwindow.ProgressHandler = ProgressHandler;');
    win.eval('var progressHandler = new ProgressHandler(); window.progressHandler = progressHandler;');
    // The report manager: its tallies and the footer painting from them, as the page has it
    win.eval(`class Manager { constructor() { this.rawData = { responses: [] }; this._liveSuccessCount = 0; this._liveErrorCount = 0; }
        ${pageMethod('paintBatchProgress')} }
        var dynamicReportManager = new Manager(); window.dynamicReportManager = dynamicReportManager;`);
    win.eval(pageFunction('updateExecutionStatus'));
    const box = win.ConsoleProgress as { phase(): string; state(): string; count(): string };
    const handler = win.progressHandler as { showLoadingProgress(l: number, t: number): void; loading: boolean };
    const manager = win.dynamicReportManager as { _liveSuccessCount: number; paintBatchProgress(total?: number): void };
    const status = (payload: Record<string, unknown>) => (win.updateExecutionStatus as (p: unknown) => void)(payload);
    return { box, handler, manager, status };
}

describe('Console footer: Get pages after page 1 (running again)', () => {
    it('page 1 finished, then the batch runs again while its new pages load: running once they are in', () => {
        const { box, handler, status } = load();
        status({ status: 'completed', progress: { completed: 1, total: 1, percentage: 100 } });
        expect([box.phase(), box.state()]).to.deep.equal(['Execution Complete', 'completed']);

        handler.showLoadingProgress(0, 10);
        status({ status: 'running', progress: { completed: 1, total: 10, percentage: 10 } });
        handler.showLoadingProgress(10, 10);
        expect([box.phase(), box.state()], 'the run that started while the rows loaded').to.deep.equal(['Executing', 'running']);
    });

    it('the end, kept while the rows load, is not undone by a late running word: completed once they are in', () => {
        const { box, handler, status } = load();
        const h = handler as unknown as { updateProgressDisplay(p: unknown): void };
        status({ status: 'running', progress: { completed: 9, total: 10, percentage: 90 } });
        handler.showLoadingProgress(0, 10);
        status({ status: 'completed', progress: { completed: 10, total: 10, percentage: 100 } });
        h.updateProgressDisplay({ status: 'running', current: 10, total: 10 });
        status({ status: 'running', progress: { completed: 10, total: 10, percentage: 100 } });
        handler.showLoadingProgress(10, 10);
        expect([box.phase(), box.state()]).to.deep.equal(['Execution Complete', 'completed']);
    });

    it('a late running word after the end, with every request done, leaves it completed (no load as well)', () => {
        const { box, status } = load();
        status({ status: 'completed', progress: { completed: 10, total: 10, percentage: 100 } });
        status({ status: 'running', progress: { completed: 10, total: 10, percentage: 100 } });
        expect([box.phase(), box.state()]).to.deep.equal(['Execution Complete', 'completed']);
    });

    it('Reprocess after the end (running, no count) still shows it running, loading or not', () => {
        for (const loading of [false, true]) {
            const { box, status, handler } = load();
            status({ status: 'completed', progress: { completed: 10, total: 10, percentage: 100 } });
            if (loading) handler.showLoadingProgress(0, 10);
            status({ status: 'running' });
            if (loading) handler.showLoadingProgress(10, 10);
            expect(box.state(), loading ? 'during a load' : 'no load').to.equal('running');
        }
    });

    it('a batch\'s end with no count still turns the footer to completed', () => {
        const { box, status } = load();
        status({ status: 'running', progress: { completed: 9, total: 10, percentage: 90 } });
        status({ status: 'completed' });
        expect([box.phase(), box.state()]).to.deep.equal(['Execution Complete', 'completed']);
    });

    it('a running status with no load says Executing, not the last run\'s "Execution Complete"', () => {
        const { box, status } = load();
        status({ status: 'completed', progress: { completed: 1, total: 1, percentage: 100 } });
        status({ status: 'running', progress: { completed: 1, total: 10, percentage: 10 } });
        expect([box.phase(), box.state()]).to.deep.equal(['Executing', 'running']);
    });

    it('a progress update while loading is kept as well', () => {
        const { box, handler } = load();
        const h = handler as unknown as { updateProgressDisplay(p: unknown): void };
        handler.showLoadingProgress(0, 5);
        h.updateProgressDisplay({ status: 'paused' });
        handler.showLoadingProgress(5, 5);
        expect([box.phase(), box.state()]).to.deep.equal(['Paused', 'paused']);
    });

    it('the tallies short of the total never read as complete while the run goes on; after its end they never make it running', () => {
        const { box, manager, status, handler } = load();
        status({ status: 'completed', progress: { completed: 1, total: 1, percentage: 100 } });
        // Get pages: the batch runs again while its rows load; the load puts back the end it saw before it
        handler.showLoadingProgress(0, 10);
        status({ status: 'running', progress: { completed: 1, total: 10, percentage: 10 } });
        manager._liveSuccessCount = 2;
        handler.showLoadingProgress(10, 10);
        manager.paintBatchProgress(10);
        expect([box.count(), box.state(), box.phase()]).to.deep.equal(['2/10', 'running', 'Executing']);
        status({ status: 'completed', progress: { completed: 10, total: 10, percentage: 100 } });
        expect([box.count(), box.state(), box.phase()]).to.deep.equal(['10/10', 'completed', 'Execution Complete']);
        // (a short count after the end: some requests not counted as done, cancelled ones say)
        manager._liveSuccessCount = 8;
        manager.paintBatchProgress(10);
        expect([box.state(), box.phase()]).to.deep.equal(['completed', 'Execution Complete']);
    });

});
