// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Samples made up for the formula builder's table (#30, James 2026-12-04: "have a generate sample data… based on the
 * data type and the functions that are being used"). A few values a variable of this type could be given, the ordinary
 * ones first and then the awkward ones a step has to cope with: blank, spaces round it, mixed capitals, too long, not a
 * number. A list or lookup step adds one of its values and one that isn't. Only ever samples: nothing is saved or sent.
 */
import { isSwap, parseFormula, type FormulaStep } from '../services/formula';

export interface SampleAsk {
    /** The variable's type: string, number, boolean, date or datetime. */
    dataType: string;
    /** Its checks as the reader gives them: `int`, `>0`, `3..10`. */
    checks?: readonly string[];
    /** The formula as it stands: its steps say what to try. */
    chain?: string;
    /** A list or lookup step's table: its values, by table name and column name. */
    tables?: ReadonlyArray<{ name: string; columns: ReadonlyArray<{ id: string; name: string }>; rows: ReadonlyArray<Record<string, string>> }>;
    /** Values already in the table: not made again. */
    have?: readonly string[];
    /** Today, for dates (tests give one). */
    today?: Date;
}

/** How many a press of Generate adds. */
export const SAMPLES_AT_A_TIME = 6;

const pad = (n: number): string => String(n).padStart(2, '0');

/** The length rule (`3..10`, `3..`, `5`), as min and max; none when there is no such rule. */
function lengthRule(checks: readonly string[]): { min: number; max: number } | undefined {
    for (const c of checks) {
        const m = /^(\d+)(?:\.\.(\d+)?)?$/.exec(c);
        if (!m) continue;
        const min = Number(m[1]);
        const max = m[2] !== undefined ? Number(m[2]) : c.includes('..') ? Infinity : min;
        return { min, max };
    }
    return undefined;
}

/** A word of exactly n characters. */
const ofLength = (n: number): string => 'ABCDEFGHJK0123456789'.repeat(Math.ceil(Math.max(n, 1) / 20)).slice(0, n);

/** The values a list or lookup step accepts, from its own quoted values or its table's column. */
function listValues(steps: readonly FormulaStep[], tables: SampleAsk['tables']): string[] {
    for (const s of steps) {
        const step = s as FormulaStep & { values?: string[]; table?: string; column?: string; from?: string };
        if (step.fn !== 'list' && step.fn !== 'lookup') continue;
        if (Array.isArray(step.values) && step.values.length) return step.values.map(String);
        const t = (tables ?? []).find(x => x.name.toLowerCase() === String(step.table ?? '').toLowerCase());
        if (s.fn === 'lookup' && !isSwap(s.keys)) continue;   // (its own value is a pick, not what is looked up)
        const colName = step.fn === 'lookup' ? step.from : step.column;
        const col = t && (t.columns.find(c => c.name.toLowerCase() === String(colName ?? '').toLowerCase()) ?? (t.columns.length === 1 ? t.columns[0] : undefined));
        if (t && col) return t.rows.map(r => r[col.id]).filter((v): v is string => typeof v === 'string' && v !== '');
    }
    return [];
}

/** Samples for a variable: its type, rules and steps. Up to SAMPLES_AT_A_TIME, none already in `have`. */
export function generateSamples(ask: SampleAsk): string[] {
    const checks = ask.checks ?? [];
    const steps = ask.chain ? parseFormula(ask.chain, { self: true }).chain?.steps ?? [] : [];
    const fns = new Set(steps.map(s => s.fn));
    const now = ask.today ?? new Date();
    const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const out: string[] = [];

    // A list or lookup: one it holds, another, and one it doesn't
    const listed = listValues(steps, ask.tables);
    if (listed.length) out.push(listed[0], listed[Math.min(1, listed.length - 1)].toLowerCase(), 'XYZ');

    switch (ask.dataType) {
        case 'number': {
            const int = checks.includes('int');
            // (a lower limit, >0 or >=5: the first value it refuses, 0 or 4)
            const floor = checks.map(c => /^>(=?)(-?\d+(?:\.\d+)?)$/.exec(c)).find(Boolean);
            out.push(int ? '12' : '12.5', int ? '1428' : '3.14159');
            out.push(floor ? String(floor[1] ? Number(floor[2]) - 1 : Number(floor[2])) : '-3');
            out.push(' 7 ', '1,428', '', 'abc');
            break;
        }
        case 'date':
            out.push(day, `${now.getFullYear()}-02-30`, `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()}`, ` ${day} `, '');
            break;
        case 'datetime':
            out.push(`${day}T${pad(now.getHours())}:${pad(now.getMinutes())}:00`, day, `${day} 25:00`, '');
            break;
        case 'boolean':
            out.push('true', 'false', 'TRUE', 'yes', '');
            break;
        default: {
            const len = lengthRule(checks);
            // (the shortest and longest it takes, then one too long; first:N and a length rule are what it trips)
            const firstN = steps.map(s => (s as FormulaStep & { n?: number }).fn === 'first' ? (s as FormulaStep & { n?: number }).n : undefined).find(n => typeof n === 'number');
            const word = len ? ofLength(Math.max(len.min, Math.min(6, len.max))) : 'ABC123';
            out.push(word, '  abc 123  ', 'Mixed Case Value', '');
            if (len && Number.isFinite(len.max)) out.push(ofLength(len.max + 1));
            else if (typeof firstN === 'number') out.push(ofLength(firstN + 4));
            else out.push('A-VERY-LONG-VALUE-0123456789-ABCDEFGHIJ');
            if (len && len.min > 1) out.push(ofLength(len.min - 1));
            // (a number step on text: a number written as text, and one that isn't)
            if (['add', 'subtract', 'multiply', 'divide', 'round', 'sum'].some(f => fns.has(f as FormulaStep['fn']))) out.push('42', '1,428');
        }
    }
    const have = new Set(ask.have ?? []);
    const seen = new Set<string>();
    return out.filter(v => !have.has(v) && !seen.has(v) && (seen.add(v), true)).slice(0, SAMPLES_AT_A_TIME);
}
