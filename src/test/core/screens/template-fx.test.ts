// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * fx in the endpoint's Request Body (dobermann#30, the agreed mock-up, James 2026-12-02): the variable's chain as the
 * builder opens with it, the builder tried on values typed (no file), and Apply written into the body.
 *   npm run test:core
 */
import * as assert from 'assert';
import { templateFxChain, templateFxFunctions, templateFxView, templateFxWrite } from '../../../screens/endpoint/template-fx';
import type { LookupTable } from '../../../services/lookup-tables/lookup-tables';

const BODY = `[
  {
    "sku": "{{sku}}",
    "uom": "{{uom:string | list:'EA' 'CH' 'BOX'}}",
    "altUom": "{{AltUom:string | list:uom wms}}",
    "qty": "{{qty:number >=0}}"
  }
]`;
const UOM: LookupTable[] = [{ id: 't1', name: 'UOM', columns: [{ id: 'w', name: 'wms' }], rows: [{ w: 'EA' }, { w: 'CS' }], updatedAt: '' }];
const text = (cell: { value?: unknown } | undefined) => (cell?.value as { text?: string } | undefined)?.text;

describe('Template editor: fx on a variable (#30)', () => {
    it('opens with the variable\'s chain; a variable with none opens empty', () => {
        assert.strictEqual(templateFxChain(BODY, 'uom'), "list:'EA' 'CH' 'BOX'");
        assert.strictEqual(templateFxChain(BODY, 'AltUom'), 'list:uom wms');
        assert.strictEqual(templateFxChain(BODY, 'sku'), '');
    });

    it('no file: a list shows the values it holds, after the values typed to try it, each in order with its box', () => {
        const view = templateFxView({ ask: { text: "list:'EA' 'CH' 'BOX'", pos: null }, variable: 'uom', tests: ['PL', 'EA'], variables: ['sku', 'uom', 'AltUom', 'qty'] }, UOM);
        const rows = view.table.rows;
        assert.deepStrictEqual(rows.map(r => text(r.start) ?? text(r.s0r)), ['PL', 'EA', 'CH', 'BOX'], 'the two typed, in order, then CH and BOX');
        assert.deepStrictEqual([rows[0].start.tryAt, rows[1].start.tryAt], [0, 1]);
        assert.strictEqual(rows[0].s0r.notIn, "PL isn't one of 'EA', 'CH', 'BOX'");
        assert.strictEqual(rows[2].s0r.unused, true);
        assert.ok(!view.table.columns.some(c => c.kind === 'count'), 'no Rows column: there is no file');
    });

    it('nothing typed yet: a table\'s list shows its values; @ offers the other variables', () => {
        const view = templateFxView({ ask: { text: 'list:uom wms', pos: null }, variable: 'AltUom', tests: [], variables: ['sku', 'uom', 'AltUom'] }, UOM);
        assert.deepStrictEqual(view.table.rows.map(r => text(r.s0r)), ['EA', 'CS']);
        const at = templateFxView({ ask: { text: '@', pos: 1, focused: true }, variable: 'AltUom', tests: [], variables: ['sku', 'uom', 'AltUom'] }, UOM);
        assert.deepStrictEqual(at.list.items.map(i => i.label), ['sku', 'uom']);
    });

    it('Apply writes the chain into the placeholder, its type and checks kept; empty takes the chain out', () => {
        assert.match(templateFxWrite(BODY, 'sku', 'trim | upper'), /"sku": "\{\{sku \| trim \| upper\}\}"/);
        assert.match(templateFxWrite(BODY, 'uom', "list:'EA' 'CH' 'BOX' 'PL'"), /\{\{uom:string \| list:'EA' 'CH' 'BOX' 'PL'\}\}/);
        assert.match(templateFxWrite(BODY, 'qty', 'round:0'), /\{\{qty:number >=0 \| round:0\}\}/);
        assert.match(templateFxWrite(BODY, 'AltUom', ''), /\{\{AltUom:string\}\}/);
    });
    it("the editor's | list: fx's functions as fx's Tab writes them, list and lookup to pick a table, none that read a file", () => {
        const fns = templateFxFunctions();
        const by = (n: string) => fns.find(f => f.name === n);
        assert.strictEqual(by('replace')!.snippet, "replace:'${1:}' ''");
        assert.strictEqual(by('trim')!.snippet, 'trim');
        assert.deepStrictEqual([by('list')!.snippet, by('list')!.tables], ['list:', true]);
        assert.strictEqual(by('readnum'), undefined);
        assert.ok(!fns.some(f => ['opt', 'null', 'asstring', 'notrim'].includes(f.name)));
    });
});
