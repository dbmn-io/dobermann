// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/** What an AI did, in the user's words: names and counts, never a value; kept as long as the log. */
import * as assert from 'assert';
import { AppLog, localDay, type AppLogPersistence, type LogLine } from '../../../services/logging/app-log';
import { AssistantActivity, deedOf, deedsShown, type AssistantDeed, type CallOutcome, type DeedAbout } from '../../../services/assistant/assistant-activity';

const did = (tool: string, args: Record<string, unknown>, outcome: CallOutcome, about: DeedAbout = {}) => deedOf({ id: 'c', tool, args, key: 'k1' }, 'Claude', outcome, about, 1000);
const said = (deed: AssistantDeed) => `${deed.did} | ${deed.result} | ${deed.tone}`;
const ok = (result: unknown): CallOutcome => ({ ok: true, result });
const batch = { id: 'batch_1', name: 'Create carrier', isBatch: true };

function store(days: Record<string, LogLine[]> = {}): AppLogPersistence & { days_: Record<string, LogLine[]> } {
    return {
        days_: days,
        append: async lines => { for (const l of lines) (days[localDay(l.time)] ??= []).push(JSON.parse(JSON.stringify(l))); },
        days: async () => Object.keys(days).sort().reverse(),
        read: async day => days[day] ?? [],
        remove: async day => { delete days[day]; }
    };
}

describe('What an AI did', () => {
    it('is told by name and count', () => {
        assert.strictEqual(said(did('save_endpoint', { text: '// Name: X' }, ok({ endpoint: 'Create carrier', replaced: false }))), 'Added endpoint Create carrier | Done | ok');
        assert.strictEqual(said(did('run_batch', { endpoint: 'Create carrier' }, ok({ sent: true, run: 'batch_1', environment: 'Training', requests: 1 }), { run: batch })), 'Ran Create carrier on Training | Started, 1 request | ok');
        assert.strictEqual(said(did('run_batch', { endpoint: 'Create carrier' }, ok({ sent: false, rows_to_fix: 3 }))), 'Checked Create carrier on the Training Ground | 3 rows to correct, nothing sent | ok');
        assert.strictEqual(said(did('run_api', { endpoint: 'Get carrier' }, ok({ run: 'exec_1', status: 'failed', http_status: 422, problem: 'SECRET' }))), 'Ran Get carrier on the Training Ground | Failed, 422 | error');
        assert.strictEqual(said(did('results', {}, ok({ total: 5310, shown: 20, rows: [{ a: 'SECRET' }] }), { run: batch })), 'Read rows of Create carrier | 20 of 5,310 rows | ok');
    });

    it('a refusal says so in short, and is not a failure', () => {
        assert.strictEqual(said(did('run_batch', { endpoint: 'Create carrier', environment: 'UAT' }, { ok: false, refused: 'UAT isn\'t the Training Ground, so you can\'t run on it. Set the run up.' })),
            'Tried to run Create carrier on UAT | Refused: Training Ground only | refused');
        assert.strictEqual(said(did('save_endpoint', { text: '// Name: Create carrier\n// Method: POST' }, { ok: false, refused: 'Give it a path: "// Path: …".' })), 'Tried to save endpoint Create carrier | Refused: Give it a path: "// Path: …" | refused');
    });

    it('holds no value, row or answer, whatever the tool', () => {
        const args = { endpoint: 'E', name: 'N', values: { a: 'SECRET' }, csv: 'a\nSECRET', search: 'SECRET', fix: [{ value: 'SECRET' }], action: 'pause', how: 'errors_only', lesson: 1 };
        const result = { answer: 'SECRET', rows: ['SECRET'], problem: 'SECRET', first: [{ value: 'SECRET' }], first_request: 'SECRET', failures: ['SECRET'], text: 'SECRET', handed_in: 'SECRET', status: 'completed' };
        for (const tool of ['look', 'get_endpoint', 'save_environment', 'save_endpoint', 'save_view', 'run_api', 'run_batch', 'run_status', 'run_control', 'reprocess', 'results', 'request', 'puppy_school', 'new_one']) {
            for (const outcome of [ok(result), { ok: false, refused: 'Nothing was sent. qty — SECRET is not a number' }, { ok: false, fault: new Error('SECRET') }] as CallOutcome[]) {
                assert.doesNotMatch(JSON.stringify(did(tool, args, outcome, { run: batch })), /SECRET/, tool);
            }
        }
    });

    it('asking after a run again and again is one line: the run\'s, with its latest counts', () => {
        const status = (completed: number, failed: number, left: number) => did('run_status', { run: 'batch_1' }, ok({ requests: 50, completed, failed, still_to_go: left }), { run: batch });
        const started = did('run_batch', { endpoint: 'Create carrier' }, ok({ sent: true, requests: 50 }), { run: batch });
        assert.deepStrictEqual(deedsShown([started, status(10, 0, 40), status(48, 2, 0)]).map(said), ['Ran Create carrier on the Training Ground | 48 completed, 2 failed | error']);
        assert.deepStrictEqual(deedsShown([status(10, 0, 40), status(50, 0, 0)]).map(said), ['Checked on Create carrier | 50 completed | ok']);
        assert.strictEqual(started.result, 'Started, 50 requests', 'what is kept is not changed');
    });

    it('is kept over a restart, in Logs too, and goes with the log\'s days', async () => {
        const now = Date.parse('2026-12-29T10:00:00');
        const old = localDay(now - 20 * 86_400_000);
        const kept = store({ [old]: [{ seq: 1, time: 1, level: 'info', source: 'ai', message: 'x' }] });
        const log = new AppLog({ now: () => now });
        log.addSecret('hunter2-token');
        const activity = new AssistantActivity(log, kept, () => now);
        let told = 0;
        const stop = activity.subscribe(() => { told++; });
        await activity.add({ ...did('look', {}, ok({})), at: now });
        await activity.add({ ...did('get_endpoint', { endpoint: 'hunter2-token' }, ok({})), at: now + 1 });
        stop();
        assert.strictEqual(told, 2);
        assert.ok(log.recent().some(l => l.source === 'ai' && l.message === 'Claude: Looked at what is here. Done'));
        const again = await new AssistantActivity(log, kept, () => now).recent();
        assert.deepStrictEqual(again.map(d => d.tool), ['get_endpoint', 'look']);
        assert.doesNotMatch(JSON.stringify(kept.days_), /hunter2/);
        assert.ok(!(old in kept.days_), 'past the days the log keeps');
    });

    it('a fault is on the list as failed, and why is in Logs only', async () => {
        const log = new AppLog();
        const activity = new AssistantActivity(log, store());
        const fault = new Error('disk full');
        await activity.add(did('look', {}, { ok: false, fault }), fault);
        assert.strictEqual((await activity.recent())[0].result, 'Failed: Logs say why');
        assert.match(log.recent()[0].detail ?? '', /disk full/);
    });
});
