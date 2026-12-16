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

    describe('the keys a rule reads, marked (#62)', () => {
        const body = { success: false, data: { FailedCount: 100, Items: [{ FailedCount: 1 }] }, messages: { Message: [{ Description: 'Not authorized' }] } };
        const text = JSON.stringify(body, null, 2);
        const named = (marks: Array<{ start: number; end: number }>) => marks.map(m => text.slice(m.start, m.end));
        const rules = [
            { when: '@data.FailedCount>0', reason: '@Description', flag: 'error', placeName: 'erp' },
            { when: '@success=false', flag: 'warning' }
        ];

        it('marks each key a rule reads, by the end of its path, and the key its reason reads', () => {
            const marks = KeyAt.marksFor(text, rules, '@data.FailedCount>0');
            expect(named(marks)).to.deep.equal(['"success"', '"FailedCount"', '"Description"']);
            expect(marks.map((m: { hit: boolean }) => m.hit)).to.deep.equal([false, true, true]);
            // (Items' FailedCount is data.Items.FailedCount: not the rule's data.FailedCount)
        });

        it('says on hover which rules, and whether one flagged this response', () => {
            const [mark] = KeyAt.marksFor(text, rules, '@data.FailedCount>0').filter((m: { start: number; end: number }) => text.slice(m.start, m.end) === '"FailedCount"');
            expect(KeyAt.markTitle(mark)).to.equal('Error rule on erp: @data.FailedCount>0\nIt flagged this response. Click to see the rules.');
        });

        it('nothing marked without rules, or in text that is not JSON', () => {
            expect(KeyAt.marksFor(text, [], null)).to.deep.equal([]);
            expect(KeyAt.marksFor('not json', rules, null)).to.deep.equal([]);
            expect(KeyAt.ruleFields('@data.FailedCount>0, @"Item Id"=A1 @success=false')).to.deep.equal([['data', 'failedcount'], ['item id'], ['success']]);
        });
    });
});
