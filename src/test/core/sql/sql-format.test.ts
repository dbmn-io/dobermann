// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * SQL endpoints (dobermann#75): Format changes only spacing and the case of keywords. Every token of the query is
 * kept, in order: strings, quoted names, comments and {{variables}} exactly; words but for keyword case.
 */
import { expect } from 'chai';
import { formatSql } from '../../../services/sql/sql-format';
import { lexSql } from '../../../services/sql/sql-text';
import { checkReadOnlySql } from '../../../services/sql/sql-guard';

const same = (a: string, b: string) => {
    const norm = (sql: string) => lexSql(sql).filter(t => t.kind !== 'space').map(t => (t.kind === 'word' ? t.text.toLowerCase() : t.kind === 'comment' ? t.text.trim() : t.text));
    expect(norm(b), b).to.deep.equal(norm(a));
};

const QUERIES = [
    `select i.gtin as "gtin", i.sku as "sku", s.on_hand as "quantityOnHand" from stock s join item i on i.sku = s.sku join location l on l.gln = s.location_gln where s.on_hand < i.reorder_point and i.sku like {{SkuPrefix}} || '%' and s.counted_at >= {{A8:yesterday}} order by i.reorder_point - s.on_hand desc`,
    `WITH low AS (SELECT sku FROM stock WHERE on_hand <= 5), counted AS (SELECT sku, max(counted_on) AS last FROM cycle_count GROUP BY sku) SELECT * FROM low JOIN counted USING (sku) WHERE last BETWEEN {{From:date}} AND {{To:date}}`,
    `-- low stock\nSELECT count(*)::int AS n, coalesce(sum(on_hand), 0) AS total /* everything */ FROM stock WHERE (on_hand < 10 OR on_hand IS NULL) AND sku <> 'it''s' AND site = {{ENV:Site}} LIMIT 100`,
    `select case when on_hand > 0 then 'in, stock' else 'out' end as state, -1 * on_hand, 1.5e3 from stock where sku in (select sku from item where uom = 'EA') ;`,
    `SELECT $tag$ select ; from $tag$ AS t, E'a\\'b' AS e, "Mixed Name" FROM stock LEFT OUTER JOIN item ON true`
];

describe('SQL endpoints: Format', () => {
    it('lays a query out a clause a line, a column a line, keywords in capitals', () => {
        expect(formatSql(QUERIES[0])).to.equal([
            'SELECT i.gtin AS "gtin",',
            '       i.sku AS "sku",',
            '       s.on_hand AS "quantityOnHand"',
            'FROM   stock s',
            'JOIN   item i ON i.sku = s.sku',
            'JOIN   location l ON l.gln = s.location_gln',
            'WHERE  s.on_hand < i.reorder_point',
            "AND    i.sku LIKE {{SkuPrefix}} || '%'",
            'AND    s.counted_at >= {{A8:yesterday}}',
            'ORDER BY i.reorder_point - s.on_hand DESC'
        ].join('\n'));
    });

    it('indents a subquery, keeps BETWEEN … AND and plain brackets on their line, keeps comments', () => {
        const out = formatSql(QUERIES[1]);
        expect(out).to.contain('WITH   low AS (\n    SELECT sku\n    FROM   stock\n    WHERE  on_hand <= 5\n),');
        expect(out).to.contain('WHERE  last BETWEEN {{From:date}} AND {{To:date}}');
        const c = formatSql(QUERIES[2]);
        expect(c.split('\n')[0]).to.equal('-- low stock');
        expect(c).to.contain('WHERE  (on_hand < 10 OR on_hand IS NULL)');
        expect(c).to.contain('count(*)::int');
        expect(c).to.contain('/* everything */');
    });

    it('is the same query: every token kept in order, and what could run still can', () => {
        for (const q of QUERIES) {
            const out = formatSql(q);
            same(q, out);
            expect(checkReadOnlySql(out)).to.deep.equal(checkReadOnlySql(q));
            expect(formatSql(out), 'formatting twice changes nothing').to.equal(out);
        }
    });
});
