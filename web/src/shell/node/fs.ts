// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Node's `fs` for the browser, the part core uses (execution files, the run history's sql.js
 * database, exports). Files live in memory and are written behind to IndexedDB, so a run's
 * history survives a reload; `mountBrowserFs` loads them before anything reads.
 *
 * Synchronous calls work on the memory copy, as core's sync calls expect.
 *
 * Runs' files in this browser's storage are not read at start (#57): only their names are, and each is read when a run
 * needs it (loadFromFolder, as for a workspace folder). Every file was read into memory at start before, a whole run
 * history held for good: 120 MB in James's browser before anything was opened (2026-12-10). The host says which files
 * wait (`loadLater`); the rest (the history database, saved queries, lookup tables) are read at start as before.
 *
 * Folder mode (#344): with the user's workspace folder picked, paths under its root (the same
 * absolute path VS Code uses) are that folder. Nothing is read until asked for: the history
 * database at start, a run's files before its Console opens (loadFromFolder). What changes is
 * written behind to the folder. A file another writer (VS Code) changed since we read or wrote
 * it is never written over: we load theirs and tell the host (onFolderChange), which merges and
 * saves again. A file that's in the folder but was never loaded here is only appended to.
 */
import { page } from '../page';
import type { FolderFile, FolderSource } from './folder-source';
import { isUnderRoot, rootsByFolderName } from '../../../../src/services/workspace/folder-check';
import { writesNow } from '../../../../src/services/workspace/write-now';
import { readsFromFolder } from '../../../../src/services/workspace/folder-reread';
import { appendedSince, withAppended } from '../../../../src/services/workspace/appended-meanwhile';

type Data = Uint8Array;

const files = new Map<string, Data>();
/**
 * Files known to be there (listed) but not read into memory yet: loadFromFolder reads them by name. A workspace
 * folder's, or this browser's own (in IndexedDB, #57: those are in `persisted` and not under the folder).
 */
const listedOnly = new Set<string>();
/** #57: bytes appended to a browser file that isn't read in: saved as its next chunk, never by reading the file first. */
const pendingTail = new Map<string, Data[]>();
/** #57: browser files renamed while not read in: their records move in IndexedDB before anything reads them. */
let moving: Promise<void> = Promise.resolve();
const dirs = new Set<string>(['/']);
const times = new Map<string, number>();
const encoder = new TextEncoder();
const decoder = new TextDecoder();

let database: IDBDatabase | undefined;
const dirty = new Set<string>();
/**
 * What IndexedDB holds for each file: its length and how many appended chunks follow the base
 * record. A file that has only grown since the last save is saved as one more chunk (its new
 * bytes), so a run's archive taking a record per transaction never rewrites the whole file.
 * Anything else (a write, a rename, a delete) saves the file whole and drops its chunks.
 */
const persisted = new Map<string, { length: number; chunks: number }>();
const rewritten = new Set<string>();
const CHUNK = '\u0000';
const chunkKey = (p: string, i: number) => `${p}${CHUNK}${String(i).padStart(8, '0')}`;
let flushTimer: ReturnType<typeof setTimeout> | undefined;
/**
 * Small JSON files written whole (a saved query, a lookup table, a setting): written out on the next tick, on their own,
 * not 300 ms on with the rest (write-now.ts). A change saved just before a reload was lost while every write waited
 * (2026-11-23: a saved search deleted, the page reloaded at once, and it came back). The rest stays batched.
 */
const soon = new Set<string>();
let soonTimer: ReturnType<typeof setTimeout> | undefined;

function norm(p: string | URL): string {
    const s = String(p).replace(/\\/g, '/');
    const parts: string[] = [];
    for (const part of s.split('/')) {
        if (!part || part === '.') continue;
        if (part === '..') parts.pop(); else parts.push(part);
    }
    return '/' + parts.join('/');
}

function parent(p: string): string {
    const i = p.lastIndexOf('/');
    return i <= 0 ? '/' : p.slice(0, i);
}

function error(code: string, syscall: string, p: string): Error {
    return Object.assign(new Error(`${code}: no such file or directory, ${syscall} '${p}'`), { code, syscall, path: p });
}

function toData(content: string | Data | ArrayBuffer | ArrayBufferView): Data {
    if (typeof content === 'string') return encoder.encode(content);
    if (content instanceof Uint8Array) return new Uint8Array(content);
    if (content instanceof ArrayBuffer) return new Uint8Array(content.slice(0));
    return new Uint8Array(content.buffer.slice(content.byteOffset, content.byteOffset + content.byteLength));
}

function encodingOf(options: unknown): string | undefined {
    if (typeof options === 'string') return options;
    return (options as { encoding?: string } | undefined)?.encoding ?? undefined;
}

function touch(p: string, appended = false): void {
    times.set(p, Date.now());
    dirty.add(p);
    if (!appended) rewritten.add(p);
    if (writesNow(p, files.get(p)?.length ?? 0, appended)) {
        soon.add(p);
        if (!soonTimer) soonTimer = setTimeout(flushSoon, 0);
        return;
    }
    if (!flushTimer) flushTimer = setTimeout(() => { void flush(); }, 300);
}

/** The small files changed since the last tick, written on their own (one flush at a time, as flush). */
function flushSoon(): void {
    soonTimer = undefined;
    const only = [...soon];
    soon.clear();
    flushing = flushing.then(() => flushNow(only), () => flushNow(only));
}

function ensureDirs(p: string): void {
    let d = parent(p);
    const chain: string[] = [];
    while (!dirs.has(d)) {
        chain.push(d);
        d = parent(d);
    }
    chain.forEach(c => dirs.add(c));
}

/** Write what changed to IndexedDB. */
export function flush(): Promise<void> {
    flushTimer = undefined;
    // One flush at a time: the folder's writes are async, and two at once could interleave
    flushing = flushing.then(() => flushNow(), () => flushNow());
    return flushing;
}

let flushing: Promise<void> = Promise.resolve();

/** `only`: these paths (still changed), the rest left for the next flush; else every changed file. */
async function flushNow(only?: string[]): Promise<void> {
    if (dirty.size === 0) return;
    const all = only ? only.filter(p => dirty.has(p)) : [...dirty];
    if (!all.length) return;
    all.forEach(p => dirty.delete(p));
    const toFolder = all.filter(inFolder);
    if (toFolder.length) await flushToFolder(toFolder);
    const paths = all.filter(p => !inFolder(p));
    if (!database || paths.length === 0) return;
    await new Promise<void>((resolve, reject) => {
        const tx = database!.transaction('files', 'readwrite');
        const store = tx.objectStore('files');
        for (const p of paths) {
            const data = files.get(p);
            const mtime = times.get(p) ?? Date.now();
            const known = persisted.get(p);
            const tail = pendingTail.get(p);
            if (!data && tail && known && storedOnly(p)) {
                // #57: appended to while not read in: the new bytes are its next chunk, the rest stays as it is
                pendingTail.delete(p);
                store.put({ data: joined(tail), mtime }, chunkKey(p, known.chunks));
                persisted.set(p, { length: known.length < 0 ? -1 : known.length + tail.reduce((n, t) => n + t.length, 0), chunks: known.chunks + 1 });
                continue;
            }
            const wasRewritten = rewritten.delete(p);
            if (!data) {
                store.delete(p);
                for (let i = 0; i < (known?.chunks ?? 0); i++) store.delete(chunkKey(p, i));
                persisted.delete(p);
            } else if (!wasRewritten && known && data.length > known.length) {
                store.put({ data: data.slice(known.length), mtime }, chunkKey(p, known.chunks));
                persisted.set(p, { length: data.length, chunks: known.chunks + 1 });
            } else if (wasRewritten || !known || data.length !== known.length) {
                for (let i = 0; i < (known?.chunks ?? 0); i++) store.delete(chunkKey(p, i));
                // A file grown by appends is a view on a bigger buffer: store just its bytes
                store.put({ data: data.byteLength === data.buffer.byteLength ? data : data.slice(), mtime }, p);
                persisted.set(p, { length: data.length, chunks: 0 });
            }
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}

/**
 * Load this browser's files (one store per `scope`: backend and user). `loadLater`: files only named now and read when
 * a run needs them (#57: a run's files), so the start reads the history database and settings, not the whole history.
 */
export async function mountBrowserFs(scope: string, options: { loadLater?: (path: string) => boolean } = {}): Promise<void> {
    database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(`dbmn-files:${scope}`, 1);
        request.onupgradeneeded = () => request.result.createObjectStore('files');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    // Names only: how many chunks each file has, never its bytes
    const chunkCounts = new Map<string, number>();
    await new Promise<void>((resolve, reject) => {
        const tx = database!.transaction('files', 'readonly');
        const cursorRequest = tx.objectStore('files').openKeyCursor();
        cursorRequest.onsuccess = () => {
            const cursor = cursorRequest.result;
            if (!cursor) return;
            const key = String(cursor.key);
            const split = key.indexOf(CHUNK);
            if (split < 0) { if (!chunkCounts.has(key)) chunkCounts.set(key, 0); }
            else { const p = key.slice(0, split); chunkCounts.set(p, (chunkCounts.get(p) ?? 0) + 1); }
            cursor.continue();
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
    const now: string[] = [];
    for (const [p, chunks] of chunkCounts) {
        ensureDirs(p);
        persisted.set(p, { length: -1, chunks });
        if (options.loadLater?.(p)) listedOnly.add(p); else now.push(p);
    }
    await readAllFromStore(now);
    page.on('pagehide', () => { void flush(); });
    // (hidden first: a closed or switched-away tab is hidden before pagehide, so the writes start sooner)
    page.on('hidden', () => { void flush(); });
}

/** Several at a time, as a folder's (READ_AT_ONCE). */
async function readAllFromStore(paths: string[], onProgress?: (done: number, total: number) => void): Promise<void> {
    let next = 0, done = 0;
    const worker = async () => {
        while (next < paths.length) {
            const p = paths[next++];
            try { await readFromStore(p); } catch (error) { console.warn(`[Files] could not read ${p}`, error); }
            done++;
            if (done % 200 === 0 || done === paths.length) onProgress?.(done, paths.length);
        }
    };
    await Promise.all(Array.from({ length: Math.min(READ_AT_ONCE, paths.length) }, worker));
}

function joined(parts: Data[]): Data {
    if (parts.length === 1) return parts[0];
    const whole = new Uint8Array(parts.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of parts) { whole.set(c, at); at += c.length; }
    return whole;
}

/**
 * #57: one of this browser's files into memory: its record and its chunks (keys `p`, then `p\0nnnnnnnn`, in order),
 * then what was appended here since and not saved yet. Renames waiting to be made in IndexedDB go first.
 */
async function readFromStore(p: string): Promise<boolean> {
    await moving;
    if (!database || files.has(p)) return files.has(p);
    const records = await new Promise<Array<{ data: Data; mtime: number }>>((resolve, reject) => {
        const tx = database!.transaction('files', 'readonly');
        const request = tx.objectStore('files').getAll(IDBKeyRange.bound(p, p + '\u0001', false, true));
        request.onsuccess = () => resolve(request.result as Array<{ data: Data; mtime: number }>);
        request.onerror = () => reject(request.error);
    });
    if (files.has(p)) return true;   // (written here while we read)
    if (!records.length) { listedOnly.delete(p); persisted.delete(p); return false; }
    const stored = joined(records.map(r => r.data));
    const tail = pendingTail.get(p);
    pendingTail.delete(p);
    listedOnly.delete(p);
    files.set(p, tail ? joined([stored, ...tail]) : stored);
    times.set(p, records[0].mtime);
    ensureDirs(p);
    persisted.set(p, { length: stored.length, chunks: records.length - 1 });
    // Many chunks: save it whole once, so loading stays quick
    if (records.length > 65) touch(p);
    return true;
}

export function existsSync(p: string): boolean {
    const n = norm(p);
    return files.has(n) || dirs.has(n) || listedOnly.has(n);
}

export function mkdirSync(p: string): void {
    const n = norm(p);
    ensureDirs(n + '/x');
}

export function writeFileSync(p: string, content: string | Data | ArrayBuffer | ArrayBufferView): void {
    const n = norm(p);
    ensureDirs(n);
    if (!inFolder(n)) { listedOnly.delete(n); pendingTail.delete(n); }   // (#57: written whole, what was stored goes)
    files.set(n, toData(content));
    touch(n);
}

/**
 * Appends grow the file in place: the bytes sit in a buffer with room to spare (doubling), so
 * a run's archive taking a block per transaction costs the block, not a copy of the whole file.
 */
export function appendFileSync(p: string, content: string | Data): void {
    const n = norm(p);
    const existing = files.get(n);
    const add = toData(content);
    if (!existing && storedOnly(n)) {
        // #57: added to a browser file not read in: kept to be saved as its next chunk, the file is never read for it
        pendingTail.set(n, [...(pendingTail.get(n) ?? []), add]);
        touch(n, true);
        return;
    }
    const length = (existing?.length ?? 0) + add.length;
    if (existing && existing.byteOffset === 0 && existing.buffer.byteLength >= length) {
        const grown = new Uint8Array(existing.buffer, 0, length);
        grown.set(add, existing.length);
        files.set(n, grown);
    } else {
        const room = new Uint8Array(Math.max(length, (existing?.length ?? 0) * 2, 4096));
        if (existing) room.set(existing);
        room.set(add, existing?.length ?? 0);
        ensureDirs(n);
        files.set(n, room.subarray(0, length));
    }
    touch(n, true);
}

/** Node's positional reads, for core code that reads part of a large file (a run archive). */
const descriptors = new Map<number, string>();
let nextDescriptor = 100;

export function openSync(p: string, _flags?: string): number {
    const n = norm(p);
    if (!files.has(n)) throw error('ENOENT', 'open', n);
    const fd = nextDescriptor++;
    descriptors.set(fd, n);
    return fd;
}

export function readSync(fd: number, buffer: Uint8Array, offset: number, length: number, position: number): number {
    const n = descriptors.get(fd);
    const data = n ? files.get(n) : undefined;
    if (!data) throw error('EBADF', 'read', String(fd));
    const count = Math.max(0, Math.min(length, data.length - position));
    buffer.set(data.subarray(position, position + count), offset);
    return count;
}

export function fstatSync(fd: number): Stats {
    const n = descriptors.get(fd);
    if (!n) throw error('EBADF', 'fstat', String(fd));
    return statSync(n);
}

export function closeSync(fd: number): void {
    descriptors.delete(fd);
}

export function readFileSync(p: string, options?: unknown): string | Data {
    const n = norm(p);
    const data = files.get(n);
    if (!data) throw error('ENOENT', 'open', n);
    return encodingOf(options) ? decoder.decode(data) : new Uint8Array(data);
}

export function renameSync(from: string, to: string): void {
    const a = norm(from), b = norm(to);
    if (!files.has(a) && storedOnly(a)) { moveStored(a, b); ensureDirs(b); return; }
    const data = files.get(a);
    if (data) {
        files.delete(a);
        touch(a);
        ensureDirs(b);
        files.set(b, data);
        touch(b);
        return;
    }
    if (!dirs.has(a)) throw error('ENOENT', 'rename', a);
    // A folder: everything under it moves
    for (const f of [...files.keys()]) {
        if (f.startsWith(a + '/')) {
            const moved = b + f.slice(a.length);
            files.set(moved, files.get(f)!);
            times.set(moved, times.get(f) ?? Date.now());
            files.delete(f);
            touch(f);
            touch(moved);
        }
    }
    for (const f of [...listedOnly]) if (f.startsWith(a + '/') && storedOnly(f)) moveStored(f, b + f.slice(a.length));
    for (const d of [...dirs]) {
        if (d === a || d.startsWith(a + '/')) {
            dirs.delete(d);
            dirs.add(b + d.slice(a.length));
        }
    }
    ensureDirs(b);
}

/**
 * #57: a browser file not read in, renamed: its records move to the new name in IndexedDB (after any save in hand,
 * and before anything reads it: readFromStore waits for `moving`).
 */
function moveStored(a: string, b: string): void {
    const known = persisted.get(a)!;
    const tail = pendingTail.get(a);
    listedOnly.delete(a); pendingTail.delete(a); persisted.delete(a); dirty.delete(a);
    listedOnly.add(b); persisted.set(b, known);
    if (tail) { pendingTail.set(b, tail); touch(b, true); }
    if (times.has(a)) { times.set(b, times.get(a)!); times.delete(a); }
    ensureDirs(b);
    const db = database;
    if (!db) return;
    moving = moving.then(() => flushing).then(() => new Promise<void>((resolve, reject) => {
        const tx = db.transaction('files', 'readwrite');
        const store = tx.objectStore('files');
        const range = IDBKeyRange.bound(a, a + '\u0001', false, true);
        const cursorRequest = store.openCursor(range);
        cursorRequest.onsuccess = () => {
            const cursor = cursorRequest.result;
            if (!cursor) return;
            store.put(cursor.value, b + String(cursor.key).slice(a.length));
            cursor.delete();
            cursor.continue();
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    })).catch(error => console.warn(`[Files] could not rename ${a}`, error));
}

export function unlinkSync(p: string): void {
    const n = norm(p);
    if (storedOnly(n)) { forgetStored(n); return; }
    if (!files.delete(n)) throw error('ENOENT', 'unlink', n);
    touch(n);
}

/** #57: a browser file not read in, deleted: its record and chunks go on the next save. */
function forgetStored(n: string): void {
    listedOnly.delete(n);
    pendingTail.delete(n);
    files.delete(n);
    touch(n);
}

export function rmSync(p: string, options?: { recursive?: boolean; force?: boolean }): void {
    const n = norm(p);
    if (files.has(n) || storedOnly(n)) {
        unlinkSync(n);
        return;
    }
    if (!dirs.has(n)) {
        if (options?.force) return;
        throw error('ENOENT', 'rm', n);
    }
    for (const f of [...files.keys()]) {
        if (f.startsWith(n + '/')) {
            files.delete(f);
            touch(f);
        }
    }
    for (const f of [...listedOnly]) if (f.startsWith(n + '/') && storedOnly(f)) forgetStored(f);
    for (const d of [...dirs]) {
        if (d === n || d.startsWith(n + '/')) dirs.delete(d);
    }
}

export function readdirSync(p: string): string[] {
    const n = norm(p);
    if (!dirs.has(n)) throw error('ENOENT', 'scandir', n);
    const prefix = n === '/' ? '/' : n + '/';
    const names = new Set<string>();
    for (const key of [...files.keys(), ...dirs, ...listedOnly]) {
        if (key !== n && key.startsWith(prefix)) names.add(key.slice(prefix.length).split('/')[0]);
    }
    return [...names];
}

export interface Stats {
    size: number;
    mtimeMs: number;
    mtime: Date;
    isFile(): boolean;
    isDirectory(): boolean;
}

export function statSync(p: string): Stats {
    const n = norm(p);
    const data = files.get(n);
    if (!data && storedOnly(n)) {
        // #57: a run's file not read in yet: a file, its size known once it has been read
        const known = persisted.get(n)!;
        const mtimeMs = times.get(n) ?? 0;
        return { size: Math.max(0, known.length), mtimeMs, mtime: new Date(mtimeMs), isFile: () => true, isDirectory: () => false };
    }
    if (!data && !dirs.has(n)) throw error('ENOENT', 'stat', n);
    const mtimeMs = times.get(n) ?? 0;
    return { size: data?.length ?? 0, mtimeMs, mtime: new Date(mtimeMs), isFile: () => !!data, isDirectory: () => !data };
}

const later = <T>(f: () => T): Promise<T> => new Promise((resolve, reject) => {
    try { resolve(f()); } catch (e) { reject(e); }
});

export const promises = {
    access: (p: string) => later(() => { if (!existsSync(p)) throw error('ENOENT', 'access', norm(p)); }),
    mkdir: (p: string) => later(() => mkdirSync(p)),
    readFile: (p: string, options?: unknown) => later(() => readFileSync(p, options)),
    writeFile: (p: string, content: string | Data, _options?: unknown) => later(() => writeFileSync(p, content)),
    appendFile: (p: string, content: string | Data) => later(() => appendFileSync(p, content)),
    rm: (p: string, options?: { recursive?: boolean; force?: boolean }) => later(() => rmSync(p, options)),
    unlink: (p: string) => later(() => unlinkSync(p)),
    rename: (a: string, b: string) => later(() => renameSync(a, b)),
    stat: (p: string) => later(() => statSync(p)),
    readdir: (p: string) => later(() => readdirSync(p))
};

/** A file as the browser gets it: for exports handed over as downloads. */
export function takeFile(p: string): Data | undefined {
    return files.get(norm(p));
}

export default {
    existsSync, mkdirSync, writeFileSync, appendFileSync, readFileSync, renameSync, unlinkSync, rmSync,
    readdirSync, statSync, openSync, readSync, fstatSync, closeSync, promises
};

// ─── Folder mode (#344) ──────────────────────────────────────────────────────

/** `aliases`: the workspace's other paths (VS Code's, another computer's): their files are the folder's too. */
let folder: { source: FolderSource; root: string; aliases: string[] } | undefined;
/** The folder's copy as we last read or wrote it: another writer changed it when these differ. */
const onDisk = new Map<string, FolderFile>();
const watched = new Set<string>();
const folderListeners = new Set<(path: string, reason: 'changed' | 'conflict') => void>();

function rootOf(p: string): string | undefined {
    if (!folder) return undefined;
    return [folder.root, ...folder.aliases].find(root => isUnderRoot(p, root));
}

/**
 * #443: a path recorded under another location of this folder that the account doesn't know (DBMN
 * for VS Code 0.3.1 never records one): found by the folder's name in it, and kept as an alias
 * once the rest of the path is in the folder. Before anything reads it: callers load first.
 */
async function learnAlias(p: string): Promise<void> {
    if (!folder || inFolder(p)) return;
    const name = folder.root.split('/').filter(Boolean).pop();
    if (!name) return;
    for (const root of rootsByFolderName(p, name)) {
        const rest = p.slice(root.length).split('/').filter(Boolean);
        const there = (await folder.source.stat(rest).catch(() => undefined)) ?? (await folder.source.list(rest).catch(() => undefined));
        if (!there) continue;
        folder.aliases.push(root);
        console.info(`[Workspace] ${root} is this folder (found by its name): its runs open from here`);
        return;
    }
}

function inFolder(p: string): boolean {
    return rootOf(p) !== undefined;
}

/** #57: a file in this browser's storage, not read into memory (only its name is known). */
function storedOnly(p: string): boolean {
    return listedOnly.has(p) && !inFolder(p) && persisted.has(p);
}

function folderParts(p: string): string[] {
    return p.slice(rootOf(p)!.length).split('/').filter(Boolean);
}

/** Read one file from the folder into memory (not marked changed). False when it isn't there. */
/**
 * `written`: after adding this many bytes of ours to the folder's file. What was appended here since (a run's response
 * arriving mid-write) is kept after the folder's copy, and goes out next (appended-meanwhile.ts, 2026-12-08).
 */
async function readFromFolder(p: string, written?: number): Promise<boolean> {
    const file = await folder!.source.read(folderParts(p));
    if (!file) return false;
    const meanwhile = written === undefined || rewritten.has(p) ? undefined : appendedSince(files.get(p), written);
    listedOnly.delete(p);
    files.set(p, withAppended(file.bytes, meanwhile));
    times.set(p, file.lastModified);
    onDisk.set(p, { size: file.size, lastModified: file.lastModified });
    ensureDirs(p);
    if (meanwhile) touch(p, true);
    return true;
}

/**
 * Use the workspace folder for everything under `root` (the account's path for it), and under
 * each of `aliases` (#441: its other paths, so runs recorded at them open too). Reads `preload`
 * now; watches `watch` for another writer every couple of seconds.
 */
export async function mountFolder(source: FolderSource, root: string, preload: string[], watch: string[], aliases: string[] = []): Promise<void> {
    const main = norm(root);
    folder = { source, root: main, aliases: [...new Set(aliases.map(norm))].filter(alias => alias !== main && alias !== '/') };
    ensureDirs(folder.root + '/x');
    for (const p of preload) await readFromFolder(norm(p));
    for (const p of watch) watched.add(norm(p));
    setInterval(() => { checkWatched().catch(error => console.warn('[Workspace] could not check the folder for changes', error)); }, 2000);
}

/** The files held in memory, by kind (the memory lines in Logs, memory-log.ts): a workspace folder's are loaded as runs open. */
export function heldStats(): { files: number; bytes: number; byKind: Record<string, { files: number; bytes: number }> } {
    const byKind: Record<string, { files: number; bytes: number }> = {};
    let bytes = 0;
    for (const [p, d] of files) {
        const name = p.split('/').pop() ?? '';
        const kind = /executions\.db/.test(name) ? 'history db' : /^search-words-/.test(name) ? 'word lists' : /response/i.test(name) ? 'responses'
            : /request/i.test(name) ? 'requests' : /\.csv$/i.test(name) ? 'input csv' : /archive|\.dbmnz?$/i.test(name) ? 'run archives' : 'other';
        const k = byKind[kind] ?? (byKind[kind] = { files: 0, bytes: 0 });
        k.files++; k.bytes += d.byteLength; bytes += d.byteLength;
    }
    return { files: files.size, bytes, byKind };
}

export function folderRoot(): string | undefined {
    return folder?.root;
}

/** Another writer changed a folder file (`changed`), or a save of ours found it changed (`conflict`). */
export function onFolderChange(listener: (path: string, reason: 'changed' | 'conflict') => void): () => void {
    folderListeners.add(listener);
    return () => folderListeners.delete(listener);
}

/**
 * Before code reads synchronously: the files (`paths`) and the files directly in folders
 * (`folders`, not below) that aren't in memory yet, or that another writer changed since they
 * were read (folder-reread.ts: a later VS Code run grows a run archive held here, #459).
 * Nothing outside folder mode.
 */
export async function loadFromFolder(paths: string[], folders: string[] = [], options: LoadOptions = {}): Promise<void> {
    await loadFromStore(paths, folders, options);
    if (!folder) return;
    const wanted: string[] = [];
    const seen = new Set<string>();
    const want = (p: string) => { if (!seen.has(p)) { seen.add(p); wanted.push(p); } };
    for (const raw of paths) {
        const p = norm(raw);
        await learnAlias(p);
        if (inFolder(p)) want(p);
    }
    for (const raw of folders) {
        const d = norm(raw);
        await learnAlias(d);
        if (!inFolder(d)) continue;
        const entries = await folder.source.list(folderParts(d));
        if (!entries) continue;
        dirs.add(d);
        for (const { name, kind } of entries) {
            const p = `${d}/${name}`;
            if (kind === 'directory') { dirs.add(p); continue; }
            if (kind !== 'file') continue;
            // (`listOnly`: known to be there, read when asked for: a Console opening a batch of 176,500 files)
            if (options.listOnly) { if (!files.has(p)) listedOnly.add(p); } else want(p);
        }
    }
    // Several at a time: one after another, a file was a couple of milliseconds of waiting on the browser
    let next = 0, done = 0;
    options.onProgress?.(0, wanted.length);
    const worker = async () => {
        while (next < wanted.length) {
            const p = wanted[next++];
            try { await refreshFromFolder(p); } catch (error) { console.warn(`[Workspace] could not read ${p}`, error); }
            done++;
            if (done % 200 === 0 || done === wanted.length) options.onProgress?.(done, wanted.length);
        }
    };
    await Promise.all(Array.from({ length: Math.min(READ_AT_ONCE, wanted.length) }, worker));
}

/**
 * #57: the same for this browser's own files (those named at start, not read): the ones asked for, and those directly in
 * `folders` unless only listing is asked for (they are known already).
 */
async function loadFromStore(paths: string[], folders: string[], options: LoadOptions): Promise<void> {
    const wanted = new Set(paths.map(norm).filter(storedOnly));
    if (!options.listOnly) {
        const under = new Set(folders.map(norm).filter(d => !inFolder(d)));
        if (under.size) for (const p of listedOnly) if (under.has(parent(p)) && storedOnly(p)) wanted.add(p);
    }
    if (!wanted.size) return;
    options.onProgress?.(0, wanted.size);
    await readAllFromStore([...wanted], options.onProgress);
}

/** Of these, the folder files listed but not read yet (a batch's requests, before the Console asks for them). */
export function notLoaded(paths: string[]): string[] {
    return [...new Set(paths.map(norm))].filter(p => listedOnly.has(p));
}

/** How many folder files are read at once (measured in Chromium: 0.4 ms a file at 32, 2.2 ms one at a time). */
const READ_AT_ONCE = 32;

export interface LoadOptions {
    /** How far it has got: files read, of how many. */
    onProgress?: (done: number, total: number) => void;
    /** The folders' files are only listed (existsSync knows them); each is read when loaded by name. */
    listOnly?: boolean;
}

/** A path as the browser's files are named (forward slashes, from the root). */
export function normPath(p: string): string {
    return norm(p);
}

/** Which of the folder files directly in `folders` (or listed in `paths`) are held in memory now. */
export function heldFromFolder(paths: string[], folders: string[] = []): Set<string> {
    const wanted = new Set(paths.map(norm));
    const under = new Set(folders.map(norm));
    const out = new Set<string>();
    for (const p of files.keys()) if ((inFolder(p) || persisted.has(p)) && (wanted.has(p) || under.has(parent(p)))) out.add(p);
    return out;
}

/**
 * Let go of folder files held in memory (they are read from the folder again when asked for). Only what the folder
 * already has: nothing waiting to be saved. An `@@word` making a run's word list loads the run's files and lets them
 * go after (2026-12-07): every file read from the folder was held for good, and a whole history is gigabytes.
 */
export function releaseFromFolder(paths: Iterable<string>): void {
    for (const raw of paths) {
        const p = norm(raw);
        if (dirty.has(p) || soon.has(p) || watched.has(p) || writing.has(p)) continue;
        if (!inFolder(p)) {
            // #57: a browser file goes back to being only named, when what's held is what's stored
            const known = persisted.get(p);
            const data = files.get(p);
            if (known && data && known.length === data.length && known.length >= 0) { files.delete(p); listedOnly.add(p); }
            continue;
        }
        if (files.delete(p)) listedOnly.add(p);
        onDisk.delete(p);
    }
}

/** Read a folder file when it isn't held, or the folder's copy changed since (and nothing of ours waits to be saved). */
async function refreshFromFolder(p: string): Promise<void> {
    const held = files.has(p);
    if (!held) { await readFromFolder(p); return; }
    if (dirty.has(p) || writing.has(p)) return;
    const now = await folder!.source.stat(folderParts(p));
    if (!readsFromFolder(held, dirty.has(p) || writing.has(p), onDisk.get(p), now)) return;
    await readFromFolder(p);
    console.info(`[Workspace] ${p} changed in the folder since it was read: read again`);
}

async function checkWatched(): Promise<void> {
    for (const p of watched) {
        if (dirty.has(p) || writing.has(p)) continue;   // ours to save first; the save checks
        const file = await folder!.source.stat(folderParts(p));
        if (!file) continue;
        const known = onDisk.get(p);
        if (known && file.size === known.size && file.lastModified === known.lastModified) continue;
        if (dirty.has(p) || writing.has(p)) continue;   // changed here while we looked
        await readFromFolder(p);
        console.info(`[Workspace] ${p} changed in the folder (another writer saved): picking it up`);
        folderListeners.forEach(listener => listener(p, 'changed'));
    }
}

/**
 * Files on their way to the folder right now. Until the browser closes its write the folder shows the file empty
 * (a new one) or as it was, so reading it back then would replace what is held with that: a batch's input file,
 * asked for by the Console as the run opened, came back empty and the batch stopped after its first requests
 * (2026-12-08). Not read from the folder until the write is done.
 */
const writing = new Set<string>();

async function flushToFolder(paths: string[]): Promise<void> {
    paths.forEach(p => writing.add(p));
    try {
        await writeToFolder(paths);
    } finally {
        paths.forEach(p => writing.delete(p));
    }
}

async function writeToFolder(paths: string[]): Promise<void> {
    const source = folder!.source;
    for (const p of paths) {
        const data = files.get(p);
        const wasRewritten = rewritten.delete(p);
        const parts = folderParts(p);
        if (!data) {
            await source.remove(parts);
            onDisk.delete(p);
            continue;
        }
        const before = await source.stat(parts);
        // Gone from the folder (or never there): nothing of another writer's to keep
        if (!before) onDisk.delete(p);
        const known = onDisk.get(p);
        const changedThere = !!before && !!known && (before.size !== known.size || before.lastModified !== known.lastModified);
        if (changedThere && wasRewritten) {
            // Another writer saved it since we read it: never write over them. Take theirs; the
            // host merges ours in and saves again.
            await readFromFolder(p);
            console.info(`[Workspace] ${p} changed in the folder before our save: merging, then saving again`);
            folderListeners.forEach(listener => listener(p, 'conflict'));
            continue;
        }
        let after: FolderFile | undefined;
        if (!wasRewritten && known && data.length > known.size && !changedThere) {
            after = await source.write(parts, data.slice(known.size), known.size);          // grown: just the new bytes
        } else if (before && !wasRewritten && (changedThere || (!known && before.size > 0))) {
            // Appended to a file someone else also grew, or one this browser never loaded: add
            // our bytes after what's there (a run archive's records stand on their own)
            await source.write(parts, known ? data.slice(known.size) : data, before.size);
            await readFromFolder(p, data.length);
            continue;
        } else {
            after = await source.write(parts, data.byteLength === data.buffer.byteLength ? data : data.slice());
        }
        if (after) onDisk.set(p, after);
    }
}
