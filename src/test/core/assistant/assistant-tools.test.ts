// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/** What an AI assistant may and may not do here: the limits are Dobermann's own, whatever it asks for. */
import * as assert from 'assert';
import type { APIEndpointConfig } from '../../../apiConfigManager';
import type { EnvironmentConfig } from '../../../environmentManager';
import { AssistantRefusal, AssistantTools, checkRows, type AssistantPorts } from '../../../services/assistant/assistant-tools';
import { extractBatchTemplateVariables } from '../../../webviews/run-batch/batch-template-variables';

const GROUND = 'https://api.example.test/functions/v1/playground';
const environment = (over: Partial<EnvironmentConfig>) => ({ id: 'e1', name: 'Training', baseUrl: GROUND, systemId: 'dbmn', authMethod: 'dbmn', headers: {}, ...over }) as EnvironmentConfig;
const endpoint = (over: Partial<APIEndpointConfig>) => ({ id: 'p1', name: 'Load', method: 'POST', path: '/inventory', systemId: 'dbmn', headers: {}, queryParams: {}, body: '{"sku":"{{sku}}"}', ...over }) as unknown as APIEndpointConfig;

function made(given: { environments?: EnvironmentConfig[]; endpoints?: APIEndpointConfig[]; run?: Record<string, unknown>; active?: number; ran?: object } = {}) {
    const environments = given.environments ?? [environment({}), environment({ id: 'e2', name: 'UAT', baseUrl: 'https://uat.example.test', systemId: 'orders', authMethod: 'jwt', headers: { 'X-Key': { value: 'SECRET-ENV', enabled: true } } })];
    const endpoints = given.endpoints ?? [endpoint({}), endpoint({ id: 'p2', name: 'Orders', systemId: 'orders', headers: { 'X-Key': { value: 'SECRET-HEADER', enabled: true }, Org: { value: '{{ENV:org}}', enabled: true } } as never })];
    const sent: unknown[] = []; const changed: unknown[] = [];
    const run = { id: 'r1', executionType: 'individual', status: 'completed', environmentId: 'e1', environment: 'Training', endpointId: 'p1', ...given.run };
    const ports = {
        trainingGround: GROUND,
        endpoints: {
            getAllEndpoints: async () => endpoints, getEndpoint: async (id: string) => endpoints.find(e => e.id === id), peekSequence: () => 1,
            addEndpoint: async (c: object) => { changed.push(c); return { id: 'new', ...c }; }, updateEndpoint: async (id: string, c: object) => { changed.push(c); return { ...endpoints.find(e => e.id === id), ...c }; }
        },
        environments: {
            getAllEnvironments: async () => environments, getActiveEnvironment: async () => environments[given.active ?? 0],
            addEnvironment: async (c: object) => { changed.push(c); return { id: 'new', ...c }; }, updateEnvironment: async (_: string, c: object) => { changed.push(c); },
            setActiveEnvironment: async () => { throw new Error('the active environment is the user\'s choice'); }
        },
        systems: { getAllSystems: async () => [{ id: 'dbmn', name: 'dbmn' }, { id: 'orders', name: 'Orders' }], getSystem: async () => undefined, addSystem: async (s: { name: string }) => ({ id: s.name, ...s }) },
        objects: async () => [], lookups: async () => [{ name: 'customers', columns: ['code'], rows: 2 }], queries: () => [],
        views: { load: async () => null, save: async (_: string, v: object) => { changed.push(v); } },
        runs: {
            runInBackground: async (r: object) => { sent.push(r); return given.ran ?? { ok: true, executionId: 'r1' }; },
            executeBulkLoad: async (r: object, hooks?: { onStarted?(id: string): void }) => { sent.push(r); hooks?.onStarted?.('r1'); return { success: true, batchId: 'r1' }; }
        },
        records: { getAllTransactions: async () => [run], getExecution: async (id: string) => (id === 'r1' ? run : null), countBatchMembersByStatus: async () => ({}), getBatchMemberRequestRows: async () => [], getBatchMemberExecutions: async () => [], getBatchMemberFiles: async () => [] },
        control: { pause: async () => undefined, resume: async () => undefined, cancel: async () => undefined, reprocess: async () => undefined },
        rows: async () => ({ columns: [{ id: 'sku', name: 'sku' }], rows: [{ sku: 'ROW-VALUE' }] }), file: async () => JSON.stringify({ data: { sku: 'ROW-VALUE' } }), fetchCsv: async () => 'sku\nA',
        course: { progress: async () => ({}), check: async () => ({ passed: false }), hand: async () => ({}) }, wait: async () => undefined
    } as unknown as AssistantPorts;
    return { tools: new AssistantTools(ports), sent, changed };
}
const refused = (call: Promise<unknown>, words: RegExp) => assert.rejects(call, (e: unknown) => e instanceof AssistantRefusal && words.test(e.message));

describe('An AI assistant\'s tools', () => {
    it('sends to the Training Ground, and to nowhere else', async () => {
        const { tools, sent } = made();
        await tools.do('run_api', { endpoint: 'Load', values: { sku: 'A' } });
        assert.strictEqual(sent.length, 1);
        await refused(tools.do('run_api', { endpoint: 'Load', environment: 'UAT', values: { sku: 'A' } }), /isn't the Training Ground/);
        await refused(tools.do('run_batch', { endpoint: 'Load', environment: 'UAT', csv: 'sku\nA' }), /isn't the Training Ground/);
        assert.strictEqual(sent.length, 1);
    });

    it('look says what each endpoint is for: the user\'s description and tags, a long one cut short', async () => {
        const { tools } = made({ endpoints: [
            endpoint({ name: 'Create PO', description: 'Creates a PO with its lines.\nThe supplier must exist first.', tags: ['purchasing'] } as never),
            endpoint({ id: 'p2', name: 'Long', description: 'x'.repeat(1000) }), endpoint({ id: 'p3', name: 'Bare', description: ' ', tags: [] } as never)] });
        const [po, long, bare] = (await tools.do('look', {}) as { endpoints: Array<{ description?: string; tags?: string[] }> }).endpoints;
        assert.strictEqual(po.description, 'Creates a PO with its lines. The supplier must exist first.');
        assert.deepStrictEqual(po.tags, ['purchasing']);
        assert.strictEqual(long.description, `${'x'.repeat(300)}…`);
        assert.ok(!('description' in bare) && !('tags' in bare));
    });

    it('an environment that only looks like the Training Ground isn\'t it', async () => {
        for (const over of [{ baseUrl: `${GROUND}.evil.test` }, { baseUrl: `${GROUND}/../admin` }, { authMethod: 'jwt' as const }]) {
            const { tools, sent } = made({ environments: [environment(over)] });
            await refused(tools.do('run_api', { endpoint: 'Load', environment: 'Training', values: { sku: 'A' } }), /isn't the Training Ground/);
            await refused(tools.do('run_api', { endpoint: 'Load', values: { sku: 'A' } }), /no Training Ground environment here/);
            assert.deepStrictEqual(sent, []);
        }
    });

    it('can\'t climb out of the Training Ground\'s address, by the path or a value in it', async () => {
        for (const path of ['/../account', '//evil.test/x', '/%2e%2e/account']) {
            const { tools, sent } = made({ endpoints: [endpoint({ path })] });
            await refused(tools.do('run_api', { endpoint: 'Load', values: { sku: 'A' } }), /must start with one \//);
            assert.deepStrictEqual(sent, []);
        }
        const { tools } = made({ endpoints: [endpoint({ path: '/inventory/{{id}}' })] });
        await refused(tools.do('run_api', { endpoint: 'Load', values: { sku: 'A', id: '../../account' } }), /put in the path/);
    });

    it('sends nothing of the user\'s to the Training Ground: another System\'s endpoint, or a lookup table\'s rows', async () => {
        const { tools, sent } = made({ endpoints: [endpoint({ name: 'Orders', systemId: 'orders' }), endpoint({ body: '{"sku":"{{sku | lookup:customers code name}}"}' })] });
        await refused(tools.do('run_api', { endpoint: 'Orders', values: { sku: 'A' } }), /another System/);
        await refused(tools.do('run_batch', { endpoint: 'Load', csv: 'sku\nA' }), /lookup table/);
        assert.deepStrictEqual(sent, []);
    });

    it('reads rows and answers of Training Ground runs only', async () => {
        assert.match(JSON.stringify(await made().tools.do('results', { run: 'r1', tab: 'completed' })), /ROW-VALUE/);
        const { tools } = made({ run: { environmentId: 'e2', environment: 'UAT' } });
        await refused(tools.do('results', { run: 'r1', tab: 'completed' }), /isn't the Training Ground's/);
        await refused(tools.do('request', { run: 'r1' }), /isn't the Training Ground's/);
        await refused(tools.do('run_batch', { endpoint: 'Load', from_run: 'r1' }), /isn't the Training Ground's/);
        await refused(tools.do('puppy_school', { action: 'check', lesson: 4, run: 'r1' }), /isn't the Training Ground's/);
        assert.doesNotMatch(JSON.stringify(await tools.do('run_status', { run: 'r1' })), /ROW-VALUE/);
    });

    it('never gives a header\'s value', async () => {
        const { tools } = made();
        const seen = JSON.stringify([await tools.do('look', {}), await tools.do('get_endpoint', { endpoint: 'Orders' })]);
        assert.doesNotMatch(seen, /SECRET/);
        assert.match(seen, /X-Key/);
        assert.match(seen, /\{\{ENV:org\}\}/);
    });

    it('adds to the user\'s own Systems, and changes nothing there', async () => {
        const { tools, changed } = made();
        await tools.do('save_endpoint', { text: '// Name: New one\n// Method: POST\n// Path: /orders\n\n{"id":"{{id}}"}', system: 'Orders' });
        assert.strictEqual(changed.length, 1);
        await refused(tools.do('save_endpoint', { text: '// Name: Orders\n// Method: POST\n// Path: /orders\n\n{"id":"{{id}}"}', system: 'Orders' }), /only the user can change it/);
        await refused(tools.do('save_environment', { name: 'UAT', base_url: 'https://other.example.test', system: 'Orders' }), /only the user can change it/);
        await refused(tools.do('save_environment', { name: 'Mine', base_url: 'https://other.example.test', system: 'Orders', sign_in: 'dbmn' }), /only for the Training Ground/);
        await refused(tools.do('save_view', { endpoint: 'Orders', name: 'V', rows: 'data', columns: ['data.id'] }), /only on a Training Ground endpoint/);
        assert.strictEqual(changed.length, 1);
    });

    it('leaves the active environment as the user has it', async () => {
        const { tools, sent } = made({ active: 1 });
        await tools.do('save_environment', { name: 'Training', base_url: GROUND, system: 'dbmn', type: 'training', sign_in: 'dbmn' });
        await tools.do('save_environment', { name: 'Course', base_url: GROUND, system: 'dbmn', type: 'training', sign_in: 'dbmn' });
        await tools.do('run_api', { endpoint: 'Load', values: { sku: 'A' } });
        assert.strictEqual((sent[0] as { environmentId: string }).environmentId, 'e1', 'the Training Ground\'s, not the active one');
    });

    it('says why a run failed, on the Training Ground only', async () => {
        const failed = { status: 'error', errorMessage: 'DBMN for VS Code isn\'t open', httpStatus: undefined };
        const { tools } = made({ run: failed, ran: { ok: false, error: 'It got no answer.', executionId: 'r1' } });
        for (const answer of [await tools.do('run_api', { endpoint: 'Load', values: { sku: 'A' } }), await tools.do('run_status', { run: 'r1', wait_seconds: 0 }), await tools.do('request', { run: 'r1' })]) {
            assert.strictEqual((answer as { problem: string }).problem, failed.errorMessage);
        }
        const theirs = made({ run: { ...failed, environmentId: 'e2', environment: 'UAT' } });
        assert.doesNotMatch(JSON.stringify(await theirs.tools.do('run_status', { run: 'r1', wait_seconds: 0 })), /isn't open/);
    });

    it('of two endpoints with one name, runs the one on the environment\'s System, or asks which', async () => {
        const two = [endpoint({ id: 'old', name: 'Get Products', systemId: undefined }), endpoint({ id: 'new', name: 'Get Products' })];
        const { tools, sent } = made({ endpoints: two });
        await tools.do('run_api', { endpoint: 'Get Products', environment: 'Training', values: { sku: 'A' } });
        assert.strictEqual((sent[0] as { endpointId: string }).endpointId, 'new');
        assert.deepStrictEqual((await tools.do('look', {}) as { endpoints: Array<{ id?: string }> }).endpoints.map(e => e.id), ['old', 'new']);
        const same = made({ endpoints: [two[1], { ...two[1], id: 'other' } as APIEndpointConfig] });
        await refused(same.tools.do('run_api', { endpoint: 'Get Products', values: { sku: 'A' } }), /new \(.*other \(/);
        await same.tools.do('run_api', { endpoint: 'other', values: { sku: 'A' } });
        assert.strictEqual((same.sent[0] as { endpointId: string }).endpointId, 'other');
        assert.ok(!('id' in (await made().tools.do('look', {}) as { endpoints: object[] }).endpoints[0]), 'an id only where the name isn\'t enough');
    });

    it('checks every row before sending any', async () => {
        const { tools, sent } = made({ endpoints: [endpoint({ body: '{"sku":"{{sku}}","qty":"{{qty:number >=0}}"}' })] });
        const answer = await tools.do('run_batch', { endpoint: 'Load', csv: 'sku,qty\nA,1\n,2\nC,-5' }) as { sent: boolean; rows_to_fix: number; first: Array<{ row: number; column: string }> };
        assert.strictEqual(answer.sent, false);
        assert.deepStrictEqual(answer.first.map(p => [p.row, p.column]), [[2, 'sku'], [3, 'qty']]);
        assert.deepStrictEqual(sent, []);
        await refused(tools.do('run_batch', { endpoint: 'Load', csv: 'sku\nA' }), /No column for qty/);
    });

    it('a bad template is refused, saying why', async () => {
        const { tools, changed } = made();
        await refused(tools.do('save_endpoint', { text: '// Name: X\n// Method: POST\n// Path: /x\n\n{"id":"{id}"}' }), /Not saved/);
        await refused(tools.do('save_endpoint', { text: '// Name: X\n// Method: POST\n// Path: /x\n\n{"id":"{{id}}"' }), /isn't JSON/);
        assert.deepStrictEqual(changed, []);
    });

    it('checkRows counts every problem and lists the first', () => {
        const variables = extractBatchTemplateVariables(endpoint({ body: '{"qty":"{{qty:number}}"}' }));
        const found = checkRows(variables, Array.from({ length: 50 }, () => ({ qty: 'x' })), name => name);
        assert.strictEqual(found.total, 50);
        assert.ok(found.first.length <= 20);
    });
});
