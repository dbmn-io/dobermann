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

    /** The types a variable can be (list and lookup are sent as text). */
    const TYPES = ['string', 'number', 'boolean', 'date', 'datetime', 'list', 'lookup'];
    /** The types a template can name, as the run has always said them. */
    const DATA_TYPES = ['string', 'number', 'boolean', 'date', 'datetime'];
    /** The words a boolean is read as (boolean-words.ts re-exports these). */
    const BOOLEAN_TRUE = ['true', 'yes', 'y', '1', 'on', 'active', 'enabled'];
    const BOOLEAN_FALSE = ['false', 'no', 'n', '0', 'off', 'inactive', 'disabled'];
    const FLAGS = ['opt', 'null', 'asstring', 'notrim'];
    /** Steps this reader runs itself. Others wait for the formula engine (#30's builder). */
    const STEPS = ['upper', 'lower', 'trim', 'round', 'floor', 'ceil', 'if', 'lookup'];
    /** The formula's functions (src/services/formula/formula-catalogue.ts): one written here is refused, not ignored. */
    const FORMULA_FUNCTIONS = ['dropzeros', 'first', 'last', 'replace', 'oneline', 'join', 'text', 'length', 'number',
        'add', 'subtract', 'multiply', 'divide', 'pctfrom', 'readnum', 'readdate'];
    const DATE_MATH = /^([+-])(\d+)([dwMyhm])$/;
    const NUM = '-?\\d+(?:\\.\\d+)?';
    const COMPARE = new RegExp('^(>=|<=|>|<)(' + NUM + ')$');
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
            if (COMPARE.test(word)) return { tokens: [word], now: word };
            const range = RANGE.exec(word);
            if (range && (range[1] !== undefined || range[2] !== undefined)) {
                if (range[1] !== undefined && range[2] !== undefined && Number(range[1]) > Number(range[2])) return { error: `${word}: the first number is more than the second` };
                const tokens = [];
                if (range[1] !== undefined) tokens.push('>=' + range[1]);
                if (range[2] !== undefined) tokens.push('<=' + range[2]);
                return { tokens, now: word };
            }
            return { error: `${word} isn't a check on a number: number >0, number <=100, number 1..999, number int` };
        }
        if (type === 'date' || type === 'datetime') {
            if (DATE_MATH.test(word)) return { tokens: [word], now: word };
            const format = unquote(word);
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
        if (type === 'number' && (item.toLowerCase() === 'int' || COMPARE.test(item))) return item.toLowerCase() === 'int' ? 'int' : item;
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

    /** A list or lookup's table and columns (`uom wms`, `uom tms wms`), or its values (`'EA' 'SET'`): its chain token. */
    function readTable(type, extras) {
        if (type === 'list' && extras.length && extras.every(isQuoted)) {
            return { token: 'list:' + extras.join(' '), now: extras.join(' ') };
        }
        if (extras.some(isQuoted)) {
            return { error: `${type} takes a table and its columns by name, or values in single quotes: {{name:list 'EA' 'SET'}}` };
        }
        if (type === 'list') {
            if (extras.length > 2) return { error: 'list names a table and one column: {{name:list table column}} (lookup sends another: lookup table from to)' };
            return { token: `list:${extras[0]}${extras[1] ? ':' + extras[1] : ''}`, now: extras.join(' ') };
        }
        if (extras.length !== 3) return { error: 'lookup needs a table and two columns: {{name:lookup table from to}}' };
        return { token: `lookup:${extras[0]}:${extras[1]}>${extras[2]}`, now: extras.join(' ') };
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

    /**
     * Everything after a variable's name and colon: its type, extras, steps and flags.
     * {
     *   type: 'string'|…|'list'|'lookup', dataType (list/lookup: 'string'),
     *   chain: the rules as one pipe-separated chain (the formatModifier),
     *   error: why it can't be used (every row fails on it), else null,
     *   unfinished: a `list ` or `lookup ` with no table yet (a hint while typing; `error` says it too, for the run),
     *   converts: [{ old, now }] each old spelling and how it is written now; now: the whole suffix written now,
     *   refs: the other variables its steps use (@name)
     * }
     */
    function readSuffix(suffix) {
        const out = { type: 'string', dataType: 'string', chain: '', error: null, unfinished: null, converts: [], now: '', refs: [] };
        const s = String(suffix == null ? '' : suffix).trim();
        const segments = splitTop(s, '|');
        const head = segments[0].trim();
        const piped = segments.slice(1).map(p => p.trim()).filter(p => p.length > 0);
        const m = /^([A-Za-z]+)([\s\S]*)$/.exec(head);
        if (!m || TYPES.indexOf(m[1].toLowerCase()) < 0 || (m[2] && !/^[\s:]/.test(m[2]))) {
            const word = m ? m[1] + (m[2] && !/^[\s:]/.test(m[2]) ? m[2].split(/[\s:]/)[0] : '') : head;
            out.error = `Unknown type '${word}'. Valid types: ${DATA_TYPES.join(', ')}, list, lookup`;
            out.badType = word;
            return out;
        }
        const type = m[1].toLowerCase();
        out.type = type;
        out.dataType = type === 'list' || type === 'lookup' ? 'string' : type;
        const after = m[2];
        const tokens = [];
        const extrasNow = [];
        let extrasOld = false;

        if (after.trim().startsWith(':')) {
            // The old way: a rule after the type's colon ({{q:string:3-50}}, {{d:date:iso}}, {{q:number:int}})
            const legacy = after.trim().slice(1).trim();
            if (type === 'list' || type === 'lookup') {
                const now = `${type} ${oldSpecWords(legacy)}`;
                out.error = `Write the table after a space: {{name:${now}}}`;
                out.converts.push({ old: `${type}:${legacy}`, now });
                out.now = now;
                return out;
            }
            if (legacy) {
                tokens.push(legacy);
                const now = type === 'date' || type === 'datetime'
                    ? (DATE_MATH.test(legacy) ? legacy : (/\s/.test(legacy) ? quote(legacy) : legacy))
                    : legacy.split(/\s+/).map(w => { const r = readExtra(type, w); return r.now || w; }).join(' ');
                extrasNow.push(now);
                extrasOld = true;
                out.converts.push({ old: `${type}:${legacy}`, now: `${type} ${now}` });
            }
        } else if (type === 'list' || type === 'lookup') {
            const extras = words(after);
            if (extras.length) {
                const table = readTable(type, extras);
                if (table.error) { out.error = table.error; return out; }
                tokens.push(table.token);
                extrasNow.push(table.now);
            } else if (piped.length && !/^(opt|null|asstring|notrim|upper|lower|trim|floor|ceil)$/i.test(piped[0]) && !/^(round|if|ifblank|lookup|rnd)\b/i.test(piped[0])) {
                // The old way: the table after a pipe ({{uom:list|uom:wms}}, {{uom:lookup|uom:tms>wms}})
                const spec = piped.shift();
                tokens.push(`${type}:${spec}`);
                const now = oldSpecWords(spec);
                extrasNow.push(now);
                extrasOld = true;
                out.converts.push({ old: `${type}|${spec}`, now: `${type} ${now}` });
            } else {
                out.unfinished = type === 'list' ? 'now the table, and its column: {{name:list table column}}' : 'now the table, then the column it is in and the column sent: {{name:lookup table from to}}';
                out.error = type === 'list' ? 'list needs a table: {{name:list table column}}' : 'lookup needs a table and two columns: {{name:lookup table from to}}';
            }
        } else {
            for (const word of words(after)) {
                const extra = readExtra(type, word);
                if (extra.error) { out.error = extra.error; out.badExtra = word; return out; }
                tokens.push(...extra.tokens);
                extrasNow.push(extra.now);
                if (extra.old) {
                    extrasOld = true;
                    out.converts.push({ old: word, now: extra.now });
                }
            }
        }

        const pipedNow = [];
        for (const item of piped) {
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
        // (flags last, as #30 writes them: the order of a flag never changes what is sent)
        const flags = pipedNow.filter(p => FLAGS.indexOf(p.toLowerCase()) >= 0);
        const steps = pipedNow.filter(p => FLAGS.indexOf(p.toLowerCase()) < 0);
        out.now = [type].concat(extrasNow).join(' ') + steps.concat(flags).map(p => ' | ' + p).join('');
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
        const piped = pipe >= 0 ? splitTop(text.slice(pipe + 1), '|').map(p => p.trim()).filter(Boolean) : [];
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
            out.name = 'A8:' + [written].concat(extras).join(':');
            out.now = [written].concat(extras).join(' ');
        } else if (base === 'date' || base === 'datetime') {
            const formats = extras.filter(e => !DATE_MATH.test(e));
            const shifts = offsets.concat(extras.filter(e => DATE_MATH.test(e)));
            out.name = 'A8:' + [written].concat(formats).join(':') + shifts.map(o => '|' + o).join('');
            out.now = [written].concat(formats.map(f => (/\s/.test(f) ? quote(f) : f)), shifts).join(' ');
        } else {
            return out;
        }
        // (written the old way, the name is as written: the run has always read it so)
        if (old) out.name = 'A8:' + text;
        if (old && out.now !== text) out.converts.push({ old: text, now: out.now });
        return out;
    }

    // =========================================================================
    // A whole variable: {{ name : type extras | steps | flags }}
    // =========================================================================

    /**
     * The content between `{{` and `}}`. `key`: the JSON key it is the value of (a variable with no name takes it).
     * { kind: 'user'|'a8'|'env', name, inferred, hasExplicitType, …readSuffix's fields, newContent, error }
     */
    function readContent(content, key) {
        const c = String(content == null ? '' : content).trim();
        const blank = { type: 'string', dataType: 'string', chain: '', error: null, unfinished: null, converts: [], now: '', refs: [] };
        if (c === '') return Object.assign({ kind: 'user', name: key || '', inferred: true, hasExplicitType: false, newContent: c }, blank);
        if (c[0] === ':') {
            const read = readSuffix(c.slice(1));
            return Object.assign({ kind: 'user', name: key || '', inferred: true, hasExplicitType: true }, read, { newContent: ':' + read.now }, key ? {} : { keyless: true });
        }
        const colon = indexOfTop(c, ':');
        const pipe = indexOfTop(c, '|');
        if (pipe > 0 && (colon === -1 || pipe < colon)) {
            // {{note | ifblank:'none'}}: text, its name before the pipe
            const name = c.slice(0, pipe).trim();
            const read = readSuffix('string|' + c.slice(pipe + 1));
            return Object.assign({ kind: 'user', name, inferred: false, hasExplicitType: false }, read, { newContent: name + read.now.slice('string'.length) });
        }
        if (colon === -1) return Object.assign({ kind: 'user', name: c, inferred: false, hasExplicitType: false, newContent: c }, blank);
        const prefix = c.slice(0, colon).trim();
        const rest = c.slice(colon + 1).trim();
        if (prefix.toUpperCase() === 'A8') {
            const a8 = readA8(rest);
            return Object.assign({ kind: 'a8', inferred: false, hasExplicitType: true }, blank, { name: a8.name, a8, converts: a8.converts, newContent: 'A8:' + a8.now });
        }
        if (prefix.toUpperCase() === 'ENV') {
            return Object.assign({ kind: 'env', name: 'ENV:' + rest, envName: rest, inferred: false, hasExplicitType: false, newContent: c }, blank);
        }
        const read = readSuffix(rest);
        return Object.assign({ kind: 'user', name: prefix, inferred: false, hasExplicitType: true }, read, { newContent: prefix + ':' + read.now });
    }

    // =========================================================================
    // The chain as rules (moved from modifier-parser.ts; the shapes it has always given)
    // =========================================================================

    const LU_REPLACED = 'lu is now a type: {{name:list table column}} checks a value is in a column, {{name:lookup table from to}} sends another';

    function ifBlankUnquoted(text) {
        const bare = String(text || '').trim().replace(/^["'](.*)["']$/, '$1').replace(/^["']|["']$/g, '');
        return bare ? `Put the text in quotes: ifblank:'${bare}'` : "ifblank needs the text a blank becomes, in quotes: ifblank:'none'";
    }

    /** `list:table[:column]`, `list:'a' 'b'` or `lookup:table:from>to` as a lookup rule, or what is wrong with it. */
    function parseLookupModifier(token) {
        const colon = token.indexOf(':');
        const kind = token.slice(0, colon).trim().toLowerCase();
        const spec = token.slice(colon + 1).trim();
        if (kind === 'list' && /^'/.test(spec)) {
            const values = words(spec);
            if (!values.length || !values.every(isQuoted)) return "list's values go in single quotes: {{name:list 'EA' 'SET' 'BOX'}}";
            return { kind: 'lookup', type: 'lookup', table: '', from: '', values: values.map(unquote) };
        }
        const parts = spec.split(':').map(p => p.trim());
        const table = parts[0] || '';
        const columns = parts.slice(1).join(':');
        const cols = columns.split('>').map(c => c.trim());
        const from = cols[0];
        const to = cols[1];
        if (kind === 'lookup') {
            if (!table || !from || !to || cols.length > 2) return 'lookup needs a table and two columns: {{name:lookup table from to}}';
            return { kind: 'lookup', type: 'lookup', table, from, to };
        }
        if (!table || to !== undefined) return 'list needs a table, and the column if it has more than one: {{name:list table column}}';
        return { kind: 'lookup', type: 'lookup', table, from: from || '' };
    }

    /** A step written `name:values` or `name` (#30's formula spelling), as a rule; or what is wrong with it. */
    function parseStep(token) {
        const colon = token.indexOf(':');
        const fn = (colon >= 0 ? token.slice(0, colon) : token).trim().toLowerCase();
        const args = colon >= 0 ? words(token.slice(colon + 1)) : [];
        // Another variable's value (@x), or a function this reader doesn't run: refused in words, never left out (a
        // value sent without its step is worse than a row that stops). Waits for the formula engine on Validate's page.
        if (refsIn(token).length) return { error: `${token.trim()}: a step that uses another variable (@${refsIn(token)[0]}) can't be run in a template yet` };
        if (colon >= 0 && STEPS.indexOf(fn) < 0 && FORMULA_FUNCTIONS.indexOf(fn) >= 0) {
            return { error: `${token.trim()}: ${fn} can't be run in a template yet; the steps a template runs are round, if:blank, lookup, trim, upper, lower, floor and ceil` };
        }
        // (upper, lower, floor and ceil written bare are the rules they have always been: modifier-parser's shapes)
        if (STEPS.indexOf(fn) < 0 || (colon < 0 && fn !== 'trim')) return null;
        const step = { kind: 'step', type: 'step', fn, args, text: token.trim() };
        if (fn === 'round' && !(args.length === 1 && /^\d+$/.test(args[0]) && Number(args[0]) <= 15)) return { error: 'round takes the decimal places, 0 to 15: round:2' };
        if ((fn === 'floor' || fn === 'ceil' || fn === 'trim') && args.length) return { error: `${fn} takes nothing: | ${fn}` };
        if (fn === 'lookup' && args.length !== 3) return { error: 'lookup takes a table and two columns: | lookup:uom tms wms' };
        if (fn === 'if') {
            const test = (args[0] || '').toLowerCase();
            if (test !== 'blank' && test !== '!blank') return { error: `${token}: this test needs the formula engine; for now if: takes blank or !blank: | if:blank 'EA'` };
            if (args.length < 2 || args.length > 3 || !args.slice(1).every(isQuoted)) return { error: "if:blank takes what a blank becomes, in single quotes: | if:blank 'EA'" };
        }
        return step;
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
        for (const part of parts) {
            const low = part.toLowerCase();
            if (low === 'opt') { result.emptyBehavior = 'opt'; continue; }
            if (low === 'null') { result.emptyBehavior = 'null'; continue; }
            if (low === 'asstring') { result.outputAsString = true; continue; }
            if (low.indexOf('ifblank:') === 0) {
                const text = part.slice('ifblank:'.length).trim();
                const quoted = /^'(.*)'$/.exec(text);
                if (quoted) result.ifBlank = quoted[1];
                else result.errors.push(ifBlankUnquoted(text));
                continue;
            }
            if (/^(list|lookup):/i.test(part) && !/^lookup:\S+\s/i.test(part)) {
                const lookup = parseLookupModifier(part);
                if (typeof lookup === 'string') result.errors.push(lookup);
                else result.modifiers.push(lookup);
                continue;
            }
            if (low.indexOf('lu:') === 0) { result.errors.push(LU_REPLACED); continue; }
            const step = parseStep(part);
            if (step) {
                if (step.error) result.errors.push(step.error);
                else {
                    result.modifiers.push(step);
                    if (step.fn === 'if' && step.args[0].toLowerCase() === 'blank') result.fillsBlank = true;
                }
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
        const step = parseStep(token);
        if (step) return true;
        if (dataType === 'string') {
            if (low === 'notrim' || low === 'upper' || low === 'lower') return true;
            if (/^\d+$/.test(token) || /^\d+-$/.test(token) || /^-\d+$/.test(token) || /^\d+-\d+$/.test(token)) return true;
        }
        if (dataType === 'number') {
            if (low === 'int' || low === 'floor' || low === 'ceil') return true;
            if (/^rnd\(\d+\)$/i.test(token)) return true;
            if (/^[><]=?-?\d+/.test(token)) return true;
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
        for (const part of parts) (isModifierToken(part, dataType) ? modifierParts : formatParts).push(part);
        return {
            formatOnly: formatParts.length > 0 ? formatParts.join('|') : undefined,
            modifiers: parseModifiers(modifierParts.join('|'), dataType)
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

    function isStep(mod) {
        return mod.kind === 'step'
            || (mod.kind === 'string' && (mod.type === 'upper' || mod.type === 'lower'))
            || (mod.kind === 'number' && (mod.type === 'round' || mod.type === 'floor' || mod.type === 'ceil'));
    }

    /** A step's number: a blank stays blank; text that isn't a number stops the value. */
    function stepNumber(value) {
        if (typeof value === 'number') return { n: value };
        const text = String(value);
        if (text === '') return { blank: true };
        const n = Number(text);
        return isNaN(n) ? { error: `Invalid number: '${text}'` } : { n };
    }

    function roundTo(n, decimals) {
        const factor = Math.pow(10, decimals);
        return Math.round(n * factor) / factor;
    }

    /** One step on the value as it stands. */
    function runStep(value, mod, opts) {
        const name = mod.kind === 'step' ? mod.fn : mod.type;
        if (name === 'upper') return { success: true, value: String(value).toUpperCase() };
        if (name === 'lower') return { success: true, value: String(value).toLowerCase() };
        if (name === 'trim') return { success: true, value: String(value).trim() };
        if (name === 'round' || name === 'floor' || name === 'ceil') {
            const read = stepNumber(value);
            if (read.blank) return { success: true, value };
            if (read.error) return fail(read.error);
            const decimals = mod.kind === 'step' ? Number(mod.args[0]) : mod.decimals;
            const n = name === 'floor' ? Math.floor(read.n) : name === 'ceil' ? Math.ceil(read.n) : decimals === undefined ? Math.round(read.n) : roundTo(read.n, decimals);
            return { success: true, value: n };
        }
        if (name === 'if') {
            const isBlank = String(value).trim() === '';
            const test = mod.args[0].toLowerCase() === 'blank' ? isBlank : !isBlank;
            if (test) return { success: true, value: unquote(mod.args[1]) };
            return { success: true, value: mod.args[2] !== undefined ? unquote(mod.args[2]) : value };
        }
        if (name === 'lookup') {
            return lookupWith(opts, { kind: 'lookup', type: 'lookup', table: mod.args[0], from: mod.args[1], to: mod.args[2] }, String(value));
        }
        return fail(`${mod.text || name} isn't a step yet`);
    }

    function lookupWith(opts, mod, text) {
        if (mod.values) {
            if (text === '') return fail(`needs one of ${mod.values.map(quote).join(', ')}`);
            return mod.values.indexOf(text) >= 0 ? { success: true, value: text } : fail(`${text} isn't one of ${mod.values.map(quote).join(', ')}`);
        }
        if (!opts || typeof opts.lookup !== 'function') return fail(`there's no lookup table called ${mod.table}`);
        return opts.lookup(mod, text);
    }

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

    function check(value, mod) {
        if (mod.kind === 'string') {
            const length = String(value).length;
            if (mod.type === 'exactLength' && length !== mod.length) return fail(`must be exactly ${mod.length} characters (got ${length})`);
            if ((mod.type === 'minLength' || mod.type === 'lengthRange') && mod.min !== undefined && length < mod.min) return fail(`minimum length is ${mod.min} characters (got ${length})`);
            if ((mod.type === 'maxLength' || mod.type === 'lengthRange') && mod.max !== undefined && length > mod.max) return fail(`maximum length is ${mod.max} characters (got ${length})`);
        }
        if (mod.kind === 'number' && typeof value === 'number') {
            if (mod.type === 'greaterThan' && value <= mod.value) return fail(`must be greater than ${mod.value}`);
            if (mod.type === 'greaterOrEqual' && value < mod.value) return fail(`must be greater than or equal to ${mod.value}`);
            if (mod.type === 'lessThan' && value >= mod.value) return fail(`must be less than ${mod.value}`);
            if (mod.type === 'lessOrEqual' && value > mod.value) return fail(`must be less than or equal to ${mod.value}`);
            if (mod.type === 'integer' && !Number.isInteger(value)) return fail('must be an integer');
        }
        return null;
    }

    /**
     * The verdict on one value: what is sent, or why it can't be. The run (template-parser.ts), Validate
     * (dt-data-entry-grid.js) and the Run API form all ask this.
     *  1. trimmed (unless noTrim); an old `ifblank:'x'` fills a blank first, as it always has
     *  2. the steps, in the order written (upper, lower, round, floor, ceil, if:blank, lookup:…)
     *  3. a blank left: `opt` leaves the key out, `null` sends null
     *  4. the type reads it: a list or lookup first (the value must be in its table), then text, number, yes/no, date
     *  5. a date's shift (+2d), unless opts.keepDates (the run shifts after its time zone)
     *  6. the checks (lengths, >0, int)
     * opts.lookup(mod, text): a table lookup, `{ success, value }` or `{ success: false, error }` (and a `note`).
     * Returns { success, value?, error?, omitKey?, stage?: 'step'|'type'|'check', notes? }.
     */
    function applyModifiers(value, dataType, modifiers, opts) {
        const mods = modifiers || emptyParsed('');
        const list = mods.modifiers || [];
        let v = value == null ? '' : String(value);
        if (mods.applyTrim !== false) v = v.trim();
        if (v === '' && mods.ifBlank !== undefined && mods.ifBlank !== null) v = mods.ifBlank;
        const notes = [];
        for (const mod of list) {
            if (!isStep(mod)) continue;
            const r = runStep(v, mod, opts);
            if (!r.success) return Object.assign({}, r, { stage: 'step' });
            if (r.note) notes.push(r.note);
            v = r.value;
        }
        if (v === '' || v === null || v === undefined) {
            if (mods.emptyBehavior === 'opt') return { success: true, value: undefined, omitKey: true };
            if (mods.emptyBehavior === 'null') return { success: true, value: null };
        }
        for (const mod of list) {
            if (mod.kind !== 'lookup') continue;
            const r = lookupWith(opts, mod, String(v));
            if (!r.success) return Object.assign({}, r, { stage: 'type' });
            if (r.note) notes.push(r.note);
            v = r.value;
        }
        const plain = !(mods.raw && String(mods.raw).trim());
        const typed = readType(v, dataType, plain);
        if (!typed.success) return Object.assign({}, typed, { stage: 'type' });
        let result = typed.value;
        if ((dataType === 'date' || dataType === 'datetime') && result instanceof Date && !(opts && opts.keepDates)) {
            for (const mod of list) if (mod.kind === 'dateMath') result = shiftDate(result, mod);
        }
        for (const mod of list) {
            const bad = check(result, mod);
            if (bad) return Object.assign({}, bad, { stage: 'check' });
        }
        return Object.assign({ success: true, value: result }, notes.length ? { notes } : {});
    }

    /** May a blank be left in this column: it is left out (opt), sent as null, or filled (ifblank, if:blank). */
    function blankIsFine(mods) {
        return !!mods && (mods.emptyBehavior === 'opt' || mods.emptyBehavior === 'null' || !!mods.fillsBlank);
    }

    /** Does a chain have any checks (a value can fail it beyond its type)? */
    function hasValidationModifiers(mods) {
        for (const mod of (mods && mods.modifiers) || []) {
            if (mod.kind === 'lookup') return true;
            if (mod.kind === 'step' && mod.fn === 'lookup') return true;
            if (mod.kind === 'string' && ['exactLength', 'minLength', 'maxLength', 'lengthRange'].indexOf(mod.type) >= 0) return true;
            if (mod.kind === 'number' && ['greaterThan', 'greaterOrEqual', 'lessThan', 'lessOrEqual', 'integer'].indexOf(mod.type) >= 0) return true;
        }
        return false;
    }

    return {
        TYPES, DATA_TYPES, BOOLEAN_TRUE, BOOLEAN_FALSE, LU_REPLACED,
        splitTop, indexOfTop, words, unquote, refsIn,
        readSuffix, readContent, readA8,
        parseModifiers, parseLookupModifier, extractModifiersFromFormat, isModifierToken, ifBlankUnquoted,
        applyModifiers, blankIsFine, hasValidationModifiers, calendarDate, readDateTime, shiftDate
    };
}));
