// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * SQL endpoints (dobermann#75): Format, for the SQL editor. No package: a few rules over the same lexer the read-only
 * check uses, so only spacing and the case of keywords change. Strings, quoted names, comments and {{variables}} are
 * kept exactly, and the formatted query is the same query (sql-format.test.ts checks every token).
 *
 *   SELECT i.sku AS "sku",
 *          s.on_hand AS "quantityOnHand"
 *   FROM   stock s
 *   JOIN   item i ON i.sku = s.sku
 *   WHERE  s.on_hand < i.reorder_point
 *   AND    i.sku LIKE {{SkuPrefix}}
 *   ORDER BY i.reorder_point - s.on_hand DESC
 *
 * A clause starts its own line, its keyword padded so what follows lines up; a SELECT list puts each column on its own
 * line; a subquery in brackets is indented under the line that opens it.
 */
import { lexSql, type SqlToken } from './sql-text';

// Capitalised. (Not words that are often column names too, such as first, last, date, time, rows, range, current:
// they are left as typed)
const KEYWORDS = new Set([
    'select', 'distinct', 'from', 'where', 'and', 'or', 'not', 'in', 'is', 'null', 'like', 'ilike', 'between', 'exists',
    'join', 'inner', 'left', 'right', 'full', 'outer', 'cross', 'lateral', 'on', 'using', 'as', 'group', 'by', 'having',
    'order', 'asc', 'desc', 'limit', 'offset', 'union', 'all', 'intersect', 'except', 'with', 'recursive', 'case', 'when',
    'then', 'else', 'end', 'cast', 'true', 'false', 'over', 'partition', 'interval'
]);

/** Clause words that start a line, longest first, so LEFT OUTER JOIN is one clause. */
const CLAUSES: string[][] = [
    ['left', 'outer', 'join'], ['right', 'outer', 'join'], ['full', 'outer', 'join'],
    ['left', 'join'], ['right', 'join'], ['full', 'join'], ['inner', 'join'], ['cross', 'join'],
    ['group', 'by'], ['order', 'by'], ['union', 'all'],
    ['select'], ['from'], ['where'], ['join'], ['having'], ['limit'], ['offset'], ['fetch'], ['union'], ['intersect'],
    ['except'], ['window'], ['and'], ['or'], ['with']
];

const PAD = 6;   // 'SELECT'.length: a clause's keyword and what follows line up

type Frame = { indent: number; inSelect: boolean; caseDepth: number; subquery: boolean; inWith: boolean };

/** The query formatted. Throws SqlTextError when it can't be read to the end (an open quote or comment). */
export function formatSql(sql: string): string {
    const tokens = lexSql(sql).filter(t => t.kind !== 'space');
    const lines: string[] = [];
    let line = '';
    const stack: Frame[] = [{ indent: 0, inSelect: false, caseDepth: 0, subquery: false, inWith: false }];
    const top = () => stack[stack.length - 1];
    const newLine = (indent: number) => {
        if (line.trim()) lines.push(line.replace(/\s+$/, ''));
        line = ' '.repeat(indent);
    };
    const word = (t: SqlToken | undefined) => (t && t.kind === 'word' ? t.text.toLowerCase() : '');
    const nextIs = (i: number, ...words: string[]) => words.every((w, k) => word(tokens[i + k]) === w);
    // Space before a token, by what it is and what came before
    const glue = (t: SqlToken, prev: SqlToken | undefined): string => {
        if (!prev || /\s$/.test(line) || line === '') return '';
        // Touching in the query, they touch here: <=, ||, ::, 100, -1, count(*), i.sku (only a comma gets a space after)
        if (prev.kind !== 'comment' && t.start === prev.start + prev.text.length && !(prev.kind === 'punct' && prev.text === ',')) return '';
        if (t.kind === 'punct' && (t.text === ',' || t.text === ')' || t.text === '.' || t.text === ':' || t.text === ']')) return '';
        if (t.kind === 'semicolon') return '';
        if (prev.kind === 'punct' && (prev.text === '(' || prev.text === '.' || prev.text === '[')) return '';
        if (prev.kind === 'punct' && prev.text === ':' ) return '';
        // ::type casts, and a function's bracket: count(*), not count (*)
        if (t.kind === 'punct' && t.text === ':' ) return '';
        if (t.kind === 'punct' && (t.text === '(' || t.text === '[') && (prev.kind === 'word' || prev.kind === 'name') && !KEYWORDS.has(prev.text.toLowerCase())) return '';
        return ' ';
    };

    let prev: SqlToken | undefined;
    for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i];
        const frame = top();
        if (t.kind === 'comment') {
            const text = t.text.replace(/\s+$/, '');
            if (text.startsWith('--')) {
                line += (/^\s*$/.test(line) ? '' : ' ') + text;
                newLine(frame.indent);
            } else {
                line += (/^\s*$/.test(line) ? '' : ' ') + text;
            }
            prev = t;
            continue;
        }
        if (t.kind === 'word') {
            const w = t.text.toLowerCase();
            if (w === 'case') frame.caseDepth++;
            if (w === 'end' && frame.caseDepth > 0) frame.caseDepth--;
            // (inside plain brackets, a function's or a condition's, nothing starts a line)
            const plain = stack.length > 1 && !frame.subquery;
            const clause = !plain && frame.caseDepth === 0 && !(w === 'and' && isBetweenAnd(tokens, i))
                ? CLAUSES.find(c => nextIs(i, ...c)) : undefined;
            if (clause) {
                const head = clause.map(c => c.toUpperCase()).join(' ');
                newLine(frame.indent);
                line += head + ' '.repeat(Math.max(1, PAD + 1 - head.length));
                if (clause[0] === 'select') frame.inSelect = true;
                else if (!(clause[0] === 'and' || clause[0] === 'or')) frame.inSelect = false;
                if (clause[0] === 'with') frame.inWith = true;
                i += clause.length - 1;
                prev = tokens[i];
                continue;
            }
            line += glue(t, prev) + (KEYWORDS.has(w) ? t.text.toUpperCase() : t.text);
            prev = t;
            continue;
        }
        if (t.kind === 'punct' && t.text === '(') {
            const opensQuery = nextIs(i + 1, 'select') || nextIs(i + 1, 'with');
            line += glue(t, prev) + '(';
            stack.push({ indent: opensQuery ? frame.indent + 4 : frame.indent, inSelect: false, caseDepth: 0, subquery: opensQuery, inWith: false });
            prev = t;
            continue;
        }
        if (t.kind === 'punct' && t.text === ')') {
            const closing = stack.length > 1 ? stack.pop()! : frame;
            if (closing.subquery) newLine(top().indent);
            line += ')';
            prev = t;
            continue;
        }
        if (t.kind === 'punct' && t.text === ',') {
            line += ',';
            if (frame.inSelect && frame.caseDepth === 0) newLine(frame.indent + PAD + 1);
            else if (frame.inWith && frame.caseDepth === 0 && stack.length === 1) newLine(frame.indent);
            prev = t;
            continue;
        }
        line += glue(t, prev) + t.text;
        prev = t;
    }
    newLine(0);
    return lines.join('\n');
}

/** This AND belongs to a BETWEEN (x BETWEEN a AND b): it stays on the line. */
function isBetweenAnd(tokens: SqlToken[], i: number): boolean {
    for (let k = i - 1; k >= 0 && k >= i - 8; k--) {
        const t = tokens[k];
        if (t.kind !== 'word') continue;
        const w = t.text.toLowerCase();
        if (w === 'between') return true;
        if (w === 'and' || w === 'or' || w === 'where' || w === 'on' || w === 'when') return false;
    }
    return false;
}
