// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * What the user sets once for a whole import (dbmn-platform#482): tags to add to every endpoint,
 * the System they go on, and whether a file's folders become tags.
 *
 * Tags are only ever ADDED: the tags an endpoint has in the file, and the tags the endpoint it
 * updates already has, all stay. Importing the same file twice with a different tag leaves both.
 *
 * Pure logic: no vscode APIs.
 */

import { APIEndpointConfig } from '../../apiConfigManager';
import { normaliseTag, normaliseTags } from '../../utils/tag-normalizer';

export interface ImportOptions {
    /** Added to every endpoint imported. */
    tags?: string[];
    /** The System every endpoint goes on, unless one is given for that endpoint. */
    systemId?: string;
    /** A file's folder becomes a tag, and the endpoint has no folder. */
    foldersAsTags?: boolean;
}

/** `tags`, then each of `more` it doesn't hold yet, normalised, in the order first seen. */
export function addTags(tags: readonly string[] | undefined, ...more: Array<readonly (string | undefined)[] | undefined>): string[] {
    const all: string[] = [...(tags ?? [])];
    more.forEach(list => (list ?? []).forEach(tag => { if (typeof tag === 'string') all.push(tag); }));
    return normaliseTags(all);
}

/** An endpoint from the file as it will be imported under these options. `systemId`: this endpoint's own, when the user set one. */
export function withImportOptions(endpoint: APIEndpointConfig, options: ImportOptions, systemId?: string): APIEndpointConfig {
    const folderTag = options.foldersAsTags ? normaliseTag(endpoint.folder ?? '') : null;
    const next: APIEndpointConfig = { ...endpoint, tags: addTags(endpoint.tags, folderTag ? [folderTag] : [], options.tags) };
    if (options.foldersAsTags) delete next.folder;
    const system = systemId || options.systemId;
    if (system) {
        next.systemId = system;
        // (a file's System travels by name: a System chosen here wins over it)
        delete (next as APIEndpointConfig & { systemName?: string }).systemName;
    }
    return next;
}
