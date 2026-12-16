// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #64: the web app's `path.basename` (web/src/shell/node/path.ts) cut only at '/'. A run recorded by VS Code on
 * Windows stores its files' paths with '\', so the Console named each response by its whole path while the Requests
 * table named its row by the file's name: no row found its response (Response, Seconds and headers empty).
 *   npm run test:core
 */
import * as assert from 'assert';
import { fileName, folderOf } from '../../../services/workspace/file-name';

describe('A file\'s name from its path, written on any computer (#64)', () => {
    it('a Windows path: the name after the last backslash', () => {
        assert.strictEqual(fileName('C:\\Users\\me\\dbmn\\Prod\\Stock\\batch\\b\\transaction-001.response.json'), 'transaction-001.response.json');
    });

    it('a posix path, and a path with both', () => {
        assert.strictEqual(fileName('/ws/Prod/Stock/batch/b/transaction-001.response.json'), 'transaction-001.response.json');
        assert.strictEqual(fileName('C:\\Users\\me/dbmn\\transaction-002.response.json'), 'transaction-002.response.json');
    });

    it('a folder\'s trailing separator is not its name; a bare name is itself', () => {
        assert.strictEqual(fileName('/ws/batch/'), 'batch');
        assert.strictEqual(fileName('C:\\ws\\batch\\'), 'batch');
        assert.strictEqual(fileName('input.csv'), 'input.csv');
    });

    it('the folder a path is in, by either separator (the web app\'s path.dirname)', () => {
        assert.strictEqual(folderOf('C:\\Users\\me\\dbmn\\batch\\b\\transaction-009.json'), 'C:\\Users\\me\\dbmn\\batch\\b');
        assert.strictEqual(folderOf('/ws/batch/b/transaction-009.json'), '/ws/batch/b');
        assert.strictEqual(folderOf('/ws/batch/'), '/ws');
        assert.strictEqual(folderOf('/input.csv'), '/');
        assert.strictEqual(folderOf('input.csv'), '.');
    });
});
