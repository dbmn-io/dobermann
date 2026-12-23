// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The version of Dobermann a template needs (#30, James 2026-12-04: "if I share this with someone on an older version,
 * it's not gonna work"). Copy to Share writes `// Needs Dobermann 0.5.1 or later` above the endpoint when a placeholder
 * is written in a way 0.5.0 can't read. 0.5.0 skips a `//` line it doesn't know, so the line is safe to send it.
 *
 * What 0.5.0 read (its modifier-parser.ts): `name` or `name:type`, then parts after `|`, each trimmed: opt, null, notrim,
 * upper, lower, int, asString, ceil, floor, rnd(N), ifblank:'text', list:…, lookup:…, lu:…, a length (3, 3-10, 3-, -10),
 * a comparison (>0, <=50) or a date shift (+2d). `2..5` and `round:2` are new. Anything else is new: rules after a space (`string opt`), a calculated
 * value (`FX:`), `@name`, a step 0.5.0 didn't have, or a part with words in it (`list:uom wms`).
 * Generated (`A8:`) and environment (`ENV:`) values are left out: their spelling didn't change.
 */

/** The first version that reads every placeholder written the new way. */
export const NEW_SPELLINGS_SINCE = '0.5.1';
/** The first version that reads a lookup's keys, `lookup:shipcodes order_type=@orderType ship_code` (after 0.5.5). */
export const LOOKUP_KEYS_SINCE = '0.5.6';

// (0.5.0's modifier-parser.ts, token for token: lengths were 3, 3-10, 3- and -10; rounding was rnd(2))
const OLD_PARTS: RegExp[] = [
    /^(opt|null|notrim|upper|lower|int|asstring|ceil|floor)$/i,
    /^rnd\(\d+\)$/i,
    /^ifblank:'[^']*'$/i,
    /^(list|lookup|lu):\S+$/i,
    /^\d+$/, /^-\d+$/, /^\d+-$/, /^\d+-\d+$/,
    /^(>=?|<=?)-?\d+(\.\d+)?$/,
    /^[+-]\d+[dwMyhm]$/
];

/** Split at `|` outside single quotes (an ifblank's text may hold one). */
function parts(content: string): string[] {
    const out: string[] = [];
    let cur = '';
    let quoted = false;
    for (const ch of content) {
        if (ch === "'") quoted = !quoted;
        if (ch === '|' && !quoted) { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur);
    return out.map(p => p.trim());
}

/** True when 0.5.0 could read this placeholder's content (between its braces). */
export function readByOldVersions(content: string): boolean {
    const text = content.trim();
    if (/^(A8|ENV):/i.test(text)) return true;
    if (/^FX:/i.test(text) || text.includes('@')) return false;
    const [head, ...rest] = parts(text);
    if (!/^[^\s:]+(:[A-Za-z]+)?$/.test(head)) return false;
    return rest.every(p => p !== '' && OLD_PARTS.some(re => re.test(p)));
}

/** The version a template's body needs, or null when 0.5.0 reads all of it. Lines commented out aren't sent: skipped. */
export function templateNeedsVersion(body: string): string | null {
    let needs: string | null = null;
    for (const line of String(body || '').split('\n')) {
        const live = line.replace(/^\s*\/\/.*$/, '');
        for (const m of live.matchAll(/\{\{([^}]*)\}\}/g)) {
            if (parts(m[1]).slice(1).some(p => /^lookup:[^']*=/i.test(p))) return LOOKUP_KEYS_SINCE;
            if (!readByOldVersions(m[1])) needs = NEW_SPELLINGS_SINCE;
        }
    }
    return needs;
}

/** The line Copy to Share writes first, or '' when none is needed. */
export function shareNeedsLine(body: string): string {
    const v = templateNeedsVersion(body);
    return v ? `// Needs Dobermann ${v} or later` : '';
}
