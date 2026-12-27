// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Saved queries and lookup tables in the account (report-sync.ts), as VS Code, the web app and the desktop app
 * start it: the same files, the same rules.
 *
 * - `followReports` hears this app's own saves and deletes (query-store.ts onQueryChange, a lookup store's onChange):
 *   a save is sent a moment later; a delete the user made is noted at once, signed out too, so it reaches the account
 *   when they next sign in. A change made because of the account (`elsewhere`) is never passed back.
 * - `connectReports` keeps it in step with the signed-in account, both ways, from now on.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { IKeyValueStore } from '../interfaces/key-value-store.interface';
import { ReportSync, type LocalReports, type ReportItem } from '../../services/catalogue/report-sync';
import { listQueries, onQueryChange, removeQuery, saveQuery, type QueryEnvironmentRef, type QueryState, type SavedQuery } from '../../services/query/query-store';
import type { LookupTablesStore } from '../../services/lookup-tables/lookup-tables';
import { SupabaseReportStore } from './supabase-report-store';

export interface ReportsHere {
    /** Whose account, and this app's memory for it (per user). */
    userId: string;
    device: Pick<IKeyValueStore, 'get' | 'update'>;
    /** For the whole computer: who each item here was synced with. */
    owners: Pick<IKeyValueStore, 'get' | 'update'>;
    queryState: QueryState;
    lookups: LookupTablesStore;
    /** The web app reads the Queries folder's files when asked: first, before they're listed. */
    loadQueries?: () => Promise<void>;
    /** The environments here, with what each marks secret. Throws when they can't be read (then nothing is sent). */
    environments(): Promise<QueryEnvironmentRef[]>;
    onPulled?(): void;
    tell?(message: string): void;
    log?(message: string, error?: unknown): void;
}

/** What report-sync.ts reads and writes here: the queries and lookup tables the apps on this folder share. */
export function localReports(here: Pick<ReportsHere, 'queryState' | 'lookups' | 'loadQueries'>): Record<'queries' | 'lookupTables', LocalReports> {
    return {
        queries: {
            list: async () => { await here.loadQueries?.(); return listQueries(here.queryState); },
            write: item => saveQuery(here.queryState, item as SavedQuery, true),
            remove: id => removeQuery(here.queryState, id, true)
        },
        lookupTables: {
            list: () => here.lookups.all() as Promise<ReportItem[]>,
            write: item => here.lookups.putFromAccount(item),
            remove: id => here.lookups.removeFromAccount(id)
        }
    };
}

/** A sync for this user that hears this app's saves and deletes; not connected to the account yet. */
export function followReports(here: ReportsHere): { sync: ReportSync; stop(): Promise<void> } {
    const sync = new ReportSync({
        userId: here.userId, device: here.device, owners: here.owners,
        local: localReports(here),
        environments: () => here.environments(),
        onPulled: here.onPulled, tell: here.tell, log: here.log
    });
    const stopQueries = onQueryChange(change => {
        if (change.elsewhere) return;
        if (change.kind === 'deleted') void sync.removedHere('queries', change.id); else sync.soon();
    });
    const stopLookups = here.lookups.onChange(change => {
        if (change.elsewhere) return;
        if (change.kind === 'deleted') void sync.removedHere('lookupTables', change.id); else sync.soon();
    });
    return {
        sync,
        stop: async () => { stopQueries(); stopLookups(); await sync.dispose(); }
    };
}

/**
 * In step with the account from now on: the first pass is not waited for (start-up goes on), and a pass that
 * fails changes nothing and is tried again on the next change, or `catchUp`.
 */
export function connectReports(sync: ReportSync, client: SupabaseClient, accessToken: () => Promise<string | null | undefined>, log?: (message: string, error?: unknown) => void): { catchUp(): void; stop(): Promise<void> } {
    const store = new SupabaseReportStore(client, { accessToken });
    void store.connect()
        .then(() => sync.connect(store.reports, store.onChanged))
        .catch(error => log?.('[Reports] could not connect to the account', error));
    return {
        catchUp: () => sync.soon(),
        stop: () => store.dispose()
    };
}
