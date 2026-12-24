// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The values each run was given, kept so they need not be typed again (James, 2026-12-22: "I run the same API over and
 * over again, just changing the parameter… I need to re-enter the same data over and over again").
 *
 * Two lists, both newest first, each different one once:
 *   - an endpoint's runs, the whole set of values each was given: the values window opens on the last one, and
 *     ‹ › step back through the rest;
 *   - a name's values, whatever endpoint they were given to: AsnId typed for one endpoint is offered for the
 *     four others that ask for an AsnId (or an asn_id), with when and where it was last given.
 * (Whole runs, to run again, are the history's own: recent-runs.ts.)
 *
 * Kept with the runs (run-values-table.ts: a table in the workspace's executions.db), so the web app and VS Code on
 * one workspace folder see each other's (James: "They are using the same database"). Values are kept as typed, dates
 * too (James: "If we want now, then we've got the A8 variables, so it wouldn't even be prompted for").
 */
import type { RunValuesEntry, RunValuesTable } from './run-values-table';

/** One run: when, and the values it was given, by name. */
export interface RememberedRun {
    at: number;
    values: Record<string, string>;
}

/** An endpoint's runs offered: the last ten different sets of values */
export const RUNS_KEPT = 10;
/** A name's values offered: the last twenty */
export const VALUES_KEPT = 20;
/** An endpoint's entries kept in the table (repeats of the same values included); older ones are dropped */
const ENTRIES_KEPT = 30;
/** The entries read for a name's values, every endpoint's: the newest */
const READ_FOR_NAMES = 1000;
/** A value longer than this (a pasted document) is kept with its run, but not offered for every field of its name */
const LONGEST_OFFERED = 500;

const sameValues = (a: Record<string, string>, b: Record<string, string>): boolean => {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(k => b[k] === a[k]);
};

/** An entry's values, or undefined when it holds something else. */
function valuesIn(entry: RunValuesEntry): Record<string, string> | undefined {
    try {
        const parsed = JSON.parse(entry.data) as { values?: unknown };
        if (!parsed || typeof parsed.values !== 'object' || parsed.values === null) return undefined;
        const values = Object.fromEntries(Object.entries(parsed.values as Record<string, unknown>).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
        return Object.keys(values).length ? values : undefined;
    } catch {
        return undefined;
    }
}

/** A name as fields are matched by it: ItemId, item_id and "Item ID" are one. */
const nameKey = (name: string): string => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') || name.toLowerCase();

/** A value a field was given: when last, and in which endpoint. */
export interface GivenValue {
    value: string;
    at: number;
    endpointId: string;
}

/** What the values window needs, read once as it opens. */
export interface RunValuesSnapshot {
    /** An endpoint's runs, newest first, each set of values once. `key`: the endpoint's id (an SQL endpoint's too). */
    runsOf(key: string): RememberedRun[];
    /** The values a name has been given, in any endpoint, newest first (its capitals, spaces and punctuation don't matter). */
    valuesOf(name: string): string[];
    /** The same, each with when and where it was last given. */
    givenTo(name: string): GivenValue[];
}

/** Over the table: nothing held between calls, so every window sees every other's runs as the table has them. */
export class RunValuesHistory {
    constructor(private readonly table: RunValuesTable, private readonly now: () => number = () => Date.now()) {}

    /** The runs and values as they are now (read in one go: the newest entries of every endpoint). */
    async load(): Promise<RunValuesSnapshot> {
        const entries = await this.table.listRunValues('values', { limit: READ_FOR_NAMES });
        const runs = new Map<string, RememberedRun[]>();
        const names = new Map<string, GivenValue[]>();
        for (const entry of entries) {
            const values = valuesIn(entry);
            if (!values) continue;
            const list = runs.get(entry.endpointId) ?? [];
            if (list.length < RUNS_KEPT && !list.some(r => sameValues(r.values, values))) list.push({ at: entry.at, values });
            runs.set(entry.endpointId, list);
            for (const [name, text] of Object.entries(values)) {
                if (text === '' || text.length > LONGEST_OFFERED) continue;
                const id = nameKey(name);
                const offered = names.get(id) ?? [];
                if (offered.length < VALUES_KEPT && !offered.some(o => o.value === text)) offered.push({ value: text, at: entry.at, endpointId: entry.endpointId });
                names.set(id, offered);
            }
        }
        return {
            runsOf: key => (runs.get(key) ?? []).map(r => ({ at: r.at, values: { ...r.values } })),
            valuesOf: name => (names.get(nameKey(name)) ?? []).map(o => o.value),
            givenTo: name => (names.get(nameKey(name)) ?? []).map(o => ({ ...o }))
        };
    }

    /** A run's values, kept when it is run. Blank values are left out; a run given nothing is not kept. */
    async remember(key: string, values: Record<string, unknown>): Promise<void> {
        if (!key) return;
        const given: Record<string, string> = {};
        for (const [name, value] of Object.entries(values)) {
            const text = value === undefined || value === null ? '' : String(value);
            if (text !== '') given[name] = text;
        }
        if (!Object.keys(given).length) return;
        await this.table.addRunValues({ endpointId: key, kind: 'values', at: this.now(), data: JSON.stringify({ values: given }) });
        // (the endpoint's oldest, and its repeats of a newer run, dropped: each set of values once, the last few)
        const mine = await this.table.listRunValues('values', { endpointId: key, limit: ENTRIES_KEPT * 4 });
        const seen: Array<Record<string, string>> = [];
        const drop: string[] = [];
        for (const entry of mine) {
            const v = valuesIn(entry);
            if (!v || seen.length >= ENTRIES_KEPT || seen.some(s => sameValues(s, v))) drop.push(entry.id);
            else seen.push(v);
        }
        if (drop.length) await this.table.dropRunValues(drop);
    }
}

/** What the values window shows of a run: each value under its field, newest first; the runs none of whose values it asks for left out. */
export function runsForFields(history: RunValuesSnapshot | undefined, key: string | undefined, fields: readonly string[]): RememberedRun[] {
    if (!history || !key) return [];
    return history.runsOf(key)
        .map(run => ({ at: run.at, values: Object.fromEntries(fields.filter(f => run.values[f] !== undefined).map(f => [f, run.values[f]])) }))
        .filter(run => Object.keys(run.values).length > 0);
}

/**
 * The values a field offers as it's typed in: the name's recent values first, then the field's own (a list type's
 * valid values), each once. A list type offers only its own values, the recent ones of them first.
 */
export function offeredValues(recent: readonly string[], own: readonly string[] | undefined): string[] | undefined {
    if (own && own.length) {
        const valid = new Set(own);
        return [...new Set([...recent.filter(v => valid.has(v)), ...own])];
    }
    return recent.length ? [...recent] : undefined;
}

/**
 * A batch's input, kept as Execute is clicked so the next Run Batch can start from it (James, 2026-12-22: "show me the
 * last things that we run the batch for… quite often I might just be reprocessing an order… push it in push it in"):
 * the Source step's rows as Validate left them, as CSV, and where they came from. The mapping and Map's functions
 * are the endpoint's own already (dataLoadingConfig), so the rows are all that is kept.
 */
export interface RememberedBatchInput {
    at: number;
    /** Where the rows came from: the file's name, "Pasted rows", "Chained from …" */
    source: string;
    rows: number;
    columns: number;
    csv: string;
}

/** An endpoint's batches offered: the last five */
export const BATCH_INPUTS_KEPT = 5;
/** A batch's rows kept only when its CSV is this small (a few hundred rows): a big file is opened again from its file */
export const BATCH_INPUT_LONGEST = 64 * 1024;
/** Every endpoint's together: the oldest go first past this */
const BATCH_INPUTS_BUDGET = 1024 * 1024;

/** An entry's batch input, or undefined when it holds something else. */
function batchIn(entry: RunValuesEntry): RememberedBatchInput | undefined {
    try {
        const i = JSON.parse(entry.data) as Partial<RememberedBatchInput>;
        return i && typeof i.csv === 'string' && typeof i.source === 'string' && typeof i.rows === 'number' && typeof i.columns === 'number'
            ? { at: entry.at, source: i.source, rows: i.rows, columns: i.columns, csv: i.csv }
            : undefined;
    } catch {
        return undefined;
    }
}

/** Over the table, as RunValuesHistory: VS Code may make one per Run Batch tab, the web app one more. */
export class BatchInputsHistory {
    constructor(private readonly table: RunValuesTable, private readonly now: () => number = () => Date.now()) {}

    /** An endpoint's batches' inputs, newest first, the same rows once. */
    async inputsOf(endpointId: string): Promise<RememberedBatchInput[]> {
        const out: RememberedBatchInput[] = [];
        for (const entry of await this.table.listRunValues('batch', { endpointId, limit: BATCH_INPUTS_KEPT * 4 })) {
            const input = batchIn(entry);
            if (input && !out.some(o => o.csv === input.csv)) out.push(input);
            if (out.length >= BATCH_INPUTS_KEPT) break;
        }
        return out;
    }

    /** A batch's input, kept at Execute. Too big, or no rows: not kept. The same rows again: the older copy goes. */
    async remember(endpointId: string, input: Omit<RememberedBatchInput, 'at'>): Promise<boolean> {
        if (!endpointId || !input.csv || input.csv.length > BATCH_INPUT_LONGEST || !(input.rows > 0)) return false;
        await this.table.addRunValues({ endpointId, kind: 'batch', at: this.now(),
            data: JSON.stringify({ source: input.source, rows: input.rows, columns: input.columns, csv: input.csv }) });
        const drop: string[] = [];
        // (this endpoint's: its last five, each set of rows once)
        const kept: string[] = [];
        for (const entry of await this.table.listRunValues('batch', { endpointId, limit: BATCH_INPUTS_KEPT * 8 })) {
            const i = batchIn(entry);
            if (!i || kept.length >= BATCH_INPUTS_KEPT || kept.includes(i.csv)) drop.push(entry.id);
            else kept.push(i.csv);
        }
        // (within the budget: the oldest inputs of any endpoint go first)
        let size = 0;
        for (const entry of await this.table.listRunValues('batch', { limit: 500 })) {
            if (drop.includes(entry.id)) continue;
            size += entry.data.length;
            if (size > BATCH_INPUTS_BUDGET) drop.push(entry.id);
        }
        if (drop.length) await this.table.dropRunValues(drop);
        return true;
    }
}
