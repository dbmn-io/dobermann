// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { readBundledChangelog } from '../../../../services/release-notes/bundled-changelog';

describe('readBundledChangelog', () => {
    let dir: string;
    beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbmn-changelog-')); });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

    it('reads CHANGELOG.md, as the repo holds it', () => {
        fs.writeFileSync(path.join(dir, 'CHANGELOG.md'), 'upper');
        assert.strictEqual(readBundledChangelog(dir), 'upper');
    });

    it('reads changelog.md, as a packaged extension holds it', () => {
        fs.writeFileSync(path.join(dir, 'changelog.md'), 'lower');
        assert.strictEqual(readBundledChangelog(dir), 'lower');
    });

    it('gives null when the folder holds neither', () => {
        assert.strictEqual(readBundledChangelog(dir), null);
    });
});
