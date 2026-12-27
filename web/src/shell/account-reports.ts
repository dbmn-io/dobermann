// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Saved queries and lookup tables in the user's DBMN account (report-sync.ts), for the web and desktop app:
 * started once the workspace folder (or this browser's storage) is ready, as VS Code does at sign-in.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { connectReports, followReports } from '../../../src/platform/supabase/report-sync-start';
import { LookupTablesStore, type LookupFolder } from '../../../src/services/lookup-tables/lookup-tables';
import { loadQueryFolder } from '../../../src/services/query/query-folder';
import type { QueryState } from '../../../src/services/query/query-store';
import type { EnvironmentConfig } from '../../../src/environmentManager';
import { browserDeviceStore } from './browser-stores';

export function startAccountReports(deps: {
    client: SupabaseClient;
    userId: string;
    /** This user's scope in the browser's stores (backend profile and user). */
    scope: string;
    queryState: QueryState;
    lookupFolder: LookupFolder;
    environments(): Promise<EnvironmentConfig[]>;
    tell(message: string): void;
    log(message: string, error?: unknown): void;
}): { catchUp(): void } {
    const followed = followReports({
        userId: deps.userId,
        device: browserDeviceStore(deps.scope),
        owners: browserDeviceStore('installation'),
        queryState: deps.queryState,
        lookups: new LookupTablesStore(deps.lookupFolder),
        loadQueries: () => loadQueryFolder(),
        environments: async () => (await deps.environments())
            .map(e => ({ id: e.id, name: e.name, secretVariables: (e as { secretVariables?: string[] }).secretVariables ?? [] })),
        tell: deps.tell,
        log: deps.log
    });
    const account = connectReports(followed.sync, deps.client, async () => (await deps.client.auth.getSession()).data.session?.access_token, deps.log);
    return { catchUp: () => account.catchUp() };
}
