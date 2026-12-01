// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { expect } from 'chai';
import { JSDOM } from 'jsdom';
import * as fs from 'fs';
import * as path from 'path';

/**
 * #30 (agreed 2026-11-30): hidden characters (¶) on every table with a search box, beside the search: the
 * Console's tabs, the Hub's lists, Logs, Review's Requests (Query's Results and Validate had it already).
 * A `blank` search that finds cells that only look empty turns ¶ on by itself, and says so.
 *
 * The table's toggle is drawn here in jsdom (its look, and the screens around it, are the browser specs' and
 * James's); the screens that place it are read from their source.
 */
const ROOT = path.resolve(__dirname, '../../../../../src');
const SHARED = path.join(ROOT, 'webviews/shared');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const TABLE_SCRIPTS = ['icons.js', 'search-matcher.js', 'virtual-window.js', 'column-head.js', 'column-drag.js', 'dbmn-context-menu.js', 'dbmn-table.js'];

interface Win { [key: string]: any }   // eslint-disable-line @typescript-eslint/no-explicit-any
function page(scripts: string[], body = ''): Win {
    const dom = new JSDOM(`<!DOCTYPE html><body>${body}</body>`, { runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window as unknown as Win;
    for (const file of scripts) w.eval(fs.readFileSync(path.join(SHARED, file), 'utf8'));
    const toasts: string[] = [];
    w.DbmnToast = { info: (m: string) => toasts.push(m) };
    w.toasts = toasts;
    return w;
}
const tick = (w: Win, ms = 30) => new Promise(resolve => w.setTimeout(resolve, ms));

function table(w: Win, searchable = true) {
    const t = w.document.createElement('dbmn-table');
    if (searchable) t.setAttribute('searchable', '');
    w.document.body.append(t);
    t.columns = [{ id: 'sku', name: 'sku' }, { id: 'note', name: 'note' }];
    t.rows = [{ sku: 'A', note: 'fragile' }, { sku: 'B', note: '   ' }, { sku: 'C', note: '' }, { sku: 'D', note: null }];
    return t;
}

describe('Hidden characters (¶) on every table with a search box (#30)', () => {
    describe('<dbmn-table>: its own ¶, beside its own search', () => {
        it('a searchable table has ¶ straight after its search box, in its line, off to start', async () => {
            const w = page(TABLE_SCRIPTS);
            const t = table(w);
            await tick(w);
            const box = t.querySelector('.dbmn-table-tools > .search-container > .search-input-wrapper');
            const special = box && box.nextElementSibling;
            expect(special && special.classList.contains('dbmn-table-special')).to.equal(true);
            expect(special.classList.contains('dbmn-toggle')).to.equal(true);
            expect(special.dataset.icon).to.equal('pilcrow');
            expect(special.getAttribute('aria-pressed')).to.equal('false');
        });

        it('a click turns hidden characters over, and tells the screen', async () => {
            const w = page(TABLE_SCRIPTS);
            const t = table(w);
            await tick(w);
            const told: Array<{ on: boolean; auto: boolean }> = [];
            t.addEventListener('dbmn-table-special', (e: { detail: { on: boolean; auto: boolean } }) => told.push(e.detail));
            t.specialToggle.click();
            expect(t.specialCharacters).to.equal(true);
            expect(t.specialToggle.getAttribute('aria-pressed')).to.equal('true');
            t.specialToggle.click();
            expect(t.specialCharacters).to.equal(false);
            expect(told).to.deep.equal([{ on: true, auto: false }, { on: false, auto: false }]);
        });

        it('set from script (a screen\'s own button), the toggle follows', async () => {
            const w = page(TABLE_SCRIPTS);
            const t = table(w);
            await tick(w);
            t.specialCharacters = true;
            expect(t.specialToggle.getAttribute('aria-pressed')).to.equal('true');
        });

        it('a `blank` search that finds a cell only looking empty turns ¶ on, and says so', async () => {
            const w = page(TABLE_SCRIPTS);
            const t = table(w);
            await tick(w);
            const told: Array<{ on: boolean; auto: boolean }> = [];
            t.addEventListener('dbmn-table-special', (e: { detail: { on: boolean; auto: boolean } }) => told.push(e.detail));
            t.search = '@note=blank';
            await tick(w);
            expect(t.specialCharacters).to.equal(true);
            expect(told).to.deep.equal([{ on: true, auto: true }]);
            expect(w.toasts).to.have.length(1);
            expect(w.toasts[0]).to.match(/^Hidden characters shown/);
        });

        it('not for "" (truly blank), nor a blank search whose cells are all truly empty', async () => {
            const w = page(TABLE_SCRIPTS);
            const t = table(w);
            await tick(w);
            t.search = '@note=""';
            await tick(w);
            expect(t.specialCharacters).to.equal(false);
            t.rows = [{ sku: 'A', note: 'x' }, { sku: 'C', note: '' }];
            t.search = '@note=blank';
            await tick(w);
            expect(t.specialCharacters).to.equal(false);
            expect(w.toasts).to.deep.equal([]);
        });

        it('turned off by hand, it stays off for that search', async () => {
            const w = page(TABLE_SCRIPTS);
            const t = table(w);
            await tick(w);
            t.search = '@note=blank';
            await tick(w);
            t.specialToggle.click();
            t.search = '@note=blank ';
            await tick(w);
            expect(t.specialCharacters).to.equal(false);
        });

        it('a table without its own box draws none in its tools: the screen places table.specialToggle by its box', async () => {
            const w = page(TABLE_SCRIPTS);
            const t = table(w, false);
            await tick(w);
            expect(t.querySelector('.dbmn-table-tools .dbmn-table-special')).to.equal(null);
            expect(t.specialToggle.tagName).to.equal('BUTTON');
        });

        it('¶ marks the hidden characters a `blank` search reads (one list: SearchMatcher.HIDDEN_CHARACTER)', async () => {
            const w = page(TABLE_SCRIPTS);
            const frag = w.DbmnTable.showSpecial('a\u200bb\u00a0');
            const box = w.document.createElement('div');
            box.append(frag);
            expect(Array.from(box.querySelectorAll('.dbmn-sc') as ArrayLike<{ className: string }>).map(s => s.className)).to.deep.equal(['dbmn-sc is-code', 'dbmn-sc is-nbsp']);
        });
    });

    describe('Logs: its table is searchable, so ¶ is beside its search', () => {
        it('<dbmn-log> draws a searchable <dbmn-table> with ¶', async () => {
            const w = page([...TABLE_SCRIPTS, 'dbmn-log.js']);
            const log = w.document.createElement('dbmn-log');
            w.document.body.append(log);
            await tick(w);
            expect(log.querySelector('dbmn-table[searchable] .dbmn-table-tools .dbmn-table-special')).to.not.equal(null);
        });
    });

    describe('Review\'s Requests (and the Console\'s Requests tab)', () => {
        it('the Requests table is a searchable <dbmn-table>, so it has ¶', () => {
            const source = read('webviews/shared/dbmn-requests.js');
            expect(source).to.match(/createElement\('dbmn-table'\)[\s\S]{0,300}setAttribute\('searchable', ''\)/);
        });
    });

    describe('the Console\'s data tabs', () => {
        it('the table\'s ¶ goes beside the Console\'s find box, shown while the table is', () => {
            const source = read('webviews/console/console-page.js');
            expect(source).to.contain('table.specialToggle');
            // (in the find box's line, just right of it, as tall as it: dbmn-table.css)
            expect(source).to.match(/holder\.append\(special\)/);
        });
    });

    describe('Query\'s Results and Validate keep theirs', () => {
        it('Query: the pilcrow toggle beside Results\' search', () => {
            expect(read('screens/query/query-page.ts')).to.match(/id="querySpecial"[^>]*data-icon="pilcrow"/);
        });
        it('Validate: the pilcrow toggle in its toolbar, following the table when it turns on by itself', () => {
            expect(read('screens/run-batch/run-batch-page.ts')).to.match(/id="gridSpecial"[^>]*data-icon="pilcrow"/);
            expect(read('webviews/shared/dt-data-entry-grid.js')).to.contain("addEventListener('dbmn-table-special', updateGridTools)");
        });
    });

    describe('the Hub\'s lists (Endpoints, History, Reporting)', () => {
        const hub = () => {
            const w = page(['icons.js', 'search-matcher.js', 'search-words.js'], '<div class="row"><div class="catalogue-search"><textarea id="q"></textarea></div></div>');
            return w;
        };

        it('SearchWords.attach with onSpecial puts ¶ straight after the box; a click tells the list', () => {
            const w = hub();
            const seen: boolean[] = [];
            const box = w.SearchWords.attach({ input: w.document.getElementById('q'), fields: () => ({ headings: [], hidden: [] }), onSpecial: (on: boolean) => seen.push(on) });
            const special = w.document.querySelector('.catalogue-search').nextElementSibling;
            expect(special.classList.contains('dbmn-toggle')).to.equal(true);
            expect(special.dataset.icon).to.equal('pilcrow');
            special.click();
            special.click();
            expect(seen).to.deep.equal([true, false]);
            box.setSpecial(true);
            expect(special.getAttribute('aria-pressed')).to.equal('true');
        });

        it('with ¶ on, a list\'s text marks its hidden characters (the tables\' marks)', () => {
            const w = hub();
            const html = w.SearchWords.highlight('get\u00a0all ', { include: [], exclude: [] }, true);
            expect(html).to.equal('get<span class="dbmn-sc is-nbsp">\u00a0</span>all<span class="dbmn-sc is-space"> </span>');
            expect(w.SearchWords.highlight('get all', { include: [], exclude: [] }, false)).to.equal('get all');
        });

        it('@tag=blank is the word, left to the search (not a tag called blank)', () => {
            const w = hub();
            const q = w.SearchWords.parseQuery('@tag=blank @tag=inventory');
            expect(Array.from(q.tags)).to.deep.equal(['inventory']);
            expect(q.text).to.equal('@tag=blank');
            const test = w.SearchWords.rowTest('@tag=blank', [{ id: 'tag', get: (e: { tags: string[] }) => e.tags }]);
            expect(test({ tags: [] })).to.equal(true);
            expect(test({ tags: ['x'] })).to.equal(false);
        });

        it('a list\'s row test says when a blank search found a field only looking empty', () => {
            const w = hub();
            const test = w.SearchWords.rowTest('@description=blank', [{ id: 'description', hidden: true, get: (e: { d: string }) => e.d }]);
            expect(test.looksBlank({ d: ' ' })).to.equal(true);
            expect(test.looksBlank({ d: '' })).to.equal(false);
        });

        ['webviews/hub/catalogue.js', 'webviews/hub/transactions.js', 'webviews/hub/compare-list.js'].forEach(file => {
            it(`${path.basename(file)}: asks for ¶ (onSpecial), marks with it, and turns it on for a blank search`, () => {
                const source = read(file);
                expect(source).to.contain('onSpecial:');
                expect(source).to.match(/highlight\(text, [a-zA-Z]+, special\)/);
                expect(source).to.contain('looksBlank');
            });
        });
    });
});
