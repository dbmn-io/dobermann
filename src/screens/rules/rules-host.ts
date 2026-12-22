// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #62: the host side of a rules list (shared/dbmn-rules.js), for every screen that shows one: the
 * endpoint editor (the endpoint's rules, its System's and DBMN's), the environment editor (a
 * System's and DBMN's) and the Console's Rules window. There is no System page (James, 2026-12-20). A screen hands its messages here first:
 *
 *   page → host  { type: 'rules.get', endpointId?, systemId? }
 *   page → host  { type: 'rules.act', endpointId?, systemId?, action: 'new'|'change'|'toggle'|'delete'|'override', id? }
 *   page → host  { type: 'rules.act', systemId, action: 'pagingSave', fields } | { …, action: 'pagingReset' }
 *                (the System's paging rule, on the environment's Rules tab: a rule set where the others are)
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
import { pagingRuleFrom } from './paging-fields';
import { dbmnPagingRuleOf, pagingRuleOf, readPagingRule, type PagingRule } from '../../services/pagination/paging-rule';

interface RulesEndpoint { id: string; name: string; systemId?: string; responseRules?: unknown }
interface RulesSystemRecord extends RulesSystem {
    id: string;
    name: string;
    description?: string;
    treeTrimPrefix?: string;
    defaultEnvironmentId?: string;
    paging?: unknown;
}

export interface RulesHostDeps {
    endpoints: {
        getEndpoint(id: string): Promise<RulesEndpoint | undefined>;
        updateEndpoint(id: string, updates: { responseRules: ResponseRule[] }): Promise<unknown>;
        getAllEndpoints?(): Promise<Array<{ systemId?: string }>>;
    };
    systems?: {
        getSystem(id: string): Promise<RulesSystemRecord | undefined>;
        updateSystem(id: string, updates: { rules?: ResponseRule[]; paging?: PagingRule }): Promise<unknown>;
    };
    environments?: { getAllEnvironments(): Promise<Array<{ id: string; name: string; systemId?: string }>> };
    showModal(spec: DbmnModalSpec): Promise<DbmnModalResult>;
    post(message: Record<string, unknown>): void;
    toast: { info(message: string): void; warn(message: string): void; error(message: string): void };
}

/** The System a list's rules come from. */
export interface RulesSystemSummary {
    id: string;
    name: string;
    standard: boolean;
}

export interface RulesView {
    scope: 'endpoint' | 'system';
    endpoint?: { id: string; name: string };
    system?: RulesSystemSummary;
    rows: RuleRow[];
    /** A System's list (the environment's Rules tab): how its GETs page, the user's own rule over DBMN's. */
    paging?: { rule?: PagingRule; own: boolean; dbmn: boolean };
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
                const fields = message.fields && typeof message.fields === 'object' ? message.fields as Record<string, unknown> : undefined;
                await this.act(where, String(message.action || ''), typeof message.id === 'string' ? message.id : undefined, fields);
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
            ...(system ? { system: { id: system.id, name: system.name, standard: system.scope === 'global' } } : {}),
            rows,
            ...(system && !endpoint ? { paging: {
                ...(pagingRuleOf(system) ? { rule: pagingRuleOf(system) } : {}),
                own: !!readPagingRule(system.paging),
                dbmn: !!dbmnPagingRuleOf(system)
            } } : {})
        };
    }

    private async act(where: Where, action: string, id: string | undefined, fields?: Record<string, unknown>): Promise<void> {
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
        if (action === 'pagingSave' || action === 'pagingReset') return this.paging(loaded, action, fields);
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

    /** The System's paging rule: the Rules tab's fields saved as the user's own, or theirs taken away (DBMN's again). */
    private async paging(loaded: Loaded, action: 'pagingSave' | 'pagingReset', fields?: Record<string, unknown>): Promise<void> {
        const system = loaded.system;
        if (!system || loaded.endpoint || !this.deps.systems) throw new Error('paging is set on an environment\'s Rules tab');
        if (action === 'pagingReset') {
            await this.deps.systems.updateSystem(system.id, { paging: undefined });
            this.deps.toast.info(dbmnPagingRuleOf(system) ? `${system.name}'s GETs page by DBMN's rule again.` : `${system.name}'s GETs no longer offer more pages.`);
            return;
        }
        const rule = pagingRuleFrom(fields ?? {});
        if (!rule) throw new Error('paging needs a page field, a first page of 0 or 1, a size field and where the total is; a page size is a whole number or empty');
        await this.deps.systems.updateSystem(system.id, { paging: rule });
        this.deps.toast.info(`Paging saved on ${system.name}.`);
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
