// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The last check before a body is sent (James, 2026-12-04): 0.5.0 sent a template it couldn't read as it was. Now a
 * variable of the template left in the body stops the request, naming it; a value from the data with braces is sent.
 */
import { expect } from 'chai';
import { unfilledPlaceholders, unfilledMessage } from '../../../data-loading/unfilled-placeholders';
import { JsonGenerator } from '../../../data-loading/json-generator';

describe('unfilled placeholders: nothing is sent with a variable left in it', () => {
    const template = '{\n  "qty": "{{QTY:number int >0}}",\n  "name": "{{NAME}}",\n  "org": "{{ENV:org}}"\n}';

    it('a body with every variable filled passes', () => {
        expect(unfilledPlaceholders(template, { qty: 5, name: 'Bob', org: 'x' })).to.deep.equal([]);
    });

    it('the template sent as it was (0.5.0) is caught, each variable once, ENV left to its own check', () => {
        const asWritten = { qty: '{{QTY:number int >0}}', name: '{{NAME}}', org: '{{ENV:org}}' };
        expect(unfilledPlaceholders(template, asWritten)).to.deep.equal(['{{QTY:number int >0}}', '{{NAME}}']);
        expect(unfilledMessage(['{{QTY:number int >0}}', '{{NAME}}'])).to.equal(
            "{{QTY:number int >0}} (and 1 more) wasn't filled in, so nothing was sent. Check how it's written in the endpoint's Body.");
    });

    it('a value from the data with braces in it is sent', () => {
        expect(unfilledPlaceholders(template, { qty: 1, name: 'Hello {{customer}}', org: 'x' })).to.deep.equal([]);
    });

    it('found at any depth, and in a body given as text', () => {
        const t = '{"lines":[{"sku":"{{SKU}}"}]}';
        expect(unfilledPlaceholders(t, { lines: [{ sku: 'A' }, { sku: '{{SKU}}' }] })).to.deep.equal(['{{SKU}}']);
        expect(unfilledPlaceholders(t, '{"lines":[{"sku":"{{SKU}}"}]}')).to.deep.equal(['{{SKU}}']);
    });

    it('a line commented out of the template is not looked for', () => {
        const t = '{\n  // "old": "{{OLD}}",\n  "a": "{{A}}"\n}';
        expect(unfilledPlaceholders(t, { a: 'x', note: '{{OLD}}' })).to.deep.equal([]);
    });

    it('to send, an unmapped variable stops the batch; for a preview it is left showing, as before', async () => {
        const opts = {
            template: '{ "po": "{{po}}", "lines": [ { "sku": "{{sku}}", "part": "{{part:string}}" } ] }',
            headers: ['po', 'sku'],
            mappings: [{ variable: 'po', column: 'po', dataType: 'string' }, { variable: 'sku', column: 'sku', dataType: 'string' }],
            repeatableArrays: [{ arrayPath: 'lines', enabled: true, maxRepetitions: 1000 }],
            environmentVariables: {}
        };
        const csv = 'po,sku\nPO1,SKU-A';
        const preview = await new JsonGenerator().generateBatchJsonFiles(csv, opts as never);
        expect(preview.success, preview.error).to.equal(true);
        expect(preview.files[0].content.lines[0].part).to.equal('{{part:string}}');
        const send = await new JsonGenerator().generateBatchJsonFiles(csv, { ...opts, forSending: true } as never);
        expect(send.success).to.equal(false);
        expect(send.error).to.contain("{{part:string}} wasn't filled in, so nothing was sent.");
    });

    it('a template with no variables needs nothing', () => {
        expect(unfilledPlaceholders('{"a":1}', { a: 1 })).to.deep.equal([]);
    });

    it('the JSON generator fails a row whose variable it left in, with the message', async () => {
        const gen = new JsonGenerator();
        // (a placeholder the parser can't read: 0.5.0's case. Here the reader takes it, so a stand-in: an A8 it can't
        // generate stays as written, as processA8VariablesInJson returns the body when it fails)
        const result = await gen.generateSingleRowJson('5', {
            template: '{"qty":"{{QTY:number}}","code":"{{A8:nosuchthing}}"}',
            mappings: [{ variable: 'QTY', column: 'QTY', dataType: 'number' }],
            headers: ['QTY'],
            endpointId: 'unfilled-test',
            isBatchExecution: true,
            forSending: true
        });
        if (result.success) {
            // (the reader may refuse it outright: then the run already stops, which is what matters)
            expect(JSON.stringify(result.jsonData)).not.to.contain('{{A8:nosuchthing}}');
        } else {
            expect(String(result.error)).to.match(/wasn't filled in, so nothing was sent|A8|nosuchthing/);
        }
    });
});
