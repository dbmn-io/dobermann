// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The Endpoints list grouped by tag (catalogue.js), the default: an endpoint under each of its
 * tags, one with no tag under the object its path names, and a group's endpoints GET first.
 */
import { expect } from 'chai';
import { JSDOM } from 'jsdom';
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '../../../../..');

type Endpoint = { id: string; method: string; name: string; path: string; tags: string[]; systemId: string };
const ep = (id: string, method: string, name: string, urlPath: string, tags: string[] = []): Endpoint => ({ id, method, name, path: urlPath, tags, systemId: 'wh' });

const ENDPOINTS = [
    ep('adj', 'POST', 'Adjust inventory', '/inventory/api/adjustment', ['Inventory', 'cycle count']),
    ep('look', 'GET', 'Inventory by location', '/inventory/api/location/{{id}}', ['inventory', 'cycle count']),
    ep('count', 'POST', 'Create count', '/inventory/api/count', ['cycle count']),
    ep('variance', 'GET', 'Count variances', '/inventory/api/count/variance', ['cycle count']),
    ep('move', 'POST', 'Move inventory', '/inventory/api/move', ['inventory']),
    ep('po-save', 'POST', 'Save purchase order', '/api/purchaseOrder/save'),
    ep('po-search', 'GET', 'Find purchase orders', '/api/purchaseOrder/search'),
    ep('root', 'GET', 'Ping', '/{{anything}}')
];
// (what the host works out: endpoint-objects.ts)
const OBJECTS = { 'po-save': 'Purchase order', 'po-search': 'Purchase order', root: '' };

function catalogue(extra: Record<string, unknown> = {}, settings: Record<string, unknown> = {}) {
    const dom = new JSDOM(`<!DOCTYPE html><body>
        <section class="hub-section is-visible" data-section="catalogue">
            <textarea id="catalogueSearch"></textarea>
            <div class="catalogue-list" id="catalogueList"></div><div id="catalogueEmpty" hidden></div>
        </section></body>`, { runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window as unknown as Window & { eval(code: string): unknown; Catalogue: { init(h: unknown): void; update(s: unknown): void } };
    for (const file of ['shared/icons.js', 'shared/search-matcher.js', 'shared/search-words.js', 'hub/catalogue.js']) w.eval(fs.readFileSync(path.join(ROOT, 'src/webviews', file), 'utf8'));
    const state = { endpoints: ENDPOINTS, endpointObjects: OBJECTS, systems: [{ id: 'wh', name: 'Warehouse' }], recentEndpoints: [], transactions: [], isSignedIn: true, ...extra };
    w.Catalogue.init({ getState: () => state, postMessage: () => undefined, getInitialSettings: () => ({ showRecent: false, ...settings }) });
    w.Catalogue.update(state);
    const doc = dom.window.document;
    const groups = () => Array.from(doc.querySelectorAll('#catalogueList .catalogue-group')).map(g => ({
        el: g as HTMLElement,
        label: g.querySelector('.catalogue-group-label')!.textContent,
        count: g.querySelector('.catalogue-group-count')?.textContent,
        derived: g.classList.contains('is-derived'),
        names: Array.from(g.querySelectorAll('.catalogue-row-name')).map(n => n.textContent)
    }));
    return { doc, groups, group: (label: string) => groups().find(g => g.label === label)! };
}

describe('Endpoints grouped by tag', () => {
    it('is the grouping when none was chosen; a chosen one is kept', () => {
        expect(catalogue().groups().map(g => g.label)).to.include('Cycle count');
        expect(catalogue({}, { groupBy: 'system' }).groups().map(g => g.label)).to.deep.equal(['Warehouse']);
    });

    it('lists an endpoint under each of its tags, and one with no tag under the object its path names, after the tags', () => {
        const c = catalogue();
        expect(c.groups().map(g => [g.label, g.count, g.derived])).to.deep.equal([
            ['Cycle count', '4', false], ['Inventory', '3', false], ['Purchase order', '2', true], ['No tag', '1', true]
        ]);
        // GET first, then by name
        expect(c.group('Cycle count').names).to.deep.equal(['Count variances', 'Inventory by location', 'Adjust inventory', 'Create count']);
        expect(c.group('Inventory').names).to.deep.equal(['Inventory by location', 'Adjust inventory', 'Move inventory']);
        expect(c.group('Purchase order').names).to.deep.equal(['Find purchase orders', 'Save purchase order']);
    });

    it('the Hub hands the list each endpoint\'s object (without it every untagged endpoint is under No tag)', () => {
        const hub = fs.readFileSync(path.join(ROOT, 'src/webviews/hub/hub.js'), 'utf8');
        expect(hub).to.match(/endpointObjects: message\.endpointObjects/);
    });

    it('the Hub keeps how many runs there are in all (without it every search stopped at the newest 500)', () => {
        const hub = fs.readFileSync(path.join(ROOT, 'src/webviews/hub/hub.js'), 'utf8');
        expect(hub).to.match(/transactionsTotal: typeof message\.transactionsTotal === 'number'/);
    });

    it('selecting an endpoint ticks its copy under every tag', () => {
        const c = catalogue();
        const toggle = c.doc.getElementById('catalogueSelectMode') as HTMLInputElement;
        toggle.checked = true;
        toggle.dispatchEvent(new c.doc.defaultView!.Event('change', { bubbles: true }));
        const copies = () => Array.from(c.doc.querySelectorAll('.catalogue-row[data-endpoint-id="adj"]'));
        expect(copies()).to.have.length(2);
        (copies()[0].querySelector('.catalogue-row-select') as HTMLInputElement).click();
        expect(copies().map(r => [(r.querySelector('.catalogue-row-select') as HTMLInputElement).checked, r.classList.contains('is-bulk-selected')])).to.deep.equal([[true, true], [true, true]]);
    });
});
