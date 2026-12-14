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
import { generateResponseRuleId, readResponseRules, ruleIsReadable, type ResponseRule } from '../../services/response-rules/response-rules';

export interface RuleWindowEndpoint { id: string; name: string; systemId?: string; responseRules?: unknown }
export interface RuleWindowSystem { id: string; name: string; rules?: unknown }

export interface CreateResponseRuleDeps {
    showModal(spec: DbmnModalSpec): Promise<DbmnModalResult>;
    endpoint: RuleWindowEndpoint;
    /** The endpoint's System, when it has one the host can save to. */
    system?: RuleWindowSystem;
    saveOnEndpoint(endpointId: string, rules: ResponseRule[]): Promise<void>;
    saveOnSystem(systemId: string, rules: ResponseRule[]): Promise<void>;
}

/** What the right-click wrote: the Argot for the key, and where the message most likely is. */
export interface RuleWindowStart { name: string; when: string; reason?: string | null }

type FieldError = Error & { fieldErrors?: Record<string, string> };
function fieldError(field: string, message: string): FieldError {
    const error = new Error(message) as FieldError;
    error.fieldErrors = { [field]: message };
    return error;
}

/** The rule as saved, or undefined when the person cancelled. */
export async function createResponseRule(deps: CreateResponseRuleDeps, start: RuleWindowStart): Promise<{ rule: ResponseRule; savedOn: 'system' | 'endpoint' } | undefined> {
    const { endpoint, system } = deps;
    let saved: { rule: ResponseRule; savedOn: 'system' | 'endpoint' } | undefined;
    const result = await deps.showModal({
        title: `Create a rule for ${start.name}`,
        body: 'A response this rule finds is flagged, even when the server answered 200. Write it in Argot, as in search: a space means and, a comma means or.',
        fields: [
            { id: 'when', type: 'text', label: 'When the response has', value: start.when, autoFocus: true },
            { id: 'reason', type: 'text', label: 'Reason, from (optional)', value: start.reason || '', placeholder: '@messages.Description' },
            {
                id: 'flag', type: 'radio', label: 'Flag it as', value: 'error',
                options: [
                    { value: 'error', label: 'Error', description: 'It needs attention. Reprocess takes it.' },
                    { value: 'warning', label: 'Warning', description: 'It got through, and needs a look.' }
                ]
            },
            {
                id: 'on', type: 'radio', label: 'Save it on', value: system ? 'system' : 'endpoint',
                options: [
                    ...(system ? [{ value: 'system', label: system.name, description: `Every endpoint of ${system.name}` }] : []),
                    { value: 'endpoint', label: endpoint.name, description: 'This endpoint only' }
                ]
            }
        ],
        actions: [
            { id: 'cancel', label: 'Cancel', variant: 'secondary' },
            {
                id: 'save', label: 'Save rule', variant: 'primary',
                onSubmit: async fields => {
                    const when = (fields.when || '').trim();
                    if (!ruleIsReadable(when)) throw fieldError('when', 'Write what the response has, for example @success=false');
                    const reason = (fields.reason || '').trim();
                    if (reason && !/^@\S/.test(reason)) throw fieldError('reason', 'Name a field, starting with @, for example @messages.Description');
                    const rule: ResponseRule = {
                        id: generateResponseRuleId(), when, flag: fields.flag === 'warning' ? 'warning' : 'error', enabled: true,
                        ...(reason ? { reason } : {})
                    };
                    if (fields.on === 'system' && system) {
                        await deps.saveOnSystem(system.id, [...readResponseRules(system.rules), rule]);
                        saved = { rule, savedOn: 'system' };
                    } else {
                        await deps.saveOnEndpoint(endpoint.id, [...readResponseRules(endpoint.responseRules), rule]);
                        saved = { rule, savedOn: 'endpoint' };
                    }
                }
            }
        ],
        dismissible: true,
        size: 'md'
    });
    return result.actionId === 'save' ? saved : undefined;
}
