// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #62: a RulesHost from what an editor's ports hold, or none when the host can't read or save a
 * System (then the lists aren't served and the page shows "Loading rules…" no longer than it lasts).
 */
import type { ScreenSession } from '../screen-session';
import type { APIEndpointConfig } from '../../apiConfigManager';
import type { EnvironmentConfig } from '../../environmentManager';
import type { SystemRecords } from '../environment/environment-editor.ports';
import { RulesHost } from './rules-host';

export function rulesHostFor(
    session: ScreenSession,
    ports: {
        endpoints?: {
            getEndpoint(id: string): Promise<APIEndpointConfig | undefined>;
            updateEndpoint(id: string, updates: Partial<APIEndpointConfig>): Promise<APIEndpointConfig>;
            getAllEndpoints?(): Promise<APIEndpointConfig[]>;
        };
        systems?: SystemRecords;
        environments?: { getAllEnvironments?(): Promise<EnvironmentConfig[]> };
        toast: { info(message: string): void; warn?(message: string): void; error(message: string): void };
    }
): RulesHost {
    const systems = ports.systems;
    const environments = ports.environments;
    return new RulesHost({
        endpoints: ports.endpoints
            ? {
                getEndpoint: id => ports.endpoints!.getEndpoint(id),
                updateEndpoint: (id, updates) => ports.endpoints!.updateEndpoint(id, updates),
                ...(ports.endpoints.getAllEndpoints ? { getAllEndpoints: () => ports.endpoints!.getAllEndpoints!() } : {})
            }
            : { getEndpoint: async () => undefined, updateEndpoint: async () => { throw new Error('endpoints are not available here'); } },
        ...(systems?.getSystem && systems.updateSystem
            ? { systems: { getSystem: id => systems.getSystem!(id), updateSystem: (id, updates) => systems.updateSystem!(id, updates) } }
            : {}),
        ...(environments?.getAllEnvironments ? { environments: { getAllEnvironments: () => environments.getAllEnvironments!() } } : {}),
        showModal: spec => session.showModal(spec),
        post: message => session.post(message),
        toast: {
            info: message => ports.toast.info(message),
            warn: message => (ports.toast.warn ? ports.toast.warn(message) : ports.toast.info(message)),
            error: message => ports.toast.error(message)
        }
    });
}
