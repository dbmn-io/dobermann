// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Saved queries and lookup tables in the user's DBMN account (report-sync.ts's `AccountReports`), kept in
 * `catalog_queries` and `catalog_lookup_tables`, the same shape as the rest of the catalogue
 * (supabase-catalog-store.ts): versioned writes, soft deletes, Realtime.
 *
 * - `heads()` lists id, version and deleted_at only, deleted rows included, so a delete made elsewhere is seen.
 * - A delete blanks the item to `{ id }` as well: a deleted lookup table's rows don't stay in the account.
 * - An account whose tables aren't made yet throws on every read, never reads as empty: report-sync.ts then
 *   changes nothing.
 * - Changes made elsewhere come as `onChanged`, on a channel of their own, best effort: an account that can't give
 *   them yet keeps the rest of the catalogue live, and the sync still runs at sign-in and when the window comes back.
 */
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { EventEmitter, type Event } from '../events';
import { subscribeAndListen } from './realtime-ready';
import { settled } from './settled';
import type { AccountHead, AccountReports, ReportItem, ReportKind } from '../../services/catalogue/report-sync';

const TABLES: Record<ReportKind, string> = { queries: 'catalog_queries', lookupTables: 'catalog_lookup_tables' };

interface Row { id: string; item: ReportItem; version: number; deleted_at: string | null }

/** The version named is no longer the account's: changed elsewhere meanwhile (report-sync.ts tries again next pass). */
export class ReportConflictError extends Error {
    constructor(readonly kind: ReportKind, readonly id: string, readonly expectedVersion: number, readonly actualVersion: number | undefined) {
        super(`${kind} ${id} was changed elsewhere (expected version ${expectedVersion}, found ${actualVersion ?? 'none'})`);
        this.name = 'ReportConflictError';
    }
}

function failed(kind: ReportKind, action: string, error: { message: string } | null): never {
    throw new Error(`${kind} ${action} failed: ${error?.message ?? 'no response'}`);
}

class SupabaseReports implements AccountReports {
    constructor(private readonly client: SupabaseClient, private readonly kind: ReportKind) {}

    private get table() {
        return this.client.from(TABLES[this.kind]);
    }

    async heads(): Promise<AccountHead[]> {
        const { data, error } = await settled(() => this.table.select('id, version, deleted_at'));
        if (error || !data) failed(this.kind, 'list', error);
        return (data as Array<Pick<Row, 'id' | 'version' | 'deleted_at'>>).map(r => ({ id: r.id, version: r.version, deleted: Boolean(r.deleted_at) }));
    }

    async get(id: string): Promise<{ item: ReportItem; version: number } | undefined> {
        const { data, error } = await settled(() => this.table.select('id, item, version, deleted_at').eq('id', id).maybeSingle());
        if (error) failed(this.kind, 'read', error);
        const row = data as Row | null;
        return row && !row.deleted_at ? { item: row.item, version: row.version } : undefined;
    }

    async save(item: ReportItem, expectedVersion?: number): Promise<{ version: number }> {
        if (expectedVersion === 0) {
            const { data, error } = await settled(() => this.table.insert({ id: item.id, item }).select('version').maybeSingle());
            // (23505: one with this id is there already, made elsewhere meanwhile)
            if (error && /duplicate key|23505/.test(error.message)) throw new ReportConflictError(this.kind, item.id, 0, await this.version(item.id));
            if (error || !data) failed(this.kind, 'save', error);
            return { version: (data as Pick<Row, 'version'>).version };
        }
        if (expectedVersion === undefined) {
            const { data, error } = await settled(() => this.table.upsert({ id: item.id, item, deleted_at: null }, { onConflict: 'owner_user_id,id' }).select('version').maybeSingle());
            if (error || !data) failed(this.kind, 'save', error);
            return { version: (data as Pick<Row, 'version'>).version };
        }
        const { data, error } = await settled(() => this.table.update({ item, deleted_at: null }).eq('id', item.id).eq('version', expectedVersion).select('version'));
        if (error) failed(this.kind, 'save', error);
        const rows = (data ?? []) as Array<Pick<Row, 'version'>>;
        if (!rows.length) throw new ReportConflictError(this.kind, item.id, expectedVersion, await this.version(item.id));
        return { version: rows[0].version };
    }

    async delete(id: string): Promise<void> {
        const { error } = await settled(() => this.table.update({ item: { id }, deleted_at: new Date().toISOString() }).eq('id', id).is('deleted_at', null));
        if (error) failed(this.kind, 'delete', error);
    }

    private async version(id: string): Promise<number | undefined> {
        const { data } = await settled(() => this.table.select('version').eq('id', id).maybeSingle());
        return (data as Pick<Row, 'version'> | null)?.version;
    }
}

/** The account's queries and lookup tables, and a change to either made elsewhere. */
export class SupabaseReportStore {
    readonly reports: Record<ReportKind, AccountReports>;
    private readonly changed = new EventEmitter<ReportKind>();
    readonly onChanged: Event<ReportKind> = this.changed.event;
    private channel?: RealtimeChannel;

    constructor(private readonly client: SupabaseClient, private readonly options: { accessToken?: () => Promise<string | null | undefined> } = {}) {
        this.reports = { queries: new SupabaseReports(client, 'queries'), lookupTables: new SupabaseReports(client, 'lookupTables') };
    }

    /** Listen for changes made elsewhere. Best effort: never throws, and the sync runs without it. */
    async connect(): Promise<void> {
        if (this.channel) return;
        try {
            const token = await this.options.accessToken?.();
            if (token) await this.client.realtime.setAuth(token);
        } catch { /* (no token now: the catalogue's own store re-sends it) */ }
        const channel = this.client.channel(`catalogue-reports-${Math.random().toString(36).slice(2)}`);
        for (const [kind, table] of Object.entries(TABLES) as Array<[ReportKind, string]>) {
            channel.on('postgres_changes', { event: '*', schema: 'public', table }, () => this.changed.fire(kind));
        }
        this.channel = channel;
        await subscribeAndListen(channel, 'Catalogue queries and lookup tables').catch(() => undefined);
    }

    async dispose(): Promise<void> {
        if (this.channel) {
            await this.client.removeChannel(this.channel).catch(() => undefined);
            this.channel = undefined;
        }
        this.changed.dispose();
    }
}
