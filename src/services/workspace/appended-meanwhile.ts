// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The web app writes a file it appends to (a run's archive) to the workspace folder behind, and, the first time it
 * writes to one it never loaded (a run of an endpoint with older runs in the folder), adds its bytes after what is there
 * and reads the whole file back (web/src/shell/node/fs.ts). Both wait on the browser. An append made here in the
 * meantime was overwritten by that read: the copy read back has only what was written (2026-12-08: a run's response
 * arrived 330 ms in, in the middle of the first write, and the run showed Completed with no response; its log stopped
 * at "request sent"). The read keeps them: the folder's copy, then what was appended here after the bytes it wrote.
 */

/** What was appended to `mine` after its first `written` bytes went out; undefined when nothing was. */
export function appendedSince(mine: Uint8Array | undefined, written: number): Uint8Array | undefined {
    return mine && mine.length > written ? mine.slice(written) : undefined;
}

/** The folder's copy read back, with `meanwhile` (appendedSince) after it. */
export function withAppended(readBack: Uint8Array, meanwhile: Uint8Array | undefined): Uint8Array {
    if (!meanwhile?.length) return readBack;
    const whole = new Uint8Array(readBack.length + meanwhile.length);
    whole.set(readBack);
    whole.set(meanwhile, readBack.length);
    return whole;
}
