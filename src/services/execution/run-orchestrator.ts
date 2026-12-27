// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Run API and batch runs: what happens between a Run click and the engine (#343). Moved from
 * ExecutionCommands so VS Code and the web app run the same path: the environment and its
 * production guard, ENV variables, the values form, headers, sign-in, then the transaction
 * and the engine. Hosts supply RunOrchestratorDeps; VS Code's ExecutionCommands builds them
 * from its container.
 */
import { missingObjectsMessage, runOf, type BusinessObject } from '../../data-loading/business-objects';
import { withoutChains } from '../../data-loading/template-write';
import { valuesAsMapped } from '../../data-loading/template-steps';
import { ExecutionLinkInput } from '../chain/chain-types';
import { APIEndpointConfig } from '../../apiConfigManager';
import { EnvironmentConfig } from '../../environmentManager';
import { TemplateParser } from '../../data-loading/template-parser';
import type { EnvironmentManager } from '../../environmentManager';
import type { APIEndpointManager } from '../../apiEndpointManager';
import { PerformanceMonitorService } from '../monitoring/performance-monitor.service';
import { ColumnMapping } from '../../data-loading/types';
import { ExecutionErrorHandlerService } from '../error-handling/execution-error-handler.service';
import { ensureHeaderVariables } from '../environment/header-variable-check';
import { headerVariableNames, VariableBearer, variablesMissingAValue } from '../environment/variable-options';
import { ExecutionHeaderPreparationService, IExecutionHeaderPreparationService } from '../headers/execution-header-preparation.service';
import { IParameterCollectionService } from '../parameter/parameter-collection.interface';
import { ParameterCollectionService } from '../parameter/parameter-collection.service';
import { IVariableResolutionService } from '../variable/variable-resolution.interface';
import { VariableResolutionService } from '../variable/variable-resolution.service';
import { extractVariablesFromJsonTemplate } from '../../data-loading/json-template-parser';
import { IDbmnTelemetry } from '../dbmn-auth/dbmn-auth.interface';
import { RunCancelledError } from '../../errors/run-cancelled-error';
import { BulkLoadResult, bulkLoadFailure } from '../../webviews/run-batch/bulk-load-result';
import { PaginationDetectorService } from '../pagination/pagination-detector.service';
import { batchRowRequest, pagedEndpoint, pagesByRule, pagingRuleOf, runsAsWritten, type PagingSystem } from '../pagination/paging-rule';
import { pagesInAll } from '../pagination/page-range';
import { isProductionEnvironment } from '../ui/production-guard.service';
import { readRunFileIfExists } from '../run-content/run-content-store';
import type { ExecutionMetadata } from '../../storage/execution-metadata';
import { offeredValues, runsForFields, type RunValuesHistory } from '../run-values/run-values-history';
import type { IExtensionDiagnosticLogger } from '../logging/extension-diagnostic-logger.interface';
import type { ITransactionPreparationService } from '../transaction-preparation/transaction-preparation.interface';
import type { ModalHost } from '../../screens/modal.types';
import { substituteEnvDeep, substituteEnvVariables } from '../environment/env-template';
import { unresolvedVariables } from './unresolved-variables';
import { oneBracePlaces, oneBracesInWords, unnamedInWords, unnamedPlaceholders, withPlaceholderNames } from '../../data-loading/nameless-placeholders';
import { checkReadOnlySql } from '../sql/sql-guard';
import { sqlConnectionFor, type SystemKindInfo } from '../sql/sql-settings';
import { inputProblem, sqlInputFields, sqlInputs, sqlRunValues } from '../sql/sql-run-values';
import { sqlRequestBody } from '../sql/sql-request-executor';
import { baseUrlVariableNames, fillBaseUrl } from '../../utils/environment-url';

/** A saved response's body when the API answered 2xx (its envelope: { httpStatus, data }), else undefined. */
function answeredBody(file: string | undefined): unknown {
    const text = file ? readRunFileIfExists(file) : undefined;
    if (!text) return undefined;
    try {
        const saved = JSON.parse(text) as { httpStatus?: number; data?: unknown };
        return typeof saved?.httpStatus === 'number' && saved.httpStatus >= 200 && saved.httpStatus < 300 ? saved.data : undefined;
    } catch {
        return undefined;
    }
}

/** #424: an environment's base URL with its variables filled; undefined without one. */
function filledBaseUrlOf(environment: { baseUrl?: string; variables?: Record<string, string> } | undefined): string | undefined {
    return environment?.baseUrl ? fillBaseUrl(environment.baseUrl, environment.variables) : undefined;
}

/** The preparation service and the batch engine (VS Code: its ServiceBootstrap). */
export interface RunPipeline {
    getTransactionPreparationService(): ITransactionPreparationService | undefined | null;
    getBatchExecutionEngine(): { executeRecord(executionId: string): Promise<unknown>; updateBatchErrorMode(batchId: string, config: { stopOnFirstError: boolean }): Promise<void>; updateBatchConcurrency?(batchId: string, threads: number): Promise<unknown> } | undefined | null;
}

/** What Run Batch's Execute sends. */
export interface BulkLoadRequest {
    endpointId: string;
    jsonData: Array<Record<string, unknown>>;
    mappings: Array<{ variable: string; column: string | null }>;
    batchName?: string;
    parallelProcessing?: { enabled: boolean; maxConcurrency: number };
    repeatableQueryParam?: { enabled: boolean; paramKey: string; pattern: string; separator: string; maxUrlLength: number; maxPerRequest?: number | null };
    totalTransactions?: number | null;
    nestingLevel?: number | null;
    chainedFrom?: Omit<ExecutionLinkInput, 'targetExecutionId'>;
    /** #470: Error handling chosen in Execute's confirmation: stop at the first failed request (else keep going). */
    stopOnFirstError?: boolean;
    /** #30: variables whose chain Run Batch's Map worked out already (the values carry it): the template's is left out. */
    replacedChains?: string[];
    /** dobermann#74: the endpoint's variant to run (its body, batch settings); none: the default. */
    variantId?: string;
    /** The environment to run in, by id: the one that was checked and confirmed, whatever the header says by now. None: the active one. */
    environmentId?: string;
    /** The caller has asked about production already (Run Batch's own window). Otherwise a production environment is asked about here. */
    productionConfirmed?: boolean;
    [key: string]: unknown;
}

/** What a caller with no screen can follow a batch by. */
export interface BulkLoadHooks {
    /** The batch exists and is about to send its first request: its id, to ask how it is going (buildSafeRunReport). */
    onStarted?(batchId: string): void;
}

/** How one batch runs, past its rows and mappings. */
interface BatchRunOptions extends BulkLoadHooks {
    stopOnFirstError?: boolean;
    environmentId?: string;
}

/** What the commands pass: a catalogue item ({ itemType: 'endpoint', endpoint }) or the endpoint itself. */
type EndpointCommandInput = { itemType?: string; endpoint?: APIEndpointConfig };

export interface RunOrchestratorDeps {
    logger: IExtensionDiagnosticLogger;
    environments: EnvironmentManager;
    endpoints: Pick<APIEndpointManager, 'getEndpoint'>;
    pipeline: RunPipeline;
    /** Runs one prepared individual transaction and opens its Console. */
    individualEngine(): { executeIndividual(executionId: string): Promise<{ duration: number; success?: boolean; httpStatus?: number }> } | undefined;
    /** Where the values form opens (the Hub). */
    modal(): ModalHost | undefined;
    /** Issue #65/#311: the environment's credentials, asked for just in time. False when the user cancelled. */
    ensureAuthenticated(environment: unknown): Promise<boolean>;
    /**
     * Issue #396: whether the environment's own sign-in is usable right now, without asking.
     * Lets a batch that needs the DBMN account as well name both sign-ins at once.
     */
    isEnvironmentSignedIn?(environment: unknown): Promise<boolean>;
    telemetry?(): IDbmnTelemetry | undefined;
    /** The DBMN in-app sign-in, when a run needs a DBMN identity. */
    promptSignIn(): Promise<void>;
    /** GitHub Issue #273: confirm a live run against production. False when cancelled. */
    confirmProduction(environment: unknown, action: string): Promise<boolean>;
    /** The DBMN workspace folder runs write their files under. */
    workspaceRoot(): Promise<string>;
    /** GitHub Issue #247: links between runs. */
    links?(): { addExecutionLink?(link: ExecutionLinkInput): Promise<unknown> } | undefined;
    toast: { error(message: string): void };
    /** dobermann#74: the business objects an endpoint's body places, put in at run time. */
    objects?(): { getAllObjects(): Promise<BusinessObject[]> } | undefined;
    /** dobermann#75: Systems, to tell a database environment from an API one before an SQL endpoint runs. */
    systems?(): { getSystem(id: string): Promise<SystemKindInfo | undefined> } | undefined;
    /** An endpoint's System, for its paging rule (in every host: a batch row's page templates go by it). */
    pagingSystem?(id: string): Promise<PagingSystem | undefined>;
    /** The values earlier runs were given, on this device: the values window opens on the last run's. */
    runValues?(): RunValuesHistory | undefined;
    /** The runs as History keeps them: a saved query's run waits on its run, and reads its pages, here. */
    records?(): BackgroundRecords | undefined;
    /** Waits between looks at a run still going (tests: none). */
    pause?(ms: number): Promise<void>;
}

/** Which saved query, and which of its views, started a run in the background. */
export interface StartedBy { queryId: string; queryName: string; viewId: string; viewName: string }

/** What a saved query's view runs (runInBackground): nothing is asked for and no Console opens. */
export interface BackgroundRunRequest {
    endpointId: string;
    /** By id: the environment's name may be shared, its id is not. */
    environmentId: string;
    /** Header variable values for this run (org 880), laid over the environment's own: the environment is never changed. */
    variables?: Record<string, string>;
    /** The endpoint's own inputs ({{id}} in its path or query): nothing can ask during a query's run. */
    values?: Record<string, string>;
    /** A production environment was confirmed for this run by the caller (once for a whole query). */
    productionConfirmed?: boolean;
    /** A request that may change data (any method but GET) was confirmed by the caller, in any environment (once a click). */
    sendConfirmed?: boolean;
    startedBy: StartedBy;
    /** One request, as Run API sends it: the first page of a paged GET, not every page. */
    firstPageOnly?: boolean;
    /** The rest of the pages, this many at once (1, 2, 4, 8 or 16; else one at a time). */
    threads?: number;
}

/**
 * How it went. `error` is in fixed words with the HTTP status at most, never the API's own message: a query keeps it.
 * `executionId`: the run (or the pages' batch) it made, when it made one.
 */
export type BackgroundRunResult =
    | { ok: true; executionId: string; isBatch: boolean }
    | { ok: false; error: string; executionId?: string; httpStatus?: number };

export interface BackgroundRecords {
    getExecution(id: string): Promise<ExecutionMetadata | null>;
    getBatchMemberExecutions(batchId: string): Promise<ExecutionMetadata[]>;
}

/** A run in the background: its environment, as the request laid its values over it, and who started it. */
interface BackgroundRun { environment: EnvironmentConfig; startedBy: StartedBy }

/** A run's status that means it won't go further: finished one way or another, or paused (a query doesn't wait on it). */
const NOT_GOING = new Set(['completed', 'completed_with_errors', 'failed', 'error', 'stopped', 'cancelled', 'paused']);

export class RunOrchestrator {
    protected pipeline: RunPipeline;
    /** The endpoint a bulk load runs (VS Code: APIEndpointManager). */
    private get endpoints() {
        return this.deps.endpoints;
    }
    private performanceMonitor: PerformanceMonitorService;
    private executionErrorHandler: ExecutionErrorHandlerService;
    private headerPreparationService: IExecutionHeaderPreparationService | null = null;
    private parameterCollectionService: IParameterCollectionService;
    private variableResolutionService: IVariableResolutionService;
    private logger: IExtensionDiagnosticLogger;

    constructor(protected readonly deps: RunOrchestratorDeps) {
        this.logger = deps.logger;
        this.pipeline = deps.pipeline;
        this.performanceMonitor = new PerformanceMonitorService(this.logger);
        this.executionErrorHandler = new ExecutionErrorHandlerService(this.logger);
        this.parameterCollectionService = new ParameterCollectionService(this.logger, () => deps.modal(), () => deps.runValues?.());
        // Issue #113 & #126
        this.variableResolutionService = new VariableResolutionService();
        this.initializeHeaderPreparationService();
    }

    /**
     * Initialize header preparation service with service isolation
     * Following Architecture.md patterns - optional services don't break core functionality
     */
    private initializeHeaderPreparationService(): void {
        try {
            this.headerPreparationService = new ExecutionHeaderPreparationService();

            this.logger.debug('[ExecutionCommands] Header preparation service initialized successfully');
        } catch (error) {
            // Graceful degradation - execution continues without auto-headers if service fails
            this.logger.error('[ExecutionCommands] Failed to initialize header preparation service', error instanceof Error ? error : undefined);
            this.headerPreparationService = null;

        }
    }

    /**
     * Prepares endpoint headers by merging environment headers with endpoint headers
     * and substituting variables (Issues #113 and #126)
     * Following Architecture.md service isolation - graceful degradation if service unavailable
     */
    private async prepareEndpointHeaders(
        endpoint: APIEndpointConfig,
        /** By id (the stored environment), or the environment itself (a saved query's run: its header values laid over) */
        environmentId: string | EnvironmentConfig
    ): Promise<{
        enhancedEndpoint: APIEndpointConfig;
        headerMetadata: string
    }> {
        // If header preparation service is not available, return original endpoint
        if (!this.headerPreparationService) {
            return {
                enhancedEndpoint: endpoint,
                headerMetadata: 'Header preparation service unavailable - using original headers'
            };
        }

        try {
            // Get environment config for headers and variables (Issue #126)
            const environmentManager = this.deps.environments;
            const environment = typeof environmentId === 'string' ? await environmentManager.getEnvironment(environmentId) : environmentId;

            if (!environment) {
                return {
                    enhancedEndpoint: endpoint,
                    headerMetadata: `Environment ${String(environmentId)} not found - using original headers`
                };
            }

            // Build resolved variables from environment.variables (Issue #126)
            const resolvedVariables: Record<string, string> = {};
            if (environment.variables) {
                for (const [key, value] of Object.entries(environment.variables)) {
                    if (typeof value === 'string') {
                        resolvedVariables[key] = value;
                    }
                }
            }
            // Prepare headers using the new method with variable substitution
            // Note: DBMN tokens are injected at execution time via authMethod='dbmn' in dobermann.ts.
            // {{A8:date}} and {{A8:datetime}} in a header (the environment's or the endpoint's): the run's start, as a body
            // has them, formats and date maths too; once per run (James, 2026-12-10: they were sent as typed)
            const enhancedEndpoint = await this.headerPreparationService.prepareHeadersWithVariables(
                endpoint,
                environment,
                resolvedVariables,
                await headerSystemValues(endpoint, environment)
            );

            // Build metadata for logging
            const envHeaderCount = environment.headers ? Object.keys(environment.headers).filter(
                k => environment.headers![k].enabled
            ).length : 0;
            const endpointHeaderCount = endpoint.headers ? Object.keys(endpoint.headers).length : 0;
            const useEnvHeaders = endpoint.useEnvironmentHeaders !== false;

            const headerMetadata = `Headers: ${envHeaderCount} env (${useEnvHeaders ? 'enabled' : 'disabled'}), ${endpointHeaderCount} endpoint | Variables: ${Object.keys(resolvedVariables).join(', ') || 'none'}`;

            return {
                enhancedEndpoint,
                headerMetadata
            };

        } catch (error) {
            // Graceful degradation - use original endpoint if header preparation fails
            console.warn('[ExecutionCommands] Header preparation failed, using original headers:', error);

            return {
                enhancedEndpoint: endpoint,
                headerMetadata: `Header preparation failed: ${(error as Error).message}`
            };
        }
    }

    /**
     * Run API Endpoint Command
     * Can be called from tree view, command palette, or webview
     */
    async runApiEndpointCommand(item?: EndpointCommandInput | APIEndpointConfig): Promise<void> {
        // Extract endpoint from different input types (outside try block for error handler access)
        const given = this.extractEndpoint(item);
        if (!given) {
            this.deps.toast.error('No endpoint selected for execution');
            return;
        }
        // dobermann#75: an SQL endpoint runs its query on the database in the header: no objects, headers or sign-in
        if (given.method === 'SQL') {
            await this.runSqlEndpoint(given);
            return;
        }
        // dobermann#74: an object its body places goes in its slot (the editor has put its pick in already; from the
        // Hub's list, the object's default variant)
        const objects = (await this.deps.objects?.()?.getAllObjects().catch(() => [])) || [];
        const placed = runOf(given, objects);
        if (placed.missing.length) {
            this.deps.toast.error(missingObjectsMessage(placed.missing));
            return;
        }
        const picked = placed.endpoint;
        // A {{}} or {{:type}} in the path, a query parameter or a header takes its name from where it stands (James,
        // 2026-12-21: "Take the name"; AsnId={{}} → {{AsnId}}), so the values window asks for AsnId. One with no name to
        // take is not sent, every place said, before an environment is asked for or any values
        const unnamed = unnamedPlaceholders(picked);
        if (unnamed.length) {
            this.deps.toast.error(`Not sent: ${unnamedInWords(unnamed)}`);
            return;
        }
        // A word in one brace, {gtin}, would go out as that text (James, 2026-12-27: "Single brace is an error")
        const oneBrace = oneBracePlaces(picked);
        if (oneBrace.length) {
            this.deps.toast.error(`Not sent: ${oneBracesInWords(oneBrace)}`);
            return;
        }
        const endpoint = withPlaceholderNames(picked);

        try {
            // STEP 1: Get active environment and its organization (if set)
            const environmentManager = this.deps.environments;
            const activeEnvironment = await environmentManager.getActiveEnvironment();

            if (!activeEnvironment) {
                this.deps.toast.error('No active environment. Please select an environment before executing API calls.');
                return;
            }

            // GitHub Issue #273: guard live execution against a production environment.
            // No-op for non-production environments and while a suppression window is active.
            if (!(await this.deps.confirmProduction(activeEnvironment, 'Run'))) {
                return; // user cancelled the production confirmation
            }

            // #424: every header variable (the org among them) holds one of its options, asked for if not
            if (!(await ensureHeaderVariables(activeEnvironment, environmentManager, { modal: () => this.deps.modal(), toast: this.deps.toast }))) {
                return; // cancelled, or nowhere to ask
            }
            // What the prompt saved is in the stored environment, not in the copy read before it:
            // everything from here on uses this one, or the first run after a pick sends it empty
            const settledEnvironment = (await environmentManager.getActiveEnvironment()) ?? activeEnvironment;

            // Recorded with the run: the `org` variable, if the environment keeps one
            const selectedOrganization = settledEnvironment.variables?.org;

            // GitHub Issue #165: Validate ENV variables are present in environment before execution
            const missingEnvVars = this.validateEnvVariables(endpoint, settledEnvironment.variables || {});
            if (missingEnvVars.length > 0) {
                this.deps.toast.error(
                    `Missing environment variables: ${missingEnvVars.join(', ')}. ` +
                    `Please add these variables to the "${settledEnvironment.name}" environment before executing.`
                );
                return;
            }

            // STEP 2: the values the endpoint gives itself (Issue #113). An environment's value is used only where it is
            // named, {{ENV:name}}, filled below; a plain {{name}} is the person's to fill in, even when the environment has
            // a variable of that name (James, 2026-12-24: "If we wanted sku, we would go ENV:sku and only then")
            const preResolvedVariables: Record<string, string> = {};
            if (endpoint.variables) {
                for (const [key, value] of Object.entries(endpoint.variables)) {
                    preResolvedVariables[key] = String(value);
                }
            }

            this.logger.debug('[ExecutionCommands] Pre-resolved variables from environment/endpoint', undefined, {
                endpointId: endpoint.id,
                preResolvedCount: Object.keys(preResolvedVariables).length,
                preResolvedKeys: Object.keys(preResolvedVariables)
            });

            // STEP 3: Collect parameters for template variables, skipping pre-resolved ones
            let enhancedEndpoint = endpoint;
            const collectionResult = await this.parameterCollectionService.collectParametersWithPreResolved(
                endpoint.body || '',
                endpoint.name,
                preResolvedVariables,
                endpoint.path,
                endpoint.queryParams as Record<string, string>,
                endpoint.headers,
                endpoint.id
            );

            if (collectionResult.cancelled) {
                this.logger.debug('[ExecutionCommands] User cancelled parameter collection');
                return;
            }

            if (collectionResult.error) {
                // (a template's mistake is said as it is: it isn't a failure to collect)
                this.deps.toast.error(/^The template has a mistake/.test(collectionResult.error)
                    ? collectionResult.error : `Failed to collect parameters: ${collectionResult.error}`);
                return;
            }

            // GitHub Issue #162: Apply timezone conversion for datetime parameters
            // User enters datetime in system timezone, convert to environment's target timezone
            if (collectionResult.parameters && settledEnvironment.targetTimezone) {
                const targetTimezone = settledEnvironment.targetTimezone;
                const systemTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

                // Only convert if target is different from system timezone
                if (targetTimezone !== systemTimezone && targetTimezone !== 'UTC') {
                    this.applyTimezoneConversionToParameters(collectionResult.parameters, systemTimezone, targetTimezone);
                }
            }

            // Apply variable replacements to URL, query params, and headers
            // GitHub Issue #145: Body is NOT replaced here - it's passed to JsonGenerator with userParameters
            // This ensures Run API uses the SAME code path as Run Batch
            if (collectionResult.parameters && Object.keys(collectionResult.parameters).length > 0) {
                // NOTE: Body is intentionally NOT replaced - JsonGenerator handles it with userParameters
                const mapped = valuesAsMapped(collectionResult.parameters);
                const updatedPath = endpoint.path ?
                    this.parameterCollectionService.replaceVariablesInUrl(endpoint.path, mapped) :
                    endpoint.path;

                const updatedQueryParams = endpoint.queryParams ?
                    this.parameterCollectionService.replaceVariablesInQueryParams(endpoint.queryParams, mapped) :
                    endpoint.queryParams;

                const updatedHeaders = endpoint.headers ?
                    this.parameterCollectionService.replaceVariablesInHeaders(endpoint.headers, mapped) :
                    endpoint.headers;

                // Create a new endpoint object - body stays as original template
                enhancedEndpoint = {
                    ...endpoint,
                    // body: NOT changed - template with {{}} patterns goes to JsonGenerator
                    path: updatedPath,
                    queryParams: updatedQueryParams,
                    headers: updatedHeaders
                };

                this.logger.debug('[ExecutionCommands] Parameters collected - body passed to JsonGenerator, URL/headers replaced', undefined, {
                    endpointId: endpoint.id,
                    parameterCount: Object.keys(collectionResult.parameters).length,
                    bodyHandledByJsonGenerator: true, // GitHub Issue #145: Body uses same path as Run Batch
                    hasUrlVariables: !!endpoint.path && this.parameterCollectionService.extractVariablesFromUrl(endpoint.path).length > 0,
                    hasQueryParamVariables: !!endpoint.queryParams && this.parameterCollectionService.extractVariablesFromQueryParams(endpoint.queryParams).length > 0,
                    hasHeaderVariables: !!endpoint.headers && this.parameterCollectionService.extractVariablesFromHeaders(endpoint.headers).length > 0
                });
            }

            // {{ENV:name}} in the path, the query parameters and the headers: the environment's
            // values, before the check below (the values form skips them on purpose, so until
            // here they were still templates and a path such as /{{ENV:region}}/orders was refused)
            enhancedEndpoint = {
                ...enhancedEndpoint,
                path: enhancedEndpoint.path ? substituteEnvVariables(enhancedEndpoint.path, settledEnvironment.variables) : enhancedEndpoint.path,
                queryParams: substituteEnvDeep(enhancedEndpoint.queryParams, settledEnvironment.variables),
                headers: substituteEnvDeep(enhancedEndpoint.headers, settledEnvironment.variables)
            };

            // Validate no unresolved template variables remain before execution
            const unresolvedVars = unresolvedVariables(enhancedEndpoint);
            if (unresolvedVars.length > 0) {
                const varList = unresolvedVars.slice(0, 5).join(', ');
                const suffix = unresolvedVars.length > 5 ? ` and ${unresolvedVars.length - 5} more` : '';
                this.deps.toast.error(
                    `Cannot execute API: Unresolved template variables found: ${varList}${suffix}. ` +
                    `Please provide values for these variables or remove them from the endpoint configuration.`
                );
                return;
            }

            this.logger.debug('[ExecutionCommands] Running API endpoint', undefined, {
                endpointId: endpoint.id,
                selectedOrganization
            });

            // GitHub Issue #94: Detect pagination configuration
            const paginationDetectorService = new PaginationDetectorService();
            const paginationConfig = paginationDetectorService.detectPagination(enhancedEndpoint);

            if (paginationConfig.enabled) {
                // Route to paginated execution (creates batch + batch_member)
                this.logger.debug('[ExecutionCommands] Pagination detected, routing to paginated execution', undefined, {
                    endpointId: endpoint.id,
                    paginationConfig
                });

                const { duration } = await this.performanceMonitor.timeOperation(
                    'paginated-execution',
                    () => this.executePaginatedAPI(enhancedEndpoint, selectedOrganization, paginationConfig),
                    { endpointId: endpoint.id }
                );
            } else {
                // Execute using Transaction Preparation + Pure Execution architecture
                // GitHub Issue #145: Pass user parameters so JsonGenerator handles body (same as Run Batch)
                const { duration } = await this.performanceMonitor.timeOperation(
                    'individual-execution',
                    () => this.executeIndividualAPI(enhancedEndpoint, selectedOrganization, collectionResult.parameters || {}),
                    { endpointId: endpoint.id }
                );
            }

        } catch (error) {
            // Process error through error handler
            const executionError = this.executionErrorHandler.processError(
                error instanceof Error ? error : new Error(String(error)),
                {
                    endpointId: endpoint?.id || 'unknown',
                    architecture: 'new',
                    operation: 'individual-api-execution',
                    phase: 'execution'
                }
            );

            // Show user-friendly error message
            this.deps.toast.error(`API execution failed: ${executionError.userMessage}`);

            // Provide suggestions if available
            const suggestions = this.executionErrorHandler.getErrorSuggestions(executionError);
            if (suggestions.length > 0) {
                const suggestionText = suggestions.join('\n• ');
            }

            this.logger.error('[ExecutionCommands] API execution error', undefined, this.executionErrorHandler.formatErrorForLogging(executionError));
        }
    }

    /**
     * A saved query's view runs its API, in the background (2026-12-27, James: "what do we need to build … to support
     * this"). The same path as Run API, with these differences:
     *  - the environment is the one named by id, with the view's header values laid over a copy: the header's pick
     *    and the saved environment never change;
     *  - nothing is asked: a header value, an input or a sign-in that is missing fails the run, in words; production,
     *    and any method but GET anywhere, runs only when the caller confirmed it (a query asks once a click);
     *  - any method, one request (SQL endpoints come later): a POST sends its body from its template and the values given,
     *    and an input it lacks fails the run before anything is sent. A batch from a file or a table is never sent again
     *    this way: its query view only reads (query-runs readsOnly);
     *  - every page: on a System with a paging rule (or an endpoint's own page templates) the pages are fetched as a
     *    paged batch, all of them, and a page that fails fails the run;
     *  - no Console opens; the run is marked with the query (startedBy), for History.
     * Resolves when the run has finished. Never throws: a failure is the result.
     */
    async runInBackground(request: BackgroundRunRequest): Promise<BackgroundRunResult> {
        const fail = (error: string, more: { executionId?: string; httpStatus?: number } = {}): BackgroundRunResult => ({ ok: false, error, ...more });
        try {
            const records = this.deps.records?.();
            if (!records) return fail('Runs can\'t be read here.');
            const given = await this.endpoints.getEndpoint(request.endpointId);
            if (!given) return fail('Its endpoint is no longer here.');
            // Any method (James, 2026-12-27: "Let users compare ANYTHING… its just based on what the API returns"):
            // a POST's body is made from its template and the view's inputs, as a single run's is
            const method = String(given.method || 'GET').toUpperCase();
            // (James, 2026-12-27: Run query asks before it sends one, anywhere; a caller that didn't ask sends nothing)
            if (method !== 'GET' && request.sendConfirmed !== true) return fail(`Not sent: a ${method} is sent only once confirmed.`);
            const objects = (await this.deps.objects?.()?.getAllObjects().catch(() => [])) || [];
            const placed = runOf(given, objects);
            if (placed.missing.length) return fail(missingObjectsMessage(placed.missing));
            const unnamed = unnamedPlaceholders(placed.endpoint);
            if (unnamed.length) return fail(`Not sent: ${unnamedInWords(unnamed)}`);
            const oneBrace = oneBracePlaces(placed.endpoint);
            if (oneBrace.length) return fail(`Not sent: ${oneBracesInWords(oneBrace)}`);
            const system = placed.endpoint.systemId ? await this.deps.pagingSystem?.(placed.endpoint.systemId).catch(() => undefined) : undefined;
            const endpoint = runsAsWritten(withPlaceholderNames(placed.endpoint), system);

            const stored = await this.deps.environments.getEnvironment(request.environmentId);
            if (!stored) return fail('Its environment is no longer here.');
            const secret = Object.keys(request.variables ?? {}).filter(name => ((stored as EnvironmentConfig & { secretVariables?: string[] }).secretVariables ?? []).includes(name));
            if (secret.length) return fail(`${secret.join(', ')} is secret: a query can't set it.`);
            const environment: EnvironmentConfig = { ...stored, variables: { ...(stored.variables ?? {}), ...(request.variables ?? {}) } };
            if (isProductionEnvironment(environment as never) && !request.productionConfirmed) return fail(`${environment.name} is production: it runs only once confirmed.`);
            const options = new Map<string, string[]>();
            for (const name of [...headerVariableNames(environment), ...baseUrlVariableNames(environment.baseUrl)]) {
                options.set(name, await this.deps.environments.getVariableOptions(environment.id, name).catch(() => []));
            }
            const missing = variablesMissingAValue(environment, name => options.get(name) ?? [], baseUrlVariableNames(environment.baseUrl));
            if (missing.length) return fail(`${environment.name}: ${missing.map(v => v.name).join(', ')} needs a value.`);
            const missingEnv = this.validateEnvVariables(endpoint, environment.variables || {});
            if (missingEnv.length) return fail(`${environment.name} has no ${missingEnv.join(', ')}.`);
            // (the environment's own sign-in, looked at without asking)
            const signedIn = this.deps.isEnvironmentSignedIn ? await this.deps.isEnvironmentSignedIn(environment).catch(() => false) : false;
            if (!signedIn) return fail(`${environment.name}: sign in first.`);

            // The view's inputs, in the path, query and headers (the body takes them as a Run API's does)
            // (the endpoint's own values first, as Run uses them; the view's over them)
            const own = Object.fromEntries(Object.entries((endpoint as { variables?: Record<string, unknown> }).variables ?? {})
                .filter(([, value]) => value !== undefined && value !== null && value !== '').map(([key, value]) => [key, String(value)]));
            const values: Record<string, string> = { ...own, ...(request.values ?? {}) };
            const mapped = valuesAsMapped(values);
            let filled: APIEndpointConfig = {
                ...endpoint,
                path: endpoint.path ? this.parameterCollectionService.replaceVariablesInUrl(endpoint.path, mapped) : endpoint.path,
                queryParams: endpoint.queryParams ? this.parameterCollectionService.replaceVariablesInQueryParams(endpoint.queryParams, mapped) : endpoint.queryParams,
                headers: endpoint.headers ? this.parameterCollectionService.replaceVariablesInHeaders(endpoint.headers, mapped) : endpoint.headers
            };
            filled = {
                ...filled,
                path: filled.path ? substituteEnvVariables(filled.path, environment.variables) : filled.path,
                queryParams: substituteEnvDeep(filled.queryParams, environment.variables),
                headers: substituteEnvDeep(filled.headers, environment.variables)
            };
            const background: BackgroundRun = { environment, startedBy: request.startedBy };
            const organization = environment.variables?.org;
            const rule = pagingRuleOf(system);
            const detector = new PaginationDetectorService();
            // Paged by the System's rule, from its first page: every page
            const paged = rule && pagesByRule(method) && !request.firstPageOnly ? pagedEndpoint(filled, undefined, rule) : filled;
            // (said by name: sku, not {{sku}}; the page templates are the paging's own). The body's own inputs as well:
            // generated (A8:), environment (ENV:) and calculated (FX:) values are filled by the run itself
            const unresolved = unresolvedVariables(paged).map(v => v.replace(/^\{\{\s*|\s*\}\}$/g, '')).filter(name => !/^A8:(PAGE|SIZE)\b/.test(name));
            if (paged.body) {
                const template = typeof paged.body === 'string' ? paged.body : JSON.stringify(paged.body);
                for (const v of extractVariablesFromJsonTemplate(template).variables) {
                    if (v.isA8Variable || v.isEnvVariable || v.isCalculated || !v.resolvedName || v.resolvedName in values || unresolved.includes(v.resolvedName)) continue;
                    unresolved.push(v.resolvedName);
                }
            }
            if (unresolved.length) return fail(`It needs a value for ${unresolved.slice(0, 5).join(', ')}.`);
            const paging = detector.detectPagination(paged);
            if (paging.enabled) return await this.allPagesInBackground(paged, organization, paging, background, records, request.threads);

            const single = await this.executeIndividualAPI(paged, organization, values, background);
            if (!single) return fail('It didn\'t start.');
            const run = await this.untilNotGoing(records, single.executionId);
            return this.howItWent(run, single.executionId, false);
        } catch (error) {
            this.logger.error('[RunOrchestrator] A query\'s run failed', error instanceof Error ? error : undefined);
            // (the body's last check names what wasn't filled in, in our words; nothing was sent)
            const message = error instanceof Error ? error.message : '';
            return fail(/wasn't filled in, so nothing was sent/.test(message) ? message : 'It stopped before it finished.');
        }
    }

    /** A paged GET in the background: its first page, then every page after it, into one batch. */
    private async allPagesInBackground(endpoint: APIEndpointConfig, organization: string | undefined, paging: unknown, background: BackgroundRun, records: BackgroundRecords, threads?: number): Promise<BackgroundRunResult> {
        const batchId = await this.executePaginatedAPI(endpoint, organization, paging, background);
        if (!batchId) return { ok: false, error: 'Its pages didn\'t start.' };
        let batch = await this.untilNotGoing(records, batchId);
        let pages = await records.getBatchMemberExecutions(batchId);
        const failed = this.failedPage(pages, batchId, batch);
        if (failed) return failed;
        const first = [...pages].sort((a, b) => new Date(a.createdAt ?? 0).getTime() - new Date(b.createdAt ?? 0).getTime())[0];
        const all = pagesInAll((batch?.endpointConfig as APIEndpointConfig | undefined) ?? endpoint, answeredBody(first?.responseFile));
        if (all && all.pages > pages.length) {
            const preparation = this.pipeline.getTransactionPreparationService();
            const engine = this.pipeline.getBatchExecutionEngine();
            if (!preparation?.preparePageRange || !engine) return { ok: false, error: 'Its other pages can\'t be fetched here.', executionId: batchId };
            if (threads) await engine.updateBatchConcurrency?.(batchId, threads);
            await preparation.preparePageRange(batchId, all.pages - pages.length, all.pageSize);
            await engine.executeRecord(batchId);
            batch = await this.untilNotGoing(records, batchId);
            pages = await records.getBatchMemberExecutions(batchId);
            const failedLater = this.failedPage(pages, batchId, batch);
            if (failedLater) return failedLater;
        }
        return { ok: true, executionId: batchId, isBatch: true };
    }

    /** The first page that didn't come back, in words ("Page 7 of 12: HTTP 500"), or none. */
    private failedPage(pages: ExecutionMetadata[], batchId: string, batch: ExecutionMetadata | null): BackgroundRunResult | undefined {
        const ordered = [...pages].sort((a, b) => (a.rowStart ?? 0) - (b.rowStart ?? 0));
        const bad = ordered.findIndex(p => String(p.status).toLowerCase() !== 'completed');
        if (bad < 0 && ordered.length && String(batch?.status).toLowerCase() === 'completed') return undefined;
        if (bad < 0) return this.howItWent(batch, batchId, true);
        const page = ordered[bad];
        const httpStatus = typeof page.httpStatus === 'number' ? page.httpStatus : undefined;
        return { ok: false, error: `Page ${bad + 1} of ${ordered.length}: ${httpStatus ? `HTTP ${httpStatus}` : String(page.status).toLowerCase() === 'pending' ? 'not sent' : 'no answer'}.`, executionId: batchId, ...(httpStatus ? { httpStatus } : {}) };
    }

    /** How a finished run went, in fixed words. */
    private howItWent(run: ExecutionMetadata | null, executionId: string, isBatch: boolean): BackgroundRunResult {
        const status = String(run?.status ?? '').toLowerCase();
        if (status === 'completed') return { ok: true, executionId, isBatch };
        const httpStatus = typeof run?.httpStatus === 'number' && run.httpStatus > 0 ? run.httpStatus : undefined;
        const error = httpStatus ? `The API answered HTTP ${httpStatus}.`
            : status === 'paused' ? 'It was paused.'
            : status === 'stopped' || status === 'cancelled' ? `It was ${status}.`
            : 'It got no answer.';
        return { ok: false, error, executionId, ...(httpStatus ? { httpStatus } : {}) };
    }

    /** The run once it has stopped going (finished, failed, stopped or paused). */
    private async untilNotGoing(records: BackgroundRecords, id: string): Promise<ExecutionMetadata | null> {
        const pause = this.deps.pause ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
        for (;;) {
            const run = await records.getExecution(id);
            if (!run || NOT_GOING.has(String(run.status).toLowerCase())) return run;
            await pause(500);
        }
    }

    /**
     * dobermann#75: Run on an SQL endpoint. The environment in the header must be one of a Database System's, complete;
     * a production one is confirmed as any run is. The inputs are asked for, the generated dates and environment
     * variables filled, and the run is recorded with `{ sql, values }` as its request, then run by the same engine as
     * Run API, whose executor sends it to the database (SqlRoutingExecutor). The query itself is checked where it runs.
     */
    private async runSqlEndpoint(endpoint: APIEndpointConfig): Promise<void> {
        const sql = endpoint.body || '';
        // (a host without Systems here is one that can't reach a database: the web app)
        if (!this.deps.systems) {
            this.deps.toast.error('SQL endpoints run in VS Code and the desktop app');
            return;
        }
        try {
            const environment = await this.deps.environments.getActiveEnvironment();
            const system = environment?.systemId ? await this.deps.systems?.()?.getSystem(environment.systemId) : undefined;
            const target = sqlConnectionFor(system, environment ?? undefined);
            if (!target.ok) {
                this.deps.toast.error(target.reason);
                return;
            }
            const check = checkReadOnlySql(sql);
            if (!check.ok) {
                this.deps.toast.error(`Not run: ${check.reason}${check.line ? ` (line ${check.line})` : ''}`);
                return;
            }
            const asked = sqlInputs(sql);
            if ('error' in asked) {
                this.deps.toast.error(asked.error);
                return;
            }
            if (!(await this.deps.confirmProduction(environment, 'Run'))) return;

            let typed: Record<string, string> = {};
            if (asked.inputs.length) {
                const host = this.deps.modal();
                if (!host) {
                    this.deps.toast.error('No window to ask for the values in');
                    return;
                }
                // (as Run API's: the last run's values filled in, ‹ › to the earlier ones, each name's recent values offered)
                const history = this.deps.runValues?.();
                const kept = history ? await history.load().catch(() => undefined) : undefined;
                const runs = runsForFields(kept, endpoint.id, asked.inputs.map(i => i.key));
                const answer = await host.showModal({
                    title: `Run ${endpoint.name}`,
                    fields: sqlInputFields(asked.inputs, runs[0]?.values).map(field => {
                        const offered = offeredValues(kept?.valuesOf(field.id) ?? [], undefined);
                        return offered ? { ...field, suggestions: offered } : field;
                    }),
                    actions: [{ id: 'cancel', label: 'Cancel', variant: 'secondary' }, { id: 'run', label: 'Run', variant: 'primary' }],
                    dismissible: true,
                    size: 'sm',
                    ...(runs.length ? { history: { runs } } : {})
                });
                if (answer.actionId !== 'run') return;
                typed = answer.fields;
                const problem = asked.inputs.map(i => inputProblem(i, typed[i.key] ?? '')).find(Boolean);
                if (problem) {
                    this.deps.toast.error(problem);
                    return;
                }
                await history?.remember(endpoint.id, Object.fromEntries(asked.inputs.map(i => [i.key, typed[i.key] ?? '']))).catch(() => undefined);
            }
            const filled = sqlRunValues(sql, environment!, typed);
            if ('error' in filled) {
                this.deps.toast.error(filled.error);
                return;
            }

            const transactionService = this.pipeline.getTransactionPreparationService();
            const engine = this.deps.individualEngine();
            if (!transactionService || !engine) throw new Error('The run engine is not available');
            const prepared = await transactionService.prepareIndividualTransaction({
                endpoint: { ...endpoint, path: '', body: sqlRequestBody({ sql, values: filled.values }) },
                environment: environment!.name,
                environmentId: environment!.id,
                environmentFolder: environment!.folder,
                organization: undefined,
                workspaceRoot: await this.deps.workspaceRoot(),
                userParameters: {}
            });
            if (!prepared.executionId) throw new Error('The run was not recorded');
            const result = await engine.executeIndividual(prepared.executionId);
            const telemetry = this.deps.telemetry?.();
            if (telemetry) {
                telemetry.recordApiCall();
                telemetry.recordExecutionTime(result.duration);
            }
        } catch (error) {
            this.deps.toast.error(`Not run: ${error instanceof Error ? error.message : String(error)}`);
            this.logger.error('[RunOrchestrator] dobermann#75 SQL run failed', error instanceof Error ? error : undefined);
        }
    }

    /**
     * Execute individual API endpoint
     * Creates transaction files and executes the API call once
     * GitHub Issue #145: userParameters passed to JsonGenerator for unified processing (same as Run Batch)
     */
    private async executeIndividualAPI(
        endpoint: APIEndpointConfig,
        selectedOrganization: string | undefined,
        userParameters: Record<string, any>,
        /** A saved query's run: its environment (header values laid over), and nothing asked or opened */
        background?: BackgroundRun
    ): Promise<{ executionId: string; success?: boolean; httpStatus?: number } | undefined> {
        // Get Dobermann workspace
        const workspaceRoot = await this.deps.workspaceRoot();

        // Use Transaction Preparation + Pure Execution architecture
        const transactionService = this.pipeline.getTransactionPreparationService();
        if (!transactionService) {
            throw new Error('Transaction preparation service not available');
        }

        // Get current environment from environment manager
        const environmentManager = this.deps.environments;
        const activeEnvironment = background?.environment ?? await environmentManager.getActiveEnvironment();
        const environmentName = activeEnvironment?.name || 'default';
        const environmentFolder = activeEnvironment?.folder; // Optional folder from environment config

        // Step 0: Prepare headers: the environment's and the endpoint's, variables filled in
        const { enhancedEndpoint, headerMetadata } = await this.prepareEndpointHeaders(
            endpoint,
            background?.environment ?? (activeEnvironment?.id || 'unknown')
        );

        this.logger.debug('[ExecutionCommands] Header preparation result', undefined, {
            endpointId: endpoint.id,
            headerMetadata,
            originalHeaderCount: Object.keys(endpoint.headers || {}).length,
            enhancedHeaderCount: Object.keys(enhancedEndpoint.headers || {}).length
        });

        // Check authentication before creating transaction (GitHub Issue #65). (In the background it was checked
        // without asking, before: nothing is asked)
        const shouldContinue = background ? true : await this.checkAndPromptAuthentication(activeEnvironment);
        if (!shouldContinue) {
            this.logger.debug('[ExecutionCommands] Authentication check cancelled by user');
            return; // User cancelled authentication or execution
        }

        // #418: no DBMN account is needed to run. Telemetry counts a run only for a signed-in
        // account (telemetry-payload.ts); signed out, nothing is sent and nothing is asked for.

        // Step 1: Prepare transaction using TransactionPreparationService
        // GitHub Issue #145: Pass userParameters so JsonGenerator handles body (same as Run Batch)
        const preparationResult = await transactionService.prepareIndividualTransaction({
            endpoint: enhancedEndpoint,
            environment: environmentName,
            environmentId: activeEnvironment?.id,   // the Console looks the environment up by this (its base URL)
            environmentFolder,
            organization: selectedOrganization, // the `org` variable, recorded with the run
            workspaceRoot,
            userParameters, // GitHub Issue #145: Pass to JsonGenerator for unified processing
            // #298: the header variables' values (org 880), kept with the run: Compare tells runs apart by them
            environmentVariables: activeEnvironment ? headerValuesOfEnvironment(activeEnvironment) : undefined,
            // (a saved query's run: which query, and the base URL its header values make)
            ...(background ? { startedBy: background.startedBy, baseUrl: filledBaseUrlOf(activeEnvironment) } : {})
        });

        // Step 2: Execute using IndividualExecutionEngine (with status updates and report auto-opening)

        const individualExecutionEngine = this.deps.individualEngine();
        if (!individualExecutionEngine) {
            throw new Error('IndividualExecutionEngine not available');
        }

        if (!preparationResult.executionId) {
            throw new Error('Transaction preparation returned no execution id');
        }
        const result = await individualExecutionEngine.executeIndividual(preparationResult.executionId);

        // Record telemetry (GitHub Issue #211) — individual calls are unlimited, no usage recording
        const telemetry = this.deps.telemetry?.();
        if (telemetry) {
            telemetry.recordApiCall();
            telemetry.recordExecutionTime(result.duration);
        }

        // Error is already handled by the execution engine (status update + console report)
        // No throw needed - avoids redundant VS Code error popup
        return { executionId: preparationResult.executionId, success: result.success, httpStatus: result.httpStatus };
    }

    /**
     * Execute paginated API endpoint (GitHub Issue #94)
     * Creates a batch with pagination metadata and one batch_member for the first page
     * Opens report immediately with "Next Page" button
     */
    private async executePaginatedAPI(
        endpoint: APIEndpointConfig,
        selectedOrganization: string | undefined,
        paginationConfig: any,
        /** A saved query's pages: its environment, and nothing asked or opened */
        background?: BackgroundRun
    ): Promise<string | undefined> {
        this.logger.debug('[ExecutionCommands] Starting paginated API execution', undefined, {
            endpointId: endpoint.id,
            paginationConfig
        });

        // Get Dobermann workspace
        const workspaceRoot = await this.deps.workspaceRoot();

        // Use Transaction Preparation service to create paginated batch
        const transactionService = this.pipeline.getTransactionPreparationService();
        if (!transactionService) {
            throw new Error('Transaction preparation service not available');
        }

        // Get current environment from environment manager
        const environmentManager = this.deps.environments;
        const activeEnvironment = background?.environment ?? await environmentManager.getActiveEnvironment();
        const environmentName = activeEnvironment?.name || 'default';
        const environmentFolder = activeEnvironment?.folder;

        // Prepare headers: the environment's and the endpoint's, variables filled in
        const { enhancedEndpoint, headerMetadata } = await this.prepareEndpointHeaders(
            endpoint,
            background?.environment ?? (activeEnvironment?.id || 'unknown')
        );

        this.logger.debug('[ExecutionCommands] Paginated execution header preparation result', undefined, {
            endpointId: endpoint.id,
            headerMetadata
        });

        // Check authentication before creating transaction (in the background: checked before, without asking)
        const shouldContinue = background ? true : await this.checkAndPromptAuthentication(activeEnvironment);
        if (!shouldContinue) {
            this.logger.debug('[ExecutionCommands] Authentication check cancelled by user');
            return;
        }

        // Paginated first page is just an individual call — no DBMN gate check needed
        // Pagination limits enforced at "Fetch Next Page" / "Fetch All" in console

        // GitHub Issue #94: Prepare paginated batch with ORIGINAL endpoint (template intact)
        // The transaction preparation service will handle replacing the template for the first batch_member
        const preparationResult = await transactionService.preparePaginatedBatch({
            endpoint: enhancedEndpoint, // Store original endpoint with {{A8:PAGE:}} template
            environment: environmentName,
            // Without the id the batch cannot be tied back to an environment, and its
            // telemetry (every page is an API call) was silently dropped on completion.
            environmentId: activeEnvironment?.id,
            environmentFolder,
            organization: selectedOrganization,
            workspaceRoot,
            paginationConfig, // Used to create first batch_member with replaced template
            baseUrl: filledBaseUrlOf(activeEnvironment), // #424/#160: fixed for every page
            // (a saved query's pages: which query, and the header values they were sent with, as a single run keeps)
            ...(background ? { startedBy: background.startedBy, environmentVariables: headerValuesOfEnvironment(activeEnvironment!) } : {})
        });

        this.logger.debug('[ExecutionCommands] Paginated batch prepared', undefined, {
            batchId: preparationResult.batchId,
            firstPageNumber: paginationConfig.startValue
        });

        // Execute first page using BatchExecutionEngine
        const batchExecutionEngine = this.pipeline.getBatchExecutionEngine();
        if (!batchExecutionEngine) {
            throw new Error('BatchExecutionEngine not available');
        }

        if (!preparationResult.batchId) throw new Error('Transaction preparation returned no batch id');
        const paginatedBatchState = await batchExecutionEngine.executeRecord(preparationResult.batchId);

        // Telemetry (API calls, execution time) is recorded inside BatchExecutionEngine on completion

        this.logger.info('[ExecutionCommands] Paginated execution complete - first page executed', undefined, {
            batchId: preparationResult.batchId,
            endpointId: endpoint.id
        });
        return preparationResult.batchId;
    }

    // REMOVED: executeWithOldArchitecture - Legacy architecture deprecated in favor of new Transaction Preparation + Pure Execution pattern

    /**
     * Execute batch with CSV data using new architecture (for webview integration)
     * Creates batch and executes immediately - currently used by bulk load functionality
     * GitHub Issue #48: Accept column mappings from CSV upload Step 3
     * GitHub Issue #108: Accept repeatableQueryParam for query param repetition
     * GitHub Issue #150: Accept preCalculatedTransactions for single source of truth
     */
    public async executeBatchWithCsvData(
        endpoint: APIEndpointConfig,
        csvData: string[][],
        columnMappings?: ColumnMapping[],
        batchName?: string,
        parallelProcessing?: { enabled: boolean; maxConcurrency: number },
        repeatableQueryParam?: { enabled: boolean; paramKey: string; pattern: string; separator: string; maxUrlLength: number; maxPerRequest?: number },
        preCalculatedTransactions?: { totalTransactions: number | null; nestingLevel: number | null },
        chainedFrom?: Omit<ExecutionLinkInput, 'targetExecutionId'>,
        runOptions?: BatchRunOptions
    ): Promise<string> {
        const activeEnvironment = await this.batchEnvironment(runOptions?.environmentId);

        // Recorded with the run: the `org` variable, if the environment keeps one
        const selectedOrganization = activeEnvironment.variables?.org;
        // Create progress notification for the entire batch process (preparation + execution)
        // Preparation phase - no progress bar shown (dedicated prep progress handles this)
        // (the environment is read once: a switch in the header while this prepares never moves the batch)
        return this.doExecuteBatchWithCsvData(activeEnvironment, endpoint, csvData, columnMappings, selectedOrganization, batchName, parallelProcessing, repeatableQueryParam, preCalculatedTransactions, chainedFrom, runOptions);
    }

    /** The environment a batch runs in: the one named by id, or the active one. Never another in place of one that has gone. */
    private async batchEnvironment(environmentId?: string) {
        if (environmentId) {
            const named = await this.deps.environments.getEnvironment(environmentId);
            if (!named) throw new Error('Not run: the environment chosen for this run no longer exists.');
            return named;
        }
        const active = await this.deps.environments.getActiveEnvironment();
        if (!active) throw new Error('No active environment. Please select an environment before batch execution.');
        return active;
    }

    /**
     * Internal method to execute batch with CSV data (no progress during preparation)
     * GitHub Issue #48: Accept column mappings from CSV upload Step 3
     * GitHub Issue #108: Accept repeatableQueryParam for query param repetition
     * GitHub Issue #150: Accept preCalculatedTransactions for single source of truth
     */
    private async doExecuteBatchWithCsvData(
        activeEnvironment: EnvironmentConfig,
        endpoint: APIEndpointConfig,
        csvData: string[][],
        columnMappings: ColumnMapping[] | undefined,
        selectedOrganization: string | undefined,
        batchName?: string,
        parallelProcessing?: { enabled: boolean; maxConcurrency: number },
        repeatableQueryParam?: { enabled: boolean; paramKey: string; pattern: string; separator: string; maxUrlLength: number; maxPerRequest?: number },
        preCalculatedTransactions?: { totalTransactions: number | null; nestingLevel: number | null },
        chainedFrom?: Omit<ExecutionLinkInput, 'targetExecutionId'>,
        runOptions?: BatchRunOptions
    ): Promise<string> {
        try {
            // Get Dobermann workspace
            const workspaceRoot = await this.deps.workspaceRoot();

            // Step 1: Prepare batch transactions (uses dedicated preparation progress bar)
            const transactionService = this.pipeline.getTransactionPreparationService();
            if (!transactionService) {
                throw new Error('Transaction preparation service not available');
            }

            const environmentName = activeEnvironment.name || 'default';
            const environmentFolder = activeEnvironment.folder;

            // {{ENV:name}} the environment lacks: refused before anything is made or sent, as
            // Run API refuses it. Before, the batch sent the template as typed (every request a
            // 404 at …/{{ENV:version}}/…). Only ENV names: the path and query of a batch may
            // hold {{column}} templates, which each row fills.
            // A {{}} or {{:type}} in the path, a query parameter or a header takes its name from where it stands
            // (James, 2026-12-21: "Take the name"; AsnId={{}} → {{AsnId}}), so each row fills it from that column. One with
            // no name to take is refused, every place said, never filled with nothing (Run Batch's Review says so first)
            const unnamed = unnamedPlaceholders(endpoint);
            if (unnamed.length) throw new Error(`Not run: ${unnamedInWords(unnamed)}`);
            const oneBrace = oneBracePlaces(endpoint);
            if (oneBrace.length) throw new Error(`Not run: ${oneBracesInWords(oneBrace)}`);
            endpoint = withPlaceholderNames(endpoint);
            const missingEnvVars = this.validateEnvVariables(endpoint, activeEnvironment?.variables || {});
            if (missingEnvVars.length > 0) {
                throw new Error(
                    `Missing environment variables: ${missingEnvVars.join(', ')}. ` +
                    `Add them to the "${environmentName}" environment, then run again.`
                );
            }

            // Step 0: Prepare headers: the environment's and the endpoint's, variables filled in
            const { enhancedEndpoint: preparedEndpoint, headerMetadata } = await this.prepareEndpointHeaders(
                endpoint,
                activeEnvironment?.id || 'unknown'
            );
            // {{ENV:name}} in the path, the query parameters and the headers: the environment's
            // values, the same for every member (the body's are the JSON generator's). Nothing
            // later fills the path, so without this a batch sent the template as typed.
            const enhancedEndpoint: APIEndpointConfig = {
                ...preparedEndpoint,
                path: preparedEndpoint.path ? substituteEnvVariables(preparedEndpoint.path, activeEnvironment?.variables) : preparedEndpoint.path,
                queryParams: substituteEnvDeep(preparedEndpoint.queryParams, activeEnvironment?.variables),
                headers: substituteEnvDeep(preparedEndpoint.headers, activeEnvironment?.variables)
            };

            this.logger.debug('[ExecutionCommands] Batch header preparation result', undefined, {
                endpointId: endpoint.id,
                headerMetadata,
                csvRowCount: csvData.length,
                originalHeaderCount: Object.keys(endpoint.headers || {}).length,
                enhancedHeaderCount: Object.keys(enhancedEndpoint.headers || {}).length
            });

            // Check authentication before creating batch transactions (GitHub Issue #65)
            const shouldContinue = await this.checkAndPromptAuthentication(activeEnvironment);
            if (!shouldContinue) {
                this.logger.debug('[ExecutionCommands] Authentication check cancelled by user for batch execution');
                // Not a failure: the user closed the prompt or is signing in. Run Batch
                // gives Execute back without an error.
                throw new RunCancelledError('Sign-in was not completed');
            }

            // GitHub Issue #48: Convert ColumnMapping[] to Record<string, string> format
            let columnMappingRecord: Record<string, string> | undefined;
            if (columnMappings && columnMappings.length > 0) {
                columnMappingRecord = {};
                for (const mapping of columnMappings) {
                    // Only include mappings that have a valid CSV column
                    if (mapping.csvColumn && mapping.mappingType === 'csvColumn') {
                        columnMappingRecord[mapping.templateVariable] = mapping.csvColumn;
                    }
                }
            }

            // Preparation phase (status = "preparing") - uses dedicated progress bar
            // GitHub Issue #108: Pass repeatableQueryParam config to transaction preparation
            // GitHub Issue #150: Pass preCalculatedTransactions for single source of truth
            // GitHub Issue #165: Pass environment variables for {{ENV:varName}} template substitution
            const preparationResult = await transactionService.prepareBatchTransactions({
                endpoint: enhancedEndpoint,
                environment: environmentName,
                environmentId: activeEnvironment?.id,
                environmentFolder,
                organization: selectedOrganization, // the `org` variable, recorded with the run
                workspaceRoot,
                csvData,
                columnMappings: columnMappingRecord, // GitHub Issue #48: Pass user's Step 3 column mappings
                batchConfig: {
                    rowsPerTransaction: this.getArrayRepetitionConfig(endpoint),
                    parallelProcessing: parallelProcessing,
                    repeatableQueryParam: repeatableQueryParam // GitHub Issue #108: Query param repetition config
                },
                batchName, // Pass batch name for custom CSV filename
                preCalculatedTransactions: preCalculatedTransactions?.totalTransactions || undefined, // GitHub Issue #150
                environmentVariables: activeEnvironment?.variables, // GitHub Issue #165: ENV variable substitution
                baseUrl: filledBaseUrlOf(activeEnvironment) // #424/#160: fixed for the whole batch
            });

            // GitHub Issue #247: the batch exists now — link it to the run its rows came from,
            // before it runs, so its Console shows the link from the start.
            if (chainedFrom?.sourceExecutionId && preparationResult.batchId) {
                await this.recordChainLink({ ...chainedFrom, targetExecutionId: preparationResult.batchId });
            }

            // Step 2: Execute batch (status = "running") - will use execution progress bar
            const batchExecutionEngine = this.pipeline.getBatchExecutionEngine();
            if (!batchExecutionEngine) {
                throw new Error('BatchExecutionEngine not available');
            }

            // Execution phase - BatchExecutionEngine will create its own progress bar
            if (!preparationResult.batchId) throw new Error('Transaction preparation returned no batch id');
            // #470: Error handling as chosen in Execute's confirmation, set before the first request goes, either way. Without
            // a choice (today's Review) the batch keeps what it was created with: the endpoint's saved mode
            // (transaction-creator: dataLoadingConfig.errorHandling.mode 'stopOnFirst')
            if (typeof runOptions?.stopOnFirstError === 'boolean') await batchExecutionEngine.updateBatchErrorMode(preparationResult.batchId, { stopOnFirstError: runOptions.stopOnFirstError });
            try {
                runOptions?.onStarted?.(preparationResult.batchId);
            } catch (error) {
                this.logger.warn('[ExecutionCommands] onStarted failed; the batch runs on', undefined, { error: error instanceof Error ? error.message : String(error) });
            }
            await batchExecutionEngine.executeRecord(preparationResult.batchId);

            // Telemetry (batch runs, API calls, execution time) is now recorded
            // inside BatchExecutionEngine on completion — covers both normal batches
            // and pagination page batches in a single place.
            return preparationResult.batchId;

        } catch (error) {
            console.error('❌ [ExecutionCommands] Batch CSV data execution failed:', error);
            throw error; // Re-throw for webview error handling
        }
    }

    /**
     * Run Batch's Execute: its rows (objects keyed by column) and mappings, run as a batch.
     * Moved from the `dbmn.internal.executeBulkLoad` command. Failures come back as a
     * BulkLoadResult for Run Batch to show: it keeps why the batch did not start,
     * and whether the user simply stopped at a prompt (GitHub Issue #396).
     * It answers when the batch has run; `hooks.onStarted` has its id as soon as there is one.
     */
    async executeBulkLoad(request: BulkLoadRequest, hooks?: BulkLoadHooks): Promise<BulkLoadResult> {
        try {
            const { endpointId, jsonData, mappings, batchName, parallelProcessing, repeatableQueryParam, totalTransactions, nestingLevel, chainedFrom, stopOnFirstError } = request;
            if (!endpointId || !Array.isArray(jsonData) || jsonData.length === 0) {
                throw new Error('Invalid bulk load data provided');
            }
            const saved = await this.endpoints.getEndpoint(endpointId);
            if (!saved) {
                throw new Error(`Endpoint not found: ${endpointId}`);
            }
            const environment = await this.batchEnvironment(request.environmentId);
            // Production is asked about here unless the caller has: a caller with no screen of its own can't skip it
            if (request.productionConfirmed !== true && !(await this.deps.confirmProduction(environment, 'Run'))) {
                throw new RunCancelledError(`Not run: ${environment.name} is production and the run was not confirmed.`);
            }
            // (#30: one chain per variable: Map's, already in the values, in place of the template's)
            // (dobermann#74: the variant Run Batch has open, named "Endpoint · Variant" in History)
            // (an endpoint that sends an object: that object's variant, put in its slot)
            const objects = (await this.deps.objects?.()?.getAllObjects().catch(() => [])) || [];
            const run = runOf(saved, objects, typeof request.variantId === 'string' ? request.variantId : undefined);
            if (run.missing.length) throw new Error(missingObjectsMessage(run.missing));
            // (a GET's old page and size templates: a batch row is one request, never paged; its System's rule says how)
            const system = saved.systemId && this.deps.pagingSystem ? await this.deps.pagingSystem(saved.systemId).catch(() => undefined) : undefined;
            const endpoint = batchRowRequest(withoutChains(run.endpoint, Array.isArray(request.replacedChains) ? request.replacedChains : undefined), system);
            // executeBatchWithCsvData takes rows with the headers first
            const headers = Object.keys(jsonData[0]);
            const csvArray = [headers, ...jsonData.map(row => headers.map(header => String(row[header] || '')))];
            const columnMappings = (mappings || [])
                .filter(m => m.column && m.column.trim() !== '')
                .map(m => ({ templateVariable: m.variable, csvColumn: m.column as string, mappingType: 'csvColumn' as const, dataType: 'string' as const }));
            const queryParam = repeatableQueryParam ? { ...repeatableQueryParam, maxPerRequest: repeatableQueryParam.maxPerRequest ?? undefined } : undefined;
            const batchId = await this.executeBatchWithCsvData(endpoint, csvArray, columnMappings as ColumnMapping[], batchName, parallelProcessing, queryParam,
                { totalTransactions: totalTransactions ?? null, nestingLevel: nestingLevel ?? null }, chainedFrom,
                { ...(typeof stopOnFirstError === 'boolean' ? { stopOnFirstError } : {}), environmentId: environment.id, onStarted: hooks?.onStarted });
            return { success: true, message: 'Bulk execution started successfully', batchId };
        } catch (error) {
            console.error('❌ Bulk load execution failed:', error);
            return bulkLoadFailure(error);
        }
    }

    /** GitHub Issue #247: a failed link must never stop the batch it describes. */
    private async recordChainLink(link: ExecutionLinkInput): Promise<void> {
        try {
            const store = this.deps.links?.();
            if (store && typeof store.addExecutionLink === 'function') {
                await store.addExecutionLink(link);
            }
        } catch (error) {
            this.logger.warn('[ExecutionCommands] Could not record the chain link', undefined, {
                source: link.sourceExecutionId, target: link.targetExecutionId,
                error: error instanceof Error ? error.message : String(error)
            });
        }
    }

    /**
     * Extract array repetition configuration from endpoint
     * Returns maxRepetitions if array repetition is enabled, otherwise undefined
     */
    private getArrayRepetitionConfig(endpoint: APIEndpointConfig): number | undefined {
        const repeatableArrays = endpoint.dataLoadingConfig?.repeatableArrays;

        if (!repeatableArrays || repeatableArrays.length === 0) {
            return undefined;
        }

        const enabledArrays = repeatableArrays.filter(arr => arr.enabled);
        if (enabledArrays.length === 0) {
            return undefined;
        }

        // Use minimum maxRepetitions for most conservative grouping
        return Math.min(...enabledArrays.map(arr => arr.maxRepetitions));
    }

    // REMOVED: executeBatchWithOldArchitecture - Legacy architecture deprecated in favor of new Transaction Preparation + Pure Execution pattern

    /**
     * Extract endpoint configuration from various input types
     */
    private extractEndpoint(item?: EndpointCommandInput | APIEndpointConfig): APIEndpointConfig | null {
        if (!item) {
            return null;
        }

        // Handle tree item
        if ('itemType' in item && item.itemType === 'endpoint') {
            return item.endpoint || null;
        }

        // Handle direct endpoint config
        if ('id' in item && 'name' in item && 'path' in item) {
            return item as APIEndpointConfig;
        }

        return null;
    }

    /**
     * GitHub Issue #165: Validate that all ENV variables in the endpoint are present in the environment
     * @param endpoint - The endpoint configuration
     * @param environmentVariables - The environment variables from the active environment
     * @returns Array of missing ENV variable names (empty if all are present)
     */
    private validateEnvVariables(endpoint: APIEndpointConfig, environmentVariables: Record<string, string>): string[] {
        const missingVars: string[] = [];
        const envVarNames = new Set<string>();

        // Extract ENV variables from body template
        if (endpoint.body) {
            const bodyStr = typeof endpoint.body === 'string' ? endpoint.body : JSON.stringify(endpoint.body);
            const jsonResult = extractVariablesFromJsonTemplate(bodyStr);
            for (const v of jsonResult.variables) {
                if (v.isEnvVariable && v.envVariableName) {
                    envVarNames.add(v.envVariableName);
                }
            }
        }

        // Extract ENV variables from path, headers, queryParams using regex
        const envRegex = /\{\{ENV:([^}:]+)\}\}/gi;
        const sources = [
            endpoint.path || '',
            JSON.stringify(endpoint.headers || {}),
            JSON.stringify(endpoint.queryParams || {})
        ];

        for (const source of sources) {
            let match;
            while ((match = envRegex.exec(source)) !== null) {
                envVarNames.add(match[1].trim());
            }
        }

        // Check which ENV variables are missing from environment
        for (const varName of envVarNames) {
            if (!(varName in environmentVariables)) {
                missingVars.push(varName);
            }
        }

        return missingVars;
    }

    /**
     * Check authentication status and prompt user if token is expired
     * GitHub Issue #65: Just-in-time authentication with three-option modal.
     * Issue #311: the check itself lives in EnvironmentAuthGateService so
     * Resume and Reprocess go through the same gate as a fresh Run.
     */
    private async checkAndPromptAuthentication(environment: any): Promise<boolean> {
        return this.deps.ensureAuthenticated(environment);
    }

    /**
     * GitHub Issue #162: Apply timezone conversion to datetime parameters
     * Converts datetime values from source timezone to target timezone
     *
     * @param parameters - The collected parameters (modified in place)
     * @param sourceTimezone - The source timezone (typically system timezone)
     * @param targetTimezone - The target timezone (from environment settings)
     */
    private applyTimezoneConversionToParameters(
        parameters: Record<string, any>,
        sourceTimezone: string,
        targetTimezone: string
    ): void {
        // Datetime pattern: YYYY-MM-DDTHH:mm:ss or YYYY-MM-DD HH:mm:ss
        const datetimePattern = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/;

        for (const [key, value] of Object.entries(parameters)) {
            if (typeof value !== 'string') continue;
            if (!datetimePattern.test(value)) continue;

            try {
                // Parse the datetime as if it's in the source timezone
                const [datePart, timePart] = value.includes('T') ? value.split('T') : value.split(' ');
                const [year, month, day] = datePart.split('-').map(Number);
                const timeParts = timePart.split(':').map(Number);
                const [hours, minutes, seconds = 0] = timeParts;

                // Create a date object interpreting the time as source timezone
                // We need to calculate the offset between source and target timezones
                const testDate = new Date(Date.UTC(2024, 0, 1, 12, 0, 0));

                const sourceFormatter = new Intl.DateTimeFormat('en-US', {
                    timeZone: sourceTimezone,
                    hour: 'numeric',
                    hour12: false
                });
                const targetFormatter = new Intl.DateTimeFormat('en-US', {
                    timeZone: targetTimezone,
                    hour: 'numeric',
                    hour12: false
                });

                const sourceHour = parseInt(sourceFormatter.format(testDate));
                const targetHour = parseInt(targetFormatter.format(testDate));

                // Calculate offset: if source shows 23 and target shows 12, offset is 11 hours
                // To convert from source to target, we need to adjust by (target - source)
                let offsetHours = targetHour - sourceHour;
                if (offsetHours > 12) offsetHours -= 24;
                if (offsetHours < -12) offsetHours += 24;

                // Apply offset to get target timezone time
                const adjustedDate = new Date(Date.UTC(
                    year, month - 1, day,
                    hours + offsetHours, minutes, seconds
                ));

                // Format the result
                const convertedValue = `${adjustedDate.getUTCFullYear()}-${String(adjustedDate.getUTCMonth() + 1).padStart(2, '0')}-${String(adjustedDate.getUTCDate()).padStart(2, '0')}T${String(adjustedDate.getUTCHours()).padStart(2, '0')}:${String(adjustedDate.getUTCMinutes()).padStart(2, '0')}:${String(adjustedDate.getUTCSeconds()).padStart(2, '0')}`;

                parameters[key] = convertedValue;

                this.logger.debug('[ExecutionCommands] Converted datetime parameter timezone', undefined, {
                    parameter: key,
                    original: value,
                    converted: convertedValue,
                    sourceTimezone,
                    targetTimezone
                });
            } catch (error) {
                // If conversion fails, keep original value
                this.logger.warn('[ExecutionCommands] Failed to convert datetime timezone', undefined, {
                    parameter: key,
                    value,
                    error: error instanceof Error ? error.message : String(error)
                });
            }
        }
    }


}

/** #298: the environment's header variables and their values now (none: undefined). */
function headerValuesOfEnvironment(environment: VariableBearer): Record<string, string> | undefined {
    const values: Record<string, string> = {};
    for (const name of headerVariableNames(environment)) {
        const value = environment.variables?.[name];
        if (value) values[name] = value;
    }
    return Object.keys(values).length ? values : undefined;
}

/**
 * The `{{A8:…}}` values the run's headers name (the environment's enabled ones and the endpoint's), keyed as the header
 * step looks them up: what follows `A8:`, in lower case. Dates and times only; anything else is left as typed.
 */
export async function headerSystemValues(endpoint: Pick<APIEndpointConfig, 'headers'>, environment: Pick<EnvironmentConfig, 'headers'>): Promise<Record<string, string>> {
    const text = JSON.stringify([endpoint.headers ?? null, environment.headers ?? null]);
    const values: Record<string, string> = {};
    const parser = new TemplateParser();
    for (const m of text.matchAll(/\{\{A8:([^}]+)\}\}/gi)) {
        const key = m[1].trim().toLowerCase();
        if (key in values) continue;
        const value = await parser.systemValue(`A8:${m[1].trim()}`);
        if (value !== null) values[key] = value;
    }
    return values;
}
