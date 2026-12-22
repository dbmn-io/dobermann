// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * SQL endpoints (dobermann#75): what a query gives back. A big integer or exact number a number holds exactly is a
 * number; the response keeps what came back (rows, time, the database, each column's type) for its Details; the log
 * reads as a query, not an HTTP request.
 */
import { expect } from 'chai';
import { exactNumber, typeName } from '../../../services/sql/postgres-driver';
import { sqlResultFacts } from '../../../services/sql/sql-request-executor';
import { isSqlLogEvent, sqlLogLines } from '../../../services/sql/sql-log';

describe('SQL endpoints: what a query gives back', () => {
    it('a sum, a count or a price is a number when a number holds it exactly; past that it stays text', () => {
        expect(exactNumber('485')).to.equal(485);
        expect(exactNumber('349.99')).to.equal(349.99);
        expect(exactNumber('-12.5')).to.equal(-12.5);
        expect(exactNumber('9007199254740993')).to.equal(undefined);
        expect(exactNumber('123456789012.345678')).to.equal(undefined);
        expect(exactNumber('NaN')).to.equal(undefined);
        expect(typeName(20)).to.equal('bigint');
        expect(typeName(1082)).to.equal('date');
        expect(typeName(99999)).to.equal('type 99999');
    });

    it('keeps rows, time, the database and each column type for the response Details', () => {
        const facts = sqlResultFacts({ columns: ['sku', 'on_hand'], columnTypes: ['text', 'bigint'], rows: [{}, {}], truncated: false, durationMs: 31 }, 'postgresql://reader@db:5432/wms');
        expect(facts).to.deep.equal({ Rows: '2', Time: '31 ms', Database: 'postgresql://reader@db:5432/wms', 'column:sku': 'text', 'column:on_hand': 'bigint' });
        expect(sqlResultFacts({ columns: [], rows: [{}], truncated: true, durationMs: 1 }, 'x').Rows).to.equal('1 (stopped at the row limit)');
    });

    it('logs the query with its values, then the rows, or why it did not run', () => {
        const sent = sqlLogLines({ event: 'sql_query_sent', data: { query: 'SELECT sku\nFROM item\nWHERE sku LIKE {{Prefix}}', values: { Prefix: 'SKU-' }, environment: 'Test DB' } }, '');
        expect(sent).to.deep.equal(['🏢 Test DB', '🗄️ Query:', '   SELECT sku', '   FROM item', '   WHERE sku LIKE {{Prefix}}',
            '🔣 Values (sent to the database as values, never in the query):', '   Prefix = SKU-']);
        const back = sqlLogLines({ event: 'sql_rows_received', data: { database: 'postgresql://r@h:1/d', rows: 2, duration: 9, facts: { Rows: '2', 'column:sku': 'text' } } }, '');
        expect(back).to.deep.equal(['✅ 2 rows in 9 ms', '🗄️ postgresql://r@h:1/d', '📋 Columns:', '   sku: text']);
        expect(sqlLogLines({ event: 'sql_rows_received', data: { error: 'relation "itme" does not exist', duration: 3 } }, '')).to.deep.equal(['❌ Not run in 3 ms: relation "itme" does not exist']);
        expect(isSqlLogEvent({ event: 'http_request_sent' })).to.equal(false);
    });
});
