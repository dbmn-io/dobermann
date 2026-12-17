// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Validate's Tab copies a body of arrays a level at a time (GitHub Issue #146). A column's level is how many arrays
 * hold its placeholder, however deep in objects it sits: James's pick confirmation (2026-12-18) keeps the order's
 * fields in nested[].parameters and the lines' in nested[].nested[].parameters, and the levels were found only for
 * values straight in an array's item, so none were, and Tab copied nothing.
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';

type Levels = { l1Fields: number[]; l2Fields: number[]; l3Fields: number[]; l4Fields: number[] } | null;
interface Grid {
    extractTemplateVariablesFromEndpoint(endpoint: unknown): { name: string }[];
    analyzeGridNestingLevels(endpoint: unknown, variables: unknown[]): Levels;
}

function levelsOf(body: string): { names: string[]; levels: Levels } {
    const dom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
    const w = dom.window as unknown as Window & { DTDataEntryGrid: Grid; eval(code: string): unknown };
    const src = path.join(__dirname, '../../../../../src/webviews/shared');
    for (const f of ['template-rules.js', 'dt-data-entry-grid.js']) {
        const at = path.join(src, f);
        if (fs.existsSync(at)) w.eval(fs.readFileSync(at, 'utf8'));
    }
    const grid = w.DTDataEntryGrid;
    const endpoint = { body };
    const variables = grid.extractTemplateVariablesFromEndpoint(endpoint);
    return { names: variables.map(v => v.name), levels: grid.analyzeGridNestingLevels(endpoint, variables) };
}

describe('Validate grid: the levels of a body of arrays', () => {
    it('fields one step down in objects: the order in nested[].parameters is level 2, the lines in nested[].nested[] level 3', () => {
        const body = `{
  "message_type": "pick_confirmation",
  "nested": [
    {
      "parameters": { "pick_order_id": "{{oLPNId:string}}", "pick_tu_id": "{{crossreferenceLPNId:string}}", "message_id": "DBMN {{A8:sequence | pad:10}}" }, //"[x]"
      "nested": [ { "parameters": { "host_line_id": "{{OrderLineId:string}}", "reason": "{{reason:string | list:'FULL' '[SHORT]' | if:@a=@b 'OK'}}" } } ]
    }
  ]
}`;
        const { names, levels } = levelsOf(body);
        expect(names).to.deep.equal(['oLPNId', 'crossreferenceLPNId', 'OrderLineId', 'reason']);
        expect(levels).to.deep.equal({ l1Fields: [], l2Fields: [0, 1], l3Fields: [2, 3], l4Fields: [] });
    });

    it('as before: fields straight in an array item; a root field is level 1', () => {
        const { levels } = levelsOf(JSON.stringify({ orderId: '{{orderId}}', customer: '{{customer}}', lines: [{ sku: '{{sku}}', qty: '{{qty:number}}' }] }));
        expect(levels).to.deep.equal({ l1Fields: [0, 1], l2Fields: [2, 3], l3Fields: [], l4Fields: [] });
    });

    it('no arrays: no levels', () => {
        expect(levelsOf(JSON.stringify({ a: '{{a}}', b: { c: '{{c}}' } })).levels).to.equal(null);
    });
});
