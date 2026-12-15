// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A file's name from its path, cut at '/' or '\'. The web app's `path.basename` uses it: runs it reads may have been
 * recorded by VS Code on Windows, their paths written with '\' (#64).
 */
export function fileName(p: string): string {
    return p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '';
}
