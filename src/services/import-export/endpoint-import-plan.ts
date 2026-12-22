// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * What an import does with each endpoint in the file: New, Update or Skip.
 *
 * Endpoint names are unique across an install (APIEndpointManager.addEndpoint). An endpoint in the
 * file with the name of one already here IS that endpoint: it updates it, whatever folder either
 * is in. It used to update only on the same folder and name, and otherwise create a second copy
 * named "<name> (<folder>)": importing a file twice with a different folder made duplicates
 * (dbmn-platform#482). The user may choose otherwise for everything already here: keep both (the
 * imported one is numbered, "<name> (2)") or skip them.
 *
 * A name the FILE has twice (one per folder, as a Postman collection does) keeps both: the later
 * one takes its folder, "<name> (<folder>)" ("Root" for none), numbered if that is taken too. It
 * is the same every time, so importing the file again updates both rather than adding more.
 *
 * Pure logic: no vscode APIs.
 */

import { APIEndpointConfig } from '../../apiConfigManager';
import { EnvironmentConfig } from '../../environmentManager';
import { ImportItem } from './import-export.service.interface';

/** What to do with an endpoint whose name is already here. */
export type ExistingChoice = 'update' | 'both' | 'skip';

export interface EndpointImportOptions {
    /** 'update' unless given. */
    existing?: ExistingChoice;
}

export function planEndpointImports(
    endpoints: APIEndpointConfig[],
    existingEndpoints: APIEndpointConfig[],
    options: EndpointImportOptions = {}
): ImportItem[] {
    const choice = options.existing ?? 'update';
    const byName = new Map<string, APIEndpointConfig>();
    existingEndpoints.forEach(e => { if (!byName.has(key(e.name))) byName.set(key(e.name), e); });
    // Names this file has already used, and names in use once it is imported
    const inFile = new Set<string>();
    const taken = new Set<string>(byName.keys());

    return endpoints.map(endpoint => {
        // 1. A name the file has twice: the later one takes its folder
        let name = endpoint.name;
        const label = endpoint.folder || 'Root';
        for (let attempt = 1; inFile.has(key(name)); attempt++) {
            name = `${endpoint.name} (${attempt === 1 ? label : `${label} ${attempt}`})`;
        }
        inFile.add(key(name));

        // 2. A name already here: that endpoint, updated (or kept beside it, or skipped)
        const existing = byName.get(key(name));
        let action: ImportItem['action'] = existing ? 'update' : 'create';
        if (existing && choice === 'skip') action = 'skip';
        if (existing && choice === 'both') {
            const base = name;
            for (let n = 2; taken.has(key(name)) || inFile.has(key(name)); n++) name = `${base} (${n})`;
            inFile.add(key(name));
            action = 'create';
        }
        taken.add(key(name));

        const item: ImportItem = {
            type: 'endpoint',
            importItem: name === endpoint.name ? endpoint : { ...endpoint, name },
            action,
            selected: action !== 'skip'
        };
        if (existing && action !== 'create') item.existingItem = existing;
        if (name !== endpoint.name) item.renamedFrom = endpoint.name;
        return item;
    });
}

/**
 * Environments: one with the same name in the same folder is updated, otherwise it is new (two
 * environments may share a name across folders).
 */
export function planEnvironmentImports(environments: EnvironmentConfig[], existingEnvironments: EnvironmentConfig[]): ImportItem[] {
    return environments.map(environment => {
        const existing = existingEnvironments.find(e =>
            key(e.name) === key(environment.name) && (e.folder || '') === (environment.folder || ''));
        const item: ImportItem = { type: 'environment', importItem: environment, action: existing ? 'update' : 'create', selected: true };
        if (existing) item.existingItem = existing;
        return item;
    });
}

function key(name: string): string {
    return (name || '').trim().toLowerCase();
}
