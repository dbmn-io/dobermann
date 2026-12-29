// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The calls an AI assistant makes to this Dobermann. They wait on the user's DBMN account (its `assistant` function puts
 * them there); this takes each one, has it done (assistant-tools.ts) and hands the answer back. It listens only while the
 * account has a key for an assistant: with none, nothing is asked of the account.
 *
 * Realtime says when a call comes; a look every few seconds catches one it missed.
 *
 * Several Dobermanns open on one account (VS Code, a browser tab, the desktop app): each call is taken once. The one
 * the assistant is working in takes the next at once and the others hold back, so a job stays in one place; a call
 * about a run goes to where that run is, for its rows are only there.
 */
import type { CallOutcome } from './assistant-activity';

/** `key`: which of the user's keys it came with. */
export interface AssistantCall { id: string; tool: string; args: Record<string, unknown>; key?: string }
export type AssistantAnswer = { ok: true; result: unknown } | { ok: false; error: string };

export interface AssistantCalls {
    /** The calls nobody has taken. */
    waiting(): Promise<AssistantCall[]>;
    /** This call, now ours; undefined when another window has it. */
    take(id: string): Promise<AssistantCall | undefined>;
    answer(id: string, answer: AssistantAnswer): Promise<void>;
    /** Told when a call comes. Returns how to stop. */
    listen(onCall: () => void): () => void;
}

export interface AssistantLinkPorts {
    calls: AssistantCalls;
    do(tool: string, args: Record<string, unknown>): Promise<unknown>;
    /** Is this run in this app? */
    hasRun(id: string): Promise<boolean>;
    /** The assistant's first call after a quiet while: the user is told it is at work. */
    started(): void;
    /** Words of ours for the assistant (a refusal), or undefined for a fault it is only told of. */
    inWords(error: unknown): string | undefined;
    /** A call is done, refused or failed (assistant-activity.ts keeps it). */
    acted?(call: AssistantCall, outcome: CallOutcome, at: number): void;
    log(message: string, error?: unknown): void;
    everyMs?: number;
    /** How long to hold back: from a call another window may be on, and from one about a run that isn't here. */
    holdBackMs?: { other: number; run: number };
    now?(): number;
}

const QUIET_MS = 10 * 60_000;

export class AssistantLink {
    private stopListening: (() => void) | undefined;
    private timer: ReturnType<typeof setInterval> | undefined;
    private looking = false;
    private again = false;
    /** Calls seen here and not yet taken by anybody */
    private readonly seen = new Set<string>();
    /** The assistant is working in this window: until another window takes a call. */
    private here = false;
    private lastCall = -Infinity;

    constructor(private readonly ports: AssistantLinkPorts) {}

    get on(): boolean { return this.timer !== undefined; }

    start(): void {
        if (this.on) return;
        this.timer = setInterval(() => { void this.look(); }, this.ports.everyMs ?? 8000);
        this.stopListening = this.ports.calls.listen(() => { void this.look(); });
        void this.look();
    }

    stop(): void {
        clearInterval(this.timer);
        this.timer = undefined;
        this.stopListening?.();
        this.stopListening = undefined;
    }

    private async look(): Promise<void> {
        if (this.looking) { this.again = true; return; }
        this.looking = true;
        try {
            do {
                this.again = false;
                // (several at once: a long run doesn't hold up a question)
                for (const call of await this.ports.calls.waiting()) if (!this.seen.has(call.id)) void this.consider(call);
            } while (this.again && this.on);
        } catch (error) {
            this.ports.log('Could not look for an AI assistant\'s calls', error);
        } finally {
            this.looking = false;
        }
    }

    private async consider(waiting: AssistantCall): Promise<void> {
        this.seen.add(waiting.id);
        try {
            const holdBack = this.ports.holdBackMs ?? { other: 1500, run: 4000 };
            const run = waiting.args?.run ?? waiting.args?.from_run;
            const ms = typeof run === 'string' && run ? (await this.ports.hasRun(run) ? 0 : holdBack.run) : this.here ? 0 : holdBack.other;
            if (ms) await new Promise(resolve => setTimeout(resolve, ms));
            if (!this.on) return;
            const call = await this.ports.calls.take(waiting.id);
            this.here = !!call;
            if (call) await this.answer(call);
        } catch (error) {
            this.ports.log('Could not take an AI assistant\'s call', error);
        } finally {
            this.seen.delete(waiting.id);
        }
    }

    private async answer(call: AssistantCall): Promise<void> {
        const now = (this.ports.now ?? Date.now)();
        if (now - this.lastCall > QUIET_MS) this.ports.started();
        this.lastCall = now;
        let answer: AssistantAnswer;
        let outcome: CallOutcome;
        try {
            answer = outcome = { ok: true, result: await this.ports.do(call.tool, call.args) };
        } catch (error) {
            const words = this.ports.inWords(error);
            answer = { ok: false, error: words ?? 'Something went wrong in Dobermann. Its Logs say what.' };
            outcome = { ok: false, ...(words ? { refused: words } : { fault: error }) };
        }
        this.ports.acted?.(call, outcome, (this.ports.now ?? Date.now)());
        await this.ports.calls.answer(call.id, answer).catch(error => this.ports.log('Could not hand an answer to the AI assistant', error));
    }
}
