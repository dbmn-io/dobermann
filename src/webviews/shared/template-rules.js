// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The one reader of a template variable's spelling, and the one verdict on a value (dobermann#29, #30).
 *
 * Until 2026-12-01 a variable's type and rules were read three times: by the host (modifier-parser.ts,
 * json-template-parser.ts, template-parser.ts), by the body editor (template-completions.js) and by Run Batch's
 * Validate (dt-data-entry-grid.js). They disagreed: a row passed Validate and was refused when sent, or was marked
 * Invalid when the run would have sent it. Now all three read with this file and judge a value with it.
 *
 * THE SPELLING (#30): `{{ name : type extras | step | step | flag }}`
 *  - The type and its extras, after a space, in any order: `string 3`, `string 3..`, `string ..10`, `string 5..100`;
 *    `number >0 <=100 int`, `number 1..999`; `date iso +2d`; `list reasoncodes code`, `list sites`,
 *    `list 'EA' 'SET' 'BOX'` (values in single quotes); `lookup uom tms wms`.
 *  - Steps, in the order written: `| upper`, `| round:2`, `| if:blank 'EA'`, `| lookup:uom tms wms`.
 *  - Flags, last: `| opt`, `| null`, `| asString`, `| noTrim`.
 *  - Every old spelling is still read (`|3`, `|3-`, `|-10`, `|5-100`, `|>0`, `|int`, `|rnd(2)`, `:date:iso`, `|+2d`,
 *    `|ifblank:'x'`, `list|uom:wms`, `lookup|uom:tms>wms`, `A8:sequence:local`, `A8:datetime:iso`), and the reading
 *    says how to write it now (`converts`, `newContent`), for the editor's hint.
 *
 * THE CHAIN: whichever way it was written, a variable's rules are given on as one pipe-separated chain (the
 * `formatModifier` the host has always passed around): `5-100|upper`, `>0|<=100|int`, `iso|+2d`, `list:uom:wms`,
 * `lookup:uom:tms>wms|if:blank 'EA'`, `list:'EA' 'SET'`. Old and new spellings give the same chain.
 *
 * THE VERDICT (applyModifiers), in the order #30 gives: steps as written, then the type reads the result, then its
 * checks; format and flags are the caller's (opt and null act on a blank that is left after the steps).
 *
 * Pure: no page, no host. window.TemplateRules in a page (load lookup-value.js first where lookups are judged);
 * module.exports for the host (modifier-parser.ts, modifier-executor.ts re-export it typed) and the tests.
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    }
    if (root && typeof root === 'object') {
        root.TemplateRules = api;
    }
}(typeof window !== 'undefined' ? window : this, function () {
    'use strict';

    /** The types a variable can be. (list and lookup are steps since #30, James 2026-12-01: `| list:uom wms`.) */
    const TYPES = ['string', 'number', 'boolean', 'date', 'datetime'];
    /** The types a template can name, as the run has always said them. */
    const DATA_TYPES = ['string', 'number', 'boolean', 'date', 'datetime'];
    /** The words a boolean is read as (boolean-words.ts re-exports these). */
    const BOOLEAN_TRUE = ['true', 'yes', 'y', '1', 'on', 'active', 'enabled'];
    const BOOLEAN_FALSE = ['false', 'no', 'n', '0', 'off', 'inactive', 'disabled'];
    const FLAGS = ['opt', 'null', 'asstring', 'notrim'];
    /**
     * A flag says how the key is sent, never what the value is or becomes: written after the type, with its checks
     * (James, 2026-12-02: "a param of the type, not a chain": {{code:string ..10 opt}}, {{qty:number >=0 null}}).
     * The old place, after a pipe ({{code:string | opt}}), still runs, said with how it is written now.
     */
    const FLAG_WORDS = { opt: 'opt', null: 'null', asstring: 'asString', notrim: 'noTrim' };
    function flagWord(word) { return FLAG_WORDS[String(word).toLowerCase()] || null; }
    const DATE_MATH = /^([+-])(\d+)([dwMyhm])$/;
    const NUM = '-?\\d+(?:\\.\\d+)?';
    const COMPARE = new RegExp('^(>=|<=|>|<)(' + NUM + ')$');
    /** A number's check against another variable of the row: `number <=@ordered` (James, 2026-12-16). */
    const COMPARE_REF = /^(>=|<=|>|<)@([A-Za-z_][\w.\-]*)$/;
    const RANGE = new RegExp('^(' + NUM + ')?\\.\\.(' + NUM + ')?$');
    const DATE_FORMAT_WORDS = ['iso', 'date', 'time', 'local'];
    const DATE_FORMAT_TOKENS = /YYYY|YY|MM|DD|HH|hh|mm|ss|SSS/;
    const SEQUENCE_WORDS = ['local', 'global', 'parent'];

    // =========================================================================
    // Reading text: pipes, words and quotes
    // =========================================================================

    /** `text` split on `sep` where it isn't in single quotes or brackets. */
    function splitTop(text, sep) {
        const parts = [];
        let current = '';
        let quoted = false;
        let depth = 0;
        for (const ch of String(text)) {
            if (ch === "'") quoted = !quoted;
            else if (!quoted && ch === '(') depth++;
            else if (!quoted && ch === ')') depth = Math.max(0, depth - 1);
            if (ch === sep && !quoted && depth === 0) {
                parts.push(current);
                current = '';
                continue;
            }
            current += ch;
        }
        parts.push(current);
        return parts;
    }

    /** Where `ch` first is in `text`, outside single quotes and brackets; -1 when it isn't. */
    function indexOfTop(text, ch) {
        let quoted = false;
        let depth = 0;
        const s = String(text);
        for (let i = 0; i < s.length; i++) {
            const c = s[i];
            if (c === "'") quoted = !quoted;
            else if (!quoted && c === '(') depth++;
            else if (!quoted && c === ')') depth = Math.max(0, depth - 1);
            else if (c === ch && !quoted && depth === 0) return i;
        }
        return -1;
    }

    /** The words of a type's extras: split on spaces (and a comma typed from habit), never inside single quotes. */
    function words(text) {
        const out = [];
        let current = '';
        let quoted = false;
        for (const ch of String(text)) {
            if (ch === "'") quoted = !quoted;
            if (!quoted && (/\s/.test(ch) || ch === ',')) {
                if (current) out.push(current);
                current = '';
                continue;
            }
            current += ch;
        }
        if (current) out.push(current);
        return out;
    }

    function isQuoted(word) { return /^'.*'$/.test(word) && word.length >= 2; }
    function unquote(word) { return isQuoted(word) ? word.slice(1, -1) : word; }
    function quote(text) { return "'" + String(text) + "'"; }

    // =========================================================================
    // A type's extras (after a space), and the old rules after a pipe or colon
    // =========================================================================

    /**
     * One extra of a type, as chain tokens and as it is written now; or what's wrong with it.
     * `old`: the word was written the old way (`3-50`), so the reading says how to write it now.
     */
    /** A date format written in lower case, as the run reads one: yyyy-mm-dd is YYYY-MM-DD (mm after a colon stays minutes). */
    function capitalFormat(format) {
        return String(format).replace(/y+/g, m => m.toUpperCase()).replace(/d+/g, m => m.toUpperCase()).replace(/h+/g, m => m.toUpperCase())
            .replace(/(^|[^:])mm/g, (m, b) => b + 'MM');
    }

    function readExtra(type, word) {
        const low = word.toLowerCase();
        if (type === 'string') {
            if (/^\d+$/.test(word)) return { tokens: [word], now: word };
            const range = /^(\d+)?\.\.(\d+)?$/.exec(word);
            if (range && (range[1] || range[2])) {
                const min = range[1];
                const max = range[2];
                if (min && max && Number(min) > Number(max)) return { error: `Invalid length range: min (${min}) cannot be greater than max (${max})` };
                return { tokens: [min && max ? `${min}-${max}` : min ? `${min}-` : `-${max}`], now: word };
            }
            const dash = /^(\d+)?-(\d+)?$/.exec(word);
            if (dash && (dash[1] || dash[2])) {
                const now = `${dash[1] || ''}..${dash[2] || ''}`;
                if (dash[1] && dash[2] && Number(dash[1]) > Number(dash[2])) return { error: `Invalid length range: min (${dash[1]}) cannot be greater than max (${dash[2]})` };
                return { tokens: [word], now, old: true };
            }
            return { error: `${word} isn't a length: string 3 (exactly 3), string 3.. (3 or more), string ..10 (up to 10), string 5..100` };
        }
        if (type === 'number') {
            if (low === 'int') return { tokens: ['int'], now: 'int' };
            if (COMPARE.test(word) || COMPARE_REF.test(word)) return { tokens: [word], now: word };
            const range = RANGE.exec(word);
            if (range && (range[1] !== undefined || range[2] !== undefined)) {
                if (range[1] !== undefined && range[2] !== undefined && Number(range[1]) > Number(range[2])) return { error: `${word}: the first number is more than the second` };
                const tokens = [];
                if (range[1] !== undefined) tokens.push('>=' + range[1]);
                if (range[2] !== undefined) tokens.push('<=' + range[2]);
                return { tokens, now: word };
            }
            return { error: `${word} isn't a check on a number: number >0, number <=100, number <=@ordered, number 1..999, number int` };
        }
        if (type === 'date' || type === 'datetime') {
            if (DATE_MATH.test(word)) return { tokens: [word], now: word };
            const format = unquote(word);
            // (lower-case letters are never read as a format: the run would send them as written)
            if (/^[ymdhs/\-.:\s]+$/i.test(format) && /y{2,}|d{2}/.test(format)) {
                const now = capitalFormat(format);
                return { error: `${word}: write a date's format in capitals, YYYY-MM-DD (MM is the month, mm the minutes): ${type} ${/\s/.test(now) ? quote(now) : now}` };
            }
            if (DATE_FORMAT_WORDS.indexOf(format.toLowerCase()) >= 0 || DATE_FORMAT_TOKENS.test(format)) {
                return { tokens: [format], now: /\s/.test(format) ? quote(format) : format };
            }
            return { error: `${word} isn't a date format or a shift: ${type} iso, ${type} 'DD/MM/YYYY', ${type} +2d` };
        }
        if (type === 'boolean') return { error: `boolean takes nothing after it: {{name:boolean}}` };
        return { error: `${word} isn't something ${type} takes` };
    }

    /** An old rule written after a pipe that is now a type's extra: its new word, or null when it isn't one. */
    function oldPipedExtra(type, item) {
        if (type === 'string' && /^(\d+|\d+-|-\d+|\d+-\d+)$/.test(item)) {
            const dash = /^(\d+)?-(\d+)?$/.exec(item);
            return dash ? `${dash[1] || ''}..${dash[2] || ''}` : item;
        }
        if (type === 'number' && (item.toLowerCase() === 'int' || COMPARE.test(item) || COMPARE_REF.test(item))) return item.toLowerCase() === 'int' ? 'int' : item;
        if ((type === 'date' || type === 'datetime') && DATE_MATH.test(item)) return item;
        return null;
    }

    /** A pipe's item: flag, step or old rule. Its chain token, how it is written now, and its words if it is old. */
    function readPiped(type, raw) {
        const item = raw.trim();
        const low = item.toLowerCase();
        if (FLAGS.indexOf(low) >= 0) return { token: item, now: item };
        const rnd = /^rnd\((\d+)\)$/i.exec(item);
        if (rnd) return { token: item, now: `round:${rnd[1]}`, old: true };
        if (low.indexOf('ifblank:') === 0) {
            const text = item.slice('ifblank:'.length).trim();
            return isQuoted(text) ? { token: item, now: `if:blank ${text}`, old: true } : { token: item, now: item };
        }
        const extra = oldPipedExtra(type, item);
        if (extra !== null) return { token: item, extra, old: true };
        if ((type === 'date' || type === 'datetime') && (DATE_FORMAT_WORDS.indexOf(low) >= 0 || DATE_FORMAT_TOKENS.test(item))) {
            return { token: item, extra: /\s/.test(item) ? quote(item) : item, old: true };
        }
        return { token: item, now: item };
    }

    /**
     * list or lookup written as a type (#30, James 2026-12-01: they are steps now; the old spellings were beta and are not
     * read): a mistake, said with the step it is now, and the whole suffix written so (`converts`, Quick Fix). The value
     * is text, its other steps first, then the check: `{{uom:list uom wms | if:blank 'EA'}}` is
     * `{{uom:string | if:blank 'EA' | list:uom wms}}`.
     */
    function listLookupAsType(type, after, piped, out) {
        const rest = piped.slice();
        let spec = '';
        const a = String(after || '').trim();
        if (a.startsWith(':')) spec = oldSpecWords(a.slice(1));
        else if (a) spec = words(a).join(' ');
        else if (rest.length && !/^(opt|null|asstring|notrim)$/i.test(rest[0]) && !isStepLike(rest[0])) spec = oldSpecWords(rest.shift());
        const step = `${type}:${spec || (type === 'list' ? 'table column' : 'table from to')}`;
        const flags = rest.filter(p => FLAGS.indexOf(p.toLowerCase()) >= 0);
        const steps = rest.filter(p => FLAGS.indexOf(p.toLowerCase()) < 0).map(p => readPiped('string', p).now || p);
        const now = 'string' + steps.concat([step], flags).map(p => ' | ' + p).join('');
        out.type = 'string';
        out.dataType = 'string';
        out.error = `${type} is a step now, not a type: write | ${step}`;
        if (spec) {
            out.converts.push({ old: [type + (a ? (a.startsWith(':') ? '' : ' ') + a : '')].concat(piped).join(' | '), now });
            out.now = now;
        }
        return out;
    }
    /** A piped item that is a step or a rule, not an old list's table spec (`uom:wms`). */
    function isStepLike(item) {
        return /^(round|if|ifblank|lookup|list|rnd|trim|upper|lower|floor|ceil)\b/i.test(item) || /^[<>]|^\d|^\+|^-/.test(item);
    }

    /** `uom:wms` / `uom:tms>wms` (the old spec after the pipe) as words: `uom wms`, `uom tms wms`. */
    function oldSpecWords(spec) {
        return String(spec).split(/[:>]/).map(s => s.trim()).filter(Boolean).join(' ');
    }

    /** The `@names` a step uses (another variable of the template). */
    function refsIn(text) {
        const found = [];
        const re = /@(?:"([^"]+)"|([A-Za-z_][\w.\-]*))/g;
        let m;
        const s = String(text).replace(/'[^']*'/g, '');
        while ((m = re.exec(s)) !== null) {
            const name = m[1] || m[2];
            if (found.indexOf(name) < 0) found.push(name);
        }
        return found;
    }

    /** A typed value on its own: text in single quotes, or a number. */
    const TYPED_VALUE = /^('[^']*'|-?\d+(\.\d+)?)$/;

    /**
     * Everything after a variable's name and colon: its type, extras, steps and flags.
     * {
     *   type: 'string'|'number'|'boolean'|'date'|'datetime', dataType,
     *   chain: the rules as one pipe-separated chain (the formatModifier),
     *   error: why it can't be used (every row fails on it), else null,
     *   unfinished: a `list ` or `lookup ` with no table yet (a hint while typing; `error` says it too, for the run),
     *   converts: [{ old, now }] each old spelling and how it is written now; now: the whole suffix written now,
     *   refs: the other variables its steps use (@name)
     * }
     * `fx`: an FX: value's, whose chain may start from a typed value.
     */
    function readSuffix(suffix, fx) {
        const out = { type: 'string', dataType: 'string', chain: '', error: null, unfinished: null, converts: [], now: '', refs: [] };
        const s = String(suffix == null ? '' : suffix).trim();
        const segments = splitTop(s, '|');
        const head = segments[0].trim();
        const piped = segments.slice(1).map(p => p.trim()).filter(p => p.length > 0);
        const m = /^([A-Za-z]+)([\s\S]*)$/.exec(head);
        // list and lookup as a type: not read (#30): a mistake, with the step it is written as now (Quick Fix writes it)
        if (m && /^(list|lookup)$/i.test(m[1]) && (!m[2] || /^[\s:]/.test(m[2]))) return listLookupAsType(m[1].toLowerCase(), m[2], piped, out);
        if (!m || TYPES.indexOf(m[1].toLowerCase()) < 0 || (m[2] && !/^[\s:]/.test(m[2]))) {
            const word = m ? m[1] + (m[2] && !/^[\s:]/.test(m[2]) ? m[2].split(/[\s:]/)[0] : '') : head;
            out.error = `Unknown type '${word}'. Valid types: ${DATA_TYPES.join(', ')}`;
            out.badType = word;
            return out;
        }
        const type = m[1].toLowerCase();
        out.type = type;
        out.dataType = type;
        const after = m[2];
        const tokens = [];
        const extrasNow = [];
        const headFlags = [];
        let extrasOld = false;

        if (after.trim().startsWith(':')) {
            // The old way: a rule after the type's colon ({{q:string:3-50}}, {{d:date:iso}}, {{q:number:int}})
            const legacy = after.trim().slice(1).trim();
            if (legacy) {
                tokens.push(legacy);
                const format = /^[ymdhs/\-.:\s]+$/.test(legacy) && /y{2,}|d{2}/.test(legacy) ? capitalFormat(legacy) : legacy;
                const now = type === 'date' || type === 'datetime'
                    ? (DATE_MATH.test(legacy) ? legacy : (/\s/.test(format) ? quote(format) : format))
                    : legacy.split(/\s+/).map(w => { const r = readExtra(type, w); return r.now || w; }).join(' ');
                extrasNow.push(now);
                extrasOld = true;
                out.converts.push({ old: `${type}:${legacy}`, now: `${type} ${now}` });
            }
        } else {
            for (const word of words(after)) {
                const flag = flagWord(word);
                if (flag) {
                    tokens.push(flag);
                    if (headFlags.indexOf(flag) < 0) headFlags.push(flag);
                    continue;
                }
                const extra = readExtra(type, word);
                if (extra.error) { out.error = extra.error; out.badExtra = word; return out; }
                tokens.push(...extra.tokens);
                extrasNow.push(extra.now);
                for (const ref of refsIn(word)) if (out.refs.indexOf(ref) < 0) out.refs.push(ref);
                if (extra.old) {
                    extrasOld = true;
                    out.converts.push({ old: word, now: extra.now });
                }
            }
        }

        const pipedNow = [];
        // (#30: Read number and Read date describe a file: they belong to Run file's Map, never to a template)
        const reads = piped.map(p => /^(readnum|readdate)\b/i.exec(p)).filter(Boolean)[0];
        if (reads) {
            out.error = `${reads[1].toLowerCase()} reads a file: use it on Run file's Map`;
            return out;
        }
        for (const item of piped) {
            const flag = flagWord(item);
            if (flag) {
                tokens.push(item);
                if (headFlags.indexOf(flag) < 0) headFlags.push(flag);
                out.converts.push({ old: '| ' + item, now: `${type} … ${flag}` });
                continue;
            }
            // (an FX: value's chain may start from a typed value, `100 | subtract:@discount`: into the chain in brackets, where
            // a value can always start, so it is never taken for a rule or a date's format; written back as typed)
            if (fx && item === piped[0] && TYPED_VALUE.test(item)) {
                tokens.push(`(${item})`);
                pipedNow.push(item);
                continue;
            }
            const read = readPiped(type, item);
            tokens.push(read.token);
            if (read.extra !== undefined) {
                extrasNow.push(read.extra);
                out.converts.push({ old: '|' + item, now: `${type} ${read.extra}` });
            } else {
                pipedNow.push(read.now);
                if (read.old) out.converts.push({ old: '|' + item, now: '| ' + read.now });
            }
            for (const ref of refsIn(item)) if (out.refs.indexOf(ref) < 0) out.refs.push(ref);
        }
        out.chain = tokens.join('|');
        // (the flags after the type and its checks: James, 2026-12-02; the order of a flag never changes what is sent)
        const flags = headFlags;
        const steps = pipedNow;
        out.now = [type].concat(extrasNow, flags).join(' ') + steps.map(p => ' | ' + p).join('');
        // (the parts, written now: the type, its checks and flags; the steps. Map writes a chain back with them)
        out.head = [type].concat(extrasNow, flags).join(' ');
        out.checks = extrasNow;
        out.steps = steps;
        out.flags = flags;
        if (extrasOld && !out.converts.length) out.converts.push({ old: head, now: [type].concat(extrasNow).join(' ') });
        return out;
    }

    // =========================================================================
    // A8 variables: {{A8:sequence local}}, {{A8:datetime iso}} (and the old colons)
    // =========================================================================

    /**
     * What follows `A8:`, as the run reads it: `sequence:local`, `datetime:iso`, `date:iso|+2d`. The new spelling has
     * spaces (`sequence local`, `datetime iso +2d`); the old colons are read too, with how to write them now.
     * PAGE and SIZE are left as they are (pagination is to be reworked separately).
     */
    function readA8(rest) {
        const text = String(rest == null ? '' : rest).trim();
        const out = { name: 'A8:' + text, base: '', converts: [], now: text, error: null };
        const pipe = indexOfTop(text, '|');
        const head = pipe >= 0 ? text.slice(0, pipe) : text;
        const pipedAll = pipe >= 0 ? splitTop(text.slice(pipe + 1), '|').map(p => p.trim()).filter(Boolean) : [];
        // (steps after the value, `A8:sequence | pad:10`, are the value's, not the A8's: from the first `word:` on, as the
        //  run reads them, splitA8Steps)
        const stepAt = pipedAll.findIndex(p => /^[a-z]+:/i.test(p));
        const piped = stepAt >= 0 ? pipedAll.slice(0, stepAt) : pipedAll;
        const steps = stepAt >= 0 ? pipedAll.slice(stepAt) : [];
        const withSteps = (t, sep) => t + steps.map(x => sep + x).join('');
        const base = (/^[A-Za-z]+/.exec(head) || [''])[0].toLowerCase();
        out.base = base;
        if (base === 'page' || base === 'size') return out;
        const after = head.slice(base.length);
        let extras = [];
        let old = false;
        if (after.trim().startsWith(':')) {
            // (a date's format may hold colons and spaces itself: HH:mm)
            const colonText = after.trim().slice(1).trim();
            extras = base === 'sequence' ? colonText.split(':').map(s => s.trim()).filter(Boolean) : (colonText ? [colonText] : []);
            old = true;
        } else {
            extras = words(after).map(unquote);
        }
        const offsets = piped.filter(p => DATE_MATH.test(p));
        if (piped.length) old = true;
        extras = extras.concat(piped.filter(p => !DATE_MATH.test(p)));
        const written = head.slice(0, base.length);
        if (base === 'sequence') {
            out.name = withSteps('A8:' + [written].concat(extras).join(':'), ' | ');
            out.now = withSteps([written].concat(extras).join(' '), ' | ');
            // (#484: `string` sends the number as text; it was read and dropped)
            out.type = extras.some(e => e.toLowerCase() === 'string') ? 'string' : 'number';
            // (written the old way, the name is as written: the run has always read it so)
            if (old) out.name = 'A8:' + text;
        } else if (base === 'date' || base === 'datetime') {
            // #484: one reading however it is written: spaces round the pipes, the shift before or after the format,
            // several shifts (they add up), a lower-case date format. The name is that reading, so the run sends what
            // the editor shows (`A8:date|+2d|yyyymmdd` sent today; `A8:date | +2 | yyyymmdd` failed the request)
            const pieces = extras;
            const shifts = offsets.slice();
            const formats = [];
            for (const piece of pieces) {
                if (DATE_MATH.test(piece)) shifts.push(piece);
                else if (/^[+-]\d+$/.test(piece)) out.error = out.error || `'${piece}' needs a unit: write ${piece}d for days (h hours, m minutes, w weeks, M months, y years)`;
                else formats.push(dateFormat(piece));
            }
            if (formats.length > 1) out.error = out.error || `One format only: '${formats.join("' and '")}'`;
            // (a letter left over is sent as that letter, `YYYYMMDDD` → 20261215D: it may be meant, so it is said, not refused)
            const bad = formats.length ? badDateFormat(formats[0]) : null;
            if (bad) out.warning = bad;
            out.name = withSteps('A8:' + [written].concat(formats.slice(0, 1)).join(':') + shifts.map(o => '|' + o).join(''), ' | ');
            out.now = withSteps([written].concat(formats.map(f => (/\s/.test(f) ? quote(f) : f)), shifts).join(' '), ' | ');
        } else {
            return out;
        }
        if (out.now !== text && !out.error) out.converts.push({ old: text, now: out.now });
        return out;
    }

    /** A date format written in lower case (`yyyymmdd`, `dd/mm/yyyy`) is the date's: YYYYMMDD (#484: it sent `yyyy15dd`). */
    function dateFormat(format) {
        const letters = String(format).replace(/[^A-Za-z]/g, '');
        if (letters && /^[ymdYMD]+$/.test(letters) && /[ymd]/.test(letters)) return format.replace(/[ymd]/g, c => c.toUpperCase());
        return format;
    }

    /** What is odd about a date format, or null: a date letter left over once its parts are read (`YYYYMMDDD`, #484). */
    function badDateFormat(format) {
        if (/^(iso|local|date|time)$/i.test(format)) return null;
        const left = String(format).replace(/YYYY|SSS|YY|MM|DD|HH|hh|mm|ss/g, '');
        if (/[YMDHhmsS]/.test(left)) return `The format '${format}' has letters left over, sent as they are (YYYYMMDDD sends 20261215D). If you meant the date only, write YYYYMMDD`;
        return null;
    }

    /** The formula's functions (src/services/formula/formula-catalogue.ts), and the old ifblank: a bare name that is none of them declares an input (#30). */
    const STEP_NAMES = ['trim', 'upper', 'lower', 'dropzeros', 'pad', 'first', 'last', 'replace', 'oneline', 'join', 'text', 'length', 'number', 'add', 'subtract',
        'multiply', 'divide', 'pctfrom', 'round', 'floor', 'ceil', 'if', 'lookup', 'list', 'readnum', 'readdate', 'ifblank'];

    // =========================================================================
    // A whole variable: {{ name : type extras | steps | flags }}
    // =========================================================================

    /**
     * The content between `{{` and `}}`. `key`: the JSON key it is the value of (a variable with no name takes it).
     * { kind: 'user'|'a8'|'env'|'object', name, inferred, hasExplicitType, …readSuffix's fields, newContent, error }
     */
    function readContent(content, key, fxRead, inFx) {
        const c = String(content == null ? '' : content).trim();
        const blank = { type: 'string', dataType: 'string', chain: '', error: null, unfinished: null, converts: [], now: '', refs: [] };
        if (c === '') return Object.assign({ kind: 'user', name: key || '', inferred: true, hasExplicitType: false, newContent: c }, blank);
        // (FX: before anything else: its name and type follow the prefix, as A8: and ENV:)
        if (!fxRead && /^FX\s*:/i.test(c)) {
            const fxRest = c.slice(c.indexOf(':') + 1).trim();
            return readContent('FX:' + fxRest, key, true);
        }
        if (c[0] === ':') {
            const read = readSuffix(c.slice(1));
            return Object.assign({ kind: 'user', name: key || '', inferred: true, hasExplicitType: true }, read, { newContent: ':' + read.now }, key ? {} : { keyless: true });
        }
        const colon = indexOfTop(c, ':');
        const pipe = indexOfTop(c, '|');
        if (pipe > 0 && (colon === -1 || pipe < colon)) {
            // {{note | ifblank:'none'}}: text, its name before the pipe
            const name = c.slice(0, pipe).trim();
            const read = readSuffix('string|' + c.slice(pipe + 1), inFx);
            // (a flag is written after the type, so one here gives the name its type: {{note | opt}} is {{note:string opt}})
            return Object.assign({ kind: 'user', name, inferred: false, hasExplicitType: false }, read, { newContent: read.flags && read.flags.length ? name + ':' + read.now : name + read.now.slice('string'.length) });
        }
        if (colon === -1) return Object.assign({ kind: 'user', name: c, inferred: false, hasExplicitType: false, newContent: c }, blank);
        const prefix = c.slice(0, colon).trim();
        const rest = c.slice(colon + 1).trim();
        if (prefix.toLowerCase() === 'object' && rest) {
            // dobermann#74: a business object's place ("{{object: Purchase order}}"): not a value to fill, the
            // object's variant goes here when it runs (business-objects.ts runOf), so nothing to check or map
            return Object.assign({ kind: 'object', name: '', objectName: rest, inferred: false, hasExplicitType: false }, blank, { newContent: 'object: ' + rest });
        }
        if (prefix.toUpperCase() === 'A8') {
            const a8 = readA8(rest);
            return Object.assign({ kind: 'a8', inferred: false, hasExplicitType: true }, blank, { name: a8.name, a8, converts: a8.converts, newContent: 'A8:' + a8.now, error: a8.error });
        }
        if (prefix.toUpperCase() === 'ENV') {
            // (`env:user` is read as ENV:user, and written so: Format and Save put it in capitals. James, 2026-12-18)
            const caps = prefix !== 'ENV' ? { converts: [{ old: prefix + ':', now: 'ENV:' }] } : {};
            return Object.assign({ kind: 'env', name: 'ENV:' + rest, envName: rest, inferred: false, hasExplicitType: false }, blank, caps, { newContent: 'ENV:' + rest });
        }
        if (prefix.toUpperCase() === 'FX') {
            // A calculated value (James, 2026-12-01): {{FX:totalCost:number | @qty | multiply:@unitPrice}}. Worked out
            // from other variables, never mapped; named @totalCost elsewhere. Its chain starts from @x, an input it declares
            // (a bare name: `description`, James 2026-12-01) or a typed value
            const inner = readContent(rest, undefined, false, true);
            const out = Object.assign({}, inner, { fx: true, newContent: 'FX:' + inner.newContent });
            const first = (inner.steps || [])[0] || '';
            const input = /^[A-Za-z_][\w.]*(:[A-Za-z]+)?$/.test(first) && STEP_NAMES.indexOf(first.split(':')[0].toLowerCase()) < 0;
            if (!out.error && inner.kind === 'user' && !input && !/^(@|'|-?\d|\()/.test(first)) {
                out.error = `An FX: value starts from another variable, an input or a value: {{FX:${inner.name || 'name'}:${inner.type} | @qty | multiply:@unitPrice}}`;
            }
            return out;
        }
        const read = readSuffix(rest, inFx);
        return Object.assign({ kind: 'user', name: prefix, inferred: false, hasExplicitType: true }, read, { newContent: prefix + ':' + read.now });
    }

    // =========================================================================
    // The chain as rules (moved from modifier-parser.ts; the shapes it has always given)
    // =========================================================================

    const LU_REPLACED = 'lu is gone: | list:table column checks a value is in a column, | lookup:table from to sends another';

    function ifBlankUnquoted(text) {
        const bare = String(text || '').trim().replace(/^["'](.*)["']$/, '$1').replace(/^["']|["']$/g, '');
        return bare ? `Put the text in quotes: ifblank:'${bare}'` : "ifblank needs the text a blank becomes, in quotes: ifblank:'none'";
    }

    /**
     * The valid values a variable's steps offer (#30, James 2026-12-01: `| list:uom wms`, `| list:'EA' 'SET'`,
     * `| lookup:uom tms wms` (its tms)): the first list or lookup step's table and column, or its values; null for none.
     * Validate's list for a cell (#32) and the Run API dialog's suggestions come from it.
     */
    function listOffer(steps) {
        const list = Array.isArray(steps) ? steps : splitTop(String(steps || ''), '|').map(s => s.trim());
        for (const step of list) {
            const m = /^(list|lookup):\s*([\s\S]*)$/i.exec(String(step).trim());
            if (!m) continue;
            const kind = m[1].toLowerCase();
            // (lookup's keys, `store = @store`, are a word each)
            const ws = words(kind === 'lookup' ? m[2].replace(/\s*=\s*/g, '=') : m[2]);
            if (kind === 'list' && ws.length && ws.every(isQuoted)) return { kind: 'list', table: '', from: '', values: ws.map(unquote) };
            const keys = kind === 'lookup' ? ws.slice(1).filter(w => w.indexOf('=') > 0) : [];
            if (keys.length) {
                // (its keys written out: `tms=@` is the column its own value is in; none of those, it is filled from
                //  other fields, and what it offers is its answers on the row, not these)
                const column = w => w.slice(0, w.indexOf('='));
                const mine = keys.find(w => w.slice(w.indexOf('=') + 1) === '@');
                const last = ws[ws.length - 1];
                return Object.assign({ kind, table: ws[0], from: mine ? column(mine) : '', to: last.indexOf('=') > 0 ? undefined : last, keys: keys.map(column) }, mine ? {} : { filled: true });
            }
            if (!ws.length || ws.some(isQuoted)) continue;
            return kind === 'lookup' ? { kind, table: ws[0], from: ws[1] || '', to: ws[2] } : { kind, table: ws[0], from: ws[1] || '' };
        }
        return null;
    }

    /**
     * Is a chain token a step? Steps are the formula's (src/services/formula, worked out on the host: this file only
     * tells them from the rules): a word, alone or before `:` (`upper`, `round:2`, `if:blank 'x'`, `multiply:@price`),
     * anything with `@` or a bracket, and the old `rnd(2)` and `ifblank:'x'`. Not a flag, a rule (`3-50`, `>0`, `int`,
     * `+2d`), a date's format (`iso`, `HH:mm`) or a list or lookup type's table.
     */
    function isStepToken(token, dataType) {
        const t = String(token).trim();
        const low = t.toLowerCase();
        if (!t || FLAGS.indexOf(low) >= 0) return false;
        if (/^lu:/i.test(t)) return false;
        if (/^ifblank:/i.test(t) || /^rnd\(\d+\)$/i.test(t)) return true;
        // (a number's check against another variable is a check, not a step: `number <=@ordered`)
        if (dataType === 'number' && COMPARE_REF.test(t)) return false;
        if (/@|\(/.test(t)) return true;
        if (dataType === 'number' && low === 'int') return false;
        if (!/^[a-z]+(:|$)/i.test(t)) return false;
        if ((dataType === 'date' || dataType === 'datetime') && (DATE_FORMAT_WORDS.indexOf(low) >= 0 || DATE_FORMAT_TOKENS.test(t))) return false;
        return true;
    }

    /** A step token in the formula's spelling: the old `rnd(2)` is `round:2`, `ifblank:'x'` is `if:blank 'x'`. */
    function stepText(token) {
        const t = String(token).trim();
        const rnd = /^rnd\((\d+)\)$/i.exec(t);
        if (rnd) return `round:${rnd[1]}`;
        if (/^ifblank:/i.test(t)) return `if:blank ${t.slice('ifblank:'.length).trim()}`;
        return t;
    }

    function emptyParsed(raw) {
        return { raw, modifiers: [], applyTrim: true, emptyBehavior: 'default', outputAsString: false, errors: [] };
    }

    /**
     * A chain of rules (everything after the type) as parsed modifiers, as modifier-parser.ts has always given them,
     * plus the steps #30 adds (`kind: 'step'`) and a typed-in list (`values`).
     */
    function parseModifiers(modifierString, dataType) {
        const result = emptyParsed(modifierString);
        if (!modifierString || String(modifierString).trim() === '') return result;
        const parts = splitTop(modifierString, '|').map(s => s.trim()).filter(s => s.length > 0);
        const steps = [];
        for (const part of parts) {
            const low = part.toLowerCase();
            if (low === 'opt') { result.emptyBehavior = 'opt'; continue; }
            if (low === 'null') { result.emptyBehavior = 'null'; continue; }
            if (low === 'asstring') { result.outputAsString = true; continue; }
            if (low.indexOf('lu:') === 0) { result.errors.push(LU_REPLACED); continue; }
            if (isStepToken(part, dataType)) {
                // A step: kept in the order written, for the host to work out (the old ones in the shapes they had)
                if (/^ifblank:/i.test(part)) {
                    const text = part.slice('ifblank:'.length).trim();
                    const quoted = /^'(.*)'$/.exec(text);
                    if (quoted) { result.ifBlank = quoted[1]; steps.push(stepText(part)); }
                    else result.errors.push(ifBlankUnquoted(text));
                    continue;
                }
                steps.push(stepText(part));
                const legacy = parseSingleModifier(part, dataType);
                const fn = (/^[a-z]+/i.exec(part) || ['step'])[0].toLowerCase();
                result.modifiers.push(legacy.modifier ? legacy.modifier : { kind: 'step', type: 'step', fn, text: stepText(part) });
                if (/^if:\s*blank\b/i.test(stepText(part))) result.fillsBlank = true;
                continue;
            }
            const parsed = parseSingleModifier(part, dataType);
            if (parsed.error) result.errors.push(parsed.error);
            else if (parsed.modifier) {
                if (parsed.modifier.kind === 'string' && parsed.modifier.type === 'noTrim') result.applyTrim = false;
                result.modifiers.push(parsed.modifier);
            }
        }
        if (result.ifBlank !== undefined) result.fillsBlank = true;
        // The steps, in the formula's spelling, in the order written: `upper | round:2 | if:blank 'x'`
        if (steps.length) result.steps = steps.join(' | ');
        return result;
    }

    function parseSingleModifier(token, dataType) {
        const low = token.toLowerCase();
        if (dataType === 'string') {
            if (low === 'notrim') return { modifier: { kind: 'string', type: 'noTrim' } };
            if (low === 'upper') return { modifier: { kind: 'string', type: 'upper' } };
            if (low === 'lower') return { modifier: { kind: 'string', type: 'lower' } };
            const exact = /^(\d+)$/.exec(token);
            if (exact) return { modifier: { kind: 'string', type: 'exactLength', length: parseInt(exact[1], 10) } };
            const length = /^(\d+)?-(\d+)?$/.exec(token);
            if (length && (length[1] || length[2])) {
                const min = length[1] ? parseInt(length[1], 10) : undefined;
                const max = length[2] ? parseInt(length[2], 10) : undefined;
                if (min !== undefined && max !== undefined) {
                    if (min > max) return { error: `Invalid length range: min (${min}) cannot be greater than max (${max})` };
                    return { modifier: { kind: 'string', type: 'lengthRange', min, max } };
                }
                if (min !== undefined) return { modifier: { kind: 'string', type: 'minLength', min } };
                return { modifier: { kind: 'string', type: 'maxLength', max } };
            }
            return { error: `Unknown string modifier: ${token}` };
        }
        if (dataType === 'number') {
            if (low === 'int') return { modifier: { kind: 'number', type: 'integer' } };
            if (low === 'floor') return { modifier: { kind: 'number', type: 'floor' } };
            if (low === 'ceil') return { modifier: { kind: 'number', type: 'ceil' } };
            const rnd = /^rnd\((\d+)\)$/i.exec(token);
            if (rnd) {
                const decimals = parseInt(rnd[1], 10);
                if (decimals > 15) return { error: `Round decimals must be between 0 and 15, got: ${decimals}` };
                return { modifier: { kind: 'number', type: 'round', decimals } };
            }
            const cmp = COMPARE.exec(token);
            if (cmp) {
                const type = { '>=': 'greaterOrEqual', '>': 'greaterThan', '<=': 'lessOrEqual', '<': 'lessThan' }[cmp[1]];
                return { modifier: { kind: 'number', type, value: parseFloat(cmp[2]) } };
            }
            const ref = COMPARE_REF.exec(token);
            if (ref) {
                const type = { '>=': 'greaterOrEqual', '>': 'greaterThan', '<=': 'lessOrEqual', '<': 'lessThan' }[ref[1]];
                return { modifier: { kind: 'number', type, ref: ref[2] } };
            }
            return { error: `Unknown number modifier: ${token}` };
        }
        if (dataType === 'date' || dataType === 'datetime') {
            const math = /^([+-])(\d+)([dwMyhm])$/i.exec(token);
            if (math) {
                const amount = parseInt(math[2], 10) * (math[1] === '+' ? 1 : -1);
                const unit = math[3] === 'M' ? 'M' : math[3].toLowerCase();
                return { modifier: { kind: 'dateMath', type: 'dateMath', amount, unit } };
            }
            return { error: `Unknown date modifier: ${token}. Use +2d, -1w, +2M, +1y, +4h, +30m for date math.` };
        }
        if (dataType === 'boolean') {
            return { error: `Boolean type does not support modifiers: ${token}` };
        }
        return { error: `Unknown modifier for type ${dataType}: ${token}` };
    }

    /** Is a chain token a rule (vs a date's format string)? As modifier-parser.ts has always sorted them. */
    function isModifierToken(token, dataType) {
        const low = token.toLowerCase();
        if (FLAGS.indexOf(low) >= 0 && low !== 'notrim') return true;
        if (/^(list|lookup|lu|ifblank):/.test(low)) return true;
        if (isStepToken(token, dataType)) return true;
        if (dataType === 'string') {
            if (low === 'notrim' || low === 'upper' || low === 'lower') return true;
            if (/^\d+$/.test(token) || /^\d+-$/.test(token) || /^-\d+$/.test(token) || /^\d+-\d+$/.test(token)) return true;
        }
        if (dataType === 'number') {
            if (low === 'int' || low === 'floor' || low === 'ceil') return true;
            if (/^rnd\(\d+\)$/i.test(token)) return true;
            if (/^[><]=?(-?\d+|@)/.test(token)) return true;
        }
        if ((dataType === 'date' || dataType === 'datetime') && /^[+-]\d+[dwMyhm]$/.test(token)) return true;
        return false;
    }

    /** A chain with a date's format in it (`iso|+2d`): the format, and the rest as parsed modifiers. */
    function extractModifiersFromFormat(formatModifier, dataType) {
        if (!formatModifier || String(formatModifier).trim() === '') return { modifiers: emptyParsed('') };
        const parts = splitTop(formatModifier, '|').map(s => s.trim()).filter(s => s.length > 0);
        const formatParts = [];
        const modifierParts = [];
        const syntax = [];
        const syntaxParts = [];   // (each one's text as written, so the editor marks exactly it)
        const isDate = dataType === 'date' || dataType === 'datetime';
        for (const part of parts) {
            // A function written without its colon (`list 'EA' 'CH'`, `replace 'kg' ''`) is a syntax error, never a format
            // to put aside (James, 2026-12-01: "syntax MUST be enforced in the template")
            const bare = /^([a-z]+)\s+(\S[\s\S]*)$/i.exec(part);
            if (bare && STEP_NAMES.indexOf(bare[1].toLowerCase()) >= 0) {
                syntax.push(`Syntax error: ${bare[1]} needs a colon before its values: ${bare[1]}:${bare[2]}`);
                syntaxParts.push(part);
                continue;
            }
            if (isModifierToken(part, dataType)) modifierParts.push(part);
            // (only a date has a format: on any other type, what isn't a rule or a step is a mistake)
            else if (isDate) formatParts.push(part);
            else { syntax.push(`Syntax error: ${part} is not a function, a rule or a flag`); syntaxParts.push(part); }
        }
        const modifiers = parseModifiers(modifierParts.join('|'), dataType);
        modifiers.errors = syntax.concat(modifiers.errors);
        if (syntaxParts.length) modifiers.syntaxParts = syntaxParts;
        return {
            formatOnly: formatParts.length > 0 ? formatParts.join('|') : undefined,
            modifiers
        };
    }

    // =========================================================================
    // The verdict on one value
    // =========================================================================

    /** A date value as the calendar day it names, at UTC midnight: YYYY-MM-DD, YYYYMMDD or an ISO date-time. */
    function calendarDate(value) {
        const t = String(value == null ? '' : value).trim();
        const m = /^(\d{4})-?(\d{2})-?(\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(t);
        if (!m) return null;
        const y = Number(m[1]); const mo = Number(m[2]); const d = Number(m[3]);
        const date = new Date(Date.UTC(y, mo - 1, d));
        return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d ? date : null;
    }

    /** A date-time value: as written, and in UTC when it names no zone. */
    function readDateTime(value) {
        let text = String(value == null ? '' : value);
        if (text && !text.endsWith('Z') && !/[+-]\d{2}:?\d{2}$/.test(text)) text += 'Z';
        const date = new Date(text);
        return isNaN(date.getTime()) ? null : date;
    }

    function shiftDate(date, mod) {
        const result = new Date(date.getTime());
        switch (mod.unit) {
            case 'd': result.setUTCDate(result.getUTCDate() + mod.amount); break;
            case 'w': result.setUTCDate(result.getUTCDate() + mod.amount * 7); break;
            case 'M': result.setUTCMonth(result.getUTCMonth() + mod.amount); break;
            case 'y': result.setUTCFullYear(result.getUTCFullYear() + mod.amount); break;
            case 'h': result.setUTCHours(result.getUTCHours() + mod.amount); break;
            case 'm': result.setUTCMinutes(result.getUTCMinutes() + mod.amount); break;
        }
        return result;
    }

    const fail = error => ({ success: false, error });

    /** The type reading the value the steps leave. */
    function readType(value, dataType, plain) {
        if (dataType === 'string') return { success: true, value: String(value) };
        if (dataType === 'number') {
            if (typeof value === 'number') return { success: true, value };
            const text = String(value);
            // (#218: a number written with leading zeros is an identifier, a GTIN or a zip code: kept as written)
            if (plain && /^0\d+/.test(text.trim())) return { success: true, value: text.trim() };
            const n = Number(text);
            return isNaN(n) ? fail(`Invalid number: '${text}'`) : { success: true, value: n };
        }
        if (dataType === 'boolean') {
            const low = String(value).trim().toLowerCase();
            if (BOOLEAN_TRUE.indexOf(low) >= 0) return { success: true, value: true };
            if (BOOLEAN_FALSE.indexOf(low) >= 0) return { success: true, value: false };
            return fail(`Invalid boolean: '${value}'`);
        }
        if (dataType === 'date') {
            const day = calendarDate(value);
            return day ? { success: true, value: day } : fail(`Invalid date: '${value}'`);
        }
        if (dataType === 'datetime') {
            const at = readDateTime(value);
            return at ? { success: true, value: at } : fail(`Invalid date: '${value}'`);
        }
        return { success: true, value };
    }

    function check(value, mod, opts) {
        if (mod.kind === 'string') {
            const length = String(value).length;
            if (mod.type === 'exactLength' && length !== mod.length) return fail(`must be exactly ${mod.length} characters (got ${length})`);
            if ((mod.type === 'minLength' || mod.type === 'lengthRange') && mod.min !== undefined && length < mod.min) return fail(`minimum length is ${mod.min} characters (got ${length})`);
            if ((mod.type === 'maxLength' || mod.type === 'lengthRange') && mod.max !== undefined && length > mod.max) return fail(`maximum length is ${mod.max} characters (got ${length})`);
        }
        if (mod.kind === 'number' && typeof value === 'number' && mod.ref !== undefined) {
            // Against another variable of the row (`number <=@ordered`): its value as the row has it. Blank, or not
            // there: nothing to compare with, so no verdict here (that variable's own checks say if it must be there)
            const raw = opts && typeof opts.refValue === 'function' ? opts.refValue(mod.ref) : undefined;
            const text = raw === undefined || raw === null ? '' : String(raw).trim();
            if (text === '') return null;
            const other = Number(text);
            if (!Number.isFinite(other)) return fail(`${mod.ref} isn't a number ('${text}'), so it can't be compared`);
            const named = `${mod.ref} (${other})`;
            if (mod.type === 'greaterThan' && value <= other) return fail(`must be > ${named}`);
            if (mod.type === 'greaterOrEqual' && value < other) return fail(`must be \u2265 ${named}`);
            if (mod.type === 'lessThan' && value >= other) return fail(`must be < ${named}`);
            if (mod.type === 'lessOrEqual' && value > other) return fail(`must be \u2264 ${named}`);
            return null;
        }
        if (mod.kind === 'number' && typeof value === 'number') {
            // (Validate's words since before #29, which Puppy School lesson 3 quotes: "quantityOnHand — must be ≥ 0 in 1 row")
            if (mod.type === 'greaterThan' && value <= mod.value) return fail(`must be > ${mod.value}`);
            if (mod.type === 'greaterOrEqual' && value < mod.value) return fail(`must be \u2265 ${mod.value}`);
            if (mod.type === 'lessThan' && value >= mod.value) return fail(`must be < ${mod.value}`);
            if (mod.type === 'lessOrEqual' && value > mod.value) return fail(`must be \u2264 ${mod.value}`);
            if (mod.type === 'integer' && !Number.isInteger(value)) return fail('must be an integer');
        }
        return null;
    }

    /**
     * The verdict on one value: what is sent, or why it can't be. The run (template-parser.ts), Validate
     * (dt-data-entry-grid.js) and the Run API form all ask this.
     *  1. trimmed (unless noTrim)
     *  2. the steps, in the order written: worked out on the host by the formula engine (src/services/formula), and
     *     given here as opts.steps(value) → { value } or { failed } (or { pending }, while Validate waits for the host)
     *  3. a blank left: `opt` leaves the key out, `null` sends null
     *  4. the type reads it: text, number, yes/no, date (a list or lookup is a step since #30: in 2)
     *  5. a date's shift (+2d), unless opts.keepDates (the run shifts after its time zone)
     *  6. the checks (lengths, >0, int, <=@other: opts.refValue(name) gives the other's value); none on a calculated
     *     value (opts.calculated: its inputs are checked)
     * Returns { success, value?, error?, omitKey?, pending?, stage?: 'step'|'type'|'check', notes? }.
     */
    function applyModifiers(value, dataType, modifiers, opts) {
        const mods = modifiers || emptyParsed('');
        const list = mods.modifiers || [];
        let v = value == null ? '' : String(value);
        if (mods.applyTrim !== false) v = v.trim();
        const notes = [];
        if (mods.steps) {
            if (!opts || typeof opts.steps !== 'function') return { success: false, error: 'its steps are worked out by the app, not here', stage: 'step' };
            const r = opts.steps(v);
            if (r.pending) return { success: false, pending: true, stage: 'step' };
            if (r.failed !== undefined) return { success: false, error: r.failed, stage: 'step' };
            v = r.value === null || r.value === undefined ? '' : r.value;
            if (Array.isArray(r.notes)) notes.push.apply(notes, r.notes);
        }
        if (v === '' || v === null || v === undefined) {
            if (mods.emptyBehavior === 'opt') return { success: true, value: undefined, omitKey: true };
            if (mods.emptyBehavior === 'null') return { success: true, value: null };
        }
        const plain = !(mods.raw && String(mods.raw).trim());
        const typed = readType(v, dataType, plain);
        if (!typed.success) return Object.assign({}, typed, { stage: 'type' });
        let result = typed.value;
        if ((dataType === 'date' || dataType === 'datetime') && result instanceof Date && !(opts && opts.keepDates)) {
            for (const mod of list) if (mod.kind === 'dateMath') result = shiftDate(result, mod);
        }
        if (!(opts && opts.calculated)) {
            for (const mod of list) {
                const bad = check(result, mod, opts);
                if (bad) return Object.assign({}, bad, { stage: 'check' });
            }
        }
        // (a chain ending in pad is sent as the text it made: `{{qty:number | pad:5}}` is checked as a number and sent
        //  "00012"; read back as a number its zeros would go)
        if (endsInPad(mods) && dataType === 'number' && typeof v === 'string' && v !== '') result = v;
        return Object.assign({ success: true, value: result }, notes.length ? { notes } : {});
    }

    /** Does the chain's last step pad the value (its result is text, its zeros kept)? */
    function endsInPad(mods) {
        if (!mods || !mods.steps) return false;
        const steps = splitTop(String(mods.steps), '|').map(s => s.trim()).filter(Boolean);
        return steps.length > 0 && /^pad:/i.test(steps[steps.length - 1]);
    }

    /** May a blank be left in this column: it is left out (opt), sent as null, or filled (ifblank, if:blank). */
    function blankIsFine(mods) {
        return !!mods && (mods.emptyBehavior === 'opt' || mods.emptyBehavior === 'null' || !!mods.fillsBlank);
    }

    /**
     * What an empty field says when its steps fill a blank: "Blank sends OlpnId" (`if:blank @OlpnId`), "Blank sends EA"
     * (`if:blank 'EA'`); "Blank uses EA" when a later step changes it. '' when a blank isn't filled, or not by one name
     * or text (a bracket, an otherwise). James, 2026-12-29.
     */
    function blankHint(mods) {
        if (!mods || !mods.fillsBlank || !mods.steps) return '';
        const steps = splitTop(String(mods.steps), '|').map(s => s.trim()).filter(Boolean);
        const at = steps.findIndex(s => /^if:\s*blank\b/i.test(s));
        const said = at < 0 ? null : /^if:\s*blank\s+(?:'([^']+)'|@?"([^"]+)"|@'([^']+)'|@?([^\s'"()@:]+)(?::[a-z]+)?)$/i.exec(steps[at]);
        const what = said && (said[1] || said[2] || said[3] || said[4] || '').trim();
        return what ? `Blank ${at === steps.length - 1 ? 'sends' : 'uses'} ${what}` : '';
    }

    /** Does a chain have any checks (a value can fail it beyond its type)? */
    function hasValidationModifiers(mods) {
        for (const mod of (mods && mods.modifiers) || []) {
            if (mod.kind === 'step' && (mod.fn === 'lookup' || mod.fn === 'list')) return true;
            if (mod.kind === 'step' && /@/.test(mod.text || '')) return true;
            if (mod.kind === 'string' && ['exactLength', 'minLength', 'maxLength', 'lengthRange'].indexOf(mod.type) >= 0) return true;
            if (mod.kind === 'number' && ['greaterThan', 'greaterOrEqual', 'lessThan', 'lessOrEqual', 'integer'].indexOf(mod.type) >= 0) return true;
        }
        return false;
    }

    /**
     * A placeholder's content in the one spelling the body editor's Format writes (James, 2026-12-01):
     * `name:type extras | step | flag`, a space either side of each `|`, none at the ends. Spacing only: never what
     * is sent, and an old spelling stays the old spelling (its hint and Quick Fix are the editor's). A content with an
     * empty step (`a || b`) is left as it is.
     */
    function spacedContent(content) {
        const c = String(content == null ? '' : content);
        const parts = splitTop(c, '|').map(p => p.trim());
        if (parts.length > 1 && parts.some(p => p === '')) return c.trim();
        return parts.join(' | ');
    }
    /** Every `{{…}}` in a template's text, spaced as spacedContent says; the text around them unchanged. */
    function spaceTemplate(text) {
        return String(text == null ? '' : text).replace(/\{\{([^}]*)\}\}/g, (all, content) => '{{' + spacedContent(content) + '}}');
    }

    /**
     * Braces that don't pair up round a variable (James, 2026-12-24: "if we add three brackets or … don't have equal
     * numbers, it should be highlighted as an error"): { start, end, message, marks: [[from, to]], fix: { title, start,
     * end, text } }, in the text as written. Read a JSON string at a time, comments left out. A string that holds JSON of
     * its own (an escaped quote in it) is left alone: its braces are text.
     * A word in one brace, `{gtin}`, is an error too (James, 2026-12-27: "Single brace is an error"): it was sent as the
     * text "{gtin}". Its problem has `oneBrace: 'gtin'`, and its fix makes it `{{gtin}}`. Only a lone word counts: the
     * JSON's own braces, `{}`, `{a:b}` and `{{…}}` are not one.
     */
    function braceProblems(text) {
        const out = [];
        const s = String(text || '');
        const add = (start, end, message, marks, title, from, to, put) => out.push({ start, end, message, marks, fix: { title, start: from, end: to, text: put } });
        const read = (from, to, quoted) => {
            const part = s.slice(from, to);
            if (quoted && part.includes('\\"')) return;
            const re = /\{\{+|\}\}+/g;
            let open = -1;       // where the variable being read opened
            let since = 0;       // where the last one ended
            const unclosed = until => {
                const body = part.slice(open + 2, until);
                const one = body.indexOf('}');
                if (one >= 0) add(from + open, from + open + 2 + one + 1, 'A } is missing: a variable ends with }}', [[from + open, from + open + 2], [from + open + 2 + one, from + open + 3 + one]], 'Add the missing }', from + open + 3 + one, from + open + 3 + one, '}');
                else {
                    const end = open + 2 + body.replace(/[\s,]+$/, '').length;
                    add(from + open, from + end, 'This variable is not closed: it ends with }}', [[from + open, from + open + 2]], 'Close it with }}', from + end, from + end, '}}');
                }
            };
            let m;
            while ((m = re.exec(part)) !== null) {
                const at = m.index;
                const n = m[0].length;
                const opens = m[0][0] === '{';
                if (!quoted && open < 0 && !opens) continue;   // (outside a string: the JSON's own closing braces)
                if (opens) {
                    if (open >= 0) unclosed(at);
                    if (quoted && n > 2) add(from + at, from + at + n, `${n} { here: a variable starts with two, {{`, [[from + at, from + at + n]], 'Leave two {{', from + at, from + at + n, '{{');
                    open = at + n - 2;
                    continue;
                }
                if (open >= 0) {
                    // (outside a string a third } is the JSON's own)
                    if (quoted && n > 2) add(from + at, from + at + n, `${n} } here: a variable ends with two, }}`, [[from + at, from + at + n]], 'Leave two }}', from + at, from + at + n, '}}');
                } else {
                    const one = part.slice(since, at).lastIndexOf('{');
                    if (one >= 0) add(from + since + one, from + at + n, 'A { is missing: a variable starts with {{', [[from + since + one, from + since + one + 1], [from + at, from + at + n]], 'Add the missing {', from + since + one, from + since + one, '{');
                    else add(from + at, from + at + n, 'These }} close nothing: a variable starts with {{', [[from + at, from + at + n]], 'Take them out', from + at, from + at + n, '');
                }
                open = -1;
                since = at + n;
            }
            if (open >= 0) unclosed(part.length);
            for (const w of part.matchAll(quoted ? ONE_BRACE : ONE_BRACE_PLAIN)) {
                const before = part.slice(0, w.index);
                if (before.lastIndexOf('{{') > before.lastIndexOf('}}')) continue;   // (inside a placeholder: its own text)
                const at = from + w.index;
                const end = at + w[0].length;
                const put = '{{' + w[1] + '}}';
                out.push({ start: at, end, message: `One brace: a variable is written ${put}`, marks: [[at, end]], fix: { title: `Make it ${put}`, start: at, end, text: put }, oneBrace: w[1] });
            }
        };
        let i = 0;
        let plain = 0;   // where the text outside strings began, on this line
        while (i < s.length) {
            const c = s[i];
            if (c === '"') {
                read(plain, i, false);
                let j = i + 1;
                while (j < s.length && s[j] !== '"' && s[j] !== '\n') j += s[j] === '\\' ? 2 : 1;
                read(i + 1, Math.min(j, s.length), true);
                i = s[j] === '"' ? j + 1 : j;
                plain = i;
            } else if (c === '/' && s[i + 1] === '/') {
                read(plain, i, false);
                const nl = s.indexOf('\n', i);
                i = plain = nl < 0 ? s.length : nl;
            } else if (c === '/' && s[i + 1] === '*') {
                read(plain, i, false);
                const shut = s.indexOf('*/', i + 2);
                i = plain = shut < 0 ? s.length : shut + 2;
            } else if (c === '\n') {
                read(plain, i, false);
                i = plain = i + 1;
            } else i++;
        }
        read(plain, s.length, false);
        return out.sort((a, b) => a.start - b.start);
    }
    /** A lone word in one brace: `{gtin}`, never part of `{{…}}`. */
    const ONE_BRACE = /(?<!\{)\{([A-Za-z_][\w.-]*)\}(?!\})/g;
    /** Outside a string a } after it is the JSON's own: `"b": {qty}}`. */
    const ONE_BRACE_PLAIN = /(?<!\{)\{([A-Za-z_][\w.-]*)\}/g;
    /** Only the words in one brace, `{gtin}`: for the path, a query parameter or a header, whose other braces are text. */
    function oneBraces(text) {
        return braceProblems(text).filter(p => p.oneBrace);
    }
    /** The first of those braces in one line, for a refusal: `Line 4: A } is missing: … (and 1 more)`; '' when all pair up. */
    function bracesInWords(text) {
        const found = braceProblems(text);
        if (!found.length) return '';
        const line = String(text).slice(0, found[0].start).split('\n').length;
        return `Line ${line}: ${found[0].message}${found.length > 1 ? ` (and ${found.length - 1} more)` : ''}`;
    }

    return {
        TYPES, DATA_TYPES, BOOLEAN_TRUE, BOOLEAN_FALSE, LU_REPLACED,
        splitTop, indexOfTop, words, unquote, refsIn, spacedContent, spaceTemplate, braceProblems, bracesInWords, oneBraces,
        readSuffix, readContent, readA8,
        parseModifiers, listOffer, extractModifiersFromFormat, isModifierToken, isStepToken, stepText, ifBlankUnquoted,
        applyModifiers, blankIsFine, blankHint, hasValidationModifiers, calendarDate, readDateTime, shiftDate
    };
}));
