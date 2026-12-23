// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A template variable's steps, worked out (dobermann#30): `{{qty:number | multiply:@unitPrice | round:2}}`. The
 * formula engine (src/services/formula) reads and works them out, here on the host, for the run (template-parser.ts)
 * and for Run Batch's Validate, which asks the host for its rows (run-batch.controller.ts `template.steps`): one
 * verdict. template-rules.js only tells a step from a rule; it never works one out.
 *
 *  - A chain starts from the variable's own value, as mapped (`self`), unless it names another start (`@qty | …`).
 *  - `@x` is another variable of the template, as mapped, before its own steps; in an array, the same element's.
 *  - A step that can't be worked out (divide by 0, text where a number goes) fails, in the engine's words; a lookup
 *    that doesn't find the value fails too (the row stops at Validate, and the run refuses it).
 */
import { isSwap, lookupTablesByName, parseSteps, traceRow, type FormulaChain, type FormulaTables, type RowTrace } from '../services/formula';
import type { LookupTable } from '../services/lookup-tables/lookup-tables';
import { templateLookupTables } from './template-lookups';
import * as templateRulesScript from '../webviews/shared/template-rules.js';
import { sharedScript } from '../utils/shared-script';

/** (the shared reader's list step: what a list offers. Not modifier-parser's, which imports this file) */
const rules = sharedScript<typeof templateRulesScript>(templateRulesScript, 'TemplateRules');

/** The flags a template's steps may end with (read into the chain's flags, never run). */
export const TEMPLATE_FLAGS = ['opt', 'null', 'asString', 'noTrim'];

/** Steps read, or why they can't be. */
export type StepsReading = { ok: true; chain: FormulaChain } | { ok: false; problem: string };

const read = new Map<string, StepsReading>();

/**
 * A variable's steps (`upper | round:2`, `multiply:@price`, `@id | join:@ ' ' description`), read by the formula parser:
 * once per text. `@x` is another variable; a bare name declares an input (James, 2026-12-01: `description`,
 * `weight:number`), and a chain may start from one (`inputStart`, the default: a whole chain's first step).
 */
export function readTemplateSteps(steps: string, opts: { inputStart?: boolean } = {}): StepsReading {
    const inputStart = opts.inputStart !== false;
    const key = (inputStart ? '1' : '0') + steps;
    const had = read.get(key);
    if (had) return had;
    const parsed = parseSteps(steps, { flags: TEMPLATE_FLAGS, inputs: true, inputStart });
    const reading: StepsReading = parsed.ok && parsed.chain
        ? { ok: true, chain: parsed.chain }
        : { ok: false, problem: (parsed.problems[0] || parsed.incomplete || { message: `${steps} can't be read` }).message };
    if (read.size > 500) read.clear();
    read.set(key, reading);
    return reading;
}

/** The other variables a chain uses (`@x`), each once. */
export function stepInputs(chain: FormulaChain): string[] {
    const seen: string[] = [];
    const visit = (c: FormulaChain): void => {
        const operand = (o: unknown): void => {
            const x = o as { kind?: string; name?: string; chain?: FormulaChain };
            if (x && x.kind === 'column' && x.name && !seen.includes(x.name)) seen.push(x.name);
            if (x && x.kind === 'bracket' && x.chain) visit(x.chain);
        };
        operand(c.start);
        for (const step of c.steps) for (const value of Object.values(step as unknown as Record<string, unknown>)) {
            // (lookup's keys hold a value each: `store=@store`)
            if (Array.isArray(value)) value.forEach(v => operand(v && typeof v === 'object' && 'column' in v && 'value' in v ? (v as { value: unknown }).value : v));
            else operand(value);
            // (an if's test holds its two sides: `if:@picked=@ordered` reads both)
            const test = value as { left?: unknown; value?: unknown; op?: unknown } | null;
            if (test && typeof test === 'object' && !Array.isArray(test) && 'op' in test) { operand(test.left); operand(test.value); }
        }
    };
    visit(chain);
    return seen;
}

/** (kept while the tables are the ones last read: each table's lookups are indexed once, not once a row) */
const READ_TABLES = new WeakMap<readonly LookupTable[], FormulaTables>();

/** Lookup tables by name, any case, as a template names them (`lookup:uom tms wms`). */
export function templateTables(tables: readonly LookupTable[] = templateLookupTables()): FormulaTables {
    const had = READ_TABLES.get(tables);
    if (had) return had;
    const made = new Map<string, ReturnType<FormulaTables['table']>>();
    const read = readTables(tables);
    const kept: FormulaTables = {
        table(name: string) {
            if (!made.has(name)) made.set(name, read.table(name));
            return made.get(name);
        }
    };
    READ_TABLES.set(tables, kept);
    return kept;
}

function readTables(tables: readonly LookupTable[]): FormulaTables {
    return {
        table(name: string) {
            const t = tables.find(x => x.name.trim().toLowerCase() === String(name).trim().toLowerCase());
            if (!t) return undefined;
            const source = lookupTablesByName([t]).table(t.name);
            if (!source) return undefined;
            // (a column by its name, any case, as a template's list and lookup types read them)
            const columns = source.columns.slice();
            const anyCase = (name: string): number => columns.findIndex(c => c.toLowerCase() === String(name).toLowerCase());
            Object.defineProperty(columns, 'indexOf', { value: anyCase });
            Object.defineProperty(columns, 'includes', { value: (name: string) => anyCase(name) >= 0 });
            return { ...source, columns };
        }
    };
}

/** What a step answers: the value it gives, or why it couldn't be worked out. */
/** `fixed`: the steps give this value whatever is typed in the variable's own cell (`list:… | if:@picked=@ordered 'OK'`
 *  on a full pick): the screens show it, and ask for nothing there (James, 2026-12-17). */
export type StepsAnswer = { value: string | number | null; notes?: string[]; fixed?: boolean; choice?: LookupChoice } | { failed: string };

/**
 * A lookup with several answers (James, 2026-12-23: "any lookup that returns more than one option should offer a list
 * but default to the first"): what there is to pick from, and the one used. `own`: the variable's own value is the pick
 * (`{{shipCode | lookup:shipcodes store=@store code}}`, filled from other fields); else its own value is what is looked
 * up (`{{uom | lookup:uom tms=@ wms}}`), and a row with a pick holds the pick, with the value looked up beside it
 * under lookedUpKey (so rows are grouped by what is sent).
 */
export interface LookupChoice { options: string[]; picked: string; own: boolean }

/** Beside a picked value, in a row and in the run's file: the value that was looked up (uom: EACH, lookup:uom: EA). */
export const lookedUpKey = (variable: string): string => `lookup:${variable}`;

/** The values as mapped, for a path, a query parameter or a header: each picked one's value looked up. */
export function valuesAsMapped<T>(row: Readonly<Record<string, T>>): Record<string, T> {
    return Object.fromEntries(Object.keys(row).filter(k => !k.startsWith('lookup:')).map(k => [k, valueAsMapped(row, k) as T]));
}

/** A variable's value as mapped, which is what `@x` reads: the value looked up, where a pick has taken its place. */
export function valueAsMapped(row: Readonly<Record<string, unknown>>, name: string): unknown {
    const lookedUp = row[lookedUpKey(name)];
    return lookedUp === undefined || lookedUp === null || lookedUp === '' ? row[name] : lookedUp;
}

/** Is a variable's own value not used by its steps, being filled from other fields? Then it holds the pick. */
export function filledFromOthers(chain: FormulaChain): boolean {
    return chain.start.kind !== 'self' || chain.steps.some(s => s.fn === 'lookup' && !isSwap(s.keys) && !s.keys!.some(k => k.value.kind === 'self'));
}

/**
 * A variable's steps on one row: `self` its own value as mapped, `row` every variable's value as mapped (by name).
 * Fails when a step can't be worked out, or a lookup doesn't find the value.
 */
export function runTemplateSteps(steps: string, self: unknown, row: Readonly<Record<string, unknown>>, tables: FormulaTables = templateTables(), name?: string): StepsAnswer {
    const reading = readTemplateSteps(steps);
    if (!reading.ok) return { failed: reading.problem };
    const own = filledFromOthers(reading.chain);
    const lookedUp = own || name === undefined ? '' : String(row[lookedUpKey(name)] ?? '');
    const pick = own || lookedUp !== '' ? String(self ?? '') : '';
    const result = traceRow(reading.chain, { column: name => (valueAsMapped(row, name) ?? null), self: lookedUp !== '' ? lookedUp : self, tables, ...(pick !== '' ? { pick } : {}) });
    if (result.failed !== undefined) return { failed: result.failed };
    // (a lookup that didn't find the value, or a list it isn't in: the row stops, said as where it wasn't: #30)
    if (result.misses > 0) return { failed: result.steps.find(s => s.notIn)?.notIn ?? `${String(self ?? '')} isn't in the lookup table` };
    const offers = result.steps.find(s => s.options);
    const choice: LookupChoice | undefined = offers ? { options: offers.options!, picked: String(offers.value ?? ''), own } : undefined;
    // (a lookup's value in its From column twice, the rows giving the same: a note on Validate's cell, not a row to fix.
    //  Rows giving different values are offered: choice)
    const notes: string[] = [];
    reading.chain.steps.forEach((s, i) => {
        if (s.fn !== 'lookup' || !result.steps[i]?.twice || result.steps[i].options) return;
        const into = i === 0 ? result.start : result.steps[i - 1].value;
        notes.push(`${String(into)} · in ${s.from} twice, first row used (${String(result.steps[i].value)})`);
    });
    // (a value there, not one of the answers: the first is used, said)
    if (choice && own && pick !== '' && !choice.options.includes(pick)) notes.push(`${pick} isn't one of its matches, first one used (${choice.options[0]})`);
    return { value: result.value, ...(notes.length ? { notes } : {}), ...(choice ? { choice } : {}) };
}

/** The same, step by step (Validate's heading and its cell's hover show the trace). */
export function traceTemplateSteps(steps: string, self: unknown, row: Readonly<Record<string, unknown>>, tables: FormulaTables = templateTables()): RowTrace | { failed: string } {
    const reading = readTemplateSteps(steps);
    if (!reading.ok) return { failed: reading.problem };
    return traceRow(reading.chain, { column: name => (valueAsMapped(row, name) ?? null), self, tables });
}

/** A template's variables that have steps: name → its steps, whether its own value is trimmed first, and FX:. */
export interface SteppedVariable { name: string; steps: string; trim: boolean; fx?: boolean }

/**
 * The row with each calculated value ({{FX:…}}) worked out and put in under its name, so `@totalCost` in another
 * variable reads it. Worked out in the order they use each other (a loop is refused before this: templateLoop).
 */
export function withCalculated(variables: readonly SteppedVariable[], row: Readonly<Record<string, unknown>>, tables: FormulaTables = templateTables()): Record<string, unknown> {
    const out: Record<string, unknown> = { ...row };
    const todo = variables.filter(v => v.fx);
    const fxNames = new Set(todo.map(v => v.name));
    for (let pass = 0; todo.length && pass <= variables.length; pass++) {
        for (let i = 0; i < todo.length; i++) {
            const v = todo[i];
            const reading = readTemplateSteps(v.steps);
            const needs = reading.ok ? stepInputs(reading.chain).filter(n => fxNames.has(n) && n !== v.name) : [];
            if (needs.some(n => todo.some(t => t.name === n))) continue;
            const answer = runTemplateSteps(v.steps, '', out, tables, v.name);
            out[v.name] = 'value' in answer ? (answer.value ?? '') : '';
            todo.splice(i--, 1);
        }
    }
    return out;
}

/** One of Validate's rows, asked for: an id the page keeps, and every variable's value as mapped. */
export interface StepsRow { id: number; values: Record<string, string> }

/**
 * Validate's rows through a template's steps (run-batch.controller `template.steps`): for each row, each stepped
 * variable's answer, worked out as the run works it out (template-parser.ts → applyModifiers → runTemplateSteps).
 */
export function stepsForRows(variables: readonly SteppedVariable[], rows: readonly StepsRow[], tables: FormulaTables = templateTables()): Array<{ id: number; answers: Record<string, StepsAnswer> }> {
    return rows.map(r => {
        const answers: Record<string, StepsAnswer> = {};
        const values = withCalculated(variables, r.values, tables);
        for (const v of variables) {
            const own = v.fx ? '' : String(valueAsMapped(r.values, v.name) ?? '');
            // (a pick that is no longer offered fills nothing: judged on the value looked up)
            const typedRow = lookedUpKey(v.name) in values ? { ...values, [lookedUpKey(v.name)]: '' } : values;
            const given = v.fx ? '' : String(r.values[v.name] ?? '');
            const answer = runTemplateSteps(v.steps, v.trim ? given.trim() : given, values, tables, v.name);
            answers[v.name] = v.fx ? answer : markFixed(answer, own, typed => runTemplateSteps(v.steps, typed, typedRow, tables, v.name), probeFor(v.steps), readsBlank(v.steps, values, v.name));
        }
        return { id: r.id, answers };
    });
}

/** What a value is, blank or not, as sent. */
function filled(value: unknown): boolean {
    return value !== null && value !== undefined && String(value).trim() !== '';
}

/**
 * Do the steps read another field that is still blank (`if:@picked=@ordered 'OK'` before picked is typed)? Then the
 * template fills nothing there yet: the value is not `fixed`, the cell or field stays open. Data entry tests a value
 * only once it is typed in (James, 2026-12-18); the run itself sends what the steps give.
 */
export function readsBlank(steps: string, values: Readonly<Record<string, unknown>>, self: string): boolean {
    const reading = readTemplateSteps(steps);
    return reading.ok && stepInputs(reading.chain).some(n => n !== self && !filled(valueAsMapped(values, n)));
}

/** A value someone could type for a variable: its list's first value (`list:'ERROR' 'DIRTY'`), else 1. */
export function probeFor(steps: string): string {
    const offer = rules.listOffer(steps);
    return offer && offer.values && offer.values.length ? String(offer.values[0]) : '1';
}

/**
 * The answer, marked `fixed` when the steps fill the value whatever is typed in the cell: typing something else gives the
 * same value (`list:'ERROR' 'DIRTY' | if:@picked=@ordered 'OK'` on a full pick). A default for a blank (`if:blank 'SG'`)
 * is not fixed: what is typed is sent. Nor is a step that changes what is typed (`upper`), nor one that fails.
 */
export function markFixed(answer: StepsAnswer, own: string, run: (typed: string) => StepsAnswer, probe: string, waiting = false): StepsAnswer {
    // (a lookup with several answers is the user's to pick)
    if (waiting || 'failed' in answer || !filled(answer.value) || answer.choice) return answer;
    const other = run(own.trim() === '' ? probe : '');
    return !('failed' in other) && String(other.value) === String(answer.value) ? { ...answer, fixed: true } : answer;
}
