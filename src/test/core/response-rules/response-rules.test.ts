// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { expect } from 'chai';
import { describe, it } from 'mocha';
import {
    checkResponse, effectiveResponseRules, readResponseRules, reasonFor, responseMatches, valuesAtPath,
    type ResponseRule
} from '../../../services/response-rules/response-rules';

/** #62: a 200 whose body says it failed. */
const failed = {
    success: false,
    header: null,
    data: { TotalCount: 10, FailedCount: 1, SuccessCount: 9, FailedRecords: [{ Id: 'A-100' }] },
    errors: [],
    exceptions: [{ messageKey: 'ValidationException', message: 'Validation error for one or more entities' }],
    messages: { Message: [{ Type: 'ERROR', Description: 'Not authorized to update this record' }], Size: 1 },
    statusCode: 'OK'
};
const fine = {
    success: true,
    header: null,
    data: { TotalCount: 100, FailedCount: 0, SuccessCount: 100, FailedRecords: [] },
    errors: [],
    exceptions: [],
    messages: { Message: [], Size: 0 },
    statusCode: 'OK'
};
const rule = (when: string, more: Partial<ResponseRule> = {}): ResponseRule => ({ id: more.id || when, when, flag: 'error', enabled: true, ...more });

describe('Response rules (#62)', () => {
    describe('a rule is read as a search', () => {
        it('a number in nested data', () => {
            expect(responseMatches('@data.FailedCount>0', failed)).to.equal(true);
            expect(responseMatches('@data.FailedCount>0', fine)).to.equal(false);
        });

        it('a comma is or', () => {
            expect(responseMatches('@data.FailedCount>5, @success=false', failed)).to.equal(true);
            expect(responseMatches('@data.FailedCount>5, @success=false', fine)).to.equal(false);
        });

        it('a space is and', () => {
            expect(responseMatches('@success=false @statusCode=OK', failed)).to.equal(true);
            expect(responseMatches('@success=false @statusCode=NOPE', failed)).to.equal(false);
        });

        it('a list matches when any item does', () => {
            expect(responseMatches('@messages.Message.Type=ERROR', failed)).to.equal(true);
            expect(responseMatches('@messages.Message.Type=ERROR', fine)).to.equal(false);
        });

        it('an empty list is blank, a list with something in it is not', () => {
            expect(responseMatches('@exceptions!=blank', failed)).to.equal(true);
            expect(responseMatches('@exceptions!=blank', fine)).to.equal(false);
        });

        it('a field the response does not have matches nothing', () => {
            expect(responseMatches('@nowhere>0', failed)).to.equal(false);
            expect(responseMatches('@data.Nowhere=1', failed)).to.equal(false);
        });

        it('a word or a phrase is found anywhere in the response, as in search', () => {
            expect(responseMatches('"not authorized"', failed)).to.equal(true);
            expect(responseMatches('"not authorized"', fine)).to.equal(false);
        });

        it('a list response matches when any item does', () => {
            expect(responseMatches('@status=failed', [{ status: 'ok' }, { status: 'failed' }])).to.equal(true);
            expect(responseMatches('@status=failed', [{ status: 'ok' }])).to.equal(false);
        });

        it('a response that is JSON text is read as JSON; other text by its words', () => {
            expect(responseMatches('@data.FailedCount>0', JSON.stringify(failed))).to.equal(true);
            expect(responseMatches('"gateway timeout"', '<html><body>Gateway Timeout</body></html>')).to.equal(true);
        });

        it('an empty response, or an empty rule, matches nothing', () => {
            expect(responseMatches('@success=false', '')).to.equal(false);
            expect(responseMatches('@success=false', undefined)).to.equal(false);
            expect(responseMatches('   ', failed)).to.equal(false);
        });
    });

    describe('the reason', () => {
        it('is the value at the reason path, through lists', () => {
            expect(valuesAtPath(failed, '@messages.Message.Description')).to.deep.equal(['Not authorized to update this record']);
            expect(reasonFor(rule('@success=false', { reason: '@messages.Message.Description' }), failed)).to.equal('Not authorized to update this record');
        });

        it('joins several values once each', () => {
            const body = { messages: [{ text: 'a' }, { text: 'b' }, { text: 'a' }] };
            expect(reasonFor(rule('@messages!=blank', { reason: '@messages.text' }), body)).to.equal('a; b');
        });

        it('reads the path in any case', () => {
            expect(valuesAtPath(failed, 'MESSAGES.message.description')).to.deep.equal(['Not authorized to update this record']);
        });

        it('says the rule when the path finds nothing', () => {
            expect(reasonFor(rule('@success=false', { reason: '@nothing.here' }), failed)).to.equal('Matched the rule @success=false');
            // Found by its name, at any depth (James, 2026-12-16: "use argot to find it")
            expect(reasonFor(rule('@success=false', { reason: '@Description' }), failed)).to.equal('Not authorized to update this record');
            expect(reasonFor(rule('@success=false', { reason: '@Message.Description' }), failed)).to.equal('Not authorized to update this record');
            expect(reasonFor(rule('@success=false'), failed)).to.equal('Matched the rule @success=false');
        });
    });

    describe('checking a response', () => {
        it('nothing matched: no verdict', () => {
            const rules = effectiveResponseRules(undefined, [rule('@data.FailedCount>0')]);
            expect(checkResponse(fine, rules)).to.equal(undefined);
        });

        it('an error wins over a warning, whichever comes first', () => {
            const rules = effectiveResponseRules(
                [rule('@statusCode=OK', { id: 'w', flag: 'warning' })],
                [rule('@data.FailedCount>0', { id: 'e', reason: '@exceptions.message' })]
            );
            const verdict = checkResponse(failed, rules);
            expect(verdict?.flag).to.equal('error');
            expect(verdict?.rule.id).to.equal('e');
            expect(verdict?.source).to.equal('system');
            expect(verdict?.reason).to.equal('Validation error for one or more entities');
        });

        it('a warning when only a warning matches', () => {
            const verdict = checkResponse(failed, effectiveResponseRules(undefined, [rule('@statusCode=OK', { flag: 'warning' })]));
            expect(verdict?.flag).to.equal('warning');
        });
    });

    describe('which rules an endpoint is checked against', () => {
        it('its own, then its System\'s, then DBMN\'s', () => {
            const rules = effectiveResponseRules([rule('a')], [rule('b')], [rule('c')]);
            expect(rules.map(r => [r.rule.id, r.source])).to.deep.equal([['a', 'endpoint'], ['b', 'system'], ['c', 'dbmn']]);
            expect(rules[2].rule.fromDbmn).to.equal(true);
        });

        it('a rule that is off is not checked', () => {
            expect(effectiveResponseRules([rule('a', { enabled: false })], [rule('b')]).map(r => r.rule.id)).to.deep.equal(['b']);
        });

        it('an endpoint rule overrides its System\'s, and a System rule overrides DBMN\'s', () => {
            const rules = effectiveResponseRules(
                [rule('mine', { overrides: 'sys' })],
                [rule('sys'), rule('sys2', { overrides: 'dbmn' })],
                [rule('dbmn')]
            );
            expect(rules.map(r => r.rule.id)).to.deep.equal(['mine', 'sys2']);
        });

        it('an override that is off still takes out the rule it overrides', () => {
            expect(effectiveResponseRules([rule('mine', { overrides: 'sys', enabled: false })], [rule('sys')])).to.deep.equal([]);
        });
    });

    describe('stored rules', () => {
        it('keeps the ones that parse, with defaults, and drops the rest', () => {
            const read = readResponseRules([
                { id: 'a', when: '@success=false' },
                { id: 'b', when: '' },
                { when: '@x=1' },
                'nonsense'
            ]);
            expect(read).to.deep.equal([{ id: 'a', when: '@success=false', flag: 'error', enabled: true }]);
            expect(readResponseRules(undefined)).to.deep.equal([]);
        });
    });
});
