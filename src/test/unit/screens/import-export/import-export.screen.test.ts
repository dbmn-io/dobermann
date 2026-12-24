// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The Import / Export screen's controller (dbmn-platform#482), as the page drives it: a file in, a review out, the
 * user's choices, the import; and an export that Import reads back. Over the real service, with the stores faked.
 */
import { expect } from 'chai';
import { createImportExportScreen } from '../../../../screens/import-export/import-export.screen';
import { ImportExportService } from '../../../../services/import-export/import-export.service';
import { APIEndpointConfig, createDefaultEndpoint } from '../../../../apiConfigManager';
import { EnvironmentConfig, createDefaultEnvironment } from '../../../../environmentManager';
import type { BusinessObject } from '../../../../data-loading/business-objects';
import { shareFile } from '../../../../services/import-export/share-file';

type Posted = Record<string, unknown>;
interface Row { id: string; status: string; name: string; systemId?: string; hadTags: string[]; addTags: string[]; changes?: string[]; note: string }

const collection = JSON.stringify({
    info: { name: 'Orders', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
    item: [{
        name: 'Outbound',
        item: [
            { name: 'Create order', request: { method: 'POST', url: { raw: '{{url}}/orders/save', path: ['orders', 'save'] }, body: { mode: 'raw', raw: '{"qty": 2}' } } },
            { name: 'Get order', request: { method: 'GET', url: { raw: '{{url}}/orders', path: ['orders'] }, header: [{ key: 'X-Key', value: 'abc' }] } },
            { name: 'Nothing here', request: { method: 'GET' } }
        ]
    }]
});

describe('Import / Export screen', () => {
    let endpoints: APIEndpointConfig[];
    let environments: EnvironmentConfig[];
    let posted: Posted[];
    let saved: { suggestedName: string; data: Uint8Array } | undefined;
    let shown: string | undefined;
    let changed: number;
    let screen: ReturnType<typeof createImportExportScreen>;

    const systems = [{ id: 'wms', name: 'WMS' }, { id: 'tms', name: 'TMS' }];
    const send = async (action: string, more: Record<string, unknown> = {}) => { posted = []; await screen.handle({ type: 'importExport', action, ...more }); return posted; };
    const event = (name: string) => posted.find(m => m.event === name) as Posted & { rows: Row[]; options: Record<string, unknown>; results: Record<string, string> };
    const file = (name: string, bytes: Uint8Array | string) => send('file', { name, base64: Buffer.from(bytes).toString('base64') });

    let serviceFor: () => never;
    beforeEach(() => {
        endpoints = [{ ...createDefaultEndpoint('Get order', '/orders/old'), id: 'mine', method: 'GET', tags: ['kept'], systemId: 'tms' }];
        environments = [{ ...createDefaultEnvironment('Staging'), id: 'env', systemId: 'wms' }];
        saved = undefined; shown = undefined; changed = 0;
        const endpointManager = {
            getAllEndpoints: async () => endpoints,
            addEndpoint: async (e: APIEndpointConfig) => { const made = { ...e, id: `new${endpoints.length}` }; endpoints.push(made); return made; },
            updateEndpoint: async (id: string, e: Partial<APIEndpointConfig>) => { endpoints = endpoints.map(x => (x.id === id ? { ...x, ...e } : x)); },
            deleteEndpoint: async () => undefined
        };
        const environmentManager = {
            getAllEnvironments: async () => environments,
            addEnvironment: async (e: EnvironmentConfig) => { environments.push({ ...e, id: 'made' }); return environments[environments.length - 1]; },
            updateEnvironment: async () => undefined, deleteEnvironment: async () => undefined
        };
        const logger = { info() {}, error() {}, debug() {}, warn() {} };
        const service = new ImportExportService(endpointManager, environmentManager, null, { extension: { packageJSON: { version: '0.0.0-test' } } }, logger as never,
            { save: async request => { saved = request; return { saved: true, path: `/tmp/${request.suggestedName}` }; } },
            { getAllSystems: async () => systems as never, addSystem: async s => s as never });
        serviceFor = () => service as never;
        screen = createImportExportScreen({
            post: m => posted.push(m), service, endpoints: async () => endpoints, environments: async () => environments,
            systems: async () => systems, activeSystemId: async () => 'wms',
            changed: () => { changed += 1; }, showEndpoints: search => { shown = search; }
        });
    });

    it('ready: what there is to export, the Systems and the one the Hub is on', async () => {
        await send('ready');
        expect(event('state')).to.include({ activeSystemId: 'wms', canReveal: false });
        expect((event('state').endpoints as Array<{ name: string }>).map(e => e.name)).to.deep.equal(['Get order']);
    });

    it('a Postman collection: reviewed, tagged with its name, on the Hub\'s System; then imported as chosen', async () => {
        await file('Orders.postman_collection.json', collection);
        const review = event('review');
        expect(review.options).to.deep.include({ tags: ['orders'], systemId: 'wms', existing: 'update', foldersAsTags: true, headers: false });
        expect(review.rows.map(r => [r.name, r.status])).to.deep.equal([['Create order', 'New'], ['Get order', 'Update'], ['Nothing here', 'Left out']]);
        const update = review.rows[1];
        // the one already here keeps its System and its tags, gains the import's, and says what the file replaces
        expect(update).to.include({ systemId: 'tms' });
        expect(update.hadTags).to.deep.equal(['kept']);
        expect(update.addTags).to.deep.equal(['outbound', 'orders']);
        expect(update.changes).to.deep.equal(['Path']);

        // the user adds a tag, renames the new one and puts it on another System
        await send('options', { tags: ['orders', 'from sam'], systemId: 'wms', existing: 'update', foldersAsTags: false, headers: false, names: { [review.rows[0].id]: 'Create order (Sam)' }, systems: { [review.rows[0].id]: 'tms' } });
        const again = event('review');
        expect(again.rows[0]).to.include({ name: 'Create order (Sam)', systemId: 'tms', status: 'New' });
        expect(again.rows[0].addTags).to.deep.equal(['orders', 'from sam']);

        await send('import', { ids: again.rows.map(r => r.id) });
        expect(Object.values(event('imported').results)).to.deep.equal(['Imported', 'Updated']);
        expect(changed).to.equal(1);
        const made = endpoints.find(e => e.name === 'Create order (Sam)')!;
        expect(made).to.include({ systemId: 'tms', method: 'POST' });
        expect(made.tags).to.deep.equal(['orders', 'from sam']);
        expect(made).to.not.have.property('folder');
        const mine = endpoints.find(e => e.id === 'mine')!;
        expect(mine).to.include({ path: '/orders', systemId: 'tms' });
        expect(mine.tags).to.deep.equal(['kept', 'orders', 'from sam']);
        expect(endpoints).to.have.length(2);

        await send('show', { search: '@tag=orders' });
        expect(shown).to.equal('@tag=orders');
    });

    it('Headers switched on reads the collection again and every row keeps its id, so what is ticked stays ticked', async () => {
        await file('Orders.json', collection);
        const before = event('review').rows.map((r: { id: string }) => r.id);
        await send('options', { tags: [], systemId: 'wms', foldersAsTags: true, headers: true });
        expect(event('review').rows.map((r: { id: string }) => r.id)).to.deep.equal(before);
        await send('options', { tags: [], systemId: 'wms', foldersAsTags: true, headers: false });
        expect(event('review').rows.map((r: { id: string }) => r.id)).to.deep.equal(before);
    });

    it('Skip and Keep both leave the one already here alone; Headers are brought only when asked', async () => {
        await file('Orders.json', collection);
        await send('options', { tags: [], systemId: 'wms', existing: 'skip', foldersAsTags: true, headers: false });
        expect(event('review').rows[1]).to.include({ status: 'Skip', note: 'Already here' });
        await send('options', { tags: [], systemId: 'wms', existing: 'both', foldersAsTags: true, headers: true });
        const both = event('review').rows[1];
        expect(both).to.include({ status: 'New', name: 'Get order (2)', systemId: 'wms' });
        await send('import', { ids: [both.id] });
        expect(endpoints.find(e => e.id === 'mine')).to.include({ path: '/orders/old' });
        expect(endpoints.find(e => e.name === 'Get order (2)')!.headers).to.deep.include({ 'X-Key': 'abc' });
    });

    it('an export is a file Import reads back: the same endpoints, each an update that changes nothing', async () => {
        await send('export', { endpoints: ['mine'], environments: ['env'] });
        expect(event('exported')).to.include({ endpoints: 1, environments: 1, credentialsIncluded: false });
        expect(saved!.suggestedName).to.match(/^dbmn-export-\d{4}-\d{2}-\d{2}\.dbmn\.zip$/);

        await file(saved!.suggestedName, saved!.data);
        const rows = event('review').rows;
        expect(rows.map(r => [r.name, r.status])).to.deep.equal([['Get order', 'Update'], ['Staging', 'Update']]);
        expect(rows[0].changes).to.deep.equal([]);
        // a DBMN export keeps each endpoint's own System unless one is chosen
        expect(event('review').options).to.deep.include({ systemId: '', tags: [] });
    });

    // James, 2026-12-24: an endpoint that sends an object is exported with that object, every variant of it
    it('an export of an endpoint that sends an object takes the object along, with all its variants', async () => {
        const PO: BusinessObject = { id: 'po', name: 'Purchase order', systemId: 'wms', variants: [
            { id: 'v1', name: 'Create PO', body: '{"PO":"{{po}}"}', tags: [] }, { id: 'v2', name: 'Cancel PO', body: '{"PO":"{{po}}","status":"X"}', tags: [] }] };
        const other: BusinessObject = { id: 'asn', name: 'ASN', systemId: 'wms', variants: [{ id: 'a1', name: 'Default', body: '{}', tags: [] }] };
        endpoints.push({ ...createDefaultEndpoint('Save PO', '/po/save'), id: 'save', method: 'POST', systemId: 'wms', body: '"{{object: Purchase order}}"' });
        screen = createImportExportScreen({
            post: m => posted.push(m), service: serviceFor(), endpoints: async () => endpoints, environments: async () => environments,
            systems: async () => systems, activeSystemId: async () => 'wms', objects: { getAllObjects: async () => [PO, other], setObjects: async () => undefined }
        });
        // what there is to export says which objects each endpoint sends
        await send('ready');
        const state = event('state') as unknown as { endpoints: Array<{ id: string; objects?: string[] }>; objects: Array<{ id: string; name: string; variants: number }> };
        expect(state.endpoints.find(e => e.id === 'save')!.objects).to.deep.equal(['po']);
        expect(state.objects).to.deep.include({ id: 'po', name: 'Purchase order', variants: 2 });

        await send('export', { endpoints: ['save', 'mine'], environments: [] });
        expect(event('exported')).to.include({ endpoints: 2, objects: 1 });
        await file(saved!.suggestedName, saved!.data);
        const review = event('review') as unknown as { objects: Array<{ name: string; status: string; variants: number }> };
        expect(review.objects.map(o => [o.name, o.variants])).to.deep.equal([['Purchase order', 2]]);
    });

    it('an export without an object-sending endpoint holds no objects', async () => {
        await send('export', { endpoints: ['mine'], environments: [] });
        expect(event('exported')).to.include({ objects: 0 });
    });

    it('says what went wrong, and exports nothing when nothing is ticked', async () => {
        await file('notes.json', 'not a collection');
        expect(event('error').message).to.be.a('string').and.not.equal('');
        await send('export', { endpoints: [], environments: [] });
        expect(event('error').message).to.equal('Nothing is ticked to export.');
        await send('import', { ids: ['x'] });
        expect(event('error').message).to.equal('Choose a file first.');
    });

    // dobermann#74: a .dbmn file (Share) holds objects; Import reviews them and adds them beside the objects here
    it('a .dbmn file: Share writes the object (and its endpoint when asked); Import adds it, and only new variants the second time', async () => {
        const PO: BusinessObject = { id: 'po', name: 'Purchase order', systemId: 'wms', variants: [{ id: 'v1', name: 'Create PO', body: '{"PO":"{{po}}"}', tags: ['receiving'] }] };
        endpoints.push({ ...createDefaultEndpoint('Save PO', '/po/save'), id: 'save', method: 'POST', systemId: 'wms', body: '"{{object: Purchase order}}"' });
        const logger = { info() {}, error() {}, debug() {}, warn() {} };
        const exporter = new ImportExportService({
            getAllEndpoints: async () => endpoints,
            addEndpoint: async (e: APIEndpointConfig) => { const made = { ...e, id: `new${endpoints.length}` }; endpoints.push(made); return made; },
            updateEndpoint: async () => undefined, deleteEndpoint: async () => undefined
        }, { getAllEnvironments: async () => [], addEnvironment: async () => undefined, updateEnvironment: async () => undefined, deleteEnvironment: async () => undefined }, null, { extension: { packageJSON: { version: '0.0.0-test' } } }, logger as never,
            { save: async request => { saved = request; return { saved: true, path: `/tmp/${request.suggestedName}` }; } },
            { getAllSystems: async () => systems as never, addSystem: async s => s as never });
        const result = await shareFile(exporter, [PO], systems, { objectIds: ['po'], endpointIds: ['save'], filename: 'Purchase order' });
        expect(result.success).to.equal(true);
        expect(saved!.suggestedName).to.equal('Purchase order.dbmn');

        // Elsewhere: no objects yet, and a System by the name the file gives
        let here: BusinessObject[] = [];
        endpoints = endpoints.filter(e => e.id !== 'save');
        screen = createImportExportScreen({
            post: m => posted.push(m), service: exporter as never, endpoints: async () => endpoints, environments: async () => environments,
            systems: async () => systems, activeSystemId: async () => 'wms',
            objects: { getAllObjects: async () => here, setObjects: async list => { here = list; } }
        });
        const bytes = saved!.data;
        await file('Purchase order.dbmn', bytes);
        const review = event('review') as unknown as Posted & { rows: Row[]; objects: Array<{ key: string; status: string; adds: string[] }> };
        expect(review.objects.map(o => [o.status, o.adds])).to.deep.equal([['New', ['Create PO']]]);
        expect((review.file as { title: string }).title).to.equal('Purchase order');
        await send('import', { ids: review.rows.map(r => r.id), objects: review.objects.map(o => o.key) });
        expect(here.map(o => [o.name, o.systemId, o.variants.map(v => v.name)])).to.deep.equal([['Purchase order', 'wms', ['Create PO']]]);
        expect(endpoints.some(e => e.name === 'Save PO'), 'the endpoint asked for came too').to.equal(true);
        expect((event('imported').objects as { added: number }).added).to.equal(1);

        // Again: the object is already here; only objects ticked, nothing added
        await file('Purchase order.dbmn', bytes);
        const again = event('review') as unknown as Posted & { objects: Array<{ key: string; status: string }> };
        expect(again.objects[0].status).to.equal('Already here');
        // (screen.file: a file handed over from a drop, held until the page is ready)
        posted = [];
        const fresh = createImportExportScreen({
            post: m => posted.push(m), service: exporter as never, endpoints: async () => endpoints, environments: async () => environments,
            systems: async () => systems, activeSystemId: async () => 'wms', objects: { getAllObjects: async () => here, setObjects: async list => { here = list; } }
        });
        await fresh.file('Purchase order.dbmn', Buffer.from(bytes).toString('base64'));
        expect(posted.some(m => m.event === 'review'), 'not before the page is ready').to.equal(false);
        await fresh.handle({ type: 'importExport', action: 'ready' });
        expect(posted.some(m => m.event === 'review')).to.equal(true);
    });
});
