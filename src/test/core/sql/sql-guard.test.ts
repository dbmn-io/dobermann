// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * SQL endpoints only read (James, 2026-12-21: "there's no back door here to run an update"). The check every query
 * passes before it reaches a database: what it lets through, and the ways a write could try to hide.
 */
import { expect } from 'chai';
import { checkReadOnlySql } from '../../../services/sql/sql-guard';
import { bindSqlVariables } from '../../../services/sql/sql-variables';
import { checkSqlQuery } from '../../../services/sql/sql-run-values';

const ok = (sql: string) => expect(checkReadOnlySql(sql), sql).to.deep.equal({ ok: true });
const refused = (sql: string, words?: RegExp) => {
    const r = checkReadOnlySql(sql);
    expect(r.ok, sql).to.equal(false);
    if (words && !r.ok) expect(r.reason, sql).to.match(words);
};

describe('SQL endpoints: only a SELECT runs', () => {
    it('runs a SELECT, a WITH, one in brackets, and one with a ; at the end', () => {
        ok('SELECT 1');
        ok('select sku, on_hand from stock where on_hand < 5');
        ok('WITH low AS (SELECT sku FROM stock WHERE on_hand < 5) SELECT * FROM low');
        ok('(SELECT 1) UNION (SELECT 2)');
        ok('SELECT 1;');
        ok('  -- the low ones\n  SELECT 1 /* a note */ ;  ');
    });

    it('takes words inside strings, quoted names and comments as data, not keywords', () => {
        ok("SELECT * FROM audit WHERE action = 'DELETE' OR action = 'UPDATE; DROP TABLE x'");
        ok('SELECT on_hand AS "update", sku AS "insert into" FROM stock');
        ok('SELECT 1 -- then delete everything\n');
        ok('SELECT 1 /* update /* nested */ insert */');
        ok("SELECT $$ delete from stock $$ AS note");
        ok("SELECT $body$ ; update $body$ AS note");
        ok("SELECT E'it\\'s; update' AS note");
        ok("SELECT 'it''s; update' AS note");
    });

    it('takes columns that only start with a refused word as columns', () => {
        ok('SELECT update_date, inserted_at, deleted, into_location, for_share FROM stock');
        ok('SELECT replace(sku, \'-\', \'\') FROM item');
        ok('SELECT CASE WHEN on_hand > 0 THEN 1 ELSE 0 END FROM stock');
    });

    it('refuses anything that does not start with SELECT or WITH', () => {
        refused('UPDATE stock SET on_hand = 0', /starts with UPDATE/);
        refused('DELETE FROM stock', /starts with DELETE/);
        refused('INSERT INTO stock VALUES (1)', /starts with INSERT/);
        refused('DROP TABLE stock', /starts with DROP/);
        refused('TRUNCATE stock');
        refused('CALL do_it()');
        refused("DO $$ BEGIN DELETE FROM stock; END $$");
        refused('COPY stock TO PROGRAM \'rm -rf /\'');
        refused('SET transaction_read_only = off');
        refused('BEGIN');
        refused('EXPLAIN ANALYZE DELETE FROM stock');
        refused('VALUES (1)');
        refused('TABLE stock');
    });

    it('refuses a second statement, however it is hidden', () => {
        refused('SELECT 1; DELETE FROM stock', /one query/);
        refused('SELECT 1;DELETE FROM stock');
        refused('SELECT 1 -- x\n; UPDATE stock SET on_hand = 0');
        refused('SELECT 1; ;');
        refused("SELECT 'a'; COMMIT");
    });

    it('refuses a write inside a SELECT: a data-changing WITH, SELECT INTO, row locks', () => {
        refused('WITH gone AS (DELETE FROM stock RETURNING *) SELECT * FROM gone', /DELETE/);
        refused('WITH x AS (UPDATE stock SET on_hand = 0 RETURNING 1) SELECT 1', /UPDATE/);
        refused('WITH x AS (INSERT INTO log VALUES (1) RETURNING 1) SELECT 1', /INSERT/);
        refused('WITH x AS (MERGE INTO t USING s ON true WHEN MATCHED THEN DELETE) SELECT 1');
        refused('SELECT * INTO new_table FROM stock', /INTO/);
        refused('SELECT * FROM stock FOR UPDATE', /UPDATE/);
        refused('SELECT * FROM stock FOR NO KEY UPDATE');
        refused('SELECT * FROM stock FOR SHARE', /FOR SHARE/);
        refused('SELECT * FROM stock FOR KEY SHARE', /FOR SHARE/);
        refused('select * from stock for update', /UPDATE/);
    });

    it('refuses functions that act outside the query, however they are named', () => {
        refused("SELECT dblink_exec('host=x', 'DELETE FROM stock')", /dblink_exec/);
        refused("SELECT * FROM dblink('host=x', 'SELECT 1') AS t(a int)", /dblink/);
        refused("SELECT public.dblink_exec('x', 'y')", /dblink_exec/);
        refused("SELECT \"dblink_exec\"('x', 'y')", /dblink_exec/);
        refused("SELECT lo_export(1, '/tmp/x')");
        refused("SELECT pg_read_file('/etc/passwd')");
        refused('SELECT pg_terminate_backend(123)');
        refused("SELECT set_config('transaction_read_only', 'off', true)", /set_config/);
        refused("SELECT nextval('seq')");
        refused("SELECT setval('seq', 1)");
        refused("SELECT query_to_xml('DELETE FROM stock RETURNING 1', true, true, '')", /query_to_xml/);
        refused('SELECT U&"\\0064blink_exec"(\'x\', \'y\')', /U&/);
        refused("SELECT U&'\\0041'");
    });

    it('refuses text it cannot read to the end, and positional parameters', () => {
        refused("SELECT 'never closed", /quote/);
        refused('SELECT "never closed', /never closed/);
        refused('SELECT 1 /* never closed', /comment/);
        refused('SELECT $tag$ never closed', /never closed/);
        refused('SELECT * FROM stock WHERE sku = $1', /\{\{variable\}\}/);
        refused('', /no query/);
        refused('  -- only a comment', /no query/);
        refused(';', /no query/);
    });

    it('says on which line the refused word is', () => {
        const r = checkReadOnlySql('SELECT 1\nFROM stock\nFOR UPDATE');
        expect(r).to.deep.include({ ok: false, line: 3 });
    });
});

describe('SQL endpoints: {{variables}} go to the database as values', () => {
    it('makes each variable a parameter, the same one each time it repeats', () => {
        expect(bindSqlVariables('SELECT * FROM stock WHERE sku LIKE {{SkuPrefix}} AND counted_at >= {{A8:yesterday}} OR sku LIKE {{ SkuPrefix }}')).to.deep.equal({
            text: 'SELECT * FROM stock WHERE sku LIKE $1 AND counted_at >= $2 OR sku LIKE $1',
            variables: ['SkuPrefix', 'A8:yesterday']
        });
    });

    it('never pastes a value into the text: a variable inside quotes is refused', () => {
        expect(() => bindSqlVariables("SELECT * FROM item WHERE sku LIKE '{{SkuPrefix}}%'")).to.throw(/inside quotes/);
        expect(() => bindSqlVariables('SELECT $$ {{x}} $$')).to.throw(/inside quotes/);
    });

    it('leaves a variable in a comment alone, and names, and keeps the rest of the text as written', () => {
        expect(bindSqlVariables('SELECT "{{x}}" -- {{y}}\nFROM t WHERE a = {{ENV:Site}}')).to.deep.equal({
            text: 'SELECT "{{x}}" -- {{y}}\nFROM t WHERE a = $1',
            variables: ['ENV:Site']
        });
    });

    it('refuses an empty {{ }} and one left open', () => {
        expect(() => bindSqlVariables('SELECT {{ }}')).to.throw(/no variable name/);
        expect(() => bindSqlVariables('SELECT {{x')).to.throw(/never closed/);
    });
});

describe("SQL endpoints: the editor's check as a query is typed", () => {
    it('is what Run refuses, on its line: a write, then the variables', () => {
        expect(checkSqlQuery('SELECT 1\nFROM t\nWHERE a = {{Sku}}')).to.deep.equal({ ok: true });
        expect(checkSqlQuery('SELECT 1;\nUPDATE t SET a = 1')).to.include({ ok: false, line: 1 });
        expect(checkSqlQuery("SELECT 1\nFROM t\nWHERE a = '{{Sku}}'")).to.deep.equal({ ok: false, reason: '{{Sku}} is inside quotes: put it outside them, as a value', line: 3 });
        expect(checkSqlQuery('SELECT 1\nWHERE a = {{A8:sequence}}')).to.include({ ok: false, line: 2 });
        expect(checkSqlQuery('SELECT 1\nWHERE a = {{From:boolean}}')).to.deep.equal({ ok: false, reason: '{{From:boolean}}: the type is text, number, date or datetime', line: 2 });
        expect(checkSqlQuery('SELECT {{A8:yesterday}}, {{ENV:Site}}, {{N:number}} -- {{not:counted}}').ok).to.equal(true);
    });
});
