// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * SQL endpoints (dobermann#75): Run on an SQL endpoint, through the RunOrchestrator as VS Code runs it, with the real
 * run record, engine and sql.js history. The database is a stand-in that records what it was asked; the PostgreSQL
 * driver is proven against a real database by dbmn-platform's stack test.
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { RunOrchestrator, type RunOrchestratorDeps } from '../../../services/execution/run-orchestrator';
import { SqlRoutingExecutor, type SqlRun } from '../../../services/sql/sql-request-executor';
import type { SqlConnectionSettings } from '../../../services/sql/sql-runner';
import type { DbmnModalSpec } from '../../../screens/modal.types';
import { buildCorePipeline, type CorePipeline } from '../fixtures/core-pipeline';
import { readRunFile } from '../../../services/run-content/run-content-store';
import { createMockLogger } from '../../helpers/logging/mock-logger';
import type { APIEndpointConfig } from '../../../apiConfigManager';
import { RunValuesHistory } from '../../../services/run-values/run-values-history';
import { memoryRunValues } from '../fixtures/memory-store';

const SQL = `SELECT sku, on_hand AS "quantityOnHand"
FROM   stock
WHERE  sku LIKE {{SkuPrefix}}
AND    counted_at >= {{A8:yesterday}}
AND    site = {{ENV:Site}}`;

const endpoint = (body = SQL): APIEndpointConfig => ({ id: 'sql-low', name: 'Stock below reorder point', path: '', method: 'SQL', headers: {}, queryParams: {}, body, systemId: 'lw' });

const DB_ENV = {
    id: 'db-test', name: 'Legacy WMS Test DB', systemId: 'lw', authMethod: 'jwt', variables: { Site: 'DC01' },
    database: { host: 'db.example', port: 5432, name: 'wms', user: 'reader', password: 'pw', ssl: 'require' as const }
};
const API_ENV = { id: 'sit', name: 'SIT', systemId: 'wh', authMethod: 'jwt', baseUrl: 'http://127.0.0.1:1' };
const SYSTEMS: Record<string, { kind?: 'api' | 'database'; engine?: 'postgresql' }> = { lw: { kind: 'database', engine: 'postgresql' }, wh: {} };

describe('SQL endpoints: Run', function () {
    this.timeout(30000);

    let tempDir: string;
    let pipeline: CorePipeline;
    let asked: Array<{ settings: SqlConnectionSettings; sql: string; values: Record<string, string> }>;
    let toasts: string[];
    let modals: DbmnModalSpec[];
    let runValues: RunValuesHistory;

    async function setUp(environment: typeof DB_ENV | typeof API_ENV, answer: Record<string, string> | 'cancel' = { SkuPrefix: 'DOG-%' }) {
        tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'dbmn-sql-run-'));
        asked = []; toasts = []; modals = [];
        runValues = runValues ?? new RunValuesHistory(memoryRunValues());
        const run: SqlRun = async (settings, sql, values) => {
            asked.push({ settings, sql, values });
            return { columns: ['sku', 'quantityOnHand'], rows: [{ sku: 'DOG-1', quantityOnHand: 2 }, { sku: 'DOG-2', quantityOnHand: 0 }], truncated: false, durationMs: 12 };
        };
        const targets = {
            // (by id or name, as VS Code's EnvironmentManager looks one up: the engine passes the run's environment name)
            getEnvironment: async (id: string) => (id === environment.id || id === environment.name ? environment : undefined),
            getActiveEnvironment: async () => environment,
            getSystem: async (id: string) => SYSTEMS[id]
        };
        pipeline = await buildCorePipeline(tempDir, environment as never, { wrapExecutor: http => new SqlRoutingExecutor(http, targets, run) });
        const deps = {
            logger: createMockLogger(),
            environments: { getActiveEnvironment: async () => environment, getEnvironment: async () => environment },
            endpoints: { getEndpoint: async () => endpoint() },
            pipeline: { getTransactionPreparationService: () => pipeline.preparation, getBatchExecutionEngine: () => pipeline.engine },
            individualEngine: () => ({ executeIndividual: async (id: string) => { const r = await pipeline.executionService.executeRecord(id); return { duration: r.duration ?? 0, success: r.success }; } }),
            modal: () => ({ showModal: async (spec: DbmnModalSpec) => { modals.push(spec); return answer === 'cancel' ? { actionId: 'cancel', fields: {} } : { actionId: 'run', fields: answer }; } }),
            ensureAuthenticated: async () => { throw new Error('an SQL run never asks to sign in'); },
            promptSignIn: async () => undefined,
            confirmProduction: async () => true,
            workspaceRoot: async () => pipeline.workspaceRoot,
            toast: { error: (m: string) => { toasts.push(m); } },
            systems: () => ({ getSystem: async (id: string) => SYSTEMS[id] }),
            runValues: () => runValues
        } as unknown as RunOrchestratorDeps;
        return new RunOrchestrator(deps);
    }

    afterEach(async () => {
        runValues = undefined as unknown as RunValuesHistory;
        pipeline?.close();
        if (tempDir) await fs.promises.rm(tempDir, { recursive: true, force: true });
    });

    it('asks for the inputs, fills the dates and the environment, runs once, and the rows are the run\'s response', async () => {
        const orchestrator = await setUp(DB_ENV);
        await orchestrator.runApiEndpointCommand(endpoint());

        expect(toasts).to.deep.equal([]);
        expect(modals).to.have.length(1);
        expect(modals[0].fields!.map(f => f.id)).to.deep.equal(['SkuPrefix'], 'only the input is asked for');

        expect(asked).to.have.length(1);
        expect(asked[0].sql).to.equal(SQL, 'the query as written: the runner binds it');
        expect(asked[0].values.SkuPrefix).to.equal('DOG-%');
        expect(asked[0].values['ENV:Site']).to.equal('DC01');
        expect(asked[0].values['A8:yesterday']).to.match(/^\d{4}-\d{2}-\d{2}$/);
        expect(asked[0].settings).to.deep.include({ engine: 'postgresql', host: 'db.example', database: 'wms', user: 'reader', password: 'pw' });

        const runs = await pipeline.executionMetadataService.getExecutionsByEndpoint('sql-low');
        expect(runs).to.have.length(1);
        expect(runs[0]).to.deep.include({ status: 'completed', executionType: 'individual', environment: 'Legacy WMS Test DB' });
        const request = JSON.parse(readRunFile(runs[0].requestFile!));
        expect(JSON.stringify(request), 'the request holds the query and its values').to.contain('DOG-%').and.to.contain('LIKE {{SkuPrefix}}');
        const response = JSON.parse(readRunFile(runs[0].responseFile!));
        expect(JSON.stringify(response)).to.contain('"quantityOnHand":0');
    });

    it('cancelled at the inputs: nothing is run or recorded', async () => {
        const orchestrator = await setUp(DB_ENV, 'cancel');
        await orchestrator.runApiEndpointCommand(endpoint());
        expect(asked).to.have.length(0);
        expect(await pipeline.executionMetadataService.getExecutionsByEndpoint('sql-low')).to.have.length(0);
    });

    it('on an API environment, or with a query that could write, nothing is asked, run or recorded', async () => {
        let orchestrator = await setUp(API_ENV);
        await orchestrator.runApiEndpointCommand(endpoint());
        expect(toasts).to.deep.equal(['SIT is not a database environment']);
        expect(modals).to.have.length(0);
        expect(asked).to.have.length(0);
        pipeline.close(); await fs.promises.rm(tempDir, { recursive: true, force: true });

        orchestrator = await setUp(DB_ENV);
        await orchestrator.runApiEndpointCommand(endpoint('UPDATE stock SET on_hand = {{Qty}}'));
        expect(toasts).to.deep.equal(['Not run: Only SELECT queries run, and this one starts with UPDATE (line 1)']);
        expect(modals).to.have.length(0);
        expect(asked).to.have.length(0);
        expect(await pipeline.executionMetadataService.getExecutionsByEndpoint('sql-low')).to.have.length(0);
    });

    it('a typed value of the wrong kind is not run', async () => {
        const orchestrator = await setUp(DB_ENV, { FromDate: '20/12/2026' });
        await orchestrator.runApiEndpointCommand(endpoint('SELECT * FROM stock WHERE counted_at >= {{FromDate:date}}'));
        expect(toasts).to.deep.equal(['FromDate is a date: YYYY-MM-DD']);
        expect(asked).to.have.length(0);
    });

    it('the next Run opens on the last run\'s inputs, as Run API does (James, 2026-12-22)', async () => {
        let orchestrator = await setUp(DB_ENV, { SkuPrefix: 'DOG-%' });
        await orchestrator.runApiEndpointCommand(endpoint());
        pipeline.close(); await fs.promises.rm(tempDir, { recursive: true, force: true });

        orchestrator = await setUp(DB_ENV, 'cancel');
        await orchestrator.runApiEndpointCommand(endpoint());
        expect(modals[0].fields!.map(f => [f.id, f.value])).to.deep.equal([['SkuPrefix', 'DOG-%']]);
        expect(modals[0].fields![0].suggestions).to.deep.equal(['DOG-%']);
        expect(modals[0].history!.runs.map(r => r.values)).to.deep.equal([{ SkuPrefix: 'DOG-%' }]);
    });
});
