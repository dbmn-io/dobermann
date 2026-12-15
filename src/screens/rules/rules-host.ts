// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #62: the host side of a rules list (shared/dbmn-rules.js), for every screen that shows one: the
 * endpoint editor (the endpoint's rules, its System's and DBMN's), the System page and the
 * environment editor (a System's and DBMN's). A screen hands its messages here first:
 *
 *   page → host  { type: 'rules.get', endpointId?, systemId? }
 *   page → host  { type: 'rules.act', endpointId?, systemId?, action: 'new'|'change'|'toggle'|'delete'|'override', id? }
 *   host → page  { type: 'rules.view', endpointId?, systemId?, view: RulesView }
 *
 * With an endpoint id the list is the endpoint's; with only a System id it is the System's.
 * Every change is saved at once, where the rule lives, and the list is sent again.
 *
 * Portable: no vscode; the records, the modal and the toasts come from the host.
 */
import type { DbmnModalSpec, DbmnModalResult } from '../modal.types';
import { readResponseRules, type ResponseRule } from '../../services/response-rules/response-rules';
import { dbmnRulesOf, type RulesSystem } from '../../services/response-rules/response-rules-lookup';
import { deleteRule, ruleRows, saveRule, toggleRule, type RuleRow, type RulePlace } from '../../services/response-rules/rule-rows';
import { openRuleWindow, type RulePlaceOption } from './rule-window';

interface RulesEndpoint { id: string; name: string; systemId?: string; responseRules?: unknown }
interface RulesSystemRecord extends RulesSystem {
    id: string;
    name: string;
    description?: string;
    treeTrimPrefix?: string;
    defaultEnvironmentId?: string;
}

export interface RulesHostDeps {
    endpoints: {
        getEndpoint(id: string): Promise<RulesEndpoint | undefined>;
        updateEndpoint(id: string, updates: { responseRules: ResponseRule[] }): Promise<unknown>;
        getAllEndpoints?(): Promise<Array<{ systemId?: string }>>;
    };
    systems?: {
        getSystem(id: string): Promise<RulesSystemRecord | undefined>;
        updateSystem(id: string, updates: { rules: ResponseRule[] }): Promise<unknown>;
    };
    environments?: { getAllEnvironments(): Promise<Array<{ id: string; name: string; systemId?: string }>> };
    showModal(spec: DbmnModalSpec): Promise<DbmnModalResult>;
    post(message: Record<string, unknown>): void;
    toast: { info(message: string): void; warn(message: string): void; error(message: string): void };
}

/** What a System page shows about its System beside the rules. */
export interface RulesSystemSummary {
    id: string;
    name: string;
    description?: string;
    treeTrimPrefix?: string;
    defaultEnvironment?: string;
    standard: boolean;
    endpoints?: number;
    environments?: number;
}

export interface RulesView {
    scope: 'endpoint' | 'system';
    endpoint?: { id: string; name: string };
    system?: RulesSystemSummary;
    rows: RuleRow[];
}

interface Where { endpointId?: string; systemId?: string }

interface Loaded {
    endpoint?: RulesEndpoint;
    system?: RulesSystemRecord;
    endpointRules: ResponseRule[];
    systemRules: ResponseRule[];
    dbmn: ResponseRule[];
}

export class RulesHost {
    constructor(private readonly deps: RulesHostDeps) {}

    /** Handles a rules message; false when the message isn't one. */
    async handle(message: Record<string, unknown>): Promise<boolean> {
        if (message.type !== 'rules.get' && message.type !== 'rules.act') return false;
        const where: Where = {
            endpointId: typeof message.endpointId === 'string' && message.endpointId ? message.endpointId : undefined,
            systemId: typeof message.systemId === 'string' && message.systemId ? message.systemId : undefined
        };
        try {
            if (message.type === 'rules.act') {
                await this.act(where, String(message.action || ''), typeof message.id === 'string' ? message.id : undefined);
            }
            await this.send(where);
        } catch (error) {
            this.deps.toast.error(`Rules: ${error instanceof Error ? error.message : String(error)}`);
        }
        return true;
    }

    async send(where: Where): Promise<void> {
        const loaded = await this.load(where);
        this.deps.post({ type: 'rules.view', ...where, view: await this.view(loaded) });
    }

    private async load(where: Where): Promise<Loaded> {
        const endpoint = where.endpointId ? await this.deps.endpoints.getEndpoint(where.endpointId) : undefined;
        const systemId = endpoint ? endpoint.systemId : where.systemId;
        const system = systemId && this.deps.systems ? await this.deps.systems.getSystem(systemId) : undefined;
        return {
            endpoint,
            system,
            endpointRules: readResponseRules(endpoint?.responseRules),
            systemRules: readResponseRules(system?.rules),
            dbmn: dbmnRulesOf(system)
        };
    }

    private async view(loaded: Loaded): Promise<RulesView> {
        const { endpoint, system } = loaded;
        const rows = ruleRows({
            ...(endpoint ? { endpoint: { name: endpoint.name, rules: loaded.endpointRules } } : {}),
            ...(system ? { system: { name: system.name, rules: loaded.systemRules } } : {}),
            dbmn: loaded.dbmn
        });
        return {
            scope: endpoint ? 'endpoint' : 'system',
            ...(endpoint ? { endpoint: { id: endpoint.id, name: endpoint.name } } : {}),
            ...(system ? { system: await this.summary(system) } : {}),
            rows
        };
    }

    private async summary(system: RulesSystemRecord): Promise<RulesSystemSummary> {
        const environments = await this.deps.environments?.getAllEnvironments().catch(() => undefined);
        const endpoints = await this.deps.endpoints.getAllEndpoints?.().catch(() => undefined);
        const defaultEnvironment = environments?.find(e => e.id === system.defaultEnvironmentId)?.name;
        return {
            id: system.id,
            name: system.name,
            ...(system.description ? { description: system.description } : {}),
            ...(system.treeTrimPrefix ? { treeTrimPrefix: system.treeTrimPrefix } : {}),
            ...(defaultEnvironment ? { defaultEnvironment } : {}),
            standard: system.scope === 'global',
            ...(endpoints ? { endpoints: endpoints.filter(e => e.systemId === system.id).length } : {}),
            ...(environments ? { environments: environments.filter(e => e.systemId === system.id).length } : {})
        };
    }

    private async act(where: Where, action: string, id: string | undefined): Promise<void> {
        const loaded = await this.load(where);
        const here: RulePlace = loaded.endpoint ? 'endpoint' : 'system';
        if (here === 'system' && !loaded.system) throw new Error('that System is not saved here');
        const hereName = here === 'endpoint' ? loaded.endpoint!.name : loaded.system!.name;
        const hereRules = here === 'endpoint' ? loaded.endpointRules : loaded.systemRules;
        const saveHere = (rules: ResponseRule[]) => this.save(loaded, here, rules);
        const all: Array<{ rule: ResponseRule; place: RulePlace }> = [
            ...loaded.endpointRules.map(rule => ({ rule, place: 'endpoint' as const })),
            ...loaded.systemRules.map(rule => ({ rule, place: 'system' as const })),
            ...loaded.dbmn.map(rule => ({ rule, place: 'dbmn' as const }))
        ];
        const found = id ? all.find(r => r.rule.id === id) : undefined;
        if (action !== 'new' && !found) throw new Error('that rule is no longer there');

        switch (action) {
            case 'new': {
                const places: RulePlaceOption[] = [
                    { value: here, label: hereName, description: here === 'endpoint' ? 'This endpoint only' : `Every endpoint of ${hereName}` },
                    ...(here === 'endpoint' && loaded.system ? [{ value: 'system', label: loaded.system.name, description: `Every endpoint of ${loaded.system.name}` }] : [])
                ];
                const saved = await openRuleWindow(spec => this.deps.showModal(spec), {
                    title: 'New rule', places, place: here,
                    save: (rule, place) => this.save(loaded, place as RulePlace, saveRule(place === 'system' ? loaded.systemRules : loaded.endpointRules, rule))
                });
                if (saved) this.deps.toast.info(`Rule saved on ${saved.place === 'system' ? loaded.system!.name : hereName}. It flags responses from the next run on.`);
                return;
            }
            case 'change': {
                const { rule, place } = found!;
                if (place === 'dbmn') throw new Error('a rule DBMN ships can be turned off or overridden, not changed');
                const name = place === 'system' ? loaded.system!.name : loaded.endpoint!.name;
                const intro = place === 'system' && here === 'endpoint' ? `This rule is ${name}'s: changing it changes it for every endpoint of ${name}.` : undefined;
                await openRuleWindow(spec => this.deps.showModal(spec), {
                    title: 'Change rule', start: rule, places: [{ value: place, label: name, description: '' }], ...(intro ? { intro } : {}),
                    save: r => this.save(loaded, place, saveRule(place === 'system' ? loaded.systemRules : loaded.endpointRules, r))
                });
                return;
            }
            case 'override': {
                const { rule, place } = found!;
                if (place === here) throw new Error('a rule saved here is changed, not overridden');
                const from = place === 'dbmn' ? 'DBMN' : loaded.system!.name;
                const saved = await openRuleWindow(spec => this.deps.showModal(spec), {
                    title: `Override ${from}'s rule`,
                    intro: `Saved on ${hereName}, this rule is checked there in place of ${from}'s. ${from}'s rule stays as it is everywhere else.`,
                    start: { when: rule.when, reason: rule.reason, flag: rule.flag, overrides: rule.id },
                    places: [{ value: here, label: hereName, description: '' }],
                    save: r => saveHere(saveRule(hereRules, r))
                });
                if (saved) this.deps.toast.info(`Override saved on ${hereName}.`);
                return;
            }
            case 'toggle': {
                // Saved here: its own on/off. From above: a turn-off saved here, added or taken away.
                const { rule, place } = found!;
                await saveHere(toggleRule(hereRules, rule, place === here));
                return;
            }
            case 'delete': {
                const { rule, place } = found!;
                if (place !== here) throw new Error('only a rule saved here can be deleted here');
                const answer = await this.deps.showModal({
                    title: 'Delete this rule?',
                    body: `${rule.when}\n\nResponses it finds are no longer flagged from the next run on. Runs already made keep their flags.`,
                    actions: [{ id: 'cancel', label: 'Cancel', variant: 'secondary' }, { id: 'delete', label: 'Delete rule', variant: 'danger' }],
                    size: 'sm'
                });
                if (answer.actionId !== 'delete') return;
                // A rule overriding this one stays: it overrides nothing then, and is checked as any rule
                await saveHere(deleteRule(hereRules, rule.id));
                return;
            }
            default:
                throw new Error(`unknown action "${action}"`);
        }
    }

    private async save(loaded: Loaded, place: RulePlace, rules: ResponseRule[]): Promise<void> {
        if (place === 'endpoint' && loaded.endpoint) {
            await this.deps.endpoints.updateEndpoint(loaded.endpoint.id, { responseRules: rules });
            loaded.endpointRules = rules;
        } else if (place === 'system' && loaded.system && this.deps.systems) {
            await this.deps.systems.updateSystem(loaded.system.id, { rules });
            loaded.systemRules = rules;
        } else {
            throw new Error('there is nowhere here to save the rule');
        }
    }
}
