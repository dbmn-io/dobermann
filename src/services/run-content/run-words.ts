// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A run's word list: every distinct word in its request and response (a batch's: its input and all its requests and
 * responses), kept in its folder, so an `@@word` reads one small file instead of every request and response.
 *
 * James, 2026-12-07: "we need @@ to work, fast everywhere". His VS Code history: 4.2 GB of requests and responses,
 * about 17 s to read for one `@@word`; as word lists, 213 MB, 0.05 s to search. Kept as plain text: words hardly
 * compress (to half), and compressing his largest list (11 MB) held the host for 0.4 s; plain, it reads in 4 ms. The web app,
 * on the workspace folder, had only been searching the runs opened that session (the rest are never loaded there).
 *
 * A word is a run of letters, digits and `_ - . @`, kept whole and lower-cased, so `@@` still finds a part of one
 * (`@@sku` finds `skuId`, `@@item-0042` finds `ITEM-0042`). A search with other characters in it (a space, a quote)
 * looks for each of its words (searchWords).
 *
 * The file's first line is what the run was when its list was made (`signature`: its requests, status and when it
 * finished); a run that changed since (a rerun, a reprocess, a resume) gets a new list.
 */
import * as fs from 'fs';

/** A run's word list, in its folder: named for the run (a single run's folder is its endpoint's, shared). */
export function runWordsName(runId: string): string {
    return `search-words-${runId.replace(/[^A-Za-z0-9_-]/g, '_')}.dbmn`;
}
const VERSION = 'dbmn-words 1';
const decoder = new TextDecoder();

const WORD = /[\p{L}\p{N}_\-.@]+/gu;
const ONLY_WORD = /^[\p{L}\p{N}_\-.@]+$/u;

/**
 * The words a search looks for in the lists. One word as it is; anything else (`"blue widget"`, `"status":"error"`, a
 * URL) its words, each to be found in the run: James, 2026-12-07, every `@@` through the lists, a phrase being both
 * words somewhere in the run rather than side by side. Empty: no word in it (`@@"{}"`), the bodies are read.
 */
export function searchWords(needle: string): string[] {
    if (ONLY_WORD.test(needle)) return [needle];
    const out = new Set<string>();
    addWords(needle, out);
    return [...out];
}

/** Add `text`'s words (lower-cased; 2 to 64 characters) to `into`. */
export function addWords(text: string, into: Set<string>): void {
    const lower = text.toLowerCase();
    WORD.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = WORD.exec(lower)) !== null) {
        const w = m[0];
        if (w.length >= 2 && w.length <= 64) into.add(w);
    }
}

/** The words as one text, a word a line: `text.includes(needle)` finds a part of any word. */
export function wordsText(words: Set<string>): string {
    return '\n' + Array.from(words).join('\n') + '\n';
}

/** The word list in `folder`, if it was made for this `signature`. */
export function readRunWords(folder: string, name: string, signature: string): string | undefined {
    try {
        const text = decoder.decode(fs.readFileSync(`${folder}/${name}`) as Uint8Array);
        const cut = text.indexOf('\n');
        if (cut < 0 || text.slice(0, cut) !== `${VERSION}\t${signature}`) return undefined;
        return text.slice(cut);
    } catch {
        return undefined;
    }
}

/** Whether `folder` has the word list made for this `signature` (its first line only is read). */
export function hasRunWords(folder: string, name: string, signature: string): boolean {
    const head = `${VERSION}\t${signature}\n`;
    const bytes = new TextEncoder().encode(head);
    const buffer = new Uint8Array(bytes.length);
    let fd: number | undefined;
    try {
        fd = fs.openSync(`${folder}/${name}`, 'r');
        const n = fs.readSync(fd, buffer, 0, buffer.length, 0);
        return n === buffer.length && decoder.decode(buffer) === head;
    } catch {
        return false;
    } finally {
        if (fd !== undefined) try { fs.closeSync(fd); } catch { /* closed */ }
    }
}

/** Keep the word list in `folder` (never in the way of the search: a folder that will not take it is left be). */
export function writeRunWords(folder: string, name: string, signature: string, text: string): void {
    try {
        fs.writeFileSync(`${folder}/${name}`, `${VERSION}\t${signature}${text}`);
    } catch {
        // (read-only or gone: it is made again next time)
    }
}
