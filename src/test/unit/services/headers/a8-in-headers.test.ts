// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * `{{A8:date}}` and `{{A8:datetime}}` in a header are filled as in a body (James, 2026-12-10: a header
 * `sentDate: {{A8:datetime}}` was sent as typed, `{{A8:datetime}}`; `{{ENV:Org}}` beside it was filled).
 * The run gave the header step no system values (run-orchestrator.ts, prepareEndpointHeaders).
 */
import { expect } from 'chai';
import { ExecutionHeaderPreparationService } from '../../../../services/headers/execution-header-preparation.service';
import { headerSystemValues } from '../../../../services/execution/run-orchestrator';
import type { APIEndpointConfig } from '../../../../apiConfigManager';
import type { EnvironmentConfig } from '../../../../environmentManager';

describe('A8 dates and times in a run\'s headers', () => {
    const endpoint = {
        id: 'e', name: 'Reset', method: 'POST', path: '/reset',
        headers: { sentDate: '{{A8:datetime}}', day: '{{A8:date:YYYY-MM-DD}}', later: '{{A8:datetime|+2d}}', seq: '{{A8:sequence}}', org: '{{ENV:Org}}' }
    } as unknown as APIEndpointConfig;
    const environment = {
        id: 'env', name: 'Local', baseUrl: 'http://127.0.0.1',
        headers: { stamp: { value: 'at {{A8:datetime}}', enabled: true } },
        variables: { Org: 'vic' }
    } as unknown as EnvironmentConfig;

    it('fills them in the endpoint\'s and the environment\'s headers, formats and date maths as in a body', async () => {
        const before = Date.now();
        const prepared = await new ExecutionHeaderPreparationService().prepareHeadersWithVariables(endpoint, environment, { Org: 'vic' }, await headerSystemValues(endpoint, environment));
        const h = prepared.headers as Record<string, string>;
        expect(h.sentDate).to.match(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
        expect(Math.abs(Date.parse(`${h.sentDate}Z`) - before)).to.be.lessThan(5_000);
        expect(h.day).to.match(/^\d{4}-\d{2}-\d{2}$/);
        const ahead = Date.parse(`${h.later}Z`) - Date.parse(`${h.sentDate}Z`);
        expect(Math.round(ahead / 3_600_000)).to.equal(48);
        expect(h.stamp).to.equal(`at ${h.sentDate}`);
        expect(h.org).to.equal('vic');
    });

    it('leaves a sequence as typed (it counts per request; a run\'s headers are filled once)', async () => {
        const values = await headerSystemValues(endpoint, environment);
        expect(Object.keys(values).sort()).to.deep.equal(['date:yyyy-mm-dd', 'datetime', 'datetime|+2d']);
    });
});
