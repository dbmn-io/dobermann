// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A `{{}}` or `{{:type}}` in the path, a query parameter or a header takes its name from where it stands (James,
 * 2026-12-21: "Take the name"): the word before `=`, else the parameter's or header's name, else the path segment
 * before it. Only one with nothing to take a name from is refused, every place said.
 */
import { expect } from 'chai';
import { namelessPlaceholders, unnamedInWords, unnamedPlaceholders, withPlaceholderNames } from '../../../data-loading/nameless-placeholders';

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
