// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #62: the rule window, opened from a key right-clicked in a response (the request window's "Create a rule for <key>…").
 * The rule is Argot, written for the person from the key they clicked (response-key-at.js), changed as they like; it
 * flags a 200 as an Error or a Warning, and is saved on the endpoint's System (every endpoint of it) or on this
 * endpoint alone. It applies to responses from then on: runs already made stay as they are (James, 2026-12-14).
 *
 * Portable: no vscode, the modal through the screen's session, the saving through what the host gives.
 */
import type { DbmnModalSpec, DbmnModalResult } from '../modal.types';
import { readResponseRules, type ResponseRule } from '../../services/response-rules/response-rules';
import { openRuleWindow } from '../rules/rule-window';

export interface RuleWindowEndpoint { id: string; name: string; systemId?: string; responseRules?: unknown }
export interface RuleWindowSystem { id: string; name: string; rules?: unknown }

export interface CreateResponseRuleDeps {
    showModal(spec: DbmnModalSpec): Promise<DbmnModalResult>;
    endpoint: RuleWindowEndpoint;
    /** The endpoint's System, when it has one the host can save to. */
    system?: RuleWindowSystem;
    saveOnEndpoint(endpointId: string, rules: ResponseRule[]): Promise<void>;
    saveOnSystem(systemId: string, rules: ResponseRule[]): Promise<void>;
    /** The response the key was right-clicked in: its fields are offered as the rule is written. */
    sample?: unknown;
    /** Tries the rule on the run's responses (the words for under it). */
    tryRule?(when: string): Promise<string>;
}

/** What the right-click wrote: the Argot for the key, and where the message most likely is. */
export interface RuleWindowStart { name: string; when: string; reason?: string | null }

/** The rule as saved, or undefined when the person cancelled. */
export async function createResponseRule(deps: CreateResponseRuleDeps, start: RuleWindowStart): Promise<{ rule: ResponseRule; savedOn: 'system' | 'endpoint' } | undefined> {
    const { endpoint, system } = deps;
    const saved = await openRuleWindow(deps.showModal, {
        title: `Create a rule for ${start.name}`,
        start: { when: start.when, ...(start.reason ? { reason: start.reason } : {}) },
        places: [
            ...(system ? [{ value: 'system', label: system.name, description: `Every endpoint of ${system.name}` }] : []),
            { value: 'endpoint', label: endpoint.name, description: 'This endpoint only' }
        ],
        place: system ? 'system' : 'endpoint',
        ...(deps.sample !== undefined ? { sample: deps.sample } : {}),
        ...(deps.tryRule ? { tryRule: deps.tryRule } : {}),
        save: async (rule, place) => {
            if (place === 'system' && system) await deps.saveOnSystem(system.id, [...readResponseRules(system.rules), rule]);
            else await deps.saveOnEndpoint(endpoint.id, [...readResponseRules(endpoint.responseRules), rule]);
        }
    });
    return saved ? { rule: saved.rule, savedOn: saved.place === 'system' && system ? 'system' : 'endpoint' } : undefined;
}
