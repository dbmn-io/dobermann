// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #62: rules lists (rule-rows.ts) and their host (screens/rules/rules-host.ts): what an endpoint's
 * and a System's list show, and every change made from one: new, change, turn off here, override
 * here, delete. Saved through a real APIEndpointManager and SystemManager on the memory store, and
 * read back through responseRulesLookup, as a run reads them.
 */
import { expect } from 'chai';
import type { DbmnModalSpec, DbmnModalResult } from '../../../screens/modal.types';
import { RulesHost, type RulesView } from '../../../screens/rules/rules-host';
import { fieldLines, reasonNote, tryWords } from '../../../screens/rules/rule-window';
import { ruleRows, toggleRule } from '../../../services/response-rules/rule-rows';
import { effectiveResponseRules, type ResponseRule } from '../../../services/response-rules/response-rules';
import { dbmnRulesOf, responseRulesLookup } from '../../../services/response-rules/response-rules-lookup';
import { APIEndpointManager } from '../../../apiEndpointManager';
import { SystemManager } from '../../../systemManager';
import { memoryStoreContext } from '../../../platform/memory/memory-store-context';
import { pagingRuleFrom } from '../../../screens/rules/paging-fields';
import { pagingRuleOf, type PagingRule } from '../../../services/pagination/paging-rule';
import type { SystemConfig } from '../../../data-loading/system-schema';

const sysRule: ResponseRule = { id: 'sys-a', when: '@success=false', flag: 'error', enabled: true, reason: '@message' };
const dbmnRule: ResponseRule = { id: 'dbmn-a', when: '@exceptions!=blank', flag: 'error', enabled: true };

describe('Rules lists (#62)', () => {
    describe('rows', () => {
        it('an endpoint lists its own rules, then its System\'s, then DBMN\'s; only its own are its to change', () => {
            const own: ResponseRule = { id: 'ep-a', when: '@FailedCount>0', flag: 'warning', enabled: true };
            const rows = ruleRows({ endpoint: { name: 'items', rules: [own] }, system: { name: 'erp', rules: [sysRule] }, dbmn: [dbmnRule] });
            expect(rows.map(r => [r.id, r.place, r.own])).to.deep.equal([['ep-a', 'endpoint', true], ['sys-a', 'system', false], ['dbmn-a', 'dbmn', false]]);
        });

        it('a rule turned off here shows as the rule above, off, with no row of its own; and the run leaves it out', () => {
            const endpointRules = toggleRule([], sysRule, false);
            expect(endpointRules).to.have.length(1);
            expect(endpointRules[0]).to.include({ overrides: 'sys-a', enabled: false, when: sysRule.when });
            const rows = ruleRows({ endpoint: { name: 'items', rules: endpointRules }, system: { name: 'erp', rules: [sysRule] } });
            expect(rows).to.have.length(1);
            expect(rows[0]).to.include({ id: 'sys-a', enabled: false, overriddenHere: false });
            expect(effectiveResponseRules(endpointRules, [sysRule])).to.deep.equal([]);
            // turned on again: the turn-off goes
            expect(toggleRule(endpointRules, sysRule, false)).to.deep.equal([]);
        });

        it('an override shows on its own row, and the rule it overrides says so', () => {
            const override: ResponseRule = { id: 'ov', when: '@exceptions.messageKey=Validation', flag: 'warning', enabled: true, overrides: 'dbmn-a' };
            const rows = ruleRows({ system: { name: 'erp', rules: [override] }, dbmn: [dbmnRule] });
            expect(rows.find(r => r.id === 'ov')).to.include({ overridesWhen: '@exceptions!=blank', own: true });
            expect(rows.find(r => r.id === 'dbmn-a')).to.include({ overriddenHere: true, own: false });
        });

        it('DBMN\'s rules come from a Standard System\'s configuration only', () => {
            expect(dbmnRulesOf({ scope: 'global', config: { responseRules: [dbmnRule, { when: '' }] } })).to.deep.equal([{ ...dbmnRule, fromDbmn: true }]);
            expect(dbmnRulesOf({ config: { responseRules: [dbmnRule] } })).to.deep.equal([]);
        });
    });

    describe('the rule window\'s help', () => {
        it('offers a response\'s fields as rule lines, and its text fields as reasons', () => {
            const { rules, paths } = fieldLines(JSON.stringify({ success: true, data: { FailedCount: 1 }, messages: [{ Description: 'bad item' }, { Description: 'x' }] }));
            expect(rules).to.include.members(['@success=true', '@data.FailedCount>0', '@messages.Description="bad item"']);
            expect(paths).to.deep.equal(['@messages.Description']);
        });

        it('Try says how many of the run\'s responses the rule finds', () => {
            const bodies = [{ FailedCount: 1 }, { FailedCount: 0 }, { FailedCount: 2 }];
            expect(tryWords('@FailedCount>0', bodies)).to.equal('Finds 2 of the 3 answered responses in this run.');
            expect(tryWords('@FailedCount>5', bodies)).to.equal('Finds none of the 3 answered responses in this run.');
            expect(tryWords('@FailedCount>=0', bodies)).to.match(/^Finds all 3/);
            expect(tryWords('@x=1', [])).to.match(/no answered responses/);
        });
    });

    describe('the host', () => {
        let endpoints: APIEndpointManager;
        let systems: SystemManager;
        let host: RulesHost;
        let posted: Array<Record<string, unknown>>;
        let answers: Array<(spec: DbmnModalSpec) => Promise<DbmnModalResult>>;
        let endpointId: string;
        let systemId: string;

        /** Fills the window's fields and presses its Save (or the confirm's Delete). */
        const press = (fields: Record<string, string>, action = 'save') => async (spec: DbmnModalSpec): Promise<DbmnModalResult> => {
            const values = { ...Object.fromEntries((spec.fields || []).map(f => [f.id, f.value || ''])), ...fields };
            const a = spec.actions.find(x => x.id === action)!;
            if (a.onSubmit) await a.onSubmit(values);
            return { actionId: action, fields: values };
        };
        const lastView = () => posted.filter(m => m.type === 'rules.view').pop()!.view as RulesView;

        beforeEach(async () => {
            const context = memoryStoreContext();
            endpoints = new APIEndpointManager(context);
            systems = new SystemManager(context);
            const system = await systems.addSystem({ name: 'erp', rules: [sysRule] });
            systemId = system.id;
            const endpoint = await endpoints.addEndpoint({ name: 'items', path: '/items', method: 'POST', systemId });
            endpointId = endpoint.id;
            posted = [];
            answers = [];
            host = new RulesHost({
                endpoints,
                systems,
                showModal: spec => answers.shift()!(spec),
                post: m => posted.push(m),
                toast: { info: () => undefined, warn: () => undefined, error: m => { throw new Error(m); } }
            });
        });

        it('sends an endpoint\'s list, and a System\'s with its page\'s summary', async () => {
            expect(await host.handle({ type: 'rules.get', endpointId })).to.equal(true);
            expect(lastView().scope).to.equal('endpoint');
            expect(lastView().rows.map(r => r.id)).to.deep.equal(['sys-a']);
            await host.handle({ type: 'rules.get', systemId });
            expect(lastView()).to.deep.include({ scope: 'system' });
            expect(lastView().system).to.deep.equal({ id: lastView().system?.id, name: 'erp', standard: false });
            expect(await host.handle({ type: 'something.else' })).to.equal(false);
        });

        it('new rule on the endpoint, then the run checks it with the System\'s', async () => {
            answers.push(press({ when: '@FailedCount>0', flag: 'warning' }));
            await host.handle({ type: 'rules.act', endpointId, action: 'new' });
            const rules = await responseRulesLookup(endpoints, systems, 0).rulesFor(endpointId);
            expect(rules.map(r => [r.rule.when, r.source])).to.deep.equal([['@FailedCount>0', 'endpoint'], ['@success=false', 'system']]);
            expect(lastView().rows.map(r => r.place)).to.deep.equal(['endpoint', 'system']);
        });

        it('turns the System\'s rule off for this endpoint only', async () => {
            await host.handle({ type: 'rules.act', endpointId, action: 'toggle', id: 'sys-a' });
            expect(await responseRulesLookup(endpoints, systems, 0).rulesFor(endpointId)).to.deep.equal([]);
            expect((await systems.getSystem(systemId))!.rules).to.deep.equal([sysRule]);
            expect(lastView().rows).to.have.length(1);
            expect(lastView().rows[0]).to.include({ id: 'sys-a', enabled: false });
        });

        it('overrides the System\'s rule here; changes and deletes the endpoint\'s own', async () => {
            answers.push(press({ when: '@success=false @code!=200' }));
            await host.handle({ type: 'rules.act', endpointId, action: 'override', id: 'sys-a' });
            let rules = await responseRulesLookup(endpoints, systems, 0).rulesFor(endpointId);
            expect(rules.map(r => r.rule.when)).to.deep.equal(['@success=false @code!=200']);
            const own = rules[0].rule.id;

            answers.push(press({ flag: 'warning' }));
            await host.handle({ type: 'rules.act', endpointId, action: 'change', id: own });
            rules = await responseRulesLookup(endpoints, systems, 0).rulesFor(endpointId);
            expect(rules[0].rule).to.include({ id: own, flag: 'warning', overrides: 'sys-a' });

            answers.push(press({}, 'delete'));
            await host.handle({ type: 'rules.act', endpointId, action: 'delete', id: own });
            rules = await responseRulesLookup(endpoints, systems, 0).rulesFor(endpointId);
            expect(rules.map(r => r.rule.id)).to.deep.equal(['sys-a']);
            expect((await endpoints.getEndpoint(endpointId))!.responseRules).to.equal(undefined);
        });

        describe('paging', () => {
            const rule: PagingRule = { pageField: 'page', firstPage: 0, sizeField: 'size', totalPath: 'header.totalCount', sizePath: 'header.size' };

            const fields = (over: Record<string, string> = {}) => ({
                pageField: 'page', firstPage: '0', sizeField: 'size', totalPath: 'header.totalCount', sizePath: 'header.size', pageSize: '', ...over
            });

            it('what the Rules tab\'s fields make', () => {
                expect(pagingRuleFrom(fields())).to.deep.equal(rule);
                expect(pagingRuleFrom(fields({ pageSize: '500' }))).to.deep.include({ pageSize: 500 });
                expect(pagingRuleFrom({ pageField: ' page ', firstPage: '1', sizeField: 'size', totalPath: 'meta.total', sizePath: '' }))
                    .to.deep.equal({ pageField: 'page', firstPage: 1, sizeField: 'size', totalPath: 'meta.total' });
                expect(pagingRuleFrom(fields({ firstPage: '2' })), 'first page 2').to.equal(undefined);
                expect(pagingRuleFrom(fields({ firstPage: '' })), 'no first page').to.equal(undefined);
                expect(pagingRuleFrom(fields({ totalPath: '' })), 'no total').to.equal(undefined);
                expect(pagingRuleFrom(fields({ pageSize: '2.5' })), 'a page size of 2.5').to.equal(undefined);
            });

            it('a System\'s list carries its paging; set, changed, then removed, with no window', async () => {
                await host.handle({ type: 'rules.get', systemId });
                expect(lastView().paging).to.deep.equal({ own: false, dbmn: false });
                await host.handle({ type: 'rules.act', systemId, action: 'pagingSave', fields: fields() });
                expect((await systems.getSystem(systemId))!.paging).to.deep.equal(rule);
                expect(lastView().paging).to.deep.equal({ rule, own: true, dbmn: false });
                await host.handle({ type: 'rules.act', systemId, action: 'pagingSave', fields: fields({ firstPage: '1', pageSize: '500' }) });
                expect((await systems.getSystem(systemId))!.paging).to.deep.include({ firstPage: 1, pageSize: 500 });
                await host.handle({ type: 'rules.act', systemId, action: 'pagingReset' });
                expect((await systems.getSystem(systemId))!.paging).to.equal(undefined);
                expect(lastView().paging).to.deep.equal({ own: false, dbmn: false });
                expect(answers, 'no window was opened').to.have.length(0);
            });

            it('fields that make no rule are refused and nothing is saved', async () => {
                const errors: string[] = [];
                const h = new RulesHost({ endpoints, systems, showModal: spec => answers.shift()!(spec), post: m => posted.push(m),
                    toast: { info: () => undefined, warn: () => undefined, error: m => { errors.push(m); } } });
                await h.handle({ type: 'rules.act', systemId, action: 'pagingSave', fields: fields({ totalPath: '' }) });
                expect(errors[0]).to.match(/where the total is/);
                expect((await systems.getSystem(systemId))!.paging).to.equal(undefined);
            });

            it('on a Standard System: the user\'s own over DBMN\'s, kept as theirs; Use DBMN\'s takes it away', async () => {
                const dbmn: PagingRule = { ...rule, totalPath: 'meta.total', pageSize: 500 };
                const standard = { id: 'std-1', name: 'wms', scope: 'global', config: { paging: dbmn }, createdAt: 1 } as SystemConfig;
                systems.setGlobalSystems({ getAll: () => [standard], onChanged: () => ({ dispose: () => undefined }) });
                await host.handle({ type: 'rules.get', systemId: 'std-1' });
                expect(lastView().paging).to.deep.equal({ rule: dbmn, own: false, dbmn: true });
                await host.handle({ type: 'rules.act', systemId: 'std-1', action: 'pagingSave', fields: fields() });
                expect(pagingRuleOf(await systems.getSystem('std-1'))).to.deep.include({ totalPath: 'header.totalCount' });
                expect(lastView().paging).to.deep.include({ own: true, dbmn: true });
                await host.handle({ type: 'rules.act', systemId: 'std-1', action: 'pagingReset' });
                expect(pagingRuleOf(await systems.getSystem('std-1'))).to.deep.equal(dbmn);
            });

            it('an endpoint\'s list has no paging, and can\'t set it', async () => {
                await host.handle({ type: 'rules.get', endpointId });
                expect(lastView()).to.not.have.property('paging');
                const errors: string[] = [];
                const h = new RulesHost({ endpoints, systems, showModal: spec => answers.shift()!(spec), post: m => posted.push(m),
                    toast: { info: () => undefined, warn: () => undefined, error: m => { errors.push(m); } } });
                await h.handle({ type: 'rules.act', endpointId, action: 'pagingSave', fields: fields() });
                expect(errors[0]).to.match(/Rules tab/);
            });
        });

        it('a System\'s list: change and delete its rules', async () => {
            answers.push(press({ when: '@success=false,@ok=false' }));
            await host.handle({ type: 'rules.act', systemId, action: 'change', id: 'sys-a' });
            expect((await systems.getSystem(systemId))!.rules![0]).to.include({ id: 'sys-a', when: '@success=false,@ok=false' });
            answers.push(press({}, 'cancel'));
            await host.handle({ type: 'rules.act', systemId, action: 'delete', id: 'sys-a' });
            expect((await systems.getSystem(systemId))!.rules).to.have.length(1);
            answers.push(press({}, 'delete'));
            await host.handle({ type: 'rules.act', systemId, action: 'delete', id: 'sys-a' });
            expect((await systems.getSystem(systemId))!.rules || []).to.deep.equal([]);
        });
    });
    it('Try says what the reason reads in the response, found by its name (#62)', () => {
        const sample = { success: false, messages: { Message: [{ Type: 'ERROR', Description: 'Not authorized' }] } };
        const rule = (reason?: string) => ({ id: 'r', when: '@success=false', flag: 'error' as const, enabled: true, ...(reason ? { reason } : {}) });
        expect(reasonNote(rule('@Description'), sample)).to.deep.equal({ reason: 'In this response it reads: Not authorized' });
        expect(reasonNote(rule('@Nothing'), sample)).to.deep.equal({ reason: "@Nothing isn't in this response." });
        expect(reasonNote(rule(), sample)).to.deep.equal({});
        expect(reasonNote(rule('@Description'), undefined)).to.deep.equal({});
    });
});
