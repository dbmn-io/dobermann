// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * SQL endpoints on SQLite (dobermann#75): a file on this computer, DBMN's own history among them, read through sql.js.
 * The file is never written, values are bound as parameters, and the core's read-only check runs first.
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import initSqlJs from 'sql.js';
import { shortSqliteFilePath, sqliteBrowseFolder, SqliteDriver, sqliteFilePath } from '../../../services/sql/sqlite-driver';
import { sqlEngines } from '../../../services/sql/sql-drivers';
import { SqlRefusedError, type SqlConnectionSettings } from '../../../services/sql/sql-runner';
import { sqlConnectionFor } from '../../../services/sql/sql-settings';

const WASM = path.join(__dirname, '../../../../node_modules/sql.js/dist/sql-wasm.wasm');

describe('SQL endpoints: SQLite', () => {
    let dir: string;
    let file: string;
    let settings: SqlConnectionSettings;
    const engines = sqlEngines({ sqliteWasm: WASM });

    before(async () => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbmn-sqlite-'));
        file = path.join(dir, 'history.db');
        const SQL = await initSqlJs({ locateFile: () => WASM });
        const db = new SQL.Database();
        db.run(`CREATE TABLE executions (id TEXT PRIMARY KEY, endpoint_name TEXT, status TEXT, rows INTEGER, run_time REAL, endpoint_config TEXT, payload BLOB);
                INSERT INTO executions VALUES ('a', 'Create items', 'completed', 8, 1.5, '{"method":"POST"}', x'0102');
                INSERT INTO executions VALUES ('b', 'Create items', 'error', 8, 2.25, '{"method":"POST"}', NULL);
                INSERT INTO executions VALUES ('c', 'Get stock', 'completed', NULL, 0.5, '{"method":"GET"}', NULL);`);
        fs.writeFileSync(file, Buffer.from(db.export()));
        db.close();
        settings = { engine: 'sqlite', file };
    });
    after(() => fs.rmSync(dir, { recursive: true, force: true }));

    it('reads rows, typed by their values, with {{variables}} bound as values', async () => {
        const result = await engines.run(settings,
            `SELECT status, count(*) AS runs, sum(run_time) AS seconds, json_extract(endpoint_config, '$.method') AS method
               FROM executions WHERE endpoint_name = {{Name}} GROUP BY status ORDER BY status`, { Name: 'Create items' });
        expect(result.rows).to.deep.equal([
            { status: 'completed', runs: 1, seconds: 1.5, method: 'POST' },
            { status: 'error', runs: 1, seconds: 2.25, method: 'POST' }
        ]);
        expect(result.columnTypes).to.deep.equal(['text', 'integer', 'real', 'text']);
        // a value typed as text still compares with an INTEGER column, by SQLite's own rules
        expect((await engines.run(settings, 'SELECT id FROM executions WHERE rows = {{N}}', { N: '8' })).rows).to.have.length(2);
    });

    it('says bytes and empties rather than sending them', async () => {
        const { rows, columnTypes } = await engines.run(settings, `SELECT id, payload, rows FROM executions ORDER BY id`, {});
        expect(rows[0]).to.deep.equal({ id: 'a', payload: '(2 bytes)', rows: 8 });
        expect(rows[2]).to.deep.equal({ id: 'c', payload: null, rows: null });
        expect(columnTypes).to.deep.equal(['text', 'blob', 'integer']);
    });

    it('stops at the row limit and says so', async () => {
        const result = await engines.run(settings, 'SELECT id FROM executions', {}, { rowLimit: 2 });
        expect(result.rows).to.have.length(2);
        expect(result.truncated).to.equal(true);
    });

    it('never writes the file: what could write is refused, and the copy it reads refuses writes too', async () => {
        const before = fs.readFileSync(file);
        for (const sql of ['DELETE FROM executions', 'UPDATE executions SET status = 1', "ATTACH DATABASE 'x.db' AS x", 'PRAGMA query_only = OFF', 'SELECT 1; DELETE FROM executions']) {
            let error: unknown;
            try { await engines.run(settings, sql, {}); } catch (e) { error = e; }
            expect(error, sql).to.be.instanceOf(SqlRefusedError);
        }
        // the driver's own copy, past the check: SQLite refuses the write itself
        const driver = new SqliteDriver({ wasmPath: WASM });
        let error: Error | undefined;
        try { await (driver as unknown as { open(s: SqlConnectionSettings): Promise<{ db: { exec(s: string): void } }> }).open(settings).then(({ db }) => db.exec('DELETE FROM executions')); } catch (e) { error = e as Error; }
        expect(error?.message).to.match(/readonly|read-only|query_only/i);
        expect(fs.readFileSync(file).equals(before)).to.equal(true);
    });

    it('Test Connection names the file and counts its tables', async () => {
        expect(await engines.check(settings)).to.deep.include({ user: 'history.db', canWrite: false, tables: 1 });
        let missing: Error | undefined;
        try { await engines.check({ engine: 'sqlite', file: path.join(dir, 'nope.db') }); } catch (e) { missing = e as Error; }
        expect(missing?.message).to.match(/^There's no file at /);
        fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a database at all, just some words in a file that is long enough');
        let wrong: Error | undefined;
        try { await engines.check({ engine: 'sqlite', file: path.join(dir, 'notes.txt') }); } catch (e) { wrong = e as Error; }
        expect(wrong?.message).to.equal('notes.txt is not a SQLite database');
    });

    it('a SQLite environment needs only its file; ~ is the home folder', () => {
        const system = { kind: 'database' as const, engine: 'sqlite' as const };
        expect(sqlConnectionFor(system, { name: 'History', database: { file: ' ~/x.db ', host: '', port: 0, name: '', user: '', ssl: 'off' } }))
            .to.deep.equal({ ok: true, settings: { engine: 'sqlite', file: '~/x.db' } });
        expect(sqlConnectionFor(system, { name: 'History', database: { host: '', port: 0, name: '', user: '', ssl: 'off' } }))
            .to.deep.equal({ ok: false, reason: 'History needs its database file' });
        expect(sqliteFilePath('~/x.db')).to.equal(path.join(os.homedir(), 'x.db'));
        expect(sqliteFilePath('/data/x.db')).to.equal('/data/x.db');
    });

    it('Browse…: a chosen file in the home folder is written ~/…, and the dialog opens where the file is', () => {
        expect(shortSqliteFilePath(path.join(os.homedir(), 'Dobermann-Workspace', '.dbmn', 'executions.db'))).to.equal('~/Dobermann-Workspace/.dbmn/executions.db');
        expect(shortSqliteFilePath('/var/data/x.db')).to.equal('/var/data/x.db');
        expect(sqliteFilePath(shortSqliteFilePath(file))).to.equal(file);
        expect(sqliteBrowseFolder(file, undefined)).to.equal(dir);
        expect(sqliteBrowseFolder('', dir)).to.equal(os.homedir(), 'no .dbmn folder in the workspace');
        fs.mkdirSync(path.join(dir, '.dbmn'), { recursive: true });
        expect(sqliteBrowseFolder('/nowhere/x.db', dir)).to.equal(path.join(dir, '.dbmn'));
    });
});

