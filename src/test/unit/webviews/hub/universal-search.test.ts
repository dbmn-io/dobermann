// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The universal search (universal-search.js): one box over Endpoints, History and Reporting. It is the
 * lists' own search (their fields, the tables' rule) read three times, so what is checked here is what it
 * adds: a tag or an endpoint's name finds the runs and the reports that belong to it; a field only one list
 * has leaves the others out; the rows are the lists' own rows.
 */
import { expect } from 'chai';
import { JSDOM } from 'jsdom';
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '../../../../..');

interface Found { id: string; rows: Array<Record<string, unknown>>; total: number; skipped?: string }
interface Search {
    init(h: unknown): void; open(text?: string): void; close(): void;
    describeField(token: string): string;
    find(text: string, state: unknown, runs?: unknown[]): Found[];
    tagOffers(text: string, state: unknown): Array<{ tag: string; count: number; word: string }>;
    withTag(text: string, offer: { tag: string; word: string }): string;
    namedFields(text: string): string[];
    savedSearches(): Array<{ name: string; text: string; from: string }>;
    savedOffers(text: string): Array<{ name: string; text: string; from: string }>;
}

const NOW = Date.UTC(2026, 11, 5, 9);
const endpoint = (id: string, method: string, name: string, p: string, tags: string[], body = '') => ({ id, method, name, path: p, tags, systemId: 'wh', body, headers: [], queryParams: [] });
const ENDPOINTS = [
    endpoint('inv-loc', 'GET', 'Inventory by location', '/inventory/api/location', ['inventory', 'cycle count']),
    endpoint('adj', 'POST', 'Adjust inventory', '/inventory/api/adjustment', ['inventory', 'adjustment'], '{"reasonCode":"{{reasonCode}}"}'),
    endpoint('cnt', 'POST', 'Create count', '/stock/api/count', ['cycle count']),
    endpoint('ship', 'POST', 'Create shipment', '/shipping/api/shipment', ['shipping']),
    endpoint('users', 'GET', 'Users', '/auth/api/user', [])
];
const run = (id: string, endpointId: string, minutesAgo: number, more: Record<string, unknown> = {}) => {
    const e = ENDPOINTS.find(x => x.id === endpointId)!;
    return { id, endpointId, endpointName: e.name, endpointMethod: e.method, endpointPath: e.path, environment: 'SIT', environmentId: 'sit', executionType: 'individual', rows: '1', status: 'completed', httpStatus: 200, createdAt: new Date(NOW - minutesAgo * 60_000).toISOString(), ...more };
};
const RUNS = [
    run('r1', 'adj', 5, { executionType: 'batch', rows: '250', batchId: '2026-11-08T23-18-22_77y', batchConfiguration: { name: 'Aisle 14 write-off' } }),
    run('r2', 'inv-loc', 10, { headerValues: { region: 'east' } }),
    run('r3', 'adj', 60, { status: 'failed', httpStatus: 400, errorMessage: 'reasonCode is not valid' }),
    run('r4', 'ship', 120),
    run('r5', 'cnt', 180),
    run('r6', 'users', 240)
];
const source = (endpointId: string, name: string) => ({ endpointId, endpointName: ENDPOINTS.find(e => e.id === endpointId)!.name, name, view: name, executionId: 'r2', isBatch: false, environment: 'SIT', executedAt: new Date(NOW).toISOString() });
const QUERIES = [
    { id: 'qry-count', name: 'Count against system', sources: [source('inv-loc', 'System'), source('cnt', 'Counted')], joins: [{ kind: 'compare' }], rows: 10, updatedAt: new Date(NOW).toISOString() },
    { id: 'qry-ship', name: 'Orders waiting', sources: [source('ship', 'Open orders')], joins: [], rows: 3, updatedAt: new Date(NOW - 1000).toISOString() }
];
const STATE = {
    endpoints: ENDPOINTS, endpointObjects: {}, recentEndpoints: [{ id: 'ship', touchedAt: NOW }], systems: [{ id: 'wh', name: 'Warehouse' }],
    environments: [{ id: 'sit', name: 'SIT', systemId: 'wh', headerVariables: [{ name: 'region', value: 'east' }] }], activeEnvironmentId: 'sit', activeSystemId: 'wh',
    transactions: RUNS, transactionsTotal: RUNS.length, compares: [], queries: QUERIES, lookupTables: [{ id: 'lkp', name: 'Reason codes', columns: [{ name: 'code', key: true }], rows: 4, updatedAt: new Date(NOW - 5000).toISOString() }]
};

function hub() {
    const dom = new JSDOM(`<!DOCTYPE html><body>
        <header><button id="hubSearchTrigger"></button></header>
        <section data-section="catalogue"><textarea id="catalogueSearch"></textarea><div id="catalogueList"></div><div id="catalogueEmpty" hidden></div></section>
        <section data-section="transactions"><textarea id="transactionsSearch"></textarea><div id="transactionsSummary"></div><div id="transactionsList"></div><div id="transactionsEmpty" hidden></div></section>
        <section data-section="compare"><textarea id="compareSearch"></textarea><div id="compareSummary"></div><div id="compareList"></div><div id="compareEmpty" hidden></div></section>
        </body>`, { runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window as unknown as Window & { eval(code: string): unknown; UniversalSearch: Search } & Record<string, { init(h: unknown): void; update(s: unknown): void }>;
    for (const file of ['shared/icons.js', 'shared/search-matcher.js', 'shared/search-words.js', 'hub/hub-layout.js', 'shared/dbmn-saved-searches.js', 'hub/catalogue.js', 'hub/transactions.js', 'hub/compare-list.js', 'hub/universal-search.js']) {
        w.eval(fs.readFileSync(path.join(ROOT, 'src/webviews', file), 'utf8'));
    }
    const posted: Array<Record<string, unknown>> = [];
    // (the Hub's preferences: this search's own saved searches, and one History's box has)
    const kept: Record<string, Array<{ name: string; text: string }>> = { universal: [{ name: 'Failed adjustments', text: 'adjust @status=failed' }], history: [{ name: 'Failed today', text: '@status=failed @ran<1d' }] };
    const host = { getSavedSearches: () => kept, setSavedSearches: (list: Array<{ name: string; text: string }>) => { kept.universal = list; }, getState: () => STATE, postMessage: (m: Record<string, unknown>) => posted.push(m), getInitialSettings: () => ({}), openDrawer: (s: string) => posted.push({ type: 'drawer', section: s }), closeDrawer: () => undefined };
    w.Catalogue.init(host); w.Transactions.init(host); w.CompareList.init(host);
    w.Catalogue.update(STATE); w.Transactions.update(STATE); w.CompareList.update(STATE);
    w.UniversalSearch.init(host);
    const find = (text: string) => {
        const found = w.UniversalSearch.find(text, STATE, RUNS);
        const ids = (list: string) => (found.find(f => f.id === list)?.rows ?? []).map(r => String(r.id)).sort();
        return { endpoints: ids('endpoints'), runs: ids('runs'), reports: ids('reports'), skipped: found.filter(f => f.skipped).map(f => f.id) };
    };
    return { w, dom, posted, find, kept, search: w.UniversalSearch };
}

describe('Universal search: one box over Endpoints, History and Reporting', () => {
    // #67: James, 2026-12-16: "we should enable all those IDs to be searchable… This is a bit disappointing when we can't search by this."
    it('an ID typed finds its run: a run\'s ID, a batch\'s ID, and the batch one of its requests belongs to', async () => {
        const { find, posted, w, search } = hub();
        expect(find('2026-11-08T23-18-22_77y').runs, 'the batch, by its batch ID').to.deep.equal(['r1']);
        expect(find('@batch=2026-11-08T23-18-22_77y').runs).to.deep.equal(['r1']);
        expect(find('r3').runs, 'too short to be an ID: not matched on it').to.deep.equal([]);
        // a request inside the batch (History lists runs, not their requests): the host is asked whose it is
        search.open('exec_1794179902915_jh5k939ho');
        await new Promise(r => setTimeout(r, 300));
        const asked = posted.filter(m => m.type === 'runsForRequestIds');
        expect(asked).to.have.length(1);
        expect(asked[0].ids).to.deep.equal(['exec_1794179902915_jh5k939ho']);
        expect(find('exec_1794179902915_jh5k939ho').runs, 'not known yet').to.deep.equal([]);
        (w as unknown as { Transactions: { onRequestIdRuns(m: unknown): void } }).Transactions.onRequestIdRuns({ runsById: { exec_1794179902915_jh5k939ho: ['r1'] } });
        expect(find('exec_1794179902915_jh5k939ho').runs).to.deep.equal(['r1']);
        expect(posted.filter(m => m.type === 'runsForRequestIds'), 'asked once').to.have.length(1);
    });

    it('a batch whose run ID is its batch ID (as real batches are): @id= finds it', () => {
        const { search } = hub();
        // James on :5181: `@id=2026-12-13T22-38-15_byf`, the Run id This run shows, found nothing
        const batch = { ...RUNS[0], id: '2026-12-13T22-38-15_byf', batchId: '2026-12-13T22-38-15_byf' };
        const runs = [batch, ...RUNS.slice(1)];
        const found = (text: string) => (search.find(text, STATE, runs).find(f => f.id === 'runs')?.rows ?? []).map(r => String(r.id));
        expect(found('@id=2026-12-13T22-38-15_byf')).to.deep.equal(['2026-12-13T22-38-15_byf']);
        expect(found('2026-12-13T22-38-15_byf')).to.deep.equal(['2026-12-13T22-38-15_byf']);
    });

    // James on :5181, 2026-12-18: `@id~026-09-13T04-44-49_pec` (part of a Run id) found nothing; "~ does not work".
    // "Also within Id will it show us reports that are currently using that batch as well."
    it('@id~ with part of an ID finds the run, and the reports using that run', () => {
        const { search } = hub();
        const batch = { ...RUNS[0], id: '2026-09-13T04-44-49_pec', batchId: '2026-09-13T04-44-49_pec' };
        const runs = [batch, ...RUNS.slice(1)];
        const queries = [{ ...QUERIES[0], id: 'qry-batch', name: 'Batch check', sources: [{ ...QUERIES[0].sources[0], executionId: '2026-09-13T04-44-49_pec', isBatch: true }] }, QUERIES[1]];
        const state = { ...STATE, transactions: runs, queries };
        const found = (text: string, list: string) => (search.find(text, state, runs).find(f => f.id === list)?.rows ?? []).map(r => String(r.id)).sort();
        expect(found('@id~026-09-13T04-44-49_pec', 'runs')).to.deep.equal(['2026-09-13T04-44-49_pec']);
        expect(found('@id~13T04-44', 'runs')).to.deep.equal(['2026-09-13T04-44-49_pec']);
        // (James, 2026-12-18: `@id~2026` "will return every record… and you are hiding them": every ID holding it)
        const all = { ...RUNS[1], id: '2026-10-01T01-00-00_abc', batchId: '2026-10-01T01-00-00_abc' };
        expect((search.find('@id~2026', state, [...runs, all]).find(f => f.id === 'runs')?.rows ?? []).map(r => String(r.id)).sort())
            .to.deep.equal(['2026-09-13T04-44-49_pec', '2026-10-01T01-00-00_abc']);
        expect(found('@id=2026-09-13T04-44-49_pec', 'reports'), 'the report with a view from that batch').to.deep.equal(['qry-batch']);
        expect(found('@id~026-09-13T04-44-49_pec', 'reports')).to.deep.equal(['qry-batch']);
        expect(found('2026-09-13T04-44-49_pec', 'reports')).to.deep.equal(['qry-batch']);
    });

    it('a number typed for a status code does not also find runs whose ID happens to hold it', () => {
        const { find } = hub();
        expect(find('2026').runs, 'part of an ID is not an ID').to.deep.equal([]);
    });

    it('a tag finds its endpoints, their runs, and the reports built on them', () => {
        const { find } = hub();
        const found = find('@tag="cycle count"');
        expect(found.endpoints).to.deep.equal(['cnt', 'inv-loc']);
        expect(found.runs).to.deep.equal(['r2', 'r5']);
        expect(found.reports, 'the query whose views came from those endpoints').to.deep.equal(['qry-count']);
    });

    it('a tag typed as a plain word finds them too: the tags are shown on its rows', () => {
        const { find } = hub();
        const found = find('shipping');
        expect(found.endpoints).to.deep.equal(['ship']);
        expect(found.runs).to.deep.equal(['r4']);
        expect(found.reports).to.deep.equal(['qry-ship']);
    });

    it('an endpoint\'s name finds its runs (a named batch among them) and the reports that use it', () => {
        const { find } = hub();
        expect(find('"adjust inventory"')).to.deep.include({ endpoints: ['adj'], runs: ['r1', 'r3'] });
        const byField = find('@endpoint="Inventory by location"');
        expect(byField.endpoints).to.deep.equal(['inv-loc']);
        expect(byField.runs).to.deep.equal(['r2']);
        expect(byField.reports).to.deep.equal(['qry-count']);
    });

    it('a field only History has makes it History\'s search alone: the other lists are not part of it (issue 61)', () => {
        const { find, search } = hub();
        const both = find('@tag=inventory @status=failed');
        expect(both.runs, 'tagged inventory and failed').to.deep.equal(['r3']);
        expect(both.endpoints, 'endpoints have no status: not part of the search').to.deep.equal([]);
        expect(both.reports).to.deep.equal([]);
        expect(both.skipped).to.include.members(['endpoints', 'reports']);
        expect(find('@tag=inventory').endpoints, 'without it, they are').to.deep.equal(['adj', 'inv-loc']);
        const lists = (search as unknown as { outField(t: string, l: { fields: { id: string }[] }): string | null });
        expect(lists.outField('adjust @status=failed', { fields: [{ id: 'name' }] })).to.equal('status');
        expect(lists.outField('adjust @name=x', { fields: [{ id: 'name' }] })).to.equal(null);
    });

    it('a search for that field alone is History\'s alone, rather than every endpoint and report', () => {
        const { find, search } = hub();
        expect(search.namedFields('adjust @status=failed -@tag=x @"env"=sit @@deep')).to.deep.equal(['status', 'tag', 'env']);
        const found = find('@status=failed');
        expect(found.runs).to.deep.equal(['r3']);
        expect(found.endpoints).to.deep.equal([]);
        expect(found.skipped).to.include.members(['endpoints', 'reports']);
    });

    it('@@word looks inside: an endpoint\'s body, a run\'s error', () => {
        const { find } = hub();
        expect(find('reasoncode')).to.deep.include({ endpoints: [], runs: [] });
        const deep = find('@@reasoncode');
        expect(deep.endpoints).to.deep.equal(['adj']);
        expect(deep.runs).to.deep.equal(['r3']);
    });

    it('endpoints used recently come first; an empty box matches everything', () => {
        const { w, find } = hub();
        const posts = w.UniversalSearch.find('post', STATE, RUNS).find(f => f.id === 'endpoints')!.rows.map(r => r.id);
        expect(posts).to.deep.equal(['ship', 'adj', 'cnt']);
        expect(find('').endpoints).to.have.length(ENDPOINTS.length);
    });

    it('offers the exact tag for a word that is part of one, and writes it into the box', () => {
        const { search } = hub();
        const offers = search.tagOffers('cycle failed', STATE);
        expect(offers.map(o => o.tag)).to.deep.equal(['cycle count']);
        expect(offers[0].count).to.equal(2);
        expect(search.withTag('cycle failed', offers[0])).to.equal('@tag="cycle count" failed');
        expect(search.tagOffers('@tag=inventory count', STATE), 'a tag is already named').to.deep.equal([]);
    });

    it('draws the lists\' own rows under a heading per list, and a click on one is that list\'s own', async () => {
        const { w, dom, posted, search } = hub();
        search.open('inventory');
        await new Promise(r => setTimeout(r, 200));
        const doc = dom.window.document;
        const sections = Array.from(doc.querySelectorAll('.usearch-section')).map(s => `${(s as HTMLElement).dataset.list}:${s.querySelectorAll('.usearch-item').length}`);
        expect(sections).to.deep.equal(['endpoints:2', 'runs:3', 'reports:1']);
        const first = doc.querySelector('.usearch-section[data-list="endpoints"] .catalogue-row')!;
        expect(first.querySelector('.catalogue-method-badge'), 'the Endpoints list\'s row').to.not.equal(null);
        expect(first.querySelector('.search-hit')!.textContent!.toLowerCase(), 'marked by this search').to.equal('inventory');
        expect(Array.from(first.querySelectorAll('.usearch-tag')).map(t => t.textContent)).to.include('inventory');
        // a click on a run's row is History's own: it opens the run
        (doc.querySelector('.usearch-section[data-list="runs"] .tx-row') as HTMLElement).click();
        expect(posted.find(m => m.type === 'openTransaction')).to.include({ id: 'r1', isBatch: true });
        void w;
    });

    it('a query in front that takes results: Enter on a run adds it and says so; Ctrl+Enter opens; a run it can\'t take is greyed with why (James, 2026-12-16)', async () => {
        const { w, dom, posted, search } = hub();
        const doc = dom.window.document;
        const asked: string[][] = [], added: string[] = [];
        // (jsdom has no scrolling: the arrows bring the row into sight)
        (dom.window as unknown as { Element: { prototype: { scrollIntoView(): void } } }).Element.prototype.scrollIntoView = () => undefined;
        let taking: { tabId: string; name: string } | null = { tabId: 'compare:q', name: 'Pick face' };
        (w as unknown as Record<string, unknown>).HubTabs = { takingQuery: () => taking, askRefusals: (ids: string[]) => asked.push(ids), addRunToQuery: (id: string) => { added.push(id); return true; } };
        search.open('inventory');
        await new Promise(r => setTimeout(r, 250));
        const rows = () => Array.from(doc.querySelectorAll('.usearch-section[data-list="runs"] .tx-row')) as HTMLElement[];
        // The line under the results says what Enter does now, and the query is asked about the runs shown
        expect(doc.querySelector('.usearch-takes')!.textContent).to.equal('Enter on a run: add to Pick face CtrlEnter open');
        expect(asked.at(-1)!.slice().sort()).to.deep.equal(['r1', 'r2', 'r3']);
        expect(rows().every(r => r.draggable), 'a run\'s row can be dragged onto the query').to.equal(true);
        // Its answer: r3 can't come in
        (search as unknown as { refusals(r: Record<string, string>): void }).refusals({ r3: 'Already in this query (Stock)' });
        const r3 = rows().find(r => r.dataset.txId === 'r3')!;
        expect(r3.classList.contains('is-not-addable')).to.equal(true);
        expect(r3.querySelector('.usearch-why')!.textContent).to.equal('Already in this query (Stock)');
        expect(rows().filter(r => r.classList.contains('is-not-addable')).length).to.equal(1);
        const box = doc.querySelector('.usearch-layer textarea, .usearch-layer input') as HTMLElement;
        const key = (k: string, more: Record<string, unknown> = {}) => box.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...more }));
        const down = (to: string) => { for (let i = 0; i < 12; i++) { if ((doc.querySelector('.usearch-item.is-active') as HTMLElement | null)?.dataset.txId === to) return; key('ArrowDown'); } throw new Error('no row ' + to); };
        // Enter on a run: added, nothing opened, and the search stays for the next
        down('r1');
        key('Enter');
        expect(added).to.deep.equal(['r1']);
        expect(posted.some(m => m.type === 'openTransaction')).to.equal(false);
        expect(doc.querySelector('.usearch-layer'), 'still open').to.not.equal(null);
        // Enter on the one it can't take: nothing
        down('r3');
        key('Enter');
        expect(added).to.deep.equal(['r1']);
        expect(posted.some(m => m.type === 'openTransaction')).to.equal(false);
        // Ctrl+Enter opens it, as Enter does with no query in front
        down('r1');
        key('Enter', { ctrlKey: true });
        expect(posted.find(m => m.type === 'openTransaction')).to.include({ id: 'r1' });
        expect(added).to.deep.equal(['r1']);
        // The query moves on to Columns: the line goes, the greyed run is as it was, and Enter opens
        search.open('inventory');
        await new Promise(r => setTimeout(r, 250));
        (search as unknown as { refusals(r: Record<string, string>): void }).refusals({ r3: 'Still running' });
        taking = null;
        (search as unknown as { queryChanged(): void }).queryChanged();
        await new Promise(r => setTimeout(r, 250));
        expect(doc.querySelector('.usearch-takes')).to.equal(null);
        expect(doc.querySelectorAll('.is-not-addable, .usearch-why').length).to.equal(0);
    });

    it('lists the saved searches when nothing is typed, from the one list only (issue 61), and a click runs one', async () => {
        const { dom, search } = hub();
        expect(search.savedSearches()).to.deep.equal([
            { name: 'Failed adjustments', text: 'adjust @status=failed', from: '' }
        ]);
        search.open();
        await new Promise(r => setTimeout(r, 50));
        const doc = dom.window.document;
        const first = doc.querySelector('.usearch-section')! as HTMLElement;
        expect(first.dataset.list, 'first').to.equal('saved');
        const rows = Array.from(first.querySelectorAll('.usearch-saved'));
        expect(rows.map(r => r.querySelector('.usearch-saved-name')!.textContent)).to.deep.equal(['Failed adjustments']);
        // and no results with an empty box: a few lines of help instead (James, 2026-12-06: "a great opportunity to train them")
        expect(Array.from(doc.querySelectorAll('.usearch-section')).map(s => (s as HTMLElement).dataset.list), 'only the saved searches').to.deep.equal(['saved']);
        expect(doc.querySelector('.usearch-hint'), 'a few lines of help').to.not.equal(null);
        (rows[0] as HTMLElement).click();
        await new Promise(r => setTimeout(r, 200));
        expect((doc.getElementById('usearchInput') as HTMLTextAreaElement).value, 'the box is the whole search').to.equal('adjust @status=failed');
        expect(Array.from(doc.querySelectorAll('.usearch-section')).map(s => (s as HTMLElement).dataset.list), 'a status: History\'s search alone (issue 61)').to.deep.equal(['runs']);
        expect(doc.querySelectorAll('.usearch-section[data-list="runs"] .tx-row'), 'r3, the failed adjustment').to.have.length(1);
    });

    it('an empty box shows a few light hints, no results: a click on an example puts it in the box', async () => {
        const { dom, search } = hub();
        search.open();
        await new Promise(r => setTimeout(r, 50));
        const doc = dom.window.document;
        const examples = Array.from(doc.querySelectorAll('.usearch-hint .usearch-hint-example')) as HTMLElement[];
        expect(examples.map(e => e.textContent)).to.deep.equal(['inventory', '@status=error', '@ran>7d', '@@sku']);
        expect(doc.querySelector('.usearch-build'), 'the builder is its own window').to.equal(null);
        examples[1].click();
        expect((doc.getElementById('usearchInput') as HTMLTextAreaElement).value).to.equal('@status=error');
        await new Promise(r => setTimeout(r, 300));
        expect(doc.querySelector('.usearch-hint'), 'typed: the results have the panel').to.equal(null);
    });

    it('the @ list says where each field looks and what it is', () => {
        const { search } = hub();
        expect(search.describeField('@details')).to.equal('Reporting · what the row says under its name');
        expect(search.describeField('@results'), 'dropped: it matched only an old compare\'s outcome line').to.equal('');
        expect(search.describeField('@status')).to.match(/^History · /);
        expect(search.describeField('@tag')).to.match(/^all lists · /);
        expect(search.describeField('@@')).to.match(/^a word anywhere/);
        expect(search.describeField('@nothing')).to.equal('');
        expect(search.describeField('@region'), 'a header variable').to.equal('History · an environment header variable, as each run sent it');
    });

    it('a run\'s row shows its value for the current environment\'s header variables, and @region finds it', async () => {
        const { dom, search } = hub();
        search.open('@region=east');
        await new Promise(r => setTimeout(r, 300));
        const doc = dom.window.document;
        const rows = Array.from(doc.querySelectorAll('.usearch-section[data-list="runs"] .tx-row'));
        expect(rows, 'r2 alone').to.have.length(1);
        expect(rows[0].querySelector('.usearch-head-value')!.textContent).to.equal('east');
    });

    it('a typed word that names a saved search offers it', () => {
        const { search } = hub();
        expect(search.savedOffers('failed').map(s => s.name), 'the one list only (issue 61)').to.deep.equal(['Failed adjustments']);
        expect(search.savedOffers('adjust @status=failed'), 'the box holds it already').to.deep.equal([]);
        expect(search.savedOffers('@status')).to.deep.equal([]);
    });

    it('the star in its box saves the search with the Hub\'s other saved searches', async () => {
        const { dom, kept, search } = hub();
        search.open('shipping');
        await new Promise(r => setTimeout(r, 200));
        const doc = dom.window.document;
        const star = doc.getElementById('usearchSaved')!;
        expect(star.closest('.usearch-box'), 'in the box, as in the lists').to.not.equal(null);
        (star.querySelector('.dbmn-saved-btn') as HTMLElement).click();
        (star.querySelector('.dbmn-saved-add') as HTMLElement).click();
        (star.querySelector('.dbmn-saved-name-input') as HTMLInputElement).value = 'Shipping';
        star.querySelector('form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
        expect(kept.universal).to.deep.equal([{ name: 'Failed adjustments', text: 'adjust @status=failed' }, { name: 'Shipping', text: 'shipping' }]);
        expect(kept.history, 'History\'s own are left alone').to.have.length(1);
    });

    it('@requests finds runs by how many requests they sent, as a number', () => {
        const { find } = hub();
        expect(find('@requests>100').runs).to.deep.equal(['r1']);
        expect(find('@requests>9').runs, '250 is more than 9: numbers, not text').to.deep.equal(['r1']);
        expect(find('@requests=1').runs).to.have.length(5);
        expect(find('adjust @requests>100'), 'a run\'s field: History\'s search alone').to.deep.include({ endpoints: [], runs: ['r1'] });
    });

    it('@@word reads the runs\' requests and responses: the host is asked once, over the runs the rest of the search leaves', async () => {
        const { dom, posted, search } = hub();
        search.open('@@ITEM-0042 @status=completed adjust');
        await new Promise(r => setTimeout(r, 600));
        const asked = posted.filter(m => m.type === 'searchTransactionContent');
        expect(asked, 'one asking').to.have.length(1);
        expect(asked[0].terms).to.deep.equal(['item-0042']);
        expect(asked[0].ids, 'only the completed adjustment runs are read').to.deep.equal(['r1']);
        const doc = dom.window.document;
        expect(doc.querySelector('.usearch-section[data-list="runs"] .usearch-searching-sub')!.textContent).to.equal('Inside the requests and responses of 1 run (1 batch of 250 requests) · 0 of 1 runs');
        expect(doc.querySelector('.usearch-section[data-list="runs"] .usearch-searching-text')!.textContent, 'said in large letters, while it looks').to.equal('Searching…');
        expect(doc.querySelectorAll('.usearch-section[data-list="runs"] .tx-row')).to.have.length(0);
        // the host answers: that run's request holds it
        (search as unknown as { onContentSearchResult(m: unknown): void }).onContentSearchResult({ requestId: asked[0].requestId, matchedByTerm: { 'item-0042': ['r1'] } });
        await new Promise(r => setTimeout(r, 250));
        expect(doc.querySelectorAll('.usearch-section[data-list="runs"] .tx-row'), 'r1').to.have.length(1);
        expect(doc.querySelector('.usearch-section[data-list="runs"] .usearch-note')).to.equal(null);
        expect(doc.querySelector('.usearch-searching'), 'gone when it has looked').to.equal(null);
        expect(posted.filter(m => m.type === 'searchTransactionContent'), 'the answer does not ask again').to.have.length(1);
        // an answer to an older asking (History's own box, say) is not this search's
        (search as unknown as { onContentSearchResult(m: unknown): void }).onContentSearchResult({ requestId: 3, matchedByTerm: { 'item-0042': ['r2', 'r3'] } });
        await new Promise(r => setTimeout(r, 150));
        expect(doc.querySelectorAll('.usearch-section[data-list="runs"] .tx-row')).to.have.length(1);
    });

    it('@@word: closing the search while the host still reads tells it to stop (an empty asking, from this box)', async () => {
        const { posted, search } = hub();
        search.open('@@ITEM-0042');
        await new Promise(r => setTimeout(r, 600));
        const asked = posted.filter(m => m.type === 'searchTransactionContent');
        expect(asked).to.have.length(1);
        expect(asked[0].from, 'History\'s own box keeps its reading').to.equal('universal');
        search.close();
        // (History then takes the search into its own list, and asks for itself: issue 61)
        const after = posted.filter(m => m.type === 'searchTransactionContent' && m.from === 'universal');
        expect(after, 'told to stop').to.have.length(2);
        expect(after[1]).to.deep.include({ from: 'universal', ids: [], terms: [] });
        expect(after[1].requestId as number).to.be.above(asked[0].requestId as number);
    });

    // dobermann#74: business objects' variants are in the one search: by name, object, tag; @object names one object
    it('finds an object\'s variants by name, object and tag; @object= is Objects\' and History\'s (runs that sent it)', () => {
        const { w } = hub();
        w.eval(fs.readFileSync(path.join(ROOT, 'src/webviews/hub/hub-objects.js'), 'utf8'));
        const state = {
            ...STATE,
            businessObjects: [
                { id: 'po', name: 'Purchase order', systemId: 'wh', variants: [{ id: 'v1', name: 'All inners', body: '{}', tags: ['sscc receiving'] }, { id: 'v2', name: 'Eaches', body: '{}' }] },
                { id: 'asn', name: 'Asn', systemId: 'wh', variants: [{ id: 'v3', name: 'SSCC ASN', body: '{"Pallet":1}', tags: ['sscc receiving'] }] }
            ]
        };
        const search = (w as unknown as { UniversalSearch: Search }).UniversalSearch;
        const ids = (text: string) => (search.find(text, state, RUNS).find(f => f.id === 'objects')?.rows ?? []).map(r => String(r.id)).sort();
        expect(ids('eaches')).to.deep.equal(['v2']);
        expect(ids('purchase')).to.deep.equal(['v1', 'v2']);
        expect(ids('@tag="sscc receiving"'), 'a business process across objects').to.deep.equal(['v1', 'v3']);
        expect(ids('@object=asn')).to.deep.equal(['v3']);
        const found = search.find('@object=asn', state, RUNS);
        // (History answers it too: a run that sent an object keeps it, 9b4995c)
        expect(found.filter(f => f.skipped).map(f => f.id).sort(), '@object: Objects and History').to.deep.equal(['endpoints', 'reports']);
        // (with no objects, Objects is not one of the lists)
        expect(search.find('purchase', STATE, RUNS).some(f => f.id === 'objects')).to.equal(false);
    });
});
