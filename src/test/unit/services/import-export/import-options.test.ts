// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * What is set once for a whole import (dbmn-platform#482): tags added to every endpoint, the System
 * they go on, a file's folders as tags.
 */
import { expect } from 'chai';
import { addTags, withImportOptions } from '../../../../services/import-export/import-options';
import { createDefaultEndpoint } from '../../../../apiConfigManager';

describe('Import options', () => {
    const endpoint = { ...createDefaultEndpoint('Putaway', '/putaway'), folder: 'Inbound GTP', tags: ['Inbound'] };

    it('adds the tags to the ones the file gives, once each, as tags are written', () => {
        const next = withImportOptions(endpoint, { tags: ['From Sam', 'inbound', ' go-live '] });
        expect(next.tags).to.deep.equal(['inbound', 'from sam', 'go-live']);
        expect(next.folder).to.equal('Inbound GTP');
    });

    it('a folder becomes a tag and the endpoint has no folder', () => {
        const next = withImportOptions(endpoint, { foldersAsTags: true, tags: ['from sam'] });
        expect(next.tags).to.deep.equal(['inbound', 'inbound gtp', 'from sam']);
        expect(next).to.not.have.property('folder');
    });

    it('puts every endpoint on the System chosen, and one endpoint on its own', () => {
        const fromFile = { ...endpoint, systemName: 'Their WMS' };
        expect(withImportOptions(fromFile, { systemId: 'wms' }).systemId).to.equal('wms');
        expect(withImportOptions(fromFile, { systemId: 'wms' })).to.not.have.property('systemName');
        expect(withImportOptions(fromFile, { systemId: 'wms' }, 'tms').systemId).to.equal('tms');
        // none chosen: the file's own System stays, by name
        expect(withImportOptions(fromFile, {})).to.have.property('systemName', 'Their WMS');
    });

    it('addTags keeps the order first seen', () => {
        expect(addTags(['b', 'a'], ['A', 'c'], undefined, ['b', 'd'])).to.deep.equal(['b', 'a', 'c', 'd']);
    });
});
