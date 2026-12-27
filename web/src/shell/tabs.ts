// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The web app's Hub tabs: the same core controllers VS Code runs, each with its own
 * ScreenSession posting through the Hub's channel into its frame.
 */
import type { RunInputRef } from '../../../src/services/run-values/recent-runs';
import { bridgeCheckDatabase } from '../../../src/services/desktop/desktop-sql-bridge';
import { shareFile } from '../../../src/services/import-export/share-file';
import { objectTab } from './object-tab';
import { objectsMoveTab } from './objects-move-tab';
import type { MoveUndo } from '../../../src/screens/objects-move/objects-move.controller';
import type { BusinessObjectManager } from '../../../src/businessObjectManager';
import { page } from './page';
import type { APIEndpointManager } from '../../../src/apiEndpointManager';
import type { EnvironmentManager } from '../../../src/environmentManager';
import type { SystemManager } from '../../../src/systemManager';
import { confirmDestructiveInModal } from '../../../src/screens/confirm-destructive';
import { EndpointEditorController } from '../../../src/screens/endpoint/endpoint-editor.controller';
import { EnvironmentEditorController } from '../../../src/screens/environment/environment-editor.controller';
import type { HubTab, HubTabFactory, TabChannel } from '../../../src/screens/hub/hub.ports';
import type { ChainHandoff } from '../../../src/services/chain/chain-types';
import type { APIEndpointConfig } from '../../../src/apiConfigManager';
import type { StoreContext } from '../../../src/platform/interfaces/store-context.interface';
import type { HubSettings } from '../../../src/screens/hub/hub.ports';
import { ConsoleController, ConsoleWebviewConfig } from '../../../src/screens/console/console.controller';
import { buildConsolePage } from '../../../src/screens/console/console-page';
import { buildConsoleReportConfig } from '../../../src/screens/console/console-report-config';
import * as fs from 'fs';
import { takeFile } from './node/fs';
import { RunBatchController } from '../../../src/screens/run-batch/run-batch.controller';
import type { ComparePorts } from '../../../src/screens/compare/compare.ports';
import type { BackgroundRunRequest, BackgroundRunResult } from '../../../src/services/execution/run-orchestrator';
import type { RunValuesSnapshot } from '../../../src/services/run-values/run-values-history';
import { QueryController } from '../../../src/screens/query/query.controller';
import { LookupTablesStore } from '../../../src/services/lookup-tables/lookup-tables';
import { buildQueryPage } from '../../../src/screens/query/query-page';
import { buildDesignSystemPage } from '../../../src/screens/design-system/design-system-page';
import { buildImportExportPage } from '../../../src/screens/import-export/import-export-page';
import { createImportExportScreen } from '../../../src/screens/import-export/import-export.screen';
import { ImportExportService } from '../../../src/services/import-export/import-export.service';
import { ConsoleViewsStore } from '../../../src/services/console/console-views-store';
import { designSystemMessage } from '../../../src/screens/design-system/design-system-screen';
import { buildLogsPage } from '../../../src/screens/logs/logs-page';
import { LogsController } from '../../../src/screens/logs/logs.controller';
import { appLog } from './app-log';
import { noted } from './black-box';
import { runHistory } from '../../../src/screens/logs/run-history';
import { LogReader } from '../../../src/services/logging/log-reader';
import { remoteEngineHost, type EngineHost } from '../../../src/services/engine/engine-host';

/** Query's new engine in a worker of its own (engine-worker.ts): a long run never holds the page. */
function engineInWorker(): EngineHost {
    const worker = new Worker(new URL('./engine-worker.ts', import.meta.url), { type: 'module' });
    return remoteEngineHost({
        post: message => worker.postMessage(message),
        listen: handler => worker.addEventListener('message', event => handler(event.data)),
        close: () => worker.terminate(),
        // (a worker that fails to start or dies: its calls are refused, and the next run makes a new one)
        onFail: handler => {
            worker.addEventListener('error', event => handler(event.message || 'its worker failed'));
            worker.addEventListener('messageerror', () => handler('a message could not be read'));
        }
    });
}

import { buildRunBatchPage } from '../../../src/screens/run-batch/run-batch-page';
import { FormatConverterService } from '../../../src/services/format-converter/format-converter.service';
import { DataTypeDetectionService } from '../../../src/services/data-type-detection/data-type-detection.service';
import { DataTransformationService } from '../../../src/services/data-transformation/data-transformation.service';
import type { BulkLoadRequest } from '../../../src/services/execution/run-orchestrator';
import type { BulkLoadResult } from '../../../src/webviews/run-batch/bulk-load-result';
import { lookupFolder, queryFiles, WebExecution, webLogger, WORKSPACE_ROOT } from './execution';
import { lookupTab } from './lookup-tab';
import { buildEndpointPage, buildEnvironmentPage } from '../../../src/screens/pages';
import { desktopBridge } from './desktop';
import { ScreenSession } from '../../../src/screens/screen-session';
import { asset, download, screenHost, template } from './browser-host';
import { webOAuthActions } from './oauth';
import type { OAuthTokenRefresher } from '../../../src/services/oauth/oauth-refresh';

export interface WebTabDeps {
    endpoints: APIEndpointManager;
    environments: EnvironmentManager;
    systems: SystemManager;
    /** dobermann#74: business objects. */
    objects?: BusinessObjectManager;
    toast: { info(m: string): void; warn(m: string): void; error(m: string): void };
    /** Run query: a saved query's view runs its API in the background. */
    runInBackground?(request: BackgroundRunRequest): Promise<BackgroundRunResult>;
    /** The values earlier runs were given (a view from History runs again with its run's). */
    runValues?(): Promise<RunValuesSnapshot | undefined>;
    openBatch(endpointId: string, chain?: ChainHandoff, variantId?: string): Promise<void>;
    /** Run: the table, or sent at once with nothing to fill in. */
    run(endpointId: string, variantId?: string): Promise<void>;
    /** A Console's Open input in Run: a past run's rows in Run's table. */
    openRunInput(endpointId: string, input: RunInputRef, variantId?: string): Promise<void>;
    /** #298: a compare started in a Console: its tab opens on Match. */
    openCompare(compareId: string): Promise<void>;
    /** dobermann#74: an object, on a variant (a Console's heading). */
    openObject?(objectId: string, variantId?: string): Promise<void>;
    /** dobermann#74: Objectify an endpoint (its editor's button). */
    objectify?(endpointId: string): Promise<void>;
    openEnvironment(environmentId: string): Promise<void>;
    openEndpoint(endpointId: string): Promise<void>;
    openConsole(executionId: string, isBatch: boolean): Promise<void>;
    /** The memory lines in Logs: one now (its Memory button). */
    memory?: { now(why: string): Promise<void> };
    /** A lookup table's tab (a query's Translate values opens the table it reads). */
    openLookup(id: string): Promise<void>;
    runEndpoint(endpoint: APIEndpointConfig): Promise<void>;
    executeBulkLoad(request: BulkLoadRequest): Promise<BulkLoadResult>;
    /** GitHub Issue #396: the DBMN sign-in, when that is why a batch did not start. */
    promptSignIn?(): Promise<void>;
    /** A compare has run: the Hub's Compare list refreshes (#298). */
    refreshHub?(): void;
    execution: WebExecution;
    state: StoreContext;
    settings: HubSettings;
    /** Re-run, Resume and Reprocess check credentials first, as a fresh Run does (#311). */
    authGate: { ensureAuthenticatedForBatch(batch: { environmentId?: string; environment?: string }): Promise<boolean> };
    /** #359: the app's OAuth refresh tokens. */
    refresher: OAuthTokenRefresher;
}

interface Screen {
    handle(message: Record<string, unknown>): Promise<void>;
    dispose(): void;
}

function tab(html: string, session: ScreenSession, screen: Screen): HubTab {
    return {
        html,
        handle: async message => {
            await noted('Tab', message, async () => {
                if (await session.handleShared(message)) return;
                await screen.handle(message);
            });
        },
        dispose: () => {
            session.dismissAll();
            screen.dispose();
        }
    };
}

export function webTabs(deps: WebTabDeps): HubTabFactory {
    // The import/export service: Import / Export's, and Share's (dobermann#74). An export is a download
    const importExportService = () => new ImportExportService(deps.endpoints, deps.environments, null, { extension: { packageJSON: { version: __DBMN_APP_VERSION__ } } }, undefined,
        { save: async request => ({ saved: true, path: await download(request.suggestedName, request.data) }) }, deps.systems,
        // (an endpoint's saved Views: the file's are added to the ones here)
        new ConsoleViewsStore({ state: deps.state.globalState, endpoints: deps.endpoints }));
    /** GitHub Issue #165: variables the endpoint editor sends to an environment, until it opens. */
    const pendingVariables = new Map<string, string[]>();
    const sessionFor = (channel: TabChannel) => new ScreenSession({ post: m => channel.post(m) }, screenHost);

    return {
        endpoint: async (config, channel) => {
            const session = sessionFor(channel);
            const controller = new EndpointEditorController(session, {
                endpoints: deps.endpoints,
                environments: deps.environments,
                systems: deps.systems,
                objects: deps.objects,
                confirmDestructive: opts => confirmDestructiveInModal(session, opts),
                toast: deps.toast,
                readClipboard: () => page.clipboard.readText(),
                run: (endpoint, variantId) => deps.run(endpoint.id, variantId),
                openRunBatch: (endpoint, variantId) => deps.openBatch(endpoint.id, undefined, variantId),
                objectify: endpointId => deps.objectify ? deps.objectify(endpointId) : Promise.resolve(),
                // Share… (an endpoint that sends an object): a .dbmn download, as the Object screen's
                share: async request => {
                    const result = await shareFile(importExportService(), deps.objects ? await deps.objects.getAllObjects() : [], await deps.systems.getAllSystems(), request);
                    return { saved: result.success, path: result.filePath, error: result.success ? undefined : result.error };
                },
                openEnvironmentWithVariables: async (environmentId, variables) => {
                    pendingVariables.set(environmentId, variables);
                    await deps.openEnvironment(environmentId);
                },
                saveFile: (name, bytes) => download(name, bytes),
                host: { close: () => channel.close() }
            }, config);
            const endpoint = await deps.endpoints.getEndpoint(config.itemId);
            const html = buildEndpointPage(await template('endpoint/endpoint.html'), asset, endpoint, { itemId: config.itemId });
            return tab(html, session, controller);
        },
        batch: async ({ endpoint, chain, variantId, start, input, table, openTable }, channel) => {
            const session = sessionFor(channel);
            const controller = new RunBatchController(session, {
                endpoints: deps.endpoints,
                environments: deps.environments,
                objects: deps.objects,
                formatConverter: new FormatConverterService(new DataTypeDetectionService(), new DataTransformationService()),
                settings: deps.settings,
                state: deps.state.globalState,
                // (earlier batches' rows, kept with the runs: VS Code on the same folder shares them)
                runValues: () => deps.execution.store,
                // (Run's Recent inputs: each batch's input file, from the workspace folder when it was only listed)
                pastRuns: () => ({ table: deps.execution.store, read: async file => { await deps.execution.loadRunFiles([file]); return fs.readFileSync(file, 'utf8') as string; } }),
                toast: deps.toast,
                executeBulkLoad: request => deps.executeBulkLoad(request),
                promptSignIn: deps.promptSignIn,
                host: {
                    close: () => channel.close(),
                    openConsole: (id, isBatch) => deps.openConsole(id, isBatch),
                    openEndpoint: id => deps.openEndpoint(id),
                    openTable
                },
                lookups: new LookupTablesStore(lookupFolder)
            }, { context: 'runBatch', endpointId: endpoint.id, endpointName: endpoint.name, endpoint, chain, variantId, start, input, table });
            const screen = { handle: (m: Record<string, unknown>) => controller.handleMessage(m as never), dispose: () => controller.dispose() };
            return {
                ...tab(buildRunBatchPage(asset, { endpointId: endpoint.id, endpointName: endpoint.name, start, table }), session, screen),
                applyChain: c => controller.applyChain(c),
                showVariant: id => controller.showVariant(id),
                applyInput: (past, id) => { void controller.applyInput(past, id); },
                startedAt: () => controller.startedAt,
                // #470: Review's view at Execute, for the Console that takes this tab's place
                handoff: () => controller.handoff()
            };
        },
        compare: async ({ compareId, endpointName, start }, channel) => {
            const session = sessionFor(channel);
            const { execution } = deps;
            const ports: ComparePorts = {
                metadata: execution.metadata,
                endpoints: deps.endpoints,
                environments: deps.environments,
                state: deps.state.globalState,
                preloadRun: id => execution.preloadRun(id, { whole: true }),   // #344: a run's files from the workspace folder
                // An export is written, then handed over as a download, as the Console's are
                files: {
                    chooseSaveTarget: async name => `/dbmn-app/exports/${Date.now()}/${name}`,
                    exported: async path => {
                        const bytes = takeFile(path);
                        if (bytes) await download(path.split('/').pop() || 'export', bytes);
                        fs.rmSync(path, { force: true });
                    }
                },
                toast: deps.toast,
                logger: { log: () => undefined, error: (message, error) => webLogger.error(message, error instanceof Error ? error : undefined) },
                host: {
                    close: () => channel.close(),
                    openConsole: (id, batch) => deps.openConsole(id, batch),
                    openEndpoint: id => deps.openEndpoint(id),
                    compared: () => deps.refreshHub?.()
                }
            };
            // A query (an old saved compare opens as the query made from it): its ports and SQLite, from the app's own wasm file
            {
                const query = new QueryController(session, { ...ports, systemName: async id => (await deps.systems.getSystem(id))?.name, openRunBatch: (endpoint, chain) => deps.openBatch(endpoint.id, chain), queryFiles, lookups: new LookupTablesStore(lookupFolder), openLookup: async id => { deps.openLookup(id); }, newLookup: async () => { const made = await new LookupTablesStore(lookupFolder).create('Lookup table'); await deps.openLookup(made.id); }, engineHost: engineInWorker, runInBackground: deps.runInBackground, runValues: deps.runValues }, { queryId: compareId, start });
                const queryScreen = { handle: (m: Record<string, unknown>) => query.handleMessage(m as never), dispose: () => query.dispose() };
                return { ...tab(buildQueryPage(asset, { queryId: compareId, name: endpointName }), session, queryScreen), name: `Query: ${endpointName}` };
            }
        },
        // A lookup table: kept with the saved queries, in this browser's state
        lookup: lookupTab({ folder: lookupFolder, toast: deps.toast }),
        // dobermann#74: a business object
        ...(deps.objects ? { object: objectTab({ objects: deps.objects, systems: deps.systems, endpoints: deps.endpoints, toast: deps.toast }, async request => {
            // dobermann#74: Share, a `.dbmn` download through the same service as Export
            const result = await shareFile(importExportService(), await deps.objects!.getAllObjects(), await deps.systems.getAllSystems(), request);
            return { saved: result.success, path: result.filePath, error: result.success ? undefined : result.error };
        }) } : {}),
        // dobermann#74: Move endpoints to objects (Undo kept in this browser)
        ...(deps.objects ? { objectsMove: objectsMoveTab({
            endpoints: deps.endpoints, objects: deps.objects, systems: deps.systems, toast: deps.toast,
            undo: { get: async () => deps.state.globalState.get<MoveUndo>('objectsMoveUndo'), set: async value => { await deps.state.globalState.update('objectsMoveUndo', value); } }
        }) } : {}),
        // The design system's page: components on show; only the formula builder's demo asks (made-up rows)
        design: async channel => {
            const session = sessionFor(channel);
            return tab(buildDesignSystemPage(asset), session, { handle: m => designSystemMessage(m, x => session.post(x)), dispose: () => undefined });
        },
        // dbmn-platform#482: Import / Export. The same service as VS Code's; an export is a download
        importExport: async ({ mode, changed, showEndpoints, openQuery }, channel) => {
            const session = sessionFor(channel);
            const service = importExportService();
            const screen = createImportExportScreen({
                post: message => session.post(message),
                showModal: spec => session.showModal(spec),
                service,
                endpoints: () => deps.endpoints.getAllEndpoints(),
                environments: () => deps.environments.getAllEnvironments(),
                systems: async () => (await deps.systems.getAllSystems()).map(s => ({ id: s.id, name: s.name, rules: s.rules?.length ?? 0 })),
                activeSystemId: async () => (await deps.systems.getActiveSystem(deps.environments))?.id,
                changed, showEndpoints,
                // dobermann#74: a file's business objects are imported beside these
                ...(deps.objects ? { objects: deps.objects } : {}),
                addSystem: name => deps.systems.addSystem({ name }),
                // A file's queries and lookup tables, kept where the Hub's Reporting list keeps them
                reports: { state: () => deps.state.globalState, lookups: new LookupTablesStore(lookupFolder) }, openQuery
            });
            return {
                ...tab(buildImportExportPage(asset, mode), session, screen),
                mode: m => session.post({ type: 'importExport', event: 'mode', mode: m }),
                // dobermann#74: a file dropped or pasted anywhere: Import, on its review
                file: (name, base64) => { session.post({ type: 'importExport', event: 'mode', mode: 'import' }); return screen.file(name, base64); }
            };
        },
        // Dobermann issue 7: the app's log; Save is a download, as exports are
        logs: async ({ search }, channel) => {
            const session = sessionFor(channel);
            const controller = new LogsController(session, {
                reader: new LogReader(appLog.store(), runHistory(deps.execution.metadata), () => appLog.recent()),
                requests: { events: id => deps.execution.logging.getExecutionLogs(id) },
                redact: text => appLog.redactor.text(text),
                files: { save: async (name, text) => { await download(name, new TextEncoder().encode(text)); return true; } },
                prefs: deps.state.globalState,
                toast: deps.toast,
                // A line's run, opened in the Console as History opens it
                runs: { get: async id => (await deps.execution.metadata.getExecution(id)) ?? undefined },
                openConsole: (id, isBatch) => deps.openConsole(id, isBatch),
                memory: deps.memory
            }, { search });
            const screen = { handle: (m: Record<string, unknown>) => controller.handleMessage(m as never), dispose: () => controller.dispose() };
            return { ...tab(buildLogsPage(asset), session, screen), search: text => controller.showSearch(text) };
        },
        console: async ({ executionId, isBatch, loading }, channel) => {
            const session = sessionFor(channel);
            const { execution } = deps;
            // #344: its files from the workspace folder: a batch's own and its archive, the rest listed (read as the
            // Console asks for them), saying how far it has got
            const count = (n: number) => n.toLocaleString();
            if (isBatch) loading?.('Finding the batch\'s files in the workspace folder');
            await execution.preloadRun(executionId, { onProgress: (done, total) => { if (total > 1) loading?.(`Reading the batch's files · ${count(done)} of ${count(total)}`); } });
            const config = await buildConsoleReportConfig({ executionId, isBatch, executionMetadataService: execution.metadata, environments: deps.environments }) as unknown as ConsoleWebviewConfig;
            const controller = new ConsoleController(session, {
                metadata: execution.metadata,
                links: execution.store,
                objects: deps.objects,
                batchEngine: execution.engine,
                individualEngine: execution.individualEngine,
                cancelExecution: id => execution.executionService.cancel(id),
                transactionCreator: execution.transactionCreator,
                executionLogging: execution.logging,
                authGate: deps.authGate,
                // (Get new token in the transaction window: the environment page's own sign-in)
                oauth: webOAuthActions(deps.environments, deps.refresher, deps.execution.agent, deps.toast, deps.systems),
                endpoints: deps.endpoints,
                environments: deps.environments,
                systems: deps.systems,   // #62: the rule window
                state: deps.state.globalState,
                settings: deps.settings,
                clipboard: page.clipboard,
                logger: { log: () => undefined, error: (message, error) => webLogger.error(message, error) },
                toast: deps.toast,
                files: {
                    // The browser saves downloads where it saves them: the export is written, then handed over
                    chooseSaveTarget: async name => `/dbmn-app/exports/${Date.now()}/${name}`,   // a download, never the workspace folder
                    exported: async path => {
                        const bytes = takeFile(path);
                        if (bytes) await download(path.split('/').pop() || 'export', bytes);
                        fs.rmSync(path, { force: true });
                    }
                },
                runFiles: {
                    load: paths => execution.loadRunFiles(paths),
                    whole: onProgress => execution.preloadRun(executionId, { whole: true, onProgress })
                },
                host: {
                    close: () => channel.close(),
                    openEndpoint: id => deps.openEndpoint(id),
                    openEnvironment: id => deps.openEnvironment(id),
                    openConsole: (id, batch) => deps.openConsole(id, batch),
                    openRunBatch: (endpoint, chain) => deps.openBatch(endpoint.id, chain),
                    openRunInput: (endpointId, input, variantId) => deps.openRunInput(endpointId, input, variantId),
                    openCompare: compareId => deps.openCompare(compareId),
                    openObject: (objectId, variantId) => deps.openObject ? deps.openObject(objectId, variantId) : Promise.resolve(),
                    runApi: endpoint => deps.runEndpoint(endpoint)
                }
            }, config);
            const summary = config.executionSummary || {};
            return {
                ...tab(buildConsolePage(await template('console/console.html'), asset, config), session, controller),
                ready: () => { void controller.onReady(); },
                name: summary.batchName || summary.endpointName || summary.endpointPath || `Console ${executionId.slice(0, 8)}`, // #445: a batch by its own name
                status: summary.status?.toLowerCase(),
                endpointId: config.endpointId,
                // #470: in a Run Batch tab's place, it opens where Review was
                carryOn: review => controller.carryOn(review)
            };
        },
        environment: async (config, channel) => {
            const session = sessionFor(channel);
            const controller = new EnvironmentEditorController(session, {
                environments: deps.environments,
                systems: deps.systems,
                confirmDestructive: opts => confirmDestructiveInModal(session, opts),
                toast: deps.toast,
                oauth: webOAuthActions(deps.environments, deps.refresher, deps.execution.agent, deps.toast, deps.systems),
                // #344: in the web app, an environment that runs in DBMN for VS Code: its secrets are
                // entered there. The desktop app runs it itself, so they're entered here
                secretsElsewhere: environment => (deps.execution.agent && environment.runOn === 'local-agent' ? 'DBMN for VS Code' : undefined),
                // dobermann#75: Test Connection, from the desktop app's main process (a browser can't reach a database)
                ...(desktopBridge() ? { checkDatabase: bridgeCheckDatabase(desktopBridge()!) } : {}),
                ...(desktopBridge()?.pickDatabaseFile ? { pickDatabaseFile: (current?: string) => desktopBridge()!.pickDatabaseFile!({ ...(current ? { current } : {}) }) } : {}),
                takePendingVariables: async id => {
                    const variables = pendingVariables.get(id);
                    pendingVariables.delete(id);
                    return variables;
                },
                host: { close: () => channel.close() }
            }, config.itemId, config.draft);
            const environment = config.itemId ? await deps.environments.getEnvironment(config.itemId) : undefined;
            const html = buildEnvironmentPage(await template('environment/environment.html'), asset, { id: config.itemId, folder: environment?.folder }, desktopBridge() ? 'desktop' : 'web');
            return tab(html, session, controller);
        }
    };
}
