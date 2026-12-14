// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { expect } from 'chai';
import { describe, it, beforeEach } from 'mocha';
import { SystemManager } from '../../../systemManager';
import { sanitizeEndpointConfig } from '../../../apiConfigManager';
import { SystemConfig } from '../../../data-loading/system-schema';
import type { StoreContext } from '../../../platform/interfaces/store-context.interface';
import type { ResponseRule } from '../../../services/response-rules/response-rules';

/** #62: rules are kept where they are saved: on a System (a global one too) and on an endpoint. */
describe('Response rules are saved (#62)', () => {
    const rule: ResponseRule = { id: 'r1', when: '@data.FailedCount>0', reason: '@messages.Message.Description', flag: 'error', enabled: true };
    let stored: Record<string, unknown>;
    let systems: SystemManager;

    beforeEach(() => {
        stored = {};
        const store = {
            get: <T>(key: string) => stored[key] as T,
            update: (key: string, value: unknown) => { stored[key] = value; return Promise.resolve(); }
        };
        systems = new SystemManager({ globalState: store, workspaceState: store } as unknown as StoreContext);
    });

    it('on a user\'s own System', async () => {
        const system = await systems.addSystem({ name: 'erp' });
        await systems.updateSystem(system.id, { rules: [rule] });
        expect((await systems.getSystem(system.id))?.rules).to.deep.equal([rule]);
    });

    it('on a global System, as the user\'s own, and DBMN\'s System is left as it is', async () => {
        const global: SystemConfig = { id: 'g1', name: 'shared', scope: 'global', createdAt: 1 };
        systems.setGlobalSystems({ getAll: () => [global], onChanged: () => ({ dispose: () => undefined }) });
        await systems.updateSystem('g1', { rules: [rule] });
        const seen = await systems.getSystem('g1');
        expect(seen?.rules).to.deep.equal([rule]);
        expect(seen?.scope).to.equal('global');
        expect(global.rules, 'the global System itself is not changed').to.equal(undefined);
    });

    it('a rule that can\'t be read is dropped when saved, never kept half-made', async () => {
        const system = await systems.addSystem({ name: 'erp' });
        await systems.updateSystem(system.id, { rules: [rule, { id: 'bad', when: '' } as unknown as ResponseRule] });
        expect((await systems.getSystem(system.id))?.rules).to.deep.equal([rule]);
    });

    it('on an endpoint', () => {
        const endpoint = sanitizeEndpointConfig({ id: 'e1', name: 'Save items', path: '/items', method: 'POST', responseRules: [rule] });
        expect(endpoint.responseRules).to.deep.equal([rule]);
        expect(sanitizeEndpointConfig({ id: 'e2', name: 'No rules', path: '/x', method: 'GET' }).responseRules).to.equal(undefined);
    });
});
