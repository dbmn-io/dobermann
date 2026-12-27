// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The calls an AI assistant makes to this Dobermann. They wait on the user's DBMN account (its `assistant` function puts
 * them there); this takes each one, has it done (assistant-tools.ts) and hands the answer back. It listens only while the
 * account has a key for an assistant: with none, nothing is asked of the account.
 *
 * Realtime says when a call comes; a look every few seconds catches one it missed. Two windows on one account: a call
 * is taken once, by whichever is first.
 */
export interface AssistantCall { id: string; tool: string; args: Record<string, unknown> }
export type AssistantAnswer = { ok: true; result: unknown } | { ok: false; error: string };

export interface AssistantCalls {
    /** Ids of the calls nobody has taken. */
    waiting(): Promise<string[]>;
    /** This call, now ours; undefined when another window has it. */
    take(id: string): Promise<AssistantCall | undefined>;
    answer(id: string, answer: AssistantAnswer): Promise<void>;
    /** Told when a call comes. Returns how to stop. */
    listen(onCall: () => void): () => void;
}

export interface AssistantLinkPorts {
    calls: AssistantCalls;
    do(tool: string, args: Record<string, unknown>): Promise<unknown>;
    /** The assistant's first call after a quiet while: the user is told it is at work. */
    started(): void;
    /** Words of ours for the assistant (a refusal), or undefined for a fault it is only told of. */
    inWords(error: unknown): string | undefined;
    log(message: string, error?: unknown): void;
    everyMs?: number;
    now?(): number;
}

const QUIET_MS = 10 * 60_000;

export class AssistantLink {
    private stopListening: (() => void) | undefined;
    private timer: ReturnType<typeof setInterval> | undefined;
    private looking = false;
    private again = false;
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
                for (const id of await this.ports.calls.waiting()) {
                    if (!this.on) return;
                    const call = await this.ports.calls.take(id);
                    if (call) void this.answer(call);   // (several at once: a long run doesn't hold up a question)
                }
            } while (this.again && this.on);
        } catch (error) {
            this.ports.log('Could not look for an AI assistant\'s calls', error);
        } finally {
            this.looking = false;
        }
    }

    private async answer(call: AssistantCall): Promise<void> {
        const now = (this.ports.now ?? Date.now)();
        if (now - this.lastCall > QUIET_MS) this.ports.started();
        this.lastCall = now;
        let answer: AssistantAnswer;
        try {
            answer = { ok: true, result: await this.ports.do(call.tool, call.args) };
            this.ports.log(`An AI assistant: ${call.tool}`);
        } catch (error) {
            const words = this.ports.inWords(error);
            answer = { ok: false, error: words ?? 'Something went wrong in Dobermann. Its Logs say what.' };
            this.ports.log(`An AI assistant: ${call.tool} ${words ? `was refused: ${words}` : 'failed'}`, words ? undefined : error);
        }
        await this.ports.calls.answer(call.id, answer).catch(error => this.ports.log('Could not hand an answer to the AI assistant', error));
    }
}
