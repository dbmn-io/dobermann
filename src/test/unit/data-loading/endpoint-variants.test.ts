// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { expect } from 'chai';
import { describe, it } from 'mocha';
import { createDefaultDataLoadingConfig, type APIEndpointConfig } from '../../../data-loading/zod-schemas';
import { sanitizeEndpointConfig } from '../../../apiConfigManager';
import {
    variantsOf, findVariant, withVariant, resolveEndpointId,
    foldPath, foldKey, planFolds, foldGroup, foldAll, variantLabel, runOfVariant, writeToVariant, editVariant
} from '../../../data-loading/endpoint-variants';

/** A saved endpoint, as the store holds it (through the sanitiser). */
function ep(over: Partial<APIEndpointConfig> & { id: string; name: string }): APIEndpointConfig {
    return sanitizeEndpointConfig({
        method: 'POST', path: '/receiving/api/receiving/purchaseOrder/save',
        headers: {}, queryParams: {}, systemId: 'wms', ...over,
    });
}

describe('endpoint variants (dobermann#74)', () => {
    describe('variantsOf / findVariant / withVariant', () => {
        it('a saved endpoint has one variant: its own body', () => {
            const e = ep({ id: 'e1', name: 'Save PO', body: '{"a":1}' });
            expect(variantsOf(e)).to.have.lengthOf(1);
            expect(variantsOf(e)[0].body).to.equal('{"a":1}');
        });

        it('a record never sanitised still has one variant', () => {
            const raw = { id: 'e1', name: 'x', method: 'POST', path: '/x', headers: {}, queryParams: {}, body: '{}' } as APIEndpointConfig;
            expect(variantsOf(raw).map(v => v.id)).to.deep.equal(['default']);
        });

        it('findVariant falls back to the default for an unknown id', () => {
            const e = ep({ id: 'e1', name: 'Save PO', flavours: [{ id: 'a', name: 'A', body: '{"a":1}' }, { id: 'b', name: 'B', body: '{"b":1}' }] });
            expect(findVariant(e, 'b').name).to.equal('B');
            expect(findVariant(e, 'gone').name).to.equal('A');
            expect(findVariant(e).name).to.equal('A');
        });

        it('withVariant gives the default back unchanged', () => {
            const e = ep({ id: 'e1', name: 'Save PO', body: '{"a":1}' });
            expect(withVariant(e)).to.equal(e);
            expect(withVariant(e, e.flavours![0].id)).to.equal(e);
        });

        it('withVariant swaps in the variant body and only the settings it has of its own', () => {
            const e = ep({
                id: 'e1', name: 'Search', queryParams: { size: '10' }, useEnvironmentHeaders: true,
                flavours: [
                    { id: 'a', name: 'A', body: '{"a":1}' },
                    { id: 'b', name: 'B', body: '{"b":1}', bodyWithComments: '// b\n{"b":1}', queryParams: { size: '500' }, useEnvironmentHeaders: false },
                    { id: 'c', name: 'C', body: '{"c":1}' },
                ],
            });
            const b = withVariant(e, 'b');
            expect(b.body).to.equal('{"b":1}');
            expect(b.bodyWithComments).to.equal('// b\n{"b":1}');
            expect(b.queryParams).to.deep.equal({ size: '500' });
            expect(b.useEnvironmentHeaders).to.equal(false);
            expect(b.id).to.equal('e1');
            const c = withVariant(e, 'c');
            expect(c.body).to.equal('{"c":1}');
            expect(c.queryParams).to.deep.equal({ size: '10' });
            expect(c.useEnvironmentHeaders).to.equal(true);
            // the stored endpoint is untouched
            expect(e.body).to.equal('{"a":1}');
        });
    });

    describe('the sanitiser keeps a variant\'s own fields', () => {
        it('tags, batch settings, description and foldedFrom survive a save', () => {
            const e = ep({
                id: 'e1', name: 'Save PO',
                flavours: [
                    { id: 'a', name: 'A', body: '{}' },
                    { id: 'b', name: 'B', body: '{}', tags: ['sscc receiving'], description: 'all inners', foldedFrom: ['old1'],
                      dataLoadingConfig: { groupByColumn: 'PO' } as unknown as APIEndpointConfig["dataLoadingConfig"] },
                ],
            });
            const b = e.flavours![1];
            expect(b.tags).to.deep.equal(['sscc receiving']);
            expect(b.description).to.equal('all inners');
            expect(b.foldedFrom).to.deep.equal(['old1']);
            expect(b.dataLoadingConfig).to.deep.equal({ groupByColumn: 'PO' });
        });
    });

    describe('foldPath / foldKey', () => {
        it('ignores a trailing slash and how a path value is written', () => {
            expect(foldPath('/orders/{id}/lines/')).to.equal('/orders/{}/lines');
            expect(foldPath('/orders/{{id}}/lines')).to.equal('/orders/{}/lines');
            expect(foldPath('/orders/{{id:number}}/lines')).to.equal('/orders/{}/lines');
            expect(foldPath('/')).to.equal('/');
        });

        it('keeps a query string written into the path: it is a different place to send', () => {
            expect(foldPath('/send?messageType=A')).to.equal('/send?messageType=A');
            expect(foldKey(ep({ id: 'a', name: 'a', path: '/send?messageType=A' })))
                .to.not.equal(foldKey(ep({ id: 'b', name: 'b', path: '/send?messageType=B' })));
            expect(foldKey(ep({ id: 'a', name: 'a', path: '/send/?messageType=A' })))
                .to.equal(foldKey(ep({ id: 'b', name: 'b', path: '/send?messageType=A' })));
        });

        it('keeps case, method and System apart', () => {
            const a = ep({ id: 'a', name: 'a', path: '/Order' });
            expect(foldKey(a)).to.not.equal(foldKey(ep({ id: 'b', name: 'b', path: '/order' })));
            expect(foldKey(a)).to.not.equal(foldKey(ep({ id: 'c', name: 'c', path: '/Order', method: 'PUT' })));
            expect(foldKey(a)).to.not.equal(foldKey(ep({ id: 'd', name: 'd', path: '/Order', systemId: 'other' })));
            expect(foldKey(a)).to.equal(foldKey(ep({ id: 'e', name: 'e', path: '/Order/' })));
        });
    });

    describe('planFolds', () => {
        it('finds each URL saved more than once, the first saved as keeper', () => {
            const all = [
                ep({ id: '1', name: 'Create PO', body: '{"v":1}' }),
                ep({ id: '2', name: 'Item', path: '/item' }),
                ep({ id: '3', name: 'PO all inners', body: '{"v":2}' }),
                ep({ id: '4', name: 'PO all eaches', body: '{"v":3}' }),
            ];
            const groups = planFolds(all);
            expect(groups).to.have.lengthOf(1);
            expect(groups[0].keeper.id).to.equal('1');
            expect(groups[0].members.map(m => m.id)).to.deep.equal(['1', '3', '4']);
        });
    });

    describe('foldGroup', () => {
        const keeper = ep({
            id: '1', name: 'Create PO', body: '{"v":1}', tags: ['regression'], queryParams: {},
            sequenceCounter: 5, arraySequenceCounters: { 'Lines': 2 },
            consoleViews: { success: { activeView: 'Root', views: [{ name: 'Lines' }] }, errors: { activeView: 'Root', views: [] } } as unknown as APIEndpointConfig['consoleViews'],
        });
        const inners = ep({
            id: '3', name: 'PO all inners', body: '{"v":2}', description: 'inner packs', tags: ['sscc receiving'],
            queryParams: { validate: 'true' }, useEnvironmentHeaders: false, sequenceCounter: 9, arraySequenceCounters: { 'Lines': 1, 'Other': 4 },
            dataLoadingConfig: { groupByColumn: 'PO' } as unknown as APIEndpointConfig["dataLoadingConfig"],
            consoleViews: { success: { activeView: 'Root', views: [{ name: 'Lines', mine: 'theirs' }, { name: 'Vendors' }] }, errors: { activeView: 'Root', views: [] } } as unknown as APIEndpointConfig['consoleViews'],
        });
        const eaches = ep({
            id: '4', name: 'PO all eaches',
            flavours: [{ id: 'x', name: 'Default', body: '{"v":3}' }, { id: 'y', name: 'Closed', body: '{"v":4}' }],
        });
        const r = foldGroup({ key: 'k', keeper, members: [keeper, inners, eaches] });

        it('keeps the keeper and removes the others', () => {
            expect(r.endpoint.id).to.equal('1');
            expect(r.endpoint.name).to.equal('Create PO');
            expect(r.removedIds).to.deep.equal(['3', '4']);
        });

        it('makes every body a variant, named after the endpoint it was', () => {
            expect(r.endpoint.flavours!.map(v => v.name)).to.deep.equal(['Create PO', 'PO all inners', 'PO all eaches', 'PO all eaches · Closed']);
            expect(r.endpoint.flavours!.map(v => v.body)).to.deep.equal(['{"v":1}', '{"v":2}', '{"v":3}', '{"v":4}']);
            expect(r.endpoint.body).to.equal('{"v":1}');
        });

        it('keeps the keeper\'s default variant id, so its runs still point at it', () => {
            expect(r.endpoint.flavours![0].id).to.equal(keeper.flavours![0].id);
        });

        it('moves each endpoint\'s tags and description onto its variant; the endpoint carries them all', () => {
            const [k, i] = r.endpoint.flavours!;
            expect(k.tags).to.deep.equal(['regression']);
            expect(i.tags).to.deep.equal(['sscc receiving']);
            expect(i.description).to.equal('inner packs');
            expect(r.endpoint.tags).to.have.members(['regression', 'sscc receiving']);
        });

        it('keeps what differed from the keeper on the variant, and nothing that did not', () => {
            const i = r.endpoint.flavours![1];
            expect(i.queryParams).to.deep.equal({ validate: 'true' });
            expect(i.useEnvironmentHeaders).to.equal(false);
            expect(i.dataLoadingConfig).to.deep.equal({ groupByColumn: 'PO' });
            const e = r.endpoint.flavours![2];
            expect(e.queryParams).to.equal(undefined);
            expect(e.useEnvironmentHeaders).to.equal(undefined);
            expect(withVariant(r.endpoint, i.id).queryParams).to.deep.equal({ validate: 'true' });
        });

        it('a member with no batch settings keeps the defaults, not the keeper\'s', () => {
            const k = ep({ id: 'k', name: 'K', body: '{}', dataLoadingConfig: { ...createDefaultDataLoadingConfig(), detectArrays: false } });
            const m = ep({ id: 'm', name: 'M', body: '{"m":1}' });
            const out = foldGroup({ key: 'k', keeper: k, members: [k, m] });
            expect(withVariant(out.endpoint, out.endpoint.flavours![1].id).dataLoadingConfig).to.deep.equal(createDefaultDataLoadingConfig());
        });

        it('records which endpoint each variant came from', () => {
            const [, i, e, closed] = r.endpoint.flavours!;
            expect(i.foldedFrom).to.deep.equal(['3']);
            expect(e.foldedFrom).to.deep.equal(['4']);
            expect(closed.foldedFrom).to.equal(undefined);
        });

        it('keeps the highest sequence counters, so no generated value repeats', () => {
            expect(r.endpoint.sequenceCounter).to.equal(9);
            expect(r.endpoint.arraySequenceCounters).to.deep.equal({ Lines: 2, Other: 4 });
        });

        it('merges Console views by name, the keeper\'s winning', () => {
            const views = (r.endpoint.consoleViews as unknown as { success: { views: Array<{ name: string; mine?: string }> } }).success.views;
            expect(views.map(v => v.name)).to.deep.equal(['Lines', 'Vendors']);
            expect(views[0].mine).to.equal(undefined);
        });

        it('passes the sanitiser and stays the same', () => {
            const saved = sanitizeEndpointConfig(r.endpoint);
            expect(saved.flavours!.map(v => v.name)).to.deep.equal(r.endpoint.flavours!.map(v => v.name));
            expect(saved.body).to.equal('{"v":1}');
        });

        it('gives a copied endpoint\'s variant its own id, so each body is still picked by its own', () => {
            const a = ep({ id: 'a', name: 'Upload', flavours: [{ id: 'same', name: 'Default', body: '{"a":1}' }] });
            const b = ep({ id: 'b', name: 'Upload (copy)', flavours: [{ id: 'same', name: 'Default', body: '{"b":1}' }] });
            const out = foldGroup({ key: 'k', keeper: a, members: [a, b] });
            const ids = out.endpoint.flavours!.map(v => v.id);
            expect(new Set(ids).size).to.equal(2);
            expect(ids[0]).to.equal('same');
            expect(withVariant(out.endpoint, ids[1]).body).to.equal('{"b":1}');
        });

        it('gives a clashing name a number', () => {
            const a = ep({ id: 'a', name: 'Same', body: '{"a":1}' });
            const b = ep({ id: 'b', name: 'Same', body: '{"b":1}' });
            const out = foldGroup({ key: 'k', keeper: a, members: [a, b] });
            expect(out.endpoint.flavours!.map(v => v.name)).to.deep.equal(['Same', 'Same (2)']);
        });
    });

    describe('foldAll and resolveEndpointId', () => {
        const all = [
            ep({ id: '1', name: 'Create PO', body: '{"v":1}' }),
            ep({ id: '2', name: 'Item', path: '/item' }),
            ep({ id: '3', name: 'PO all inners', body: '{"v":2}' }),
        ];
        const out = foldAll(all);

        it('folds in place and keeps the others as they were', () => {
            expect(out.folded).to.equal(1);
            expect(out.groups).to.equal(1);
            expect(out.endpoints.map(e => e.id)).to.deep.equal(['1', '2']);
            expect(out.endpoints[1]).to.equal(all[1]);
        });

        it('a run recorded against a folded endpoint finds its variant', () => {
            const hit = resolveEndpointId(out.endpoints, '3');
            expect(hit!.endpoint.id).to.equal('1');
            expect(withVariant(hit!.endpoint, hit!.variantId).body).to.equal('{"v":2}');
            expect(resolveEndpointId(out.endpoints, '1')!.variantId).to.equal(undefined);
            expect(resolveEndpointId(out.endpoints, 'nope')).to.equal(undefined);
        });

        it('does nothing to a collection with no duplicates', () => {
            const none = foldAll([all[0], all[1]]);
            expect(none.folded).to.equal(0);
            expect(none.endpoints.map(e => e.id)).to.deep.equal(['1', '2']);
        });
    });
});


describe('running and saving to a variant (dobermann#74)', () => {
    const e = ep({
        id: 'e1', name: 'Save PO',
        flavours: [{ id: 'a', name: 'Create PO', body: '{"a":1}' }, { id: 'b', name: 'All inners', body: '{"b":1}' }],
    });

    it('names a run of another variant "Endpoint · Variant"; the default runs as the endpoint', () => {
        expect(variantLabel(e)).to.equal('Save PO');
        expect(variantLabel(e, 'a')).to.equal('Save PO');
        expect(variantLabel(e, 'b')).to.equal('Save PO · All inners');
        expect(runOfVariant(e, 'a')).to.equal(e);
        const run = runOfVariant(e, 'b');
        expect(run.name).to.equal('Save PO · All inners');
        expect(run.body).to.equal('{"b":1}');
        expect(run.id).to.equal('e1');
    });

    it('saves to the endpoint\'s own fields for the default, into the variant otherwise', () => {
        expect(writeToVariant(e, 'a', { body: '{"x":1}' })).to.deep.equal({ body: '{"x":1}' });
        const update = writeToVariant(e, 'b', { body: '{"y":1}' });
        expect(update.flavours!.map(f => f.body)).to.deep.equal(['{"a":1}', '{"y":1}']);
        const saved = sanitizeEndpointConfig({ ...e, ...update });
        expect(saved.body).to.equal('{"a":1}');
        expect(withVariant(saved, 'b').body).to.equal('{"y":1}');
    });

    it('a change made to a variant (a template rename) goes into that variant; the path to the endpoint', () => {
        const rename = (view: APIEndpointConfig): APIEndpointConfig => ({ ...view, body: (view.body || '').replace('1', '2'), path: '/po/v2' });
        const other = editVariant(e, 'b', rename);
        expect(other.path).to.equal('/po/v2');
        expect(other.body).to.equal(undefined);
        expect(other.flavours!.map(f => f.body)).to.deep.equal(['{"a":1}', '{"b":2}']);
        const own = editVariant(e, 'a', rename);
        expect(own.body).to.equal('{"a":2}');
    });
});
