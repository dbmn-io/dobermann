// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #62: response rules in an export. An endpoint's own go with it; a System's go when the user ticks
 * "Include <system>'s rules", and on import the System here is offered only the rules it lacks, and
 * gets only the ones the user chose.
 */
import { expect } from 'chai';
import { describe, it, beforeEach } from 'mocha';
import * as JSZip from 'jszip';
import { ImportExportService } from '../../../services/import-export/import-export.service';
import { createImportExportScreen } from '../../../screens/import-export/import-export.screen';
import { DbmnModalResult, DbmnModalSpec } from '../../../screens/modal.types';
import { APIEndpointConfig } from '../../../apiConfigManager';
import { EnvironmentConfig } from '../../../environmentManager';
import { SystemConfig } from '../../../data-loading/system-schema';
import { ResponseRule } from '../../../services/response-rules/response-rules';
import {
    chosenRules, matchSystem, missingRules, planSystemRuleImports, systemRulesForExport, systemRulesModal
} from '../../../services/import-export/system-rules';

const rule = (id: string, when: string, flag: 'error' | 'warning' = 'error'): ResponseRule => ({ id, when, flag, enabled: true });
const failed = rule('r-failed', '@data.FailedCount>0');
const notOk = rule('r-success', '@success=false', 'warning');
const own = rule('r-own', '@status=REJECTED');

describe('System rules in an export (#62): the pure part', () => {
    it('a rule is already there by its id, or by the same when and flag', () => {
        const here = [rule('other-id', '@data.FailedCount>0')];
        expect(missingRules([failed, notOk], here).map(r => r.id)).to.deep.equal(['r-success']);
        // the same `when` flagged the other way is a different rule
        expect(missingRules([rule('x', '@data.FailedCount>0', 'warning')], here)).to.have.length(1);
        expect(missingRules([failed], [rule('r-failed', '@something else')])).to.deep.equal([]);
    });

    it('matches the System here by id, else by name with case ignored', () => {
        const here = [{ id: 'a', name: 'WMS' }, { id: 'b', name: 'TMS' }];
        expect(matchSystem({ id: 'b', name: 'WMS' }, here)?.id).to.equal('b');
        expect(matchSystem({ id: 'zz', name: 'wms' }, here)?.id).to.equal('a');
        expect(matchSystem({ id: 'zz', name: 'other' }, here)).to.equal(undefined);
    });

    it('exports only the Systems asked for, that an item is on, that have rules', () => {
        const systems = [
            { id: 'wms', name: 'WMS', rules: [failed] },
            { id: 'tms', name: 'TMS', rules: [notOk] },
            { id: 'none', name: 'Empty', rules: [] }
        ];
        expect(systemRulesForExport(systems, ['wms', 'tms', 'none'], ['wms', 'none']).map(s => s.name)).to.deep.equal(['WMS']);
    });

    it('offers each matching System only what it lacks; nothing for a System not here', () => {
        const offers = planSystemRuleImports(
            [{ id: 'theirs', name: 'WMS', rules: [failed, notOk] }, { id: 'x', name: 'Elsewhere', rules: [failed] }],
            [{ id: 'mine', name: 'wms', rules: [failed] }]
        );
        expect(offers).to.deep.equal([{ systemId: 'mine', systemName: 'wms', rules: [notOk] }]);
    });

    it('asks with one pick per rule, and adds only those left on Add, and none on Skip', () => {
        const offer = { systemId: 'mine', systemName: 'WMS', rules: [failed, notOk] };
        const spec = systemRulesModal(offer);
        expect(spec.title).to.equal('Import: WMS has rules you don\'t');
        expect(spec.fields!.map(f => [f.type, f.label, f.value])).to.deep.equal([
            ['choices', '@data.FailedCount>0  ·  Error', 'add'], ['choices', '@success=false  ·  Warning', 'add']]);
        expect(spec.actions.map(a => a.id)).to.deep.equal(['skip', 'add']);
        expect(chosenRules(offer, { actionId: 'add', fields: { rule0: 'skip', rule1: 'add' } })).to.deep.equal([notOk]);
        expect(chosenRules(offer, { actionId: 'skip', fields: { rule0: 'add', rule1: 'add' } })).to.deep.equal([]);
        expect(chosenRules(offer, { actionId: 'dismiss', fields: {} })).to.deep.equal([]);
    });
});

describe('System rules in an export (#62): exported, then imported', () => {
    let endpoints: APIEndpointConfig[];
    let environments: EnvironmentConfig[];
    let systems: SystemConfig[];
    let saved: Uint8Array | undefined;
    let service: ImportExportService;

    const makeService = () => {
        const endpointManager = {
            getAllEndpoints: async () => endpoints,
            addEndpoint: async (e: APIEndpointConfig) => { const made = { ...e, id: `new${endpoints.length}` }; endpoints.push(made); return made; },
            updateEndpoint: async (id: string, e: Partial<APIEndpointConfig>) => { endpoints = endpoints.map(x => (x.id === id ? { ...x, ...e } : x)); }
        };
        const environmentManager = {
            getAllEnvironments: async () => environments,
            addEnvironment: async (e: EnvironmentConfig) => { const made = { ...e, id: `env${environments.length}` }; environments.push(made); return made; },
            updateEnvironment: async () => undefined
        };
        const systemStore = {
            getAllSystems: async () => systems,
            addSystem: async (s: Partial<SystemConfig>) => { const made = { createdAt: 0, ...s } as SystemConfig; systems.push(made); return made; },
            updateSystem: async (id: string, updates: Partial<SystemConfig>) => {
                systems = systems.map(s => (s.id === id ? { ...s, ...updates } : s));
                return systems.find(s => s.id === id)!;
            }
        };
        const logger = { info() {}, error() {}, debug() {}, warn() {} };
        return new ImportExportService(endpointManager, environmentManager, null, { extension: { packageJSON: { version: '0.0.0-test' } } }, logger as never,
            { save: async request => { saved = request.data; return { saved: true, path: '/tmp/x.dbmn.zip' }; } }, systemStore);
    };

    beforeEach(() => {
        endpoints = [{ id: 'ep', name: 'Create order', path: '/orders', method: 'POST', headers: {}, queryParams: {}, systemId: 'wms', responseRules: [own] }];
        environments = [{ id: 'env', name: 'Staging', baseUrl: 'https://example.test', systemId: 'wms' } as EnvironmentConfig];
        systems = [{ id: 'wms', name: 'WMS', createdAt: 0, rules: [failed, notOk] }, { id: 'tms', name: 'TMS', createdAt: 0, rules: [failed] }];
        saved = undefined;
        service = makeService();
    });

    const exportFile = async (systemRules?: string[], ids = { endpoints: ['ep'], environments: [] as string[] }) => {
        const result = await service.exportToZip({ ...ids, includeConsoleSettings: false, filename: 'x', systemRules });
        expect(result.success).to.equal(true);
        return { result, zip: await JSZip.loadAsync(saved!) };
    };

    it('carries the endpoint\'s own rules, and its System\'s only when asked', async () => {
        const without = await exportFile();
        expect(without.zip.file('systems.json')).to.equal(null);
        const file = JSON.parse(await without.zip.file('endpoints.json')!.async('string'));
        expect(file.endpoints[0].responseRules).to.deep.equal([own]);

        // (TMS is asked for, but nothing exported is on it)
        const withRules = await exportFile(['wms', 'tms']);
        expect(withRules.result.systemRules).to.deep.equal([{ name: 'WMS', rules: 2 }]);
        const carried = JSON.parse(await withRules.zip.file('systems.json')!.async('string'));
        expect(carried.systems).to.deep.equal([{ id: 'wms', name: 'WMS', rules: [failed, notOk] }]);
    });

    it('an environment on the System carries the rules too', async () => {
        const { zip } = await exportFile(['wms'], { endpoints: [], environments: ['env'] });
        expect(JSON.parse(await zip.file('systems.json')!.async('string')).systems[0].name).to.equal('WMS');
    });

    it('on import, offers a System here only the rules it lacks, and adds only those, keeping its own', async () => {
        await exportFile(['wms']);
        // here, WMS has only one of them, changed: it stays as it is
        const mine = { ...failed, reason: '@messages' };
        systems = [{ id: 'other-id', name: 'wms', createdAt: 0, rules: [mine] }];
        const pkg = await service.parseImportFile(saved!);
        const offers = await service.systemRulesToOffer(pkg);
        expect(offers).to.deep.equal([{ systemId: 'other-id', systemName: 'wms', rules: [notOk] }]);
        expect(await service.addSystemRules('other-id', [notOk, failed])).to.deep.equal([notOk]);
        expect(systems[0].rules).to.deep.equal([mine, notOk]);
        expect(await service.systemRulesToOffer(pkg)).to.deep.equal([]);
    });

    describe('the screen', () => {
        let asked: DbmnModalSpec[];
        let answer: DbmnModalResult;
        let posted: Array<Record<string, unknown>>;

        const screenFor = (showModal: boolean) => createImportExportScreen({
            post: m => posted.push(m), service, endpoints: async () => endpoints, environments: async () => environments,
            systems: async () => systems.map(s => ({ id: s.id, name: s.name, rules: s.rules?.length ?? 0 })), activeSystemId: async () => 'wms',
            ...(showModal ? { showModal: async (spec: DbmnModalSpec) => { asked.push(spec); return answer; } } : {})
        });
        const importInto = async (screen: ReturnType<typeof createImportExportScreen>) => {
            await screen.handle({ type: 'importExport', action: 'file', name: 'x.dbmn.zip', base64: Buffer.from(saved!).toString('base64') });
            const review = posted.find(m => m.event === 'review') as { rows: Array<{ id: string }> };
            posted = [];
            await screen.handle({ type: 'importExport', action: 'import', ids: review.rows.map(r => r.id) });
            return posted.find(m => m.event === 'imported') as { rulesAdded: Array<{ system: string; rules: number }> };
        };

        beforeEach(() => { asked = []; posted = []; answer = { actionId: 'add', fields: {} }; });

        it('state gives each System\'s rule count; export sends the Systems ticked', async () => {
            const screen = screenFor(true);
            await screen.handle({ type: 'importExport', action: 'ready' });
            expect((posted[0].systems as Array<{ name: string; rules: number }>).map(s => [s.name, s.rules])).to.deep.equal([['WMS', 2], ['TMS', 1]]);
            posted = [];
            await screen.handle({ type: 'importExport', action: 'export', endpoints: ['ep'], environments: [], systemRules: ['wms'] });
            expect(posted.find(m => m.event === 'exported')).to.deep.include({ systemRules: [{ name: 'WMS', rules: 2 }] });
        });

        it('asks before adding to a System here, and adds only the rules left ticked', async () => {
            await exportFile(['wms']);
            systems = [{ id: 'wms', name: 'WMS', createdAt: 0, rules: [rule('mine', '@x=1')] }];
            answer = { actionId: 'add', fields: { rule0: 'skip', rule1: 'add' } };
            const imported = await importInto(screenFor(true));
            expect(asked).to.have.length(1);
            expect(asked[0].body).to.equal('Your WMS keeps its own rules. Choose the ones to add to it:');
            expect(systems[0].rules!.map(r => r.id)).to.deep.equal(['mine', 'r-success']);
            expect(imported.rulesAdded).to.deep.equal([{ system: 'WMS', rules: 1 }]);
        });

        it('Skip adds nothing; with no way to ask, nothing is added either', async () => {
            await exportFile(['wms']);
            systems = [{ id: 'wms', name: 'WMS', createdAt: 0 }];
            answer = { actionId: 'skip', fields: {} };
            expect((await importInto(screenFor(true))).rulesAdded).to.deep.equal([]);
            expect(await importInto(screenFor(false))).to.deep.include({ rulesAdded: [] });
            expect(systems[0].rules).to.equal(undefined);
        });

        it('a System the import creates takes the file\'s rules without asking', async () => {
            await exportFile(['wms']);
            systems = [];
            endpoints = [];
            const imported = await importInto(screenFor(true));
            expect(asked).to.have.length(0);
            expect(systems.map(s => [s.name, s.rules?.map(r => r.id)])).to.deep.equal([['WMS', ['r-failed', 'r-success']]]);
            expect(imported.rulesAdded).to.deep.equal([{ system: 'WMS', rules: 2 }]);
            // and the endpoint keeps its own rule
            expect(endpoints[0].responseRules).to.deep.equal([own]);
        });
    });
});
