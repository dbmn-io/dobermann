// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The values a Postman pre-request script sets, carried into the endpoint's template as Argot
 * (dbmn-platform#482). A collection's requests often hold `{{ItemId}}` in the body and set its value
 * in the script; the script is not imported, so the body arrived with variables and no values.
 *
 * Nothing is run. Two shapes of line are read, and every other line is left alone:
 *
 *   pm.variables.set("OrderType", "ASR")                      → {{OrderType | if:blank 'ASR'}}
 *       (also pm.environment / pm.globals / pm.collectionVariables; a number or true/false too)
 *       The value is the default: a column mapped to it in Run Batch, or a value typed in Run API, wins.
 *
 *   pm.environment.set('today', moment().format("DDMMYY"))    → {{A8:date DDMMYY}}
 *   …set('day+1', moment().add(1, "days").startOf("day").format("YYYY-MM-DDTHH:mm:ss.S"))
 *                                                             → {{A8:date YYYY-MM-DD +1d}}T00:00:00.0
 *       moment() with add / subtract / startOf('day') / format: today's date, shifted. After
 *       startOf('day') the time is midnight, written as it is. A format with a time and no
 *       startOf('day') is a datetime: {{A8:datetime 'YYYY-MM-DD HH:mm'}}.
 *
 * A date is generated in UTC, as every A8 value is; Postman's was the computer's own (dobermann#59).
 *
 * A variable whose name Argot cannot read (`{{day+1}}`: a `+`) and whose value was not read is
 * renamed (`{{day_plus_1}}`): left as it was, the template would not see it as a variable at all.
 *
 * Pure logic: no vscode APIs.
 */

/** A value the script sets from today's date. */
export interface ScriptDate {
    /** Argot's shift, `+1d`; empty for none. */
    shift: string;
    /** Moment's format, as written. */
    format: string;
    startOfDay: boolean;
}

export interface ScriptValues {
    /** name → the text it is set to */
    literals: Record<string, string>;
    /** name → the date it is set to */
    dates: Record<string, ScriptDate>;
}

export interface ScriptApplied {
    text: string;
    /** Variables given the script's value. */
    filled: string[];
    /** Variables renamed so the template can read them: [was, now]. */
    renamed: Array<[string, string]>;
}

const SET = /pm\.(?:variables|environment|globals|collectionVariables)\.set\(\s*(['"])([^'"]+)\1\s*,\s*([\s\S]*?)\s*\)\s*;?\s*$/;
const TEXT = /^(['"])((?:(?!\1)[^\\\n])*)\1$/;
const PLAIN = /^(?:-?\d+(?:\.\d+)?|true|false)$/;
const MOMENT = /^moment\(\)((?:\s*\.\s*[a-zA-Z]+\([^()]*\))*?)\s*\.\s*format\(\s*\(?\s*(['"])([^'"]*)\2\s*\)?\s*\)$/;
const CALL = /\.\s*([a-zA-Z]+)\(([^()]*)\)/g;
const UNITS: Record<string, string> = {
    day: 'd', days: 'd', d: 'd', week: 'w', weeks: 'w', w: 'w', month: 'M', months: 'M', M: 'M',
    year: 'y', years: 'y', y: 'y', hour: 'h', hours: 'h', h: 'h', minute: 'm', minutes: 'm', m: 'm'
};

/** The values a script sets, a line at a time. Later lines win; a line not understood changes nothing. */
export function readScript(script: string | string[] | undefined, into: ScriptValues = { literals: {}, dates: {} }): ScriptValues {
    const lines = Array.isArray(script) ? script : String(script ?? '').split('\n');
    for (const raw of lines) {
        const line = String(raw).trim();
        if (!line || line.startsWith('//')) continue;
        const set = SET.exec(line);
        if (!set) continue;
        const name = set[2].trim();
        const value = set[3].trim();
        const text = TEXT.exec(value);
        delete into.literals[name];
        delete into.dates[name];
        if (text) into.literals[name] = text[2];
        else if (PLAIN.test(value)) into.literals[name] = value;
        else {
            const date = readMoment(value);
            if (date) into.dates[name] = date;
        }
    }
    return into;
}

function readMoment(value: string): ScriptDate | null {
    const m = MOMENT.exec(value);
    if (!m) return null;
    let startOfDay = false;
    const shifts: string[] = [];
    let call: RegExpExecArray | null;
    CALL.lastIndex = 0;
    while ((call = CALL.exec(m[1])) !== null) {
        const args = call[2].split(',').map(a => a.trim().replace(/^['"]|['"]$/g, ''));
        if (call[1] === 'startOf' && /^(day|date|d)$/.test(args[0])) startOfDay = true;
        else if ((call[1] === 'add' || call[1] === 'subtract') && /^\d+$/.test(args[0]) && UNITS[args[1]]) {
            if (Number(args[0]) > 0) shifts.push(`${call[1] === 'add' ? '+' : '-'}${Number(args[0])}${UNITS[args[1]]}`);
        } else return null;
    }
    // Argot takes one shift. (Two, or a shift of hours on a date at midnight, are left to the user.)
    if (shifts.length > 1) return null;
    if (startOfDay && shifts[0] && /[hm]$/.test(shifts[0])) return null;
    return { shift: shifts[0] ?? '', format: m[3], startOfDay };
}

const DATE_TOKENS = /YYYY|YY|MM|DD/g;
const TIME_TOKENS = /HH|hh|mm|ss|SSS|SS|S|A/g;

/** The Argot a date becomes, or null when its format is one Argot does not write. */
export function dateToArgot(date: ScriptDate): string | null {
    const format = date.format;
    // Words moment writes that Argot does not (a month's name, a day's, a week, an offset)
    if (/[A-Za-z]/.test(format.replace(DATE_TOKENS, '').replace(TIME_TOKENS, '').replace(/T/g, ''))) return null;
    const hasTime = /HH|hh|mm|ss|S|A/.test(format.replace(DATE_TOKENS, ''));
    const shift = date.shift ? ` ${date.shift}` : '';
    const quoted = (f: string) => (/\s/.test(f) ? `'${f}'` : f);
    if (!hasTime) return `{{A8:date ${quoted(format)}${shift}}}`;
    if (date.startOfDay) {
        // Midnight: the date is generated, the time is written as it is
        const at = format.search(/[^YMD\-/.\s]/);
        const datePart = format.slice(0, at).replace(/\s+$/, '');
        const rest = format.slice(datePart.length);
        if (!datePart || /YYYY|YY|MM|DD/.test(rest)) return null;
        const zeros = rest.replace(/hh/g, '12').replace(/HH|mm|ss/g, '00').replace(/SSS/g, '000').replace(/SS/g, '00').replace(/S/g, '0').replace(/A/g, 'AM');
        return `{{A8:date ${quoted(datePart)}${shift}}}${zeros}`;
    }
    // Now, to the second (Argot writes milliseconds as SSS only)
    if (/S/.test(format.replace(/SSS/g, ''))) return null;
    return `{{A8:datetime ${quoted(format)}${shift}}}`;
}

/** A name Argot reads: letters, digits, spaces, `-`, `_` and `.`, not starting with a digit or a dot. */
function readableName(name: string): string {
    const next = name.replace(/\+/g, '_plus_').replace(/[^a-zA-Z0-9\s\-_.]/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
    return /^[0-9.]/.test(next) ? `v_${next}` : (next || 'value');
}

/** `text` (a body, a query value) with each bare `{{name}}` the script sets given its value. */
export function applyScriptValues(text: string, values: ScriptValues): ScriptApplied {
    const filled = new Set<string>();
    const renamed = new Map<string, string>();
    const out = String(text ?? '').replace(/\{\{([^{}]+)\}\}/g, (whole: string, inner: string) => {
        const name = inner.trim();
        // Only a bare name: one that already says its type or its steps is the user's own Argot
        if (/[:|]/.test(name)) return whole;
        const date = values.dates[name];
        const argot = date ? dateToArgot(date) : null;
        if (argot) { filled.add(name); return argot; }
        const readable = /^[a-zA-Z_\-\s][a-zA-Z0-9\s\-_.]*$/.test(name) ? name : readableName(name);
        const literal = values.literals[name];
        // (a value holding a quote or another variable can't be written as a default: left for the user)
        if (literal !== undefined && literal !== '' && !/['"\\{}]/.test(literal)) {
            filled.add(name);
            if (readable !== name) renamed.set(name, readable);
            return `{{${readable} | if:blank '${literal}'}}`;
        }
        if (readable !== name) { renamed.set(name, readable); return `{{${readable}}}`; }
        return whole;
    });
    return { text: out, filled: Array.from(filled), renamed: Array.from(renamed.entries()) };
}
