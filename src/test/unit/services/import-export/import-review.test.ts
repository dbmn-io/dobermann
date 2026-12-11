// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The Review step of an import (dbmn-platform#482): a row per item saying what importing it does, and the item as it
 * will be written, worked out again for every choice, name and System the user changes.
 */
import { expect } from 'chai';
import { reviewImport } from '../../../../services/import-export/import-review';
import { ImportPackage } from '../../../../services/import-export/import-export.service.interface';
import { APIEndpointConfig, createDefaultEndpoint } from '../../../../apiConfigManager';
import { createDefaultEnvironment } from '../../../../environmentManager';

const endpoint = (id: string, name: string, extra: Partial<APIEndpointConfig> = {}): APIEndpointConfig =>
    ({ ...createDefaultEndpoint(name, `/api/${id}`), id, ...extra });
const pkg = (endpoints: APIEndpointConfig[], environments = [] as ReturnType<typeof createDefaultEnvironment>[]): ImportPackage => ({
    metadata: { version: '1.0.0' }, endpoints: { version: '1.1.0', folders: [], endpoints },
    environments: { version: '1.2.0', folders: [], environments },
    folders: { version: '1.0.0', endpoints: { folders: [] }, environments: { folders: [] } }
} as unknown as ImportPackage);

describe('Import review', () => {
    const here = [endpoint('h1', 'Putaway', { tags: ['inbound'], systemId: 'wms' }), endpoint('h2', 'Pick')];
    const file = pkg([
        endpoint('f1', 'Putaway', { folder: 'GTP' }),
        endpoint('f2', 'Decant', { folder: 'GTP', tags: ['Theirs'] }),
        endpoint('f3', 'Decant', { folder: 'Returns' }),
        endpoint('f4', 'No address')
    ]);
    const lost = { f4: { preRequestScripts: 0, testScripts: 0, savedExamples: 0, noUrl: true }, f2: { preRequestScripts: 1, testScripts: 0, savedExamples: 0, scriptFilled: ['Qty', 'Item'] } };
    const options = { tags: ['from sam'], systemId: 'tms', foldersAsTags: true };
    const by = (rows: { id: string }[], id: string) => rows.find(r => r.id === id) as never as Record<string, unknown>;

    it('says what each row will do, with its tags after the import and its System', () => {
        const { rows, items, alreadyHere } = reviewImport(file, here, [], options, {}, lost);
        expect(rows.map(r => [r.id, r.status, r.name])).to.deep.equal([
            ['f1', 'Update', 'Putaway'], ['f2', 'New', 'Decant'], ['f3', 'New', 'Decant (Returns)'], ['f4', 'Left out', 'No address']]);
        expect(alreadyHere).to.equal(1);
        // an update keeps the tags it has and the System it is on; a new one takes the System chosen
        expect(by(rows, 'f1')).to.include({ systemId: 'wms' });
        expect(by(rows, 'f1').hadTags).to.deep.equal(['inbound']);
        expect(by(rows, 'f1').addTags).to.deep.equal(['gtp', 'from sam']);
        expect(by(rows, 'f2')).to.include({ systemId: 'tms', note: 'From its script: Qty, Item' });
        expect(by(rows, 'f2').hadTags).to.deep.equal(['theirs']);
        expect(by(rows, 'f2').addTags).to.deep.equal(['gtp', 'from sam']);
        expect(by(rows, 'f3').note).to.equal('This name is in the file twice: its folder is added');
        expect(by(rows, 'f4').note).to.equal('No URL in the file');
        // what is written: no folder, the tags, the System; nothing for the row left out
        expect(Array.from(items.keys())).to.deep.equal(['f1', 'f2', 'f3']);
        const written = items.get('f2')!.importItem as APIEndpointConfig;
        expect(written).to.include({ name: 'Decant', systemId: 'tms' });
        expect(written.tags).to.deep.equal(['theirs', 'gtp', 'from sam']);
        expect(written).to.not.have.property('folder');
        expect(items.get('f1')!.existingItem!.id).to.equal('h1');
    });

    it('an update says what of the endpoint already here the file replaces, with both sides to show', () => {
        const mine = [endpoint('h1', 'Putaway', { method: 'POST', body: '{"qty":1,"note":"mine"}' }), endpoint('h2', 'Pick', { method: 'POST', body: '{ "a": 1 }' })];
        const theirs = pkg([endpoint('f1', 'Putaway', { method: 'POST', path: '/api/h1', body: '{\n  "qty": 2\n}' }), endpoint('f2', 'Pick', { method: 'POST', path: '/api/h2', body: '{"a":1}' })]);
        const { rows } = reviewImport(theirs, mine, [], {});
        expect(by(rows, 'f1').changes).to.deep.equal(['Body']);
        expect((by(rows, 'f1').was as { body: string }).body).to.equal('{\n  "qty": 1,\n  "note": "mine"\n}');
        expect((by(rows, 'f1').now as { body: string }).body).to.equal('{\n  "qty": 2\n}');
        // the same JSON spaced another way is not a change
        expect(by(rows, 'f2').changes).to.deep.equal([]);
    });

    it('a name typed on a row is kept, and the row is worked out again from it', () => {
        const { rows } = reviewImport(file, here, [], options, { names: { f2: 'Pick', f3: 'Decant returns' }, systems: { f1: 'tms' } }, lost);
        expect(rows.map(r => [r.id, r.status, r.name])).to.deep.equal([
            ['f1', 'Update', 'Putaway'], ['f2', 'Update', 'Pick'], ['f3', 'New', 'Decant returns'], ['f4', 'Left out', 'No address']]);
        expect(by(rows, 'f2').note).to.equal('Renamed here, from "Decant" · From its script: Qty, Item');
        // the user moved the updated endpoint to another System
        expect(by(rows, 'f1')).to.include({ systemId: 'tms' });
    });

    it('Skip leaves what is already here out of the import; Keep both numbers it', () => {
        const skipped = reviewImport(file, here, [], { ...options, existing: 'skip' }, {}, lost);
        expect(by(skipped.rows, 'f1')).to.include({ status: 'Skip', note: 'Already here' });
        expect(by(skipped.rows, 'f1').addTags).to.deep.equal([]);
        expect(skipped.items.has('f1')).to.equal(false);
        const both = reviewImport(file, here, [], { ...options, existing: 'both' }, {}, lost);
        expect(by(both.rows, 'f1')).to.include({ status: 'New', name: 'Putaway (2)', note: 'Kept beside the one already here', systemId: 'tms' });
    });

    it('with no System chosen a DBMN file\'s own System stays, by name; environments are listed too', () => {
        const staging = { ...createDefaultEnvironment('Staging'), id: 'e1', baseUrl: 'https://staging.example.com' };
        const own = pkg([endpoint('f1', 'Orders', { systemName: 'Their WMS' } as never)], [staging]);
        const { rows, items } = reviewImport(own, [], [{ ...staging, id: 'here' }], {});
        expect(by(rows, 'f1')).to.include({ systemName: 'Their WMS', status: 'New' });
        expect(by(rows, 'e1')).to.include({ kind: 'environment', status: 'Update', baseUrl: 'https://staging.example.com' });
        expect(items.get('e1')!.existingItem!.id).to.equal('here');
    });
});
