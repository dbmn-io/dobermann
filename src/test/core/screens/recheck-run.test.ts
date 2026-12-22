// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #62: checking a run already made against the rules as they are now (screens/console/recheck-run.ts):
 * only what a rule decides changes, nothing is sent, and the person is told what changed.
 */
import { expect } from 'chai';
import { recheckRun, recheckWords, type RecheckRequest } from '../../../screens/console/recheck-run';
import type { ResponseRule, ScopedResponseRule } from '../../../services/response-rules/response-rules';

const failed: ResponseRule = { id: 'r-failed', when: '@data.FailedCount>0', flag: 'error', enabled: true, reason: '@messages.Description' };
const warn: ResponseRule = { id: 'r-warn', when: '@success=false', flag: 'warning', enabled: true };
const scoped = (...rules: ResponseRule[]): ScopedResponseRule[] => rules.map(rule => ({ rule, source: 'system' as const }));

const bodies: Record<string, unknown> = {
    'bad.json': { success: false, data: { FailedCount: 3 }, messages: [{ Description: 'Not authorized' }] },
    'soft.json': { success: false, data: { FailedCount: 0 } },
    'ok.json': { success: true, data: { FailedCount: 0 } }
};

function run(requests: RecheckRequest[], rules: ScopedResponseRule[]) {
    const updates: Array<{ id: string; updates: Record<string, unknown> }> = [];
    return {
        updates,
        go: () => recheckRun({
            requests,
            rulesFor: async () => rules,
            body: file => bodies[file],
            update: async (id, u) => { updates.push({ id, updates: u }); }
        })
    };
}

describe('Checking a run against its rules now (#62)', () => {
    it('a Completed response a rule finds becomes an Error, with the rule and the reason', async () => {
        const r = run([{ id: 'a', status: 'completed', responseFile: 'bad.json' }, { id: 'b', status: 'completed', responseFile: 'ok.json' }], scoped(failed));
        const outcome = await r.go();
        expect(outcome).to.deep.equal({ checked: 2, errors: 1, warnings: 0, cleared: 0 });
        expect(r.updates).to.deep.equal([{ id: 'a', updates: {
            status: 'error', testStatus: 'failed', errorMessage: 'Not authorized',
            testResults: { rule: { id: 'r-failed', when: '@data.FailedCount>0', flag: 'error', savedOn: 'system' } }
        } }]);
        expect(recheckWords(outcome)).to.equal('Checked 2 responses against the rules: 1 now an Error.');
    });

    it('a request a rule flagged that no rule finds now is Completed again; one flagged the same way is left alone', async () => {
        const flaggedBy = (rule: ResponseRule) => ({ rule: { id: rule.id, flag: rule.flag } });
        const r = run([
            { id: 'gone', status: 'error', responseFile: 'ok.json', testResults: flaggedBy(failed) },
            { id: 'same', status: 'error', responseFile: 'bad.json', testResults: flaggedBy(failed) },
            { id: 'now-warn', status: 'error', responseFile: 'soft.json', testResults: flaggedBy(failed) }
        ], scoped(failed, warn));
        const outcome = await r.go();
        expect(outcome).to.deep.equal({ checked: 3, errors: 0, warnings: 1, cleared: 1 });
        expect(r.updates.map(u => [u.id, u.updates.status])).to.deep.equal([['gone', 'completed'], ['now-warn', 'error']]);
        expect(r.updates[0].updates).to.include({ testStatus: 'no-tests' });
        expect(r.updates[0].updates).to.have.property('errorMessage', undefined);
        expect(r.updates[0].updates).to.have.property('testResults', undefined);
        expect(recheckWords(outcome)).to.equal('Checked 3 responses against the rules: 1 now a Warning, 1 Completed again.');
    });

    it('an HTTP error, a cancelled or pending request, and an unreadable response are left as they are', async () => {
        const r = run([
            { id: 'http', status: 'error', responseFile: 'bad.json' },
            { id: 'cut', status: 'cancelled', responseFile: 'bad.json' },
            { id: 'wait', status: 'pending' },
            { id: 'lost', status: 'completed', responseFile: 'missing.json' }
        ], scoped(failed));
        const outcome = await r.go();
        expect(outcome).to.deep.equal({ checked: 0, errors: 0, warnings: 0, cleared: 0 });
        expect(r.updates).to.deep.equal([]);
        expect(recheckWords(outcome)).to.equal('This run has no answered responses to check.');
    });

    it('no rules: a run with nothing flagged stays as it is', async () => {
        const r = run([{ id: 'a', status: 'completed', responseFile: 'bad.json' }], []);
        expect(recheckWords(await r.go())).to.equal('Checked 1 response against the rules: nothing changed.');
    });
});
