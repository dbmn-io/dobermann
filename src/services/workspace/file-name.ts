// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A file's name from its path, cut at '/' or '\'. The web app's `path.basename` uses it: runs it reads may have been
 * recorded by VS Code on Windows, their paths written with '\' (#64).
 */
export function fileName(p: string): string {
    return p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '';
}

/**
 * The folder a path is in, cut at '/' or '\' (posix `dirname`'s answers otherwise: '.' for a bare name, '/' at the
 * top). The web app's `path.dirname` uses it, for the same reason as `fileName`.
 */
export function folderOf(p: string): string {
    const n = p.replace(/[\\/]+$/, '');
    const i = Math.max(n.lastIndexOf('/'), n.lastIndexOf('\\'));
    if (i < 0) return '.';
    return i === 0 ? '/' : n.slice(0, i);
}
