// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/** Taking an AI assistant's calls: once each, several at a time, and never while there is no key. */
import * as assert from 'assert';
import { AssistantLink, type AssistantAnswer, type AssistantCall } from '../../../services/assistant/assistant-link';

const settle = () => new Promise(resolve => setTimeout(resolve, 15));

function account(calls: AssistantCall[]) {
    const waiting = new Map(calls.map(c => [c.id, c]));
    const answers = new Map<string, AssistantAnswer>();
    const listeners = new Set<() => void>();
    return {
        answers, add: (c: AssistantCall) => { waiting.set(c.id, c); listeners.forEach(l => l()); }, asked: 0,
        calls() {
            const here = this;
            return {
                waiting: async () => { here.asked++; return [...waiting.keys()]; },
                take: async (id: string) => { const call = waiting.get(id); waiting.delete(id); return call; },
                answer: async (id: string, answer: AssistantAnswer) => { assert.ok(!answers.has(id), 'answered twice'); answers.set(id, answer); },
                listen: (on: () => void) => { listeners.add(on); return () => { listeners.delete(on); }; }
            };
        }
    };
}
const link = (of: ReturnType<typeof account>, act: (tool: string) => Promise<unknown>, started = () => undefined as void) => new AssistantLink({
    calls: of.calls(), do: act, started, inWords: e => (e instanceof RangeError ? e.message : undefined), log: () => undefined, everyMs: 60_000
});
const call = (id: string, tool = 'look'): AssistantCall => ({ id, tool, args: {} });

describe('An AI assistant\'s calls', () => {
    it('are done once each, with two windows open', async () => {
        const of = account([call('1'), call('2')]); let done = 0;
        const windows = [1, 2].map(() => link(of, async () => { done++; return 'x'; }));
        windows.forEach(w => w.start()); await settle(); windows.forEach(w => w.stop());
        assert.strictEqual(done, 2);
        assert.deepStrictEqual([...of.answers.values()], [{ ok: true, result: 'x' }, { ok: true, result: 'x' }]);
    });

    it('a slow one doesn\'t hold up the next', async () => {
        const of = account([call('slow', 'slow')]); let finish = () => undefined as void;
        const one = link(of, tool => (tool === 'slow' ? new Promise<void>(r => { finish = r; }) : Promise.resolve('quick')));
        one.start(); await settle(); of.add(call('next')); await settle();
        assert.deepStrictEqual([...of.answers.keys()], ['next']);
        finish(); await settle(); one.stop();
        assert.ok(of.answers.has('slow'));
    });

    it('a refusal is passed on in words; a fault only says there was one', async () => {
        const of = account([call('1', 'refuse'), call('2', 'fault')]);
        const one = link(of, async tool => { throw tool === 'refuse' ? new RangeError('Not there.') : new Error('token abc at /home/x'); });
        one.start(); await settle(); one.stop();
        assert.deepStrictEqual(of.answers.get('1'), { ok: false, error: 'Not there.' });
        assert.doesNotMatch(JSON.stringify(of.answers.get('2')), /abc|home/);
    });

    it('tells the user once that an assistant is at work', async () => {
        const of = account([call('1'), call('2')]); let told = 0;
        const one = link(of, async () => 1, () => { told++; });
        one.start(); await settle(); one.stop();
        assert.strictEqual(told, 1);
    });

    it('asks the account nothing until started, or once stopped', async () => {
        const of = account([]); const one = link(of, async () => 1);
        await settle(); assert.strictEqual(of.asked, 0);
        one.start(); await settle(); one.stop(); const then = of.asked;
        of.add(call('1')); await settle();
        assert.strictEqual(of.asked, then); assert.strictEqual(of.answers.size, 0);
    });
});
