// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A single GET with more to get: the Console's box says so ("More to get · 100 of 67,991 rows"), and keeps saying so
 * when the run's own end paints the box after the offer came ("Execution Complete": found in the web lane,
 * 2026-12-19, the end of the run arriving last). The real progress-handler.js and console-paging.js in JSDOM.
 */
import { expect } from 'chai';
import { JSDOM } from 'jsdom';
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '../../../../..');
const offer = { total: 67991, rows: 100, pageSize: 100, pages: 680, bytesPerRow: 400 };

function load() {
    const dom = new JSDOM(`<!DOCTYPE html><body>
        <button id="next-page-btn" class="hidden"></button><button id="get-pages-btn" class="hidden"></button>
        <dbmn-progress id="progress-display" class="hidden"></dbmn-progress></body>`, { runScripts: 'outside-only', pretendToBeVisual: true });
    const win = dom.window as unknown as Record<string, unknown> & Window;
    win.CONSOLE_PAGE = { EXECUTION_ID: 'x1' };
    win.updateButtonVisibility = () => undefined;
    win.updateLogsTabIndicator = () => undefined;
    for (const file of ['src/webviews/shared/time-formatter.js', 'src/webviews/shared/icons.js']) dom.window.eval(fs.readFileSync(path.join(ROOT, file), 'utf8'));
    dom.window.eval(fs.readFileSync(path.join(ROOT, 'src/webviews/console/modules/progress-handler.js'), 'utf8') + '\nwindow.ProgressHandler = ProgressHandler;');
    win.progressHandler = dom.window.eval('new ProgressHandler()');
    dom.window.eval(fs.readFileSync(path.join(ROOT, 'src/webviews/console/modules/console-paging.js'), 'utf8'));
    const box = win.ConsoleProgress as { count(t: string): void; fill(n: number): void; state(s: string): void; phase(t: string): void };
    const el = dom.window.document.getElementById('progress-display')!;
    const shown = () => ({ phase: el.getAttribute('phase'), count: el.getAttribute('count'), state: el.dataset.state });
    const send = (data: unknown) => dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data }));
    /** What console-page.js's status update writes when a single run ends. */
    const runEnds = () => { box.count('1/1'); box.fill(100); box.state('completed'); box.phase('Execution Complete'); };
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));
    return { win, box, shown, send, runEnds, settle, doc: dom.window.document };
}

describe('Console paging: the box keeps saying there is more to get', () => {
    const more = { phase: 'More to get', count: '100 of 67,991 rows', state: '' };

    it('the offer after the run\'s end', async () => {
        const t = load();
        t.runEnds();
        t.send({ type: 'pagingOffer', executionId: 'x1', offer });
        await t.settle();
        expect(t.shown()).to.deep.equal(more);
        expect(t.doc.getElementById('get-pages-btn')!.classList.contains('hidden')).to.equal(false);
    });

    it('the run\'s end after the offer (it used to say Execution Complete)', async () => {
        const t = load();
        t.send({ type: 'pagingOffer', executionId: 'x1', offer });
        t.runEnds();
        await t.settle();
        expect(t.shown()).to.deep.equal(more);
    });

    it('rows still loading show their own progress; the offer comes back when they are in', async () => {
        const t = load();
        t.send({ type: 'pagingOffer', executionId: 'x1', offer });
        const handler = t.win.progressHandler as { showLoadingProgress(loaded: number, total: number): void };
        handler.showLoadingProgress(10, 100);
        await t.settle();
        expect(t.shown().phase).to.equal('Loading transactions');
        handler.showLoadingProgress(100, 100);
        await t.settle();
        expect(t.shown()).to.deep.equal(more);
    });

    it('no offer, or a batch: the box is left as the run paints it', async () => {
        const t = load();
        t.send({ type: 'pagingOffer', executionId: 'x1', offer: null });
        t.runEnds();
        await t.settle();
        expect(t.shown().phase).to.equal('Execution Complete');
        const b = load();
        b.send({ type: 'pagingOffer', executionId: 'x1', offer });
        b.win.currentBatchId = 'b1';
        b.runEnds();
        await b.settle();
        expect(b.shown().phase).to.equal('Execution Complete');
    });
});
