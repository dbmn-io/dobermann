// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * How much memory the app uses, written to the app's log (source `memory`, so `@source=memory` in Logs lists them):
 * every few minutes, and when asked (the Logs screen's Memory button). James, 2026-12-09: the web app was at 1 GB;
 * "add logging… so that we can sort of measure memory usage… I can start to monitor that over the next week".
 *
 * Each host says what it can measure (MemoryReading): VS Code its extension host's process; the web app the page's
 * JavaScript heap (a worker has no way to measure its own) and what its worker holds. Both add what the app itself
 * keeps (run files held, search word lists). The line says it in MB; its detail has every number in bytes.
 *
 *   const memory = startMemoryLog(entry => appLog.write(entry), readMemory);
 *   await memory.now('asked');     // a line now
 *   memory.stop();
 */
import type { LogEntry } from '../logging/app-log';

export interface MemoryReading {
    /** The whole process, where the host can tell (VS Code: its extension host's resident memory). */
    process?: number;
    /** JavaScript heap in use, and the most it may grow to; what it is the heap of ("page JS heap"; default "JS heap"). */
    heapName?: string;
    heapUsed?: number;
    heapLimit?: number;
    /** What the app itself keeps, by name: "run files held", "search word lists" … (bytes). */
    parts: Record<string, number>;
    /** Where the numbers come from, when it matters ("page only: the worker cannot measure itself"). */
    note?: string;
}

/** Every 5 minutes: often enough to see a climb over a day, few enough lines to keep for weeks. */
export const MEMORY_EVERY_MS = 5 * 60_000;

const mb = (bytes: number) => `${Math.round(bytes / 1048576).toLocaleString('en')} MB`;

/** One reading, as a log line says it: "412 MB in use · JS heap 230 of 4,096 MB · run files held 21 MB". */
export function memoryText(r: MemoryReading): string {
    const out: string[] = [];
    if (r.process !== undefined) out.push(`${mb(r.process)} in use`);
    if (r.heapUsed !== undefined) out.push(`${r.heapName ?? 'JS heap'} ${mb(r.heapUsed)}${r.heapLimit ? ` of ${mb(r.heapLimit)}` : ''}`);
    for (const [name, bytes] of Object.entries(r.parts).sort((a, b) => b[1] - a[1])) out.push(`${name} ${mb(bytes)}`);
    return out.join(' · ') || 'not measurable here';
}

export interface MemoryLog {
    /** A line now: `why` says what asked (the screen's button, the app starting). */
    now(why: string): Promise<void>;
    stop(): void;
}

/**
 * What else holds memory, for the host's lines: each part of the app that keeps a lot says so here once (VS Code's run
 * history storage), and the host's reading adds them. The one memory log the host started, for its Logs screen.
 */
const partsFrom = new Set<() => Record<string, number>>();
export function addMemoryParts(read: () => Record<string, number>): void { partsFrom.add(read); }
export function memoryPartsAdded(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const read of partsFrom) { try { Object.assign(out, read()); } catch { /* a part that cannot say is left out */ } }
    return out;
}
let current: MemoryLog | undefined;
export function currentMemoryLog(): MemoryLog | undefined { return current; }

export function startMemoryLog(
    write: (entry: LogEntry) => void,
    read: () => Promise<MemoryReading>,
    options: { everyMs?: number; setInterval?: typeof setInterval; clearInterval?: typeof clearInterval } = {}
): MemoryLog {
    const every = options.everyMs ?? MEMORY_EVERY_MS;
    const now = async (why: string): Promise<void> => {
        try {
            const r = await read();
            write({
                level: 'info', source: 'memory', message: `Memory (${why}): ${memoryText(r)}`,
                detail: JSON.stringify({ ...r, at: why }, null, 1)
            });
        } catch (error) {
            write({ level: 'warn', source: 'memory', message: `Memory (${why}): could not be read: ${error instanceof Error ? error.message : String(error)}` });
        }
    };
    const set = options.setInterval ?? setInterval;
    const clear = options.clearInterval ?? clearInterval;
    const timer = set(() => { void now('every 5 minutes'); }, every);
    (timer as { unref?: () => void }).unref?.();
    const log: MemoryLog = { now, stop: () => { clear(timer); if (current === log) current = undefined; } };
    current = log;
    return log;
}
