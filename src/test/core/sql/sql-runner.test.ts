// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * SQL endpoints: runReadOnlySql is the one way a query reaches a database. A query it refuses never reaches the
 * driver; one it runs reaches it bound, with its values in parameter order. (The PostgreSQL driver's own guards are
 * proven against a real database by dbmn-platform's stack test.)
 */
import { expect } from 'chai';
import { runReadOnlySql, SqlRefusedError, type SqlDriver, type SqlConnectionSettings } from '../../../services/sql/sql-runner';
import { PostgresDriver } from '../../../services/sql/postgres-driver';

const settings: SqlConnectionSettings = { engine: 'postgresql', host: '127.0.0.1', port: 1, database: 'x', user: 'u', password: 'p', ssl: 'off' };

function fakeDriver() {
    const calls: { text: string; params: unknown[]; rowLimit: number; timeoutMs: number }[] = [];
    const driver: SqlDriver = {
        dialect: 'postgresql',
        async query(_s, text, params, o) { calls.push({ text, params, rowLimit: o.rowLimit, timeoutMs: o.timeoutMs }); return { columns: ['a'], rows: [{ a: 1 }], truncated: false }; },
        async check() { return { user: 'u', serverVersion: '17', canWrite: false }; }
    };
    return { driver, calls };
}

async function refusedWith(p: Promise<unknown>, words: RegExp) {
    try { await p; } catch (e) {
        expect(e).to.be.instanceOf(SqlRefusedError);
        expect((e as Error).message).to.match(words);
        return;
    }
    expect.fail('ran');
}

describe('SQL endpoints: runReadOnlySql', () => {
    it('sends the query bound, its values in parameter order, with the default limits', async () => {
        const { driver, calls } = fakeDriver();
        const r = await runReadOnlySql(driver, settings, 'SELECT * FROM stock WHERE sku LIKE {{SkuPrefix}} AND counted_at >= {{A8:yesterday}} AND site = {{ENV:Site}}', {
            'ENV:Site': 'DC01', SkuPrefix: 'DOG-%', 'A8:yesterday': '2026-12-20'
        });
        expect(calls).to.deep.equal([{
            text: 'SELECT * FROM stock WHERE sku LIKE $1 AND counted_at >= $2 AND site = $3',
            params: ['DOG-%', '2026-12-20', 'DC01'], rowLimit: 100000, timeoutMs: 60000
        }]);
        expect(r.rows).to.deep.equal([{ a: 1 }]);
        expect(r.durationMs).to.be.a('number');
    });

    it('never reaches the driver with a query that could write', async () => {
        const { driver, calls } = fakeDriver();
        await refusedWith(runReadOnlySql(driver, settings, 'UPDATE stock SET on_hand = 0', {}), /starts with UPDATE/);
        await refusedWith(runReadOnlySql(driver, settings, 'SELECT 1; DELETE FROM stock', {}), /one query/);
        await refusedWith(runReadOnlySql(driver, settings, 'WITH x AS (DELETE FROM stock RETURNING 1) SELECT * FROM x', {}), /DELETE/);
        await refusedWith(runReadOnlySql(driver, settings, "SELECT * FROM item WHERE sku LIKE '{{SkuPrefix}}%'", { SkuPrefix: 'x' }), /inside quotes/);
        expect(calls).to.have.length(0);
    });

    it('never reaches the driver without a value for every variable', async () => {
        const { driver, calls } = fakeDriver();
        await refusedWith(runReadOnlySql(driver, settings, 'SELECT * FROM stock WHERE sku = {{Sku}} AND site = {{ENV:Site}}', { Sku: 'A' }), /No value for \{\{ENV:Site\}\}/);
        expect(calls).to.have.length(0);
    });

    it('the PostgreSQL driver checks again, so calling it directly skips nothing (and connects to nothing)', async () => {
        const pg = new PostgresDriver();
        const o = { rowLimit: 10, timeoutMs: 1000 };
        await refusedWith(pg.query(settings, 'DELETE FROM stock', [], o), /starts with DELETE/);
        await refusedWith(pg.query(settings, 'SELECT 1; UPDATE stock SET on_hand = 0', [], o), /one query/);
        await refusedWith(pg.query(settings, "SELECT dblink_exec('x', 'DELETE FROM stock')", [], o), /dblink_exec/);
    });
});
