// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The values each run was given, kept on this device so they need not be typed again (James, 2026-12-22: "I run the
 * same API over and over again, just changing the parameter… I need to re-enter the same data over and over again").
 *
 * Two lists, both newest first:
 *   - an endpoint's runs, the whole set of values each was given: the values window opens on the last one, and
 *     ‹ › step back through the rest;
 *   - a name's values, whatever endpoint they were given to: AsnId typed for one endpoint is offered for the
 *     four others that ask for an AsnId.
 *
 * Kept in the device's own store (VS Code's globalState, the browser's device store), never with the catalogue:
 * what was typed stays on the machine it was typed on. Values are kept as typed, dates too (James: "If we want now,
 * then we've got the A8 variables, so it wouldn't even be prompted for").
 */

/** The slice of a key-value store this needs (VS Code's Memento, the web app's device store). */
export interface RunValuesStore {
    get<T>(key: string): T | undefined;
    update(key: string, value: unknown): PromiseLike<void>;
}

/** One run: when, and the values it was given, by name. */
export interface RememberedRun {
    at: number;
    values: Record<string, string>;
}

export const RUN_VALUES_STORAGE_KEY = 'dbmn_run_values';
/** An endpoint's runs kept: the last ten */
export const RUNS_KEPT = 10;
/** A name's values offered: the last twenty */
export const VALUES_KEPT = 20;
/** Endpoints and names kept at all: the ones used longest ago go first */
const ENDPOINTS_KEPT = 300;
const NAMES_KEPT = 1000;
/** A value longer than this (a pasted document) is kept with its run, but not offered for every field of its name */
const LONGEST_OFFERED = 500;

interface Kept {
    runs: Record<string, RememberedRun[]>;
    names: Record<string, { at: number; values: string[] }>;
}

const sameValues = (a: Record<string, string>, b: Record<string, string>): boolean => {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(k => b[k] === a[k]);
};

/** The newest `n` of a record whose entries carry a time. */
function newest<T>(record: Record<string, T>, n: number, at: (entry: T) => number): Record<string, T> {
    const keys = Object.keys(record);
    if (keys.length <= n) return record;
    return Object.fromEntries(keys.sort((a, b) => at(record[b]) - at(record[a])).slice(0, n).map(k => [k, record[k]]));
}

/**
 * Read from the store at every call, never held: each host may make more than one of these over one store (VS Code's
 * Run Batch and Hub each have a run orchestrator), and one holding its own copy would write over the other's runs.
 */
export class RunValuesHistory {
    constructor(private readonly store: RunValuesStore, private readonly now: () => number = () => Date.now()) {}

    /** An endpoint's runs, newest first. `key`: the endpoint's id (an SQL endpoint's too). */
    runsOf(key: string): RememberedRun[] {
        return (this.load().runs[key] || []).map(r => ({ at: r.at, values: { ...r.values } }));
    }

    /** The values a name has been given, in any endpoint, newest first (the name's capitals don't matter). */
    valuesOf(name: string): string[] {
        return [...(this.load().names[name.toLowerCase()]?.values || [])];
    }

    /**
     * A run's values, kept when it is run. Blank values are left out; a run given nothing is not kept. The same values
     * as the last run's move it to now, not a second copy.
     */
    async remember(key: string, values: Record<string, unknown>): Promise<void> {
        if (!key) return;
        const given: Record<string, string> = {};
        for (const [name, value] of Object.entries(values)) {
            const text = value === undefined || value === null ? '' : String(value);
            if (text !== '') given[name] = text;
        }
        if (!Object.keys(given).length) return;
        const at = this.now();
        const kept = this.load();
        const runs = (kept.runs[key] || []).filter(r => !sameValues(r.values, given));
        kept.runs[key] = [{ at, values: given }, ...runs].slice(0, RUNS_KEPT);
        for (const [name, text] of Object.entries(given)) {
            if (text.length > LONGEST_OFFERED) continue;
            const id = name.toLowerCase();
            const before = kept.names[id]?.values || [];
            kept.names[id] = { at, values: [text, ...before.filter(v => v !== text)].slice(0, VALUES_KEPT) };
        }
        kept.runs = newest(kept.runs, ENDPOINTS_KEPT, list => list[0]?.at ?? 0);
        kept.names = newest(kept.names, NAMES_KEPT, entry => entry.at);
        await this.store.update(RUN_VALUES_STORAGE_KEY, kept);
    }

    /** What the store holds, or nothing kept when it holds something else. */
    private load(): Kept {
        const stored = this.store.get<Partial<Kept>>(RUN_VALUES_STORAGE_KEY);
        const runs: Kept['runs'] = {};
        const names: Kept['names'] = {};
        if (stored && typeof stored === 'object') {
            for (const [key, list] of Object.entries(stored.runs || {})) {
                if (!Array.isArray(list)) continue;
                const good = list.filter((r): r is RememberedRun => !!r && typeof r.at === 'number' && !!r.values && typeof r.values === 'object');
                if (good.length) runs[key] = good.slice(0, RUNS_KEPT);
            }
            for (const [name, entry] of Object.entries(stored.names || {})) {
                if (entry && typeof entry.at === 'number' && Array.isArray(entry.values)) {
                    names[name] = { at: entry.at, values: entry.values.filter((v): v is string => typeof v === 'string').slice(0, VALUES_KEPT) };
                }
            }
        }
        return { runs, names };
    }
}

/** What the values window shows of a run: each value under its field, newest first; the runs none of whose values it asks for left out. */
export function runsForFields(history: RunValuesHistory | undefined, key: string | undefined, fields: readonly string[]): RememberedRun[] {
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

export const BATCH_INPUTS_STORAGE_KEY = 'dbmn_batch_inputs';
/** An endpoint's batches kept: the last five */
export const BATCH_INPUTS_KEPT = 5;
/** A batch's rows kept only when its CSV is this small (a few hundred rows): a big file is opened again from its file */
export const BATCH_INPUT_LONGEST = 64 * 1024;
/** Every endpoint's together: the oldest go first past this */
const BATCH_INPUTS_BUDGET = 1024 * 1024;

/** Read from the store at every call, as RunValuesHistory: VS Code may make one per Run Batch tab. */
export class BatchInputsHistory {
    constructor(private readonly store: RunValuesStore, private readonly now: () => number = () => Date.now()) {}

    /** An endpoint's batches' inputs, newest first. */
    inputsOf(endpointId: string): RememberedBatchInput[] {
        return [...(this.load()[endpointId] || [])];
    }

    /** A batch's input, kept at Execute. Too big, or no rows: not kept. The same rows again move to now. */
    async remember(endpointId: string, input: Omit<RememberedBatchInput, 'at'>): Promise<boolean> {
        if (!endpointId || !input.csv || input.csv.length > BATCH_INPUT_LONGEST || !(input.rows > 0)) return false;
        const kept = this.load();
        const earlier = (kept[endpointId] || []).filter(i => i.csv !== input.csv);
        kept[endpointId] = [{ ...input, at: this.now() }, ...earlier].slice(0, BATCH_INPUTS_KEPT);
        // (within the budget: the oldest inputs of any endpoint go first)
        const all = Object.entries(kept).flatMap(([id, list]) => list.map(i => ({ id, i }))).sort((a, b) => b.i.at - a.i.at);
        let size = 0;
        const keep = new Set<RememberedBatchInput>();
        for (const { i } of all) {
            size += i.csv.length;
            if (size > BATCH_INPUTS_BUDGET) break;
            keep.add(i);
        }
        const trimmed: Record<string, RememberedBatchInput[]> = {};
        for (const [id, list] of Object.entries(kept)) {
            const left = list.filter(i => keep.has(i));
            if (left.length) trimmed[id] = left;
        }
        await this.store.update(BATCH_INPUTS_STORAGE_KEY, trimmed);
        return true;
    }

    private load(): Record<string, RememberedBatchInput[]> {
        const stored = this.store.get<Record<string, unknown>>(BATCH_INPUTS_STORAGE_KEY);
        const out: Record<string, RememberedBatchInput[]> = {};
        if (!stored || typeof stored !== 'object') return out;
        for (const [id, list] of Object.entries(stored)) {
            if (!Array.isArray(list)) continue;
            const good = list.filter((i): i is RememberedBatchInput => !!i && typeof i.at === 'number' && typeof i.csv === 'string'
                && typeof i.source === 'string' && typeof i.rows === 'number' && typeof i.columns === 'number');
            if (good.length) out[id] = good.slice(0, BATCH_INPUTS_KEPT);
        }
        return out;
    }
}
