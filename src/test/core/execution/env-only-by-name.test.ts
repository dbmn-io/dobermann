// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * An environment's value reaches a request only where it is named, {{ENV:sku}} (James, 2026-12-24: "we didn't
 * reference the environment variable… If we wanted sku, we would go ENV:sku and only then should we populate"). A plain
 * {{sku}} is the person's to fill in, even when the environment has a variable sku. The RunOrchestrator as both hosts run it.
 */
import { expect } from 'chai';
import { RunOrchestrator, type RunOrchestratorDeps } from '../../../services/execution/run-orchestrator';
import { createMockLogger } from '../../helpers/logging/mock-logger';

function orchestrator(variables: Record<string, string>) {
    const asked: string[][] = [];
    const said: string[] = [];
    const env = { id: 'env-1', name: 'Local', baseUrl: 'https://api.example.test', authMethod: 'none', variables };
    const deps = {
        logger: createMockLogger(),
        environments: { getActiveEnvironment: async () => env, getEnvironment: async () => env },
        ensureAuthenticated: async () => true,
        confirmProduction: async () => true,
        // the values window: what it asks for, then cancelled
        modal: () => ({ showModal: async (spec: { fields?: Array<{ name?: string; id?: string }> }) => {
            asked.push((spec.fields || []).map(f => String(f.name ?? f.id)));
            return { cancelled: true };
        } }),
        toast: { error: (m: string) => said.push(m), warn: () => undefined, info: () => undefined }
    } as unknown as RunOrchestratorDeps;
    return { run: new RunOrchestrator(deps), asked, said };
}

describe('An environment value only where it is named ({{ENV:name}})', () => {
    it('a plain {{sku}} is asked for, though the environment has sku', async () => {
        const o = orchestrator({ sku: 'book' });
        await o.run.runApiEndpointCommand({ id: 'ep-1', name: 'Item', method: 'GET', path: '/items/{{sku}}' } as never);
        expect(o.said).to.deep.equal([]);
        expect(o.asked.flat().some(name => /sku/.test(name)), JSON.stringify(o.asked)).to.equal(true);
    });

    it('an endpoint\'s own value for sku still fills it: nothing is asked', async () => {
        const o = orchestrator({ sku: 'book' });
        await o.run.runApiEndpointCommand({ id: 'ep-1', name: 'Item', method: 'GET', path: '/items/{{sku}}', variables: { sku: 'mine' } } as never);
        expect(o.asked.flat().some(name => /sku/.test(name)), JSON.stringify(o.asked)).to.equal(false);
    });
});
