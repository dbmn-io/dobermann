// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Run Batch's host logic, as both hosts run it (#343), with the real catalogue in memory.
 *
 * GitHub Issue #396: a batch that does not start must say so. The start answered
 * { success: false } and this controller never read it, so the tab sat on "Preparing batch
 * execution…" for ever with nothing on screen. These drive the real Execute message through
 * the real controller.
 */
import { expect } from 'chai';
import { APIEndpointManager } from '../../../apiEndpointManager';
import { EnvironmentManager } from '../../../environmentManager';
import { RunCancelledError } from '../../../errors/run-cancelled-error';
import { memoryStoreContext } from '../../../platform/memory/memory-store-context';
import { RunBatchController } from '../../../screens/run-batch/run-batch.controller';
import { createDefaultDataLoadingConfig } from '../../../data-loading/zod-schemas';
import { clearProductionSuppression } from '../../../services/ui/production-guard.service';
import type { RunBatchPorts } from '../../../screens/run-batch/run-batch.ports';
import { ScreenSession } from '../../../screens/screen-session';
import { BulkLoadResult, bulkLoadFailure } from '../../../webviews/run-batch/bulk-load-result';
import { FormatConverterService } from '../../../services/format-converter/format-converter.service';
import * as XLSX from 'xlsx';
import { memoryRunValues } from '../fixtures/memory-store';

type Message = Record<string, unknown>;
const settle = () => new Promise(resolve => setTimeout(resolve, 20));

async function runBatch(answer: BulkLoadResult | (() => Promise<BulkLoadResult>), overrides: Partial<RunBatchPorts> = {}) {
    const context = memoryStoreContext();
    const endpoints = new APIEndpointManager(context);
    const endpoint = await endpoints.addEndpoint({ name: 'Bulk Inventory Upload', method: 'POST', path: '/inventory', body: '{"gtin":"{{gtin}}"}' });
    const posted: Message[] = [];
    const events: string[] = [];
    const session = new ScreenSession({ post: m => posted.push(m) }, { openExternal: url => events.push(`open ${url}`) });
    const ports = {
        endpoints,
        environments: new EnvironmentManager(context),      // no active environment: no production confirm
        resolvePolicy: async () => ({ managed: false }),
        toast: { info: (m: string) => events.push(`info ${m}`), warn: (m: string) => events.push(`toast ${m}`), error: (m: string) => events.push(`error ${m}`) },
        executeBulkLoad: async () => (typeof answer === 'function' ? answer() : answer),
        host: { close: () => events.push('tab closed'), openConsole: async () => undefined },
        ...overrides
    } as unknown as RunBatchPorts;
    const controller = new RunBatchController(session, ports, { context: 'runBatch', endpointId: endpoint.id, endpointName: endpoint.name, endpoint } as never);
    await controller.handleMessage({ type: 'executeBulkLoadCommand', endpointId: endpoint.id, jsonData: [{ gtin: '0614' }], mappings: [{ variable: 'gtin', column: 'gtin' }] } as never);
    await settle();
    const of = (type: string) => posted.filter(m => m.type === type);
    return { controller, posted, events, of };
}

describe('RunBatchController — a batch that does not start says why (#396)', () => {
    it('the user stopped at a sign-in prompt: Execute comes back, and that is not an error', async () => {
        const h = await runBatch(bulkLoadFailure(new RunCancelledError('Sign-in was not completed')));
        expect(h.of('resetExecuteButton')).to.have.length(1);
        expect(h.of('bulkLoadCommandExecuted')).to.deep.equal([]);
        expect(h.events).to.deep.equal([]);
    });

    it('any other failure: its reason on the page, nothing else, and the tab is not closed', async () => {
        const h = await runBatch(bulkLoadFailure(new Error('Endpoint not found: ep-9')));
        expect(h.of('bulkLoadCommandExecuted')).to.deep.equal([{ type: 'bulkLoadCommandExecuted', error: 'Endpoint not found: ep-9' }]);
        await new Promise(resolve => setTimeout(resolve, 2100));    // the success path closes the tab after 2s
        expect(h.events).to.deep.equal([]);
    });

    it('the start could not even be called: still said, never silent', async () => {
        const h = await runBatch(async () => { throw new Error('the run service is gone'); });
        expect(h.of('bulkLoadCommandExecuted')).to.deep.equal([{ type: 'bulkLoadCommandExecuted', error: 'the run service is gone' }]);
    });

    it('a batch that started: no error, and the tab closes once it has run', async () => {
        const h = await runBatch({ success: true, message: 'Bulk execution started successfully' });
        expect(h.of('bulkLoadCommandExecuted')).to.deep.equal([]);
        expect(h.of('resetExecuteButton')).to.deep.equal([]);
        await new Promise(resolve => setTimeout(resolve, 2100));
        expect(h.events).to.deep.equal(['tab closed']);
    });
});

describe('RunBatchController — Review is told whether the environment is production', () => {
    const LOCAL_PLAYGROUND = 'http://127.0.0.1:54321/functions/v1/playground';
    async function environmentData(environmentType: string) {
        const context = memoryStoreContext();
        const endpoints = new APIEndpointManager(context);
        const endpoint = await endpoints.addEndpoint({ name: 'Stock', method: 'POST', path: '/stock', body: '{"s":"{{s}}"}' });
        const posted: Message[] = [];
        const session = new ScreenSession({ post: m => posted.push(m) }, { openExternal: () => undefined });
        const environments = {
            getActiveEnvironment: async () => ({ id: 'local', name: 'Live', baseUrl: LOCAL_PLAYGROUND, environmentType, variables: {} }),
            getHeaderVariables: async () => []
        };
        const controller = new RunBatchController(session, { endpoints, environments } as unknown as RunBatchPorts,
            { context: 'runBatch', endpointId: endpoint.id, endpointName: endpoint.name, endpoint } as never);
        await controller.handleMessage({ type: 'getCurrentEnvironment' } as never);
        return posted.find(m => m.type === 'currentEnvironmentData');
    }

    it('by the type, as Execute\'s confirmation decides it (the name does not say "prod")', async () => {
        expect((await environmentData('production'))?.isProduction).to.equal(true);
        expect((await environmentData('development'))?.isProduction).to.equal(false);
    });
});

describe('RunBatchController — a problem the page reports is never dropped', () => {
    it('showError and showWarning become toasts', async () => {
        const context = memoryStoreContext();
        const endpoints = new APIEndpointManager(context);
        const endpoint = await endpoints.addEndpoint({ name: 'Stock', method: 'POST', path: '/stock', body: '{"s":"{{s}}"}' });
        const said: string[] = [];
        const session = new ScreenSession({ post: () => undefined }, { openExternal: () => undefined });
        const toast = { info: (m: string) => said.push(`info ${m}`), warn: (m: string) => said.push(`warn ${m}`), error: (m: string) => said.push(`error ${m}`) };
        const controller = new RunBatchController(session, { endpoints, environments: new EnvironmentManager(context), toast } as unknown as RunBatchPorts,
            { context: 'runBatch', endpointId: endpoint.id, endpointName: endpoint.name, endpoint } as never);
        await controller.handleMessage({ type: 'showError', message: "DBMN couldn't read stock.xlsx" } as never);
        await controller.handleMessage({ type: 'showWarning', message: 'Careful' } as never);
        expect(said).to.deep.equal(["error DBMN couldn't read stock.xlsx", 'warn Careful']);
    });
});

describe('RunBatchController — what a file is, as Source is told it', () => {
    async function detect(fileName: string, fileData: ArrayBuffer) {
        const context = memoryStoreContext();
        const endpoints = new APIEndpointManager(context);
        const endpoint = await endpoints.addEndpoint({ name: 'Stock', method: 'POST', path: '/stock', body: '{"s":"{{s}}"}' });
        const posted: Message[] = [];
        const session = new ScreenSession({ post: m => posted.push(m) }, { openExternal: () => undefined });
        const controller = new RunBatchController(session, { endpoints, environments: new EnvironmentManager(context), formatConverter: new FormatConverterService() } as unknown as RunBatchPorts,
            { context: 'runBatch', endpointId: endpoint.id, endpointName: endpoint.name, endpoint } as never);
        await controller.handleMessage({ type: 'detectFileFormat', fileName, fileData, fileSize: fileData.byteLength } as never);
        return posted.find(m => m.type === 'formatDetected') as Message;
    }
    const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;

    it('text renamed .xlsx is not an Excel file (the spreadsheet library would read it as a sheet of text)', async () => {
        const answer = await detect('renamed-text.xlsx', bytes('this is not a spreadsheet, just text renamed .xlsx'));
        expect(String(answer.error)).to.match(/Not an Excel workbook/);
    });

    it('a workbook whose first sheet is empty: that sheet is reported as having no rows, the next as usable', async () => {
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([]), 'Empty');
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['sku'], ['A1']]), 'Data');
        const answer = await detect('first-sheet-empty.xlsx', XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
        expect(answer.error).to.equal(undefined);
        const [empty, data] = (answer.metadata as { sheetDetails: Array<{ name: string; rowCount: number; validationStatus: string }> }).sheetDetails;
        expect({ name: empty.name, rows: empty.rowCount <= 1, status: empty.validationStatus }).to.deep.equal({ name: 'Empty', rows: true, status: 'error' });
        expect({ name: data.name, status: data.validationStatus }).to.deep.equal({ name: 'Data', status: 'valid' });
    });
});

describe('RunBatchController — Execute\'s one confirmation, and the tab handed to the Console (#470)', () => {
    afterEach(() => clearProductionSuppression());
    async function harness(environmentType: string) {
        const context = memoryStoreContext();
        const endpoints = new APIEndpointManager(context);
        const endpoint = await endpoints.addEndpoint({ name: 'Stock', method: 'POST', path: '/stock', body: '{"s":"{{s}}"}' });
        const posted: Message[] = [];
        const events: string[] = [];
        const runs: Array<Record<string, unknown>> = [];
        const session = new ScreenSession({ post: m => posted.push(m) }, { openExternal: () => undefined });
        const environments = {
            getActiveEnvironment: async () => ({ id: `env-${environmentType}`, name: environmentType === 'production' ? 'Prod' : 'Test', baseUrl: 'https://api.example.test', environmentType, variables: {}, parallelProcessing: { enabled: true, maxConcurrency: 4 } }),
            getHeaderVariables: async () => [{ name: 'ORG', value: 'DM1', options: ['DM1'] }]
        };
        const settings: Record<string, unknown> = {};
        const ports = {
            endpoints, environments,
            settings: { get: (_: string, key: string, unset: unknown) => (key in settings ? settings[key] : unset) },
            toast: { info: (m: string) => events.push(`info ${m}`), warn: (m: string) => events.push(`warn ${m}`), error: (m: string) => events.push(`error ${m}`) },
            executeBulkLoad: async (request: Record<string, unknown>) => { runs.push(request); return { success: true, message: 'started' }; },
            host: { close: () => events.push('tab closed'), openConsole: async () => undefined }
        } as unknown as RunBatchPorts;
        const controller = new RunBatchController(session, ports, { context: 'runBatch', endpointId: endpoint.id, endpointName: endpoint.name, endpoint } as never);
        // (Review drawn: the plan it shows)
        (controller as unknown as { lastPlan: unknown }).lastPlan = { method: 'POST', urlTemplate: '/stock', reps: { applies: false, label: '', value: 1 }, totals: { rows: 3, requests: 3 }, requests: [] };
        const execute = (extra: Record<string, unknown>) => controller.handleMessage({ type: 'executeBulkLoadCommand', endpointId: endpoint.id, jsonData: [{ s: '1' }], mappings: [{ variable: 's', column: 's' }], ...extra } as never);
        return { controller, posted, events, runs, settings, execute, of: (type: string) => posted.filter(m => m.type === type) };
    }

    it('Execute asks: the page gets the rows, requests, environment with its header values and URL, and runs at once', async () => {
        const h = await harness('development');
        await h.controller.handleMessage({ type: 'runBatch.executeAsk' } as never);
        const summary = (h.of('runBatch.executeConfirm')[0] as { summary: Record<string, unknown> }).summary;
        expect(summary).to.include({ rows: 3, requests: 3, method: 'POST', url: 'https://api.example.test/stock', guard: null });
        expect(summary.sentence).to.equal('3 rows as 3 requests to Test (ORG DM1): POST https://api.example.test/stock');
        expect(summary.ask).to.equal(false);
    });

    it('production: the guard is in the same window; Execute with no yes from it is refused and nothing runs', async () => {
        const h = await harness('production');
        await h.controller.handleMessage({ type: 'runBatch.executeAsk' } as never);
        expect((h.of('runBatch.executeConfirm')[0] as { summary: { guard: { ask: boolean } } }).summary.guard.ask).to.equal(true);
        await h.execute({ confirm: {} });
        await settle();
        expect(h.runs, 'not run').to.have.length(0);
        expect(h.of('resetExecuteButton')).to.have.length(1);
        expect(h.events[0]).to.match(/^warn Not run: Prod is production/);
    });

    it('how it runs is the settings\', not the page\'s: stop on first error, one at a time; both changed, every request, as many as allowed', async () => {
        const h = await harness('development');
        await h.execute({ confirm: { errorHandling: 'continue', threads: 4 }, parallelProcessing: { enabled: true, maxConcurrency: 4 } });
        await settle();
        expect(h.runs[0]).to.deep.include({ stopOnFirstError: true, parallelProcessing: { enabled: false, maxConcurrency: 1 } });
        h.settings['execution.stopOnFirstError'] = false;
        h.settings['execution.maximumThreads'] = true;
        await h.execute({ confirm: {} });
        await settle();
        expect(h.runs[1]).to.deep.include({ stopOnFirstError: false, parallelProcessing: { enabled: true, maxConcurrency: 4 } });
    });

    it('the run is handed the environment that was confirmed, and that production has been asked about', async () => {
        const h = await harness('production');
        await h.execute({ confirm: { production: { minutes: 0 } }, environmentId: 'env-from-the-page' });
        await settle();
        expect(h.runs).to.have.length(1);
        expect(h.runs[0]).to.deep.include({ environmentId: 'env-production', productionConfirmed: true });
    });

    it('production: a yes with 15 minutes runs it, and the next Execute does not ask', async () => {
        const h = await harness('production');
        await h.execute({ confirm: { production: { minutes: 15 } } });
        await settle();
        expect(h.runs).to.have.length(1);
        await h.controller.handleMessage({ type: 'runBatch.executeAsk' } as never);
        expect((h.of('runBatch.executeConfirm')[0] as { summary: { ask: boolean } }).summary.ask).to.equal(false);
    });

    it('Validate\'s Execute is told how many requests its rows make; a plan that cannot be made is no count', async () => {
        const h = await harness('development');
        const count = (ask: number, rows: string[][]) => h.controller.handleMessage({ type: 'runBatch.count', ask, parsedData: { headers: ['s'], rows }, mappings: [{ variable: 's', column: 's' }] } as never);
        await count(1, [['A'], ['B'], ['C'], ['D']]);
        await count(2, []);
        expect(h.of('runBatch.count')).to.deep.equal([{ type: 'runBatch.count', ask: 1, requests: 4 }, { type: 'runBatch.count', ask: 2, requests: null }]);
    });

    it('what Review showed at Execute is kept for the Console that takes the tab\'s place', async () => {
        const h = await harness('development');
        await h.execute({ confirm: { errorHandling: 'continue', threads: 1 }, review: { search: 'WOOF', scrollTop: 240.4, selected: 7, extra: 'dropped' } });
        expect(h.controller.handoff()).to.deep.equal({ tab: 'requests', search: 'WOOF', scrollTop: 240, selected: 7 });
    });
});

describe('RunBatchController — the Execute window says the run as it will be sent (#470, 2026-11-24)', () => {
    afterEach(() => clearProductionSuppression());

    it('Rows per request changed just before Execute: the window plans again with the endpoint as saved, 1,000 rows as 100 requests', async () => {
        const context = memoryStoreContext();
        const endpoints = new APIEndpointManager(context);
        const endpoint = await endpoints.addEndpoint({ name: 'Stock', method: 'POST', path: '/stock', body: '{"items":[{"s":"{{s}}"}]}' });
        const posted: Message[] = [];
        const session = new ScreenSession({ post: m => posted.push(m) }, { openExternal: () => undefined });
        const environments = {
            getActiveEnvironment: async () => ({ id: 'env-test', name: 'Test', baseUrl: 'https://api.example.test', environmentType: 'development', variables: {} }),
            getHeaderVariables: async () => []
        };
        const controller = new RunBatchController(session, { endpoints, environments, toast: { info: () => undefined, warn: () => undefined, error: () => undefined } } as unknown as RunBatchPorts,
            { context: 'runBatch', endpointId: endpoint.id, endpointName: endpoint.name, endpoint } as never);
        // Review planned with Rows per request 1 (what the page last drew)…
        const rows = Array.from({ length: 1000 }, (_, i) => [`S${i}`]);
        (controller as unknown as { lastPlanArgs: unknown }).lastPlanArgs = { source: { headers: ['s'], rows }, message: { mappings: [{ variable: 's', column: 's' }] }, environment: { baseUrl: 'https://api.example.test' }, variables: {} };
        // …then Rows per request 10 was typed and saved to the endpoint as Execute was pressed
        await endpoints.updateEndpoint(endpoint.id, { ...endpoint, dataLoadingConfig: { ...createDefaultDataLoadingConfig(), repeatableArrays: [{ arrayPath: 'items', enabled: true, maxRepetitions: 10 }] } } as never);
        expect((posted.find(m => m.type === 'bulkJsonGenerated') as { error?: string } | undefined)?.error ?? '', 'Review drawn').to.equal('');
        await controller.handleMessage({ type: 'runBatch.executeAsk' } as never);
        const summary = (posted.find(m => m.type === 'runBatch.executeConfirm') as { summary: { rows: number; requests: number; sentence: string } }).summary;
        expect(summary).to.include({ rows: 1000, requests: 100 });
        expect(summary.sentence).to.match(/^1,000 rows as 100 requests to Test: POST /);
    });
});

describe('RunBatchController — saving the mapping never puts back an old template (James, 2026-12-10)', () => {
    // Map's formula written into the template at Next: Validate, then the page's save of the mapping, which carries
    // its whole copy of the endpoint as it was when the tab opened: the template's list went back to its old values in
    // the body Run Batch reads, while the editor (bodyWithComments) showed the new ones.
    it('the template update survives the mapping save that follows it; the mapping is saved too', async () => {
        const context = memoryStoreContext();
        const endpoints = new APIEndpointManager(context);
        const old = `[{"sku":"{{sku}}","uom":"{{uom | list: 'EA' 'CH' 'BOX'}}"}]`;
        const endpoint = await endpoints.addEndpoint({ name: 'Bulk Inventory Upload', method: 'POST', path: '/inventory', body: old, bodyWithComments: old,
            dataLoadingConfig: { ...createDefaultDataLoadingConfig(), jsonTemplate: old } } as never);
        const session = new ScreenSession({ post: () => undefined }, { openExternal: () => undefined });
        const ports = { endpoints, environments: new EnvironmentManager(context), resolvePolicy: async () => ({ managed: false }),
            toast: { info: () => undefined, warn: () => undefined, error: () => undefined }, host: { close: () => undefined, openConsole: async () => undefined } } as unknown as RunBatchPorts;
        const controller = new RunBatchController(session, ports, { context: 'runBatch', endpointId: endpoint.id, endpointName: endpoint.name, endpoint } as never);
        const stale = JSON.parse(JSON.stringify(endpoint));

        await controller.handleMessage({ type: 'map.saveTemplateChains', endpointId: endpoint.id, chains: { uom: "list: 'EA' 'CH' 'BOX' 'CS' 'PL' 'KG'" } } as never);
        await controller.handleMessage({ type: 'saveEndpoint', endpoint: { ...stale, dataLoadingConfig: { ...stale.dataLoadingConfig, columnMappings: { uom: 'uom' } } } } as never);
        await settle();

        const saved = await endpoints.getEndpoint(endpoint.id) as unknown as { body: string; bodyWithComments: string; dataLoadingConfig: { jsonTemplate?: string; columnMappings?: Record<string, string> } };
        for (const [where, text] of [['body', saved.body], ['bodyWithComments', saved.bodyWithComments], ['jsonTemplate', saved.dataLoadingConfig.jsonTemplate ?? '']]) {
            expect(text, where).to.include("'KG'");
        }
        expect(saved.dataLoadingConfig.columnMappings).to.deep.equal({ uom: 'uom' });
    });
});

describe('RunBatchController — Review shows {{A8:sequence}} without drawing from the counter', () => {
    it('a number per request on Review, and the endpoint\'s counter left where it was', async () => {
        const context = memoryStoreContext();
        const endpoints = new APIEndpointManager(context);
        const endpoint = await endpoints.addEndpoint({ name: 'Pick', method: 'POST', path: '/pick', body: '{"pick_tu_id":"D0000{{A8:sequence}}","id":"{{id}}"}' });
        await endpoints.updateEndpoint(endpoint.id, { sequenceCounter: 41 }, true);
        let draws = 0;
        const counting = Object.create(endpoints) as APIEndpointManager;
        counting.getNextSequence = async (id: string) => { draws++; return endpoints.getNextSequence(id); };
        const posted: Message[] = [];
        const session = new ScreenSession({ post: m => posted.push(m) }, { openExternal: () => undefined });
        const environments = {
            getActiveEnvironment: async () => ({ id: 'local', name: 'Local', baseUrl: 'http://127.0.0.1:1', environmentType: 'development', variables: {} }),
            getHeaderVariables: async () => []
        };
        const controller = new RunBatchController(session, { endpoints: counting, environments } as unknown as RunBatchPorts,
            { context: 'runBatch', endpointId: endpoint.id, endpointName: endpoint.name, endpoint } as never);
        await controller.handleMessage({ type: 'generateBulkJson', mode: 'preview', endpointId: endpoint.id,
            parsedData: { headers: ['id'], rows: [['L1'], ['L2'], ['L3']] }, mappings: [{ variable: 'id', column: 'id' }] } as never);
        await settle();

        const generated = posted.find(m => m.type === 'bulkJsonGenerated') as { plan?: { requests: Array<{ body: { pick_tu_id: string } }> }; error?: string } | undefined;
        expect(generated?.error, 'no error').to.equal(undefined);
        // (the numbers the run will send: the counter's next on, read without drawing; James, 2026-12-16)
        expect(generated?.plan?.requests.map(r => r.body.pick_tu_id)).to.deep.equal(['D000042', 'D000043', 'D000044']);
        expect(draws, 'Review drew nothing from the counter').to.equal(0);
        expect((await endpoints.getEndpoint(endpoint.id))?.sequenceCounter ?? 0).to.equal(41);
    });

    it('Execute\'s window says which requests a padded sequence runs out on, from the counter, drawing nothing', async () => {
        const context = memoryStoreContext();
        const endpoints = new APIEndpointManager(context);
        const body = '{\n  "parameters": {\n    "pick_tu_id": "D{{A8:sequence | pad:2}}", //2 digits\n    "id": "{{id}}"\n  }\n}';
        const endpoint = await endpoints.addEndpoint({ name: 'Pick', method: 'POST', path: '/pick', body: body.replace(' //2 digits', ''), bodyWithComments: body });
        await endpoints.updateEndpoint(endpoint.id, { sequenceCounter: 91 }, true);
        const posted: Message[] = [];
        const session = new ScreenSession({ post: m => posted.push(m) }, { openExternal: () => undefined });
        const environments = {
            getActiveEnvironment: async () => ({ id: 'local', name: 'Local', baseUrl: 'http://127.0.0.1:1', environmentType: 'development', variables: {} }),
            getHeaderVariables: async () => []
        };
        const controller = new RunBatchController(session, { endpoints, environments } as unknown as RunBatchPorts,
            { context: 'runBatch', endpointId: endpoint.id, endpointName: endpoint.name, endpoint } as never);
        await controller.handleMessage({ type: 'generateBulkJson', mode: 'preview', endpointId: endpoint.id,
            parsedData: { headers: ['id'], rows: Array.from({ length: 10 }, (_, i) => [`L${i + 1}`]) }, mappings: [{ variable: 'id', column: 'id' }] } as never);
        await settle();
        expect((posted.find(m => m.type === 'bulkJsonGenerated') as { error?: string } | undefined)?.error ?? '', 'Review drawn').to.equal('');
        await controller.handleMessage({ type: 'runBatch.executeAsk' } as never);
        await settle();

        const confirm = posted.find(m => m.type === 'runBatch.executeConfirm') as { summary?: { warnings: string[] }; error?: string } | undefined;
        expect(confirm?.error, 'no error').to.equal(undefined);
        expect(confirm?.summary?.warnings).to.deep.equal(['pick_tu_id: pad:2 fits sequence numbers up to 99. The next is 92, so requests 9 to 10 will fail.']);
        expect((await endpoints.getEndpoint(endpoint.id))?.sequenceCounter).to.equal(91);
    });
});

describe('RunBatchController — an ENV value the environment does not have (dobermann#72)', () => {
    for (const [shape, body] of [
        ['flat', '{"user":"{{ENV:user}}","id":"{{id}}"}'],
        ['header with lines', '{"user":"{{ENV:user}}","order":"{{order}}","lines":[{"id":"{{id}}"}]}']
    ] as const) {
        it(`${shape}: Review is told what is missing, and Execute says the same, not "not drawn yet"`, async () => {
            const context = memoryStoreContext();
            const endpoints = new APIEndpointManager(context);
            const endpoint = await endpoints.addEndpoint({ name: 'Pick', method: 'POST', path: '/pick', body });
            const posted: Message[] = [];
            const session = new ScreenSession({ post: m => posted.push(m) }, { openExternal: () => undefined });
            const environments = {
                getActiveEnvironment: async () => ({ id: 'local', name: 'Local', baseUrl: 'http://127.0.0.1:1', environmentType: 'development', variables: {} }),
                getHeaderVariables: async () => []
            };
            const controller = new RunBatchController(session, { endpoints, environments } as unknown as RunBatchPorts,
                { context: 'runBatch', endpointId: endpoint.id, endpointName: endpoint.name, endpoint } as never);
            await controller.handleMessage({ type: 'generateBulkJson', mode: 'preview', endpointId: endpoint.id,
                parsedData: { headers: ['order', 'id'], rows: [['O1', 'L1'], ['O1', 'L2']] }, mappings: [{ variable: 'order', column: 'order' }, { variable: 'id', column: 'id' }] } as never);
            await settle();
            const generated = posted.find(m => m.type === 'bulkJsonGenerated') as { error?: string } | undefined;
            expect(generated?.error ?? '').to.contain('user');
            await controller.handleMessage({ type: 'runBatch.executeAsk' } as never);
            await settle();
            const confirm = posted.find(m => m.type === 'runBatch.executeConfirm') as { summary?: unknown; error?: string } | undefined;
            expect(confirm?.summary).to.equal(undefined);
            expect(confirm?.error ?? '').to.contain('user');
            expect(confirm?.error ?? '').not.to.contain('not been drawn');
        });
    }
});

describe('RunBatchController — an earlier batch\'s rows to start from (James, 2026-12-22: "push it in push it in")', () => {
    // (one catalogue for every tab the test opens: the second Run Batch is of the same endpoint)
    let catalogue: { endpoints: APIEndpointManager; environments: EnvironmentManager; id: string } | undefined;
    beforeEach(async () => {
        const context = memoryStoreContext();
        const endpoints = new APIEndpointManager(context);
        const endpoint = await endpoints.addEndpoint({ name: 'Create Order', method: 'POST', path: '/orders', body: '{"order":"{{order}}"}' });
        catalogue = { endpoints, environments: new EnvironmentManager(context), id: endpoint.id };
    });

    async function open(table: ReturnType<typeof memoryRunValues>, chain?: Record<string, unknown>) {
        const { endpoints, environments, id } = catalogue!;
        const endpoint = await endpoints.getEndpoint(id);
        const posted: Message[] = [];
        const session = new ScreenSession({ post: m => posted.push(m) }, { openExternal: () => undefined });
        const ports = {
            endpoints,
            environments,
            resolvePolicy: async () => ({ managed: false }),
            toast: { info: () => undefined, warn: () => undefined, error: () => undefined },
            executeBulkLoad: async () => ({ success: true, message: 'started' }),
            host: { close: () => undefined, openConsole: async () => undefined },
            runValues: () => table
        } as unknown as RunBatchPorts;
        const controller = new RunBatchController(session, ports, { context: 'runBatch', endpointId: id, endpointName: 'Create Order', endpoint, ...(chain ? { chain } : {}) } as never);
        await controller.handleMessage({ type: 'requestEndpointConfig' } as never);
        const earlier = () => posted.filter(m => m.type === 'runBatch.earlierInputs').map(m => (m.inputs as Array<Record<string, unknown>>).map(i => [i.source, i.rows, i.columns, i.csv]));
        const execute = (extra: Record<string, unknown>) => controller.handleMessage({ type: 'executeBulkLoadCommand', endpointId: id, jsonData: [{ order: 'O1' }], mappings: [{ variable: 'order', column: 'order' }], ...extra } as never);
        return { earlier, execute, posted };
    }

    it('Execute keeps the rows; the next Run Batch of the endpoint is told them, newest first, where each came from', async () => {
        const state = memoryRunValues();
        const first = await open(state);
        expect(first.earlier(), 'none yet: told so, the tab stays away').to.deep.equal([[]]);
        await first.execute({ sourceFileName: 'orders.csv', batchInput: { csv: 'order,qty\nO1,2', rows: 1, columns: 2 } });
        await settle();

        const second = await open(state);
        expect(second.earlier()).to.deep.equal([[['orders.csv', 1, 2, 'order,qty\nO1,2']]]);
        // (pasted rows, then those same orders.csv rows loaded from Earlier and run again: they move to the top, still named orders.csv)
        await second.execute({ sourceType: 'paste', batchInput: { csv: 'order,qty\nO2,5\nO3,1', rows: 2, columns: 2 } });
        await second.execute({ sourceType: 'paste', batchInput: { csv: 'order,qty\nO1,2', rows: 1, columns: 2, source: 'orders.csv' } });
        await settle();

        const third = await open(state);
        expect(third.earlier()).to.deep.equal([[['orders.csv', 1, 2, 'order,qty\nO1,2'], ['Pasted rows', 2, 2, 'order,qty\nO2,5\nO3,1']]]);
    });

    it('rows chained from a run say so; a batch too big to keep, or sent with no rows, is not kept', async () => {
        const state = memoryRunValues();
        const chained = await open(state, { csv: 'order\nO9', rowCount: 1, sourceExecutionId: 'run-7', sourceLabel: 'Get Orders 22 Dec 10:42', viewName: 'Open' });
        expect(chained.earlier(), 'a chained Run Batch has its rows: Earlier is not offered').to.deep.equal([]);
        await chained.execute({ chainSourceExecutionId: 'run-7', batchInput: { csv: 'order\nO9', rows: 1, columns: 1 } });
        await chained.execute({ batchInput: { csv: 'order\n' + 'O'.repeat(70 * 1024), rows: 1, columns: 1 } });
        await chained.execute({});
        await settle();

        const next = await open(state);
        expect(next.earlier()).to.deep.equal([[['Chained from Get Orders 22 Dec 10:42', 1, 1, 'order\nO9']]]);
    });
});
