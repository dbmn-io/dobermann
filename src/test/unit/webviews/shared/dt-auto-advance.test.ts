// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { expect } from 'chai';
import { JSDOM } from 'jsdom';
import * as path from 'path';
import * as fs from 'fs';

// Run Batch never moves on by itself (dobermann#28): after Import Data the user presses Next on
// Map and on Validate. Only a later step clicked in the step bar walks forward (walkTo), through
// each step's own Next, pausing on each so the step bar shows it. Any click hands control back.
describe('Run Batch walk to a clicked step (DTAutoAdvance)', () => {
    let dom: JSDOM;
    let w: any;
    let next: number;
    let notices: Array<[string, string]>;
    const state: any = {};

    beforeEach(() => {
        dom = new JSDOM('<!doctype html><body><button id="csvNextBtn"></button></body>', { runScripts: 'outside-only' });
        w = dom.window;
        next = 0;
        notices = [];
        Object.keys(state).forEach(k => delete state[k]);
        Object.assign(state, { modalStep: 2, templateVariables: [], endpointConfig: {} });
        w.CSVHandler = {
            csvState: state,
            areAllRequiredVariablesMapped: () => state.templateVariables.filter((v: any) => !v.optional && !/^(A8|ENV):/i.test(v.name)).every((v: any) => v.mappedTo),
            goToNextStep: () => { next++; },
            showModalNotification: (type: string, msg: string) => notices.push([type, msg])
        };
        const src = fs.readFileSync(path.join(__dirname, '../../../../../src/webviews/shared/dt-auto-advance.js'), 'utf8');
        w.eval(src);
        w.DTAutoAdvance.setDwell(0);
    });

    const tick = () => new Promise(resolve => w.setTimeout(resolve, 5));

    it('nothing moves on by itself: Map ready and Validate shown press no Next', async () => {
        state.templateVariables = [{ name: 'gtin', mappedTo: 'gtin' }];   // as certain as a mapping gets
        w.DTAutoAdvance.onStep(2);
        w.DTAutoAdvance.afterMapping();
        await tick();
        state.modalStep = 3;
        w.DTAutoAdvance.onStep(3);
        await tick();
        expect(next).to.equal(0);
        expect(w.DTAutoAdvance.status()).to.deep.equal({ walking: false, checkingStep: null });
    });

    it('there is no way to start a walk from Import Data', () => {
        expect(w.DTAutoAdvance.begin).to.equal(undefined);
    });

    it('walkTo goes forward through each step\'s own Next and stops on the target', async () => {
        state.modalStep = 2;
        w.DTAutoAdvance.walkTo(4);
        await tick();
        expect(next).to.equal(1);
        state.modalStep = 3;
        w.DTAutoAdvance.onStep(3);
        await tick();
        expect(next).to.equal(2);
        state.modalStep = 4;
        w.DTAutoAdvance.onStep(4);
        await tick();
        expect(next).to.equal(2);
        expect(w.DTAutoAdvance.status().walking).to.equal(false);
    });

    it('walkTo stops on a step that needs the user', async () => {
        state.modalStep = 2;
        w.DTAutoAdvance.walkTo(5);
        await tick();
        state.modalStep = 3;
        state.activeNotification = { type: 'warning', message: '3 rows need fixing' };
        w.DTAutoAdvance.onStep(3);
        await tick();
        expect(next).to.equal(1);
        expect(w.DTAutoAdvance.status().walking).to.equal(false);
    });

    it('a walk from Source waits on Map for the mapping table, pausing so the step bar shows it', async () => {
        w.DTAutoAdvance.setDwell(30);
        state.modalStep = 1;
        w.DTAutoAdvance.walkTo(4);
        await new Promise(resolve => w.setTimeout(resolve, 60));
        expect(next).to.equal(1);                 // Import Data
        state.modalStep = 2;
        w.DTAutoAdvance.onStep(2);
        await new Promise(resolve => w.setTimeout(resolve, 60));
        expect(next).to.equal(1);                 // Map's table is not ready yet
        w.DTAutoAdvance.afterMapping();
        expect(w.DTAutoAdvance.status()).to.deep.equal({ walking: true, checkingStep: 2 });
        expect(next).to.equal(1);
        await new Promise(resolve => w.setTimeout(resolve, 60));
        expect(next).to.equal(2);
    });

    it('a warning from a step\'s own checks ends the walk there', async () => {
        state.modalStep = 2;
        w.DTAutoAdvance.walkTo(4);
        await tick();
        expect(next).to.equal(1);
        w.DTAutoAdvance.onWarning();            // Map's Next found something
        expect(w.DTAutoAdvance.status().walking).to.equal(false);
        state.modalStep = 3;
        w.DTAutoAdvance.onStep(3);
        await tick();
        expect(next).to.equal(1);
    });

    it('cancel ends the walk at once', () => {
        state.modalStep = 2;
        w.DTAutoAdvance.walkTo(4);
        w.DTAutoAdvance.cancel();   // what an error or blank cells call
        expect(w.DTAutoAdvance.status().walking).to.equal(false);
    });

    it('a click hands control back: no Next after it', async () => {
        w.DTAutoAdvance.setDwell(30);
        state.modalStep = 2;
        w.DTAutoAdvance.walkTo(4);
        w.document.getElementById('csvNextBtn').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
        await new Promise(resolve => w.setTimeout(resolve, 60));
        expect(next).to.equal(0);
    });
});
