// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #62: the rule window (screens/console/create-response-rule.ts), opened from a key right-clicked in a response: what
 * it offers, what it refuses, and where it saves.
 */
import { expect } from 'chai';
import { createResponseRule, type CreateResponseRuleDeps } from '../../../screens/console/create-response-rule';
import type { DbmnModalSpec } from '../../../screens/modal.types';
import type { ResponseRule } from '../../../services/response-rules/response-rules';
import { APIEndpointManager } from '../../../apiEndpointManager';
import { SystemManager } from '../../../systemManager';
import { memoryStoreContext } from '../../../platform/memory/memory-store-context';
import { ConsoleController } from '../../../screens/console/console.controller';
import { ScreenSession } from '../../../screens/screen-session';
import { responseRulesLookup } from '../../../services/response-rules/response-rules-lookup';
import { writeRunFile } from '../../../services/run-content/run-content-store';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const existing: ResponseRule = { id: 'old', when: '@success=false', flag: 'error', enabled: true };

/** The window, answered as a person would: these fields, then Save (or Cancel). */
function deps(fields: Record<string, string> | 'cancel', withSystem = true) {
    const shown: DbmnModalSpec[] = [];
    const saved: { on: string; id: string; rules: ResponseRule[] }[] = [];
    const errors: Record<string, string>[] = [];
    const d: CreateResponseRuleDeps = {
        endpoint: { id: 'ep1', name: 'Item facility config', systemId: 'sys1', responseRules: [] },
        system: withSystem ? { id: 'sys1', name: 'erp', rules: [existing] } : undefined,
        saveOnEndpoint: async (id, rules) => { saved.push({ on: 'endpoint', id, rules }); },
        saveOnSystem: async (id, rules) => { saved.push({ on: 'system', id, rules }); },
        showModal: async spec => {
            shown.push(spec);
            if (fields === 'cancel') return { actionId: 'cancel', fields: {} };
            const values = Object.fromEntries((spec.fields || []).map(f => [f.id, f.value || '']));
            Object.assign(values, fields);
            try {
                await spec.actions.find(a => a.id === 'save')!.onSubmit!(values);
            } catch (e) {
                errors.push((e as { fieldErrors?: Record<string, string> }).fieldErrors || {});
                return { actionId: 'cancel', fields: values };
            }
            return { actionId: 'save', fields: values };
        }
    };
    return { d, shown, saved, errors };
}
const start = { name: 'FailedCount', when: '@data.FailedCount>0', reason: '@data.FailedRecords.Message' };

describe('The rule window (#62)', () => {
    it('starts from the key: its Argot, the reason found, Error, saved on the System', async () => {
        const { d, shown } = deps('cancel');
        await createResponseRule(d, start);
        const f = Object.fromEntries((shown[0].fields || []).map(x => [x.id, x]));
        expect(shown[0].title).to.equal('Create a rule for FailedCount');
        expect([f.when.value, f.reason.value, f.flag.value, f.on.value]).to.deep.equal(['@data.FailedCount>0', '@data.FailedRecords.Message', 'error', 'system']);
        expect(f.on.options!.map(o => o.label)).to.deep.equal(['erp', 'Item facility config']);
    });

    it('saves on the System, after the rules it has', async () => {
        const { d, saved } = deps({});
        const result = await createResponseRule(d, start);
        expect(result?.savedOn).to.equal('system');
        expect(saved).to.have.length(1);
        expect(saved[0].on).to.equal('system');
        expect(saved[0].rules.map(r => r.when)).to.deep.equal(['@success=false', '@data.FailedCount>0']);
        expect(saved[0].rules[1]).to.include({ flag: 'error', enabled: true, reason: '@data.FailedRecords.Message' });
    });

    it('a Warning on this endpoint alone', async () => {
        const { d, saved } = deps({ flag: 'warning', on: 'endpoint', reason: '' });
        await createResponseRule(d, start);
        expect(saved[0]).to.deep.include({ on: 'endpoint', id: 'ep1' });
        expect(saved[0].rules).to.have.length(1);
        expect(saved[0].rules[0]).to.include({ when: '@data.FailedCount>0', flag: 'warning' });
        expect(saved[0].rules[0].reason).to.equal(undefined);
    });

    it('an endpoint with no System: it is saved on the endpoint, with no choice to make', async () => {
        const { d, shown, saved } = deps({}, false);
        await createResponseRule(d, start);
        expect((shown[0].fields || []).find(x => x.id === 'on')).to.equal(undefined);
        expect(saved[0].on).to.equal('endpoint');
    });

    it('refuses a rule with nothing to find, and a reason that is not a field', async () => {
        const empty = deps({ when: '  ' });
        expect(await createResponseRule(empty.d, start)).to.equal(undefined);
        expect(empty.errors[0]).to.have.property('when');
        expect(empty.saved).to.have.length(0);

        const word = deps({ reason: 'Message' });
        await createResponseRule(word.d, start);
        expect(word.errors[0]).to.have.property('reason');
        expect(word.saved).to.have.length(0);
    });

    it('cancelled: nothing saved', async () => {
        const { d, saved } = deps('cancel');
        expect(await createResponseRule(d, start)).to.equal(undefined);
        expect(saved).to.have.length(0);
    });
});

describe('The rule window through the Console (#62)', () => {
    async function console_(answer: Record<string, string>, checkNow = false) {
        const context = memoryStoreContext();
        const endpoints = new APIEndpointManager(context);
        const systems = new SystemManager(context);
        const system = await systems.addSystem({ name: 'erp' });
        const endpoint = await endpoints.addEndpoint({ name: 'Item facility config', method: 'POST', path: '/items', body: '{}', systemId: system.id });
        const toasts: string[] = [];
        const session = new ScreenSession({ post: () => undefined }, { openExternal: () => undefined });
        // (the window answered as a person would: what it starts with, changed by `answer`, then Save)
        const asked: string[] = [];
        session.showModal = async (spec: DbmnModalSpec) => {
            asked.push(spec.title ?? "");
            // (after the save: "Check this run now?")
            if (!spec.actions.some(a => a.id === 'save')) return { actionId: checkNow ? 'check' : 'later', fields: {} };
            const values = { ...Object.fromEntries((spec.fields || []).map(f => [f.id, f.value || ''])), ...answer };
            await spec.actions.find(a => a.id === 'save')!.onSubmit!(values);
            return { actionId: 'save', fields: values };
        };
        // The run: one request whose saved 200 says it failed, one that didn't
        const dir = mkdtempSync(join(tmpdir(), 'rules-recheck-'));
        writeRunFile(join(dir, 'bad.json'), JSON.stringify({ httpStatus: 200, data: { data: { FailedCount: 3 } } }));
        writeRunFile(join(dir, 'ok.json'), JSON.stringify({ httpStatus: 200, data: { data: { FailedCount: 0 } } }));
        const members: Array<Record<string, unknown>> = [
            { id: 'req-7', status: 'completed', endpointId: endpoint.id, responseFile: join(dir, 'bad.json') },
            { id: 'req-8', status: 'completed', endpointId: endpoint.id, responseFile: join(dir, 'ok.json') }
        ];
        const controller = new ConsoleController(session, {
            metadata: {
                getExecution: async (id: string) => (id === 'req-7' || id === 'b-1' ? { id, endpointId: endpoint.id } : null),
                getBatchMemberExecutions: async () => members,
                updateExecution: async (id: string, updates: Record<string, unknown>) => { Object.assign(members.find(m => m.id === id)!, updates); }
            },
            endpoints, systems, state: context.globalState,
            logger: { log: () => undefined, error: () => undefined },
            toast: { info: (m: string) => toasts.push(m), warn: (m: string) => toasts.push(m), error: (m: string) => toasts.push(m) }
        } as never, { type: 'batch', batchId: 'b-1', endpointId: endpoint.id, responseFiles: [] } as never);
        return { controller, endpoints, systems, system, endpoint, toasts, asked, members };
    }
    const asked_ = { type: 'console.rules.create', correlationId: 'c1', payload: { executionId: 'req-7', name: 'FailedCount', when: '@data.FailedCount>0', reason: null } };

    it('saved on the System: the run engine reads it for the endpoint\'s next response', async () => {
        const { controller, endpoints, systems, system, endpoint, toasts } = await console_({});
        await controller.handle(asked_ as never);
        expect(((await systems.getSystem(system.id))!.rules || []).map(r => [r.when, r.flag])).to.deep.equal([['@data.FailedCount>0', 'error']]);
        expect(toasts).to.deep.equal(['Rule saved on erp.']);
        const rules = await responseRulesLookup(endpoints, systems, 0).rulesFor(endpoint.id);
        expect(rules.map(r => [r.rule.when, r.source])).to.deep.equal([['@data.FailedCount>0', 'system']]);
        controller.dispose();
    });

    it('a Warning saved on the endpoint alone', async () => {
        const { controller, endpoints, endpoint, toasts } = await console_({ on: 'endpoint', flag: 'warning' });
        await controller.handle(asked_ as never);
        expect(((await endpoints.getEndpoint(endpoint.id))!.responseRules || []).map(r => [r.when, r.flag])).to.deep.equal([['@data.FailedCount>0', 'warning']]);
        expect(toasts).to.deep.equal(['Rule saved on Item facility config.']);
        controller.dispose();
    });

    it('saved, then Check this run: the run it was made from is flagged now, nothing sent', async () => {
        const { controller, toasts, asked, members } = await console_({}, true);
        await controller.handle(asked_ as never);
        expect(asked[1]).to.equal('Check this run now?');
        expect(members.map(m => [m.id, m.status, m.testStatus])).to.deep.equal([['req-7', 'error', 'failed'], ['req-8', 'completed', undefined]]);
        expect(toasts).to.deep.equal(['Rule saved on erp.', 'Checked 2 responses against the rules: 1 now an Error.']);
        controller.dispose();
    });

    it('a request whose endpoint is not here: said so, nothing asked', async () => {
        const { controller, toasts } = await console_({});
        await controller.handle({ ...asked_, payload: { ...asked_.payload, executionId: 'gone' } } as never);
        expect(toasts).to.deep.equal(['This request\'s endpoint is not saved here, so a rule can\'t be added to it.']);
        controller.dispose();
    });
});
