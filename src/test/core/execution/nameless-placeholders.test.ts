// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A `{{}}` or `{{:type}}` in the path, a query parameter or a header takes its name from where it stands (James,
 * 2026-12-21: "Take the name"): the word before `=`, else the parameter's or header's name, else the path segment
 * before it. Only one with nothing to take a name from is refused, every place said.
 */
import { expect } from 'chai';
import { namelessPlaceholders, oneBracePlaces, oneBracesInWords, unnamedInWords, unnamedPlaceholders, withPlaceholderNames } from '../../../data-loading/nameless-placeholders';

describe('a {{}} outside the body takes its name from where it stands', () => {
    it('the word before =, else the parameter\'s or header\'s name, else the path segment before it; type and steps kept', () => {
        const endpoint = {
            path: '/asnId/{{}}/lines/{{:number}}',
            queryParams: { query: 'AsnId={{}}', id: { value: '{{:number}}', enabled: true }, plain: 'x' },
            headers: { 'X-Site': { value: '{{|upper}}', enabled: true } }
        };
        expect(withPlaceholderNames(endpoint)).to.deep.equal({
            path: '/asnId/{{asnId}}/lines/{{lines:number}}',
            queryParams: { query: 'AsnId={{AsnId}}', id: { value: '{{id:number}}', enabled: true }, plain: 'x' },
            headers: { 'X-Site': { value: '{{X-Site|upper}}', enabled: true } }
        });
        expect(namelessPlaceholders(endpoint).map(p => `${p.where} → ${p.name}`)).to.deep.equal([
            'the path → asnId', 'the path → lines', "query parameter 'query' → AsnId", "query parameter 'id' → id", "header 'X-Site' → X-Site"
        ]);
        expect(unnamedPlaceholders(endpoint)).to.deep.equal([]);
    });

    it('one with nothing to take a name from is left as it is and named in the refusal, every place', () => {
        const endpoint = { path: '/{{}}/asns/{{id}}/{{:number}}' };
        expect(withPlaceholderNames(endpoint).path).to.equal('/{{}}/asns/{{id}}/{{:number}}');
        expect(unnamedInWords(unnamedPlaceholders(endpoint)))
            .to.equal('{{}} in the path has no name to take: write one in, like {{AsnId}}; {{:number}} in the path has no name to take: write one in, like {{AsnId}}.');
    });

    it('leaves named, generated and body placeholders, and an endpoint with none, as they are', () => {
        const endpoint = { path: '/x/{{id}}/{{A8:date}}', queryParams: { q: '{{dest:string}}' }, body: '{"a":"{{}}"}' };
        expect(withPlaceholderNames(endpoint)).to.equal(endpoint);
        expect(namelessPlaceholders(endpoint)).to.deep.equal([]);
    });
});

describe('a word in one brace is an error (James, 2026-12-27: "Single brace is an error")', () => {
    it('found in the body, the path, query parameters and headers, each said with where and the fix', () => {
        const endpoint = {
            body: '[{"gtin": "{gtin}", "sku": "{{sku}}"}]',
            path: '/items/{id}/stock',
            queryParams: { site: '{site}', size: { value: '{{size}}', enabled: true }, q: { value: 'gtin={gtin}' } },
            headers: { 'X-Org': { value: '{org}' }, Accept: 'application/json' }
        };
        expect(oneBracePlaces(endpoint).map(p => `${p.pattern} @ ${p.where}`)).to.deep.equal([
            '{gtin} @ the body', '{id} @ the path', "{site} @ query parameter 'site'", "{gtin} @ query parameter 'q'", "{org} @ header 'X-Org'"
        ]);
        expect(oneBracesInWords(oneBracePlaces({ path: '/items/{id}' }))).to.equal('{id} in the path has one brace: write {{id}}.');
        expect(oneBracesInWords(oneBracePlaces({ path: '/{a}', body: '{"b":"{b}"}' }))).to.equal('{b} in the body has one brace: write {{b}}; {a} in the path has one brace: write {{a}}.');
    });

    it('leaves JSON, {{…}}, {{}} and an endpoint with none alone', () => {
        expect(oneBracePlaces({ body: '{"a":{"b":{}},"c":"{{c}}","d":"{{FX:t:number | @c}}","e":"{{}}"}', path: '/x/{{id}}', queryParams: { q: 'AsnId={{}}' }, headers: { h: '{"json":1}' } })).to.deep.equal([]);
        expect(oneBracePlaces({})).to.deep.equal([]);
    });
});
