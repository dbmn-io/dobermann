// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Copy to Share's `// Needs Dobermann 0.5.1 or later` (#30, James 2026-12-04): written only when a placeholder is
 * spelled in a way 0.5.0 can't read, and read back by 0.5.0's own share parser as a comment it skips.
 */
import { expect } from 'chai';
import { readByOldVersions, templateNeedsVersion, shareNeedsLine } from '../../../data-loading/template-version';
import { parseSharedEndpointText } from '../../../webviews/endpoint/shared-endpoint-parser';

describe('template-version: what a shared template needs', () => {
    it('0.5.0 spellings need nothing', () => {
        for (const c of ['qty', 'qty:number', 'sku:string|opt', 'qty:number|>=0', 'code:string|3-10', 'code:string|3-', 'note | ifblank:\'none\'',
            'note|ifblank:\'a | b\'', 'name:string|upper', 'price:number|rnd(2)', 'qty:number|int|>0|asString', 'ship:date|+2d', 'UOM:string|list:uom', 'A8:datetime +4h', 'ENV:org']) {
            expect(readByOldVersions(c), c).to.equal(true);
        }
        expect(templateNeedsVersion('{"a":"{{qty:number|>=0}}","b":"{{ENV:org}}"}')).to.equal(null);
        expect(shareNeedsLine('{"a":"{{qty}}"}')).to.equal('');
    });

    it('the new spellings need 0.5.1', () => {
        for (const c of ['sku:string opt', 'qty:number >0 int', 'code:string 2..10', 'code:string|2..10', 'price:number | round:2', 'ship:date iso +2d', 'FX:total:number | @qty | multiply:@price',
            'uom | list:uom wms', 'id | join:@ \' \' description', 'x:string | upper | sum']) {
            expect(readByOldVersions(c), c).to.equal(false);
        }
        expect(shareNeedsLine('{"a":"{{OPT_STRING:string opt}}"}')).to.equal('// Needs Dobermann 0.5.1 or later');
    });

    it('a lookup with keys needs the version after 0.5.5, whatever else is in the body', () => {
        expect(shareNeedsLine('{"a":"{{x:string opt}}","ship":"{{ship:string | lookup:shipcodes order_type=@orderType ship_code}}"}')).to.equal('// Needs Dobermann 0.5.6 or later');
        expect(templateNeedsVersion('{"a":"{{uom | lookup:uom tms wms}}"}')).to.equal('0.5.1');
    });

    it('a line commented out is not sent, so it needs nothing', () => {
        expect(templateNeedsVersion('{\n  // "a": "{{x:string opt}}",\n  "b": "{{y}}"\n}')).to.equal(null);
    });

    it('James\'s test_Modifiers template needs 0.5.1', () => {
        expect(templateNeedsVersion('{"plainString": "{{PLAIN_STRING:string}}", "optionalString": "{{OPT_STRING:string opt}}"}')).to.equal('0.5.1');
    });

    it('the share parser skips the line, first or one-line (as Teams pastes it), and keeps the endpoint', () => {
        const share = '// Needs Dobermann 0.5.1 or later\n// Name: Adjust\n// Method: POST\n// Path: /adj\n\n{"a":"{{x:string opt}}"}';
        for (const text of [share, share.replace(/\n/g, ' ')]) {
            const p = parseSharedEndpointText(text);
            expect(p && p.name, text).to.equal('Adjust');
            expect(p && p.path).to.equal('/adj');
            expect(p && p.body).to.contain('{{x:string opt}}');
        }
    });
});
