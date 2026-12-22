// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Shared Search Matcher
 *
 * Multi-term search engine for console data filtering.
 * Supports comma-separated OR, wildcards (* ?), negation (-), and exact match ("quoted").
 * Plain text falls back to case-insensitive substring matching (backwards compatible).
 *
 * GitHub Issue #227: Console search improvements
 * GitHub Issue #261: `+` and `-` are operators only at a word boundary (start of input
 * or after whitespace), so they no longer collide with hyphens in identifiers like
 * `ACAU-ASR3690`. Comma (`,`) remains an unconditional OR separator (outside quotes).
 *
 * Used by both:
 * - Frontend (console.html) for live filtering
 * - Backend (console-webview-manager.ts) for filter-aware export
 */

/**
 * Parse a search expression string into an array of structured terms.
 *
 * Syntax (one search for the Hub and every table, James 2026-11-21):
 *   space            → AND: every word must be found, each anywhere in the row, in any order
 *   ,                → OR between parts
 *   -word            → leave out rows with it
 *   *                → zero or more characters (wildcard)
 *   ?                → exactly one character (wildcard)
 *   "two words"      → a phrase: those words together, in that order
 *   plain word       → found in any column, any case; `-` `_` `.` `/` read as spaces
 *                      (`bulk up` finds bulk-upload, `get inventory` finds GET /inventory)
 *   (` + ` between words still reads as AND)
 *
 * `+` and `-` are operators only at a word boundary (start of input or after whitespace).
 * Inside a term they are literal characters, so `ACAU-ASR3690` matches as-is.
 *
 * @param {string} searchString - Raw search input from user
 * @param {number} [now] - the moment relative times (`7d`, `today`) are counted from, in milliseconds; the clock's when left out
 * @returns {Array<{pattern: string, negated: boolean, exact: boolean, hasWildcards: boolean, andGroup: number, _regex: RegExp|null}>}
 */
function parseSearchExpression(searchString, now, opts) {
    if (!searchString || searchString.trim() === '') {
        return [];
    }
    // "7d ago" is counted from one moment for the whole search: the one given (a test's, or the
    // host's, so page and host agree), else the clock's as the search is read
    var at = typeof now === 'number' ? now : Date.now();

    // With column terms (`@status=active`), each comma-separated clause is its own: its column
    // terms all met and its words found, and any clause will do
    if (HAS_COLUMN_TERM.test(searchString)) {
        var clauses = splitClauses(searchString).map(function (clause) {
            var columnTerms = [];
            var rest = extractColumnTerms(clause, columnTerms);
            columnTerms.forEach(function (term) {
                term.now = at;
                // (`opts.nullIsMissing`: rows that cannot tell no such key from null, Query's engine: `missing` finds null)
                if (opts && opts.nullIsMissing) term.nullIsMissing = true;
            });
            return { columnTerms: columnTerms, words: parseWords(rest, opts) };
        }).filter(function (c) { return c.columnTerms.length || c.words.length; });
        var withColumns = [];
        withColumns.clauses = clauses;
        return withColumns;
    }
    return parseWords(searchString, opts);
}

/** The words of a search (no column terms): commas OR, `+` AND, `-` NOT, as the find box always read them. */
function parseWords(searchString, opts) {
    if (!searchString || searchString.trim() === '') return [];

    // Split on commas (OR clauses), then on boundary + / - within each clause.
    // Every term — positive or negative — is tagged with its clause's index.
    // Clauses combine with OR; AND-and-NOT live strictly inside one clause.
    var orGroups = splitOnCommas(searchString);
    var parsed = [];
    var andGroupIndex = 0;

    for (var i = 0; i < orGroups.length; i++) {
        var groupRaw = orGroups[i].trim();
        if (groupRaw === '') continue;

        var andParts = splitOnBoundaryOperators(groupRaw);
        var clauseTermCount = 0;

        for (var j = 0; j < andParts.length; j++) {
            // A space is AND too: each word on its own (a quoted phrase stays one)
            var words = splitOnSpaces(andParts[j]);
            for (var w = 0; w < words.length; w++) {
                var raw = words[w].trim();
                if (raw === '' || raw === '-') continue;

                var term = parseSingleTerm(raw, opts);
                if (!term.pattern) continue;
                term.andGroup = andGroupIndex;
                parsed.push(term);
                clauseTermCount++;
            }
        }

        if (clauseTermCount > 0) andGroupIndex++;
    }

    return parsed;
}

/*
 * Column terms: `@column` then an operator then a value, every term met (AND), the words
 * searched across the row besides. The column is named as its heading
 * (any case; a path's last part does too); quote it or the value when it has spaces.
 *
 *   @status=active        is, any capitals (* and ? as wildcards; "" is truly blank: nothing there)
 *   @status==Active       is, exactly: capitals count (James, 2026-12-01: = any capitals, == exact)
 *   @status!=active       is not, any capitals      @status!==Active   is not, exactly
 *   @note=blank           a word for what a cell is (with = and !=, not in quotes; CELL_WORDS):
 *                         blank (nothing you can see: nothing there, or only hidden characters),
 *                         null (the key is there, its value null), missing (no such key).
 *                         Quoted, it is the text: @status="null" finds a cell that says null
 *   @sku~WOOF             contains          @sku!~WOOF   does not contain
 *   @quantityOnHand>10    more than (as numbers when both are; else in text order: dates)
 *   <  >=  <=             less than, at least, at most
 *   @uom=EA|CS            | inside a value: any of them (with != and !~: none of them)
 *   @quantity=10..90      .. inside a value: between, both ends in (an end left out: no limit);
 *                         != is outside it. Numbers as numbers, anything else in text order
 *   @a~x, @b~y            a comma, with or without a space: either part, as commas between words
 *
 * A column that holds a list or an object (nested data): the term is asked of the values inside
 * it, and any one of them will do. `@lines=A-2207` is met by a line holding that value under any
 * key; name the key after a dot to ask only it: `@lines.item=A-2207`, `@lines.qty>40`. With !=
 * and !~ none of them may match. (~ on the whole column, no key named, reads its text as before.)
 *
 * A space is always "and", the same column again included. A comma always ends a value:
 * `@uom=EA,CS` is `@uom=EA` or the word CS. Quote a value to search for | or .. as they are.
 * A list's values may each be quoted, for a space or a comma inside one: `@name="Chew Toy"|"Dog Bed"|lead`.
 * `@column` with no operator yet (while typing) is left out: it filters nothing.
 */
var COLUMN_OPS = ['!==', '==', '!=', '!~', '>=', '<=', '=', '~', '>', '<'];
// A value ends at a space or a comma (the "or" between parts), unless quoted
// (a list of values: each one quoted or not, `a|"b c"|d`; an open quote at the end while it is typed)
var COLUMN_PIECE_SRC = '(?:"[^"]*"|[^\\s",|]*)';
var COLUMN_VALUE_SRC = '(' + COLUMN_PIECE_SRC + '(?:\\|' + COLUMN_PIECE_SRC + ')*(?:\\|"[^"]*)?|"[^"]*"?)';
// (`@@word` is a word searched in every column, shown or not: not a column term)
var COLUMN_TERM_SRC = '@(?!@)("[^"]*"?|[^\\s=!~<>",]*)(?:\\s*(!==|==|!=|!~|>=|<=|=|~|>|<)\\s*' + COLUMN_VALUE_SRC + ')?';
var COLUMN_TERM_RE = new RegExp('(^|\\s)' + COLUMN_TERM_SRC, 'g');
var COLUMN_TERM_AT = new RegExp('^' + COLUMN_TERM_SRC);
var HAS_COLUMN_TERM = /(^|[\s,])@(?!@)/;

/** Top-level commas, outside quotes: the "or" between clauses. */
function splitClauses(str) {
    var out = [];
    var cur = '';
    var inQuote = false;
    var i = 0;
    while (i < str.length) {
        var ch = str.charAt(i);
        if (!inQuote && ch === '@' && str.charAt(i + 1) !== '@' && (i === 0 || /[\s,]/.test(str.charAt(i - 1)))) {
            var m = COLUMN_TERM_AT.exec(str.slice(i));
            cur += m[0];
            i += m[0].length;
            continue;
        }
        if (ch === '"') inQuote = !inQuote;
        if (ch === ',' && !inQuote) { out.push(cur); cur = ''; i++; continue; }
        cur += ch;
        i++;
    }
    out.push(cur);
    return out;
}

function unquote(text) {
    var t = String(text || '');
    if (t.charAt(0) === '"') t = t.slice(1);
    if (t.charAt(t.length - 1) === '"') t = t.slice(0, -1);
    return t;
}

/**
 * The values in pasted text: split at new lines, tabs, commas, semicolons or `|` (any mix), else at
 * spaces; each trimmed, its own quotes taken off, repeats and empties left out. In the order pasted.
 */
function pastedValues(text) {
    var t = String(text || '').replace(/\r/g, '');
    var parts = /[\n\t,;|]/.test(t) ? t.split(/[\n\t,;|]+/) : t.split(/\s+/);
    var seen = new Set();
    var out = [];
    parts.forEach(function (part) {
        var v = part.trim();
        if (v.length > 1 && (v.charAt(0) === '"' || v.charAt(0) === "'") && v.charAt(v.length - 1) === v.charAt(0)) v = v.slice(1, -1).trim();
        // (a " can't sit inside a quoted value: it is left out)
        v = v.replace(/"/g, '');
        if (!v || seen.has(v)) return;
        seen.add(v);
        out.push(v);
    });
    return out;
}
/** Values written as a term's list: `a|"b c"|d`; quoted when one holds a space, a comma, a |, .. or is a cell word (so it is its text). */
function listValue(values) {
    return (values || []).map(function (v) {
        var t = String(v).replace(/"/g, '');
        var plainWord = Object.prototype.hasOwnProperty.call(CELL_WORDS, t.toLowerCase());
        return /[\s,|]|\.\./.test(t) || plainWord || t === '' ? '"' + t + '"' : t;
    }).join('|');
}
/** A term's value as its pieces, split at the `|` outside quotes: [{ text, quoted }]. */
function valuePieces(value) {
    var pieces = [];
    var re = /"([^"]*)"?|([^|]*)/g;
    var at = 0;
    while (at <= value.length) {
        re.lastIndex = at;
        var m = re.exec(value);
        var quoted = m[1] !== undefined;
        pieces.push({ text: quoted ? m[1] : m[2], quoted: quoted });
        at = re.lastIndex;
        if (value.charAt(at) !== '|') break;
        at++;
    }
    return pieces;
}

function extractColumnTerms(searchString, out) {
    return searchString.replace(COLUMN_TERM_RE, function (all, lead, column, op, value) {
        var name = unquote(column);
        if (name && op && value !== undefined && value !== '') {
            var pieces = valuePieces(value).filter(function (p) { return p.text !== '' || p.quoted; });
            if (!pieces.length) return lead + ' ';
            var values = pieces.map(function (p) { return p.text; });
            // (a value quoted in a list of several is its text: `@note="blank"|x` is never the word)
            var quotedSome = pieces.length > 1 && pieces.some(function (p) { return p.quoted; });
            // (= and != ignore capitals: `loose`; == and !== are the exact ones)
            var loose = op !== '==' && op !== '!==';
            out.push({
                column: name,
                op: op === '==' ? '=' : op === '!==' ? '!=' : op,
                typed: op,
                loose: loose,
                // (a quoted value is its text: `@note="blank"` is never the word)
                quoted: pieces.length === 1 && pieces[0].quoted,
                quotedValues: quotedSome ? pieces.filter(function (p) { return p.quoted; }).map(function (p) { return p.text; }) : undefined,
                // `10..90` with = or !=: a range (lo/hi '' or '*' is open)
                values: pieces.map(function (p) {
                    var v = p.text;
                    var at = (op === '=' || op === '!=' || loose) && !p.quoted ? v.indexOf('..') : -1;
                    return at < 0 ? v : { lo: v.slice(0, at), hi: v.slice(at + 2) };
                })
            });
        }
        return lead + ' ';
    });
}

/**
 * Short names for the fields searched most (James, 2026-12-17: "st for status, @t for tag"): `@m=GET` is `@method=GET`,
 * with the same values offered. Only where no column answers to the short name itself. `@env` is short enough already.
 */
var SHORT_NAMES = { sys: 'system', m: 'method', st: 'status', t: 'tag' };
/** The full name a short one stands for, or '' (`st` → `status`). */
function longName(name) {
    var low = String(name || '').toLowerCase();
    return Object.prototype.hasOwnProperty.call(SHORT_NAMES, low) ? SHORT_NAMES[low] : '';
}

/**
 * A short name written out (James, 2026-12-17: "you can just go at m equals and it still types method… it just expands
 * it"): `@m=` typed becomes `@method=`, as the `=` (or another operator) comes after it, when the box has that field and
 * no field is called the short name itself. Only the short name just before the caret; anything else stays as typed.
 * Returns { text, caret } or null when there is nothing to write out.
 */
function expandShortName(text, caret, headings) {
    var value = String(text || '');
    var at = caret == null ? value.length : caret;
    var m = /(^|[\s,])@([A-Za-z]+)(!==|==|!=|!~|>=|<=|=|~|>|<)$/.exec(value.slice(0, at));
    if (!m) return null;
    var short = m[2].toLowerCase(), long = longName(short);
    if (!long) return null;
    var names = (headings || []).map(function (h) { return String(h).toLowerCase(); });
    if (names.indexOf(short) !== -1) return null;
    var full = (headings || []).filter(function (h) { return String(h).toLowerCase() === long; })[0];
    if (!full) return null;
    var from = m.index + m[1].length + 1;
    var out = value.slice(0, from) + full + value.slice(from + m[2].length);
    return { text: out, caret: at + full.length - m[2].length };
}

/** Whether a column answers to the name typed: its heading or id, or a path's last part, any case. */
function columnNamed(col, name) {
    var want = String(name).toLowerCase();
    var id = String(col.id || '').toLowerCase();
    var heading = String(col.name || col.label || '').toLowerCase();
    var last = id.split(/[.\[\]]/).filter(Boolean).pop() || id;
    // `aliases`: other names it answers to, so one fact has one name everywhere (`@env` in the Hub's
    // History and in Add a view, whose heading says Environment; 2026-11-22). Typed, never listed.
    var aliases = Array.isArray(col.aliases) ? col.aliases : [];
    return heading === want || id === want || last === want || aliases.some(function (a) { return String(a).toLowerCase() === want; });
}

/**
 * The names a column under a group heading answers to besides its own (#34): the heading (every column
 * under it does, so `@qty` asks them all) and the heading, a dot and its own name (`@qty.C1`: that one).
 * One rule for every table with grouped columns: Validate's In and Out, a compared column's BL and C1.
 */
function groupNames(group, name) {
    return group ? [String(group), String(group) + '.' + String(name)] : [];
}

function blankCell(value) {
    return value === null || value === undefined || value === '' ||
        (typeof value === 'object' && value && value.$dbmnMissing === true);
}

/*
 * What a cell is, as against what it says (#30, agreed 2026-11-30). One meaning of blank across the
 * product: the search's words below, the table's ¶, and a formula's `if:blank` all read these.
 *
 * Hidden characters: the ones the table's ¶ marks (dbmn-table.js reads this list). Spaces, tabs, line
 * breaks, non-breaking spaces, and characters that draw nothing: zero-width, byte-order mark, controls.
 */
var HIDDEN_CHARACTER = /[ \t\n\r\u00a0\u00ad\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u1680\u2000-\u200f\u2028\u2029\u202f\u205f-\u2064\u3000\ufeff]/;
var ONLY_HIDDEN = new RegExp('^(?:' + HIDDEN_CHARACTER.source + ')+$');

/** What a hidden character is drawn as: 'space', 'tab', 'break', 'nbsp' (non-breaking), else 'code' (a boxed code). */
function hiddenCharacterKind(found) {
    return found === ' ' ? 'space'
        : found === '\t' ? 'tab'
        : found === '\n' || found === '\r' || found === '\r\n' || found === '\u2028' || found === '\u2029' ? 'break'
        : found === '\u00a0' || found === '\u202f' ? 'nbsp'
        : 'code';
}

/** No such key in the record: undefined, or the marker a row puts where a field is not there. */
function isMissing(value) {
    return value === undefined || (typeof value === 'object' && value !== null && value.$dbmnMissing === true);
}
/** Truly blank (`""` in a search): nothing there. Empty text, null, or no such key. */
function isTrulyBlank(value) {
    return blankCell(value);
}
/**
 * Blank (`blank` in a search, `if:blank` in a formula): nothing you can see. Truly blank, or text made
 * only of hidden characters. Not "falsy": 0, false, N/A and - are values.
 */
function isBlank(value) {
    return blankCell(value) || (typeof value === 'string' && ONLY_HIDDEN.test(value));
}

/*
 * The words for what a cell is, after = or != and not in quotes (`@note=blank`, `@note!=null`). In quotes
 * a word is just its text (`@status="null"` finds a cell that says null). Any case. `says`: the meaning,
 * as "Reading this as" and the @ list put it.
 */
var CELL_WORDS = {
    blank: { says: 'blank (nothing you can see)', test: isBlank },
    'null': { says: 'null (the key is there, its value null)', test: function (value) { return value === null; } },
    missing: { says: 'missing (no such key)', test: isMissing }
};
/** The word a term's value is, or null: only after = and !=, never quoted, never a range. */
function cellWord(term, v) {
    if (!term || term.quoted || typeof v !== 'string' || (term.op !== '=' && term.op !== '!=')) return null;
    if (term.quotedValues && term.quotedValues.indexOf(v) !== -1) return null;
    var low = v.toLowerCase();
    return Object.prototype.hasOwnProperty.call(CELL_WORDS, low) ? CELL_WORDS[low] : null;
}
/** (a record in nested data without the key a term names: blank, and missing) */
var NO_SUCH_KEY = { $dbmnMissing: true };

/*
 * Times. A cell holds a time when it is written as ISO 8601: a day (2026-11-19) or a day and a
 * time (2026-11-19T09:15:02Z, with or without seconds, a fraction or an offset; a space for the T).
 * A value typed is a time when it is written the same way, or is one of the words:
 *   today, yesterday          that whole day, by this computer's clock
 *   30m, 2h, 7d, 2w           that many minutes, hours, days or weeks ago
 * When both are times they are compared as times, not as text: > is after, < is before, = is on
 * (a day typed finds every time on it), and `=7d..3d` or `=7d..` is between. Anything else is
 * matched as it always was.
 */
var ISO_TIME_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,3})\d*)?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?)?$/;
var TIME_WORD_RE = /^(today|yesterday|(\d+)([mhdw]))$/i;
var DAY_MS = 86400000;
var TIME_UNIT_MS = { m: 60000, h: 3600000, d: DAY_MS, w: 7 * DAY_MS };

/** An ISO 8601 day or time as { from, to } in milliseconds: a day alone is the whole of it, here. Else null. */
function timeOfCell(text) {
    var m = ISO_TIME_RE.exec(String(text).trim());
    if (!m) return null;
    var y = Number(m[1]), mo = Number(m[2]) - 1, d = Number(m[3]);
    if (m[4] === undefined) {
        var start = new Date(y, mo, d).getTime();
        return isNaN(start) ? null : { from: start, to: new Date(y, mo, d + 1).getTime() - 1, day: true };
    }
    var ms = m[7] ? Number((m[7] + '00').slice(0, 3)) : 0;
    var at;
    if (m[8]) {
        at = Date.UTC(y, mo, d, Number(m[4]), Number(m[5]), Number(m[6] || 0), ms);
        if (m[8] !== 'Z') {
            var off = /^([+-])(\d{2}):?(\d{2})?$/.exec(m[8]);
            at -= (off[1] === '-' ? -1 : 1) * (Number(off[2]) * 60 + Number(off[3] || 0)) * 60000;
        }
    } else at = new Date(y, mo, d, Number(m[4]), Number(m[5]), Number(m[6] || 0), ms).getTime();
    return isNaN(at) ? null : { from: at, to: at, day: false };
}

/**
 * A time as typed in a search, as { from, to } in milliseconds: `today`, `yesterday`, `2h`, `7d`,
 * `2w`, or an ISO 8601 day or time. `now` is the moment "ago" is counted from (milliseconds; the
 * clock's when left out). One function for every place a search is run, so `@poDate>7d` means the
 * same in the page and in a query the host runs. Null when it is not a time.
 */
function resolveTime(word, now) {
    var text = String(word === null || word === undefined ? '' : word).trim();
    var m = TIME_WORD_RE.exec(text);
    if (!m) return timeOfCell(text);
    var at = typeof now === 'number' ? now : Date.now();
    var low = m[1].toLowerCase();
    if (low === 'today' || low === 'yesterday') {
        var t = new Date(at);
        var back = low === 'yesterday' ? 1 : 0;
        return { from: new Date(t.getFullYear(), t.getMonth(), t.getDate() - back).getTime(), to: new Date(t.getFullYear(), t.getMonth(), t.getDate() - back + 1).getTime() - 1, day: true };
    }
    var unit = m[3].toLowerCase();
    var then = at - Number(m[2]) * TIME_UNIT_MS[unit];
    // (so many days or weeks ago, asked with =, is that day)
    return { from: then, to: then, day: false, ago: unit };
}
/** The whole day a moment falls on. */
function dayOf(ms) {
    var t = new Date(ms);
    return { from: new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime(), to: new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1).getTime() - 1 };
}
/** A cell's time against a term's: null when either is not a time (the caller matches as text). */
function matchesTime(op, cell, value, now) {
    if (!cell) return null;
    if (typeof value === 'object') {
        var open = function (end) { return end === '' || end === '*'; };
        var lo = open(value.lo) ? null : resolveTime(value.lo, now);
        var hi = open(value.hi) ? null : resolveTime(value.hi, now);
        if ((!open(value.lo) && !lo) || (!open(value.hi) && !hi) || (!lo && !hi)) return null;
        var from = lo ? lo.from : -Infinity, to = hi ? hi.to : Infinity;
        // (7d..3d and 3d..7d are the same stretch)
        if (lo && hi && lo.from > hi.to) { from = hi.from; to = lo.to; }
        return cell.to >= from && cell.from <= to;
    }
    var t = resolveTime(value, now);
    if (!t) return null;
    switch (op) {
        case '>': return cell.from > t.to;
        case '<': return cell.to < t.from;
        case '>=': return cell.to >= t.from;
        case '<=': return cell.from <= t.to;
        default: {
            var span = t.ago === 'd' || t.ago === 'w' ? dayOf(t.from) : t;
            return cell.to >= span.from && cell.from <= span.to;
        }
    }
}

/** A cell against a value: as numbers when both are, else in text order (dates sort as text). */
function compareCell(text, v) {
    var a = Number(text), b = Number(v);
    return (text.trim() !== '' && v.trim() !== '' && isFinite(a) && isFinite(b))
        ? a - b : text.localeCompare(v, undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * The values inside nested data, down to the ones that are not lists or objects. With a path,
 * only those under that key (then the next) of each object on the way, any case.
 */
function leafValues(value, path) {
    if (Array.isArray(value)) {
        var out = [];
        for (var i = 0; i < value.length; i++) out = out.concat(leafValues(value[i], path));
        return out;
    }
    var isObject = value !== null && typeof value === 'object' && value.$dbmnMissing !== true;
    if (path.length) {
        if (!isObject) return [];
        var want = path[0].toLowerCase();
        var found = [];
        var has = false;
        Object.keys(value).forEach(function (key) {
            if (key.toLowerCase() === want) { has = true; found = found.concat(leafValues(value[key], path.slice(1))); }
        });
        // (a record without the key: blank, and missing, to `blank`, `missing` and `""`; nothing to any other value)
        return has ? found : [NO_SUCH_KEY];
    }
    if (!isObject) return [value];
    var all = [];
    Object.keys(value).forEach(function (key) { all = all.concat(leafValues(value[key], path)); });
    return all;
}

var POSITIVE_OP = { '!=': '=', '!~': '~' };
/**
 * A length of time with its unit, in milliseconds: "500ms", "2s", "1.5m" (minutes); null for anything else.
 * A cell that holds one (a request's Time: the screen gives the search `2714ms`) is compared as a duration:
 * @Time>2s and @Time>500ms mean what they say (James, 2026-12-09), and a number with no unit is seconds.
 */
var DURATION_RE = /^(\d+(?:\.\d+)?|\.\d+)\s*(ms|s|m)$/i;
var DURATION_MS = { ms: 1, s: 1000, m: 60000 };
function durationMs(text) {
    var m = DURATION_RE.exec(String(text).trim());
    return m ? Number(m[1]) * DURATION_MS[m[2].toLowerCase()] : null;
}
/** What a search's value is beside a duration: { ms, step } (step: the size of its last digit, for `=`), or null when it is not a length of time. */
function durationAsked(v) {
    var text = String(v).trim();
    var m = DURATION_RE.exec(text) || (/^(\d+(?:\.\d+)?|\.\d+)$/.test(text) ? [text, text, 's'] : null);
    if (!m) return null;
    var unit = DURATION_MS[m[2].toLowerCase()];
    var decimals = (m[1].split('.')[1] || '').length;
    // (seconds are shown to a hundredth, so `=3s` is the cells that show 3.00, not everything nearer 3 than 2 or 4)
    return { ms: Number(m[1]) * unit, step: Math.min(unit / Math.pow(10, decimals), unit === 1000 ? 10 : unit), unit: m[2].toLowerCase(), bare: !DURATION_RE.test(text) };
}
/** A duration said back: "2 s", "500 ms", "1.5 min". */
function durationWords(asked, typed) {
    var number = String(typed).trim().replace(/\s*(ms|s|m)$/i, '');
    return number + ' ' + (asked.unit === 'm' ? 'min' : asked.unit) + (asked.bare ? ' (taken as seconds)' : '');
}
/** Whether a term's value (a word, or the ends of a range) could be a time: cheap, before any cell is read. */
function looksLikeTime(v) {
    var one = function (t) { return TIME_WORD_RE.test(t) || ISO_TIME_RE.test(t); };
    return typeof v === 'object' ? one(String(v.lo).trim()) || one(String(v.hi).trim()) : one(String(v).trim());
}

/** (from how many values a term's list is looked up, not tried in turn) */
var LIST_LOOKUP_AT = 8;
/** A term's list, once: its plain values to look up (in lower case with =), and the rest (words, wildcards, ranges, times) to try in turn. */
function listLookup(term) {
    if (term.listLookup) return term.listLookup;
    var plain = new Set();
    var rest = [];
    term.values.forEach(function (v) {
        if (typeof v !== 'string' || v === '' || v === '""' || cellWord(term, v) || /[*?]/.test(v) || looksLikeTime(v)) rest.push(v);
        else plain.add(term.loose ? v.toLowerCase() : v);
    });
    term.listLookup = { plain: plain, rest: rest };
    return term.listLookup;
}

function matchesColumnTerm(term, value, path) {
    // Nested data: the term is asked of each value inside (any one will do; with != and !~, none may).
    // ~ on the whole column, no key named, still reads the column's text, as it always has
    var nested = value !== null && typeof value === 'object' && value.$dbmnMissing !== true;
    if ((path && path.length) || (nested && term.op !== '~' && term.op !== '!~')) {
        var leaves = leafValues(value, path || []);
        var positive = POSITIVE_OP[term.op];
        // Nothing there at all (an empty list): blank, to `""` and `blank`; with a key named (no record has
        // one), missing too. With != and !~ the other way round (no value inside matches)
        if (!leaves.length) {
            var nothing = (term.op === '=' || term.op === '!=') && term.values.some(function (v) {
                var word = cellWord(term, v);
                if (word) return word === CELL_WORDS.blank || (word === CELL_WORDS.missing && !!(path && path.length));
                return v === '' || v === '""';
            });
            return positive ? !nothing : (term.op === '=' && nothing);
        }
        if (positive) {
            return !leaves.some(function (leaf) { return matchesColumnTerm({ op: positive, values: term.values, now: term.now, quoted: term.quoted, quotedValues: term.quotedValues, nullIsMissing: term.nullIsMissing, loose: term.loose }, leaf); });
        }
        return leaves.some(function (leaf) { return matchesColumnTerm(term, leaf); });
    }
    var blank = blankCell(value);
    var text = blank ? '' : stringifyCell(value);
    var lower = text.toLowerCase();
    var open = function (end) { return end === '' || end === '*'; };
    // A time in the cell, when the term asks for one: compared as times (worked out only then)
    var cellTime;
    var asTime = function (op, v) {
        if (blank || typeof value === 'object' || !looksLikeTime(v)) return null;
        if (cellTime === undefined) cellTime = timeOfCell(text);
        return matchesTime(op, cellTime, v, term.now);
    };
    // A duration in the cell (a request's Time): compared as one, whichever unit the search gives
    var cellMs = blank || typeof value === 'object' ? null : durationMs(text);
    var asDuration = function (op, v) {
        if (cellMs === null) return null;
        if (typeof v === 'object') {
            var lo = open(v.lo) ? null : durationAsked(v.lo), hi = open(v.hi) ? null : durationAsked(v.hi);
            if ((!open(v.lo) && !lo) || (!open(v.hi) && !hi)) return null;
            return (!lo || cellMs >= lo.ms - lo.step / 2) && (!hi || cellMs < hi.ms + hi.step / 2);
        }
        var asked = durationAsked(v);
        if (!asked) return null;
        // (`=`: the cell rounds to what was typed, at the detail it was typed in: 2.7s is 2650 to 2749 ms)
        if (op === '=') return cellMs >= asked.ms - asked.step / 2 && cellMs < asked.ms + asked.step / 2;
        return op === '>' ? cellMs > asked.ms : op === '<' ? cellMs < asked.ms : op === '>=' ? cellMs >= asked.ms : cellMs <= asked.ms;
    };
    var is = function (v) {
        // (blank, null, missing: what the cell is, not what it says)
        var word = cellWord(term, v);
        if (word) return word === CELL_WORDS.missing && term.nullIsMissing ? value === null || word.test(value) : word.test(value);
        var lasted = asDuration('=', v);
        if (lasted !== null) return lasted;
        var timed = asTime('=', v);
        if (timed !== null) return timed;
        if (typeof v === 'object') {
            return !blank && (open(v.lo) || compareCell(text, v.lo) >= 0) && (open(v.hi) || compareCell(text, v.hi) <= 0);
        }
        if (v === '""') return blank;
        if (/[*?]/.test(v)) return wildcardToRegex(v, !term.loose).test(text);
        // (= ignores capitals; == is exact)
        return term.loose ? lower === v.toLowerCase() : text === v;
    };
    var has = function (v) { return lower.indexOf(v.toLowerCase()) !== -1; };
    // A long list (`@gtin==a|b|…`, often pasted): its plain values looked up at once, not tried one by one
    if ((term.op === '=' || term.op === '!=') && term.values.length > LIST_LOOKUP_AT && cellMs === null) {
        var list = listLookup(term);
        var found = (!blank && list.plain.has(term.loose ? lower : text)) || list.rest.some(is);
        return term.op === '=' ? found : !found;
    }
    switch (term.op) {
        case '=': return term.values.some(is);
        case '!=': return !term.values.some(is);
        case '~': return term.values.some(has);
        case '!~': return !term.values.some(has);
        default: {
            if (blank) return false;
            return term.values.some(function (v) {
                var lasted = asDuration(term.op, v);
                if (lasted !== null) return lasted;
                var timed = asTime(term.op, v);
                if (timed !== null) return timed;
                var c = compareCell(text, v);
                return term.op === '>' ? c > 0 : term.op === '<' ? c < 0 : term.op === '>=' ? c >= 0 : c <= 0;
            });
        }
    }
}

/**
 * The columns a term names, and the path inside them when it names a key of nested data:
 * `lines.item` is the column `lines` and the key `item` when no column answers to the whole of it.
 */
function columnsNamed(columns, name) {
    var pick = function (want) { return columns.filter(function (c) { return c.type !== 'group' && columnNamed(c, want); }); };
    var whole = pick(name);
    if (!whole.length && longName(name)) whole = pick(longName(name));
    if (whole.length || name.indexOf('.') < 0) return { columns: whole, path: [] };
    var parts = name.split('.');
    // The longest start that is a column: what is left is the way in
    for (var k = parts.length - 1; k >= 1; k--) {
        var found = pick(parts.slice(0, k).join('.'));
        if (found.length) return { columns: found, path: parts.slice(k).filter(Boolean) };
    }
    return { columns: [], path: [] };
}

/**
 * A search that uses `blank` (after =, not in quotes) shows why a cell matched: the table turns its ¶ on
 * when some of the cells found only look empty (#30). This is the test for that: of a row the search
 * found, does a column a `blank` term names hold a value (or, with a key named, a value inside) that is
 * blank but not truly blank? null when the search has no `blank` term.
 *
 *   var test = SearchMatcher.looksBlankTest(parsed, columns);   columns: as matchesRow's
 *   if (test && shownRows.some(function (row) { return test(row, read); })) table.specialCharacters = true;
 *
 * @param {object|Array} parsedTerms - Output of parseSearchExpression()
 * @param {Array} columns
 * @returns {null|function(object, function(object, string): *): boolean}
 */
function looksBlankTest(parsedTerms, columns) {
    if (!parsedTerms || !parsedTerms.clauses) return null;
    var asks = [];
    parsedTerms.clauses.forEach(function (clause) {
        (clause.columnTerms || []).forEach(function (t) {
            if (t.op === '=' && t.values.some(function (v) { return cellWord(t, v) === CELL_WORDS.blank; })) asks.push(columnsNamed(columns || [], t.column));
        });
    });
    if (!asks.length) return null;
    var onlyLooks = function (v) { return isBlank(v) && !isTrulyBlank(v); };
    return function (row, read) {
        return asks.some(function (a) {
            return a.columns.some(function (c) {
                var v = read(row, c.id);
                var nested = v !== null && typeof v === 'object' && !isMissing(v);
                return a.path.length || nested ? leafValues(v, a.path).some(onlyLooks) : onlyLooks(v);
            });
        });
    };
}

/**
 * Parse a single raw term string into a structured term object.
 * @param {string} raw - Trimmed term string
 * @returns {{pattern: string, negated: boolean, exact: boolean, hasWildcards: boolean, andGroup: number, _regex: RegExp|null}}
 */
function parseSingleTerm(raw, opts) {
    var negated = false;
    var exact = false;
    var pattern = raw;

    // Check for negation prefix. Trim any whitespace between the `-` and the term
    // so `door - 1a6` (space on both sides) behaves the same as `door -1a6`.
    if (pattern.charAt(0) === '-' && pattern.length > 1) {
        var afterDash = pattern.substring(1).replace(/^\s+/, '');
        if (afterDash.length > 0) {
            negated = true;
            pattern = afterDash;
        }
    }

    // `@@word`: searched in every column, the ones not shown too (a plain word: only those shown).
    // James, 2026-11-21: "just the word only searches on what's visible… a deep search… @@"
    // Only the Hub's lists have it (James, 2026-11-23: "@@ only for hub"): `opts.deep`. Anywhere
    // else `@@word` reads as the plain word, so a habit from the Hub still finds things
    var deep = false;
    if (pattern.indexOf('@@') === 0) {
        deep = !!(opts && opts.deep);
        pattern = pattern.substring(2);
    }

    // Check for exact match (quoted)
    if (pattern.length >= 2 && pattern.charAt(0) === '"' && pattern.charAt(pattern.length - 1) === '"') {
        exact = true;
        pattern = pattern.substring(1, pattern.length - 1);
    }

    var hasWildcards = !exact && (pattern.indexOf('*') !== -1 || pattern.indexOf('?') !== -1);

    var compiledRegex = null;
    if (hasWildcards) {
        compiledRegex = wildcardToRegex(pattern);
    }

    return {
        pattern: pattern,
        negated: negated,
        exact: exact,
        deep: deep,
        hasWildcards: hasWildcards,
        andGroup: 0,
        _regex: compiledRegex
    };
}

/**
 * Split a string on commas, but not commas inside double quotes.
 * @param {string} str
 * @returns {string[]}
 */
function splitOnCommas(str) {
    var parts = [];
    var current = '';
    var inQuotes = false;

    for (var i = 0; i < str.length; i++) {
        var ch = str.charAt(i);
        if (ch === '"') {
            inQuotes = !inQuotes;
            current += ch;
        } else if (ch === ',' && !inQuotes) {
            parts.push(current);
            current = '';
        } else {
            current += ch;
        }
    }
    parts.push(current);
    return parts;
}

/**
 * Split a string on boundary `+` and `-` operators. An operator is "at boundary" when
 * it's the first character of `str` or directly preceded by whitespace. Inside quotes,
 * characters are always literal. `+` is consumed as a separator; `-` stays attached to
 * the following token so `parseSingleTerm` recognises it as a negation prefix.
 *
 * @param {string} str
 * @returns {string[]}
 */
function splitOnBoundaryOperators(str) {
    var parts = [];
    var current = '';
    var inQuotes = false;

    for (var i = 0; i < str.length; i++) {
        var ch = str.charAt(i);
        var atBoundary = i === 0 || /\s/.test(str.charAt(i - 1));

        if (ch === '"') {
            inQuotes = !inQuotes;
            current += ch;
        } else if (!inQuotes && ch === '+' && atBoundary) {
            parts.push(current);
            current = '';
        } else if (!inQuotes && ch === '-' && atBoundary) {
            parts.push(current);
            current = '-';
        } else {
            current += ch;
        }
    }
    parts.push(current);
    return parts;
}

/**
 * Split a string on whitespace, outside double quotes: `get "bulk upload" -paused` →
 * `get`, `"bulk upload"`, `-paused`. (A `-` with a space after it stays with the next word.)
 * @param {string} str
 * @returns {string[]}
 */
function splitOnSpaces(str) {
    var parts = [];
    var current = '';
    var inQuotes = false;
    for (var i = 0; i < str.length; i++) {
        var ch = str.charAt(i);
        if (ch === '"') { inQuotes = !inQuotes; current += ch; continue; }
        if (!inQuotes && /\s/.test(ch)) {
            if (current === '-') continue;   // (`- word`: the dash is the next word's)
            if (current) parts.push(current);
            current = '';
            continue;
        }
        current += ch;
    }
    if (current) parts.push(current);
    return parts;
}

/**
 * A plain word, or a value, as searching reads it: lower case, `-` `_` `.` `/` and spaces as one
 * space, trimmed. So `bulk up` finds `bulk-upload`, and `/inventory` finds `GET /inventory`.
 * @param {string} text
 * @returns {string}
 */
function normWords(text) {
    return String(text == null ? '' : text).toLowerCase().replace(/[\s\-_./]+/g, ' ').trim();
}

/**
 * Convert a wildcard pattern to an anchored, case-insensitive RegExp.
 * All regex special chars are escaped except * and ? which map to .* and . respectively.
 * @param {string} pattern
 * @returns {RegExp}
 */
function wildcardToRegex(pattern, exact) {
    var escaped = '';
    for (var i = 0; i < pattern.length; i++) {
        var ch = pattern.charAt(i);
        if (ch === '*') {
            escaped += '.*';
        } else if (ch === '?') {
            escaped += '.';
        } else if (/[\\^$.|+()[\]{}]/.test(ch)) {
            escaped += '\\' + ch;
        } else {
            escaped += ch;
        }
    }
    return new RegExp('^' + escaped + '$', exact ? '' : 'i');
}

/**
 * Issue #270c: stringify a cell value for search matching. Object/array cells
 * (e.g. selected expand-cell arrays, nested payloads) must be deep-stringified
 * so their inner content is searchable — the old `String(value)` collapsed them
 * to `[object Object]`, so text that plainly existed in the response never
 * matched. Falls back to `String()` on cyclic/unserialisable values.
 *
 * @param {*} value - Raw cell value
 * @returns {string}
 */
function stringifyCell(value) {
    if (value === null || value === undefined) return String(value);
    if (typeof value === 'object') {
        try {
            return JSON.stringify(value);
        } catch (e) {
            return String(value);
        }
    }
    return String(value);
}

/**
 * Test whether a single parsed term matches a cell string value.
 *
 * @param {{pattern: string, negated: boolean, exact: boolean, hasWildcards: boolean, _regex: RegExp|null}} term
 * @param {string} cellString - The string value of a cell
 * @returns {boolean} true if the term's pattern matches (ignoring negation — caller handles that)
 */
function matchesValue(term, cellString) {
    if (term.hasWildcards && term._regex) {
        return term._regex.test(cellString);
    }
    // A word, or a quoted phrase (its words together, in order): read the same way in both
    var want = normWords(term.pattern);
    if (!want) return cellString.toLowerCase().indexOf(term.pattern.toLowerCase()) !== -1;
    return normWords(cellString).indexOf(want) !== -1;
}

/**
 * Test whether any column in a row matches the parsed search terms.
 *
 * Single rule: every comma is OR, every clause is independent.
 *   - A clause fires when ALL its positives match AND NONE of its negatives match.
 *   - The row is included if any clause fires.
 *   - A pure-negative clause (e.g. `-error`) is treated as "no positives to satisfy",
 *     so it fires whenever none of its negatives are in the row.
 *
 * To exclude something across every OR alternative, repeat it in each clause:
 * `foo -err,bar -err` rather than `foo,bar -err` (which would mean "foo OR (bar AND NOT err)").
 *
 * Built on planSearch (one plan per search and set of columns, kept), so a screen testing a
 * cell's value once (Query's engine) gets the same answers as this.
 *
 * @param {Array} parsedTerms - Output of parseSearchExpression()
 * @param {object} row - A data row object
 * @param {Array} columns - Column definitions with .id and .type properties
 * @param {function} extractNestedValue - Function(row, columnId) → value
 * @returns {boolean} true if the row should be included
 */
function matchesRow(parsedTerms, row, columns, extractNestedValue) {
    var plan = planFor(parsedTerms, columns);
    var terms = plan.terms;
    return plan.rowMatches(function (i) {
        var t = terms[i];
        for (var c = 0; c < t.columns.length; c++) {
            if (t.test(extractNestedValue(row, t.columns[c]))) return true;
        }
        return false;
    });
}

/** (the last plan made for a search, kept while its columns are the same array: a screen that
    changes its columns passes a new one, as every caller does) */
var PLANS = typeof WeakMap === 'function' ? new WeakMap() : null;
function planFor(parsedTerms, columns) {
    if (!PLANS || !parsedTerms || typeof parsedTerms !== 'object') return planSearch(parsedTerms, columns);
    var kept = PLANS.get(parsedTerms);
    if (kept && kept.columns === columns) return kept.plan;
    var plan = planSearch(parsedTerms, columns);
    PLANS.set(parsedTerms, { columns: columns, plan: plan });
    return plan;
}

/**
 * A search taken apart for a screen that tests each distinct value once (Query's engine: each
 * distinct text is stored once). matchesRow is this plan, cell by cell.
 *
 *   var plan = SearchMatcher.planSearch(SearchMatcher.parseSearchExpression(text), columns);
 *   plan.terms[i] = { kind: 'word', deep, columns: [ids], test(value) }       a plain word (the columns
 *                                                                           shown) or @@word (every column)
 *                 | { kind: 'column', column, columns: [ids], test(value) }  @column, typed or not (the
 *                                                                           columns that name: none, none met)
 *   plan.rowMatches(hit)    hit(i): is term i met in this row, in any of its columns? Asked lazily,
 *                           only for the terms the answer still needs. Commas, spaces, - and the
 *                           clauses applied as matchesRow applies them.
 *
 * The contract: test(value) depends on that one cell's value only (not its column, not its row;
 * a date is read against the search's "now", fixed when it was parsed), so its answer may be kept
 * per distinct value. It reads the value as matchesRow does: null as "null", a number as its text,
 * an object as its JSON (a word), or by its values inside (a column term).
 *
 * @param {object|Array} parsedTerms - Output of parseSearchExpression()
 * @param {Array} columns - Column definitions with .id, .type and .hidden
 * @returns {{terms: Array, rowMatches: function(function(number): boolean): boolean}}
 */
function planSearch(parsedTerms, columns) {
    var terms = [];
    var cols = columns || [];
    var shown = [];
    var every = [];
    cols.forEach(function (c) {
        if (c.type === 'group') return;
        every.push(c.id);
        if (!c.hidden) shown.push(c.id);
    });
    var word = function (t) {
        terms.push({ kind: 'word', deep: !!t.deep, columns: t.deep ? every : shown, term: t, test: function (value) { return matchesValue(t, stringifyCell(value)); } });
        return terms.length - 1;
    };
    var column = function (t) {
        var named = columnsNamed(cols, t.column);
        terms.push({ kind: 'column', column: t.column, columns: named.columns.map(function (c) { return c.id; }), term: t, test: function (value) { return matchesColumnTerm(t, value, named.path); } });
        return terms.length - 1;
    };
    // Each clause (between commas): its column terms all met, and its words' groups (a group:
    // every positive met, no negative)
    var groupsOf = function (words) {
        var groups = {};
        var order = [];
        (words || []).forEach(function (t) {
            var g = groups[t.andGroup];
            if (!g) { g = groups[t.andGroup] = { positives: [], negatives: [] }; order.push(g); }
            (t.negated ? g.negatives : g.positives).push(word(t));
        });
        return order;
    };
    var clauses;
    if (!parsedTerms) clauses = [];
    else if (parsedTerms.clauses) {
        // (no clause at all: every row)
        clauses = parsedTerms.clauses.length ? parsedTerms.clauses.map(function (clause) {
            return { columnTerms: (clause.columnTerms || []).map(column), groups: groupsOf(clause.words) };
        }) : [];
    } else clauses = parsedTerms.length ? [{ columnTerms: [], groups: groupsOf(parsedTerms) }] : [];

    function rowMatches(hit) {
        if (!clauses.length) return true;
        for (var k = 0; k < clauses.length; k++) {
            var clause = clauses[k];
            var met = true;
            for (var t = 0; t < clause.columnTerms.length && met; t++) met = hit(clause.columnTerms[t]);
            if (!met) continue;
            if (!clause.groups.length) return true;
            for (var g = 0; g < clause.groups.length; g++) {
                var group = clause.groups[g];
                var all = true;
                for (var p = 0; p < group.positives.length && all; p++) all = hit(group.positives[p]);
                if (!all) continue;
                var none = true;
                for (var n = 0; n < group.negatives.length && none; n++) none = !hit(group.negatives[n]);
                if (none) return true;
            }
        }
        return false;
    }
    return { terms: terms, rowMatches: rowMatches };
}

/**
 * Tokenize a search string into display segments for syntax highlighting.
 *
 * Returns a flat array of `{ text, kind }` segments that, concatenated, reproduce
 * the original input verbatim. Uses the same word-boundary rule as
 * `parseSearchExpression`, so what the user sees coloured is what the parser will use.
 *
 * Kinds:
 *   'op-and'    `+` operator at a word boundary
 *   'op-not'    `-` operator at a word boundary (followed by something)
 *   'op-or'     `,` separator
 *   'quoted'    "..." quoted segment (including the quotes)
 *   'wildcard'  `*` or `?`
 *   'term-1'    plain term in an even-indexed OR group (0, 2, 4, ...)
 *   'term-2'    plain term in an odd-indexed OR group (alternates so adjacent OR groups separate visually)
 *
 * Characters in `term-N` segments include any literal `+`/`-`/whitespace that did
 * not qualify as an operator.
 *
 * A column term is 'col-name', 'col-op', 'col-value'; with `headings` given (the table's column
 * names), a name that is none of them is 'col-unknown', and one of `hidden` (searched, but not
 * shown in the table) is 'col-hidden'.
 *
 * @param {string} searchString
 * @param {string[]} [headings]
 * @param {string[]} [hidden]   those of the headings not shown
 * @returns {Array<{text: string, kind: string}>}
 */
var DISPLAY_TERM_AT = new RegExp('^@("[^"]*"?|[^\\s=!~<>",]*)(\\s*)(!==|==|!=|!~|>=|<=|=|~|>|<)?(\\s*)' + COLUMN_VALUE_SRC + '?');
function tokenizeForDisplay(searchString, headings, hidden, opts) {
    if (!searchString) return [];
    // With the table's columns given: a name that is none of them (nor a key inside one) is
    // 'col-unknown', shown in red. Not while it is still being typed: a start of a column's
    // name, with no operator yet, is on its way to being one
    var known = (headings || []).filter(function (h) { return h; }).map(function (h) { return String(h).toLowerCase(); });
    var unseen = (hidden || []).map(function (h) { return String(h).toLowerCase(); });
    var nameKind = function (raw, hasOp) {
        if (!headings) return 'col-name';
        var name = unquote(raw).toLowerCase();
        if (!name) return 'col-name';
        var is = known.filter(function (h) { return h === name || name.indexOf(h + '.') === 0; })
            .sort(function (a, b) { return b.length - a.length; })[0];
        // (a short name, `@st`, coloured as the field it stands for)
        if (!is && longName(name) && known.indexOf(longName(name)) !== -1) is = longName(name);
        // (a column searched but not shown in the table: told apart, so a match there is no surprise)
        if (is) return unseen.indexOf(is) !== -1 ? 'col-hidden' : 'col-name';
        if (!hasOp && known.some(function (h) { return h.indexOf(name) !== -1; })) return 'col-name';
        return 'col-unknown';
    };

    var segments = [];
    var i = 0;
    var len = searchString.length;
    var orGroupIndex = 0;
    var atGroupStart = true;
    var prevChar = '';

    function termKind() {
        return (orGroupIndex % 2 === 0) ? 'term-1' : 'term-2';
    }

    // `orGroup: -1` flags a segment that visually sits BETWEEN groups (the comma
    // separator) so the renderer can skip the chip background on it.
    function push(text, kind, betweenGroups) {
        segments.push({
            text: text,
            kind: kind,
            orGroup: betweenGroups ? -1 : orGroupIndex
        });
    }

    while (i < len) {
        var ch = searchString.charAt(i);

        // `@@word`: a word searched in every column, shown or not ('deep', coloured as a hidden column);
        // only where the search has it (the Hub's lists): elsewhere the plain word it reads as
        if (ch === '@' && searchString.charAt(i + 1) === '@' && (i === 0 || /[\s,+\-]/.test(searchString.charAt(i - 1)))) {
            var dm = /^@@("[^"]*"?|[^\s,]*)/.exec(searchString.slice(i));
            push(dm[0], opts && opts.deep ? 'deep' : termKind(), false);
            i += dm[0].length;
            prevChar = searchString.charAt(i - 1);
            atGroupStart = false;
            continue;
        }

        // A column term at a word boundary: @column, its operator, its value
        if (ch === '@' && (i === 0 || /[\s,]/.test(searchString.charAt(i - 1)))) {
            var m = DISPLAY_TERM_AT.exec(searchString.slice(i));
            push('@' + m[1], nameKind(m[1], !!m[3]), false);
            if (m[3]) {
                push(m[2] + m[3] + m[4], 'col-op', false);
                if (m[5]) push(m[5], 'col-value', false);
            } else if (m[2]) {
                push(m[2], termKind(), false);
            }
            i += m[0].length - (m[3] ? 0 : (m[4] || '').length + (m[5] || '').length);
            prevChar = searchString.charAt(i - 1);
            atGroupStart = false;
            continue;
        }

        // Whitespace — preserve, attribute to current term-kind so spacing stays themed
        if (/\s/.test(ch)) {
            push(ch, termKind(), false);
            prevChar = ch;
            i++;
            continue;
        }

        // Comma — always OR separator (outside quotes; we're not in a quote here)
        if (ch === ',') {
            push(',', 'op-or', true);
            orGroupIndex++;
            atGroupStart = true;
            prevChar = ',';
            i++;
            continue;
        }

        var atBoundary = atGroupStart || /\s/.test(prevChar);

        if (ch === '+' && atBoundary) {
            push('+', 'op-and', false);
            atGroupStart = false;
            prevChar = '+';
            i++;
            continue;
        }

        if (ch === '-' && atBoundary) {
            // Treat as NOT if a real term follows — skip any whitespace between
            // the dash and the next character (so `foo - bar` lights up too).
            var lookahead = i + 1;
            while (lookahead < len && /\s/.test(searchString.charAt(lookahead))) lookahead++;
            var nextChar = (lookahead < len) ? searchString.charAt(lookahead) : '';
            if (nextChar !== '' && nextChar !== ',') {
                push('-', 'op-not', false);
                atGroupStart = false;
                prevChar = '-';
                i++;
                continue;
            }
            // Lone `-` (or trailing `-` followed only by whitespace) falls through and becomes literal
        }

        if (ch === '"') {
            var quoted = '"';
            i++;
            while (i < len) {
                quoted += searchString.charAt(i);
                if (searchString.charAt(i) === '"') {
                    i++;
                    break;
                }
                i++;
            }
            push(quoted, 'quoted', false);
            atGroupStart = false;
            prevChar = '"';
            continue;
        }

        if (ch === '*' || ch === '?') {
            push(ch, 'wildcard', false);
            atGroupStart = false;
            prevChar = ch;
            i++;
            continue;
        }

        // Plain term — accumulate until a special char (whitespace/comma/quote/wildcard)
        // `+` and `-` are accumulated as literals since by this point they're not at a boundary
        // (the boundary checks above already consumed any operator-mode + / -).
        var text = '';
        while (i < len) {
            var c = searchString.charAt(i);
            if (/\s/.test(c) || c === ',' || c === '"' || c === '*' || c === '?') break;
            text += c;
            prevChar = c;
            i++;
        }
        if (text) {
            push(text, termKind(), false);
            atGroupStart = false;
        }
    }

    return segments;
}

/**
 * The column terms in a search, where they are in the text: `@name`, its operator and its value
 * (`-@status=error` with its `-`). Not `@@word`: that is a word in every column, never a column's.
 * As the box's colours read them: a term starts at the start, or after a space or a comma.
 *
 * @param {string} text
 * @returns {Array<{start: number, end: number, name: string, op: string, done: boolean}>}
 *   name: unquoted, as typed; op: its operator ('' for none); done: not still being typed (an
 *   operator, or a space or a comma after the name)
 */
function columnTerms(text) {
    var out = [];
    var s = String(text || '');
    for (var i = 0; i < s.length; i++) {
        var ch = s.charAt(i);
        if (ch === '"') { var close = s.indexOf('"', i + 1); if (close < 0) break; i = close; continue; }
        if (ch !== '@') continue;
        if (s.charAt(i + 1) === '@') { var deep = /^@@("[^"]*"?|[^\s,]*)/.exec(s.slice(i)); i += deep[0].length - 1; continue; }
        // (`-@name` and `+@name`: the sign goes with the term)
        var start = i;
        if (i > 0 && /[-+]/.test(s.charAt(i - 1)) && (i === 1 || /[\s,]/.test(s.charAt(i - 2)))) start = i - 1;
        else if (i > 0 && !/[\s,]/.test(s.charAt(i - 1))) continue;
        var m = DISPLAY_TERM_AT.exec(s.slice(i));
        // (no operator: the term is the name alone, the space after it not its own)
        var end = i + (m[3] ? m[0].length : 1 + m[1].length);
        var name = unquote(m[1]);
        // (`done`: no longer being typed: it has its operator, or a space or a comma follows the name)
        if (name) out.push({ start: start, end: end, name: name, op: m[3] || '', done: !!m[3] || /[\s,]/.test(s.charAt(end)) });
        i = end - 1;
    }
    return out;
}

/**
 * Which of `columns` the search's column terms name (James, 2026-11-23: a filter icon in their
 * headings). Columns as the search takes them, { id, name, aliases }, or names; a term with a key
 * inside a column (`@lines.item`) names that column.
 *
 * @returns {string[]}   the ids named (for names given as text: the names)
 */
function columnsIn(text, columns) {
    var cols = (columns || []).map(function (c) { return typeof c === 'string' ? { id: c, name: c } : c; });
    var ids = [];
    columnTerms(text).forEach(function (t) {
        columnsNamed(cols, t.name).columns.forEach(function (c) { if (ids.indexOf(c.id) < 0) ids.push(c.id); });
    });
    return ids;
}

/**
 * The search without the terms that name any of `columns` (James, 2026-11-23: "if a column is
 * removed from table, so should its search filter"). Every other part is kept as typed: words,
 * `@@word`s, other columns' terms. The comma or the spaces the term leaves are tidied.
 *
 * @param {string} text
 * @param {Array} columns   the columns gone, { id, name, aliases } or names
 * @param {Array} [keep]    the columns still there: a term that names one of them too stays
 *                          (`@sku=1` with BL's sku gone and C1's sku still shown)
 * @returns {string}
 */
function withoutColumns(text, columns, keep) {
    var s = String(text || '');
    var asCols = function (list) { return (list || []).map(function (c) { return typeof c === 'string' ? { id: c, name: c } : c; }); };
    var cols = asCols(columns);
    var kept = asCols(keep);
    if (!cols.length) return s;
    var gone = columnTerms(s).filter(function (t) { return columnsNamed(cols, t.name).columns.length > 0 && !columnsNamed(kept, t.name).columns.length; });
    if (!gone.length) return s;
    for (var k = gone.length - 1; k >= 0; k--) s = s.slice(0, gone[k].start) + s.slice(gone[k].end);
    // (a comma left with nothing on one side goes; spaces close up)
    return s.replace(/\s*,(\s*,)+/g, ',').replace(/^\s*,\s*/, '').replace(/\s*,\s*$/, '').replace(/[ \t]{2,}/g, ' ').trim();
}

/**
 * GitHub Issue #261: paint the find box's highlight mirror (the coloured copy of what is typed,
 * behind the transparent input). Shared by the Console and Compare (#298).
 */
function renderHighlight(mirrorEl, value, headings, hidden, opts) {
    if (!mirrorEl) return;
    var segments = tokenizeForDisplay(value, headings, hidden, opts);
    if (segments.length === 0) {
        mirrorEl.textContent = '';
        return;
    }
    mirrorEl.innerHTML = segments.map(function(seg) {
        var escaped = seg.text
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
        var groupCls = seg.orGroup >= 0 ? ' search-tok-grp-' + (seg.orGroup % 2) : '';
        return '<span class="search-tok search-tok-' + seg.kind + groupCls + '">' + escaped + '</span>';
    }).join('');
}

/*
 * Suggestions for `@`: typing `@` lists the columns (by heading, those holding what is typed
 * first); a column picked or typed in full lists the operators. Pure: the box asks with what is
 * typed up to the caret and the column headings.
 */
/**
 * The keys found inside nested data (lists and objects), under a path of keys: what `@column.`
 * can be followed by. First seen first, from the values given (a sample of a column's cells).
 */
function nestedKeys(values, path) {
    var seen = {};
    var out = [];
    var walk = function (value, rest) {
        if (out.length >= 50) return;
        if (Array.isArray(value)) { for (var i = 0; i < value.length; i++) walk(value[i], rest); return; }
        if (value === null || typeof value !== 'object' || value.$dbmnMissing === true) return;
        Object.keys(value).forEach(function (key) {
            if (rest.length) { if (key.toLowerCase() === rest[0].toLowerCase()) walk(value[key], rest.slice(1)); return; }
            var low = key.toLowerCase();
            if (!seen[low] && !/[\s=!~<>",.@]/.test(key)) { seen[low] = true; out.push(key); }
        });
    };
    (values || []).forEach(function (value) { walk(value, path || []); });
    return out;
}

/** The keys inside the column a heading names, from the first rows: for a find box's `keys`. */
function nestedKeysFor(rows, columns, heading, path, extract) {
    var named = (columns || []).filter(function (c) { return c.type !== 'group' && columnNamed(c, heading); });
    if (!named.length) return [];
    var values = [];
    (rows || []).slice(0, 200).forEach(function (row) {
        named.forEach(function (c) { values.push(extract ? extract(row, c.id) : row[c.id]); });
    });
    return nestedKeys(values, path);
}

/**
 * What kind of values these are, for the suggestions: 'yesno' (true and false), 'number', 'date'
 * (ISO 8601 text), 'nested' (lists and objects), 'text', or '' when there is nothing to go by.
 */
function typeOfValues(values) {
    var seen = 0, kinds = { yesno: 0, number: 0, date: 0, nested: 0 };
    for (var i = 0; i < (values || []).length && seen < 200; i++) {
        var v = values[i];
        if (blankCell(v)) continue;
        seen++;
        if (typeof v === 'boolean') kinds.yesno++;
        else if (typeof v === 'number') kinds.number++;
        else if (typeof v === 'object') kinds.nested++;
        else if (typeof v === 'string' && ISO_TIME_RE.test(v.trim())) kinds.date++;
    }
    if (!seen) return '';
    if (kinds.nested) return 'nested';
    if (kinds.yesno === seen) return 'yesno';
    if (kinds.number === seen) return 'number';
    if (kinds.date === seen) return 'date';
    return 'text';
}
var TYPE_WORDS = { text: 'text', number: 'number', yesno: 'yes/no', date: 'date', nested: 'nested', duration: 'time taken' };
/** The operators that fit a kind of column, in the order offered, each with its words. */
var TYPE_OPS = {
    text: [['=', 'is, any capitals (a|b either)'], ['==', 'is exactly'], ['!=', 'is not, any capitals'], ['!==', 'is not exactly'], ['~', 'contains, any capitals'], ['!~', "doesn't contain, any capitals"]],
    number: [['>', 'more than'], ['<', 'less than'], ['=', 'is, or between (10..90)'], ['>=', 'at least'], ['<=', 'at most'], ['!=', 'is not']],
    yesno: [['=', 'is'], ['!=', 'is not']],
    duration: [['>', 'more than (2s, 500ms)'], ['<', 'less than'], ['=', 'is, or between (1s..5s)'], ['>=', 'at least'], ['<=', 'at most'], ['!=', 'is not']],
    date: [['>', 'after'], ['<', 'before'], ['=', 'on, or between'], ['>=', 'on or after'], ['<=', 'on or before']],
    nested: [['=', 'any value inside is, any capitals'], ['==', 'any value inside is exactly'], ['~', 'contains'], ['!=', 'no value inside is, any capitals'], ['!==', 'no value inside is exactly'], ['!~', "doesn't contain"]]
};
/** What a date column is offered after an operator. */
var DATE_VALUES = {
    '>': [['today', 'after today'], ['yesterday', 'after yesterday'], ['7d', 'in the last 7 days'], ['30d', 'in the last 30 days'], ['2h', 'in the last 2 hours']],
    '<': [['today', 'before today'], ['7d', 'more than 7 days ago'], ['30d', 'more than 30 days ago']],
    '=': [['today', 'today'], ['yesterday', 'yesterday'], ['7d..', 'the last 7 days'], ['30d..', 'the last 30 days'], ['30d..7d', 'between 30 and 7 days ago']]
};
DATE_VALUES['>='] = [['today', 'today or later'], ['yesterday', 'yesterday or later'], ['7d', 'in the last 7 days'], ['30d', 'in the last 30 days']];
DATE_VALUES['<='] = [['today', 'today or earlier'], ['yesterday', 'yesterday or earlier'], ['7d', '7 days ago or earlier']];

/**
 * Where `typed` meets a name at the start of one of its words, or -1: the name's own start, after a
 * `.` `_` `-` `/` or space, or a capital after a small letter or a digit (quantityOnHand: quantity, On,
 * Hand). Never inside a word, so "bl" is not found in "Available" (James, 2026-11-22: "@bl" listed
 * quantityAvailable). Typed text may run on across words ("onhand", "bl.qua").
 */
function wordStartAt(name, typed) {
    var text = String(name);
    var low = text.toLowerCase();
    var want = String(typed || '').toLowerCase();
    if (!want) return 0;
    var gap = /[._\-\/\s]/;
    for (var i = 0; i < text.length; i++) {
        var starts = i === 0 || (gap.test(text[i - 1]) && !gap.test(text[i])) || (/[A-Z]/.test(text[i]) && /[a-z0-9]/.test(text[i - 1]));
        if (starts && low.indexOf(want, i) === i) return i;
    }
    return -1;
}
var OP_WORDS = { '=': 'is, any capitals (a|b either, 1..9 between)', '==': 'is exactly', '!=': 'is not, any capitals', '!==': 'is not exactly', '~': 'contains', '!~': "doesn't contain", '>': 'more than', '<': 'less than', '>=': 'at least', '<=': 'at most' };
function columnSuggestions(typed, headings, keysOf, typesOf, hidden, valuesOf, adds, deep, more) {
    // (`more.list`: the box can take a pasted list, "Paste a list…" offered after `@column=`)
    var listing = !!(more && more.list);
    var text = String(typed || '');
    var names = (headings || []).filter(function (h) { return h; });
    // Columns searched but not shown in the table: offered after the shown ones, and marked
    var unseen = (hidden || []).map(function (h) { return String(h).toLowerCase(); });
    var isHidden = function (h) { return unseen.indexOf(String(h).toLowerCase()) !== -1; };
    // Of those, the ones a search for them adds to the table (James, 2026-11-23: "@ search which
    // returns column that is hidden, should ADD the column"): said so
    var adding = (adds || []).map(function (h) { return String(h).toLowerCase(); });
    var isAdded = function (h) { return adding.indexOf(String(h).toLowerCase()) !== -1; };
    var quote = function (h) { return /\s/.test(h) ? '"' + h + '"' : h; };
    var keys = function (heading, path) { return (keysOf && keysOf(heading, path)) || []; };
    // The kind of a column (or of a key inside it), when the box knows: '' leaves everything as it was
    var typeOf = function (heading, path) { return (typesOf && typesOf(heading, path || [])) || ''; };
    var named = function (name) {
        var low = String(name).toLowerCase();
        var whole = names.filter(function (h) { return h.toLowerCase() === low; })[0];
        // (a short name, `@m`, offers what its field does)
        if (!whole && longName(low)) whole = names.filter(function (h) { return h.toLowerCase() === longName(low); })[0];
        if (whole) return { heading: whole, path: [] };
        var start = names.filter(function (h) { return low.indexOf(h.toLowerCase() + '.') === 0; }).sort(function (a, b) { return b.length - a.length; })[0];
        return start ? { heading: start, path: name.slice(start.length + 1).split('.').filter(Boolean) } : null;
    };
    // The operators, and after them "is one of…": a pasted list (not for yes/no, dates or times)
    var withList = function (ops, heading, kind) {
        if (!listing || !heading || kind === 'yesno' || kind === 'date' || kind === 'duration') return ops;
        return ops.concat([{ text: '=…', label: 'is one of… (paste a list)', action: 'list', column: heading, op: '=', start: text.length, end: text.length, values: [], prefix: '=' }]);
    };
    // `@column>` with a value begun: what a yes/no or a date column can be asked; with `valuesOf`,
    // the values a column holds (a list's tags, Systems…), the one after the last `|` when several
    // (the words for what a cell is are offered after = and != on any column, so this is read always)
    var valued = /(^|[\s,])@("[^"]+"|[^\s=!~<>",]+)(!==|==|!=|!~|>=|<=|=|~|>|<)((?:(?:"[^"]*"|[^\s",|]*)\|)*)("[^"]*"?|[^\s",|]*)$/.exec(text);
    if (valued) {
        var col = named(unquote(valued[2]));
        var kind = col ? typeOf(col.heading, col.path) : '';
        // (the value begun, its quotes off: `"Harbour Foods"` just picked is Harbour Foods)
        var begun = unquote(valued[5]).toLowerCase();
        var from = text.length - valued[5].length;
        var offer = kind === 'yesno' ? [['true', ''], ['false', '']] : kind === 'date' ? (DATE_VALUES[valued[3]] || []) : [];
        var picked = valued[4] ? valuePieces(valued[4].slice(0, -1)).map(function (p) { return p.text.toLowerCase(); }).filter(Boolean) : [];
        // (the column's values among the rows the rest of the search finds: this term left out, so a second value can be added)
        var given = col && valuesOf ? (valuesOf(col.heading, text.slice(0, valued.index + valued[1].length).trim()) || []) : [];
        // (a screen that counted its cells says how many are blank, null or missing: `{ word, count }`; those
        // words are then offered only when there are some, James 2026-12-22 "just show relevant options")
        var known = given.filter(function (v) { return !v.word; });
        var counted = given.filter(function (v) { return v.word; });
        var equals = valued[3] === '=' || valued[3] === '!=' || valued[3] === '==' || valued[3] === '!==';
        // A value just picked (it is all of what is typed): the others are offered after it, a `|` between
        var whole = !!(equals && begun && known.some(function (v) { return String(v.value).toLowerCase() === begun; }));
        // (the start of the term's values, for a pasted list: it takes their place)
        var valuesAt = text.length - valued[4].length - valued[5].length;
        // ("Paste a list…" before a value is begun, or after one picked: not over a value being typed)
        var paste = listing && col && equals && !offer.length && (!begun || whole)
            ? [{ text: 'Paste a list…', label: 'any of many values', action: 'list', column: col.heading, op: valued[3], start: valuesAt, end: text.length, values: picked.length || begun ? valuePieces(text.slice(valuesAt)).map(function (p) { return p.text; }).filter(Boolean) : [] }]
            : [];
        // After = and !=: blank, null and missing (CELL_WORDS), after the column's own values, with their meanings
        var words = valued[3] === '=' || valued[3] === '!=' || valued[3] === '==' || valued[3] === '!=='
            ? Object.keys(CELL_WORDS)
                .filter(function (w) { return w.indexOf(begun) === 0 && w !== begun && picked.indexOf(w) === -1; })
                .map(function (w) {
                    if (!counted.length) return { text: w, label: CELL_WORDS[w].says, start: from, end: text.length };
                    var c = counted.filter(function (x) { return x.word === w; })[0];
                    if (!c || !c.count) return null;
                    return { text: w, label: (c.label || String(c.count)) + ' · ' + CELL_WORDS[w].says.replace(/^[a-z]+ \((.*)\)$/, '$1'), start: from, end: text.length };
                })
                .filter(Boolean)
            : [];
        if (!offer.length && known.length && (equals || valued[3] === '~' || valued[3] === '!~')) {
            if (whole) picked = picked.concat([begun]);
            var at = whole ? text.length : from;
            // (a value with a space is written in quotes; those already picked before a `|` aren't offered again)
            return known
                .filter(function (v) { var low = String(v.value).toLowerCase(); return (whole || low.indexOf(begun) !== -1) && low !== '' && picked.indexOf(low) === -1; })
                .sort(function (a, b) { var x = String(a.value).toLowerCase().indexOf(begun) === 0 ? 0 : 1, y = String(b.value).toLowerCase().indexOf(begun) === 0 ? 0 : 1; return (whole ? 0 : x - y) || (b.count || 0) - (a.count || 0); })
                .slice(0, 10)
                .map(function (v) { return { text: (whole ? '|' : '') + listValue([v.value]), label: v.label || (v.count != null ? String(v.count) : ''), start: at, end: text.length, value: true }; })
                .concat(whole ? [] : words)
                .concat(paste);
        }
        return offer
            .filter(function (o) { return o[0].indexOf(begun) === 0 && o[0] !== begun; })
            .map(function (o) { return { text: o[0], label: o[1], start: from, end: text.length }; })
            .concat(words)
            .concat(paste);
    }
    var at = /(^|[\s,])@("[^"]*|[^\s=!~<>",]*)$/.exec(text);
    if (at) {
        var start = at.index + at[1].length;
        var typedName = unquote(at[2]);
        var partial = typedName.toLowerCase();
        // `@column.`: the keys inside that column's nested data (then the keys inside those)
        var inside = nestedSuggestions(typedName, names, keys, start, text, typeOf, isAdded);
        if (inside) return inside;
        // `@` alone, with columns not shown: first, `@@` (a word searched in every column)
        var deepFirst = deep && !at[2] && unseen.length ? [{ text: '@@', label: 'a word in every column, shown or not', start: start, end: text.length, hidden: true }] : [];
        var exact = names.filter(function (h) { return h.toLowerCase() === partial; });
        // (a short name, `@m`: the field it stands for first, written out when picked)
        var longFor = !exact.length && longName(partial) ? names.filter(function (h) { return h.toLowerCase() === longName(partial); })[0] : '';
        // Typed in full: on to the operators (and a dot, when it holds nested data)
        if (exact.length && at[2].length) return withList(opSuggestions(text, text.length, keys(exact[0], []).length > 0, typeOf(exact[0], [])), exact[0], typeOf(exact[0], []));
        return deepFirst.concat(names
            .map(function (h) { return { h: h, pos: wordStartAt(h, partial) }; })
            .filter(function (x) { return x.pos !== -1; })
            .concat(longFor && wordStartAt(longFor, partial) === -1 ? [{ h: longFor, pos: 0 }] : [])
            .sort(function (a, b) { return (b.h === longFor ? 1 : 0) - (a.h === longFor ? 1 : 0) || (isHidden(a.h) ? 1 : 0) - (isHidden(b.h) ? 1 : 0) || (a.pos === 0 ? 0 : 1) - (b.pos === 0 ? 0 : 1) || a.h.localeCompare(b.h); })
            // (the list scrolls: every field a Hub list has fits, hidden ones last)
            .slice(0, 30)
            .map(function (x) {
                var label = TYPE_WORDS[typeOf(x.h, [])] || (keys(x.h, []).length ? 'column, nested' : 'column');
                var item = { text: '@' + quote(x.h), label: isAdded(x.h) ? label + ' · adds it' : isHidden(x.h) ? label + ' · not shown' : label, start: start, end: text.length };
                if (x.h === longFor) item.label = '@' + partial + ' is short for it';
                if (isHidden(x.h)) item.hidden = true;
                return item;
            }));
    }
    // `@column ` picked: the operators
    var picked = /(^|[\s,])@("[^"]+"|[^\s=!~<>",]+)$/.exec(text);
    if (picked) { var whole = named(unquote(picked[2])); return withList(opSuggestions(text, text.length, false, whole ? typeOf(whole.heading, whole.path) : ''), whole && !whole.path.length ? whole.heading : '', whole ? typeOf(whole.heading, whole.path) : ''); }
    return [];
}

/** After `@column.` (and `@column.key.`): the keys there, those holding what is typed first; a key typed in full, the operators. */
function nestedSuggestions(typedName, names, keys, start, text, typeOf, isAdded) {
    typeOf = typeOf || function () { return ''; };
    isAdded = isAdded || function () { return false; };
    if (typedName.indexOf('.') < 0) return null;
    var low = typedName.toLowerCase();
    // The longest heading the text starts with, a dot after it
    var heading = names.filter(function (h) { return !/\s/.test(h) && low.indexOf(h.toLowerCase() + '.') === 0; })
        .sort(function (a, b) { return b.length - a.length; })[0];
    if (!heading) return null;
    var parts = typedName.slice(heading.length + 1).split('.');
    var last = parts.pop();
    var path = parts;
    var found = keys(heading, path);
    if (!found.length) return null;
    var lead = '@' + heading + '.' + (path.length ? path.join('.') + '.' : '');
    var whole = found.filter(function (k) { return k.toLowerCase() === last.toLowerCase(); });
    if (whole.length && last.length) return opSuggestions(text, text.length, keys(heading, path.concat([whole[0]])).length > 0, typeOf(heading, path.concat([whole[0]])));
    return found
        .map(function (k) { return { k: k, pos: wordStartAt(k, last) }; })
        .filter(function (x) { return x.pos !== -1; })
        .sort(function (a, b) { return (a.pos === 0 ? 0 : 1) - (b.pos === 0 ? 0 : 1); })
        .slice(0, 12)
        .map(function (x) {
            var label = TYPE_WORDS[typeOf(heading, path.concat([x.k]))] || (keys(heading, path.concat([x.k])).length ? 'key, nested' : 'key');
            // (a key the screen does not show, a search for it adds: said, as a column's is)
            var adds = isAdded(lead.slice(1) + x.k);
            var item = { text: lead + x.k, label: adds ? label + ' · adds it' : label, start: start, end: text.length };
            if (adds) item.hidden = true;
            return item;
        });
}
function opSuggestions(text, end, nested, type) {
    // A column whose kind is known: the operators that fit it, with words that fit it
    if (type && TYPE_OPS[type]) {
        var fitted = TYPE_OPS[type].map(function (o) { return { text: o[0], label: o[1], start: end, end: end, op: true }; });
        return nested || type === 'nested' ? [{ text: '.', label: 'a key inside it', start: end, end: end, op: true }].concat(fitted) : fitted;
    }
    var ops = COLUMN_OPS.slice().sort(function (a, b) {
        var order = ['=', '==', '!=', '!==', '~', '!~', '>', '<', '>=', '<='];
        return order.indexOf(a) - order.indexOf(b);
    }).map(function (op) { return { text: op, label: OP_WORDS[op], start: end, end: end, op: true }; });
    // Nested data: a dot goes on to the keys inside it
    return nested ? [{ text: '.', label: 'a key inside it', start: end, end: end, op: true }].concat(ops) : ops;
}

/**
 * A search in words, to show under its box: "Reading this as: poDate (date) after 12 Nov 2026 and
 * any column contains kettle". It answers "is this really read as a date?" without a type on
 * show anywhere else. Plain text; '' when the box asks nothing of a column.
 *   typesOf(heading, path): the kind of a column, as for the suggestions; headings: the columns there are
 */
/** (past how many values a list is said as a count) */
var LIST_SAID = 6;
function describeSearch(text, headings, typesOf, now, hidden, opts) {
    var terms = [];
    var rest = extractColumnTerms(String(text || ''), terms);
    // (words alone need no reading, unless one is searched in every column: that is said)
    if (!terms.length && !(opts && opts.deep && /(^|[\s,+\-])@@./.test(String(text || '')))) return '';
    var names = (headings || []).filter(function (h) { return h; });
    var day = function (ms) { return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); };
    var moment = function (t) {
        if (t.day || t.ago === 'd' || t.ago === 'w') return day(t.from);
        return day(t.from) + ' ' + new Date(t.from).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    };
    var says = terms.map(function (term) {
        var low = term.column.toLowerCase();
        var heading = names.filter(function (h) { return h.toLowerCase() === low; })[0] ||
            names.filter(function (h) { return low.indexOf(h.toLowerCase() + '.') === 0; }).sort(function (a, b) { return b.length - a.length; })[0];
        if (!heading) return 'no column called ' + term.column;
        var unseen = (hidden || []).some(function (h) { return String(h).toLowerCase() === heading.toLowerCase(); });
        var path = term.column.length > heading.length ? term.column.slice(heading.length + 1).split('.').filter(Boolean) : [];
        var type = (typesOf && typesOf(heading, path)) || '';
        var shownOp = term.typed || term.op;
        var full = ((TYPE_OPS[type] || []).filter(function (o) { return o[0] === shownOp; })[0] || [shownOp, OP_WORDS[shownOp] || shownOp])[1];
        // (", any capitals" is kept: it says which = it is; other words lose what follows a comma or a bracket)
        var word = /any capitals/.test(full) ? full.split('(')[0].trim() : full.split(/[,(]/)[0].trim();
        // (blank, null, missing: what the cell is, which has no capitals: plain is / is not)
        if (term.values.length && term.values.every(function (v) { return !!cellWord(term, v); })) word = term.op === '!=' ? 'is not' : 'is';
        var value = term.values.map(function (v) {
            if (typeof v === 'object') {
                var lo = v.lo === '' || v.lo === '*' ? null : v.lo, hi = v.hi === '' || v.hi === '*' ? null : v.hi;
                var a = lo !== null && type === 'date' ? resolveTime(lo, now) : null, b = hi !== null && type === 'date' ? resolveTime(hi, now) : null;
                if (type === 'date' && (a || lo === null) && (b || hi === null)) {
                    if (a && b && a.from > b.to) { var swap = a; a = b; b = swap; }
                    return 'from ' + (a ? moment(a) : 'any time') + ' to ' + (b ? moment(b) : 'now');
                }
                if (type === 'duration') {
                    var from = lo === null ? null : durationAsked(lo), to = hi === null ? null : durationAsked(hi);
                    return 'from ' + (lo === null ? 'anything' : from ? durationWords(from, lo) : lo + ' (not a time: 2s, 500ms)') + ' to ' + (hi === null ? 'anything' : to ? durationWords(to, hi) : hi + ' (not a time: 2s, 500ms)');
                }
                return 'from ' + (lo === null ? 'anything' : lo) + ' to ' + (hi === null ? 'anything' : hi);
            }
            // (a word for what a cell is: its meaning; quoted, the text, in its quotes so it reads as text)
            var isWord = cellWord(term, v);
            if (isWord) return isWord.says;
            if (term.quoted && cellWord({ op: term.op }, v)) return '"' + v + '"';
            if (type === 'date') { var t = resolveTime(v, now); return t ? moment(t) : v + ' (not a date)'; }
            if (type === 'duration' && v !== '""') { var asked = durationAsked(v); return asked ? durationWords(asked, v) : v + ' (not a time: 2s, 500ms)'; }
            if (type === 'yesno') return /^(true|false)$/i.test(v) ? (v.toLowerCase() === 'true' ? 'yes' : 'no') : v + ' (not true or false)';
            if (type === 'number' && v !== '""' && !isFinite(Number(v))) return v + ' (not a number)';
            return v;
        });
        // (a long list, pasted: how many, and the first few)
        value = value.length > LIST_SAID ? 'one of ' + value.length + ' values (' + value.slice(0, 3).join(', ') + ' and ' + (value.length - 3) + ' more)' : value.join(' or ');
        var ranged = term.values.some(function (v) { return typeof v === 'object'; });
        var notes = [type ? TYPE_WORDS[type] : '', unseen ? 'not shown' : ''].filter(Boolean).join(', ');
        return term.column + (notes ? ' (' + notes + ')' : '') + ' ' + (ranged ? (term.op === '!=' ? 'is not' : 'is') : word) + ' ' + value;
    });
    // The words: each found anywhere in the row (a phrase as one), or left out
    var parsedWords = parseWords(rest.replace(/,/g, ' '), opts);
    var shown = function (t) { return (t.exact ? '"' + t.pattern + '"' : t.pattern) + (t.deep ? ' (in any column, shown or not)' : ''); };
    var found = parsedWords.filter(function (t) { return !t.negated; }).map(shown);
    var without = parsedWords.filter(function (t) { return t.negated; }).map(shown);
    if (found.length) says.push('the row holds ' + found.join(' and '));
    if (without.length) says.push('not ' + without.join(' or '));
    return 'Reading this as: ' + says.join(' and ');
}

/**
 * The suggestion list under a find box (the Console's, Compare's): `@` lists the columns, then
 * the operators. Arrow keys move, Enter or Tab picks, Esc closes. Picking writes into the box and
 * fires its input event, so the page searches and colours as if it were typed.
 *
 *   SearchMatcher.attachColumnSuggest({ input, headings: () => ['sku', 'status', …],
 *       keys: (heading, path) => ['key', 'value', …],       optional: the keys inside a column's nested
 *                                                           data, listed after `@column.` (nestedKeysFor)
 *       types: (heading, path) => 'date',                   optional: the kind of a column or a key inside it
 *       values: heading => [{ value, count?, label? }],      optional: a column's values, offered after `@column=`
 *                                                           (a list's tags, Systems, environments)
 *       hidden: () => ['customer', …],                      optional: those of the headings searched but not
 *                                                           shown in the table (listed last, marked "not shown")
 *       adds: () => ['notes', …] })                         optional: those of them a search for adds to the
 *                                                           table (marked "adds it" instead)
 *                                                           ('text', 'number', 'yesno', 'date', 'nested';
 *                                                           typeOfValues works it out from values). With it
 *                                                           the list says each column's kind, offers the
 *                                                           operators that fit, and after one, true or false
 *                                                           for a yes/no column and today, 7d… for a date
 */
function attachColumnSuggest(opts) {
    var input = opts && opts.input;
    if (!input || typeof document === 'undefined') return;
    var holder = input.parentElement;
    var list = document.createElement('div');
    list.className = 'column-suggest';
    list.setAttribute('role', 'listbox');
    list.hidden = true;
    holder.appendChild(list);
    var shown = [];
    var active = 0;
    // (the box's own write, a pick: it keeps where the list is; typing starts it again on the first one)
    var picking = false;
    function close() { list.hidden = true; shown = []; }
    function render() {
        var caret = input.selectionEnd == null ? input.value.length : input.selectionEnd;
        shown = caret === input.value.length ? columnSuggestions(input.value, opts.headings ? opts.headings() : [], opts.keys, opts.types, opts.hidden ? opts.hidden() : [], opts.values, opts.adds ? opts.adds() : [], !!opts.deep, { list: typeof opts.list === 'function' }) : [];
        // (a box that knows its fields better says what each is and where it looks: `describe('@status')` → its line,
        // in place of "column")
        if (opts.describe) shown = shown.map(function (s) {
            var says = /^@/.test(s.text) ? opts.describe(s.text) : '';
            return says ? Object.assign({}, s, { label: says }) : s;
        });
        if (!shown.length) { close(); return; }
        if (active >= shown.length) active = 0;
        // (an action, "Paste a list…", is set apart from the values above it, with its icon)
        var actionIcon = typeof window !== 'undefined' && window.Icons && window.Icons.icon ? window.Icons.icon('clipboard-paste') : '';
        list.innerHTML = shown.map(function (s, i) {
            var esc = function (t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
            return '<div class="column-suggest-option' + (i === active ? ' is-active' : '') + (s.hidden ? ' is-hidden' : '') + (s.action ? ' is-action' : '') + '" role="option" data-index="' + i + '">' +
                (s.action && actionIcon ? '<span class="column-suggest-icon">' + actionIcon + '</span>' : '') +
                '<span class="column-suggest-text">' + esc(s.action ? (s.action === 'list' && s.prefix ? 'is one of…' : s.text) : s.text) + '</span>' +
                (s.label ? '<span class="column-suggest-label">' + esc(s.label) + '</span>' : '') + '</div>';
        }).join('');
        list.hidden = false;
        // (the arrow keys move past what the list shows: it scrolls to keep the chosen one in sight)
        var on = list.querySelector('.column-suggest-option.is-active');
        if (on) {
            if (on.offsetTop < list.scrollTop) list.scrollTop = on.offsetTop;
            else if (on.offsetTop + on.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = on.offsetTop + on.offsetHeight - list.clientHeight;
        }
    }
    function pick(i) {
        var s = shown[i];
        if (!s) return;
        // "Paste a list…": the screen's window takes the values, and writes them in place of the term's
        if (s.action === 'list') {
            close();
            var at = { start: s.start, end: s.end };
            opts.list({ column: s.column, op: s.op, values: s.values || [] }).then(function (values) {
                if (!values || !values.length) { input.focus(); return; }
                var written = (s.prefix || '') + listValue(values);
                input.value = input.value.slice(0, at.start) + written + input.value.slice(at.end);
                var stop = at.start + written.length;
                input.focus();
                input.setSelectionRange(stop, stop);
                input.dispatchEvent(new Event('input', { bubbles: true }));
                close();
            });
            return;
        }
        input.value = input.value.slice(0, s.start) + s.text + input.value.slice(s.end);
        var end = s.start + s.text.length;
        input.setSelectionRange(end, end);
        // (a value picked: the list stays open with the others, none chosen, so Enter ends it)
        active = s.value ? -1 : 0;
        picking = true;
        try { input.dispatchEvent(new Event('input', { bubbles: true })); } finally { picking = false; }
        input.focus();
        render();
    }
    input.addEventListener('input', function () {
        // (`@m=` written out as `@method=`, as the `=` is typed: the box then says what it searches)
        var caret = input.selectionEnd == null ? input.value.length : input.selectionEnd;
        var wide = expandShortName(input.value, caret, opts.headings ? opts.headings() : []);
        if (wide) {
            input.value = wide.text;
            input.setSelectionRange(wide.caret, wide.caret);
            input.dispatchEvent(new Event('input', { bubbles: true }));
            return;
        }
        if (!picking) active = 0;
        render();
    });
    input.addEventListener('focus', function () { render(); });
    // (the screen's values arrived after the list was drawn: drawn again, if it is open)
    input.addEventListener('dbmn-suggest-refresh', function () { if (!list.hidden || document.activeElement === input) render(); });
    // Ahead of the page's own keys (Enter, Esc), while the list is open
    input.addEventListener('keydown', function (e) {
        if (list.hidden) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            e.stopImmediatePropagation();
            active = active < 0 ? (e.key === 'ArrowDown' ? 0 : shown.length - 1) : (active + (e.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length;
            render();
        } else if (e.key === 'Enter' || e.key === 'Tab') {
            // (nothing chosen, after a value was picked: the list closes, and Enter goes on to the page)
            if (active < 0) { close(); return; }
            e.preventDefault();
            e.stopImmediatePropagation();
            pick(active);
        } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopImmediatePropagation();
            close();
        }
    }, true);
    list.addEventListener('mousedown', function (e) {
        e.preventDefault();
        var opt = e.target && e.target.closest ? e.target.closest('.column-suggest-option') : null;
        if (opt) pick(Number(opt.getAttribute('data-index')));
    });
    input.addEventListener('blur', function () { setTimeout(close, 120); });
}

/**
 * Keep the coloured copy level with the box: a long search scrolls the box sideways, and the
 * copy behind it must scroll with it, or the caret sits between the wrong letters.
 */
function followScroll(input, mirror) {
    if (!input || !mirror) return;
    var sync = function () { mirror.scrollLeft = input.scrollLeft; };
    ['input', 'scroll', 'keyup', 'keydown', 'click', 'select', 'focus'].forEach(function (ev) {
        input.addEventListener(ev, function () { sync(); requestAnimationFrame(sync); });
    });
}

// Export for use in both browser and Node.js environments
if (typeof module !== 'undefined' && module.exports) {
    // Node.js/CommonJS
    module.exports = { parseSearchExpression, matchesValue, matchesRow, planSearch, tokenizeForDisplay, columnTerms, columnsIn, withoutColumns, groupNames, renderHighlight, columnSuggestions, nestedKeys, nestedKeysFor, COLUMN_OPS, resolveTime, timeOfCell, typeOfValues, describeSearch, isBlank, isTrulyBlank, isMissing, HIDDEN_CHARACTER, hiddenCharacterKind, CELL_WORDS, looksBlankTest, SHORT_NAMES, longName, expandShortName, pastedValues, listValue, valuePieces };
} else {
    // Browser/Global
    window.SearchMatcher = { parseSearchExpression, matchesValue, matchesRow, planSearch, tokenizeForDisplay, columnTerms, columnsIn, withoutColumns, groupNames, renderHighlight, columnSuggestions, nestedKeys, nestedKeysFor, attachColumnSuggest, followScroll, COLUMN_OPS, resolveTime, timeOfCell, typeOfValues, describeSearch, isBlank, isTrulyBlank, isMissing, HIDDEN_CHARACTER, hiddenCharacterKind, CELL_WORDS, looksBlankTest, SHORT_NAMES, longName, expandShortName, pastedValues, listValue, valuePieces };
}
