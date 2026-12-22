// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * An append made while the web app writes a run's archive to the folder and reads it back is kept (appended-meanwhile.ts;
 * 2026-12-08: a run's response, arriving mid-write, was lost and the run showed Completed with nothing in it).
 *   npm run test:core
 */
import * as assert from 'assert';
import { appendedSince, withAppended } from '../../../services/workspace/appended-meanwhile';

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array) => new TextDecoder().decode(b);

describe('A run archive\'s appends while it is written to the folder and read back', () => {
    it('the response appended mid-write is kept, after the folder\'s copy', () => {
        const written = bytes('request|log1|').length;
        const mine = bytes('request|log1|RESPONSE|log5|');
        const readBack = bytes('OLD-RECORDS|request|log1|');
        assert.strictEqual(text(withAppended(readBack, appendedSince(mine, written))), 'OLD-RECORDS|request|log1|RESPONSE|log5|');
    });

    it('nothing appended: the folder\'s copy as it is', () => {
        const readBack = bytes('OLD-RECORDS|request|');
        assert.strictEqual(appendedSince(bytes('request|'), bytes('request|').length), undefined);
        assert.strictEqual(withAppended(readBack, undefined), readBack);
        assert.strictEqual(appendedSince(undefined, 0), undefined, 'a file gone from memory');
    });
});
