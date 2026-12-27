// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Saved queries and lookup tables in the user's DBMN account (James, 2026-12-27: "we need queries syncs to the
 * account as well… lookup tables? I think it makes sense"), as their endpoints and environments are.
 *
 * They stay files in the workspace folder (query-folder.ts, lookup-tables.ts), which every app on that folder reads;
 * this keeps those files and the account in step, both ways. Never sent: a result's rows, a CSV or Excel view's rows,
 * a secret, how a view's last run went (toAccountQuery), or a lookup table kept on this computer only (`localOnly`).
 *
 * For each item this device remembers what both sides last agreed on (`base`: the account's version, and a hash of the
 * item), so it can tell which side changed:
 *  - one side changed: it goes to the other. Both: the later edit is kept, and the user is told.
 *  - A delete is only ever one the user made: here (noted as it is made, signed out too), or a row the account marks
 *    deleted. A file that is only missing (another workspace folder, a drive not connected) is fetched again, and an
 *    account that can't be read changes nothing.
 *  - An item synced with one account is never sent to another one signed in on this computer.
 *  - Two different lookup tables of one name: formulas find a table by its name, so neither moves, and the user is told.
 *
 * Pure logic over its ports: no vscode, no supabase-js.
 */
import type { Event } from '../../platform/events';
import type { IKeyValueStore } from '../../platform/interfaces/key-value-store.interface';
import { queryForSupport, type QueryEnvironmentRef, type QuerySource, type SavedQuery } from '../query/query-store';
import type { LookupTable } from '../lookup-tables/lookup-tables';

export type ReportKind = 'queries' | 'lookupTables';
export const REPORT_KINDS: readonly ReportKind[] = ['queries', 'lookupTables'];
export interface ReportItem { id: string; name: string; updatedAt?: string }

/** An item as the account lists it, without its content. */
export interface AccountHead { id: string; version: number; deleted: boolean }

/** One kind in the account. `save` and `delete` throw CatalogConflictError when the version named is no longer the account's. */
export interface AccountReports {
    heads(): Promise<AccountHead[]>;
    get(id: string): Promise<{ item: ReportItem; version: number } | undefined>;
    /** `expectedVersion` 0: a new one; undefined: whatever is there. */
    save(item: ReportItem, expectedVersion?: number): Promise<{ version: number }>;
    delete(id: string): Promise<void>;
}

/** One kind on this computer. */
export interface LocalReports {
    list(): Promise<ReportItem[]>;
    write(item: ReportItem): Promise<void>;
    remove(id: string): Promise<void>;
}

export interface ReportSyncPorts {
    /** Whose account: its own memory (`device`), and who each item here belongs to (`owners`, for the whole computer). */
    userId: string;
    device: Pick<IKeyValueStore, 'get' | 'update'>;
    owners: Pick<IKeyValueStore, 'get' | 'update'>;
    local: Record<ReportKind, LocalReports>;
    /** The environments here: what they mark secret is left out of a query. */
    environments(): Promise<ReadonlyArray<QueryEnvironmentRef>>;
    /** Something here changed because of the account. */
    onPulled?(): void;
    /** To say to the user, once each. */
    tell?(message: string): void;
    log?(message: string, error?: unknown): void;
}

interface Agreed { version: number; hash: string }
interface Memory { base: Record<string, Agreed>; removed: string[] }

const memoryKey = (kind: ReportKind) => `reportSync:${kind}`;
export const OWNERS_KEY = 'reportSync:owners';
const TOLD_LOOKUPS_KEY = 'reportSync:toldLookupTables';
/** Said once, the first time a lookup table goes to the account: that it does, and how to keep one here. */
export const LOOKUP_TABLES_SENT_MESSAGE = 'Your lookup tables are in your DBMN account now, so they are on your other computers too. To keep one on this computer only, right-click it in Reporting.';
const NOUN: Record<ReportKind, string> = { queries: 'query', lookupTables: 'lookup table' };

const sorted = (value: unknown): unknown => Array.isArray(value) ? value.map(sorted)
    : value && typeof value === 'object'
        ? Object.fromEntries(Object.keys(value).sort().filter(k => (value as Record<string, unknown>)[k] !== undefined).map(k => [k, sorted((value as Record<string, unknown>)[k])]))
        : value;

/** What an item holds, whatever order its keys are in (the account gives them back in its own), and not when it was saved. */
export function contentHash(item: ReportItem): string {
    const text = JSON.stringify(sorted({ ...item, updatedAt: undefined }));
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        a = Math.imul(a ^ c, 2654435761);
        b = Math.imul(b ^ c, 1597334677);
    }
    return `${text.length.toString(36)}-${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}

/**
 * A query as the account keeps it: what it is made of. A view that runs its API leaves its result here (its run's id
 * means nothing on another computer). A batch's view keeps naming its run: that is how another computer knows Run query
 * must leave it alone (query-runs.ts readsOnly), and never sends its requests again.
 */
export function toAccountQuery(query: SavedQuery, environments: ReadonlyArray<QueryEnvironmentRef>): ReportItem {
    const made = queryForSupport(query, environments).query;
    return {
        ...made, id: query.id, name: query.name,
        ...(query.reached === undefined ? {} : { reached: query.reached }),
        sources: (made.sources ?? []).map(s => (s.fetch && !s.isBatch ? { ...s, executionId: '', executedAt: '' } : s))
    } as ReportItem;
}

const RUN_FIELDS = ['executionId', 'executedAt', 'isBatch', 'runTitle', 'runStatus', 'lastRun'] as const;

/** The account's query with this computer's results on the views that still read the same thing. */
export function fromAccountQuery(item: ReportItem, here: SavedQuery | undefined): SavedQuery {
    const query = structuredClone(item) as SavedQuery;
    const reads = (s: QuerySource) => JSON.stringify(sorted([s.endpointId, s.view, s.environment, s.fetch ?? null]));
    query.sources = (Array.isArray(query.sources) ? query.sources : []).map(s => {
        const mine = here?.sources.find(h => h.id === s.id);
        if (!mine || !s.fetch || s.isBatch || reads(mine) !== reads(s)) return s;
        const kept = Object.fromEntries(RUN_FIELDS.filter(f => mine[f] !== undefined).map(f => [f, mine[f]]));
        return { ...s, ...kept };
    });
    return query;
}

export class ReportSync {
    private account?: { reports: Record<ReportKind, AccountReports>; onChanged: { dispose(): void } };
    private timer?: ReturnType<typeof setTimeout>;
    private running: Promise<void> = Promise.resolve();
    private disposed = false;
    private readonly told = new Set<string>();

    constructor(private readonly ports: ReportSyncPorts, private readonly delayMs = 1500) {}

    /** Signed in: keep in step with this account from now on. */
    async connect(reports: Record<ReportKind, AccountReports>, onChanged: Event<unknown>): Promise<void> {
        this.account = { reports, onChanged: onChanged(() => this.soon()) };
        await this.now();
    }

    /** Something changed here or there: in step a moment later (edits come in bursts). */
    soon(): void {
        if (this.disposed || !this.account) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => { void this.now(); }, this.delayMs);
    }

    /** The user deleted an item here. Kept until the account has heard, so it counts when made signed out too. */
    async removedHere(kind: ReportKind, id: string): Promise<void> {
        // (in turn with a pass, which writes the same memory)
        this.running = this.running.then(async () => {
            const memory = this.memory(kind);
            if (!memory.base[id] || memory.removed.includes(id)) return;
            await this.remember(kind, { ...memory, removed: [...memory.removed, id] });
        }).catch(error => this.ports.log?.('[Reports] could not note a delete', error));
        await this.running;
        this.soon();
    }

    /** One pass over both kinds, after any pass under way. Never throws: what failed is tried again next time. */
    now(): Promise<void> {
        clearTimeout(this.timer);
        this.running = this.running.then(async () => {
            let pulled = false;
            for (const kind of REPORT_KINDS) {
                if (this.disposed || !this.account) break;
                try {
                    pulled = await this.pass(kind, this.account.reports[kind]) || pulled;
                } catch (error) {
                    this.ports.log?.(`[Reports] ${kind} not in step with the account; tried again later`, error);
                }
            }
            if (pulled && !this.disposed) this.ports.onPulled?.();
        });
        return this.running;
    }

    async dispose(): Promise<void> {
        this.disposed = true;
        clearTimeout(this.timer);
        this.account?.onChanged.dispose();
        this.account = undefined;
        await this.running;
    }

    private memory(kind: ReportKind): Memory {
        const kept = this.ports.device.get<Memory>(memoryKey(kind));
        return { base: { ...(kept?.base ?? {}) }, removed: [...(kept?.removed ?? [])] };
    }

    private remember(kind: ReportKind, memory: Memory): Promise<void> {
        return Promise.resolve(this.ports.device.update(memoryKey(kind), memory));
    }

    private once(message: string): void {
        if (this.told.has(message)) return;
        this.told.add(message);
        this.ports.tell?.(message);
    }

    /** True when something here changed. */
    private async pass(kind: ReportKind, account: AccountReports): Promise<boolean> {
        const local = this.ports.local[kind];
        // (either side that can't be read throws here, before anything is changed)
        const heads = new Map((await account.heads()).map(h => [h.id, h]));
        const environments = kind === 'queries' ? await this.ports.environments() : [];
        const accountForm = (item: ReportItem) => kind === 'queries' ? toAccountQuery(item as SavedQuery, environments) : item;
        const read = async () => new Map((await local.list()).map(item => [item.id, item]));
        const here = await read();
        const memory = this.memory(kind);
        const { base } = memory;
        const owners = { ...(this.ports.owners.get<Record<string, string>>(OWNERS_KEY) ?? {}) };
        const nameOf = (item: ReportItem) => item.name.trim().toLowerCase();
        let pulled = false;

        const agree = async (id: string, version: number, item: ReportItem) => {
            base[id] = { version, hash: contentHash(accountForm(item)) };
            await this.remember(kind, memory);
            if (owners[id] !== this.ports.userId) {
                owners[id] = this.ports.userId;
                await this.ports.owners.update(OWNERS_KEY, { ...(this.ports.owners.get<Record<string, string>>(OWNERS_KEY) ?? {}), [id]: this.ports.userId });
            }
        };
        const forget = async (id: string) => { delete base[id]; await this.remember(kind, memory); };
        /** Still as this pass read it? The user may have edited it meanwhile: then it waits for the next pass. */
        const untouched = async (id: string, was: ReportItem | undefined) => {
            const now = (await read()).get(id);
            const same = (now && contentHash(accountForm(now))) === (was && contentHash(accountForm(was)));
            if (!same) this.soon();
            return same;
        };
        const pull = async (id: string, was: ReportItem | undefined, got?: { item: ReportItem; version: number }) => {
            const there = got ?? await account.get(id);
            if (!there || !await untouched(id, was)) return;
            const item = kind === 'queries' ? fromAccountQuery(there.item, was as SavedQuery | undefined) : there.item;
            await local.write(item);
            here.set(id, item);
            await agree(id, there.version, item);
            pulled = true;
        };
        const push = async (item: ReportItem, expected?: number) => {
            const saved = await account.save(accountForm(item), expected);
            await agree(item.id, saved.version, item);
            if (kind === 'lookupTables' && !this.ports.device.get<string>(TOLD_LOOKUPS_KEY)) {
                await this.ports.device.update(TOLD_LOOKUPS_KEY, new Date().toISOString());
                this.ports.tell?.(LOOKUP_TABLES_SENT_MESSAGE);
            }
        };
        /** One item's trouble (a refused save, a change that came in meanwhile) holds up no other. */
        const each = async (id: string, work: () => Promise<void>) => {
            try { await work(); } catch (error) { this.ports.log?.(`[Reports] ${NOUN[kind]} ${id} not in step yet`, error); }
        };

        for (const id of [...memory.removed]) {
            await each(id, async () => {
                const head = heads.get(id);
                // (back again since, by an undo or a restored file: not deleted after all)
                if (!here.has(id) && head && !head.deleted) {
                    await account.delete(id);
                    heads.set(id, { ...head, deleted: true });
                }
                memory.removed = memory.removed.filter(r => r !== id);
                if (!here.has(id)) delete base[id];
                await this.remember(kind, memory);
            });
        }

        // New ones from the account first, so a name both sides have is seen before either moves
        for (const head of heads.values()) {
            if (head.deleted || here.has(head.id) || memory.removed.includes(head.id)) continue;
            await each(head.id, async () => {
                const there = await account.get(head.id);
                if (!there) return;
                const twin = kind === 'lookupTables' ? [...here.values()].find(t => nameOf(t) === nameOf(there.item)) : undefined;
                if (twin) {
                    this.once(`Your DBMN account has another lookup table called ${twin.name}. Rename the one here to have both.`);
                    return;
                }
                await pull(head.id, undefined, there);
            });
        }

        let clash: Set<string> | undefined;
        for (const [id, item] of [...here]) {
            if (owners[id] && owners[id] !== this.ports.userId) continue;
            await each(id, async () => {
                const head = heads.get(id);
                const was = base[id];
                if ((item as Partial<LookupTable>).localOnly) {
                    if (was && head && !head.deleted) await account.delete(id);
                    if (was) await forget(id);
                    return;
                }
                const hash = contentHash(accountForm(item));
                const changedHere = !was || was.hash !== hash;
                if (!head || head.deleted) {
                    if (head && was && !changedHere) {
                        if (!await untouched(id, item)) return;
                        await local.remove(id);
                        await forget(id);
                        pulled = true;
                        return;
                    }
                    if (kind === 'lookupTables' && !was) {
                        clash ??= await this.namesOnlyThere(account, heads, here);
                        if (clash.has(nameOf(item))) return;
                    }
                    await push(item, head ? undefined : 0);
                    return;
                }
                if (was && head.version === was.version) {
                    if (changedHere) await push(item, was.version);
                    return;
                }
                if (was && !changedHere) { await pull(id, item); return; }
                // Changed on both sides, or met for the first time
                const there = await account.get(id);
                if (!there) return;
                if (contentHash(there.item) === hash) { await agree(id, there.version, item); return; }
                const mineIsLater = String(item.updatedAt ?? '') > String(there.item.updatedAt ?? '');
                if (mineIsLater) await push(item, there.version); else await pull(id, item, there);
                this.once(`The ${NOUN[kind]} "${item.name}" was changed here and somewhere else. The later change was kept.`);
            });
        }
        return pulled;
    }

    /** The names of the account's lookup tables that aren't here: one not fetched because of its name. */
    private async namesOnlyThere(account: AccountReports, heads: Map<string, AccountHead>, here: Map<string, ReportItem>): Promise<Set<string>> {
        const names = new Set<string>();
        for (const head of heads.values()) {
            if (head.deleted || here.has(head.id)) continue;
            const there = await account.get(head.id);
            if (there) names.add(there.item.name.trim().toLowerCase());
        }
        return names;
    }
}
