// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Saved queries and lookup tables in the DBMN account (James, 2026-12-27: "yes, start building the account sync"):
 * two computers and one account, each computer with its own files. What matters most: nothing is deleted that the
 * user didn't delete, nothing goes to the wrong account, and nothing secret or kept here leaves.
 */
import { expect } from 'chai';
import {
    LOOKUP_TABLES_SENT_MESSAGE, OWNERS_KEY, ReportSync, type AccountHead, type AccountReports, type LocalReports, type ReportItem, type ReportKind
} from '../../../services/catalogue/report-sync';
import type { QueryEnvironmentRef, QuerySource, SavedQuery } from '../../../services/query/query-store';

class Kv {
    readonly m = new Map<string, unknown>();
    get<T>(key: string, fallback?: T): T | undefined { return this.m.has(key) ? structuredClone(this.m.get(key)) as T : fallback; }
    async update(key: string, value: unknown): Promise<void> { this.m.set(key, structuredClone(value)); }
}

class Account implements AccountReports {
    readonly rows = new Map<string, { item: ReportItem; version: number; deleted: boolean }>();
    readable = true;
    writes = 0;
    async heads(): Promise<AccountHead[]> {
        if (!this.readable) throw new Error('relation "catalog_queries" does not exist');
        return [...this.rows].map(([id, r]) => ({ id, version: r.version, deleted: r.deleted }));
    }
    async get(id: string) {
        if (!this.readable) throw new Error('unreadable');
        const r = this.rows.get(id);
        return r && !r.deleted ? { item: structuredClone(r.item), version: r.version } : undefined;
    }
    async save(item: ReportItem, expectedVersion?: number) {
        const r = this.rows.get(item.id);
        if (expectedVersion === 0 && r) throw new Error('conflict: there already');
        if (expectedVersion !== undefined && expectedVersion !== 0 && r?.version !== expectedVersion) throw new Error('conflict: changed elsewhere');
        const version = (r?.version ?? 0) + 1;
        this.rows.set(item.id, { item: structuredClone(item), version, deleted: false });
        this.writes++;
        return { version };
    }
    async delete(id: string) {
        const r = this.rows.get(id);
        if (!r || r.deleted) return;
        this.rows.set(id, { item: { id } as ReportItem, version: r.version + 1, deleted: true });
        this.writes++;
    }
    live(id: string): ReportItem | undefined {
        const r = this.rows.get(id);
        return r && !r.deleted ? r.item : undefined;
    }
}

class Files implements LocalReports {
    readonly items = new Map<string, ReportItem>();
    /** The folder isn't there (another workspace folder, a drive not connected): nothing listed. */
    missing = false;
    async list() { return this.missing ? [] : [...this.items.values()].map(i => structuredClone(i)); }
    async write(item: ReportItem) { this.items.set(item.id, structuredClone(item)); }
    async remove(id: string) { this.items.delete(id); }
}

const ENVIRONMENTS: QueryEnvironmentRef[] = [{ id: 'env-uat', name: 'UAT', secretVariables: ['password'] }];

class Computer {
    readonly files: Record<ReportKind, Files> = { queries: new Files(), lookupTables: new Files() };
    readonly told: string[] = [];
    readonly sync: ReportSync;
    constructor(account: Account, userId = 'user-1', readonly owners = new Kv(), readonly device = new Kv()) {
        this.sync = new ReportSync({
            userId, device, owners, local: this.files,
            environments: async () => ENVIRONMENTS,
            tell: m => this.told.push(m)
        }, 60_000);
        this.account = account;
    }
    private readonly account: Account;
    async connect(): Promise<void> {
        await this.sync.connect({ queries: this.account, lookupTables: this.account }, () => ({ dispose: () => undefined }));
    }
}

/** Both kinds in one account object would mix ids; the tests keep their ids apart (q-…, lkp-…). */
const view = (over: Partial<QuerySource> = {}): QuerySource => ({
    id: 'v1', name: 'Items', endpointId: 'ep-1', endpointName: 'Items', view: 'All', executionId: 'run-1', isBatch: false,
    environment: 'UAT', executedAt: '2026-12-27T01:00:00Z', ...over
});
const query = (id: string, name: string, over: Partial<SavedQuery> = {}): SavedQuery => ({
    id, name, sources: [view()], joins: [], reached: 4, createdAt: '2026-12-27T00:00:00Z', updatedAt: '2026-12-27T00:00:00Z', ...over
});
const table = (id: string, name: string, over: Record<string, unknown> = {}): ReportItem => ({
    id, name, columns: [{ id: 'c1', name: 'code', key: true }, { id: 'c2', name: 'unit' }], rows: [{ c1: 'EA', c2: 'each' }], updatedAt: '2026-12-27T00:00:00Z', ...over
} as ReportItem);

describe('Saved queries and lookup tables in the account', () => {
    let account: Account;
    let a: Computer;
    let b: Computer;
    beforeEach(() => { account = new Account(); a = new Computer(account); b = new Computer(account); });
    afterEach(async () => { await a.sync.dispose(); await b.sync.dispose(); });

    it('made on one computer, it is on the other; changed there, it comes back', async () => {
        await a.files.queries.write(query('q-1', 'Stock'));
        await a.files.lookupTables.write(table('lkp-1', 'units'));
        await a.connect();
        await b.connect();
        expect(b.files.queries.items.get('q-1')?.name).to.equal('Stock');
        expect((b.files.lookupTables.items.get('lkp-1') as unknown as { rows: unknown[] }).rows).to.have.length(1);
        await b.files.queries.write(query('q-1', 'Stock by site', { updatedAt: '2026-12-27T02:00:00Z' }));
        await b.sync.now();
        await a.sync.now();
        expect(a.files.queries.items.get('q-1')?.name).to.equal('Stock by site');
    });

    it('a missing folder deletes nothing: the account keeps them, and they are fetched again', async () => {
        await a.files.queries.write(query('q-1', 'Stock'));
        await a.connect();
        const writes = account.writes;
        a.files.queries.missing = true;
        await a.sync.now();
        expect(account.live('q-1')?.name, 'still in the account').to.equal('Stock');
        expect(account.writes, 'nothing deleted').to.equal(writes);
        // The folder back, without the file: fetched again
        a.files.queries.missing = false;
        a.files.queries.items.clear();
        await a.sync.now();
        expect(account.writes, 'still nothing deleted').to.equal(writes);
        expect(a.files.queries.items.get('q-1')?.name, 'fetched again').to.equal('Stock');
    });

    it('an account that cannot be read changes nothing, on either side', async () => {
        await a.files.queries.write(query('q-1', 'Stock'));
        await a.connect();
        await b.connect();
        account.readable = false;
        await b.files.queries.remove('q-1');
        await b.sync.now();
        expect(account.rows.get('q-1')?.deleted).to.equal(false);
        await a.sync.now();
        expect(a.files.queries.items.has('q-1')).to.equal(true);
    });

    it('a delete the user made goes to the account and from the other computer, made signed out too', async () => {
        await a.files.queries.write(query('q-1', 'Stock'));
        await a.connect();
        await b.connect();
        // (signed out: a sync that hears deletes, not connected)
        const signedOut = new ReportSync({ userId: 'user-1', device: a.device, owners: a.owners, local: a.files, environments: async () => ENVIRONMENTS }, 60_000);
        await a.files.queries.remove('q-1');
        await signedOut.removedHere('queries', 'q-1');
        await signedOut.dispose();
        await a.sync.now();
        expect(account.rows.get('q-1')?.deleted).to.equal(true);
        expect(account.rows.get('q-1')?.item, 'nothing of it kept').to.deep.equal({ id: 'q-1' });
        await b.sync.now();
        expect(b.files.queries.items.has('q-1')).to.equal(false);
    });

    it("another account's items are never sent", async () => {
        const owners = new Kv();
        await owners.update(OWNERS_KEY, { 'q-1': 'user-2' });
        const c = new Computer(account, 'user-1', owners);
        await c.files.queries.write(query('q-1', 'Theirs'));
        await c.files.queries.write(query('q-2', 'Mine'));
        await c.connect();
        expect(account.live('q-1')).to.equal(undefined);
        expect(account.live('q-2')?.name).to.equal('Mine');
        expect(owners.get<Record<string, string>>(OWNERS_KEY)).to.deep.equal({ 'q-1': 'user-2', 'q-2': 'user-1' });
        await c.sync.dispose();
    });

    it('a lookup table kept on this computer never leaves; kept here later, it goes from the account and the other computer', async () => {
        await a.files.lookupTables.write(table('lkp-1', 'units', { localOnly: true }));
        await a.files.lookupTables.write(table('lkp-2', 'sites'));
        await a.connect();
        expect(account.live('lkp-1')).to.equal(undefined);
        expect(a.told).to.deep.equal([LOOKUP_TABLES_SENT_MESSAGE]);
        await b.connect();
        expect(b.files.lookupTables.items.get('lkp-2')?.name).to.equal('sites');
        await a.files.lookupTables.write(table('lkp-2', 'sites', { localOnly: true }));
        await a.sync.now();
        expect(account.rows.get('lkp-2')?.deleted).to.equal(true);
        expect(account.rows.get('lkp-2')?.item, "its rows don't stay in the account").to.deep.equal({ id: 'lkp-2' });
        expect(a.files.lookupTables.items.has('lkp-2'), 'still here').to.equal(true);
        await b.sync.now();
        expect(b.files.lookupTables.items.has('lkp-2')).to.equal(false);
        // Back in the account
        await a.files.lookupTables.write(table('lkp-2', 'sites'));
        await a.sync.now();
        await b.sync.now();
        expect(b.files.lookupTables.items.get('lkp-2')?.name).to.equal('sites');
    });

    it("a batch's view keeps its run, so Run query still leaves it alone on the other computer; a view that runs its API doesn't", async () => {
        const fetch = { environmentId: 'env-uat', variables: { site: '880' } };
        await a.files.queries.write(query('q-1', 'Stock', {
            sources: [view({ id: 'v1', fetch }), view({ id: 'v2', name: 'File', executionId: 'batch-9', isBatch: true, fetch })]
        }));
        await a.connect();
        const sent = account.live('q-1') as unknown as SavedQuery;
        expect(sent.sources[0].executionId, 'a run means nothing elsewhere').to.equal('');
        expect(sent.sources[1]).to.include({ executionId: 'batch-9', isBatch: true });
        // The other computer ran v1 itself: its own result stays on it
        await b.files.queries.write({ ...sent, sources: [{ ...sent.sources[0], executionId: 'b-run', executedAt: '2026-12-27T03:00:00Z' }, sent.sources[1]] } as SavedQuery);
        await b.connect();
        const there = b.files.queries.items.get('q-1') as unknown as SavedQuery;
        expect(there.sources[0].executionId).to.equal('b-run');
        expect(there.sources[1].executionId).to.equal('batch-9');
    });

    it('no secret is sent: not a secret variable, nor one that looks secret', async () => {
        await a.files.queries.write(query('q-1', 'Stock', {
            sources: [view({ fetch: { environmentId: 'env-uat', variables: { site: '880', password: 'hunter2', api_token: 'abc' } } })]
        }));
        await a.connect();
        const text = JSON.stringify(account.live('q-1'));
        expect(text).to.contain('880');
        expect(text).to.not.contain('hunter2');
        expect(text).to.not.contain('abc');
    });

    it('changed on both computers: the later edit is kept, and the user is told', async () => {
        await a.files.queries.write(query('q-1', 'Stock'));
        await a.connect();
        await b.connect();
        await a.files.queries.write(query('q-1', 'Stock A', { updatedAt: '2026-12-27T02:00:00Z' }));
        await b.files.queries.write(query('q-1', 'Stock B', { updatedAt: '2026-12-27T03:00:00Z' }));
        await a.sync.now();
        await b.sync.now();
        await a.sync.now();
        expect(account.live('q-1')?.name).to.equal('Stock B');
        expect(a.files.queries.items.get('q-1')?.name).to.equal('Stock B');
        expect(b.told.join(' ')).to.contain('was changed here and somewhere else');
    });

    it('two different lookup tables of one name: neither moves, and the user is told', async () => {
        await a.files.lookupTables.write(table('lkp-1', 'units'));
        await a.connect();
        await b.files.lookupTables.write(table('lkp-9', 'Units'));
        await b.connect();
        expect(b.files.lookupTables.items.has('lkp-1')).to.equal(false);
        expect(account.live('lkp-9')).to.equal(undefined);
        expect(b.told.join(' ')).to.contain('another lookup table called Units');
    });
});
