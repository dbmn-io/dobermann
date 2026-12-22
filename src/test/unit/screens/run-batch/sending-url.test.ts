// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Run Batch's heading (ⓘ's "Sending to") before Review: the address the rows go to, as Review shows it (James,
 * 2026-12-18: Run Batch's Sending to said "Loading…" on Validate).
 */
import { expect } from 'chai';
import { sendingUrl } from '../../../../screens/run-batch/run-batch.controller';

describe('Run Batch: where the rows go (sendingUrl)', () => {
    it('the method, the base URL and the path, one slash between them', () => {
        expect(sendingUrl('https://api.example.test/', {}, 'post', '/orders/api/order')).to.equal('POST https://api.example.test/orders/api/order');
        expect(sendingUrl('https://api.example.test', {}, 'GET', 'orders')).to.equal('GET https://api.example.test/orders');
    });
    it('the environment\'s values filled into the base URL and the path; a name it lacks stays', () => {
        expect(sendingUrl('https://{{host}}.example.test', { host: 'stg', org: '101-TEST' }, 'POST', '/api/{{ENV:org}}/{{ENV:missing}}'))
            .to.equal('POST https://stg.example.test/api/101-TEST/{{ENV:missing}}');
    });
    it('nothing without a base URL', () => {
        expect(sendingUrl('', {}, 'POST', '/x')).to.equal('');
    });
});
