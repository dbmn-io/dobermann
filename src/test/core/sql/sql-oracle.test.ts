// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * SQL endpoints on Oracle (dobermann#75): what DBMN decides itself (binds by name, the final ;, numbers, dates, errors,
 * the connect string, settings), without a database. The live checks at the end run only with DBMN_ORACLE_TEST=1,
 * against the local demo (dbmn-platform scripts/sql-demo-oracle.sh: 127.0.0.1:15210/FREEPDB1, dbmn_reader).
 */
import { expect } from 'chai';
import { localDateTime, oracleConnectString, oracleNumber, plainError, withoutFinalSemicolon } from '../../../services/sql/oracle-driver';
import { bindSqlVariables } from '../../../services/sql/sql-variables';
import { sqlConnectionFor } from '../../../services/sql/sql-settings';
import { sanitizeSystemConfig } from '../../../data-loading/system-schema';
import { desktopSqlSettingsSchema } from '../../../services/desktop/desktop-protocol';
import { sqlEngines } from '../../../services/sql/sql-drivers';
import { SqlRefusedError, type SqlConnectionSettings } from '../../../services/sql/sql-runner';

describe('SQL endpoints: Oracle', () => {
    it('binds {{variables}} by name, so one used twice is one value', () => {
        const bound = bindSqlVariables('SELECT sku FROM item WHERE sku = {{Sku}} OR gtin = {{Sku}} AND uom = {{Uom}}', 'oracle');
        expect(bound.text).to.equal('SELECT sku FROM item WHERE sku = :v1 OR gtin = :v1 AND uom = :v2');
        expect(bound.variables).to.deep.equal(['Sku', 'Uom']);
    });

    it('drops the final ; (Oracle refuses one), and nothing else', () => {
        expect(withoutFinalSemicolon('SELECT 1 FROM dual;')).to.equal('SELECT 1 FROM dual');
        expect(withoutFinalSemicolon('SELECT 1 FROM dual ;  -- done\n')).to.equal('SELECT 1 FROM dual   -- done\n');
        expect(withoutFinalSemicolon("SELECT ';' FROM dual")).to.equal("SELECT ';' FROM dual");
        expect(withoutFinalSemicolon('SELECT 1 FROM dual')).to.equal('SELECT 1 FROM dual');
    });

    it('numbers: exact ones are numbers, .5 included; past what a number holds they stay text', () => {
        expect(oracleNumber('.5')).to.equal(0.5);
        expect(oracleNumber('-.25')).to.equal(-0.25);
        expect(oracleNumber('499.99')).to.equal(499.99);
        expect(oracleNumber('12345678901234567890')).to.equal('12345678901234567890');
        expect(oracleNumber('.3333333333333333333333333333333333333333')).to.equal('.3333333333333333333333333333333333333333');
    });

    it('dates: the wall-clock time Oracle holds; a DATE at midnight is its day', () => {
        expect(localDateTime(new Date(2026, 11, 17), false)).to.equal('2026-12-17');
        expect(localDateTime(new Date(2026, 11, 17, 8, 30, 5), false)).to.equal('2026-12-17T08:30:05');
        expect(localDateTime(new Date(2026, 11, 17), true)).to.equal('2026-12-17T00:00:00');
        expect(localDateTime(new Date(2026, 11, 17, 8, 30, 5, 120), true)).to.equal('2026-12-17T08:30:05.120');
    });

    it('errors: the ORA- line without its help link; the time limit said as the other engines say it', () => {
        expect(plainError(new Error('ORA-01017: invalid credential or not authorized; logon denied\nHelp: https://docs.oracle.com/error-help/db/ora-01017/'), 30000).message)
            .to.equal('ORA-01017: invalid credential or not authorized; logon denied');
        expect(plainError(new Error('NJS-123: call timeout of 2000 ms exceeded'), 2000).message).to.equal('Stopped after 2 s, the time limit');
    });

    it('connects by Easy Connect: host:port/service, tcps:// when encrypted', () => {
        const base = { engine: 'oracle' as const, host: 'db', port: 1521, database: 'FREEPDB1', user: 'u', password: 'p' };
        expect(oracleConnectString({ ...base, ssl: 'off' })).to.equal('db:1521/FREEPDB1');
        expect(oracleConnectString({ ...base, ssl: 'verify' })).to.equal('tcps://db:1521/FREEPDB1');
        expect(oracleConnectString({ ...base, ssl: 'require' })).to.equal('tcps://db:1521/FREEPDB1?ssl_server_dn_match=false');
    });

    it('an Oracle System and its environment: port 1521 unless given, the service name as the database', () => {
        expect(sanitizeSystemConfig({ name: 'erp', kind: 'database', engine: 'oracle' })).to.include({ kind: 'database', engine: 'oracle' });
        const found = sqlConnectionFor({ kind: 'database', engine: 'oracle' }, {
            name: 'ERP test', database: { host: '127.0.0.1', port: 0, name: 'FREEPDB1', user: 'dbmn_reader', password: 'pw', ssl: 'off', schema: 'LEGACY_WMS' }
        });
        expect(found).to.deep.equal({ ok: true, settings: { engine: 'oracle', host: '127.0.0.1', port: 1521, database: 'FREEPDB1', user: 'dbmn_reader', password: 'pw', ssl: 'off', schema: 'LEGACY_WMS' } });
        if (found.ok) expect(desktopSqlSettingsSchema.safeParse(found.settings).success, 'the desktop app takes it').to.equal(true);
    });

    describe('on the local demo database (DBMN_ORACLE_TEST=1)', function () {
        this.timeout(30000);
        const S: SqlConnectionSettings = { engine: 'oracle', host: '127.0.0.1', port: 15210, database: 'FREEPDB1', user: 'dbmn_reader', password: 'dbmn-reader-local', ssl: 'off', schema: 'LEGACY_WMS' };
        const engines = sqlEngines({ sqliteWasm: '' });
        before(function () { if (process.env.DBMN_ORACLE_TEST !== '1') this.skip(); });

        it('reads rows typed, with values bound, the row limit kept', async () => {
            const r = await engines.run(S, 'SELECT i.sku, s.on_hand, s.counted_at, i.unit_price FROM stock s JOIN item i ON i.sku = s.sku WHERE s.on_hand < {{N}} AND i.sku LIKE {{P}} || \'%\' ORDER BY s.on_hand;', { N: '50', P: 'SKU' }, { rowLimit: 3 });
            expect(r.columns).to.deep.equal(['SKU', 'ON_HAND', 'COUNTED_AT', 'UNIT_PRICE']);
            expect(r.rows).to.have.length(3);
            expect(r.truncated).to.equal(true);
            expect(r.rows[0].ON_HAND).to.be.a('number');
            expect(String(r.rows[0].COUNTED_AT)).to.match(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/);
        });

        it('refuses writes before sending them, and Test Connection says the reader is read only', async () => {
            let refused: unknown;
            try { await engines.run(S, "UPDATE item SET uom = 'X'", {}); } catch (e) { refused = e; }
            expect(refused).to.be.instanceOf(SqlRefusedError);
            expect(await engines.check(S)).to.include({ user: 'DBMN_READER', canWrite: false });
        });
    });
});
