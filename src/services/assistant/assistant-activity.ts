// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * What an AI has done in this Dobermann, in the user's words, for the AI page and Logs (James, 2026-12-29: "see what's
 * actually happening"). What was done and how it went, by name and count: never a row, a value or an answer.
 *
 * Kept on this computer only, a file per day as the log's are (AppLogDayFiles) and for as many days as the log keeps,
 * in a folder of its own: the page's list never has to read through the whole log. Each is a line in Logs too
 * (`@source=ai`).
 */
import { localDay, type AppLog, type AppLogPersistence, type LogLine } from '../logging/app-log';
import type { AssistantCall } from './assistant-link';

export type CallOutcome = { ok: true; result: unknown } | { ok: false; refused?: string; fault?: unknown };

/** One thing an AI did, a line of the page's list. */
export interface AssistantDeed {
    /** Milliseconds since 1970. */
    at: number;
    /** The AI, by the name its key was given, and that key. */
    who: string;
    key?: string;
    tool: string;
    did: string;
    result: string;
    /** `error`: something failed. A refusal is `refused`: nothing went wrong. */
    tone: 'ok' | 'refused' | 'error';
    /** What a click opens. */
    run?: { id: string; isBatch: boolean };
    endpointId?: string;
}

/** What the call is about, as this app knows it. */
export interface DeedAbout {
    run?: { id: string; name?: string; environment?: string; isBatch: boolean };
    endpoint?: { id: string; name: string };
}

const MOST = 200;
const DAY_MS = 86_400_000;
const FAILED = /^(failed|error|errored|timeout)$/i;

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {});
const text = (value: unknown, most = 80): string => {
    const words = typeof value === 'string' || typeof value === 'number' ? String(value).replace(/\s+/g, ' ').trim() : '';
    return words.length > most ? `${words.slice(0, most - 1)}…` : words;
};
const count = (value: unknown, one: string, many = `${one}s`) => `${Number(value).toLocaleString('en-US')} ${Number(value) === 1 ? one : many}`;

/** A run's counts (AssistantTools' report), in a few words. */
function howItWent(report: Record<string, unknown>): Pick<AssistantDeed, 'result' | 'tone'> {
    if (report.requests === undefined) {
        const failed = FAILED.test(String(report.status)) || Number(report.http_status) >= 400;
        return { result: `${failed ? 'Failed' : text(report.status) === 'completed' ? 'Completed' : text(report.status) || 'Sent'}${report.http_status ? `, ${text(report.http_status)}` : ''}`, tone: failed ? 'error' : 'ok' };
    }
    const failed = Number(report.failed ?? 0);
    const left = Number(report.still_to_go ?? 0);
    const parts = [`${Number(report.completed ?? 0).toLocaleString('en-US')} completed`, ...(failed ? [`${failed.toLocaleString('en-US')} failed`] : []), ...(left ? [`${left.toLocaleString('en-US')} to go`] : [])];
    return { result: parts.join(', '), tone: failed ? 'error' : 'ok' };
}

/** A refusal is written for the AI: the user gets why, short, and no value out of a cell. */
function whyRefused(words: string): string {
    if (/isn't the Training Ground|is on another System/.test(words)) return 'Refused: Training Ground only';
    if (/^Nothing was sent/.test(words)) return 'Refused: values to correct first';
    return `Refused: ${text(/^.*?[.?!](?=\s|$)/.exec(words)?.[0] ?? words, 120).replace(/\.$/, '')}`;
}

/** A call in the user's words. */
export function deedOf(call: AssistantCall, who: string, outcome: CallOutcome, about: DeedAbout, at: number): AssistantDeed {
    const { tool } = call;
    const args = record(call.args);
    const result = outcome.ok ? record(outcome.result) : {};
    const endpoint = text(result.endpoint) || about.endpoint?.name || text(args.endpoint) || 'an endpoint';
    const run = about.run?.name || 'a run';
    const on = text(result.environment) || about.run?.environment || text(args.environment) || 'the Training Ground';
    const sharedName = text(/^\s*\/\/\s*Name:\s*(.+)$/im.exec(typeof args.text === 'string' ? args.text : '')?.[1]) || 'an endpoint';

    // [what it did, what it tried to do]
    const said = ((): [string, string] => {
        switch (tool) {
            case 'look': return ['Looked at what is here', 'Tried to look at what is here'];
            case 'get_endpoint': return [`Read endpoint ${endpoint}`, `Tried to read endpoint ${endpoint}`];
            case 'save_environment': return [`${result.was_there ? 'Set the threads of' : 'Added'} environment ${text(result.environment) || text(args.name)}`, `Tried to add environment ${text(args.name)}`];
            case 'save_endpoint': return [`${result.replaced ? 'Changed' : 'Added'} endpoint ${endpoint}`, `Tried to save endpoint ${sharedName}`];
            case 'save_view': return [`Saved View ${text(args.name)} on ${endpoint}`, `Tried to save View ${text(args.name)} on ${endpoint}`];
            case 'run_api': return [`Ran ${endpoint} on ${on}`, `Tried to run ${endpoint} on ${on}`];
            case 'run_batch': return [`${result.sent === false ? 'Checked' : 'Ran'} ${endpoint} on ${on}`, `Tried to run ${endpoint} on ${on}`];
            case 'run_status': return [`Checked on ${run}`, 'Tried to check on a run'];
            case 'run_control': {
                const [done, todo] = { pause: ['Paused', 'pause'], resume: ['Resumed', 'resume'], cancel: ['Cancelled', 'cancel'] }[String(args.action)] ?? ['Controlled', 'control'];
                return [`${done} ${run}`, `Tried to ${todo} ${run}`];
            }
            case 'reprocess': return args.how === 'split_arrays' ? [`Split the failed requests of ${run}`, `Tried to split the failed requests of ${run}`] : [`Reprocessed the errors of ${run}`, `Tried to reprocess the errors of ${run}`];
            case 'results': return [`Read rows of ${run}`, `Tried to read rows of ${run}`];
            case 'request': return [`Read a request of ${run}`, `Tried to read a request of ${run}`];
            case 'puppy_school': return args.action === 'progress' ? ['Checked Puppy School progress', 'Tried to check Puppy School progress'] : [`Checked Puppy School lesson ${text(args.lesson)}`, `Tried to check Puppy School lesson ${text(args.lesson)}`];
            default: return [`Asked for ${text(tool, 40)}`, `Asked for ${text(tool, 40)}`];
        }
    })();

    const went = ((): Pick<AssistantDeed, 'result' | 'tone'> => {
        if (!outcome.ok) return outcome.refused !== undefined ? { result: whyRefused(outcome.refused), tone: 'refused' } : { result: 'Failed: Logs say why', tone: 'error' };
        switch (tool) {
            case 'run_api': case 'run_status': case 'run_control': case 'reprocess': return howItWent(result);
            case 'run_batch':
                if (result.rows_to_fix !== undefined) return { result: `${count(result.rows_to_fix, 'row')} to correct, nothing sent`, tone: 'ok' };
                return { result: result.sent === false ? `Ready: ${count(result.requests, 'request')}, nothing sent` : `Started, ${count(result.requests, 'request')}`, tone: 'ok' };
            case 'results': return { result: `${Number(result.shown ?? 0).toLocaleString('en-US')} of ${count(result.total ?? 0, 'row')}`, tone: 'ok' };
            case 'puppy_school': return { result: args.action === 'progress' ? 'Done' : result.passed ? 'Passed' : 'Not passed yet', tone: 'ok' };
            default: return { result: 'Done', tone: 'ok' };
        }
    })();

    return {
        at, who, ...(call.key ? { key: call.key } : {}), tool, did: outcome.ok ? said[0] : said[1], ...went,
        ...(about.run ? { run: { id: about.run.id, isBatch: about.run.isBatch } } : about.endpoint ? { endpointId: about.endpoint.id } : {})
    };
}

/**
 * The list as shown, newest first: an AI asks after its run again and again, so that is told on the line that started
 * the run (its latest counts), or once for a run it didn't start.
 */
export function deedsShown(oldestFirst: readonly AssistantDeed[]): AssistantDeed[] {
    const shown: AssistantDeed[] = [];
    const lineOf = new Map<string, AssistantDeed>();
    for (const deed of oldestFirst) {
        const id = deed.run?.id;
        const line = id ? lineOf.get(id) : undefined;
        if (deed.tool === 'run_status' && line && deed.tone !== 'refused') {
            line.result = deed.result;
            line.tone = deed.tone;
            continue;
        }
        const copy = { ...deed };
        shown.push(copy);
        if (id && ['run_batch', 'run_api', 'run_control', 'reprocess', 'run_status'].includes(deed.tool) && deed.tone !== 'refused') lineOf.set(id, copy);
    }
    return shown.reverse().slice(0, MOST);
}

type KeptLine = LogLine & { deed?: AssistantDeed };

export class AssistantActivity {
    private readonly listeners = new Set<() => void>();
    /** What is kept, oldest first; read once, then added to. */
    private deeds: Promise<AssistantDeed[]> | undefined;
    private seq = 0;

    constructor(private readonly log: AppLog, private readonly store: AppLogPersistence, private readonly now: () => number = Date.now) {}

    /** Kept, told to the page, and written in Logs. */
    async add(deed: AssistantDeed, fault?: unknown): Promise<void> {
        const safe = (words: string) => this.log.redactor.text(words);
        const kept: AssistantDeed = { ...deed, who: safe(deed.who), did: safe(deed.did), result: safe(deed.result) };
        const message = `${kept.who}: ${kept.did}. ${kept.result}`;
        const level = fault === undefined ? 'info' as const : 'error' as const;
        this.log.write({ level, source: 'ai', message, time: kept.at, ...(fault === undefined ? {} : { error: fault }) });
        const deeds = await this.read();
        deeds.push(kept);
        if (deeds.length > MOST * 5) deeds.splice(0, deeds.length - MOST * 5);
        this.listeners.forEach(listener => listener());
        const line: KeptLine = { seq: this.now() * 1000 + this.seq++ % 1000, time: kept.at, level, source: 'ai', message, deed: kept };
        await this.store.append([line]).catch(() => undefined);   // (storage refused: on the page until it closes)
    }

    /** Newest first. */
    async recent(): Promise<AssistantDeed[]> {
        return deedsShown(await this.read());
    }

    /** Told when there is another. Returns how to stop. */
    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    }

    private read(): Promise<AssistantDeed[]> {
        this.deeds ??= this.readKept().catch(() => []);
        return this.deeds;
    }

    private async readKept(): Promise<AssistantDeed[]> {
        const firstKept = localDay(this.now() - (this.log.retention().days - 1) * DAY_MS);
        const deeds: AssistantDeed[] = [];
        for (const day of await this.store.days()) {   // (newest first)
            if (day < firstKept) { await this.store.remove?.(day); continue; }
            if (deeds.length >= MOST * 5) continue;
            const lines = await this.store.read(day) as KeptLine[];
            deeds.unshift(...lines.map(l => l.deed).filter((d): d is AssistantDeed => !!d));
        }
        return deeds;
    }
}
