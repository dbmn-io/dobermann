// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Unit tests for search-matcher.js
 * GitHub Issue #227: Console search improvements
 */

import { expect } from 'chai';
import { describe, it } from 'mocha';

const { parseSearchExpression, matchesValue, matchesRow, tokenizeForDisplay, columnSuggestions, nestedKeys, nestedKeysFor, columnTerms, columnsIn, withoutColumns, groupNames } = require('../../../webviews/shared/search-matcher.js');

// Helper to extract a flat value from a row by key
function extractValue(row: Record<string, unknown>, key: string): unknown {
    return row[key];
}

// =============================================================
// parseSearchExpression
// =============================================================

describe('parseSearchExpression', () => {
    it('returns empty array for empty/null input', () => {
        expect(parseSearchExpression('')).to.deep.equal([]);
        expect(parseSearchExpression(null)).to.deep.equal([]);
        expect(parseSearchExpression(undefined)).to.deep.equal([]);
        expect(parseSearchExpression('   ')).to.deep.equal([]);
    });

    it('parses a single plain term', () => {
        const result = parseSearchExpression('hello');
        expect(result).to.have.length(1);
        expect(result[0].pattern).to.equal('hello');
        expect(result[0].negated).to.equal(false);
        expect(result[0].exact).to.equal(false);
        expect(result[0].hasWildcards).to.equal(false);
        expect(result[0]._regex).to.be.null;
    });

    it('parses comma-separated terms', () => {
        const result = parseSearchExpression('abc,def,ghi');
        expect(result).to.have.length(3);
        expect(result[0].pattern).to.equal('abc');
        expect(result[1].pattern).to.equal('def');
        expect(result[2].pattern).to.equal('ghi');
    });

    it('trims whitespace around terms', () => {
        const result = parseSearchExpression(' abc , def ');
        expect(result).to.have.length(2);
        expect(result[0].pattern).to.equal('abc');
        expect(result[1].pattern).to.equal('def');
    });

    it('skips empty terms from consecutive commas', () => {
        const result = parseSearchExpression('abc,,def');
        expect(result).to.have.length(2);
        expect(result[0].pattern).to.equal('abc');
        expect(result[1].pattern).to.equal('def');
    });

    it('parses negated term', () => {
        const result = parseSearchExpression('-error');
        expect(result).to.have.length(1);
        expect(result[0].pattern).to.equal('error');
        expect(result[0].negated).to.equal(true);
    });

    it('parses quoted exact match', () => {
        const result = parseSearchExpression('"New York"');
        expect(result).to.have.length(1);
        expect(result[0].pattern).to.equal('New York');
        expect(result[0].exact).to.equal(true);
        expect(result[0].hasWildcards).to.equal(false);
    });

    it('parses negated quoted term', () => {
        const result = parseSearchExpression('-"bad value"');
        expect(result).to.have.length(1);
        expect(result[0].pattern).to.equal('bad value');
        expect(result[0].negated).to.equal(true);
        expect(result[0].exact).to.equal(true);
    });

    it('parses wildcard terms', () => {
        const result = parseSearchExpression('abc*');
        expect(result).to.have.length(1);
        expect(result[0].pattern).to.equal('abc*');
        expect(result[0].hasWildcards).to.equal(true);
        expect(result[0]._regex).to.be.instanceOf(RegExp);
    });

    it('parses ? wildcard', () => {
        const result = parseSearchExpression('a?c');
        expect(result).to.have.length(1);
        expect(result[0].hasWildcards).to.equal(true);
        expect(result[0]._regex).to.be.instanceOf(RegExp);
    });

    it('does not treat wildcards inside quotes as wildcards', () => {
        const result = parseSearchExpression('"abc*"');
        expect(result).to.have.length(1);
        expect(result[0].exact).to.equal(true);
        expect(result[0].hasWildcards).to.equal(false);
        expect(result[0]._regex).to.be.null;
    });

    it('parses combined expression', () => {
        const result = parseSearchExpression('"exact",-exclude,wild*');
        expect(result).to.have.length(3);
        expect(result[0].exact).to.equal(true);
        expect(result[0].pattern).to.equal('exact');
        expect(result[1].negated).to.equal(true);
        expect(result[1].pattern).to.equal('exclude');
        expect(result[2].hasWildcards).to.equal(true);
        expect(result[2].pattern).to.equal('wild*');
    });

    it('preserves commas inside quotes', () => {
        const result = parseSearchExpression('"New York, NY",other');
        expect(result).to.have.length(2);
        expect(result[0].pattern).to.equal('New York, NY');
        expect(result[1].pattern).to.equal('other');
    });

    it('a lone dash is a word still being typed: nothing to find yet (as in the Hub)', () => {
        expect(parseSearchExpression('-')).to.have.length(0);
    });

    it('parses negated wildcard', () => {
        const result = parseSearchExpression('-err*');
        expect(result).to.have.length(1);
        expect(result[0].negated).to.equal(true);
        expect(result[0].hasWildcards).to.equal(true);
        expect(result[0].pattern).to.equal('err*');
    });

    it('parses + AND terms in same andGroup', () => {
        const result = parseSearchExpression('abc + def');
        expect(result).to.have.length(2);
        expect(result[0].pattern).to.equal('abc');
        expect(result[1].pattern).to.equal('def');
        expect(result[0].andGroup).to.equal(result[1].andGroup);
    });

    it('assigns different andGroups across commas', () => {
        const result = parseSearchExpression('abc + def,ghi');
        expect(result).to.have.length(3);
        expect(result[0].andGroup).to.equal(result[1].andGroup); // abc + def same group
        expect(result[2].andGroup).to.not.equal(result[0].andGroup); // ghi different group
    });

    it('negative term is tagged with its clause\'s andGroup (issue #261)', () => {
        // Every term in a clause shares the clause's andGroup — no more global -1.
        const result = parseSearchExpression('-error + active');
        expect(result).to.have.length(2);
        const positive = result.find((t: { negated: boolean }) => !t.negated);
        const negative = result.find((t: { negated: boolean }) => t.negated);
        expect(positive.andGroup).to.equal(negative.andGroup);
        expect(negative.andGroup).to.equal(0);
    });

    it('single pure-negative clause sits in andGroup 0', () => {
        const result = parseSearchExpression('-error');
        expect(result).to.have.length(1);
        expect(result[0].negated).to.equal(true);
        expect(result[0].andGroup).to.equal(0);
    });

    it('comma-separated pure-negative clauses each get their own andGroup', () => {
        const result = parseSearchExpression('-error,-pending');
        expect(result).to.have.length(2);
        expect(result[0].pattern).to.equal('error');
        expect(result[0].andGroup).to.equal(0);
        expect(result[1].pattern).to.equal('pending');
        expect(result[1].andGroup).to.equal(1);
    });

    it('preserves + inside quotes', () => {
        const result = parseSearchExpression('"a+b"');
        expect(result).to.have.length(1);
        expect(result[0].pattern).to.equal('a+b');
        expect(result[0].exact).to.equal(true);
    });

    // GitHub Issue #261: word-boundary rule for + and -
    it('treats mid-word - as literal (hyphen in ID)', () => {
        const result = parseSearchExpression('ACAU-ASR3690-"07"');
        expect(result).to.have.length(1);
        expect(result[0].pattern).to.equal('ACAU-ASR3690-"07"');
        expect(result[0].negated).to.equal(false);
        expect(result[0].exact).to.equal(false);
    });

    it('treats space-prefixed - as exclude after a hyphenated ID', () => {
        const result = parseSearchExpression('ACAU-ASR3690 -"07"');
        expect(result).to.have.length(2);
        expect(result[0].pattern).to.equal('ACAU-ASR3690');
        expect(result[0].negated).to.equal(false);
        expect(result[1].pattern).to.equal('07');
        expect(result[1].negated).to.equal(true);
        expect(result[1].exact).to.equal(true);
    });

    it('treats space-bounded + as AND after a hyphenated ID', () => {
        const result = parseSearchExpression('ACAU-ASR3690 + "07"');
        expect(result).to.have.length(2);
        expect(result[0].pattern).to.equal('ACAU-ASR3690');
        expect(result[1].pattern).to.equal('07');
        expect(result[1].exact).to.equal(true);
        expect(result[0].andGroup).to.equal(result[1].andGroup);
    });

    it('treats mid-word + as literal (no space)', () => {
        const result = parseSearchExpression('foo+bar');
        expect(result).to.have.length(1);
        expect(result[0].pattern).to.equal('foo+bar');
    });

    it('treats mid-word + and - as literal in compound IDs', () => {
        const result = parseSearchExpression('ACAU+ASR3690+07');
        expect(result).to.have.length(1);
        expect(result[0].pattern).to.equal('ACAU+ASR3690+07');
    });

    it('multiple hyphens inside a term remain literal', () => {
        const result = parseSearchExpression('a-b-c');
        expect(result).to.have.length(1);
        expect(result[0].pattern).to.equal('a-b-c');
        expect(result[0].negated).to.equal(false);
    });

    it('space-prefixed - on a plain term', () => {
        const result = parseSearchExpression('foo -bar');
        expect(result).to.have.length(2);
        expect(result[0].pattern).to.equal('foo');
        expect(result[0].negated).to.equal(false);
        expect(result[1].pattern).to.equal('bar');
        expect(result[1].negated).to.equal(true);
    });

    it('handles a space between - and the term (`door - 1a6`)', () => {
        const result = parseSearchExpression('door - 1a6');
        expect(result).to.have.length(2);
        expect(result[0].pattern).to.equal('door');
        expect(result[0].negated).to.equal(false);
        expect(result[1].pattern).to.equal('1a6');
        expect(result[1].negated).to.equal(true);
    });

    it('a trailing - with nothing after it is a word still being typed', () => {
        const result = parseSearchExpression('foo - ');
        expect(result).to.have.length(1);
        expect(result[0].pattern).to.equal('foo');
    });
});

// =============================================================
// matchesValue
// =============================================================

describe('matchesValue', () => {
    it('plain substring match is case-insensitive', () => {
        const term = parseSearchExpression('hello')[0];
        expect(matchesValue(term, 'Hello World')).to.equal(true);
        expect(matchesValue(term, 'HELLO')).to.equal(true);
        expect(matchesValue(term, 'goodbye')).to.equal(false);
    });

    it('* wildcard matches zero or more characters', () => {
        const term = parseSearchExpression('abc*')[0];
        expect(matchesValue(term, 'abc')).to.equal(true);
        expect(matchesValue(term, 'abcdef')).to.equal(true);
        expect(matchesValue(term, 'abc123')).to.equal(true);
        expect(matchesValue(term, 'xabc')).to.equal(false);
    });

    it('? wildcard matches exactly one character', () => {
        const term = parseSearchExpression('a?c')[0];
        expect(matchesValue(term, 'abc')).to.equal(true);
        expect(matchesValue(term, 'a1c')).to.equal(true);
        expect(matchesValue(term, 'ac')).to.equal(false);
        expect(matchesValue(term, 'abbc')).to.equal(false);
    });

    it('quotes are a phrase: the words together, in that order, anywhere in the value (2026-11-21: one search)', () => {
        const term = parseSearchExpression('"New York"')[0];
        expect(matchesValue(term, 'New York')).to.equal(true);
        expect(matchesValue(term, 'new york')).to.equal(true);
        expect(matchesValue(term, 'New York City')).to.equal(true);
        expect(matchesValue(term, 'I love New York')).to.equal(true);
        expect(matchesValue(term, 'York New')).to.equal(false);
    });

    it('wildcard is anchored (full value match)', () => {
        const term = parseSearchExpression('*abc*')[0];
        expect(matchesValue(term, 'xabcx')).to.equal(true);
        expect(matchesValue(term, 'abc')).to.equal(true);
    });

    it('regex special characters are escaped in wildcards', () => {
        const term = parseSearchExpression('test(1)*')[0];
        expect(matchesValue(term, 'test(1)abc')).to.equal(true);
        expect(matchesValue(term, 'test1abc')).to.equal(false);
    });

    it('* alone matches everything', () => {
        const term = parseSearchExpression('*')[0];
        expect(matchesValue(term, '')).to.equal(true);
        expect(matchesValue(term, 'anything')).to.equal(true);
    });

    it('? alone matches exactly one character', () => {
        const term = parseSearchExpression('?')[0];
        expect(matchesValue(term, 'a')).to.equal(true);
        expect(matchesValue(term, '')).to.equal(false);
        expect(matchesValue(term, 'ab')).to.equal(false);
    });

    it('exact match with special chars', () => {
        const term = parseSearchExpression('"(test)"')[0];
        expect(matchesValue(term, '(test)')).to.equal(true);
        expect(matchesValue(term, 'test')).to.equal(false);
    });
});

// =============================================================
// matchesRow
// =============================================================

describe('matchesRow', () => {
    const columns = [
        { id: 'name', type: 'string' },
        { id: 'city', type: 'string' },
        { id: 'status', type: 'string' }
    ];

    const rows = [
        { name: 'Alice', city: 'New York', status: 'active' },
        { name: 'Bob', city: 'Los Angeles', status: 'error' },
        { name: 'Charlie', city: 'Chicago', status: 'active' },
        { name: 'abc123', city: 'Dallas', status: 'pending' },
        { name: 'abc124', city: 'Houston', status: 'error' }
    ];

    it('returns true for all rows when terms are empty', () => {
        expect(matchesRow([], rows[0], columns, extractValue)).to.equal(true);
        expect(matchesRow(null, rows[0], columns, extractValue)).to.equal(true);
    });

    it('OR logic: comma-separated terms match any', () => {
        const terms = parseSearchExpression('abc123,abc124');
        const matched = rows.filter((r: Record<string, unknown>) => matchesRow(terms, r, columns, extractValue));
        expect(matched).to.have.length(2);
        expect(matched[0].name).to.equal('abc123');
        expect(matched[1].name).to.equal('abc124');
    });

    it('negation excludes matching rows', () => {
        const terms = parseSearchExpression('-error');
        const matched = rows.filter((r: Record<string, unknown>) => matchesRow(terms, r, columns, extractValue));
        expect(matched).to.have.length(3);
        expect(matched.every((r: Record<string, string>) => r.status !== 'error')).to.equal(true);
    });

    it('mixed positive and negative in ONE clause AND-s them', () => {
        // Single clause `abc* -error`: must match abc* AND not contain error.
        const terms = parseSearchExpression('abc* -error');
        const matched = rows.filter((r: Record<string, unknown>) => matchesRow(terms, r, columns, extractValue));
        expect(matched).to.have.length(1);
        expect(matched[0].name).to.equal('abc123');
    });

    it('comma-separated clauses are independent (issue #261)', () => {
        // `abc*,-error` is OR of two clauses, not "match abc* and exclude error".
        // Clause 1 matches abc*-named rows; clause 2 matches rows whose cells don't contain "error".
        const terms = parseSearchExpression('abc*,-error');
        const matched = rows.filter((r: Record<string, unknown>) => matchesRow(terms, r, columns, extractValue));
        // Alice (no error) + Charlie (no error) + abc123 (matches abc*) + abc124 (matches abc*)
        expect(matched.map((r: Record<string, string>) => r.name)).to.deep.equal(['Alice', 'Charlie', 'abc123', 'abc124']);
    });

    it('comma-separated pure-negative clauses behave as OR of "not X" (issue #261)', () => {
        // `-error,-pending` = (NOT error) OR (NOT pending) — almost every row.
        // To exclude BOTH use `-error -pending` (single clause, two negatives).
        const terms = parseSearchExpression('-error,-pending');
        const matched = rows.filter((r: Record<string, unknown>) => matchesRow(terms, r, columns, extractValue));
        // No row has both error AND pending in any cell, so every row matches at least one clause.
        expect(matched).to.have.length(5);
    });

    it('single-clause AND of negatives excludes both (issue #261)', () => {
        const terms = parseSearchExpression('-error -pending');
        const matched = rows.filter((r: Record<string, unknown>) => matchesRow(terms, r, columns, extractValue));
        expect(matched).to.have.length(2);
        expect(matched.map((r: Record<string, string>) => r.name)).to.deep.equal(['Alice', 'Charlie']);
    });

    it('wildcard search across columns', () => {
        const terms = parseSearchExpression('*angeles*');
        const matched = rows.filter((r: Record<string, unknown>) => matchesRow(terms, r, columns, extractValue));
        expect(matched).to.have.length(1);
        expect(matched[0].name).to.equal('Bob');
    });

    it('exact match only matches full cell value', () => {
        const terms = parseSearchExpression('"active"');
        const matched = rows.filter((r: Record<string, unknown>) => matchesRow(terms, r, columns, extractValue));
        expect(matched).to.have.length(2);
    });

    it('plain text is backwards compatible substring match', () => {
        const terms = parseSearchExpression('ali');
        const matched = rows.filter((r: Record<string, unknown>) => matchesRow(terms, r, columns, extractValue));
        expect(matched).to.have.length(1);
        expect(matched[0].name).to.equal('Alice');
    });

    it('skips group columns', () => {
        const columnsWithGroup = [
            { id: 'name', type: 'string' },
            { id: 'details', type: 'group' },
            { id: 'city', type: 'string' }
        ];
        const terms = parseSearchExpression('Alice');
        expect(matchesRow(terms, rows[0], columnsWithGroup, extractValue)).to.equal(true);
    });

    it('handles regex special chars in plain search', () => {
        const testRows = [{ value: 'test(1)' }, { value: 'test2' }];
        const testCols = [{ id: 'value', type: 'string' }];
        const terms = parseSearchExpression('test(1)');
        const matched = testRows.filter((r: Record<string, unknown>) => matchesRow(terms, r, testCols, extractValue));
        expect(matched).to.have.length(1);
        expect(matched[0].value).to.equal('test(1)');
    });

    it('AND logic: + requires both terms present in row', () => {
        // "active + New York" should match Alice (status=active, city=New York)
        const terms = parseSearchExpression('active + New York');
        const matched = rows.filter((r: Record<string, unknown>) => matchesRow(terms, r, columns, extractValue));
        expect(matched).to.have.length(1);
        expect(matched[0].name).to.equal('Alice');
    });

    it('AND + OR combined: (abc+Dallas),(Bob)', () => {
        // abc + Dallas matches abc123 (name has abc, city=Dallas)
        // Bob matches Bob
        const terms = parseSearchExpression('abc + Dallas,Bob');
        const matched = rows.filter((r: Record<string, unknown>) => matchesRow(terms, r, columns, extractValue));
        expect(matched).to.have.length(2);
        expect(matched[0].name).to.equal('Bob');
        expect(matched[1].name).to.equal('abc123');
    });

    it('AND rejects rows missing one term', () => {
        // active + Dallas — no row has both active AND Dallas
        const terms = parseSearchExpression('active + Dallas');
        const matched = rows.filter((r: Record<string, unknown>) => matchesRow(terms, r, columns, extractValue));
        expect(matched).to.have.length(0);
    });

    it('AND with negation in a single clause excludes within that clause', () => {
        // `active + Chicago -Charlie` (single clause): match if (active AND Chicago AND NOT Charlie).
        // Charlie is the only row with active+Chicago, and the -Charlie kills it.
        const terms = parseSearchExpression('active + Chicago -Charlie');
        const matched = rows.filter((r: Record<string, unknown>) => matchesRow(terms, r, columns, extractValue));
        expect(matched).to.have.length(0);
    });

    it('AND with wildcards', () => {
        // abc* + pending — abc123 has name starting with abc AND status=pending
        const terms = parseSearchExpression('abc* + pending');
        const matched = rows.filter((r: Record<string, unknown>) => matchesRow(terms, r, columns, extractValue));
        expect(matched).to.have.length(1);
        expect(matched[0].name).to.equal('abc123');
    });

    // GitHub Issue #261: hyphen-in-ID + exclude
    it('hyphenated ID with space-prefixed exclude', () => {
        const idRows = [
            { id: 'ACAU-ASR3690', code: '07' },
            { id: 'ACAU-ASR3690', code: '99' },
            { id: 'OTHER-ID', code: '07' }
        ];
        const idCols = [{ id: 'id', type: 'string' }, { id: 'code', type: 'string' }];
        const terms = parseSearchExpression('ACAU-ASR3690 -"07"');
        const matched = idRows.filter((r: Record<string, unknown>) => matchesRow(terms, r, idCols, extractValue));
        expect(matched).to.have.length(1);
        expect(matched[0].code).to.equal('99');
    });

    // GitHub Issue #261 (follow-up): negative in a mixed clause is scoped to
    // that clause, so adding another OR clause can bring rows back even if
    // the first clause's `-foo` would have killed them.
    it('scoped negative — `WOOF -Rub +da,Rub` includes Rub-matching rows via the second clause', () => {
        const dogRows = [
            { sku: 'SKU-WOOF-da-001', desc: 'Anti-Mailman' },      // WOOF + da, no Rub → clause 1
            { sku: 'SKU-WOOF-da-002', desc: 'Self-Cleaning' },     // WOOF + da, no Rub → clause 1
            { sku: 'SKU-WOOF-da-003', desc: 'Rubber Toy' },        // WOOF + da BUT has Rub → killed in clause 1, saved by clause 2
            { sku: 'SKU-NORM-001',    desc: 'Rubber widget' },     // has Rub, no WOOF → clause 2 only
            { sku: 'SKU-NORM-002',    desc: 'Plain widget' }       // matches nothing
        ];
        const dogCols = [{ id: 'sku', type: 'string' }, { id: 'desc', type: 'string' }];
        const terms = parseSearchExpression('WOOF -Rub +da,Rub');
        const matched = dogRows.filter((r: Record<string, unknown>) => matchesRow(terms, r, dogCols, extractValue));
        expect(matched).to.have.length(4);
        expect(matched.map((r: Record<string, string>) => r.sku)).to.deep.equal([
            'SKU-WOOF-da-001', 'SKU-WOOF-da-002', 'SKU-WOOF-da-003', 'SKU-NORM-001'
        ]);
    });
});

// =============================================================
// Issue #270c — deep-stringify object/array cells for search
// =============================================================

describe('matchesRow — nested object/array cells (issue #270c)', () => {
    const cols = [
        { id: 'itemId', type: 'string' },
        { id: 'taxes', type: 'array' },
        { id: 'meta', type: 'object' }
    ];

    it('matches content inside an array cell (was [object Object] before)', () => {
        const row = { itemId: 'SKU-1', taxes: [{ code: 'VAT', rate: 0.2 }], meta: {} };
        const terms = parseSearchExpression('VAT');
        expect(matchesRow(terms, row, cols, extractValue)).to.equal(true);
    });

    it('matches deeply nested content inside an object cell', () => {
        const row = {
            itemId: 'SKU-2',
            taxes: [],
            meta: { source: { file: 'response-847.json' } }
        };
        const terms = parseSearchExpression('response-847');
        expect(matchesRow(terms, row, cols, extractValue)).to.equal(true);
    });

    it('does not match a string that is absent from the serialised object', () => {
        const row = { itemId: 'SKU-3', taxes: [{ code: 'VAT' }], meta: {} };
        const terms = parseSearchExpression('GST');
        expect(matchesRow(terms, row, cols, extractValue)).to.equal(false);
    });

    it('never produces the literal "[object Object]" as a match target', () => {
        const row = { itemId: 'SKU-4', taxes: [{ code: 'VAT' }], meta: { a: 1 } };
        const terms = parseSearchExpression('object Object');
        expect(matchesRow(terms, row, cols, extractValue)).to.equal(false);
    });
});

// =============================================================
// tokenizeForDisplay
// =============================================================

describe('tokenizeForDisplay', () => {
    it('returns empty array for empty input', () => {
        expect(tokenizeForDisplay('')).to.deep.equal([]);
        expect(tokenizeForDisplay(null)).to.deep.equal([]);
        expect(tokenizeForDisplay(undefined)).to.deep.equal([]);
    });

    it('plain text is one term-1 segment in group 0', () => {
        const segs = tokenizeForDisplay('hello');
        expect(segs).to.deep.equal([{ text: 'hello', kind: 'term-1', orGroup: 0 }]);
    });

    it('comma is op-or, sits between groups (orGroup -1), and groups increment', () => {
        const segs = tokenizeForDisplay('foo,bar');
        expect(segs).to.deep.equal([
            { text: 'foo', kind: 'term-1', orGroup: 0 },
            { text: ',', kind: 'op-or', orGroup: -1 },
            { text: 'bar', kind: 'term-2', orGroup: 1 }
        ]);
    });

    it('three OR groups: term-1 / term-2 / term-1, comma separators between', () => {
        const segs = tokenizeForDisplay('a,b,c');
        expect(segs.map((s: { kind: string; orGroup: number }) => ({ kind: s.kind, orGroup: s.orGroup }))).to.deep.equal([
            { kind: 'term-1', orGroup: 0 },
            { kind: 'op-or', orGroup: -1 },
            { kind: 'term-2', orGroup: 1 },
            { kind: 'op-or', orGroup: -1 },
            { kind: 'term-1', orGroup: 2 }
        ]);
    });

    function shape(segs: { text: string; kind: string }[]) {
        return segs.map(s => ({ text: s.text, kind: s.kind }));
    }

    it('space + space lights up + as op-and', () => {
        const segs = tokenizeForDisplay('foo + bar');
        const kinds = segs.map((s: { kind: string }) => s.kind);
        expect(kinds).to.deep.equal(['term-1', 'term-1', 'op-and', 'term-1', 'term-1']);
        // both 'foo' and 'bar' are term-1 (same OR group)
    });

    it('space - lights up - as op-not', () => {
        const segs = tokenizeForDisplay('foo -bar');
        expect(shape(segs)).to.deep.equal([
            { text: 'foo', kind: 'term-1' },
            { text: ' ', kind: 'term-1' },
            { text: '-', kind: 'op-not' },
            { text: 'bar', kind: 'term-1' }
        ]);
    });

    it('mid-word - does NOT light up (hyphen in ID)', () => {
        const segs = tokenizeForDisplay('ACAU-ASR3690-"07"');
        // The whole `ACAU-ASR3690-` is one literal term, then the quoted "07"
        const kinds = segs.map((s: { kind: string }) => s.kind);
        expect(kinds).to.not.include('op-not');
        // Should be one term-1 followed by a quoted segment
        expect(shape(segs)).to.deep.equal([
            { text: 'ACAU-ASR3690-', kind: 'term-1' },
            { text: '"07"', kind: 'quoted' }
        ]);
    });

    it('boundary + after a hyphenated ID', () => {
        const segs = tokenizeForDisplay('ACAU-ASR3690 + "07"');
        expect(shape(segs)).to.deep.equal([
            { text: 'ACAU-ASR3690', kind: 'term-1' },
            { text: ' ', kind: 'term-1' },
            { text: '+', kind: 'op-and' },
            { text: ' ', kind: 'term-1' },
            { text: '"07"', kind: 'quoted' }
        ]);
    });

    it('mid-word + is literal (no space)', () => {
        const segs = tokenizeForDisplay('foo+bar');
        expect(shape(segs)).to.deep.equal([{ text: 'foo+bar', kind: 'term-1' }]);
    });

    it('quoted segment includes surrounding quotes', () => {
        const segs = tokenizeForDisplay('"New York"');
        expect(shape(segs)).to.deep.equal([{ text: '"New York"', kind: 'quoted' }]);
    });

    it('wildcards are highlighted separately', () => {
        const segs = tokenizeForDisplay('*foo?');
        expect(shape(segs)).to.deep.equal([
            { text: '*', kind: 'wildcard' },
            { text: 'foo', kind: 'term-1' },
            { text: '?', kind: 'wildcard' }
        ]);
    });

    it('leading - on plain term is op-not', () => {
        const segs = tokenizeForDisplay('-error');
        expect(shape(segs)).to.deep.equal([
            { text: '-', kind: 'op-not' },
            { text: 'error', kind: 'term-1' }
        ]);
    });

    it('lone - is literal, not op-not', () => {
        const segs = tokenizeForDisplay('-');
        expect(shape(segs)).to.deep.equal([{ text: '-', kind: 'term-1' }]);
    });

    it('boundary - lights up even when followed by whitespace (`door - 1a6`)', () => {
        const segs = tokenizeForDisplay('door - 1a6');
        expect(shape(segs)).to.deep.equal([
            { text: 'door', kind: 'term-1' },
            { text: ' ', kind: 'term-1' },
            { text: '-', kind: 'op-not' },
            { text: ' ', kind: 'term-1' },
            { text: '1a6', kind: 'term-1' }
        ]);
    });

    it('trailing dash with only whitespace after stays literal', () => {
        const segs = tokenizeForDisplay('foo - ');
        // The `-` is not followed by a real term so it stays in a term span
        const kinds = segs.map((s: { kind: string }) => s.kind);
        expect(kinds).to.not.include('op-not');
    });

    it('reconstruction round-trips the original input', () => {
        const inputs = [
            'foo',
            'foo, bar, baz',
            'ACAU-ASR3690 -"07"',
            '"New York" + active',
            '-error,*.json',
            'foo+bar - baz',
            '@status=active woof',
            '@uom=EA,CS @uom=EA|CS @q=1..9 @"lot number"~ "A 1" x',
            '@stat',
            '@d~all, @d~Belly x,y'
        ];
        for (const inp of inputs) {
            const reconstructed = tokenizeForDisplay(inp).map((s: { text: string }) => s.text).join('');
            expect(reconstructed).to.equal(inp);
        }
    });
});

describe('Search: @column terms', () => {
    const cols = [{ id: 'sku', name: 'sku' }, { id: 'item.status', name: 'status' }, { id: 'qty', name: 'quantityOnHand' }, { id: 'uom', name: 'uom' }, { id: 'lot', name: 'lot number' }];
    const rows = [
        { sku: 'SKU-WOOF-1', 'item.status': 'active', qty: 5, uom: 'EA', lot: 'A 1' },
        { sku: 'SKU-MEOW-2', 'item.status': 'reserved', qty: 20, uom: 'CS', lot: '' },
        { sku: 'SKU-WOOF-3', 'item.status': 'Active', qty: 50, uom: 'CS', lot: null },
    ];
    const find = (q: string) => rows.filter(r => matchesRow(parseSearchExpression(q), r, cols, (row: Record<string, unknown>, id: string) => row[id])).map(r => r.sku);

    it('= and != ignore capitals; == and !== are exact; a column by its heading (any case) or a path\'s last part', () => {
        expect(find('@status=active')).to.deep.equal(['SKU-WOOF-1', 'SKU-WOOF-3']);
        expect(find('@status==active')).to.deep.equal(['SKU-WOOF-1']);
        expect(find('@STATUS!=active')).to.deep.equal(['SKU-MEOW-2']);
        expect(find('@STATUS!==active')).to.deep.equal(['SKU-MEOW-2', 'SKU-WOOF-3']);
        expect(find('@sku=sku-*-3')).to.deep.equal(['SKU-WOOF-3']);
        expect(find('@sku==sku-*-3')).to.deep.equal([]);
        expect(find('@item.status=reserved')).to.deep.equal(['SKU-MEOW-2']);
    });
    it('~ contains, !~ does not', () => {
        expect(find('@sku~woof')).to.deep.equal(['SKU-WOOF-1', 'SKU-WOOF-3']);
        expect(find('@sku!~woof')).to.deep.equal(['SKU-MEOW-2']);
    });
    it('> < >= <= as numbers when both are', () => {
        expect(find('@quantityOnHand>10')).to.deep.equal(['SKU-MEOW-2', 'SKU-WOOF-3']);
        expect(find('@quantityOnHand<=20')).to.deep.equal(['SKU-WOOF-1', 'SKU-MEOW-2']);
    });
    it('a space is always "and", the same column again too; words still search the row', () => {
        expect(find('@uom=CS @status=active')).to.deep.equal(['SKU-WOOF-3']);
        expect(find('@uom=EA @uom=CS')).to.deep.equal([]);
        expect(find('@quantityOnHand>10 @quantityOnHand<30')).to.deep.equal(['SKU-MEOW-2']);
        expect(find('@status!=active @status!=reserved')).to.deep.equal([]);
        expect(find('@status=active 3')).to.deep.equal(['SKU-WOOF-3']);
    });
    it('quotes for spaces, "" for blank, * and ? as wildcards', () => {
        expect(find('@"lot number"="A 1"')).to.deep.equal(['SKU-WOOF-1']);
        expect(find('@"lot number"=""')).to.deep.equal(['SKU-MEOW-2', 'SKU-WOOF-3']);
        expect(find('@sku=SKU-*-3')).to.deep.equal(['SKU-WOOF-3']);
    });
    it('a column no row has matches nothing; @column still being typed filters nothing', () => {
        expect(find('@colour=red')).to.deep.equal([]);
        expect(find('@stat')).to.have.length(3);
        expect(find('@status=')).to.have.length(3);
    });
    it('| is any of; with != and !~ none of them', () => {
        expect(find('@uom=EA|CS @status=active')).to.deep.equal(['SKU-WOOF-1', 'SKU-WOOF-3']);
        expect(find('@status=reserved|ACTIVE')).to.have.length(3);
        expect(find('@status==reserved|ACTIVE')).to.have.length(1);
        expect(find('@sku~WOOF-1|MEOW')).to.deep.equal(['SKU-WOOF-1', 'SKU-MEOW-2']);
        expect(find('@status!=reserved|active')).to.deep.equal([]);
        expect(find('@sku!~WOOF-1|MEOW')).to.deep.equal(['SKU-WOOF-3']);
        expect(find('@uom="EA|CS"')).to.deep.equal([]);   // quoted: the text itself
    });
    it('.. is between, both ends in; an end left out is no limit; != is outside it', () => {
        expect(find('@quantityOnHand=5..20')).to.deep.equal(['SKU-WOOF-1', 'SKU-MEOW-2']);
        expect(find('@quantityOnHand=6..20')).to.deep.equal(['SKU-MEOW-2']);
        expect(find('@quantityOnHand=20..')).to.deep.equal(['SKU-MEOW-2', 'SKU-WOOF-3']);
        expect(find('@quantityOnHand=*..5')).to.deep.equal(['SKU-WOOF-1']);
        expect(find('@quantityOnHand!=5..20')).to.deep.equal(['SKU-WOOF-3']);
        expect(find('@quantityOnHand=1..5|50..60')).to.deep.equal(['SKU-WOOF-1', 'SKU-WOOF-3']);
        expect(find('@sku=SKU-M..SKU-N')).to.deep.equal(['SKU-MEOW-2']);   // text order
        expect(find('@"lot number"=A..Z')).to.deep.equal(['SKU-WOOF-1']);   // blanks are never in a range
    });
    it('a comma is always "or" between parts, space or not; it ends a value unless quoted', () => {
        expect(find('@sku~WOOF-1, @sku~MEOW')).to.deep.equal(['SKU-WOOF-1', 'SKU-MEOW-2']);
        expect(find('@sku~WOOF-1,@sku~MEOW')).to.deep.equal(['SKU-WOOF-1', 'SKU-MEOW-2']);
        expect(find('@uom=EA,MEOW')).to.deep.equal(find('@uom=EA, MEOW'));
        expect(find('@uom=EA,MEOW')).to.deep.equal(['SKU-WOOF-1', 'SKU-MEOW-2']);
        expect(find('@uom="EA,CS"')).to.deep.equal([]);
        expect(find('@uom=CS @status=active, @quantityOnHand<10')).to.deep.equal(['SKU-WOOF-1', 'SKU-WOOF-3']);
    });
    it('suggests the columns after @, then the operators', () => {
        expect(columnSuggestions('x @st', ['sku', 'status', 'lot number']).map((s: { text: string }) => s.text)).to.deep.equal(['@status']);
        expect(columnSuggestions('@lot', ['lot number'])[0].text).to.equal('@"lot number"');
        expect(columnSuggestions('@status', ['status']).map((s: { text: string }) => s.text)).to.include.members(['=', '!=', '~', '>']);
        expect(columnSuggestions('status', ['status'])).to.deep.equal([]);
    });
});

// Nested data in a column: a term is asked of the values inside it, and a key can be named after a dot
describe('Search: @column terms on nested data', () => {
    const cols = [{ id: 'order', type: 'string' }, { id: 'data.itemCode', name: 'itemCode', type: 'array' }, { id: 'meta', type: 'object' }];
    const rows = [
        { order: 'SO-1', 'data.itemCode': [{ key: 'A-2207', value: 'Olive oil', qty: 24 }, { key: 'C-7001', value: 'Paper cups', qty: 10 }], meta: { carrier: { name: 'DHL' } } },
        { order: 'SO-2', 'data.itemCode': [{ key: 'B-0418', value: 'Espresso beans', qty: 60 }], meta: { carrier: { name: 'UPS' } } },
        { order: 'SO-3', 'data.itemCode': [], meta: {} }
    ];
    const value = (row: Record<string, unknown>, id: string) => row[id];
    const found = (search: string) => rows.filter(row => matchesRow(parseSearchExpression(search), row, cols, value)).map(row => row.order);

    it('= on the whole column is met by any value inside it (it never matched before)', () => {
        expect(found('@itemCode=A-2207')).to.deep.equal(['SO-1']);
        expect(found('@itemCode="olive oil"')).to.deep.equal(['SO-1']);
        expect(found('@itemCode=="olive oil"')).to.deep.equal([]);         // == is exact
        expect(found('@itemCode=olive')).to.deep.equal([]);            // is, not contains
    });

    it('a key named after a dot asks only that key', () => {
        expect(found('@itemCode.key=A-2207')).to.deep.equal(['SO-1']);
        expect(found('@itemCode.value=A-2207')).to.deep.equal([]);
        expect(found('@itemCode.value~beans')).to.deep.equal(['SO-2']);
        expect(found('@ITEMCODE.KEY=b-0418')).to.deep.equal(['SO-2']);  // any case, as columns are
        expect(found('@data.itemCode.key=C-7001')).to.deep.equal(['SO-1']);   // the column by its whole id
        expect(found('@meta.carrier.name=DHL')).to.deep.equal(['SO-1']);      // keys within keys
    });

    it('more than, less than and between work on a key, as numbers', () => {
        expect(found('@itemCode.qty>40')).to.deep.equal(['SO-2']);
        expect(found('@itemCode.qty=5..15')).to.deep.equal(['SO-1']);
        expect(found('@itemCode.qty<=10')).to.deep.equal(['SO-1']);
    });

    it('!= and !~ are met only when no value inside matches', () => {
        expect(found('@itemCode.key!=A-2207')).to.deep.equal(['SO-2', 'SO-3']);
        expect(found('@itemCode.value!~cups')).to.deep.equal(['SO-2', 'SO-3']);
    });

    it('nothing inside is blank; a key no item has matches nothing', () => {
        expect(found('@itemCode=""')).to.deep.equal(['SO-3']);
        expect(found('@itemCode.nope=A-2207')).to.deep.equal([]);
        expect(found('@nope.key=A-2207')).to.deep.equal([]);
    });

    it('~ on the whole column still reads its text, and plain columns are as they were', () => {
        expect(found('@itemCode~olive')).to.deep.equal(['SO-1']);
        expect(found('@order=SO-2')).to.deep.equal(['SO-2']);
        expect(found('@itemCode.key=A-2207, @order=SO-3')).to.deep.equal(['SO-1', 'SO-3']);
    });
});

// A column's aliases: one fact, one name everywhere (`@env` in History and in Add a view, 2026-11-22)
describe('Search: a column answers to its aliases', () => {
    const cols = [{ id: 'environment', name: 'Environment', aliases: ['env'] }, { id: 'runAt', name: 'Run at', aliases: ['ran'] }];
    const rows = [{ environment: 'PROD', runAt: '2026-11-20' }, { environment: 'UAT', runAt: '2026-11-01' }];
    const find = (text: string) => rows.filter(r => matchesRow(parseSearchExpression(text), r, cols, (row: Record<string, unknown>, id: string) => row[id])).map(r => r.environment);

    it('by its alias as by its name; never listed in the @ list', () => {
        expect(find('@env=prod')).to.deep.equal(['PROD']);
        expect(find('@environment=uat')).to.deep.equal(['UAT']);
        expect(find('@ran>2026-11-10')).to.deep.equal(['PROD']);
        expect(columnSuggestions('@en', ['Environment', 'Run at']).map((s: { text: string }) => s.text)).to.deep.equal(['@Environment']);
    });
});

// #34: a column under a group heading (In and Out under a variable; BL and C1 under a compared column)
describe('Search: a column under a group heading answers to the heading', () => {
    const under = (id: string, group: string, name: string) => ({ id, name, aliases: groupNames(group, name) });
    const cols = [{ id: 'sku', name: 'sku' }, under('q.in', 'quantityOnHand', 'In'), under('q.out', 'quantityOnHand', 'Out'), under('u.in', 'uom', 'In'), under('u.out', 'uom', 'Out')];
    const rows = [{ sku: 'A', 'q.in': ' 5', 'q.out': '5', 'u.in': 'ea', 'u.out': 'EA' }, { sku: 'B', 'q.in': '70', 'q.out': '7', 'u.in': 'cs', 'u.out': 'CS' }];
    const find = (text: string) => rows.filter(r => matchesRow(parseSearchExpression(text), r, cols, (row: Record<string, unknown>, id: string) => row[id])).map(r => r.sku).join('');

    it('the heading is every column under it; heading.name is the one; the name alone is every column called that', () => {
        expect(groupNames('uom', 'Out')).to.deep.equal(['uom', 'uom.Out']);
        expect(groupNames(undefined, 'Out')).to.deep.equal([]);
        expect(find('@quantityOnHand=7*')).to.equal('B');
        expect(find('@quantityOnHand.out=7*')).to.equal('B');
        expect(find('@quantityOnHand.in=7')).to.equal('');
        expect(find('@quantityOnHand.In=70')).to.equal('B');
        expect(find('@uom.out=EA')).to.equal('A');
        expect(find('@out=5')).to.equal('A');
        expect(columnsIn('@quantityOnHand=1', cols)).to.deep.equal(['q.in', 'q.out']);
        expect(columnsIn('@uom.out=1', cols)).to.deep.equal(['u.out']);
        // (a group gone takes its terms; another group's, and a bare name another column still answers to, stay)
        expect(withoutColumns('@quantityOnHand.out=1 @uom=EA @out=5', cols.slice(1, 3), [cols[0], ...cols.slice(3)])).to.equal('@uom=EA @out=5');
    });
});

// Letters meet a name at the start of a word, never inside one (James, 2026-11-22: "@bl" listed quantityAvailable)
describe('Search: suggestions match at the start of a word', () => {
    const headings = ['quantityAvailable', 'quantityOnHand', 'BL.quantityOnHand', 'C1.quantityOnHand', 'sku', 'lot number', 'order_no'];
    const texts = (typed: string) => columnSuggestions(typed, headings).map((s: { text: string }) => s.text);

    it('never inside a word: "bl" is not in "Available"', () => {
        expect(texts('@bl')).to.deep.equal(['@BL.quantityOnHand']);
        expect(texts('@avail')).to.deep.equal(['@quantityAvailable']);
    });

    it('a word of a camelCase name, after a dot, an underscore or a space; typed on across words', () => {
        expect(texts('@hand')).to.deep.equal(['@BL.quantityOnHand', '@C1.quantityOnHand', '@quantityOnHand']);
        expect(texts('@onhand')).to.deep.equal(['@BL.quantityOnHand', '@C1.quantityOnHand', '@quantityOnHand']);
        expect(texts('@num')).to.deep.equal(['@"lot number"']);
        expect(texts('@no')).to.deep.equal(['@order_no']);                      // (not the "On" of quantityOnHand: "no" starts no word there)
        expect(texts('@bl.qua')).to.deep.equal(['@BL.quantityOnHand']);
        expect(texts('@bl.')).to.deep.equal(['@BL.quantityOnHand']);
    });

    it('names that start with it first', () => {
        expect(texts('@qua')).to.deep.equal(['@quantityAvailable', '@quantityOnHand', '@BL.quantityOnHand', '@C1.quantityOnHand']);
    });
});

// `@column.` lists the keys inside a column's nested data, then the operators
describe('Search: suggestions inside nested data', () => {
    const cells = [[{ key: 'A-2207', value: 'Olive oil', dims: { weight: 1, 'box size': 3 } }], [{ key: 'B-0418', qty: 6 }], 'plain', null];
    const keysOf = (heading: string, path: string[]) => (heading === 'itemCode' ? nestedKeys(cells, path) : []);
    const texts = (typed: string) => columnSuggestions(typed, ['order', 'itemCode'], keysOf).map((s: { text: string }) => s.text);

    it('finds the keys of the objects in a list, first seen first, and under a path', () => {
        expect(nestedKeys(cells, [])).to.deep.equal(['key', 'value', 'dims', 'qty']);
        expect(nestedKeys(cells, ['dims'])).to.deep.equal(['weight']);          // a key with a space cannot be typed: left out
        expect(nestedKeys(cells, ['nope'])).to.deep.equal([]);
        const rows = [{ 'data.itemCode': cells[0] }, { 'data.itemCode': cells[1] }];
        expect(nestedKeysFor(rows, [{ id: 'data.itemCode', name: 'itemCode', type: 'array' }], 'ITEMCODE', [], (r: Record<string, unknown>, id: string) => r[id])).to.deep.equal(['key', 'value', 'dims', 'qty']);
    });

    it('a nested column says so, and typed in full offers a dot before the operators', () => {
        const all = columnSuggestions('@', ['order', 'itemCode'], keysOf);
        expect(all.map((s: { text: string; label: string }) => `${s.text} ${s.label}`)).to.deep.equal(['@itemCode column, nested', '@order column']);
        expect(texts('@itemCode')[0]).to.equal('.');
        expect(texts('@itemCode')).to.include('=');
        expect(texts('@order')[0]).to.equal('=');                                // a plain column: no dot
    });

    it('after the dot it lists the keys, narrows as you type, then the operators', () => {
        expect(texts('@itemCode.')).to.deep.equal(['@itemCode.key', '@itemCode.value', '@itemCode.dims', '@itemCode.qty']);
        expect(texts('@itemCode.v')).to.deep.equal(['@itemCode.value']);
        expect(texts('status @ITEMCODE.K')).to.deep.equal(['@itemCode.key']);
        expect(texts('@itemCode.key')[0]).to.equal('=');
        expect(texts('@itemCode.dims')[0]).to.equal('.');                        // keys within keys
        expect(texts('@itemCode.dims.')).to.deep.equal(['@itemCode.dims.weight']);
        expect(texts('@order.')).to.deep.equal([]);                              // nothing nested in it
    });

    it('with no keys given, suggestions are as they were', () => {
        expect(columnSuggestions('@sta', ['status']).map((s: { text: string; label: string }) => `${s.text} ${s.label}`)).to.deep.equal(['@status column']);
    });
});

// =============================================================
// Times, and what kind of column a search is asked of
// =============================================================

describe('Search: times (today, 7d, ISO 8601) are compared as times', () => {
    const { resolveTime, timeOfCell } = require('../../../webviews/shared/search-matcher.js');
    // 3 pm on 19 Nov 2026, by this computer's clock
    const NOW = new Date(2026, 10, 19, 15, 0, 0).getTime();
    const columns = [{ id: 'placed', name: 'placed' }, { id: 'at', name: 'at' }, { id: 'code', name: 'code' }, { id: 'lines', name: 'lines' }];
    const rows = [
        { n: 1, placed: '2026-11-19', at: '2026-11-19T14:30:00', code: '7d', lines: [{ shipped: '2026-11-18' }] },
        { n: 2, placed: '2026-11-18', at: '2026-11-19T09:00:00', code: 'today', lines: [{ shipped: '2026-11-01' }] },
        { n: 3, placed: '2026-11-10', at: '2026-11-01 08:00:00.120', code: 'x', lines: [] },
        { n: 4, placed: '2026-10-01', at: '2026-10-01T00:00:00Z', code: 'y', lines: [{ shipped: '2026-09-30' }, { shipped: '2026-11-19' }] }
    ];
    const found = (search: string): number[] => {
        const terms = parseSearchExpression(search, NOW);
        return rows.filter(row => matchesRow(terms, row, columns, extractValue)).map(row => row.n);
    };

    it('today and yesterday are whole days; > is after, >= includes', () => {
        expect(found('@placed=today')).to.deep.equal([1]);
        expect(found('@placed=yesterday')).to.deep.equal([2]);
        expect(found('@placed>yesterday')).to.deep.equal([1]);
        expect(found('@placed>=yesterday')).to.deep.equal([1, 2]);
        expect(found('@placed<today')).to.deep.equal([2, 3, 4]);
    });

    it('so many days, weeks, hours or minutes ago; a range with .. is between, either way round', () => {
        expect(found('@placed>7d')).to.deep.equal([1, 2]);
        expect(found('@placed<7d')).to.deep.equal([3, 4]);
        expect(found('@placed>2w')).to.deep.equal([1, 2, 3]);
        expect(found('@placed=30d..7d')).to.deep.equal([3]);
        expect(found('@placed=7d..30d')).to.deep.equal([3]);
        expect(found('@placed=7d..')).to.deep.equal([1, 2]);
        expect(found('@placed!=7d..')).to.deep.equal([3, 4]);
        expect(found('@at>2h')).to.deep.equal([1]);
        expect(found('@at>45m')).to.deep.equal([1]);
        expect(found('@at>20m')).to.deep.equal([]);
        expect(found('@placed=9d')).to.deep.equal([3]);   // nine days ago, asked with =, is that day
    });

    it('a day typed finds every time on it, and after it is after the day ends', () => {
        expect(found('@at=today')).to.deep.equal([1, 2]);
        expect(found('@at=2026-11-01')).to.deep.equal([3]);
        expect(found('@at>2026-11-01')).to.deep.equal([1, 2]);
        expect(found('@at>=2026-11-01')).to.deep.equal([1, 2, 3]);
        expect(found('@placed=2026-11-18|2026-11-10')).to.deep.equal([2, 3]);
        expect(found('@placed=2026-11-10..2026-11-18')).to.deep.equal([2, 3]);
    });

    it('a value that only looks like a time is still text against a cell that is not a time', () => {
        expect(found('@code=7d')).to.deep.equal([1]);
        expect(found('@code=today')).to.deep.equal([2]);
    });

    it('inside nested data too: any one will do, and none with !=', () => {
        expect(found('@lines.shipped>7d')).to.deep.equal([1, 4]);
        expect(found('@lines.shipped=today')).to.deep.equal([4]);
        expect(found('@lines.shipped!=today')).to.deep.equal([1, 2, 3]);
    });

    it('resolveTime and timeOfCell: one meaning for the page and the host', () => {
        const day = (y: number, m: number, d: number) => new Date(y, m, d).getTime();
        expect(resolveTime('today', NOW)).to.include({ from: day(2026, 10, 19), to: day(2026, 10, 20) - 1 });
        expect(resolveTime('yesterday', NOW)).to.include({ from: day(2026, 10, 18), to: day(2026, 10, 19) - 1 });
        expect(resolveTime('2h', NOW)).to.include({ from: NOW - 7200000, to: NOW - 7200000 });
        expect(resolveTime('7d', NOW)).to.include({ from: NOW - 7 * 86400000 });
        expect(resolveTime('2w', NOW)).to.include({ from: NOW - 14 * 86400000 });
        // A day alone, and a time with no zone, are this computer's; Z or an offset is exact
        expect(timeOfCell('2026-11-19')).to.include({ from: day(2026, 10, 19), to: day(2026, 10, 20) - 1 });
        expect(timeOfCell('2026-11-19T09:15:02').from).to.equal(new Date(2026, 10, 19, 9, 15, 2).getTime());
        expect(timeOfCell('2026-11-19 09:15').from).to.equal(new Date(2026, 10, 19, 9, 15, 0).getTime());
        expect(timeOfCell('2026-11-19T09:15:02Z').from).to.equal(Date.UTC(2026, 10, 19, 9, 15, 2));
        expect(timeOfCell('2026-11-19T09:15:02.5+10:00').from).to.equal(Date.UTC(2026, 10, 18, 23, 15, 2, 500));
        for (const not of ['19/11/2026', '2026', 'soon', '7', '3..7', '']) {
            expect(timeOfCell(not), not).to.equal(null);
            expect(resolveTime(not, NOW), not).to.equal(null);
        }
    });

    it('numbers are untouched: a bare 3..7 is still numbers', () => {
        const qty = [{ id: 'qty', name: 'qty' }];
        const terms = parseSearchExpression('@qty=3..7', NOW);
        expect([{ qty: 2 }, { qty: 5 }, { qty: 9 }].filter(row => matchesRow(terms, row, qty, extractValue)).map(row => row.qty)).to.deep.equal([5]);
    });
});

describe('Search: suggestions that know what a column is', () => {
    const { typeOfValues, describeSearch } = require('../../../webviews/shared/search-matcher.js');
    const NOW = new Date(2026, 10, 19, 15, 0, 0).getTime();
    const headings = ['poNumber', 'poDate', 'urgent', 'qty', 'lines'];
    const kinds: Record<string, string> = { poNumber: 'text', poDate: 'date', urgent: 'yesno', qty: 'number', lines: 'nested', 'lines.qty': 'number' };
    const types = (heading: string, path: string[]) => kinds[[heading].concat(path || []).join('.')] || '';
    const keys = (heading: string, path: string[]) => (heading === 'lines' && !path.length ? ['item', 'qty'] : []);
    const list = (typed: string) => columnSuggestions(typed, headings, keys, types).map((s: { text: string; label: string }) => `${s.text} ${s.label}`.trim());

    it('the kind of each column is told from its values', () => {
        expect(typeOfValues([true, false, null])).to.equal('yesno');
        expect(typeOfValues([1, 2.5, ''])).to.equal('number');
        expect(typeOfValues(['2026-11-19', '2026-11-19T09:15:02Z'])).to.equal('date');
        expect(typeOfValues(['2026-11-19', 'soon'])).to.equal('text');
        expect(typeOfValues(['12', '13'])).to.equal('text');   // text that looks like numbers is still text
        expect(typeOfValues([[{ a: 1 }], null])).to.equal('nested');
        expect(typeOfValues([null, ''])).to.equal('');
    });

    it('the @ list says what each column is', () => {
        expect(list('@')).to.have.members(['@lines nested', '@poDate date', '@poNumber text', '@qty number', '@urgent yes/no']);
        expect(list('@lines.')).to.deep.equal(['@lines.item key', '@lines.qty number']);
    });

    it('a column typed in full is offered the operators that fit it', () => {
        expect(list('@poDate')).to.deep.equal(['> after', '< before', '= on, or between', '>= on or after', '<= on or before']);
        expect(list('@urgent')).to.deep.equal(['= is', '!= is not']);
        expect(list('@qty')[0]).to.equal('> more than');
        // (= any capitals and == exact said apart, so the list shows which is which: 2026-12-01)
        expect(list('@poNumber')).to.deep.equal(['= is, any capitals (a|b either)', '== is exactly', '!= is not, any capitals', '!== is not exactly', '~ contains, any capitals', "!~ doesn't contain, any capitals"]);
        expect(list('@lines')[0]).to.equal('. a key inside it');
        expect(list('@lines.qty')[0]).to.equal('> more than');
    });

    it('after an operator: true or false for yes/no, and the usual times for a date', () => {
        // (then the words for what a cell is, after = and !=: #30)
        expect(list('@urgent=').map((s: string) => s.split(' ')[0])).to.deep.equal(['true', 'false', 'blank', 'null', 'missing']);
        expect(list('@urgent=f')).to.deep.equal(['false']);
        expect(list('@urgent=false')).to.deep.equal([]);
        expect(list('@poDate>').map((s: string) => s.split(' ')[0])).to.deep.equal(['today', 'yesterday', '7d', '30d', '2h']);
        expect(list('@poDate=').map((s: string) => s.split(' ')[0])).to.deep.equal(['today', 'yesterday', '7d..', '30d..', '30d..7d', 'blank', 'null', 'missing']);
        expect(list('@poDate=3')).to.deep.equal(['30d.. the last 30 days', '30d..7d between 30 and 7 days ago']);
        expect(list('@qty>')).to.deep.equal([]);
        expect(list('@poNumber=').map((s: string) => s.split(' ')[0])).to.deep.equal(['blank', 'null', 'missing']);
    });

    it('with no types given, nothing changes', () => {
        expect(columnSuggestions('@poDate', headings).map((s: { text: string }) => s.text)).to.deep.equal(['=', '==', '!=', '!==', '~', '!~', '>', '<', '>=', '<=']);
        expect(columnSuggestions('@poDate>', headings)).to.deep.equal([]);
    });

    it('the search in words says how it is being read', () => {
        const date = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
        expect(describeSearch('@poDate>7d', headings, types, NOW)).to.equal(`Reading this as: poDate (date) after ${date(NOW - 7 * 86400000)}`);
        expect(describeSearch('@urgent=true kettle', headings, types, NOW)).to.equal('Reading this as: urgent (yes/no) is yes and the row holds kettle');
        expect(describeSearch('@qty=10..90', headings, types, NOW)).to.equal('Reading this as: qty (number) is from 10 to 90');
        expect(describeSearch('@poDate=30d..7d', headings, types, NOW)).to.equal(`Reading this as: poDate (date) is from ${date(NOW - 30 * 86400000)} to ${date(NOW - 7 * 86400000)}`);
        expect(describeSearch('@poDate>soon', headings, types, NOW)).to.equal('Reading this as: poDate (date) after soon (not a date)');
        expect(describeSearch('@qty>lots', headings, types, NOW)).to.equal('Reading this as: qty (number) more than lots (not a number)');
        expect(describeSearch('@lines.qty>40', headings, types, NOW)).to.equal('Reading this as: lines.qty (number) more than 40');
        expect(describeSearch('@nothere=1', headings, types, NOW)).to.equal('Reading this as: no column called nothere');
        // Nothing asked of a column, or still being typed: nothing to say
        expect(describeSearch('kettle', headings, types, NOW)).to.equal('');
        expect(describeSearch('@poDate>', headings, types, NOW)).to.equal('');
    });
});

describe('Search: a column the table does not have shows as unknown', () => {
    const headings = ['order_no', 'customer', 'lines'];
    const kinds = (text: string) => tokenizeForDisplay(text, headings).filter((t: { kind: string }) => t.kind.startsWith('col-')).map((t: { text: string; kind: string }) => `${t.text}:${t.kind}`);

    it('a name that is no column is col-unknown; a column, or a key inside one, is col-name', () => {
        expect(kinds('@nothere=1')).to.deep.equal(['@nothere:col-unknown', '=:col-op', '1:col-value']);
        expect(kinds('@customer=x')[0]).to.equal('@customer:col-name');
        expect(kinds('@CUSTOMER=x')[0]).to.equal('@CUSTOMER:col-name');
        expect(kinds('@lines.qty>4')[0]).to.equal('@lines.qty:col-name');
        expect(kinds('@liness.qty>4')[0]).to.equal('@liness.qty:col-unknown');
    });

    it('not while a column name is still being typed', () => {
        expect(kinds('@cust')).to.deep.equal(['@cust:col-name']);
        expect(kinds('@')).to.deep.equal(['@:col-name']);
        // ...but a start no column has, or a part-name with an operator after it, is unknown
        expect(kinds('@zz')).to.deep.equal(['@zz:col-unknown']);
        expect(kinds('@cust=x')[0]).to.equal('@cust:col-unknown');
    });

    it('with no column names given, every name is col-name as before', () => {
        expect(tokenizeForDisplay('@nothere=1')[0].kind).to.equal('col-name');
    });
});


// =============================================================
// One search for the Hub and every table (James, 2026-11-21)
// =============================================================

describe('one search: plain words', () => {
    const cols = [{ id: 'request' }, { id: 'endpoint' }];
    const get = (row: Record<string, string>, id: string) => row[id];
    const row = { request: 'GET /inventory', endpoint: 'Playground — List Inventory' };
    const finds = (q: string, r: Record<string, string> = row) => matchesRow(parseSearchExpression(q), r, cols, get);

    it('a space is AND: each word anywhere in the row, in any order', () => {
        expect(finds('get inventory')).to.equal(true);
        expect(finds('inventory get')).to.equal(true);
        expect(finds('get playground')).to.equal(true);   // (in two different columns)
        expect(finds('get orders')).to.equal(false);
    });
    it('-word leaves a row out; comma is OR; ` + ` still reads as AND', () => {
        expect(finds('get -playground')).to.equal(false);
        expect(finds('post, inventory')).to.equal(true);
        expect(finds('get + inventory')).to.equal(true);
    });
    it('`-` `_` `.` `/` read as spaces: bulk up finds bulk-upload; an id with hyphens or underscores is still one word', () => {
        expect(finds('bulk up', { request: 'POST /bulk-upload', endpoint: '' })).to.equal(true);
        expect(finds('ACAU-ASR3690', { request: 'x ACAU-ASR3690', endpoint: '' })).to.equal(true);
        expect(finds('batch_1732', { request: 'batch_1732_7', endpoint: '' })).to.equal(true);
        expect(finds('batch_1732', { request: 'batch 99 1732', endpoint: '' })).to.equal(false);
    });
    it('a quoted phrase stays one, in order', () => {
        expect(finds('"list inventory"')).to.equal(true);
        expect(finds('"inventory list"')).to.equal(false);
    });
    it('column terms keep their whole values (hyphens, quotes), with words beside them', () => {
        const logs = [{ id: 'source' }, { id: 'run' }, { id: 'level' }, { id: 'text' }];
        const line = { source: 'sign-in', run: '7c1e40aa-5d1f-4c55', level: 'warn', text: 'token sent' };
        const at = (r: Record<string, string>, id: string) => r[id];
        expect(matchesRow(parseSearchExpression('@source=sign-in'), line, logs, at)).to.equal(true);
        expect(matchesRow(parseSearchExpression('@run=7c1e40aa-5d1f-4c55'), line, logs, at)).to.equal(true);
        expect(matchesRow(parseSearchExpression('@level=war'), line, logs, at)).to.equal(false);
        expect(matchesRow(parseSearchExpression('@level=error|warn -sent'), line, logs, at)).to.equal(false);
        expect(matchesRow(parseSearchExpression('@level=error|warn token'), line, logs, at)).to.equal(true);
    });
});

describe('SearchMatcher: a column searched but not shown is told apart (James, 2026-11-21)', () => {
    const { describeSearch } = require('../../../webviews/shared/search-matcher.js');
    const headings = ['order_no', 'status', 'customer', 'body'];
    const hidden = ['customer', 'body'];

    it('in the box: col-hidden, apart from a shown column and from no column at all', () => {
        const kinds = (text: string) => tokenizeForDisplay(text, headings, hidden).map((s: { text: string; kind: string }) => `${s.text}:${s.kind}`);
        expect(kinds('@customer=Kettle')[0]).to.equal('@customer:col-hidden');
        expect(kinds('@status=open')[0]).to.equal('@status:col-name');
        expect(kinds('@nothere=1')[0]).to.equal('@nothere:col-unknown');
        expect(kinds('@body.sku~X')[0]).to.equal('@body.sku:col-hidden');
    });

    it('in the @ list: shown columns first, then those not shown, marked', () => {
        const list = columnSuggestions('@', headings, undefined, undefined, hidden);
        expect(list.map((s: { text: string }) => s.text)).to.deep.equal(['@order_no', '@status', '@body', '@customer']);
        expect(list.map((s: { label: string }) => s.label)).to.deep.equal(['column', 'column', 'column · not shown', 'column · not shown']);
        expect(list.filter((s: { hidden?: boolean }) => s.hidden).length).to.equal(2);
        expect(columnSuggestions('@', headings).map((s: { text: string }) => s.text)).to.deep.equal(['@body', '@customer', '@order_no', '@status'], 'none given: as before');
    });

    it('on the line under the box: "(not shown)"', () => {
        expect(describeSearch('@customer=Kettle', headings, undefined, undefined, hidden)).to.contain('customer (not shown) is, any capitals Kettle');
        expect(describeSearch('@customer==Kettle', headings, undefined, undefined, hidden)).to.contain('customer (not shown) is exactly Kettle');
        expect(describeSearch('@status=open', headings, undefined, undefined, hidden)).to.contain('status is, any capitals open');
    });
});

describe('SearchMatcher: a plain word looks in the columns shown; @@word in every column, the Hub\'s alone (James, 2026-11-21, 2026-11-23)', () => {
    const { describeSearch } = require('../../../webviews/shared/search-matcher.js');
    const columns = [{ id: 'method', name: 'method' }, { id: 'path', name: 'path' }, { id: 'body', name: 'body', hidden: true }];
    const row = { method: 'GET', path: '/inventory', body: '{"note":"very urgent"}' };
    const at = (r: Record<string, string>, id: string) => r[id];
    // (the Hub's lists ask for @@: { deep: true })
    const DEEP = { deep: true };
    const finds = (text: string) => matchesRow(parseSearchExpression(text, undefined, DEEP), row, columns, at);

    it('anywhere but the Hub, @@word is the plain word: never offered, coloured or said, and it looks where a word looks', () => {
        const plain = (text: string) => matchesRow(parseSearchExpression(text), row, columns, at);
        expect(plain('@@urgent')).to.equal(false, 'the hidden body is not reached');
        expect(plain('@@inventory')).to.equal(true, 'a habit from the Hub still finds what is shown');
        expect(plain('-@@inventory')).to.equal(false);
        expect(tokenizeForDisplay('get @@urgent', ['method', 'body'], ['body']).map((s: { kind: string }) => s.kind)).to.not.include('deep');
        expect(describeSearch('@@urgent', ['method', 'body'], undefined, undefined, ['body'])).to.equal('');
        expect(columnSuggestions('@', ['method', 'body'], undefined, undefined, ['body']).map((s: { text: string }) => s.text)).to.not.include('@@');
    });

    it('a plain word skips a column marked hidden; @@ reaches it; a shown column is found either way', () => {
        expect(finds('urgent')).to.equal(false);
        expect(finds('@@urgent')).to.equal(true);
        expect(finds('get @@urgent')).to.equal(true);
        expect(finds('@@get')).to.equal(true);
        expect(finds('get -@@urgent')).to.equal(false);
        expect(finds('get -urgent')).to.equal(true, 'not urgent in what is shown');
        expect(finds('@@"very urgent"')).to.equal(true, 'a phrase, everywhere');
        expect(finds('"very urgent"')).to.equal(false);
        expect(finds('@body~urgent')).to.equal(true, '@name reaches a hidden column');
        expect(finds('nothing, @@urgent')).to.equal(true, 'comma or');
    });

    it('@@ is not a column term, and alone it filters nothing', () => {
        expect(finds('@@')).to.equal(true);
        expect(finds('get @@')).to.equal(true);
        expect(finds('@@urgent @method=GET')).to.equal(true);
        expect(finds('@@urgent @method=POST')).to.equal(false);
    });

    it('coloured as one piece; said under the box; offered first after @ when a column is not shown', () => {
        const kinds = tokenizeForDisplay('get -@@urgent', ['method', 'path', 'body'], ['body'], DEEP).map((s: { text: string; kind: string }) => `${s.text}:${s.kind}`);
        expect(kinds).to.include('@@urgent:deep');
        expect(describeSearch('@@urgent', ['method', 'body'], undefined, undefined, ['body'], DEEP)).to.equal('Reading this as: the row holds urgent (in any column, shown or not)');
        expect(describeSearch('urgent', ['method', 'body'])).to.equal('');
        const list = columnSuggestions('@', ['method', 'body'], undefined, undefined, ['body'], undefined, undefined, true);
        expect(list[0].text).to.equal('@@');
        expect(columnSuggestions('@', ['method', 'body'], undefined, undefined, [], undefined, undefined, true).map((s: { text: string }) => s.text)).to.not.include('@@', 'nothing hidden: not offered');
        expect(columnSuggestions('@@', ['method', 'body'], undefined, undefined, ['body'], undefined, undefined, true)).to.deep.equal([]);
    });
});

// =============================================================
// planSearch: each term tested once per distinct value (Query's engine), the same answers as matchesRow
// =============================================================

describe('planSearch', () => {
    const { planSearch } = require('../../../webviews/shared/search-matcher.js');
    const cols = [{ id: 'm', name: 'method' }, { id: 'q', name: 'qty' }, { id: 'b', name: 'body', hidden: true }, { id: 'g', name: 'grp', type: 'group' }];
    const rows = [
        { m: 'GET', q: 5, b: 'urgent', g: 'x' }, { m: 'POST', q: 42, b: 'draft', g: 'x' }, { m: 'GET', q: null, b: '', g: 'x' },
        { m: 'get-all', q: '007', b: null, g: 'x' }, { m: '', q: 0, b: 'urgent draft', g: 'x' }
    ];
    const read = (row: Record<string, unknown>, id: string) => row[id];
    /** The engine's way: each term's test run once per distinct value, its answer kept. */
    const cached = (text: string) => {
        const plan = planSearch(parseSearchExpression(text, undefined, { deep: true }), cols);
        const asked: string[][] = plan.terms.map(() => []);
        const kept = plan.terms.map(() => new Map<unknown, boolean>());
        const found = rows.map(row => plan.rowMatches((i: number) => plan.terms[i].columns.some((id: string) => {
            const v = (row as Record<string, unknown>)[id];
            if (!kept[i].has(v)) { kept[i].set(v, plan.terms[i].test(v)); asked[i].push(String(v)); }
            return kept[i].get(v);
        })));
        return { plan, found, asked };
    };

    it('gives matchesRow\'s answers, row by row, for words, -, @@, commas, @column and typed terms', () => {
        ['get', '-get', 'get -post', '@@urgent', '-@@draft', 'get, post', '@qty>4', '@qty>4 -@@draft', '@method=get|post @qty<10', '@nope=1', '@nope=1, get', '', 'urgent', '"get all"', 'g?t*', 'null', '@qty=""']
            .forEach(text => {
                const terms = parseSearchExpression(text, undefined, { deep: true });
                expect(cached(text).found, text).to.deep.equal(rows.map(row => matchesRow(terms, row, cols, read)));
            });
    });

    it('says which columns each term looks at: a word the shown ones, @@ every one, @column the ones it names (a group never)', () => {
        const { plan } = cached('get -@@urgent @qty>1 @nope=1');
        expect(plan.terms.map((t: { kind: string; columns: string[] }) => `${t.kind}:${t.columns.join('')}`)).to.deep.equal(['column:q', 'column:', 'word:mq', 'word:mqb']);
    });

    it('tests a value once per term, however many rows hold it', () => {
        const { asked } = cached('@method=get');
        expect(asked[0]).to.deep.equal(['GET', 'POST', 'get-all', '']);
    });

    it('asks only what the answer still needs', () => {
        const plan = planSearch(parseSearchExpression('get post, put'), cols);
        const asked: number[] = [];
        plan.rowMatches((i: number) => { asked.push(i); return false; });
        expect(asked).to.deep.equal([0, 2], 'get missed: post not asked; then put');
        expect(planSearch(parseSearchExpression(''), cols).rowMatches(() => false)).to.equal(true);
    });
});

describe('SearchMatcher: a column\'s values offered after @column= (the Hub\'s tags, Systems, environments)', () => {
    const headings = ['name', 'tag', 'system'];
    const values = (h: string) => (h === 'tag' ? [{ value: 'inventory', count: 12 }, { value: 'puppy school', count: 3 }, { value: 'items', count: 7 }] : []);
    const texts = (typed: string) => columnSuggestions(typed, headings, undefined, undefined, [], values).map((s: { text: string }) => s.text);

    it('after @tag=, every value, the most used first; typed, those holding it, starting ones first', () => {
        expect(texts('@tag=')).to.deep.equal(['inventory', 'items', '"puppy school"', 'blank', 'null', 'missing']);
        expect(texts('@tag=i')).to.deep.equal(['inventory', 'items']);
        expect(texts('@tag=sch')).to.deep.equal(['"puppy school"']);
        expect(texts('@tag=it')).to.deep.equal(['items']);
        expect(columnSuggestions('@tag=', headings, undefined, undefined, [], values)[0].label).to.equal('12');
    });

    it('after a |, the next value, not one already picked; a column with no values offers only the words for what a cell is', () => {
        expect(texts('@tag=inventory|')).to.deep.equal(['items', '"puppy school"', 'blank', 'null', 'missing']);
        // (a column with no values: only the words for what a cell is, #30)
        expect(texts('@system=')).to.deep.equal(['blank', 'null', 'missing']);
    });
});

// James, 2026-11-23: "if a column is removed from table, so should its search filter… a FILTER icon in columns added to search query box"
describe('Search: the columns a search filters, and taking a column\'s terms out', () => {
    const cols = [{ id: 'status', name: 'Status' }, { id: 'bl.sku', name: 'sku' }, { id: 'c1.sku', name: 'sku' }, { id: 'env', name: 'Environment', aliases: ['env'] }, { id: 'lines', name: 'lines' }];
    const status = [{ id: 'status', name: 'Status' }];

    it('finds each column term where it is: its sign, name, operator and value; never @@word, a word in quotes or an @ inside a word', () => {
        const text = 'a -@status=error @@deep "@quoted=x" x@y=1 @"sales order"~open, @sku';
        expect(columnTerms(text).map((t: { start: number; end: number; name: string }) => [text.slice(t.start, t.end), t.name])).to.deep.equal([
            ['-@status=error', 'status'], ['@"sales order"~open', 'sales order'], ['@sku', 'sku']
        ]);
    });

    it('names the columns a search filters: by heading, id, alias, view and key inside', () => {
        expect(columnsIn('404 @status=error', cols)).to.deep.equal(['status']);
        expect(columnsIn('@sku=1', cols)).to.deep.equal(['bl.sku', 'c1.sku']);
        expect(columnsIn('@bl.sku=1 @environment=uat @lines.item=3', cols)).to.deep.equal(['bl.sku', 'env', 'lines']);
        expect(columnsIn('@env=uat', cols)).to.deep.equal(['env']);
        expect(columnsIn('@@status words @nothing=1', cols)).to.deep.equal([]);
        expect(columnsIn('@qty=1', ['qty', 'notes'])).to.deep.equal(['qty']);
    });

    it('takes a gone column\'s terms out and keeps the rest as typed, the comma and spaces tidied', () => {
        expect(withoutColumns('@status=error 404', status)).to.equal('404');
        expect(withoutColumns('404 -@status=error @@foo', status)).to.equal('404 @@foo');
        expect(withoutColumns('a, @status=x, b', status)).to.equal('a, b');
        expect(withoutColumns('@status=x, b', status)).to.equal('b');
        expect(withoutColumns('b, @status="in progress"', status)).to.equal('b');
        expect(withoutColumns('@status @env=prod', status)).to.equal('@env=prod');
        // Not a term of that column: as it was
        expect(withoutColumns('@stat', status)).to.equal('@stat');
        expect(withoutColumns('@@status x@status=y "@status=z"', status)).to.equal('@@status x@status=y "@status=z"');
        expect(withoutColumns('@status=x', [])).to.equal('@status=x');
    });

    it('keeps a term that still names a column shown: @sku with BL\'s sku gone and C1\'s still there', () => {
        const blSku = [{ id: 'bl.sku', name: 'sku' }];
        const c1Sku = [{ id: 'c1.sku', name: 'sku' }];
        expect(withoutColumns('@sku=1 @bl.sku=2', blSku, c1Sku)).to.equal('@sku=1');
        expect(withoutColumns('@sku=1 @bl.sku=2', blSku)).to.equal('');
        expect(withoutColumns('@environment=uat', [{ id: 'env', name: 'Environment', aliases: ['env'] }])).to.equal('');
    });
});

// James, 2026-11-23: "@ search which returns column that is hidden, should ADD the column… stay"
describe('Search: a term finished, and the @ list saying what a search adds', () => {
    it('a term is finished once it has its operator, or a space or a comma after its name', () => {
        expect(columnTerms('@sku @qty=1 @bin, @st').map((t: { name: string; op: string; done: boolean }) => [t.name, t.op, t.done])).to.deep.equal([
            ['sku', '', true], ['qty', '=', true], ['bin', '', true], ['st', '', false]
        ]);
    });

    it('a hidden column a search adds says "adds it"; one only searched says "not shown"', () => {
        const { columnSuggestions: suggest } = require('../../../webviews/shared/search-matcher.js');
        const list = suggest('@', ['sku', 'notes', 'body'], null, null, ['notes', 'body'], null, ['notes']);
        const label = (text: string) => (list.find((s: { text: string }) => s.text === text) || {}).label;
        expect(label('@notes')).to.match(/· adds it$/);
        expect(label('@body')).to.match(/· not shown$/);
        expect(label('@sku')).to.not.match(/adds it|not shown/);
    });
});

// #30 (agreed 2026-11-30): words for what a cell is, after = or != and not in quotes: blank, null, missing.
// "" stays truly blank; blank is the loose one (it also takes cells of hidden characters only, the list ¶ marks).
describe('Words for what a cell is: blank, null, missing (#30)', () => {
    const sm = require('../../../webviews/shared/search-matcher.js');
    const columns = [{ id: 'sku', name: 'sku' }, { id: 'note', name: 'note' }, { id: 'lines', name: 'lines' }];
    // (a key left out of the record, D, is missing; I carries the marker a row puts where a field is not there)
    const rows: Array<Record<string, unknown>> = [
        { sku: 'A', note: 'fragile' },
        { sku: 'B', note: '' },
        { sku: 'C', note: null },
        { sku: 'D' },
        { sku: 'E', note: '   ' },
        { sku: 'F', note: ' \t\r\n' },
        { sku: 'G', note: 'null' },
        { sku: 'H', note: 'blank' },
        { sku: 'I', note: { $dbmnMissing: true } },
        { sku: 'J', note: 0 },
        { sku: 'K', note: false },
        { sku: 'L', note: 'N/A' },
        { sku: 'M', note: '-' },
        { sku: 'N', note: '\u00a0' },
        { sku: 'O', note: '\u200b' },
        { sku: 'P', note: 'TBC' },
        { sku: 'Q', note: '\ufeff' }
    ];
    const found = (search: string, list = rows) => list.filter(r => matchesRow(parseSearchExpression(search), r, columns, extractValue)).map(r => r.sku).join('');

    describe('the spec\'s table: what you want, what you type', () => {
        it('blank, loosely: @note=blank (nothing there, or only hidden characters)', () => {
            expect(found('@note=blank')).to.equal('BCDEFINOQ');
        });
        it('truly blank: @note="" (nothing there: empty, null, or no such key)', () => {
            expect(found('@note=""')).to.equal('BCDI');
        });
        it('looks blank but isn\'t: @note=blank @note!=""', () => {
            expect(found('@note=blank @note!=""')).to.equal('EFNOQ');
        });
        it('has something you can see: @note!=blank', () => {
            expect(found('@note!=blank')).to.equal('AGHJKLMP');
        });
        it('blank, or a named value: @note=blank|TBC', () => {
            expect(found('@note=blank|TBC')).to.equal('BCDEFINOPQ');
        });
    });

    it('"" stays exact: a cell of spaces or hidden characters is not ""', () => {
        expect(found('@note!=""')).to.equal('AEFGHJKLMNOPQ');
    });

    it('blank is not falsy: 0, false, N/A and - are values, found by naming them', () => {
        const blank = found('@note=blank');
        ['J', 'K', 'L', 'M'].forEach(sku => expect(blank).to.not.contain(sku));
        expect(found('@note=0')).to.equal('J');
        expect(found('@note=false')).to.equal('K');
        expect(found('@note=N/A')).to.equal('L');
        expect(found('@note=-')).to.equal('M');
    });

    it('null: the key is there and its value is null (not empty, not missing, not the text null)', () => {
        expect(found('@note=null')).to.equal('C');
        expect(found('@note!=null')).to.equal('ABDEFGHIJKLMNOPQ');
    });

    it('missing: no such key in the record', () => {
        expect(found('@note=missing')).to.equal('DI');
        expect(found('@note!=missing')).to.equal('ABCEFGHJKLMNOPQ');
    });

    it('in quotes a word is the text: @note="null" finds a cell that says null', () => {
        expect(found('@note="null"')).to.equal('G');
        expect(found('@note="blank"')).to.equal('H');
        expect(found('@note="missing"')).to.equal('');
        expect(found('@note!="null"')).to.equal('ABCDEFHIJKLMNOPQ');
    });

    it('any case; only after = and != (after ~ it is the text)', () => {
        expect(found('@note=BLANK')).to.equal(found('@note=blank'));
        expect(found('@note=Null')).to.equal('C');
        expect(found('@note~blank')).to.equal('H');
        expect(found('@note~null')).to.equal('G');
    });

    it('a plain word blank is a word, searched as text', () => {
        expect(found('blank')).to.equal('H');
    });

    describe('nested data: a record without the key counts as blank and as missing', () => {
        const nested: Array<Record<string, unknown>> = [
            { sku: 'A', lines: [{ item: 'X', lot: 'L1' }] },
            { sku: 'B', lines: [{ item: 'Y' }] },
            { sku: 'C', lines: [{ item: 'Z', lot: null }] },
            { sku: 'D', lines: [{ item: 'Q', lot: '  ' }] },
            { sku: 'E', lines: [{ item: 'R', lot: '' }] },
            { sku: 'F', lines: [{ item: 'S', lot: 'L2' }, { item: 'T' }] }
        ];
        it('@lines.lot=blank: no lot, a null lot, an empty one, one of spaces', () => {
            expect(found('@lines.lot=blank', nested)).to.equal('BCDEF');
        });
        it('@lines.lot=missing: a line without the key', () => {
            expect(found('@lines.lot=missing', nested)).to.equal('BF');
        });
        it('@lines.lot=null and @lines.lot="" read the same way', () => {
            expect(found('@lines.lot=null', nested)).to.equal('C');
            expect(found('@lines.lot=""', nested)).to.equal('BCEF');
        });
        it('@lines.lot!=blank: every line has a lot you can see', () => {
            expect(found('@lines.lot!=blank', nested)).to.equal('A');
        });
        it('a value named is still only found where it is', () => {
            expect(found('@lines.lot=L1', nested)).to.equal('A');
            expect(found('@lines.lot!=L1', nested)).to.equal('BCDEF');
            expect(found('@lines.lot~L', nested)).to.equal('AF');
        });
        it('an empty list is blank, not missing (no key named)', () => {
            const empty = [{ sku: 'A', lines: [] }, { sku: 'B', lines: [{ lot: 'L1' }] }];
            expect(found('@lines=blank', empty)).to.equal('A');
            expect(found('@lines=missing', empty)).to.equal('');
        });
    });

    describe('one meaning of blank, for formulas too (isBlank)', () => {
        it('blank: nothing there, or hidden characters only', () => {
            [undefined, null, '', ' ', '\t', '\r\n', '\u00a0', '\u200b', '\ufeff', '\u0007', { $dbmnMissing: true }].forEach(v => expect(sm.isBlank(v), JSON.stringify(v)).to.equal(true));
            [0, false, 'N/A', '-', 'a', ' a ', [], {}].forEach(v => expect(sm.isBlank(v), JSON.stringify(v)).to.equal(false));
        });
        it('truly blank and missing', () => {
            expect([undefined, null, '', ' '].map(sm.isTrulyBlank)).to.deep.equal([true, true, true, false]);
            expect([undefined, null, '', { $dbmnMissing: true }].map(sm.isMissing)).to.deep.equal([true, false, false, true]);
        });
        it('the hidden characters are the ones ¶ marks: dbmn-table reads this list', () => {
            const fs = require('fs');
            const path = require('path');
            const table = fs.readFileSync(path.join(__dirname, '../../../../src/webviews/shared/dbmn-table.js'), 'utf8');
            expect(table).to.contain('SearchMatcher.HIDDEN_CHARACTER');
            expect(table).to.not.match(/const SPECIAL_ONE = \/\[/);
            expect(sm.hiddenCharacterKind(' ')).to.equal('space');
            expect(sm.hiddenCharacterKind('\u200b')).to.equal('code');
        });
    });

    it('"Reading this as" names the meaning used; quoted, the text', () => {
        const says = (search: string) => sm.describeSearch(search, ['sku', 'note'], () => 'text', Date.now());
        expect(says('@note=blank')).to.contain('is blank (nothing you can see)');
        expect(says('@note!=null')).to.contain('is not null (the key is there, its value null)');
        expect(says('@note=missing')).to.contain('missing (no such key)');
        expect(says('@note=blank|TBC')).to.contain('blank (nothing you can see) or TBC');
        expect(says('@note="null"')).to.contain('"null"').and.not.contain('its value null');
        // (a word on a number or date column is still the word, not "not a number")
        expect(sm.describeSearch('@qty=blank', ['qty'], () => 'number', Date.now())).to.not.contain('not a number');
    });

    it('the @ list offers the words after = and !=, with their meanings, after the column\'s own values', () => {
        const offered = (typed: string, values?: Array<{ value: string; count: number }>) =>
            columnSuggestions(typed, ['sku', 'note'], undefined, undefined, [], values ? () => values : undefined).map((o: { text: string }) => o.text);
        expect(offered('@note=')).to.deep.equal(['blank', 'null', 'missing']);
        expect(offered('@note!=b')).to.deep.equal(['blank']);
        expect(offered('@note=m')).to.deep.equal(['missing']);
        expect(offered('@note=bla', [{ value: 'black', count: 2 }])).to.deep.equal(['black', 'blank']);
        expect(offered('@note=blank|')).to.deep.equal(['null', 'missing']);
        expect(offered('@note~b')).to.deep.equal([]);
        expect(offered('@note>b')).to.deep.equal([]);
        expect(offered('@note=blank')).to.deep.equal([]);
    });

    it('a blank search knows when a cell it found only looks empty (¶ comes on)', () => {
        const read = (row: Record<string, unknown>, id: string) => row[id];
        const test = sm.looksBlankTest(parseSearchExpression('@note=blank'), columns);
        expect(rows.filter(r => test(r, read)).map(r => r.sku).join('')).to.equal('EFNOQ');
        expect(sm.looksBlankTest(parseSearchExpression('@note=""'), columns)).to.equal(null);
        expect(sm.looksBlankTest(parseSearchExpression('@note!=blank'), columns)).to.equal(null);
        expect(sm.looksBlankTest(parseSearchExpression('@note="blank"'), columns)).to.equal(null);
        expect(sm.looksBlankTest(parseSearchExpression('blank'), columns)).to.equal(null);
        const nested = sm.looksBlankTest(parseSearchExpression('@lines.lot=blank'), columns);
        expect(nested({ lines: [{ lot: ' ' }] }, read)).to.equal(true);
        expect(nested({ lines: [{ item: 'x' }] }, read)).to.equal(false);
    });
});

// James, 2026-12-17: "st for status, @t for tag" (and @sys, @m): short names for the fields searched most
describe('short field names (@sys @m @st @t)', () => {
    const columns = [{ id: 'method', type: 'string' }, { id: 'status', type: 'string' }, { id: 'tag', type: 'string' }, { id: 'system', type: 'string' }];
    const rows = [
        { method: 'GET', status: 'error', tag: 'inv', system: 'wms' },
        { method: 'POST', status: 'completed', tag: 'items', system: 'erp' }
    ];
    const found = (q: string) => rows.filter((r: Record<string, unknown>) => matchesRow(parseSearchExpression(q), r, columns, extractValue)).map(r => r.method);

    it('search as the field they stand for', () => {
        expect(found('@m=GET')).to.deep.equal(['GET']);
        expect(found('@st=completed')).to.deep.equal(['POST']);
        expect(found('@t=inv')).to.deep.equal(['GET']);
        expect(found('@sys=erp')).to.deep.equal(['POST']);
    });

    it('a column that is really called the short name wins', () => {
        const own = [{ id: 'm', type: 'string' }, { id: 'method', type: 'string' }];
        const row = { m: 'metres', method: 'GET' };
        expect(matchesRow(parseSearchExpression('@m=metres'), row, own, extractValue)).to.equal(true);
        expect(matchesRow(parseSearchExpression('@m=GET'), row, own, extractValue)).to.equal(false);
    });

    it('offer the same values as the full name', () => {
        const values = (h: string) => (h === 'method' ? [{ value: 'GET', count: 3 }, { value: 'POST', count: 1 }] : []);
        const texts = (typed: string) => columnSuggestions(typed, ['method', 'status'], null, null, [], values).map((s: { text: string }) => s.text);
        expect(texts('@m=')).to.deep.equal(texts('@method='));
        expect(texts('@m=').join(' ')).to.contain('GET');
    });

    it('colour as a known field, not an unknown one', () => {
        const kinds = (q: string) => tokenizeForDisplay(q, ['method', 'status']).map((s: { type?: string; kind?: string; className?: string }) => JSON.stringify(s));
        expect(kinds('@st=error').join(' ')).to.not.contain('col-unknown');
        expect(kinds('@zz=error').join(' ')).to.contain('col-unknown');
    });
});

// James, 2026-12-17: "you can just go at m equals and it still types method… it just expands it"
describe('short field names written out (@m= → @method=)', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { expandShortName } = require('../../../webviews/shared/search-matcher');
    const heads = ['method', 'status', 'tag', 'system', 'name'];

    it('writes the field out as the = comes after it, the caret after the =', () => {
        expect(expandShortName('@m=', 3, heads)).to.deep.equal({ text: '@method=', caret: 8 });
        expect(expandShortName('bulk @st!=', 10, heads)).to.deep.equal({ text: 'bulk @status!=', caret: 14 });
        expect(expandShortName('@sys=', 5, ['System'])).to.deep.equal({ text: '@System=', caret: 8 });
    });

    it('leaves everything else as typed', () => {
        expect(expandShortName('@m', 2, heads), 'no operator yet').to.equal(null);
        expect(expandShortName('@method=', 8, heads), 'already full').to.equal(null);
        expect(expandShortName('@t=', 3, ['title']), 'no tag field here').to.equal(null);
        expect(expandShortName('@m=', 3, ['m', 'method']), 'a field really called m').to.equal(null);
        expect(expandShortName('@m=GET', 6, heads), 'not just before the caret').to.equal(null);
    });

    it('offers the full field first while the short name is typed', () => {
        const first = (typed: string) => columnSuggestions(typed, heads)[0];
        expect(first('@m').text).to.equal('@method');
        expect(first('@m').label).to.contain('short for');
        expect(first('@sys').text).to.equal('@system');
        expect(first('@t').text).to.equal('@tag');
        expect(first('@st').text).to.equal('@status');
    });
});

// James, 2026-12-22: "how to filter by a list of values… I have 100k records, and i want to see just the records for a list
// of values… it's got to be like, here's your list"
describe('Search: a list of values, picked or pasted', () => {
    const sm = require('../../../webviews/shared/search-matcher.js');
    const cols = [{ id: 'name', name: 'name' }, { id: 'gtin', name: 'gtin' }, { id: 'note', name: 'note' }];
    const finds = (search: string, rows: Array<Record<string, unknown>>) => {
        const terms = sm.parseSearchExpression(search);
        return rows.filter(r => sm.matchesRow(terms, r, cols, extractValue));
    };

    it('a list may quote its values, for a space or a comma inside one', () => {
        const rows = [{ name: 'Chew Toy' }, { name: 'Dog Bed' }, { name: 'lead' }, { name: 'Chew' }, { name: 'a, b' }];
        expect(finds('@name="Chew Toy"|"Dog Bed"|lead', rows).map(r => r.name)).to.deep.equal(['Chew Toy', 'Dog Bed', 'lead']);
        expect(finds('@name=lead|"a, b"', rows).map(r => r.name)).to.deep.equal(['lead', 'a, b']);
        // (and the rest of the search is still read after it)
        expect(finds('@name="Chew Toy"|lead @note=blank', [{ name: 'lead', note: '' }, { name: 'lead', note: 'x' }]).length).to.equal(1);
    });

    it('a quoted value in a list is its text, never the word for what a cell is', () => {
        const rows = [{ note: 'blank' }, { note: '' }, { note: 'x' }];
        expect(finds('@note="blank"|x', rows).map(r => r.note)).to.deep.equal(['blank', 'x']);
        expect(finds('@note=blank|x', rows).map(r => r.note)).to.deep.equal(['', 'x']);
    });

    it('a long list finds what the values one by one would: = any capitals, == exactly, != none of them', () => {
        const values = Array.from({ length: 40 }, (_, i) => `SKU-${i}`);
        const rows = [{ name: 'SKU-3' }, { name: 'sku-3' }, { name: 'SKU-39' }, { name: 'SKU-40' }, { name: '' }, { name: 'SKU-3 ' }];
        expect(finds(`@name=${values.join('|')}`, rows).map(r => r.name)).to.deep.equal(['SKU-3', 'sku-3', 'SKU-39']);
        expect(finds(`@name==${values.join('|')}`, rows).map(r => r.name)).to.deep.equal(['SKU-3', 'SKU-39']);
        expect(finds(`@name!=${values.join('|')}`, rows).map(r => r.name)).to.deep.equal(['SKU-40', '', 'SKU-3 ']);
        // (words and wildcards in a long list still mean what they say)
        expect(finds(`@name=${values.join('|')}|blank|SKU-4*`, rows).map(r => r.name)).to.deep.equal(['SKU-3', 'sku-3', 'SKU-39', 'SKU-40', '']);
        // (leading zeros count: 007 is not 7)
        expect(finds(`@gtin=${['00012', '7', ...values].join('|')}`, [{ gtin: '00012' }, { gtin: '12' }, { gtin: '007' }]).map(r => r.gtin)).to.deep.equal(['00012']);
    });

    it('500 pasted values against 100,000 rows: looked up, not tried in turn', () => {
        const values = Array.from({ length: 500 }, (_, i) => String(12345600000 + i * 7).padStart(14, '0'));
        const rows = Array.from({ length: 100_000 }, (_, i) => ({ gtin: String(12345600000 + i).padStart(14, '0') }));
        const started = Date.now();
        const found = finds(`@gtin==${values.join('|')}`, rows);
        const took = Date.now() - started;
        expect(found.length).to.equal(500);
        expect(took).to.be.below(1500);
    });

    it('pasted text in any shape: one a line, tabs, commas, semicolons, a mix; else spaces', () => {
        expect(sm.pastedValues('A1\nB2\r\nC3\n\n')).to.deep.equal(['A1', 'B2', 'C3']);
        expect(sm.pastedValues('A1\tB2\tC3')).to.deep.equal(['A1', 'B2', 'C3']);
        expect(sm.pastedValues('A1, B2 ,C3; D4|E5')).to.deep.equal(['A1', 'B2', 'C3', 'D4', 'E5']);
        expect(sm.pastedValues('A1 B2  C3')).to.deep.equal(['A1', 'B2', 'C3']);
        // (a value with a space survives when the lines split them; quotes come off; repeats once)
        expect(sm.pastedValues('Chew Toy\n"Dog Bed"\nChew Toy\n\'lead\'')).to.deep.equal(['Chew Toy', 'Dog Bed', 'lead']);
        expect(sm.pastedValues('00012345600012\n00012345600029')).to.deep.equal(['00012345600012', '00012345600029']);
        expect(sm.pastedValues('  \n ')).to.deep.equal([]);
    });

    it('writes a list as a term\'s value, quoting what must be', () => {
        expect(sm.listValue(['A1', 'Chew Toy', 'a,b', 'null', '1..5', 'x|y'])).to.equal('A1|"Chew Toy"|"a,b"|"null"|"1..5"|"x|y"');
        // (and reads back as the same values)
        const terms = sm.parseSearchExpression(`@name=${sm.listValue(['A1', 'Chew Toy', 'null'])}`);
        expect(terms.clauses[0].columnTerms[0].values).to.deep.equal(['A1', 'Chew Toy', 'null']);
    });

    it('says a long list as how many, and the first few', () => {
        const values = Array.from({ length: 500 }, (_, i) => `G${i}`);
        expect(sm.describeSearch(`@gtin==${values.join('|')}`, ['gtin'])).to.equal('Reading this as: gtin is exactly one of 500 values (G0, G1, G2 and 497 more)');
        expect(sm.describeSearch('@gtin=a|b', ['gtin'])).to.equal('Reading this as: gtin is, any capitals a or b');
    });
});

describe('Search box: picking several values, and "Paste a list…"', () => {
    const sm = require('../../../webviews/shared/search-matcher.js');
    const values = (h: string, rest: string) => {
        seen.push([h, rest]);
        return h === 'status' ? [{ value: 'active', count: 70 }, { value: 'low_stock', count: 15 }, { value: 'in transit', count: 5 }] : [];
    };
    let seen: Array<[string, string]> = [];
    const offer = (typed: string, list = true) => sm.columnSuggestions(typed, ['status', 'gtin', 'when'], null, (h: string) => (h === 'when' ? 'date' : ''), [], values, [], false, { list });

    it('a value picked: the others are offered after it, a | between, none already in the list', () => {
        const after = offer('@status=active');
        expect(after.filter((s: { value?: boolean }) => s.value).map((s: { text: string }) => s.text)).to.deep.equal(['|low_stock', '|"in transit"']);
        expect(after[0].start).to.equal('@status=active'.length);
        expect(offer('@status=active|low_stock').filter((s: { value?: boolean }) => s.value).map((s: { text: string }) => s.text)).to.deep.equal(['|"in transit"']);
        expect(offer('@status="in transit"|').filter((s: { value?: boolean }) => s.value).map((s: { text: string }) => s.text)).to.deep.equal(['active', 'low_stock']);
        // (a value with a space, picked: written in quotes, and the others still offered after it)
        expect(offer('@status="in transit"').filter((s: { value?: boolean }) => s.value).map((s: { text: string }) => s.text)).to.deep.equal(['|active', '|low_stock']);
    });

    it('blank, null and missing offered only when the column has some, with how many (a screen that counted them)', () => {
        const counted = (h: string) => (h === 'status'
            ? [{ value: 'active', count: 70 }, { word: 'blank', count: 3, label: '3' }, { word: 'null', count: 0, label: '0' }, { word: 'missing', count: 0, label: '0' }]
            : [{ value: 'G1', count: 1 }, { word: 'blank', count: 0 }, { word: 'null', count: 0 }, { word: 'missing', count: 0 }]);
        const list = (typed: string) => sm.columnSuggestions(typed, ['status', 'gtin'], null, null, [], counted, [], false, { list: true });
        expect(list('@status=').map((s: { text: string }) => s.text)).to.deep.equal(['active', 'blank', 'Paste a list…']);
        expect(list('@status=').filter((s: { text: string }) => s.text === 'blank')[0].label).to.equal('3 · nothing you can see');
        expect(list('@gtin=').map((s: { text: string }) => s.text)).to.deep.equal(['G1', 'Paste a list…']);
        // (a screen that does not count them, the Hub's: all three, as before)
        expect(offer('@status=').filter((s: { text: string }) => ['blank', 'null', 'missing'].includes(s.text))).to.have.length(3);
    });

    it('"Paste a list…" is not offered over a value being typed (the list would hang over the table for nothing)', () => {
        expect(offer('@gtin=0001').some((s: { action?: string }) => s.action)).to.equal(false);
        expect(offer('@status=act').some((s: { action?: string }) => s.action)).to.equal(false);
        expect(offer('@status=active').some((s: { action?: string }) => s.action)).to.equal(true);
    });

    it('asks for the values among the rows the rest of the search finds, the term being typed left out', () => {
        seen = [];
        offer('error @gtin=1 @status=active|');
        expect(seen).to.deep.equal([['status', 'error @gtin=1']]);
    });

    it('offers "Paste a list…" last after = and ==, holding what is already typed; and "is one of…" with the operators', () => {
        const paste = offer('@gtin=').filter((s: { action?: string }) => s.action === 'list');
        expect(paste).to.have.length(1);
        expect(paste[0]).to.include({ column: 'gtin', op: '=', start: '@gtin='.length });
        expect(offer('@status=active|low_stock').slice(-1)[0]).to.deep.include({ action: 'list', values: ['active', 'low_stock'], start: '@status='.length });
        expect(offer('@gtin~').some((s: { action?: string }) => s.action)).to.equal(false);
        expect(offer('@gtin=', false).some((s: { action?: string }) => s.action)).to.equal(false);
        const ops = offer('@gtin');
        expect(ops.slice(-1)[0]).to.deep.include({ action: 'list', prefix: '=', column: 'gtin' });
        // (not for a date: a list of dates is not asked that way)
        expect(offer('@when').some((s: { action?: string }) => s.action)).to.equal(false);
    });
});
