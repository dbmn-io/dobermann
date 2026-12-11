// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A Postman pre-request script's values, carried into the template as Argot (dbmn-platform#482): the body kept its
 * `{{ItemId}}` and lost the value the script gave it. Nothing is run: two shapes of line are read.
 */
import { expect } from 'chai';
import { readScript, applyScriptValues, dateToArgot } from '../../../../services/postman-import/postman-script-values';
import { PostmanCollectionParser } from '../../../../services/postman-import/postman-collection-parser';
import { extractVariablesFromJsonTemplate } from '../../../../data-loading/json-template-parser';

const SCRIPT = [
    "var moment = require('moment');",
    'var newDate = false;',
    'if (moment().startOf("day").format("YYYY-MM-DDTHH:mm:ss.S") != (pm.environment.get(\'currentdate\'))) {',
    '    newDate = true;',
    '}',
    'pm.environment.set(\'today\', moment().startOf("day").format(("DDMMYY")));',
    'pm.environment.set(\'currentdate\', moment().startOf("day").format(("YYYY-MM-DDTHH:mm:ss.S")));',
    'pm.environment.set(\'day+1\', moment().add(1, "days").startOf("day").format(("YYYY-MM-DDTHH:mm:ss.S")));',
    'pm.environment.set(\'nextweek\', moment().add(7, "days").startOf("day").format(("YYYY-MM-DDTHH:mm:ss.S")));',
    'pm.variables.set("OrderType", "STD")',
    'pm.variables.set("ItemQty", 2);',
    '//pm.variables.set("Facility","1111")',
    'pm.variables.set("Facility","001")',
    'pm.variables.set("ShipmentId", "{{OrderId}}")',
    'pm.variables.set("Note", "it\'s late")'
];

describe('Postman script values', () => {
    it('reads the values set as text or a number, and the dates made from today; skips the rest', () => {
        const values = readScript(SCRIPT);
        expect(values.literals).to.deep.equal({ OrderType: 'STD', ItemQty: '2', Facility: '001', ShipmentId: '{{OrderId}}', Note: "it's late" });
        expect(Object.keys(values.dates)).to.deep.equal(['today', 'currentdate', 'day+1', 'nextweek']);
        expect(values.dates['day+1']).to.deep.equal({ shift: '+1d', format: 'YYYY-MM-DDTHH:mm:ss.S', startOfDay: true });
    });

    it('writes a date as Argot: a generated date, shifted, midnight written as it is', () => {
        expect(dateToArgot({ shift: '', format: 'DDMMYY', startOfDay: true })).to.equal('{{A8:date DDMMYY}}');
        expect(dateToArgot({ shift: '+1d', format: 'YYYY-MM-DDTHH:mm:ss.S', startOfDay: true })).to.equal('{{A8:date YYYY-MM-DD +1d}}T00:00:00.0');
        expect(dateToArgot({ shift: '-2w', format: 'DD/MM/YYYY HH:mm', startOfDay: true })).to.equal('{{A8:date DD/MM/YYYY -2w}} 00:00');
        expect(dateToArgot({ shift: '', format: 'YYYY-MM-DD HH:mm:ss', startOfDay: false })).to.equal("{{A8:datetime 'YYYY-MM-DD HH:mm:ss'}}");
        // a month's name, or tenths of a second on a time that is not midnight: not Argot's to write
        expect(dateToArgot({ shift: '', format: 'D MMMM YYYY', startOfDay: false })).to.equal(null);
        expect(dateToArgot({ shift: '', format: 'HH:mm:ss.S', startOfDay: false })).to.equal(null);
    });

    it('fills a body: a default for a value, a generated date for a date, and a name Argot can read', () => {
        const body = JSON.stringify({
            type: '{{OrderType}}', qty: '{{ItemQty}}', placed: '{{currentdate}}', due: '{{day+1}}', ref: 'SO-{{today}}-1',
            org: '{{org}}', after: '{{day+2}}', ship: '{{ShipmentId}}', note: '{{Note}}', own: '{{Code:string 2..10}}'
        });
        const applied = applyScriptValues(body, readScript(SCRIPT));
        expect(JSON.parse(applied.text)).to.deep.equal({
            type: "{{OrderType | if:blank 'STD'}}", qty: "{{ItemQty | if:blank '2'}}",
            placed: '{{A8:date YYYY-MM-DD}}T00:00:00.0', due: '{{A8:date YYYY-MM-DD +1d}}T00:00:00.0', ref: 'SO-{{A8:date DDMMYY}}-1',
            // not set by the script: as it was. A name with a + and no value: renamed. A value Argot can't hold as a default: as it was
            org: '{{org}}', after: '{{day_plus_2}}', ship: '{{ShipmentId}}', note: '{{Note}}', own: '{{Code:string 2..10}}'
        });
        expect(applied.filled).to.have.members(['OrderType', 'ItemQty', 'currentdate', 'day+1', 'today']);
        expect(applied.renamed).to.deep.equal([['day+2', 'day_plus_2']]);
    });

    it('what it writes is a template the app reads: every variable found, none in error', () => {
        const body = JSON.stringify({ type: '{{OrderType}}', due: '{{day+1}}', ref: '{{today}}', after: '{{day+2}}', at: '{{now}}' });
        const values = readScript([...SCRIPT, 'pm.variables.set("now", moment().format("YYYY-MM-DD HH:mm:ss"))']);
        const read = extractVariablesFromJsonTemplate(applyScriptValues(body, values).text);
        expect(read.errors).to.deep.equal([]);
        expect(read.variables.map(v => v.resolvedName)).to.have.members(
            ['OrderType', 'A8:date:YYYY-MM-DD|+1d', 'A8:date:DDMMYY', 'day_plus_2', 'A8:datetime:YYYY-MM-DD HH:mm:ss']);
    });

    it('a collection: the folder\'s script reaches its requests, a request\'s own wins, and the row says what was filled', () => {
        const event = (lines: string[]) => [{ listen: 'prerequest', script: { exec: lines } }];
        const request = (body: object) => ({ method: 'POST', url: { raw: '{{url}}/orders', path: ['orders'] }, body: { mode: 'raw', raw: JSON.stringify(body) } });
        const collection = {
            info: { name: 'Orders', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
            item: [{
                name: 'Outbound', event: event(['pm.variables.set("OrderType", "STD")', 'pm.environment.set("today", moment().format("DDMMYY"))']),
                item: [
                    { name: 'Standard order', request: request({ type: '{{OrderType}}', ref: '{{today}}' }) },
                    { name: 'Express order', event: event(['pm.variables.set("OrderType", "EXP")']), request: request({ type: '{{OrderType}}' }) }
                ]
            }]
        };
        const parser = new PostmanCollectionParser();
        const result = parser.parse(JSON.stringify(collection), { includeHeaders: false });
        const [standard, express] = result.importPackage.endpoints.endpoints;
        expect(JSON.parse(standard.body!)).to.deep.equal({ type: "{{OrderType | if:blank 'STD'}}", ref: '{{A8:date DDMMYY}}' });
        expect(JSON.parse(express.body!)).to.deep.equal({ type: "{{OrderType | if:blank 'EXP'}}" });
        expect(result.lostByEndpointId[standard.id].scriptFilled).to.have.members(['OrderType', 'today']);

        const asWritten = parser.parse(JSON.stringify(collection), { includeHeaders: false, scriptValues: false });
        expect(JSON.parse(asWritten.importPackage.endpoints.endpoints[0].body!)).to.deep.equal({ type: '{{OrderType}}', ref: '{{today}}' });
    });
});
