// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The changelog that ships inside the extension, for Home's "New in vX.Y.Z" card.
 *
 * The packaging tool stores it as `changelog.md`, in lower case, while the repo holds
 * `CHANGELOG.md`. On a file system that tells the two apart (Linux), asking for the one name
 * misses the other, so both are tried.
 */
import * as fs from 'fs';
import * as path from 'path';

const NAMES = ['CHANGELOG.md', 'changelog.md'];

/** The bundled changelog's text, or null when the folder holds none. */
export function readBundledChangelog(extensionPath: string): string | null {
    for (const name of NAMES) {
        try {
            return fs.readFileSync(path.join(extensionPath, name), 'utf8');
        } catch {
            // try the next name
        }
    }
    return null;
}
