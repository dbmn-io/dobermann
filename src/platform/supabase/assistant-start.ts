// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * An AI assistant in the user's Dobermann, as VS Code, the web app and the desktop app start it: its tools
 * (src/services/assistant) on this app's own services, its calls from the DBMN account, and the Hub's AI page.
 * A host gives what only it has; everything the assistant can do is the same in each.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { AssistantRefusal, AssistantTools, type AssistantPorts } from '../../services/assistant/assistant-tools';
import { AssistantLink, type AssistantCall } from '../../services/assistant/assistant-link';
import { deedOf, type AssistantActivity, type CallOutcome, type DeedAbout } from '../../services/assistant/assistant-activity';
import { accountAssistantCalls, assistantKeys, makeAssistantKey, removeAssistantKey, type AssistantKey } from './assistant-calls';
import { ConsoleController } from '../../screens/console/console.controller';
import { buildConsoleReportConfig } from '../../screens/console/console-report-config';
import { applyResumeChoice, type ResumeSteps } from '../../screens/console/batch-resume';
import type { ConsolePorts } from '../../screens/console/console.ports';
import { ScreenSession } from '../../screens/screen-session';
import type { HubPorts, HubSettings } from '../../screens/hub/hub.ports';
import { ConsoleViewsStore } from '../../services/console/console-views-store';
import type { LookupTablesStore } from '../../services/lookup-tables/lookup-tables';
import { listQueries, type QueryState } from '../../services/query/query-store';
import { fetchMyBadges } from '../../services/badges/badge-api';
import { getBackend } from '../../services/dbmn-backend/backend-config';
import { readRunFileIfExists } from '../../services/run-content/run-content-store';
import type { IExecutionMetadataService } from '../../services/execution/execution-metadata.interface';
import type { EnvironmentManager } from '../../environmentManager';
import type { APIEndpointManager } from '../../apiEndpointManager';

export interface AssistantEngine extends ResumeSteps {
    pauseBatch(id: string, reason: string): Promise<unknown>;
    resumeBatch(id: string): Promise<unknown>;
    cancelBatch(id: string): Promise<unknown>;
    reprocessBatch(id: string, how: 'ERRORS' | 'SPLIT'): Promise<unknown>;
}

export interface AssistantHere extends Pick<AssistantPorts, 'app' | 'sentBy' | 'objects' | 'runs' | 'records'> {
    client: SupabaseClient;
    /** Who is signed in to DBMN, and their token now. */
    userId: string;
    accessToken(): Promise<string | undefined>;
    endpoints: APIEndpointManager;
    environments: EnvironmentManager;
    systems: AssistantPorts['systems'];
    lookups: LookupTablesStore;
    /** Where the Console's Views are kept, and the saved queries. */
    state: ConsolePorts['state'] & QueryState;
    settings: HubSettings;
    metadata: IExecutionMetadataService;
    engine(): AssistantEngine;
    /** A host that doesn't hold every run's files to hand reads a run's, or these, first. */
    preloadRun?(id: string): Promise<void>;
    loadRunFiles?(paths: string[]): Promise<void>;
    toast: { info(message: string): void };
    copy(text: string): Promise<unknown>;
    /** Where what an AI does is kept, for the AI page and Logs. */
    activity: AssistantActivity;
    log(message: string, error?: unknown): void;
    /** The keys changed: the AI page shows them. */
    changed(): void;
}

export interface AssistantHandle {
    /** For the Hub's AI page. */
    hub: NonNullable<HubPorts['assistant']>;
    /** The window is looked at again: an AI connected or removed elsewhere meanwhile. */
    refresh(): Promise<void>;
    stop(): void;
}

export function startAssistant(here: AssistantHere): AssistantHandle {
    const { client, endpoints, environments, metadata } = here;
    const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };

    async function backend(path: string, body: unknown): Promise<unknown> {
        const response = await fetch(`${getBackend().apiUrl}${path}`, {
            method: 'POST', body: JSON.stringify(body),
            headers: { 'Content-Type': 'application/json', apikey: getBackend().anonKey, Authorization: `Bearer ${await here.accessToken() ?? ''}` }
        });
        const answer = await response.json().catch(() => ({})) as unknown;
        // (a lesson handed in that isn't right yet answers 4xx, with what was noticed)
        if (response.status >= 500 || response.status === 401) throw new AssistantRefusal(`DBMN answered ${response.status}. Try again.`);
        return answer;
    }

    const tools = new AssistantTools({
        app: here.app, sentBy: here.sentBy, endpoints, environments, systems: here.systems, objects: here.objects, runs: here.runs, records: here.records,
        trainingGround: `${getBackend().apiUrl}/functions/v1/playground`,
        lookups: async () => (await here.lookups.list()).map(t => ({ name: t.name, columns: t.columns.map(c => c.name), rows: t.rows })),
        queries: () => listQueries(here.state),
        views: new ConsoleViewsStore({ state: here.state, endpoints }),
        control: {
            pause: async id => { await here.engine().pauseBatch(id, 'Paused by an AI assistant'); },
            cancel: async id => { await here.engine().cancelBatch(id); },
            resume: async id => {
                await here.preloadRun?.(id);
                await applyResumeChoice(here.engine(), id, { stopOnFirstError: false, retryFailed: false, retryCutOff: false }, () => ConsoleController.sendClearErrors(id));
                await here.engine().resumeBatch(id);
            },
            reprocess: async (id, how) => {
                await here.preloadRun?.(id);
                return here.engine().reprocessBatch(id, how);
            }
        },
        // The Console's own reading of a run, with no Console open: the same rows, columns and search
        rows: async (id, request) => {
            const isBatch = (await metadata.getExecution(id))?.executionType === 'batch';
            await here.preloadRun?.(id);
            const config = await buildConsoleReportConfig({ executionId: id, isBatch, executionMetadataService: metadata, environments });
            const reader = new ConsoleController(new ScreenSession({ post: () => undefined }, { openExternal: () => undefined }), {
                metadata, endpoints, environments, state: here.state, settings: here.settings,
                logger: { log: () => undefined, error: (message: string, error?: Error) => here.log(message, error) }, toast: quiet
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
            await here.loadRunFiles?.([path]);
            const kept = readRunFileIfExists(path);
            if (kept !== undefined || !run.batchId || !here.preloadRun) return kept;
            await here.preloadRun(run.batchId);   // (a finished batch keeps its files in one archive)
            return readRunFileIfExists(path);
        },
        fetchCsv: async url => {
            const response = await fetch(url, { credentials: 'omit' });
            if (!response.ok) throw new AssistantRefusal(`${url} answered ${response.status}.`);
            return response.text();
        },
        course: {
            progress: async () => fetchMyBadges(await here.accessToken() ?? ''),
            check: async lesson => await backend('/rest/v1/rpc/check_lesson_completion', { p_user_id: here.userId, p_lesson_id: lesson }) as { passed: boolean },
            hand: (path, body) => backend(`/functions/v1/playground${path}`, body)
        }
    });

    /** What a call was about: the run it made or named, else the endpoint. */
    async function aboutOf(call: AssistantCall, outcome: CallOutcome): Promise<DeedAbout> {
        const word = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
        const result = (outcome.ok && outcome.result && typeof outcome.result === 'object' ? outcome.result : {}) as Record<string, unknown>;
        const runId = word(result.run) ?? word(call.args?.run);
        const run = runId ? await metadata.getExecution(runId) : undefined;
        const name = word(result.endpoint) ?? word(call.args?.endpoint);
        const named = name ? (await endpoints.getAllEndpoints()).filter(e => e.id === name || e.name.toLowerCase() === name.toLowerCase()) : [];
        return {
            ...(run && runId ? { run: { id: runId, name: run.endpointName, isBatch: run.executionType === 'batch', ...(run.executionType === 'batch' ? {} : { environment: run.environment }) } } : {}),
            // (two of one name: which it was isn't known here)
            ...(named.length === 1 ? { endpoint: { id: named[0].id, name: named[0].name } } : {})
        };
    }

    async function acted(call: AssistantCall, outcome: CallOutcome, at: number): Promise<void> {
        const about = await aboutOf(call, outcome).catch((): DeedAbout => ({}));
        // (a key made in another window since this one last looked)
        if (call.key && !keys.some(k => k.id === call.key)) await refresh();
        const who = keys.find(k => k.id === call.key)?.name ?? 'An AI';
        await here.activity.add(deedOf(call, who, outcome, about, at), outcome.ok ? undefined : outcome.fault);
    }

    const link = new AssistantLink({
        calls: accountAssistantCalls(client, here.userId),
        do: (tool, args) => tools.do(tool, args),
        hasRun: async id => !!(await metadata.getExecution(id).catch(() => undefined)),
        started: () => {
            here.toast.info('An AI assistant is working here. Its runs are in History.');
            void refresh();   // (the AI page says when it was last used)
        },
        acted: (call, outcome, at) => { void acted(call, outcome, at).catch(error => here.log('Could not keep what an AI did', error)); },
        inWords: error => (error instanceof AssistantRefusal ? error.message : undefined),
        log: here.log
    });

    const address = `${getBackend().apiUrl}/functions/v1/assistant`;
    /** The key last made each way, to copy: the account keeps only its hash. */
    const made = new Map<string, string>();
    let keys: AssistantKey[] = [];
    let stopped = false;
    async function refresh(): Promise<void> {
        try {
            keys = await assistantKeys(client);
        } catch (error) {
            here.log('Could not read the AI assistants', error);   // (an account without them yet: nothing to listen for)
            return;
        }
        if (stopped) return;
        if (keys.length) link.start(); else link.stop();
        here.changed();
    }
    void refresh();

    return {
        refresh,
        stop: () => { stopped = true; link.stop(); },
        hub: {
            address,
            keys: () => keys,
            make: async (way, name) => {
                made.set(way, await makeAssistantKey(client, name.trim()));
                await refresh();
            },
            copy: async (what, way) => {
                const key = made.get(way);
                if (what !== 'address' && !key) return;
                await here.copy(what === 'address' ? address : what === 'key' ? key! : `claude mcp add --transport http dobermann ${address} --header "Authorization: Bearer ${key}"`);
            },
            remove: async id => {
                await removeAssistantKey(client, id);
                await refresh();
            }
        }
    };
}
