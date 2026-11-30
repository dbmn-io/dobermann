// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * One meaning of blank (dobermann#30): the formula's `if:blank` takes the same hidden characters as the
 * table's ¶ marks (SPECIAL_ONE in src/webviews/shared/dbmn-table.js), so `blank` and ¶ always agree.
 *   npm run test:core
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { HIDDEN_CHARACTERS } from '../../../services/formula';

describe('Formula: blank and the table\'s hidden characters', () => {
    it('HIDDEN_CHARACTERS is exactly what dbmn-table.js marks with ¶', () => {
        const source = fs.readFileSync(path.join(__dirname, '../../../../src/webviews/shared/dbmn-table.js'), 'utf8');
        const m = /const SPECIAL_ONE = \/(.+)\/;/.exec(source);
        assert.ok(m, 'SPECIAL_ONE not found in dbmn-table.js');
        const special = new RegExp(m[1]);
        const differ: string[] = [];
        for (let c = 0; c <= 0xffff; c++) {
            const ch = String.fromCharCode(c);
            if (special.test(ch) !== HIDDEN_CHARACTERS.includes(ch)) differ.push(c.toString(16));
        }
        assert.deepStrictEqual(differ, []);
    });
});
