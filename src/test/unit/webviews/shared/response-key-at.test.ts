// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #62: the key right-clicked in a response, and the rule's first line for it — src/webviews/shared/response-key-at.js.
 */
import { expect } from 'chai';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const KeyAt = require('../../../../webviews/shared/response-key-at');

const body = {
    success: true,
    data: { TotalCount: 10, FailedCount: 1, FailedRecords: [{ ItemId: 'A1', Message: 'Item A1 is locked' }] },
    messages: [{ Type: 'INFO', Text: 'ok' }, { Type: 'WARN', Text: 'Description cut' }],
    note: null,
    'Error Code': 'E 12'
};
const text = JSON.stringify(body, null, 2);
/** The place of the n-th (from 0) `find` in the text, plus `plus`. */
const at = (find: string, plus = 1, n = 0) => {
    let i = -1;
    for (let k = 0; k <= n; k++) i = text.indexOf(find, i + 1);
    return i + plus;
};

describe('Response key at a place (#62)', () => {
    it('a key, or its value: its path and value', () => {
        expect(KeyAt.keyAt(text, at('"FailedCount"'))).to.deep.equal({ path: ['data', 'FailedCount'], name: 'FailedCount', value: 1 });
        expect(KeyAt.keyAt(text, at('"FailedCount": 1', 15)), 'on the value').to.deep.include({ name: 'FailedCount', value: 1 });
        expect(KeyAt.keyAt(text, at('"success"'))).to.deep.include({ path: ['success'], value: true });
    });

    it('inside a list: the path leaves out the place, the value is that item\'s', () => {
        expect(KeyAt.keyAt(text, at('"Type"', 1, 1))).to.deep.equal({ path: ['messages', 'Type'], name: 'Type', value: 'WARN' });
        expect(KeyAt.keyAt(text, at('"ItemId"'))).to.deep.include({ path: ['data', 'FailedRecords', 'ItemId'], value: 'A1' });
    });

    it('a list\'s or an object\'s key: the whole of it', () => {
        expect(KeyAt.keyAt(text, at('"FailedRecords"')).value).to.deep.equal(body.data.FailedRecords);
        expect(KeyAt.keyAt(text, at('"data"')).path).to.deep.equal(['data']);
    });

    it('nothing to find: not JSON, a bracket, or a top-level list item', () => {
        expect(KeyAt.keyAt('not json', 2)).to.equal(null);
        expect(KeyAt.keyAt(text, 0), 'the opening brace').to.equal(null);
        expect(KeyAt.keyAt('[1, 2]', 1)).to.equal(null);
    });

    it('where the reason most likely is: the first message-like key that holds text, into lists', () => {
        expect(KeyAt.reasonPath(body)).to.equal('@data.FailedRecords.Message');
        expect(KeyAt.reasonPath({ success: false, errors: [] , messages: { Message: [{ Description: 'Not authorized' }] } })).to.equal('@messages.Message.Description');
        expect(KeyAt.reasonPath({ ok: false, count: 1 })).to.equal(null);
    });

    it('the rule\'s first line, from what the key holds', () => {
        expect(KeyAt.ruleLine(['data', 'FailedCount'], 1)).to.equal('@data.FailedCount>0');
        expect(KeyAt.ruleLine(['success'], false)).to.equal('@success=false');
        expect(KeyAt.ruleLine(['data', 'FailedRecords'], [{ ItemId: 'A1' }])).to.equal('@data.FailedRecords!=blank');
        expect(KeyAt.ruleLine(['note'], null)).to.equal('@note=blank');
        expect(KeyAt.ruleLine(['messages', 'Type'], 'WARN')).to.equal('@messages.Type="WARN"');
        expect(KeyAt.ruleLine(['Error Code'], 'E 12')).to.equal('@"Error Code"="E 12"');
    });
});
