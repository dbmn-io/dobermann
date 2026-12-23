// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Steps saved in 0.5.0 as formulas (dobermann#30): a column's functions
 * (`ColumnFn[]`, column-functions.ts) and a calculated column's start and steps (calc-steps.ts). A
 * saved query must open and give the same values after conversion: each old step becomes the formula
 * step whose engine call is the same (formula-convert.test.ts runs both on the engine).
 *
 * The renames: plus, minus, times, divide → add, subtract, multiply, divide; ltrimZeros → dropzeros;
 * breaks → oneline; jointext → join; pct → pctfrom. The five retired steps:
 * - Subtract from, `x | subfrom:o`: the chain restarts from o, the chain so far in brackets:
 *   `o | subtract:(x)` (no bracket when x is only a column or a value). When the chain so far already
 *   has a bracket (one level only), it is `subtract:o | multiply:-1`, the same number.
 * - Divide into, likewise with `divide`. With a bracket already in the chain so far there is no
 *   other way to write it, so it isn't converted (the caller keeps the saved steps, which still run).
 * - If it is (exact) → `if:=='a' 'b' 'c'` (Otherwise left out when it was empty: the value as it is).
 * - If blank → `if:blank 'x'`. `blank` is the product's one meaning of blank: it also takes a cell
 *   holding only hidden characters, which If blank left as it was.
 * - Translate values → `lookup:table from to`: the table and its columns are saved by id and
 *   written by name.
 */
import { wholeNumber, type ColumnFn, type OtherValue } from '../column-functions/column-functions';
import { formatChain, isSwap, type ChainStart, type FormulaChain, type FormulaStep, type Operand, type SumFn } from './formula-parse';
import { stepOperands } from './formula-eval';

/** Names for what old steps saved by id. */
export interface ConvertNames {
    /** A column's name, by the id a step saved (Query: its column key; a calculated column: `calc:<name>`). */
    column(id: string): string | undefined;
    /** A lookup table's name and its columns, by id. */
    table?(id: string): { name: string; columns: readonly { id: string; name: string }[] } | undefined;
    /** A template's (Map's): a column no variable is, written as an input the chain declares (`description`), or undefined. */
    input?(id: string): string | undefined;
}

/** Where old steps start: a column or a value (a calculated column's start), or the column's own value (`self`). */
export type StepsStart = OtherValue | 'self';

export type Converted = { ok: true; chain: FormulaChain; text: string } | { ok: false; error: string };

const OLD_SUMS: Partial<Record<ColumnFn['fn'], SumFn>> = { plus: 'add', minus: 'subtract', times: 'multiply', divide: 'divide', pct: 'pctfrom' };

const hasBracket = (c: FormulaChain): boolean =>
    c.start.kind === 'bracket' || c.steps.some(s => stepOperands(s).some(o => o.kind === 'bracket'));

/**
 * A column's 0.5.0 functions (or a calculated column's start and steps) as a formula. `valueStart`:
 * the formula may start from a typed value (a calculated column); otherwise a value it restarts from
 * is written in brackets, `(100) | subtract:@x`.
 */
export function stepsToFormula(from: StepsStart, fns: readonly ColumnFn[], names: ConvertNames, opts: { valueStart?: boolean } = {}): Converted {
    class Stop extends Error {}
    const operand = (o: OtherValue): Operand => {
        if (o.col !== undefined) {
            const name = names.column(o.col);
            if (name !== undefined) return { kind: 'column', name };
            const input = names.input?.(o.col);
            if (input !== undefined) return { kind: 'column', name: input, input: { type: 'string' } };
            throw new Stop(`A step uses a column that is no longer there (${o.col})`);
        }
        return typeof o.value === 'number' ? { kind: 'number', value: o.value } : { kind: 'text', value: String(o.value ?? '') };
    };
    const text = (value: string): Operand => ({ kind: 'text', value });
    try {
        let start: ChainStart = from === 'self' ? { kind: 'self' } : operand(from);
        let steps: FormulaStep[] = [];
        /** Subtract from, Divide into: restart from o, the chain so far as what is taken away or divided by. */
        const restart = (fn: 'subtract' | 'divide', o: Operand, label: string) => {
            const soFar: Operand | undefined = start.kind === 'self' ? undefined
                : !steps.length ? start
                    : !hasBracket({ start, steps }) ? { kind: 'bracket', chain: { start, steps } } : undefined;
            if (soFar) {
                start = o.kind === 'column' || opts.valueStart ? o : { kind: 'bracket', chain: { start: o, steps: [] } };
                steps = [{ fn, other: soFar }];
                return;
            }
            // (o − x is (x − o) × −1 exactly; o ÷ x has no such form)
            if (fn === 'subtract') { steps.push({ fn: 'subtract', other: o }, { fn: 'multiply', other: { kind: 'number', value: -1 } }); return; }
            throw new Stop(`${label} can't be written as one formula here: make the part before it a calculated column`);
        };
        for (const f of fns) {
            const sum = OLD_SUMS[f.fn];
            switch (f.fn) {
                case 'trim': case 'upper': case 'lower': case 'text': case 'number': steps.push({ fn: f.fn }); break;
                case 'ltrimZeros': steps.push({ fn: 'dropzeros' }); break;
                case 'breaks': steps.push({ fn: 'oneline' }); break;
                case 'first': case 'last': steps.push({ fn: f.fn, n: wholeNumber(f.n) }); break;
                case 'replace': steps.push({ fn: 'replace', from: f.from, to: f.to }); break;
                case 'round': steps.push({ fn: 'round', places: Math.max(0, Math.floor(Number(f.places)) || 0) }); break;
                case 'jointext': steps.push({ fn: 'join', parts: [{ kind: 'self' }, { kind: 'text', value: f.between }, operand(f)] }); break;
                case 'plus': case 'minus': case 'times': case 'divide': case 'pct': steps.push({ fn: sum!, other: operand(f) }); break;
                case 'subfrom': restart('subtract', operand(f), 'Subtract from'); break;
                case 'divinto': restart('divide', operand(f), 'Divide into'); break;
                case 'ifblank': steps.push({ fn: 'if', test: { op: 'blank' }, then: text(f.use) }); break;
                case 'ifis': steps.push({ fn: 'if', test: { op: '==', value: text(f.is) }, then: text(f.then), ...(f.else === '' ? {} : { otherwise: text(f.else) }) }); break;
                case 'translate': {
                    const t = names.table?.(f.table);
                    if (!t) throw new Stop(`A step uses a lookup table that is no longer there (${f.table})`);
                    const col = (id: string) => {
                        const c = t.columns.find(x => x.id === id);
                        if (!c) throw new Stop(`${t.name} no longer has the column a step uses (${id})`);
                        return c.name;
                    };
                    steps.push({ fn: 'lookup', table: t.name, from: col(f.from), to: col(f.to) });
                    break;
                }
                case 'readnum': steps.push({ fn: 'readnum', as: f.as }); break;
                case 'readdate': steps.push({ fn: 'readdate', as: f.as }); break;
            }
        }
        const chain: FormulaChain = { start, steps };
        return { ok: true, chain, text: formatChain(chain) };
    } catch (e) {
        if (e instanceof Stop) return { ok: false, error: e.message };
        throw e;
    }
}

/** A calculated column saved in 0.5.0 (its start and steps) as a formula; it may start from a typed value. */
export function calcToFormula(calc: { start: OtherValue; steps: readonly ColumnFn[] }, names: ConvertNames): Converted {
    return stepsToFormula(calc.start, calc.steps, names, { valueStart: true });
}

/** Ids for what a formula names, to save it as 0.5.0's steps. */
export interface StepIds {
    column(name: string): string | undefined;
    table?(name: string): { id: string; columns: readonly { id: string; name: string }[] } | undefined;
}

/**
 * A formula as 0.5.0's steps, where it can be written as them exactly (for the move over: a screen not
 * yet on formulas). Not: a bracket; if:blank (wider than If blank); a test other than `=`; Then or
 * Otherwise from a column; length, floor, ceil.
 */
export function formulaToSteps(chain: FormulaChain, ids: StepIds): { ok: true; start: StepsStart; steps: ColumnFn[] } | { ok: false; error: string } {
    class Stop extends Error {}
    const other = (o: Operand): OtherValue => {
        if (o.kind === 'column') {
            const col = ids.column(o.name);
            if (col === undefined) throw new Stop(`No column called ${o.name}`);
            return { col };
        }
        if (o.kind === 'bracket') throw new Stop('A bracket has no step of its own');
        return { value: o.value };
    };
    const plain = (o: Operand | undefined): string => {
        if (!o || (o.kind !== 'text' && o.kind !== 'number')) throw new Stop("If it is's values are typed in");
        return String(o.value);
    };
    try {
        const start: StepsStart = chain.start.kind === 'self' ? 'self' : other(chain.start);
        const steps: ColumnFn[] = chain.steps.map((s): ColumnFn => {
            switch (s.fn) {
                case 'trim': case 'upper': case 'lower': case 'text': case 'number': return { fn: s.fn };
                case 'dropzeros': return { fn: 'ltrimZeros' };
                case 'oneline': return { fn: 'breaks' };
                case 'first': case 'last': return { fn: s.fn, n: s.n };
                case 'replace': return { fn: 'replace', from: s.from, to: s.to };
                case 'round': return { fn: 'round', places: s.places };
                case 'join': {
                    // (the old step is the value, one text between, one more value: any other join has no step of its own)
                    const [first, between, last] = s.parts;
                    if (s.parts.length !== 3 || first.kind !== 'self' || between.kind !== 'text' || last.kind === 'self') throw new Stop('join with these values has no step of its own');
                    return { fn: 'jointext', between: between.value, ...other(last) };
                }
                case 'add': return { fn: 'plus', ...other(s.other) };
                case 'subtract': return { fn: 'minus', ...other(s.other) };
                case 'multiply': return { fn: 'times', ...other(s.other) };
                case 'divide': return { fn: 'divide', ...other(s.other) };
                case 'pctfrom': return { fn: 'pct', ...other(s.other) };
                case 'if': {
                    if (s.test.op !== '==' || !('value' in s.test) || s.test.left) throw new Stop(`if:${s.test.op} has no step of its own`);
                    const is = plain(s.test.value);
                    const otherwise = s.otherwise ? plain(s.otherwise) : '';
                    // (If it is's empty Is meets a blank differently, and its empty Otherwise means "as it is")
                    if (is === '' || (s.otherwise && otherwise === '')) throw new Stop("if with empty text has no step of its own");
                    return { fn: 'ifis', is, then: plain(s.then), else: otherwise };
                }
                case 'lookup': {
                    if (!isSwap(s.keys)) throw new Stop('A lookup on other fields has no step of its own');
                    const t = ids.table?.(s.table);
                    const from = t?.columns.find(c => c.name === s.from);
                    const to = t?.columns.find(c => c.name === s.to);
                    if (!t || !from || !to) throw new Stop(`No lookup table ${s.table} with ${s.from} and ${s.to}`);
                    return { fn: 'translate', table: t.id, from: from.id, to: to.id };
                }
                case 'readnum': return { fn: 'readnum', as: s.as };
                case 'readdate': return { fn: 'readdate', as: s.as };
                case 'length': case 'floor': case 'ceil': case 'list': case 'pad': throw new Stop(`${s.fn} has no step of its own`);
            }
        });
        return { ok: true, start, steps };
    } catch (e) {
        if (e instanceof Stop) return { ok: false, error: e.message };
        throw e;
    }
}
