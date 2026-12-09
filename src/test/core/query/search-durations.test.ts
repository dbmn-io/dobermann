// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The search compares a length of time in the unit typed (James, 2026-12-09: "@Time>3.0" kept rows showing 2.7s;
 * ">2s or >500ms should work"). A cell that holds a duration gives the search its milliseconds with their unit.
 */
import * as assert from 'assert';
import * as searchMatcherScript from '../../../webviews/shared/search-matcher.js';
import { sharedScript } from '../../../utils/shared-script';

interface Matcher {
    parseSearchExpression(text: string): unknown;
    matchesRow(terms: unknown, row: Record<string, unknown>, columns: { id: string; name: string }[], read: (row: Record<string, unknown>, id: string) => unknown): boolean;
    describeSearch(text: string, headings: string[], typesOf: () => string): string;
}
const matcher = sharedScript<Matcher>(searchMatcherScript, 'SearchMatcher');

const TIMES = [450, 2700, 2800, 3003, 3040, 3100, 12000, 90000];
const kept = (search: string): number[] => {
    const terms = matcher.parseSearchExpression(search);
    return TIMES.filter(ms => matcher.matchesRow(terms, { t: `${ms}ms` }, [{ id: 't', name: 'Time' }], (row, id) => row[id]));
};

describe('search: lengths of time', () => {
    it('compares in the unit typed', () => {
        assert.deepStrictEqual(kept('@Time>2s'), [2700, 2800, 3003, 3040, 3100, 12000, 90000]);
        assert.deepStrictEqual(kept('@Time>500ms'), [2700, 2800, 3003, 3040, 3100, 12000, 90000]);
        assert.deepStrictEqual(kept('@Time<500ms'), [450]);
        assert.deepStrictEqual(kept('@Time>1m'), [90000]);
        assert.deepStrictEqual(kept('@Time>=3040ms'), [3040, 3100, 12000, 90000]);
    });
    it('reads a number with no unit as seconds', () => {
        assert.deepStrictEqual(kept('@Time>3.0'), [3003, 3040, 3100, 12000, 90000]);
        assert.deepStrictEqual(kept('@Time<1'), [450]);
    });
    it('= is the cells that show it: seconds to a hundredth', () => {
        assert.deepStrictEqual(kept('@Time=2.7s'), [2700]);
        assert.deepStrictEqual(kept('@Time=3s'), [3003]);
        assert.deepStrictEqual(kept('@Time=450ms'), [450]);
        assert.deepStrictEqual(kept('@Time!=450ms'), [2700, 2800, 3003, 3040, 3100, 12000, 90000]);
        assert.deepStrictEqual(kept('@Time=2.7..3'), [2700, 2800, 3003]);
    });
    it('a value that is not a time matches nothing, and the hint says so', () => {
        assert.deepStrictEqual(kept('@Time>abc'), []);
        assert.ok(matcher.describeSearch('@Time>abc', ['Time'], () => 'duration').includes('abc (not a time: 2s, 500ms)'));
    });
    it('the hint names the unit it compared', () => {
        assert.strictEqual(matcher.describeSearch('@Time>2s', ['Time'], () => 'duration'), 'Reading this as: Time (time taken) more than 2 s');
        assert.strictEqual(matcher.describeSearch('@Time>500ms', ['Time'], () => 'duration'), 'Reading this as: Time (time taken) more than 500 ms');
        assert.strictEqual(matcher.describeSearch('@Time>3', ['Time'], () => 'duration'), 'Reading this as: Time (time taken) more than 3 s (taken as seconds)');
    });
    it('leaves other columns alone: a number is a number, text ending in m is text', () => {
        const rows = [{ v: 5 }, { v: 50 }];
        const terms = matcher.parseSearchExpression('@v>6');
        assert.deepStrictEqual(rows.filter(r => matcher.matchesRow(terms, r, [{ id: 'v', name: 'v' }], (row, id) => row[id])), [{ v: 50 }]);
    });
});
