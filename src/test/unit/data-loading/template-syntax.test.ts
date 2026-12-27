// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A template's syntax is enforced (dobermann#30, James 2026-12-01: "syntax MUST be enforced in the template"): a function
 * written without its colon (`list 'EA' 'CH' 'BOX'`) is a syntax error, never put aside as a format; the editor marks
 * exactly that part, and Run API and Run Batch refuse the template while it has one.
 */
import { expect } from 'chai';
import { extractModifiersFromFormat } from '../../../data-loading/modifier-parser';
import { templateMistakes, mistakesInWords } from '../../../data-loading/template-notes';
import { ParameterCollectionService } from '../../../services/parameter/parameter-collection.service';

const BODY = `[{
    "quantityOnHand": "{{quantityOnHand:number >=0}}",
    "uom": "{{uom:string | list 'EA' 'CH' 'BOX'}}",
    "altUom": "{{AltUom:string | list:uom wms}}"
}]`;

describe('Template syntax is enforced (#30)', () => {
    it('a function without its colon is a syntax error, with the part as written', () => {
        const m = extractModifiersFromFormat("list 'EA' 'CH' 'BOX'", 'string').modifiers as { errors: string[]; syntaxParts?: string[] };
        expect(m.errors[0]).to.equal("Syntax error: list needs a colon before its values: list:'EA' 'CH' 'BOX'");
        expect(m.syntaxParts).to.deep.equal(["list 'EA' 'CH' 'BOX'"]);
        expect(extractModifiersFromFormat("replace 'kg' ''", 'string').modifiers.errors[0]).to.match(/^Syntax error: replace needs a colon/);
        expect(extractModifiersFromFormat('lookup uom tms wms', 'string').modifiers.errors[0]).to.match(/^Syntax error: lookup needs a colon/);
    });

    it('the agreed spellings, and a date\'s format, are not mistakes', () => {
        for (const chain of ["list:'EA' 'CH' 'BOX'", 'list:uom wms', 'lookup:uom tms wms', "replace:'kg' '' | trim", 'opt']) {
            expect(extractModifiersFromFormat(chain, 'string').modifiers.errors, chain).to.deep.equal([]);
        }
        expect(extractModifiersFromFormat('dd MMM yyyy', 'date').modifiers.errors).to.deep.equal([]);
        expect(extractModifiersFromFormat('iso|+2d', 'date').modifiers.errors).to.deep.equal([]);
    });

    it('on a type with no format, what is not a function, rule or flag is a syntax error', () => {
        expect(extractModifiersFromFormat('dd MMM', 'string').modifiers.errors[0]).to.equal('Syntax error: dd MMM is not a function, a rule or a flag');
    });

    it('the template\'s mistakes, said in one line for a refusal', () => {
        const mistakes = templateMistakes(BODY);
        expect(mistakes.map(m => m.content)).to.deep.equal(["uom:string | list 'EA' 'CH' 'BOX'"]);
        expect(mistakesInWords(mistakes)).to.equal("{{uom:string | list 'EA' 'CH' 'BOX'}}: Syntax error: list needs a colon before its values: list:'EA' 'CH' 'BOX'");
    });

    it('brackets that do not pair up are a mistake: a body saved before, or imported, does not run', () => {
        expect(mistakesInWords(templateMistakes('{"a": "{{x:string}"}'))).to.equal('{{x:string}: A } is missing: a variable ends with }}');
        expect(templateMistakes('{"a": "{{x}}", "b": {"c": {{n:number}}}}\n/orders/{{id}}\n{"X-Site":{"value":"{{site}}"}}\n{"q":"AsnId={{}}"}')).to.deep.equal([]);
    });

    it('a word in one brace is a mistake, in the body, the path or a query parameter: it would be sent as text (James, 2026-12-27)', () => {
        expect(mistakesInWords(templateMistakes('{"gtin": "{gtin}"}'))).to.equal('{gtin}: One brace: a variable is written {{gtin}}');
        expect(templateMistakes('{"a": "{{a}}"}\n/items/{id}\n\n{"q":{"value":"{gtin}"}}').map(m => m.content)).to.deep.equal(['{id}', '{gtin}']);
    });

    it('Run API refuses a template with a mistake, before asking for any value', async () => {
        const logger = { debug() { /* */ }, info() { /* */ }, warn() { /* */ }, error() { /* */ } };
        let asked = false;
        const service = new ParameterCollectionService(logger as never, () => ({ showModal: async () => { asked = true; return { actionId: 'run', fields: {} }; } }) as never);
        const result = await service.collectParametersWithPreResolved(BODY, 'Inventory', {});
        expect(asked, 'no dialog').to.equal(false);
        expect(result.cancelled).to.equal(false);
        expect(result.error).to.match(/^The template has a mistake\. Fix it in the endpoint's Body first\. \{\{uom:string \| list 'EA'/);
    });
});
