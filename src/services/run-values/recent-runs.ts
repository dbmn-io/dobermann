// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Run's Recent inputs: the last ten different runs of an endpoint, or of a business object's variant by any endpoint
 * (James, 2026-12-24: "it's the last 10 unique RUNS, not 10 unique ORDERS… it's just a link to historic input… we
 * don't need to store separately"). Nothing is kept for this: the list is the history's own batches, and the rows are
 * read from the input file each keeps. A run of any size is listed; a run deleted from History is gone from here too.
 *
 * Listing reads each run's input, but gives only its first rows; the rest are read when a run is loaded. Portable.
 */
import { csvCells } from '../../utils/csv-text';

/** A batch in the history: where its input is. */
export interface RunInput {
    id: string;
    at: number;
    /** Its input's rows. */
    rows: number;
    /** The requests it was to make, when the history has it. */
    requests?: number;
    file: string;
}
/** One past run's input, asked for by name: the Console's Open input in Run. */
export type RunInputRef = Pick<RunInput, 'id' | 'file'>;
/** The slice of the runs' storage this needs (SqlJsExecutionStorage, DatabaseAdapter). */
export interface RunInputsTable {
    /** Batches, newest first: a variant's by any endpoint, or an endpoint's. */
    listRunInputs(of: { endpointId: string; variantId?: string }, limit: number): Promise<RunInput[]>;
}
export interface PastRuns {
    table: RunInputsTable;
    /** An input file's text; the web app brings it in from the workspace folder first. */
    read(file: string): Promise<string>;
}
export interface RecentRun {
    id: string;
    at: number;
    rows: number;
    requests?: number;
    /** Its first rows, to say what it was. */
    head: Array<Record<string, string>>;
}

export const RECENT_KEPT = 10;
/** The batches looked through for ten different ones: the same few run over and over stay in reach */
const LOOKED_THROUGH = 300;
/** A run up to this many rows is compared by the values the endpoint asks for; a bigger one by its whole input */
const SMALL = 200;
const HEAD = 20;

type Rows = Array<Record<string, string>>;
interface Seen { rows?: Rows; head: Rows; whole: string }

/** An input's rows by field: as typed, where a lookup's pick was sent (`lookup:<field>` is the value looked up). */
function rowsOf(text: string, most = Infinity): Rows {
    const out: Rows = [];
    let headers: string[] | undefined;
    for (let from = 0; from < text.length && out.length < most;) {
        const end = text.indexOf('\n', from);
        const line = text.slice(from, end < 0 ? undefined : end);
        from = end < 0 ? text.length : end + 1;
        if (!line.trim()) continue;
        const cells = csvCells(line);
        if (!headers) { headers = cells; continue; }
        const row: Record<string, string> = {};
        headers.forEach((h, i) => { row[h] = cells[i] ?? ''; });
        for (const h of headers) if (h.startsWith('lookup:') && row[h]) row[h.slice(7)] = row[h];
        out.push(row);
    }
    return out;
}
/** A text in a few characters (two 32-bit hashes and its length), so a big input need not be held to compare it. */
function mark(text: string): string {
    let a = 0x811c9dc5, b = 5381;
    for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        a = Math.imul(a ^ c, 0x01000193);
        b = (Math.imul(b, 33) + c) | 0;
    }
    return `${text.length}:${a >>> 0}:${b >>> 0}`;
}

export class RecentRuns {
    /** An input never changes once its run is made: each is read once while the tab is open. */
    private readonly seen = new Map<string, Seen>();
    constructor(private readonly past: PastRuns) {}

    /** Rows for the fields the endpoint asks for now, what the environment gives in place of what was sent then. */
    private asked(rows: Rows, fields: readonly string[], known: Record<string, string>): Rows {
        return rows.map(row => Object.fromEntries(fields.map(f => [f, known[f] ?? row[f] ?? '']).filter(([, v]) => v !== '')) as Record<string, string>);
    }

    async list(of: { endpointId: string; variantId?: string }, fields: readonly string[], known: Record<string, string>): Promise<RecentRun[]> {
        const out: RecentRun[] = [];
        const had = new Set<string>();
        const typed = fields.filter(f => known[f] === undefined);
        for (const run of await this.past.table.listRunInputs(of, LOOKED_THROUGH)) {
            let seen = this.seen.get(run.id);
            if (!seen) {
                const text = await this.past.read(run.file).catch(() => '');   // (its file gone: not listed)
                const head = rowsOf(text, SMALL + 1);
                seen = { head: head.slice(0, HEAD), whole: mark(text), ...(head.length <= SMALL ? { rows: head } : {}) };
                this.seen.set(run.id, seen);
            }
            if (!seen.head.some(row => typed.some(f => row[f]))) continue;   // (none of the fields asked for now)
            const same = seen.rows ? JSON.stringify(this.asked(seen.rows, fields, known)) : seen.whole;
            if (had.has(same)) continue;
            had.add(same);
            out.push({ id: run.id, at: run.at, rows: seen.rows ? seen.rows.length : run.rows, ...(run.requests ? { requests: run.requests } : {}), head: this.asked(seen.head, fields, known) });
            if (out.length === RECENT_KEPT) break;
        }
        return out;
    }

    /** Every row of one run's input, however long ago it ran. */
    async inputOf(input: RunInputRef, fields: readonly string[], known: Record<string, string>): Promise<Rows> {
        return this.asked(rowsOf(await this.past.read(input.file)), fields, known);
    }

    /** Every row of these runs, in the order asked. */
    async rows(of: { endpointId: string; variantId?: string }, ids: readonly string[], fields: readonly string[], known: Record<string, string>): Promise<Rows> {
        const runs = new Map((await this.past.table.listRunInputs(of, LOOKED_THROUGH)).map(r => [r.id, r]));
        const out: Rows = [];
        for (const id of ids) {
            const run = runs.get(id);
            if (!run) throw new Error('That run is no longer in History.');
            for (const row of this.asked(rowsOf(await this.past.read(run.file)), fields, known)) out.push(row);
        }
        return out;
    }
}
