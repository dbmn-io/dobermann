// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/** An AI assistant in the web and desktop apps (src/platform/supabase/assistant-start.ts), on this app's services. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { startAssistant as start, type AssistantHere } from '../../../src/platform/supabase/assistant-start';
import { LookupTablesStore } from '../../../src/services/lookup-tables/lookup-tables';
import type { HubPorts } from '../../../src/screens/hub/hub.ports';
import type { ModalHost } from '../../../src/screens/modal.types';
import type { RunOrchestrator } from '../../../src/services/execution/run-orchestrator';
import type { SystemManager } from '../../../src/systemManager';
import type { BusinessObjectManager } from '../../../src/businessObjectManager';
import { appLog } from './app-log';
import { page } from './page';
import { lookupFolder, type WebExecution } from './execution';

export interface WebAssistantDeps extends Pick<AssistantHere, 'app' | 'endpoints' | 'environments' | 'state' | 'settings' | 'toast' | 'changed'> {
    client: SupabaseClient;
    systems: SystemManager;
    objects: BusinessObjectManager;
    execution: WebExecution;
    runs: RunOrchestrator;
    modal: ModalHost;
}

export async function startAssistant(deps: WebAssistantDeps): Promise<NonNullable<HubPorts['assistant']>> {
    const { client, execution } = deps;
    const log = appLog.logger('sync');
    const session = async () => (await client.auth.getSession()).data.session;
    const assistant = start({
        app: deps.app, client, endpoints: deps.endpoints, environments: deps.environments, state: deps.state, settings: deps.settings, toast: deps.toast, changed: deps.changed, runs: deps.runs,
        userId: (await session())?.user.id ?? '',
        accessToken: async () => (await session())?.access_token,
        systems: deps.systems as never,
        objects: () => deps.objects.getAllObjects(),
        lookups: new LookupTablesStore(lookupFolder),
        metadata: execution.metadata,
        records: execution.store as never,
        engine: () => execution.engine,
        // (the desktop app sends its own requests, whatever an environment says)
        sentBy: environment => (execution.agent && environment.runOn === 'local-agent' ? 'DBMN for VS Code, which must be open' : undefined),
        preloadRun: id => execution.preloadRun(id, { whole: true }),
        loadRunFiles: paths => execution.loadRunFiles(paths),
        modal: () => deps.modal,
        copy: text => page.clipboard.writeText(text),
        log: (message, error) => (error ? log.warn(message, error as Error) : log.info(message))
    });
    page.on('focus', () => { void assistant.refresh(); });
    return assistant.hub;
}
