// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #470: what Execute sends, said in plain words: N rows as M requests to <environment> with its header values, the
 * URL; on production, the shared guard folded in. It asks only then, or with a warning; how the batch runs is the
 * user's settings (James, 2026-12-24).
 */
import { expect } from 'chai';
import { executeSummary } from '../../../screens/run-batch/execute-summary';
import { executeSettings, productionYes } from '../../../screens/run-batch/execute-choices';
import { clearProductionSuppression, applyProductionChoice } from '../../../services/ui/production-guard.service';

const plan = (over: Record<string, unknown> = {}) => ({
    method: 'POST', urlTemplate: '/items/{{site}}', reps: { applies: true, label: 'Rows per request', value: 5 },
    totals: { rows: 105, requests: 21 },
    requests: [{ url: 'https://api.example.test/items/S1' }],
    ...over
});
const env = (over: Record<string, unknown> = {}) => ({ id: 'e1', name: 'Test', baseUrl: 'https://api.example.test', environmentType: 'development', ...over });

describe('Run Batch: the Execute confirmation (#470)', () => {
    afterEach(() => clearProductionSuppression());

    it('says the rows, the requests and where they go, in one sentence', () => {
        const s = executeSummary({ plan: plan(), environment: env(), headers: [{ name: 'ORG', value: 'DM1' }] });
        expect(s.rows).to.equal(105);
        expect(s.requests).to.equal(21);
        expect(s.rowsPerRequest).to.deep.equal({ label: 'Rows per request', value: 5 });
        expect(s.method).to.equal('POST');
        expect(s.url).to.equal('https://api.example.test/items/{{site}}');
        expect(s.environment).to.deep.equal({ name: 'Test', production: false, headers: [{ name: 'ORG', value: 'DM1' }] });
        expect(s.sentence).to.equal('105 rows as 21 requests to Test (ORG DM1): POST https://api.example.test/items/{{site}}');
        expect(s.guard).to.equal(null);
    });

    it('one row, one request: said in the singular; no Rows per request where it does not apply', () => {
        const s = executeSummary({ plan: plan({ totals: { rows: 1, requests: 1 }, reps: { applies: false, label: '', value: 1 } }), environment: env(), headers: [] });
        expect(s.sentence).to.equal('1 row as 1 request to Test: POST https://api.example.test/items/{{site}}');
        expect(s.rowsPerRequest).to.equal(null);
    });

    it('runs at once: nothing to ask, unless there is a warning to read', () => {
        expect(executeSummary({ plan: plan(), environment: env(), headers: [] }).ask).to.equal(false);
        expect(executeSummary({ plan: plan(), environment: env(), headers: [], warnings: ['pad:2 fits numbers up to 99.'] }).ask).to.equal(true);
    });

    it('production: the shared guard in the same window; while a Warning frequency runs, the line without the choice', () => {
        const prod = env({ id: 'p1', name: 'Prod', environmentType: 'production' });
        const s = executeSummary({ plan: plan(), environment: prod, headers: [] });
        expect(s.environment.production).to.equal(true);
        expect(s.guard).to.include({ environment: 'Prod', ask: true });
        expect(s.ask).to.equal(true);
        applyProductionChoice(prod, 30);
        const next = executeSummary({ plan: plan(), environment: prod, headers: [] });
        expect(next.guard).to.include({ ask: false });
        expect(next.ask, 'said yes for 30 minutes: runs at once').to.equal(false);
    });

    it('no plan yet (Review not drawn): nothing to confirm', () => {
        expect(() => executeSummary({ plan: undefined, environment: env(), headers: [] })).to.throw(/Review/);
    });
});

describe('Run Batch: how it runs is Settings › Execution', () => {
    const settings = (values: Record<string, unknown> = {}) => ({ get: <T,>(_: string, key: string, unset: T): T => (key in values ? values[key] as T : unset) });
    const parallel = env({ parallelProcessing: { enabled: true, maxConcurrency: 8 } });

    it('unset: stop on the first error, one request at a time, whatever the environment allows', () => {
        expect(executeSettings(settings(), parallel)).to.deep.equal({ stopOnFirstError: true, threads: 1 });
        expect(executeSettings(undefined, parallel)).to.deep.equal({ stopOnFirstError: true, threads: 1 });
    });

    it('Stop on first error off, Maximum threads on: every request, as many at once as the environment allows', () => {
        const on = settings({ 'execution.stopOnFirstError': false, 'execution.maximumThreads': true });
        expect(executeSettings(on, parallel)).to.deep.equal({ stopOnFirstError: false, threads: 8 });
        expect(executeSettings(on, env()).threads, 'an environment that does not run in parallel').to.equal(1);
    });
});

describe('Run Batch: the production yes (#470)', () => {
    it('its Warning frequency in minutes; an odd one warns every time; nothing sent is no yes', () => {
        expect(productionYes({ production: { minutes: 15 } })).to.equal(15);
        expect(productionYes({ production: { minutes: 7 } })).to.equal(0);
        expect(productionYes({})).to.equal(undefined);
        expect(productionYes(undefined)).to.equal(undefined);
    });
});
