// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #62: the rules a response is checked against, read when it arrives: the endpoint's own and its
 * System's, as they are saved now. A rule saved during a run applies to the requests still to come.
 * Each host builds one from its own endpoint and System managers (VS Code's container, the web and
 * desktop app's shell).
 */
import { effectiveResponseRules, readResponseRules, type ResponseRule, type ScopedResponseRule } from './response-rules';
import { systemConfiguration } from '../systems/system-configuration';

export interface ResponseRulesLookup {
    rulesFor(endpointId: string | undefined): Promise<ScopedResponseRule[]>;
}

interface EndpointSource {
    getEndpoint(id: string): Promise<{ systemId?: string; responseRules?: unknown } | undefined>;
}
interface SystemSource {
    getSystem(id: string): Promise<RulesSystem | undefined>;
}

/** What a System holds that rules come from: its own, and (a Standard System) DBMN's in its configuration. */
export interface RulesSystem { rules?: unknown; scope?: 'global'; config?: Record<string, unknown> }

/** The rules DBMN ships with a Standard System (its configuration's `responseRules`): turned off or overridden, never changed. */
export function dbmnRulesOf(system: RulesSystem | undefined): ResponseRule[] {
    if (!system || system.scope !== 'global') return [];
    return readResponseRules(systemConfiguration({ scope: system.scope, config: system.config })?.responseRules)
        .map(rule => ({ ...rule, fromDbmn: true }));
}

/**
 * A lookup over the host's managers. Reads are kept for a moment, so a batch of thousands of
 * requests reads the endpoint and its System once a second at most, not once a request.
 */
export function responseRulesLookup(endpoints: EndpointSource, systems: SystemSource, keepMs = 1000): ResponseRulesLookup {
    const kept = new Map<string, { at: number; rules: Promise<ScopedResponseRule[]> }>();
    const read = async (endpointId: string): Promise<ScopedResponseRule[]> => {
        const endpoint = await endpoints.getEndpoint(endpointId);
        if (!endpoint) return [];
        const system = endpoint.systemId ? await systems.getSystem(endpoint.systemId) : undefined;
        return effectiveResponseRules(readResponseRules(endpoint.responseRules), readResponseRules(system?.rules), dbmnRulesOf(system));
    };
    return {
        async rulesFor(endpointId) {
            if (!endpointId) return [];
            const now = Date.now();
            const hit = kept.get(endpointId);
            if (hit && now - hit.at < keepMs) return hit.rules;
            const rules = read(endpointId).catch(() => [] as ScopedResponseRule[]);
            kept.set(endpointId, { at: now, rules });
            return rules;
        }
    };
}
