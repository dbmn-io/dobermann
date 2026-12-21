// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * SQL endpoints (dobermann#75) in the desktop app: the window sends a query to the main process, which parses it and
 * runs it through runReadOnlySql (only one read-only SELECT); a refusal comes back as one, and Stop cancels it there.
 */
import { expect } from 'chai';
import { randomUUID } from 'crypto';
import { desktopSqlRunner } from '../../../services/desktop/desktop-sql';
import { bridgeCheckDatabase, bridgeSqlRun } from '../../../services/desktop/desktop-sql-bridge';
import { SqlRefusedError, runReadOnlySql, type SqlDriver } from '../../../services/sql/sql-runner';
import type { DesktopBridge } from '../../../services/desktop/desktop-protocol';

const SETTINGS = { engine: 'postgresql' as const, host: '127.0.0.1', port: 54322, database: 'postgres', user: 'dbmn_reader', password: 'p', ssl: 'off' as const, schema: 'legacy_wms' };

function fakeDriver(sent: Array<{ text: string; params: unknown[] }>): SqlDriver {
    return {
        dialect: 'postgresql',
        query: async (_s, text, params) => { sent.push({ text, params }); return { columns: ['sku'], columnTypes: ['text'], rows: [{ sku: 'A' }], truncated: false }; },
        check: async () => ({ user: 'dbmn_reader', serverVersion: '17', canWrite: false })
    } as SqlDriver;
}

/** The window's bridge, straight onto the main process's runner (as IPC would carry it). */
function wired(driver: SqlDriver) {
    const main = desktopSqlRunner({ engines: { run: (s, q, v, o) => runReadOnlySql(driver, s, q, v, o), check: (s, t) => driver.check(s, t ?? 15_000) } });
    const bridge = { sql: (r: unknown) => main.run(r), cancelSql: (id: string) => main.cancel({ id }), checkDatabase: (r: unknown) => main.check(r) } as unknown as DesktopBridge;
    return { main, run: bridgeSqlRun(bridge), check: bridgeCheckDatabase(bridge) };
}

describe('SQL endpoints: the desktop app', () => {
    it('runs a query in the main process, its values bound, and gives the window its rows', async () => {
        const sent: Array<{ text: string; params: unknown[] }> = [];
        const { run } = wired(fakeDriver(sent));
        const result = await run(SETTINGS, 'SELECT sku FROM item WHERE sku LIKE {{Prefix}}', { Prefix: 'SKU-' }, {});
        expect(result.rows).to.deep.equal([{ sku: 'A' }]);
        expect(result.columnTypes).to.deep.equal(['text']);
        expect(sent).to.deep.equal([{ text: 'SELECT sku FROM item WHERE sku LIKE $1', params: ['SKU-'] }]);
    });

    it('refuses in the main process what could write, whatever the window sends; nothing reaches the database', async () => {
        const sent: Array<{ text: string; params: unknown[] }> = [];
        const { run, main } = wired(fakeDriver(sent));
        let error: unknown;
        try { await run(SETTINGS, 'DELETE FROM item', {}, {}); } catch (e) { error = e; }
        expect(error).to.be.instanceOf(SqlRefusedError);
        // a window that skips the bridge and sends anything: parsed, then refused
        expect(await main.run({ id: randomUUID(), settings: SETTINGS, sql: 'SELECT 1; DROP TABLE item', values: {} })).to.include({ ok: false, refused: true });
        expect(await main.run({ id: 'not-a-uuid', settings: SETTINGS, sql: 'SELECT 1', values: {} })).to.include({ ok: false, error: 'Not a query DBMN can run.' });
        expect(await main.run({ id: randomUUID(), settings: { ...SETTINGS, engine: 'mysql' }, sql: 'SELECT 1', values: {} })).to.include({ ok: false });
        expect(sent).to.deep.equal([]);
    });

    it('Stop in the window cancels the query in the main process', async () => {
        let cancelled = false;
        const slow = {
            dialect: 'postgresql',
            query: (_s: unknown, _t: string, _p: unknown[], o: { signal?: AbortSignal }) => new Promise((_resolve, reject) => {
                o.signal?.addEventListener('abort', () => { cancelled = true; reject(new Error('canceling statement due to user request')); });
            }),
            check: async () => ({ user: '', serverVersion: '', canWrite: false })
        } as unknown as SqlDriver;
        const { run } = wired(slow);
        const stop = new AbortController();
        const running = run(SETTINGS, 'SELECT 1', {}, { signal: stop.signal });
        setTimeout(() => stop.abort(), 10);
        let error: Error | undefined;
        try { await running; } catch (e) { error = e as Error; }
        expect(cancelled).to.equal(true);
        expect(error?.message).to.equal('Stopped');
    });

    it('Test Connection from the window says who it signed in as', async () => {
        const { check } = wired(fakeDriver([]));
        expect(await check(SETTINGS)).to.deep.equal({ user: 'dbmn_reader', serverVersion: '17', canWrite: false });
    });
});
