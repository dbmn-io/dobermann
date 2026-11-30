// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * One meaning of blank (dobermann#30): the formula's `if:blank` takes the same hidden characters as the
 * table's ¶ marks and the search's `blank` reads (HIDDEN_CHARACTER in src/webviews/shared/search-matcher.js,
 * which dbmn-table.js uses since the search-words merge), so `blank` and ¶ always agree.
 *   npm run test:core
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { HIDDEN_CHARACTERS } from '../../../services/formula';

describe('Formula: blank and the table\'s hidden characters', () => {
    it('HIDDEN_CHARACTERS is exactly what the search and dbmn-table.js mark with ¶', () => {
        const source = fs.readFileSync(path.join(__dirname, '../../../../src/webviews/shared/search-matcher.js'), 'utf8');
        const m = /var HIDDEN_CHARACTER = \/(.+)\/;/.exec(source);
        assert.ok(m, 'HIDDEN_CHARACTER not found in search-matcher.js');
        const special = new RegExp(m[1]);
        const differ: string[] = [];
        for (let c = 0; c <= 0xffff; c++) {
            const ch = String.fromCharCode(c);
            if (special.test(ch) !== HIDDEN_CHARACTERS.includes(ch)) differ.push(c.toString(16));
        }
        assert.deepStrictEqual(differ, []);
    });
});
