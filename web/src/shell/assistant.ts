// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * An AI assistant in the web and desktop apps: its tools (src/services/assistant) on this app's own services, its calls
 * from the DBMN account, and Settings › AI assistant.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { AssistantRefusal, AssistantTools, type AssistantPorts } from '../../../src/services/assistant/assistant-tools';
import { AssistantLink } from '../../../src/services/assistant/assistant-link';
import { accountAssistantCalls, assistantKeys, makeAssistantKey, removeAssistantKey, type AssistantKey } from '../../../src/platform/supabase/assistant-calls';
import { ConsoleController } from '../../../src/screens/console/console.controller';
import { buildConsoleReportConfig } from '../../../src/screens/console/console-report-config';
import { applyResumeChoice } from '../../../src/screens/console/batch-resume';
import type { ConsolePorts } from '../../../src/screens/console/console.ports';
import { ScreenSession } from '../../../src/screens/screen-session';
import type { HubPorts } from '../../../src/screens/hub/hub.ports';
import type { ModalHost } from '../../../src/screens/modal.types';
import { ConsoleViewsStore } from '../../../src/services/console/console-views-store';
import { LookupTablesStore } from '../../../src/services/lookup-tables/lookup-tables';
import { listQueries } from '../../../src/services/query/query-store';
import { fetchMyBadges } from '../../../src/services/badges/badge-api';
import { getBackend } from '../../../src/services/dbmn-backend/backend-config';
import { readRunFileIfExists } from '../../../src/services/run-content/run-content-store';
import type { RunOrchestrator } from '../../../src/services/execution/run-orchestrator';
import type { EnvironmentManager } from '../../../src/environmentManager';
import type { APIEndpointManager } from '../../../src/apiEndpointManager';
import type { SystemManager } from '../../../src/systemManager';
import type { BusinessObjectManager } from '../../../src/businessObjectManager';
import type { HubSettings } from '../../../src/screens/hub/hub.ports';
import type { IKeyValueStore } from '../../../src/platform/interfaces/key-value-store.interface';
import { appLog } from './app-log';
import { page } from './page';
import { lookupFolder, type WebExecution } from './execution';

export interface WebAssistantDeps {
    client: SupabaseClient;
    endpoints: APIEndpointManager;
    environments: EnvironmentManager;
    systems: SystemManager;
    objects: BusinessObjectManager;
    state: Pick<IKeyValueStore, 'get' | 'update'>;
    settings: HubSettings;
    execution: WebExecution;
    runs: RunOrchestrator;
    modal: ModalHost;
    toast: { info(m: string): void; warn(m: string): void; error(m: string): void };
    /** The keys changed: Settings shows them. */
    changed(): void;
}

export async function startAssistant(deps: WebAssistantDeps): Promise<NonNullable<HubPorts['assistant']>> {
    const { client, execution, environments } = deps;
    const log = appLog.logger('sync');
    const session = async () => (await client.auth.getSession()).data.session;
    const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };

    async function backend(path: string, body: unknown): Promise<unknown> {
        const response = await fetch(`${getBackend().apiUrl}${path}`, {
            method: 'POST', body: JSON.stringify(body),
            headers: { 'Content-Type': 'application/json', apikey: getBackend().anonKey, Authorization: `Bearer ${(await session())?.access_token ?? ''}` }
        });
        const answer = await response.json().catch(() => ({})) as unknown;
        // (a lesson handed in that isn't right yet answers 4xx, with what was noticed)
        if (response.status >= 500 || response.status === 401) throw new AssistantRefusal(`DBMN answered ${response.status}. Try again.`);
        return answer;
    }

    const ports: AssistantPorts = {
        trainingGround: `${getBackend().apiUrl}/functions/v1/playground`,
        endpoints: deps.endpoints, environments, systems: deps.systems as never,
        objects: () => deps.objects.getAllObjects(),
        lookups: async () => (await new LookupTablesStore(lookupFolder).list()).map(t => ({ name: t.name, columns: t.columns.map(c => c.name), rows: t.rows })),
        queries: () => listQueries(deps.state),
        views: new ConsoleViewsStore({ state: deps.state, endpoints: deps.endpoints }),
        runs: deps.runs,
        records: execution.store as never,
        control: {
            pause: id => execution.engine.pauseBatch(id, 'Paused by an AI assistant') as Promise<never>,
            cancel: async id => { await execution.engine.cancelBatch(id); },
            resume: async id => {
                await execution.preloadRun(id, { whole: true });
                await applyResumeChoice(execution.engine, id, { stopOnFirstError: false, retryFailed: false, retryCutOff: false }, () => ConsoleController.sendClearErrors(id));
                await execution.engine.resumeBatch(id);
            },
            reprocess: async (id, how) => {
                await execution.preloadRun(id, { whole: true });
                return execution.engine.reprocessBatch(id, how);
            }
        },
        // The Console's own reading of a run, with no Console open: the same rows, columns and search
        rows: async (id, request) => {
            const run = await execution.metadata.getExecution(id);
            const isBatch = run?.executionType === 'batch';
            await execution.preloadRun(id, { whole: true });
            const config = await buildConsoleReportConfig({ executionId: id, isBatch, executionMetadataService: execution.metadata, environments });
            const reader = new ConsoleController(new ScreenSession({ post: () => undefined }, { openExternal: () => undefined }), {
                metadata: execution.metadata, endpoints: deps.endpoints, environments, state: deps.state, settings: deps.settings,
                logger: { log: () => undefined, error: (message: string, error?: Error) => log.error(message, error) }, toast: quiet
            } as unknown as ConsolePorts, config as never);
            try {
                const table = await reader.getTabRowsForChain(request);
                return table ? { columns: table.columns.map(c => ({ id: c.id, name: c.name })), rows: table.data } : null;
            } finally {
                reader.dispose();
            }
        },
        file: async (run, which) => {
            const path = which === 'request' ? run.requestFile : run.responseFile;
            if (!path) return undefined;
            await execution.loadRunFiles([path]);
            const kept = readRunFileIfExists(path);
            if (kept !== undefined || !run.batchId) return kept;
            await execution.preloadRun(run.batchId, { whole: true });   // (a finished batch keeps its files in one archive)
            return readRunFileIfExists(path);
        },
        fetchCsv: async url => {
            const response = await fetch(url, { credentials: 'omit' });
            if (!response.ok) throw new AssistantRefusal(`${url} answered ${response.status}.`);
            return response.text();
        },
        course: {
            progress: async () => fetchMyBadges((await session())?.access_token ?? ''),
            check: async lesson => await backend('/rest/v1/rpc/check_lesson_completion', { p_user_id: (await session())?.user.id, p_lesson_id: lesson }) as { passed: boolean },
            hand: (path, body) => backend(`/functions/v1/playground${path}`, body)
        }
    };
    const tools = new AssistantTools(ports);
    const link = new AssistantLink({
        calls: accountAssistantCalls(client, (await session())?.user.id ?? ''),
        do: (tool, args) => tools.do(tool, args),
        started: () => {
            deps.toast.info('An AI assistant is working here. Its runs are in History.');
            void refresh();   // (Settings says when it was last used)
        },
        inWords: error => (error instanceof AssistantRefusal ? error.message : undefined),
        log: (message, error) => (error ? log.warn(message, error as Error) : log.info(message))
    });

    let keys: AssistantKey[] = [];
    const refresh = async () => {
        try {
            keys = await assistantKeys(client);
        } catch (error) {
            log.warn('Could not read the AI assistants', error as Error);   // (an account without them yet: nothing to listen for)
            return;
        }
        if (keys.length) link.start(); else link.stop();
        deps.changed();
    };
    void refresh();
    page.on('focus', () => { void refresh(); });

    return {
        keys: () => keys,
        connect: async () => {
            const asked = await deps.modal.showModal({
                title: 'Connect an AI',
                body: 'Makes a key the AI uses to reach this DBMN. It can read your endpoints and environments, add new ones, and run on the Training Ground. It never sees a password or token, or your own environments\' data.',
                fields: [{ id: 'name', type: 'text', label: 'Which AI', value: 'Claude Code', autoFocus: true, validate: { required: true } }],
                actions: [{ id: 'cancel', label: 'Cancel', variant: 'secondary' }, { id: 'make', label: 'Make a key', variant: 'primary' }],
                dismissible: true, size: 'sm'
            });
            if (asked.actionId !== 'make') return;
            const key = await makeAssistantKey(client, asked.fields.name.trim());
            await refresh();
            const address = `${getBackend().apiUrl}/functions/v1/assistant`;
            const command = `claude mcp add --transport http dobermann ${address} --header "Authorization: Bearer ${key}"`;
            const shown = await deps.modal.showModal({
                title: 'Copy it now',
                body: 'The key isn\'t shown again. In Claude Code, run this command. In another AI, add an MCP server at this address, with the key as its bearer token. Keep DBMN open while it works.',
                fields: [
                    { id: 'command', type: 'textarea', label: 'Command', value: command },
                    { id: 'address', type: 'text', label: 'Address', value: address },
                    { id: 'key', type: 'text', label: 'Key', value: key }
                ],
                actions: [{ id: 'done', label: 'Done', variant: 'secondary' }, { id: 'copy', label: 'Copy command', variant: 'primary' }],
                dismissible: false, size: 'md'
            });
            if (shown.actionId === 'copy') await page.clipboard.writeText(command);
        },
        remove: async id => {
            await removeAssistantKey(client, id);
            await refresh();
        }
    };
}
