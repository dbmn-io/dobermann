// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Run API and a `{{}}` outside the body (James, 2026-12-21: "Take the name"): one that can take its name from where it
 * stands goes on to be asked for like any variable; one with nothing to take a name from is not sent, said where it is,
 * before an environment or a value is asked for. The RunOrchestrator as both hosts run it.
 */
import { expect } from 'chai';
import { RunOrchestrator, type RunOrchestratorDeps } from '../../../services/execution/run-orchestrator';
import { createMockLogger } from '../../helpers/logging/mock-logger';

function orchestrator() {
    const said: string[] = [];
    let askedForEnvironment = false;
    const deps = {
        logger: createMockLogger(),
        environments: { getActiveEnvironment: async () => { askedForEnvironment = true; return undefined; } },
        toast: { error: (m: string) => said.push(m), warn: () => undefined, info: () => undefined }
    } as unknown as RunOrchestratorDeps;
    return { run: new RunOrchestrator(deps), said, asked: () => askedForEnvironment };
}

describe('Run API: a {{}} outside the body', () => {
    it('with no name to take: not sent, naming where, nothing asked', async () => {
        const o = orchestrator();
        await o.run.runApiEndpointCommand({ id: 'ep-1', name: 'ASNs', method: 'GET', path: '/{{}}/asns' } as never);
        expect(o.said).to.deep.equal(['Not sent: {{}} in the path has no name to take: write one in, like {{AsnId}}.']);
        expect(o.asked()).to.equal(false);
    });

    it('a word in one brace: not sent, naming where, nothing asked (James, 2026-12-27)', async () => {
        const o = orchestrator();
        await o.run.runApiEndpointCommand({ id: 'ep-1', name: 'Items', method: 'GET', path: '/items/{id}', queryParams: { site: '{site}' } } as never);
        expect(o.said).to.deep.equal(["Not sent: {id} in the path has one brace: write {{id}}; {site} in query parameter 'site' has one brace: write {{site}}."]);
        expect(o.asked()).to.equal(false);
    });

    it('that takes its name (AsnId={{}}): goes on, as any variable would', async () => {
        const o = orchestrator();
        await o.run.runApiEndpointCommand({ id: 'ep-1', name: 'ASNs', method: 'GET', path: '/asns/{{}}', queryParams: { query: 'AsnId={{}}' } } as never);
        expect(o.asked(), 'went on to the environment').to.equal(true);
        expect(o.said.join(' ')).to.not.contain('no name');
    });
});
