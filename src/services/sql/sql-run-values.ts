// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * SQL endpoints (dobermann#75): the values a query's {{variables}} take when it runs. A small part of Argot, because a
 * query only reads (James, 2026-12-21: "a limited set of features… just providing a prompt for a few data inputs"):
 *
 *  - an input, {{SkuPrefix}} or {{FromDate:date}}: asked for when Run is pressed (text, number, date, date and time);
 *  - a generated date: {{A8:date}} today, {{A8:yesterday}}, {{A8:datetime}} now;
 *  - an environment variable, {{ENV:Site}}.
 *
 * No rules, formulas, sequences or paging. Every value is sent as text and the database reads it as the type the query
 * compares it with (a date against a timestamp, a number against an integer): checked against PostgreSQL.
 */
import { bindSqlVariables } from './sql-variables';
import { checkReadOnlySql } from './sql-guard';
import { SqlTextError } from './sql-text';

export type SqlInputType = 'string' | 'number' | 'date' | 'datetime';

export interface SqlInput {
    /** What is inside the braces, the key its value is given under. */
    key: string;
    /** The name shown when it is asked for. */
    name: string;
    type: SqlInputType;
}

const INPUT_TYPES: Record<string, SqlInputType> = { string: 'string', text: 'string', number: 'number', date: 'date', datetime: 'datetime' };

const GENERATED = new Set(['a8:date', 'a8:yesterday', 'a8:datetime']);

/** The query's inputs, in the order they first appear, or the first variable it can't use. */
export function sqlInputs(sql: string): { inputs: SqlInput[] } | { error: string } {
    const { variables } = bindSqlVariables(sql);
    const inputs: SqlInput[] = [];
    for (const key of variables) {
        const lower = key.toLowerCase();
        if (lower.startsWith('env:')) continue;
        if (lower.startsWith('a8:')) {
            if (!GENERATED.has(lower)) return { error: `{{${key}}} isn't used in SQL: today's date, yesterday's date and now are` };
            continue;
        }
        const m = /^([A-Za-z_][\w.-]*)\s*(?::\s*([A-Za-z]+))?\s*$/.exec(key);
        if (!m) return { error: `{{${key}}}: an SQL variable is a name, and a type if it isn't text ({{FromDate:date}})` };
        const type = m[2] ? INPUT_TYPES[m[2].toLowerCase()] : 'string';
        if (!type) return { error: `{{${key}}}: the type is text, number, date or datetime` };
        inputs.push({ key, name: m[1], type });
    }
    return { inputs };
}

/** A local date as YYYY-MM-DD. */
function day(d: Date): string {
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** What a typed value must look like, by type; undefined when it does. */
export function inputProblem(input: SqlInput, value: string): string | undefined {
    const v = value.trim();
    if (input.type === 'number' && !/^-?\d+(\.\d+)?$/.test(v)) return `${input.name} is a number`;
    if (input.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return `${input.name} is a date: YYYY-MM-DD`;
    if (input.type === 'datetime' && (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(v) || isNaN(Date.parse(v)))) return `${input.name} is a date and time: YYYY-MM-DD HH:MM`;
    return undefined;
}

/**
 * Every {{variable}}'s value for one run, keyed as runReadOnlySql takes them, or what is missing. `typed`: the inputs'
 * values, by key, as the user gave them.
 */
export function sqlRunValues(
    sql: string,
    environment: { name: string; variables?: Record<string, string> },
    typed: Record<string, string>,
    now: Date = new Date()
): { values: Record<string, string> } | { error: string } {
    const { variables } = bindSqlVariables(sql);
    const values: Record<string, string> = {};
    for (const key of variables) {
        const lower = key.toLowerCase();
        if (lower.startsWith('env:')) {
            const name = key.slice(4).trim();
            const value = environment.variables?.[name];
            if (value === undefined) return { error: `${environment.name} has no variable ${name}` };
            values[key] = value;
        } else if (lower === 'a8:date') {
            values[key] = day(now);
        } else if (lower === 'a8:yesterday') {
            values[key] = day(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
        } else if (lower === 'a8:datetime') {
            values[key] = now.toISOString();
        } else if (lower.startsWith('a8:')) {
            return { error: `{{${key}}} isn't used in SQL` };
        } else {
            if (!(key in typed)) return { error: `No value for {{${key}}}` };
            values[key] = typed[key].trim();
        }
    }
    return { values };
}

/** The fields the inputs are asked for in, when Run is pressed. */
export function sqlInputFields(inputs: SqlInput[], previous: Record<string, string> = {}): Array<{ id: string; type: 'text' | 'number'; label: string; value?: string; placeholder?: string; autoFocus?: boolean; validate?: { required: boolean; pattern?: string; message?: string } }> {
    return inputs.map((input, i) => ({
        id: input.key,
        type: input.type === 'number' ? 'number' as const : 'text' as const,
        label: input.name,
        ...(previous[input.key] !== undefined ? { value: previous[input.key] } : {}),
        ...(input.type === 'date' ? { placeholder: 'YYYY-MM-DD' } : input.type === 'datetime' ? { placeholder: 'YYYY-MM-DD HH:MM' } : {}),
        ...(i === 0 ? { autoFocus: true } : {}),
        validate: {
            required: true,
            ...(input.type === 'date' ? { pattern: '^\\d{4}-\\d{2}-\\d{2}$', message: 'YYYY-MM-DD' } : {}),
            ...(input.type === 'datetime' ? { pattern: '^\\d{4}-\\d{2}-\\d{2}[T ]\\d{2}:\\d{2}', message: 'YYYY-MM-DD HH:MM' } : {})
        }
    }));
}

/**
 * The editor's check as a query is typed: what Run would refuse, and on which line. The read-only check first, then
 * its variables (inside quotes, no name, a type or a generated value a query can't use).
 */
export function checkSqlQuery(sql: string): { ok: true } | { ok: false; reason: string; line?: number } {
    const verdict = checkReadOnlySql(sql);
    if (!verdict.ok) return verdict;
    try {
        const found = sqlInputs(sql);
        if ('error' in found) {
            const key = /\{\{([^{}]*)\}\}/.exec(found.error)?.[1];
            const at = key === undefined ? -1 : sql.indexOf(`{{${key}`);
            return { ok: false, reason: found.error, ...(at >= 0 ? { line: sql.slice(0, at).split('\n').length } : {}) };
        }
    } catch (e) {
        if (e instanceof SqlTextError) return { ok: false, reason: e.message, ...(e.line ? { line: e.line } : {}) };
        throw e;
    }
    return { ok: true };
}
