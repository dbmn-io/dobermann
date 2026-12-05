// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { expect } from 'chai';
import { windowTitle } from '../../../../services/ui/window-title';

describe('windowTitle', () => {
    it('is the active environment on production', () => {
        expect(windowTitle('WMS Prod', 'production')).to.equal('WMS Prod');
    });
    it('is DBMN with no active environment, or a blank name', () => {
        expect(windowTitle(undefined, 'production')).to.equal('DBMN');
        expect(windowTitle('  ', 'production')).to.equal('DBMN');
    });
    it('marks a local or test stack', () => {
        expect(windowTitle('WMS Prod', 'local')).to.equal('WMS Prod (local)');
        expect(windowTitle(undefined, 'test')).to.equal('DBMN (test)');
    });
});
