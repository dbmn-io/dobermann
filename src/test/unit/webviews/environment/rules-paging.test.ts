// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The environment's Rules tab (James, 2026-12-20): its System's paging rule is fields like General's, saved by
 * Save Environment (no Save of its own), sent to the System once the environment is saved; and a System's rules
 * list only shows (no New rule: rules are made in the Console). The real environment.html, environment.js and
 * dbmn-rules.js in JSDOM, the host faked by the messages it would send.
 */
import { expect } from 'chai';
import { JSDOM } from 'jsdom';
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '../../../../..');
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');

interface Posted { type: string; [key: string]: unknown }

function editor() {
    const html = read('src/webviews/environment/environment.html').replace(/<script[^>]*><\/script>/g, '').replace(/\{\{[A-Z_]+\}\}/g, '');
    const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true });
    const win = dom.window as unknown as Window & Record<string, unknown> & { eval(code: string): unknown };
    const posted: Posted[] = [];
    win.acquireVsCodeApi = () => ({ postMessage: (m: Posted) => { posted.push(m); }, getState: () => undefined, setState: () => undefined });
    (dom.window.HTMLElement.prototype as unknown as { scrollIntoView(): void }).scrollIntoView = () => undefined;
    win.SystemPicker = { render: () => ({ setSystems() {}, setLocked() {}, getSelected: () => 'sys' }) };
    win.eval(read('src/webviews/shared/dbmn-actions.js'));
    win.eval(read('src/webviews/shared/dbmn-rules.js'));
    win.eval(read('src/webviews/environment/environment.js'));
    const doc = dom.window.document;
    const send = (message: Record<string, unknown>) => dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data: message }));
    const input = (id: string) => doc.getElementById(id) as HTMLInputElement;
    const type = (id: string, value: string) => { input(id).value = value; input(id).dispatchEvent(new dom.window.Event('input', { bubbles: true })); };
    const click = (action: string) => (doc.querySelector(`[data-click="${action}"]`) as HTMLElement).click();
    return { dom, doc, posted, send, input, type, click };
}

const DBMN = { pageField: 'page', firstPage: 0, sizeField: 'size', totalPath: 'totalCount', sizePath: 'pageSize', pageSize: 500 };

describe('environment Rules tab: paging as fields, saved with the environment', () => {
    function loaded(paging: unknown) {
        const e = editor();
        e.send({ type: 'systemsList', systems: [{ id: 'sys', name: 'dbmn' }], selectedSystemId: 'sys' });
        expect(e.posted.some(m => m.type === 'rules.get' && m.systemId === 'sys'), 'the rules are asked for').to.equal(true);
        e.send({ type: 'rules.view', systemId: 'sys', view: { scope: 'system', system: { id: 'sys', name: 'dbmn', standard: true }, rows: [], paging } });
        return e;
    }

    it('shows the System\'s rule in the fields, with no Save of its own and no New rule', () => {
        const e = loaded({ rule: DBMN, own: false, dbmn: true });
        expect((e.doc.getElementById('environmentPaging') as HTMLElement).hidden).to.equal(false);
        expect(e.input('pagingPageField').value).to.equal('page');
        expect(e.input('pagingTotalPath').value).to.equal('totalCount');
        expect(e.input('pagingPageSize').value).to.equal('500');
        expect(e.doc.getElementById('pagingFrom')!.textContent).to.match(/^From DBMN/);
        expect(e.doc.getElementById('pagingResetBtn')!.classList.contains('hidden'), 'Use DBMN\'s only over your own').to.equal(true);
        const tab = e.doc.getElementById('tab-panel-rules')!;
        expect(Array.from(tab.querySelectorAll('button')).map(b => b.textContent!.trim()).filter(t => /save|new rule/i.test(t))).to.deep.equal([]);
        expect(tab.querySelector('.dbmn-rules-foot')!.textContent).to.contain('Rules are made in the Console');
        expect(Array.from(tab.querySelectorAll('h2'))).to.have.length(0);
        expect(Array.from(tab.querySelectorAll('h3')).map(h => h.textContent!.trim())).to.deep.equal(['Rules', 'Paging · GET']);
    });

    it('a change enables Save Environment; Save sends the environment, then the paging to the System once it is saved', () => {
        const e = loaded({ rule: DBMN, own: false, dbmn: true });
        const save = e.doc.getElementById('saveEnvBtn') as HTMLButtonElement;
        e.type('pagingPageSize', '');
        expect(save.disabled, 'a paging change is a change').to.equal(false);
        e.type('envName', 'Training Ground');
        e.type('envBaseUrl', 'http://127.0.0.1:54321/functions/v1/playground');
        e.posted.length = 0;
        e.click('saveEnvironment');
        expect(e.posted.map(m => m.type)).to.include('saveEnvironment');
        expect(e.posted.some(m => m.type === 'rules.act'), 'not before the environment is saved').to.equal(false);
        e.send({ type: 'environmentSaved', environment: { id: 'env-1', name: 'Training Ground', systemId: 'sys' } });
        const act = e.posted.find(m => m.type === 'rules.act') as Posted;
        expect(act).to.deep.include({ systemId: 'sys', action: 'pagingSave' });
        expect(act.fields).to.deep.equal({ pageField: 'page', firstPage: '0', sizeField: 'size', totalPath: 'totalCount', sizePath: 'pageSize', pageSize: '' });
    });

    it('fields that make no rule stop the save, the field marked', () => {
        const e = loaded({ rule: DBMN, own: false, dbmn: true });
        e.type('envName', 'Training Ground');
        e.type('envBaseUrl', 'http://127.0.0.1:54321/functions/v1/playground');
        e.type('pagingTotalPath', '');
        e.posted.length = 0;
        e.click('saveEnvironment');
        expect(e.posted.map(m => m.type)).to.not.include('saveEnvironment');
        expect(e.input('pagingTotalPath').classList.contains('field-error')).to.equal(true);
    });

    it('no change to paging: Save sends nothing to the System', () => {
        const e = loaded({ rule: DBMN, own: false, dbmn: true });
        e.type('envName', 'Training Ground');
        e.type('envBaseUrl', 'http://127.0.0.1:54321/functions/v1/playground');
        e.posted.length = 0;
        e.click('saveEnvironment');
        e.send({ type: 'environmentSaved', environment: { id: 'env-1', name: 'Training Ground', systemId: 'sys' } });
        expect(e.posted.some(m => m.type === 'rules.act')).to.equal(false);
    });

    it('your own over DBMN\'s: Use DBMN\'s takes it away at once', () => {
        const e = loaded({ rule: { ...DBMN, pageSize: undefined }, own: true, dbmn: true });
        const reset = e.doc.getElementById('pagingResetBtn')!;
        expect(reset.classList.contains('hidden')).to.equal(false);
        expect(reset.textContent).to.equal('Use DBMN\'s');
        e.posted.length = 0;
        reset.click();
        expect(e.posted).to.deep.include({ type: 'rules.act', systemId: 'sys', action: 'pagingReset' });
    });

    it('a rule turned off redraws the list but leaves paging being typed as it is', () => {
        const e = loaded({ rule: DBMN, own: false, dbmn: true });
        e.type('pagingPageSize', '200');
        e.send({ type: 'rules.view', systemId: 'sys', view: { scope: 'system', system: { id: 'sys', name: 'dbmn', standard: true }, rows: [], paging: { rule: DBMN, own: false, dbmn: true } } });
        expect(e.input('pagingPageSize').value).to.equal('200');
    });
});
