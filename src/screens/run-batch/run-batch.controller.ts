// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Run Batch Webview
 *
 * Dedicated webview for batch execution via CSV upload.
 * Moved from endpoint webview modal to standalone webview (GitHub Issue #98).
 * Extends WebviewBase for consistent lifecycle management.
 */

// Rows cross as CSV text: one RFC 4180 reader and writer (2026-11-25: commas split, quotes removed)
import { missingObjectsMessage, objectOf, objectsPlaced, runChoices, runOf, type BusinessObject } from '../../data-loading/business-objects';
import { objectRunMenu, pickSender } from '../../data-loading/object-run-menu';
import { unnamedInWords, unnamedPlaceholders, withPlaceholderNames } from '../../data-loading/nameless-placeholders';
import { sequenceWidthWarnings } from './sequence-width';
import { csvCells, csvLine } from '../../utils/csv-text';
import { columnsFromHeadings, loadIntoTable, matchColumns, tableAsEndpoint, tableForFile, targetOf, type TableLoad, type TableTarget } from './table-target';
import { LOOKUP_MAX_COLUMNS } from '../../services/lookup-tables/lookup-tables';
import type { APIEndpointConfig } from '../../apiConfigManager';
import { systemDateOrder } from '../../data-loading/date-order';
import { executeSummary } from './execute-summary';
import { executeSettings, productionYes } from './execute-choices';
import { cleanReviewHandoff, PLAN_HANDOFF_MAX, type ReviewHandoff } from './review-handoff';
import { ChainHandoff } from '../../services/chain/chain-types';
import type { ScreenSession } from '../screen-session';
import type { RunBatchPorts } from './run-batch.ports';
import type { EnvironmentConfig } from '../../environmentManager';
import type { SourceFormat, TargetDataType } from '../../services/format-converter/source-format.interface';
import type { WebviewConfig, WebviewMessage } from '../../webviews/shared/types';
import { encodeBase64Fields, calculateJsonSize, formatFileSize } from '../../utils/encoding';
import { validateNonJsonTemplate } from '../../data-loading/json-template-parser';
import { BatchTemplateVariable, extractBatchTemplateVariables, steppedVariablesOf } from '../../webviews/run-batch/batch-template-variables';
import { fillBaseUrl } from '../../utils/environment-url';
import { substituteEnvVariables } from '../../services/environment/env-template';
// GitHub Issue #148: CSV sorting for nested arrays
import { CSVSortingService } from '../../services/csv-sorting/csv-sorting.service';
import { SupportedFormat } from '../../services/format-converter/format-converter.interface';
import { ICSVSortingService } from '../../services/csv-sorting/csv-sorting.interface';
import { convertValueBySourceFormat, applySourceFormatConversions } from '../../utils/source-format-converter';
import { BatchStartFailure, bulkLoadFailure, describeBatchStartFailure, reportBatchStartFailure } from '../../webviews/run-batch/bulk-load-result';
import { applyProductionChoice, confirmProductionExecution, isProductionEnvironment, productionGuardFor } from '../../services/ui/production-guard.service';
import { ensureHeaderVariables } from '../../services/environment/header-variable-check';
import { countNestedCalls, groupingColumnsForPreview } from '../../webviews/run-batch/nested-call-count';
import { createDefaultDataLoadingConfig } from '../../data-loading/zod-schemas';
import { planBatch, planRanges, BatchPlan, PlanRequest, type BatchPlanInput } from '../../data-loading/batch-plan';
import { PlannedBatchRequests, SAMPLE } from '../console/requests/planned-batch-requests';
import type { RequestPageQuery } from '../console/requests/request-rows';
import { QueryParamRepetitionConfig } from '../../services/transaction-preparation/helpers/query-param-repetition.helper';
import { stripJsonCommentsSafe } from '../../utils/json-comment-stripper';
import * as templateRenameScript from '../../webviews/shared/template-rename.js';
import { sharedScript } from '../../utils/shared-script';
import { JsonGenerator } from '../../data-loading/json-generator';
import { distinctAnswers, knownSteps, splitReadSteps, mapFormula, mapFormulaSample, mapSample, mapStepsToFormula, mapTranslate, wholeFileColumns, groupedAnswers, type MapMapping, type MapTranslateAsk } from './map-functions';
import type { BuilderMessage } from '../../services/formula';
import { ArrayRepetitionHelper } from '../../services/transaction-preparation/helpers/array-repetition.helper';
import { TemplateParser } from '../../data-loading/template-parser';
import { ConsoleViewsStore } from '../../services/console/console-views-store';
import { RequestViews } from '../console/requests/request-views';
import { addTemplateLookupRow, lookupTablesNamed, refreshTemplateLookups, templateLookupTables, templateUsesLookups } from '../../data-loading/template-lookups';
import { stepsForRows, type StepsRow } from '../../data-loading/template-steps';
import { chainsIntoEndpoint, withoutChains } from '../../data-loading/template-write';

import { endpointTemplateText, templateInputs } from '../../data-loading/template-inputs';
import { mistakesInWords, templateMistakes } from '../../data-loading/template-notes';
import { RecentRuns, type RunInputRef } from '../../services/run-values/recent-runs';
import { BatchInputsHistory, RunValuesHistory } from '../../services/run-values/run-values-history';
import { endpointInputVariables } from '../../services/chain/endpoint-input-variables';
import { asSent, knownValues } from './run-table';
const TemplateRename = sharedScript<typeof templateRenameScript>(templateRenameScript, 'TemplateRename');
// GitHub Issue #226: Centralised column-mismatch detection (testable utility)
import {
    detectDelimiter as csvDetectDelimiter,
    parseCSVLine as csvParseLine,
    parseCSVContent as csvParseContent,
    detectColumnMismatches as csvDetectColumnMismatches,
    CsvDelimiter
} from '../../utils/csv-mismatch';

export interface RunBatchConfig extends WebviewConfig {
    endpointId: string;
    endpointName: string;
    endpoint: any; // Full endpoint configuration
    /** GitHub Issue #247: rows chained from a Console, loaded into Step 1. */
    chain?: ChainHandoff;
    /** dobermann#74: the object's variant to open on (the editor's pick); none: the default. */
    variantId?: string;
    /** Run: straight to the table, to type or paste into (run-table.ts). */
    start?: 'table';
    /** Run, opened on a past run's input (the Console's Open input in Run): its rows go into the table. */
    input?: RunInputRef;
    /** The rows go into a lookup table, not to an endpoint (table-target.ts); `endpoint` is the table standing in as one. */
    table?: TableTarget;
}

export interface RunBatchMessage extends WebviewMessage {
    type: 'processCSVFile' | 'validateColumnMappings' | 'executeBatch' | 'closeWebview' | 'requestTemplateLookups' |
    'showSuccessMessage' | 'showErrorMessage' | 'showError' | 'showWarning' | 'requestEndpointConfig' | 'executeBulkLoadCommand' |
    // #466/#470: Review's Requests table (Ready rows from the batch plan)
    'console.requests.page' | 'console.requests.detail' | 'console.requests.counts' | 'console.requests.columns' | 'console.requests.shown' | 'console.views.list' | 'console.views.searches' | 'console.views.added' | 'console.views.layout' |
    // Slice 5: Validate's ★, the Input tab's saved searches (kept with the Console's)
    'runBatch.inputSearches.load' | 'runBatch.inputSearches.save' | 'runBatch.memory' | 'runBatch.loadRecent' | 'runBatch.count' | 'runBatch.variant' | 'runBatch.pick' | 'runBatch.sendBy' | 'runBatch.loadTable' |
    // Map's functions (one Functions window; James 2026-11-25): what it offers, and a column's steps on its first rows
    'map.formula' | 'map.formulaGroups' | 'map.formulaConvert' | 'map.splitReads' | 'map.templateChain' | 'map.addLookupRow' | 'map.saveTemplateChains' | 'map.chainsForRun' | 'map.functionsSample' | 'map.translate' | 'template.steps' |
    'getEndpointTemplate' | 'generateJsonPreview' | 'generateBulkJson' | 'verifyCSV' |
    'getCurrentEnvironment' | 'runBatch.environmentName' | 'runBatch.openEndpoint' |
    'validateWorkspaceForBatch' | 'openFileDialog' | 'detectFileFormat' | 'convertFileFormat' |
    'parseCSVForModal' | 'verifyCSVCompatibility' | 'applyTypeTransformations' |
    'saveEndpoint' | 'generateExecutionJson' |
    // GitHub Issue #135: Coercion validation
    'validateSampleCoercion' | 'validateFullCoercion' |
    // GitHub Issue #148: CSV sorting for nested arrays
    'analyzeNestedArraySorting' | 'getSortingExplanation' |
    // GitHub Issue #223: Excel sheet arrays (skip CSV round-trip)
    'getExcelSheetAsArrays' |
    // Shared window controls (min/max/close cluster)
    'windowMaximize' |
    // GitHub Issue #247: "Chained from …" link
    'openChainSource' |
    // #470: Execute pressed on Review: its confirmation's data, answered as runBatch.executeConfirm
    'runBatch.executeAsk';

    // CSV file upload
    fileData?: string;
    fileName?: string;
    fileFormat?: string; // 'csv', 'xlsx', 'tsv', 'txt'

    // CSV verification
    csvData?: string | string[][]; // Can be raw CSV string or parsed array

    // CSV parsing
    parsedData?: {
        headers: string[];
        rows: string[][];
    };
    /** GitHub Issue #308: the URL query-parameter repetition settings, as Execute sends them. */
    queryParamRepetition?: QueryParamRepetitionConfig;
    /** GitHub Issue #307: "Update Endpoint Template" — old variable name → new, applied after the batch runs. */
    templateRenames?: Record<string, string>;
    /** #30: Map's formulas, written into the template's chains after the batch (Update Endpoint Template). */
    templateChains?: Record<string, string>;
    /** GitHub Issue #247: set on Execute while Step 1 still holds the chained rows. */
    chainSourceExecutionId?: string;
    /** Execute: the Source step's rows as Validate left them, as CSV, when they are small enough to keep (earlier-inputs.js) */
    batchInput?: { csv?: string; rows?: number; columns?: number; source?: string };
    /** #470: what Review showed at Execute (ReviewHandoff), for the Console that takes this tab's place. */
    review?: unknown;
    /** #470: Execute's answer: the production guard's yes when it asked (absent: an older page, which confirms by the modals). */
    confirm?: { production?: { minutes?: number } };
    /** Every row, sent when parsedData is only a preview sample — "Total API calls" counts these. */
    countData?: {
        headers: string[];
        rows: string[][];
    } | null;
    headers?: string[];
    totalRows?: number;

    // Column mapping
    mappings?: Array<{
        variable: string;
        column: string | null;
        dataType: string;
        sourceFormat?: string;  // GitHub Issue #135: Source format for type coercion
    }>;
    templateVariables?: Array<{
        name: string;
        mappedTo: string | null;
        dataType: string;
    }>;

    // Batch configuration
    batchName?: string;
    sourceType?: 'file' | 'paste';
    sourceFileName?: string;
    sourceSheetName?: string;
    sheetName?: string; // GitHub Issue #223: For getExcelSheetAsArrays

    // Execution options
    parallelProcessing?: {
        enabled: boolean;
        maxConcurrency: number;
    };

    // Query param repetition (GitHub Issue #108)
    repeatableQueryParam?: {
        enabled: boolean;
        paramKey: string;
        pattern: string;
        separator: string;
        maxUrlLength: number;
        maxPerRequest: number | null;
    };

    // Type transformations (GitHub Issue #106)
    columnTypes?: Record<string, string>;

    // File format conversion options
    fileSize?: number;
    options?: any;

    // Execution payload
    endpointId?: string;
    jsonData?: any[];

    // Endpoint configuration (for save operations)
    endpoint?: any;

    // Array configuration for JSON preview (GitHub Issue #106)
    uiArrayConfig?: {
        arrayPath: string;
        maxRepetitions: number;
    };
    mode?: string; // 'preview' | 'full'
    includeArrayDetection?: boolean;

    // Messages
    message?: string;
    error?: string;

    // GitHub Issue #135: Coercion validation
    variableIndex?: number;
    columnName?: string;
    targetType?: string;
    sourceFormat?: string;
    sampleValues?: string[];
    validationMappings?: Array<{
        variableName: string;
        csvColumn: string;
        targetType: string;
        sourceFormat: string;
    }>;
    rows?: string[][];
}

/** What Run Batch's saveEndpoint may change: its own settings in the endpoint's dataLoadingConfig, nothing else. */
const RUN_BATCH_SETTINGS = ['repeatableArrays', 'columnMappings', 'columnFunctions'] as const;

export class RunBatchController {
    /** The tab is gone: nothing more to post. */
    private closed = false;
    /** The lookup tables have been read for the formula builder (read again each time it opens). */
    private formulaTablesRead = false;
    /** The whole file's rows, sent once as Map's builder opens: a list or lookup's distinct values are the file's (#30). */
    /**
     * #53: a list or lookup's whole-file groups, counted by the page, by the columns they're counted on (joined with
     * \u0001), for the file `formulaFile` names (the page's count of files loaded: another file clears them).
     */
    private formulaGroups = new Map<string, Array<{ row: unknown[]; count: number }>>();
    private formulaFile: unknown = undefined;
    /**
     * #30: the variables whose chain Map worked out this run (their values carry it): left out of the template for this
     * run's Validate, Review and the run itself, so one chain runs, never two (withoutChains).
     */
    private replacedChains: string[] = [];
    /** The endpoint as this run reads it: Map's replaced chains left out. */
    private forRun<T extends object>(endpoint: T): T {
        // (and a {{}} in the path, a query parameter or a header named where it stands: nameless-placeholders.ts)
        return withPlaceholderNames(withoutChains(endpoint, this.replacedChains) as T & { path?: string });
    }
    private endpointConfig: any;
    private endpointId: string;
    private endpointName: string;
    // GitHub Issue #148: CSV sorting for nested arrays
    private csvSortingService: ICSVSortingService;
    /** GitHub Issue #247: the chained rows this Run Batch was opened (or re-used) with. */
    private chain: ChainHandoff | undefined;
    /** Run's table, not a file (config.start). */
    private readonly onTable: boolean;
    /** A past run's input still to go into the table; and is the table up to take one. */
    private input: RunInputRef | undefined;
    private tableUp = false;
    /** When Execute was last pressed and the batch went (the Hub: which of an endpoint's tabs its Console replaces). */
    startedAt: number | undefined;
    /** The lookup table the rows go into; undefined: this Run Batch sends to an endpoint. */
    private table: TableTarget | undefined;
    /** Load a file: the target is chosen on Map, a new table or one there is. */
    private choosesTable = false;
    /** What was picked there ('' a new one), for the file with these headings; another file is matched afresh. */
    private tablePicked: { id: string; headings: string } | undefined;

    /** dobermann#74: the object's variant this Run Batch runs (Step 1's picker); undefined: the default. */
    private variantId: string | undefined;
    /** The endpoint as this tab runs it: the object's variant put in its slot, named "Endpoint · Variant". */
    private asRun<T>(endpoint: T): T {
        // (dobermann#74: an endpoint that sends an object runs the object's variant, put in its slot)
        return endpoint ? runOf(endpoint as unknown as APIEndpointConfig, this.objects, this.variantId).endpoint as unknown as T : endpoint;
    }

    /** dobermann#74: the business objects, read when the endpoint is (asRun reads them as it runs). */
    private objects: BusinessObject[] = [];

    /** The endpoint sends an object: its template is the object's, changed on the object's own page. */
    private sendsObject(endpoint: APIEndpointConfig): boolean {
        return !!objectOf(endpoint, this.objects);
    }

    constructor(private readonly session: ScreenSession, private readonly ports: RunBatchPorts, config: RunBatchConfig) {
        this.endpointId = config.endpointId;
        this.endpointName = config.endpointName;
        // (checked once the objects are read)
        this.variantId = config.variantId || config.chain?.variantId || undefined;
        this.endpointConfig = this.asRun(config.endpoint);
        this.chain = config.chain;
        this.table = config.table;
        this.choosesTable = !!config.table && !config.table.id;
        this.onTable = config.start === 'table';
        this.input = config.input;
        // GitHub Issue #148: CSV sorting for nested arrays
        this.csvSortingService = new CSVSortingService();
    }

    dispose(): void {
        this.closed = true;
        this.session.dismissAll();
    }

    async handleMessage(message: RunBatchMessage): Promise<void> {

        switch (message.type) {
            // The window controls (maximise, close) are the Hub's: it handles them for its tabs
            case 'requestEndpointConfig':
                await this.handleRequestEndpointConfig();
                break;

            // dobermann#74: Step 1's picker: run another of the object's variants
            case 'runBatch.variant':
                { const id = (message as unknown as { id?: unknown }).id; await this.switchVariant(typeof id === 'string' ? id : undefined); }
                break;

            // dobermann#74: the Object › Variant line: another object (by an endpoint that sends it), or another variant
            case 'runBatch.pick':
                { const m = message as unknown as { objectId?: unknown; variantId?: unknown }; await this.pickWhat(typeof m.objectId === 'string' ? m.objectId : '', typeof m.variantId === 'string' ? m.variantId : ''); }
                break;

            // dobermann#74: Review's Send by: the same object and variant, by another endpoint that sends it
            case 'runBatch.sendBy':
                { const id = (message as unknown as { endpointId?: unknown }).endpointId; if (typeof id === 'string') await this.sendBy(id); }
                break;

            case 'runBatch.loadTable':
                await this.handleLoadTable(message as unknown as TableLoad);
                break;

            case 'requestTemplateLookups':
                await this.postTemplateLookups();
                break;

            case 'executeBulkLoadCommand':
                await this.handleExecuteBulkLoadCommand(message);
                break;

            // Slice 5: Validate's ★ keeps the same list as the Console's Input tab
            case 'runBatch.inputSearches.load':
            case 'runBatch.inputSearches.save':
                await this.handleInputSearches(message);
                break;

            // Validate's Execute says how many requests it sends (execute-count.js asks after each change)
            case 'runBatch.memory':   // (Run's tab is back in view: what is offered, as it is now)
                if (this.onTable) await this.postRunTable(true);
                break;
            case 'runBatch.loadRecent':
                await this.postRecentRows(message as unknown as { ids?: unknown; again?: unknown });
                break;
            case 'runBatch.count':
                await this.handleCount(message);
                break;

            // #470: Execute pressed: what it will send, and whether to ask first
            case 'runBatch.executeAsk':
                await this.handleExecuteAsk();
                break;

            case 'generateBulkJson':
                await this.handleGenerateBulkJson(message);
                break;

            // The run heading's environment link from Validate on (James, 2026-12-10: no shift as Review opens): its name
            // and, as the Console's heading has them, the header values it sends, the endpoint (its icon) and where it goes
            // (ⓘ's Sending to: James, 2026-12-18, Run Batch "doesn't match the console now", its URL "Loading…" on Validate)
            case 'runBatch.environmentName': {
                const active = await this.ports.environments.getActiveEnvironment().catch(() => undefined);
                const headers = active ? await this.ports.environments.getHeaderVariables(active.id).catch(() => []) : [];
                const endpoint = this.endpointId ? this.asRun(await this.ports.endpoints.getEndpoint(this.endpointId).catch(() => undefined)) : undefined;
                this.session.post({
                    type: 'runBatch.environmentName',
                    name: active ? active.name : '',
                    headers: headers.map(h => ({ name: h.name, value: h.value })),
                    endpoint: endpoint ? { name: endpoint.name } : null,
                    url: active && endpoint ? sendingUrl(active.baseUrl, active.variables, endpoint.method, endpoint.path) : ''
                });
                break;
            }
            case 'runBatch.openEndpoint':
                if (this.endpointId && this.ports.host.openEndpoint) await this.ports.host.openEndpoint(this.endpointId);
                break;
            case 'getCurrentEnvironment':
                await this.handleGetCurrentEnvironment();
                break;

            // GitHub Issue #247: the banner's link to the run the rows came from
            case 'openChainSource':
                if (this.chain) {
                    await this.ports.host.openConsole(this.chain.sourceExecutionId, !!this.chain.sourceIsBatch);
                }
                break;

            case 'detectFileFormat':
                await this.handleDetectFileFormat(message);
                break;

            case 'convertFileFormat':
                await this.handleConvertFileFormat(message);
                break;

            case 'parseCSVForModal':
                await this.handleParseCSVForModal(message);
                break;

            case 'verifyCSVCompatibility':
                await this.handleVerifyCSVCompatibility(message);
                break;

            case 'applyTypeTransformations':
                await this.handleApplyTypeTransformations(message);
                break;

            case 'saveEndpoint':
                await this.handleSaveEndpoint(message);
                break;

            // Map's formulas (dobermann#30): the builder's working out on the file's first rows; a column's In and Out on them;
            // 0.5.0's steps as a formula (map-functions.ts)
            case 'map.formula': {
                const m = message as unknown as { seq?: number; variable?: string; ask?: BuilderMessage; mapping?: MapMapping; inputs?: unknown; headers?: unknown; rows?: unknown; file?: unknown; others?: Record<string, string>; fresh?: boolean };
                try {
                    // (the lookup tables read again as the builder opens: one made a moment ago is offered)
                    const tables = m.fresh || !this.formulaTablesRead ? await refreshTemplateLookups() : templateLookupTables();
                    this.formulaTablesRead = true;
                    const headers = Array.isArray(m.headers) ? m.headers.map(String) : [];
                    const rows = Array.isArray(m.rows) ? (m.rows as unknown[]).filter(Array.isArray) as unknown[][] : [];
                    if (m.file !== this.formulaFile) { this.formulaFile = m.file; this.formulaGroups.clear(); }
                    const variable = String(m.variable || '');
                    const ask = m.ask ?? { text: '', pos: null };
                    // (#53: a list or lookup's counts across the file: the page's groups when it has sent them, else it
                    //  is told which columns to count, and the first rows answer meanwhile)
                    const needs = wholeFileColumns(ask.text, variable, m.mapping || {}, headers);
                    const groups = needs ? this.formulaGroups.get(needs.join('\u0001')) : undefined;
                    const view = mapFormula({ variable, ask, mapping: m.mapping || {}, inputs: Array.isArray(m.inputs) ? m.inputs.map(String) : [], headers, rows, groups, others: m.others }, tables);
                    this.session.post({ type: 'map.formula', seq: m.seq, view, ...(needs && !groups ? { needs } : {}) });
                } catch (error) {
                    this.session.post({ type: 'map.formula', seq: m.seq, error: error instanceof Error ? error.message : String(error) });
                }
                break;
            }
            // #53: a list or lookup's groups across the file, counted by the page (the columns it was told, each distinct
            // set of their values once, with how many rows)
            case 'map.formulaGroups': {
                const m = message as unknown as { seq?: number; file?: unknown; columns?: unknown; groups?: unknown };
                if (m.file === this.formulaFile && Array.isArray(m.columns) && Array.isArray(m.groups)) {
                    const groups = (m.groups as Array<{ row?: unknown; count?: unknown }>)
                        .filter(g => g && Array.isArray(g.row))
                        .map(g => ({ row: g.row as unknown[], count: Number(g.count) || 0 }));
                    this.formulaGroups.set((m.columns as unknown[]).map(String).join('\u0001'), groups);
                }
                this.session.post({ type: 'map.formulaGroups', seq: m.seq });
                break;
            }
            // #30: "+ Add" in Map's builder: a value a list or lookup step didn't have, put in its table (James, 2026-12-01)
            case 'map.addLookupRow': {
                const m = message as unknown as { seq?: number; table?: unknown; from?: unknown; to?: unknown; value?: unknown; out?: unknown };
                try {
                    const added = await addTemplateLookupRow({ table: String(m.table ?? ''), from: String(m.from ?? ''), to: m.to === undefined || m.to === null ? undefined : String(m.to), value: String(m.value ?? ''), out: String(m.out ?? '') });
                    this.session.post({ type: 'map.addLookupRow', seq: m.seq, ...added });
                } catch (error) {
                    this.session.post({ type: 'map.addLookupRow', seq: m.seq, ok: false, error: error instanceof Error ? error.message : String(error) });
                }
                break;
            }
            // #30: Update Endpoint Template ticked: each variable's formula written into the template at Next: Validate
            // (James, 2026-12-02: "It should save as soon as we hit next validate"); an open endpoint editor reloads its body
            case 'map.saveTemplateChains': {
                const m = message as unknown as { endpointId?: unknown; chains?: unknown };
                const chains = m.chains && typeof m.chains === 'object' ? Object.fromEntries(Object.entries(m.chains as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')])) : {};
                if (typeof m.endpointId === 'string' && Object.keys(chains).length) await this.applyTemplateChains(m.endpointId, chains);
                break;
            }
            // #30: the template's chain for a variable (Map's builder opens with it), and which chains Map replaces this run
            case 'map.templateChain': {
                const m = message as unknown as { seq?: number; variable?: string };
                const found = steppedVariablesOf(this.endpointConfig).find(v => v.name === m.variable && !v.fx);
                this.session.post({ type: 'map.templateChain', seq: m.seq, chain: found ? found.steps : '' });
                break;
            }
            case 'map.chainsForRun': {
                const m = message as unknown as { variables?: unknown };
                this.replacedChains = Array.isArray(m.variables) ? m.variables.map(String) : [];
                break;
            }
            // #30: a formula's read steps (they stay with the mapping) and the rest (Update Endpoint Template writes it)
            case 'map.splitReads': {
                const m = message as unknown as { seq?: number; formula?: string };
                this.session.post({ type: 'map.splitReads', seq: m.seq, ...splitReadSteps(String(m.formula || '')) });
                break;
            }
            case 'map.formulaConvert': {
                const m = message as unknown as { seq?: number; fns?: unknown; mapping?: MapMapping };
                this.session.post({ type: 'map.formulaConverted', seq: m.seq, ...mapStepsToFormula(knownSteps(m.fns), m.mapping || {}) });
                break;
            }
            case 'map.functionsSample': {
                const m = message as unknown as { seq?: number; variable?: string; column?: string; fns?: unknown; formula?: string; mapping?: MapMapping; headers?: unknown; rows?: unknown; every?: boolean; groups?: unknown };
                const headers = Array.isArray(m.headers) ? m.headers.map(String) : [];
                const rows = Array.isArray(m.rows) ? (m.rows as unknown[]).filter(Array.isArray) as unknown[][] : [];
                // #53: a list or lookup checks every row of the file: the page counts the columns named here and sends the
                // groups (each distinct set of values once, how many rows, the first one's number), never the file
                const formula = typeof m.formula === 'string' ? m.formula : '';
                if (m.every && formula.trim()) {
                    const tables = this.formulaTablesRead ? templateLookupTables() : await refreshTemplateLookups();
                    if (!Array.isArray(m.groups)) {
                        const needs = wholeFileColumns(formula, String(m.variable || ''), m.mapping || {}, headers) ?? [];
                        this.session.post({ type: 'map.functionsSample', seq: m.seq, variable: m.variable, needs });
                        break;
                    }
                    const groups = (m.groups as Array<{ row?: unknown; count?: unknown; first?: unknown }>).filter(g => g && Array.isArray(g.row));
                    const sample = mapFormulaSample(formula, String(m.variable || ''), m.mapping || {}, headers, groups.map(g => g.row as unknown[]), tables);
                    this.session.post({ type: 'map.functionsSample', seq: m.seq, variable: m.variable, ...groupedAnswers(sample, groups.map(g => ({ count: Number(g.count) || 0, first: Number(g.first) || 0 }))) });
                    break;
                }
                const sample = typeof m.formula === 'string' && m.formula.trim()
                    ? mapFormulaSample(m.formula, String(m.variable || ''), m.mapping || {}, headers, rows, this.formulaTablesRead ? templateLookupTables() : await refreshTemplateLookups())
                    : mapSample(knownSteps(m.fns), String(m.column || ''), headers, rows);
                // (the whole file, for a list or lookup: each distinct answer once, with its first row and how many, not
                // one per row; the page's tick reads them as rows)
                this.session.post({ type: 'map.functionsSample', seq: m.seq, variable: m.variable, ...(sample.length > 200 ? { rows: distinctAnswers(sample), total: sample.length } : { rows: sample }) });
                break;
            }

            // Next to Validate: every row of each column with steps, through its steps (the translated input)
            case 'map.translate': {
                const m = message as unknown as { seq?: number } & Partial<MapTranslateAsk>;
                // (always an answer: the page lets Next go and says why, never waits on a throw)
                try {
                    const tables = await refreshTemplateLookups();
                    this.session.post({ type: 'map.translated', seq: m.seq, ...mapTranslate({ variables: Array.isArray(m.variables) ? m.variables : [], columns: m.columns || {}, mapping: m.mapping || {} }, tables) });
                } catch (error) {
                    this.session.post({ type: 'map.translated', seq: m.seq, error: error instanceof Error ? error.message : String(error) });
                }
                break;
            }

            // #30: a template's steps on Validate's rows, worked out here as the run works them out (template-steps.ts)
            case 'template.steps': {
                const m = message as unknown as { rows?: unknown };
                const rows = Array.isArray(m.rows) ? (m.rows as StepsRow[]).filter(r => r && typeof r.id === 'number' && r.values && typeof r.values === 'object') : [];
                if (templateUsesLookups(JSON.stringify(this.endpointConfig ?? {}))) await refreshTemplateLookups();
                this.session.post({ type: 'template.stepsAnswered', rows: stepsForRows(steppedVariablesOf(this.forRun(this.endpointConfig)), rows) });
                break;
            }

            // GitHub Issue #135: Coercion validation
            case 'validateSampleCoercion':
                await this.handleValidateSampleCoercion(message);
                break;

            case 'validateFullCoercion':
                await this.handleValidateFullCoercion(message);
                break;

            // GitHub Issue #148: CSV sorting for nested arrays
            case 'analyzeNestedArraySorting':
                await this.handleAnalyzeNestedArraySorting(message);
                break;

            case 'getSortingExplanation':
                await this.handleGetSortingExplanation(message);
                break;

            // #466/#470: Review's Requests table, its Ready rows from the batch plan (planned-batch-requests.ts)
            case 'console.requests.page': case 'console.requests.detail': case 'console.requests.counts':
            case 'console.requests.columns': case 'console.requests.shown':
                await this.handlePlannedRequests(message as unknown as Record<string, unknown>);
                break;

            // Review's Requests keeps the endpoint's ★ searches and added columns, the very ones its Console shows, so
            // the table doesn't change as Execute hands it over (James, 2026-12-10: "the screen should NOT CHANGE AT ALL")
            case 'console.views.list': case 'console.views.searches': case 'console.views.added': case 'console.views.layout':
                await this.handleRequestViews(message as unknown as Record<string, unknown>);
                break;

            case 'showSuccessMessage':
                if (message.message) {
                    this.ports.toast.info(message.message);
                }
                break;

            // Never dropped: a problem the page reports is shown (a file it couldn't read said
            // nothing before: no case took 'showError')
            case 'showError':
                if (message.message) this.ports.toast.error(message.message);
                break;
            case 'showWarning':
                if (message.message) this.ports.toast.warn(message.message);
                break;

        }
    }

    private async handleRequestEndpointConfig(): Promise<void> {

        try {
            if (this.table) { await this.postTable(); return; }
            // dobermann#74: the objects its body places; then the variant this tab runs, if it is still one
            this.objects = (await this.ports.objects?.getAllObjects().catch(() => [])) || [];
            const stored = await this.ports.endpoints.getEndpoint(this.endpointId).catch(() => undefined);
            if (stored && objectsPlaced(stored.body).length) {
                if (this.variantId && !runChoices(stored, this.objects).items.some(v => v.id === this.variantId)) this.variantId = undefined;
                this.endpointConfig = this.asRun(stored);
                const missing = runOf(stored, this.objects, this.variantId).missing;
                if (missing.length) this.ports.toast.warn(missingObjectsMessage(missing));
            }
            // Send endpoint configuration to frontend
            this.session.post({
                type: 'endpointConfigLoaded',
                endpoint: this.endpointConfig,
                // #30: the inputs its steps declare (bare names), which Validate checks (In only: never sent on their own)
                inputs: templateInputs(endpointTemplateText(this.endpointConfig)).inputs
            });
            await this.postVariants();
            // GitHub Issue #247: chained rows go in once the page knows the endpoint.
            if (this.chain) this.postChainPreload();
            // (otherwise this endpoint's earlier batches' rows, to start from one: James, 2026-12-22)
            else if (!this.onTable) await this.postEarlierInputs();
            await this.postTemplateLookups();
            if (this.onTable) { await this.postRunTable(); this.tableUp = true; await this.postInput(); }
        } catch (error) {
            console.error('[RunBatchWebview] Failed to load endpoint config:', error);
        }
    }

    /** The table as it is now (its columns may have changed since the tab opened), given to the page as its target. */
    private async postTable(): Promise<void> {
        if (this.table?.id) {
            const kept = await this.ports.lookups?.get(this.table.id);
            if (!kept) { this.ports.toast.warn('This lookup table has been deleted.'); this.ports.host.close(); return; }
            this.table = targetOf(kept);
        }
        this.useTable(this.table!);
    }

    /**
     * Load a file, once the file is read: the table picked on Map, else one whose columns the file has, else a new one,
     * its columns the file's headings (James, 2026-12-24: "it should try and add to it").
     */
    private async chooseTable(headings: string[], picked?: string): Promise<void> {
        const key = JSON.stringify(headings);
        if (picked !== undefined) this.tablePicked = { id: picked, headings: key };
        else if (this.tablePicked?.headings !== key) this.tablePicked = undefined;
        const tables = (await this.ports.lookups?.list()) ?? [];
        const pick = this.tablePicked && tables.find(t => t.id === this.tablePicked?.id);
        const found = tableForFile(tables, headings);
        const into = this.tablePicked?.id === '' ? undefined : pick ?? found;
        this.useTable({
            ...(into ? { id: into.id, name: into.name, columns: into.columns, rows: into.rows } : { ...targetOf(), columns: columnsFromHeadings(headings) }),
            choices: tables.map(t => ({ id: t.id, name: t.name, rows: t.rows })),
            found: !!into && into === found
        });
    }

    private useTable(table: TableTarget): void {
        this.table = table;
        this.endpointConfig = tableAsEndpoint(table);
        this.session.post({ type: 'endpointConfigLoaded', endpoint: { ...this.endpointConfig, table }, inputs: [] });
    }

    /** Validate's Load: the rows into the table, which then opens in this tab's place. */
    private async handleLoadTable(message: TableLoad): Promise<void> {
        const store = this.ports.lookups;
        if (!this.table || !store) return;
        try {
            const { table, added, repeats } = await loadIntoTable(store, this.table, message);
            this.session.post({ type: 'runBatch.tableLoaded' });
            const count = (n: number) => `${n.toLocaleString()} row${n === 1 ? '' : 's'}`;
            this.ports.toast.info(`${table.name}: ${count(added)} loaded${repeats ? `, ${count(repeats)} left out as repeats` : ''}.`);
            await this.ports.host.openTable?.(table.id);
            this.ports.host.close();
        } catch (error) {
            this.session.post({ type: 'runBatch.tableLoaded', error: error instanceof Error ? error.message : String(error) });
        }
    }

    /**
     * dobermann#74: what this run sends, for the Object › Variant line on every step (hidden when the endpoint sends no
     * object): the System's objects that an endpoint sends, their variants and fields, and for Review's Send by the
     * endpoints that send the object, this tab's marked.
     */
    private async postVariants(): Promise<void> {
        const stored = await this.ports.endpoints.getEndpoint(this.endpointId).catch(() => undefined);
        const all = stored ? await this.ports.endpoints.getAllEndpoints().catch(() => [] as APIEndpointConfig[]) : [];
        const menu = stored ? objectRunMenu(stored, all, this.objects, this.variantId) : { objects: [] };
        this.session.post({ type: 'runBatch.what', ...menu, endpointId: this.endpointId });
    }

    /** The endpoint this tab sends by is now `id` (an object picked, or Send by): the page follows, the config is read again. */
    private async useEndpoint(id: string): Promise<void> {
        const stored = await this.ports.endpoints.getEndpoint(id).catch(() => undefined);
        if (!stored) return;
        this.endpointId = id;
        this.replacedChains = [];
        this.endpointConfig = this.asRun(stored);
        this.session.post({ type: 'runBatch.endpoint', endpointId: id, name: stored.name || '' });
        await this.handleRequestEndpointConfig();
    }

    /** dobermann#74: the line's pick: the same object's other variant here; another object by an endpoint that sends it. */
    private async pickWhat(objectId: string, variantId: string): Promise<void> {
        const stored = await this.ports.endpoints.getEndpoint(this.endpointId).catch(() => undefined);
        if (!stored) return;
        const current = objectOf(stored, this.objects);
        if (current && current.id === objectId) { await this.switchVariant(variantId); return; }
        const object = this.objects.find(o => o.id === objectId);
        if (!object) return;
        const all = await this.ports.endpoints.getAllEndpoints().catch(() => [] as APIEndpointConfig[]);
        const sender = pickSender(stored, object, all);
        if (!sender) return;
        this.variantId = object.variants.some(v => v.id === variantId) ? variantId : object.variants[0]?.id;
        await this.useEndpoint(sender);
    }

    /** dobermann#74: Send by: another endpoint that sends this object; the variant stays. */
    private async sendBy(id: string): Promise<void> {
        if (id === this.endpointId) return;
        const [stored, next] = await Promise.all([this.ports.endpoints.getEndpoint(this.endpointId).catch(() => undefined), this.ports.endpoints.getEndpoint(id).catch(() => undefined)]);
        const object = stored ? objectOf(stored, this.objects) : undefined;
        if (!object || !next || objectOf(next, this.objects)?.id !== object.id) return;
        await this.useEndpoint(id);
    }

    /** dobermann#74: run another of the object's variants, from Step 1 again. */
    private async switchVariant(id: string | undefined): Promise<void> {
        const stored = await this.ports.endpoints.getEndpoint(this.endpointId).catch(() => undefined);
        const items = stored ? runChoices(stored, this.objects).items : [];
        if (!stored || !id || !items.some(v => v.id === id)) return;
        this.variantId = id;
        this.endpointConfig = this.asRun(stored);
        this.replacedChains = [];
        await this.handleRequestEndpointConfig();
    }

    /**
     * list / lookup types in the template (James, 2026-11-23): the lookup tables they name, read again and given to
     * the page, so Validate checks each row as the run will. Sent with the endpoint, and again when
     * the page asks (it reaches Validate), so an edit made in the meantime counts.
     */
    private async postTemplateLookups(): Promise<void> {
        const template = JSON.stringify(this.endpointConfig ?? {});
        if (!templateUsesLookups(template)) return;
        const named = lookupTablesNamed(template);
        const tables = (await refreshTemplateLookups()).filter(t => named.has(t.name.trim().toLowerCase()));
        this.session.post({ type: 'templateLookups', tables });
    }

    /** Run pressed again for another variant: the page picks it as its own menu does, so what is typed is kept. */
    showVariant(variantId: string): void {
        if (variantId !== this.variantId) this.session.post({ type: 'runBatch.showVariant', variantId });
    }

    /** GitHub Issue #247: chaining into a Run Batch that is already open replaces its Step 1 data. */
    applyChain(chain: ChainHandoff): void {
        this.chain = chain;
        // (dobermann#74: rows chained as another variant of the object: the tab switches to it, then takes them)
        if (chain.variantId && chain.variantId !== this.variantId) { void this.switchVariant(chain.variantId); return; }
        this.postChainPreload();
    }

    /**
     * #470: Execute's check. The page asks (`runBatch.executeAsk`, no payload) when Execute is pressed; the header variables are asked for first if one is missing (#424), so what is said is what will be
     * sent. The answer:
     *   { type: 'runBatch.executeConfirm', summary: ExecuteSummary }     (execute-summary.ts: rows, requests,
     *       rowsPerRequest, method, url, environment { name, production, headers [{ name, value }] },
     *       ask, guard: ProductionGuard | null, sentence, warnings). `ask` false: the page runs it at once, no window
     *   { type: 'runBatch.executeConfirm', error: string }               (no active environment, Review not drawn)
     *   { type: 'resetExecuteButton' }                                    (the header prompt was cancelled)
     * The page then sends executeBulkLoadCommand as today, plus
     *   confirm: { production?: { minutes: 0 | 15 | 30 | 60 } }
     *   review:  ReviewHandoff (review-handoff.ts), what Review showed, for the Console that takes the tab's place.
     * `production` is the guard's answer, sent only when it asked (its Warning frequency as minutes). Error handling and
     * Threads are not the page's to say: they are the user's settings, read here as the run starts (execute-choices.ts).
     */
    /** Review's Requests: the endpoint's saved searches and added columns, as console.controller's handleViews keeps them. */
    private async handleRequestViews(message: Record<string, unknown>): Promise<void> {
        const tab = String(message.tab ?? '');
        const state = this.ports.state;
        if (tab !== 'requests' || !state || !this.endpointId) {
            this.session.post({ type: 'console.views', tab, views: [], searches: [], added: [] });
            return;
        }
        const views = new RequestViews(new ConsoleViewsStore({ state, endpoints: this.ports.endpoints }));
        try {
            if (message.type === 'console.views.layout') await views.saveLayout(this.endpointId, message.layout);
            else if (message.type === 'console.views.added') this.session.post({ type: 'console.views', tab, added: await views.saveAdded(this.endpointId, message.added) });
            else if (message.type === 'console.views.searches') this.session.post({ type: 'console.views', tab, searches: await views.saveSearches(this.endpointId, message.searches) });
            else this.session.post({ type: 'console.views', tab, searches: await views.searches(this.endpointId), added: await views.added(this.endpointId), layout: await views.layout(this.endpointId) });
        } catch (error) {
            console.warn('[RunBatch] Requests views:', error);
            if (message.type !== 'console.views.list') this.ports.toast.error('That could not be kept.');
        }
    }

    /** Validate's ★: the endpoint's Input tab searches, read or kept (none kept without a store: the list stays empty). */
    private async handleInputSearches(message: RunBatchMessage): Promise<void> {
        const state = this.ports.state;
        if (!state) {
            this.session.post({ type: 'runBatch.inputSearches', searches: [] });
            return;
        }
        const store = new ConsoleViewsStore({ state, endpoints: this.ports.endpoints });
        try {
            if (message.type === 'runBatch.inputSearches.save') {
                const raw = (message as { searches?: unknown }).searches;
                const searches = Array.isArray(raw)
                    ? raw.filter((s): s is { name: string; text: string } => !!s && typeof (s as { name?: unknown }).name === 'string' && typeof (s as { text?: unknown }).text === 'string')
                        .slice(0, 50).map(s => ({ name: s.name, text: s.text }))
                    : [];
                await store.saveInputSearches(this.endpointId, searches);
                return;
            }
            this.session.post({ type: 'runBatch.inputSearches', searches: await store.loadInputSearches(this.endpointId) });
        } catch (error) {
            console.warn('[RunBatch] saved searches:', error);
            if (message.type === 'runBatch.inputSearches.save') this.ports.toast.error('The saved search could not be kept.');
            else this.session.post({ type: 'runBatch.inputSearches', searches: [] });
        }
    }

    /** How many requests Validate's rows make, for its Execute: the same plan as Review's, only counted. No answer to give: null. */
    private async handleCount(message: RunBatchMessage): Promise<void> {
        const ask = (message as { ask?: unknown }).ask;
        let requests: number | null = null;
        try {
            const data = message.parsedData;
            if (data?.headers && data.rows?.length) {
                const environment = await this.ports.environments.getActiveEnvironment();
                const plan = await planBatch(this.planInputFor(data as { headers: string[]; rows: string[][] }, message, environment ?? undefined, environment?.variables || {}));
                requests = plan.totals.requests;
            }
        } catch {
            // (a row still being typed, an ENV value missing: Execute itself says what is wrong)
        }
        this.session.post({ type: 'runBatch.count', ask, requests });
    }

    private async handleExecuteAsk(): Promise<void> {
        const environments = this.ports.environments;
        const environment = await environments.getActiveEnvironment();
        if (!environment) {
            this.session.post({ type: 'runBatch.executeConfirm', error: 'No active environment: pick one in the header, then Execute.' });
            return;
        }
        if (!(await ensureHeaderVariables(environment, environments, { modal: () => this.session, toast: this.ports.toast }))) {
            this.session.post({ type: 'resetExecuteButton' });
            return;
        }
        const headers = await environments.getHeaderVariables(environment.id).catch(() => []);
        try {
            // The run as it will be sent (2026-11-24: the window said 1,000 requests over a Review of 100, the plan it read
            // a step behind a Rows per request just changed): planned again now from Review's rows, with the endpoint as
            // the run reads it (the page saved Rows per request to it before asking), never from the last plan drawn
            const plan = await this.planAsRun();
            const warnings = plan ? await this.sequenceWarnings(plan) : [];
            const summary = executeSummary({ plan, environment, headers: headers.map(h => ({ name: h.name, value: h.value })), warnings });
            this.session.post({ type: 'runBatch.executeConfirm', summary });
        } catch (error) {
            this.session.post({ type: 'runBatch.executeConfirm', error: error instanceof Error ? error.message : String(error) });
        }
    }
    /** A padded sequence running past its width in this run (sequence-width.ts): the counter read, nothing drawn. */
    private async sequenceWarnings(plan: BatchPlan): Promise<string[]> {
        const template = plan.template;
        if (!template || !/A8:sequence[^}]*\|[^}]*pad:/i.test(template)) return [];
        try {
            const next = await this.ports.endpoints.peekSequence(this.endpointId);
            return sequenceWidthWarnings({ template, requests: plan.totals.requests, rows: plan.totals.rows, next });
        } catch (error) {
            console.warn('[RunBatch] the sequence counter could not be read for the pad check:', error);
            return [];
        }
    }
    private lastPlan: BatchPlan | undefined;
    /** dobermann#72: why Review could not plan (an ENV value missing…): Execute says the same, not "not drawn yet". */
    private lastPlanError: string | undefined;
    /** #466/#470: the input Review planned with, so its Requests table can page through every request. */
    private lastPlanInput: BatchPlanInput | undefined;
    private plannedRequests: PlannedBatchRequests | undefined;
    /** What Review planned from (its rows, the message, the environment): the confirmation plans the run again from it. */
    private lastPlanArgs: { source: { headers: string[]; rows: string[][] }; message: RunBatchMessage; environment: { baseUrl?: string } | undefined; variables: Record<string, string> } | undefined;
    /** The run's plan now: Review's rows with the endpoint as stored (its Rows per request as the run will use it). */
    private async planAsRun(): Promise<BatchPlan | undefined> {
        const args = this.lastPlanArgs;
        if (!args && this.lastPlanError) throw new Error(this.lastPlanError);
        if (!args) return this.lastPlan;
        const stored = this.asRun(await this.ports.endpoints.getEndpoint(this.endpointId).catch(() => undefined));
        const plan = await this.buildPlanForPreview(args.source, args.message, args.environment, args.variables, stored || this.endpointConfig);
        this.lastPlanArgs = args;
        return plan;
    }
    /** #470: what Review showed when Execute was last pressed (the Hub hands it to the run's Console). */
    handoff(): ReviewHandoff | undefined {
        return this.review;
    }
    private review: ReviewHandoff | undefined;

    /** The rows earlier batches were given, kept with the runs: the Source step's Earlier tab. */
    private batchInputs(): BatchInputsHistory | undefined {
        const table = this.ports.runValues?.();
        return table ? new BatchInputsHistory(table) : undefined;
    }

    /**
     * Run's table opens on what the endpoint gives (the environment's only by {{ENV:name}}, never a column); what was run before is offered, never filled in
     * (James, 2026-12-24): each column's values from any endpoint, with when and where, and this variant's (or
     * endpoint's) last runs, which follow once their inputs are read. `refresh`: only what is offered, the table as it is.
     */
    private async postRunTable(refresh = false): Promise<void> {
        const table = this.ports.runValues?.();
        const history = table ? await new RunValuesHistory(table).load().catch(() => undefined) : undefined;
        const fields = endpointInputVariables(asSent(this.endpointConfig)).map(v => v.name);
        const environment = await this.ports.environments.getActiveEnvironment().catch(() => undefined);
        const known = knownValues(this.endpointConfig, environment ?? undefined);
        const given = fields.map(f => ({ name: f, values: history?.givenTo(f) ?? [] })).filter(g => g.values.length);
        const names = new Map<string, string>();
        for (const id of new Set(given.flatMap(g => g.values.map(v => v.endpointId)))) {
            names.set(id, (await this.ports.endpoints.getEndpoint(id).catch(() => undefined))?.name ?? '');
        }
        const asked = fields.filter(f => known[f] === undefined);
        this.session.post({
            type: 'runBatch.table',
            timezone: environment?.targetTimezone || 'UTC',
            values: Object.fromEntries(fields.filter(f => known[f] !== undefined).map(f => [f, known[f]])),
            offered: Object.fromEntries(given.map(g => [g.name, g.values.map(v => ({ value: v.value, at: v.at, endpoint: names.get(v.endpointId), here: v.endpointId === this.endpointId }))])),
            // (one field to fill in: its own list open to start with; several, the recent runs')
            open: !this.input && asked.length === 1 && given.some(g => g.name === asked[0]) ? asked[0] : undefined,
            ...(refresh ? { refresh } : {})
        });
        const recent = this.recentRuns();
        const of = this.recentOf();
        const runs = await recent?.list(of, fields, known).catch(error => { console.warn('[RunBatch] recent runs could not be read:', error); return undefined; });
        if (!runs || this.closed || this.recentOf().variantId !== of.variantId) return;   // (another variant picked meanwhile sends its own)
        this.session.post({ type: 'runBatch.recent', runs, open: !refresh && !this.input && asked.length > 1 });
    }

    private recentRunsKept: RecentRuns | undefined;
    private recentRuns(): RecentRuns | undefined {
        if (this.recentRunsKept) return this.recentRunsKept;
        const past = this.ports.pastRuns?.();
        return past ? (this.recentRunsKept = new RecentRuns(past)) : undefined;
    }
    /** Whose runs are listed: the variant's, by any endpoint that sends it, or the endpoint's. */
    private recentOf(): { endpointId: string; variantId?: string } {
        const variantId = (this.endpointConfig as { sentObject?: { variantId?: string } } | undefined)?.sentObject?.variantId;
        return { endpointId: this.endpointId, ...(variantId ? { variantId } : {}) };
    }
    /** Recent inputs picked: every row of them, read from the history now. */
    private async postRecentRows(message: { ids?: unknown; again?: unknown }): Promise<void> {
        const ids = Array.isArray(message.ids) ? message.ids.filter((id): id is string => typeof id === 'string') : [];
        const recent = this.recentRuns();
        if (!this.onTable || !recent || !ids.length) return;
        try {
            const { fields, known } = await this.askedNow();
            const rows = await recent.rows(this.recentOf(), ids, fields, known);
            const most = this.mostRows();
            if (rows.length > most) throw new Error(`Those runs have ${rows.length.toLocaleString()} rows together; the table takes ${most.toLocaleString()}. Load fewer.`);
            this.session.post({ type: 'runBatch.recentRows', rows, again: message.again === true });
        } catch (error) {
            this.ports.toast.error(`Not loaded: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
    /** The fields the endpoint asks for, and what the active environment gives. */
    private async askedNow(): Promise<{ fields: string[]; known: Record<string, string> }> {
        const environment = await this.ports.environments.getActiveEnvironment().catch(() => undefined);
        return { fields: endpointInputVariables(asSent(this.endpointConfig)).map(v => v.name), known: knownValues(this.endpointConfig, environment ?? undefined) };
    }
    private mostRows(): number { return Number(this.ports.settings?.get('dbmn', 'execution.maxCsvRows', 100000)) || 100000; }

    /**
     * The Console's Open input in Run, this tab open already: that run's rows go in, after anything typed. On another of
     * the object's variants, the table turns to the run's first.
     */
    async applyInput(input: RunInputRef, variantId?: string): Promise<void> {
        this.input = input;
        if (!this.tableUp) return;   // (still opening: it goes in when the table is up)
        const stored = await this.ports.endpoints.getEndpoint(this.endpointId).catch(() => undefined);
        if (variantId && variantId !== this.variantId && stored && runChoices(stored, this.objects).items.some(v => v.id === variantId)) this.showVariant(variantId);
        else await this.postInput();
    }
    /** A past run's rows into the table, once; nothing is sent until Execute, which builds new JSON from them. */
    private async postInput(): Promise<void> {
        const input = this.input;
        this.input = undefined;
        const recent = this.recentRuns();
        if (!input || !recent) return;
        try {
            const { fields, known } = await this.askedNow();
            const rows = await recent.inputOf(input, fields, known);
            const most = this.mostRows();
            if (rows.length > most) throw new Error(`that run has ${rows.length.toLocaleString()} rows; the table takes ${most.toLocaleString()}. Use Run file.`);
            if (!rows.some(row => fields.some(f => known[f] === undefined && row[f]))) throw new Error('nothing in that run\'s input is a field this endpoint asks for now.');
            this.session.post({ type: 'runBatch.recentRows', rows, again: false });
        } catch (error) {
            this.ports.toast.error(`Input not loaded: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    /** The values the table sent, kept so each field offers them in any endpoint: the first ten rows' (the run itself is in the history). */
    private async rememberRows(message: RunBatchMessage): Promise<void> {
        const rows = message.jsonData as Array<Record<string, unknown>> | undefined;
        const table = this.ports.runValues?.();
        if (!this.onTable || !table || !Array.isArray(rows) || !this.endpointId) return;
        const names = endpointInputVariables(asSent(this.endpointConfig)).map(v => v.name);
        const history = new RunValuesHistory(table);
        // (the first row last, so it is the newest; a value looked up is kept as it was typed, `lookup:<field>`)
        for (const row of rows.slice(0, 10).reverse()) {
            await history.remember(this.endpointId, Object.fromEntries(names.map(n => [n, row[`lookup:${n}`] || row[n]]))).catch(() => undefined);
        }
    }

    /** This endpoint's earlier batches' rows, newest first: the Source step opens on them (earlier-inputs.js). */
    private async postEarlierInputs(): Promise<void> {
        const inputs = this.endpointId ? await this.batchInputs()?.inputsOf(this.endpointId).catch(() => []) ?? [] : [];
        this.session.post({ type: 'runBatch.earlierInputs', inputs });
    }

    /** Execute: the batch's rows kept, so the next Run Batch can start from them. Never in the way of the run. */
    private async rememberBatchInput(message: RunBatchMessage): Promise<void> {
        const input = message.batchInput;
        if (!this.endpointId || !input || typeof input.csv !== 'string') return;
        const chain = this.chain && message.chainSourceExecutionId === this.chain.sourceExecutionId ? this.chain : undefined;
        const source = input.source || (chain ? `Chained from ${chain.sourceLabel}` : message.sourceFileName || 'Pasted rows');
        await this.batchInputs()?.remember(this.endpointId, { source, csv: input.csv, rows: Number(input.rows) || 0, columns: Number(input.columns) || 0 })
            .catch(() => undefined);
    }

    private postChainPreload(): void {
        if (!this.chain) return;
        this.session.post({
            type: 'chainPreload',
            csv: this.chain.csv,
            rowCount: this.chain.rowCount,
            sourceExecutionId: this.chain.sourceExecutionId,
            sourceIsBatch: !!this.chain.sourceIsBatch,
            sourceLabel: this.chain.sourceLabel,
            viewName: this.chain.viewName
        });
    }


    /**
     * Extract template variables from endpoint configuration
     *
     * Issue #130: Now uses JSON-aware parsing for body templates to support
     * {{}} and {{:type}} shorthand syntax that infers names from JSON keys.
     */
    private extractTemplateVariables(endpointConfig: any): BatchTemplateVariable[] {
        return extractBatchTemplateVariables(endpointConfig);
    }


    /**
     * Handle bulk load command execution with endpoint version check
     * GitHub Issue #98: Check if endpoint was modified since webview opened
     */
    private async handleExecuteBulkLoadCommand(message: RunBatchMessage): Promise<void> {

        try {
            if (!message.endpointId || !message.jsonData || message.jsonData.length === 0) {
                throw new Error('Missing required batch execution data');
            }
            this.review = cleanReviewHandoff(message.review);
            // (and the plan Review listed: its requests' input rows, for the Console's Planned rows)
            const planTotal = this.lastPlan?.totals.requests ?? 0;
            if (this.review && this.lastPlanInput && planTotal > 0 && planTotal <= PLAN_HANDOFF_MAX) {
                const ranges = await planRanges(this.lastPlanInput, 0, planTotal).catch(() => []);
                if (ranges.length === planTotal) this.review.plan = { total: planTotal, ranges: ranges.map(r => [r.rowRange.start, r.rowRange.end] as [number, number]), ready: Math.min(SAMPLE, planTotal) };
            }

            // GitHub Issue #273: guard batch execution against a production environment.
            // This is the final "Execute" step, so it's the right place to confirm.
            // The modal renders over this panel (host = this). No-op for non-production
            // environments and while a suppression window is active.
            const environmentManager = this.ports.environments;
            const activeEnvironment = await environmentManager.getActiveEnvironment();

            // #470: the confirmation window (runBatch.executeConfirm) carries the production guard; its answer comes back
            // here. Production still asking with no yes from the window is refused, never run. An older page with no
            // window confirms by the modal, as before
            if (message.confirm) {
                const minutes = productionYes(message.confirm);
                const guard = productionGuardFor(activeEnvironment, 'Run');
                if (guard && guard.ask && minutes === undefined) {
                    this.ports.toast.warn(`Not run: ${guard.environment} is production and the confirmation was not given.`);
                    this.session.post({ type: 'resetExecuteButton' });
                    return;
                }
                if (activeEnvironment && guard && minutes !== undefined) applyProductionChoice(activeEnvironment, minutes);
            } else if (activeEnvironment && !(await confirmProductionExecution(activeEnvironment, 'Run', this.session))) {
                // User cancelled — restore the Execute button (mid "Processing…") and abort.
                this.session.post({ type: 'resetExecuteButton' });
                return;
            }

            // #424: every header variable (the org among them) holds one of its options, asked for here if not
            if (activeEnvironment && !(await ensureHeaderVariables(activeEnvironment, environmentManager, { modal: () => this.session, toast: this.ports.toast }))) {
                this.session.post({ type: 'resetExecuteButton' });
                return;
            }

            // Check if endpoint was modified since webview opened (GitHub Issue #98)
            const endpointManager = this.ports.endpoints;
            const currentEndpoint = this.asRun(await endpointManager.getEndpoint(message.endpointId));

            if (!currentEndpoint) {
                throw new Error('Endpoint not found');
            }

            // Compare meaningful endpoint properties (avoid false positives from property ordering)
            const hasChanged =
                currentEndpoint.name !== this.endpointConfig.name ||
                currentEndpoint.path !== this.endpointConfig.path ||
                currentEndpoint.method !== this.endpointConfig.method ||
                JSON.stringify(currentEndpoint.body) !== JSON.stringify(this.endpointConfig.body) ||
                JSON.stringify(currentEndpoint.headers) !== JSON.stringify(this.endpointConfig.headers) ||
                JSON.stringify(currentEndpoint.queryParams) !== JSON.stringify(this.endpointConfig.queryParams);

            if (hasChanged) {
                // Endpoint was modified - warn user
                const choice = await this.session.showModal({
                    title: 'Endpoint modified',
                    body: 'The endpoint configuration has been modified since you opened this batch execution. Do you want to continue with the original configuration or reload?',
                    actions: [
                        { id: 'cancel', label: 'Cancel', variant: 'secondary' },
                        { id: 'reload', label: 'Reload & Restart', variant: 'secondary' },
                        { id: 'continue', label: 'Continue with Original', variant: 'primary' }
                    ],
                    dismissible: true,
                    size: 'sm'
                });

                if (choice.actionId === 'reload') {
                    // Reload endpoint and restart
                    this.endpointConfig = currentEndpoint;
                    if (this.onTable) {
                        this.session.post({ type: 'runBatch.tableAgain' });   // (the rows typed are kept)
                        await this.handleRequestEndpointConfig();
                        return;
                    }
                    this.session.post({
                        type: 'endpointConfigLoaded',
                        endpoint: currentEndpoint
                    });
                    this.ports.toast.info('Endpoint reloaded. Please restart your batch configuration.');
                    return;
                } else if (choice.actionId !== 'continue') {
                    // Cancel or dismiss — abort.
                    return;
                }
                // Otherwise continue with original
            }

            // A template with a mistake doesn't run (James, 2026-12-01: "we shouldn't be able to run a batch if we have
            // got a syntax error"): refused here, whatever the page let through
            const mistakes = templateMistakes(endpointTemplateText(this.endpointConfig));
            if (mistakes.length) {
                throw new Error(`The template has a mistake. Fix it in the endpoint's Body first. ${mistakesInWords(mistakes)}`);
            }
            // A {{}} in the path, a query parameter or a header with no name to take: refused, every place said (Review says it first)
            const unnamed = unnamedPlaceholders(this.endpointConfig);
            if (unnamed.length) throw new Error(`Not run: ${unnamedInWords(unnamed)}`);

            // GitHub Issue #224: Notify frontend that batch preparation is starting
            this.session.post({
                type: 'batchPreparationProgress',
                stage: 'preparing',
                message: 'Preparing batch execution...'
            });

            await this.rememberBatchInput(message);
            await this.rememberRows(message);
            this.startedAt = Date.now();
            const how = executeSettings(this.ports.settings, activeEnvironment ?? undefined);

            // Fire execution (don't await — batch runs in background, console opens from within)
            const executionPromise = Promise.resolve(this.ports.executeBulkLoad({
                endpointId: message.endpointId,
                // (the environment confirmed above, whatever is picked in the header while this prepares)
                environmentId: activeEnvironment?.id,
                productionConfirmed: true,
                jsonData: message.jsonData,
                // #30: Map's chains, already in these values: the run leaves the template's out for them
                replacedChains: this.replacedChains,
                ...(this.variantId ? { variantId: this.variantId } : {}),
                mappings: message.mappings || [],
                batchName: message.batchName || `Batch ${new Date().toISOString()}`,
                sourceType: message.sourceType || 'file',
                sourceFileName: message.sourceFileName,
                sourceSheetName: message.sourceSheetName,
                parallelProcessing: { enabled: how.threads > 1, maxConcurrency: how.threads },
                stopOnFirstError: how.stopOnFirstError,
                repeatableQueryParam: message.repeatableQueryParam,
                columnTypes: message.columnTypes,
                // GitHub Issue #247: linked only while Step 1 still holds the chained rows
                chainedFrom: this.chain && message.chainSourceExecutionId === this.chain.sourceExecutionId
                    ? { sourceExecutionId: this.chain.sourceExecutionId, viewName: this.chain.viewName, rowCount: this.chain.rowCount }
                    : undefined
            }));

            executionPromise.then(async (result: unknown) => {
                // GitHub Issue #396: the answer is { success: false } when the batch did not
                // start (sign-in not completed, preparation failed). Say why and
                // keep the tab, so it can be run again. It used to be ignored, and the tab sat
                // on "Preparing batch execution…" for ever.
                const failure = this.describeStartFailure(result);
                if (failure) {
                    await this.reportStartFailure(failure);
                    return;
                }
                // GitHub Issue #307: "Update Endpoint Template". Only now: every chunk of this
                // batch has been built from the template it started with.
                // (#30: Map's formulas written into the template's chains first, under the names the run used; then the renames)
                if (message.endpointId && message.templateChains && Object.keys(message.templateChains).length > 0) {
                    await this.applyTemplateChains(message.endpointId, message.templateChains);
                }
                if (message.endpointId && message.templateRenames && Object.keys(message.templateRenames).length > 0) {
                    await this.applyTemplateRenames(message.endpointId, message.templateRenames);
                }
                // Batch finished normally — refresh explorer if still relevant
                // Close run-batch panel after console opens
                setTimeout(() => {
                    if (!this.closed) {
                        this.ports.host.close();
                    }
                }, 2000);
            }).catch(async (error: unknown) => {
                // executeBulkLoad catches what it runs, so this is rare (it could not be
                // called at all). Same report, same rule: never silent.
                console.error('[RunBatchWebview] Batch execution failed:', error);
                const failure = this.describeStartFailure(bulkLoadFailure(error));
                if (failure) {
                    await this.reportStartFailure(failure);
                }
            });

        } catch (error) {
            console.error('[RunBatchWebview] Batch preparation failed:', error);
            if (!this.closed) {
                this.session.post({
                    type: 'bulkLoadCommandExecuted',
                    error: `Bulk load failed: ${error instanceof Error ? error.message : 'Unknown error'}`
                });
            }
        }
    }


    /**
     * Handle endpoint save request from CSV handler
     * GitHub Issue #106: MUST save endpoint with updated dataLoadingConfig before execution
     *
     * This was working in the old Endpoint Webview modal, but broke when we moved to Run Batch webview.
     * The CSV handler updates the endpoint with array repetition and error handling settings,
     * then sends saveEndpoint message. The backend needs these settings saved before batch creation.
     */
    /**
     * GitHub Issue #308: plan the batch (data-loading/batch-plan.ts) for Step 4, and give each
     * previewed request the body text it will be sent with — BASE64 fields encoded, as
     * Execute sends them — plus the unencoded text when there was anything to encode.
     */
    private async buildPlanForPreview(
        source: { headers: string[]; rows: string[][] },
        message: RunBatchMessage,
        activeEnvironment: { baseUrl?: string } | undefined,
        environmentVariables: Record<string, string>,
        /** #470: the endpoint as the run will read it (Execute's confirmation): its saved Rows per request, as the run's */
        asRun?: APIEndpointConfig
    ): Promise<BatchPlan> {
        if (asRun) this.lastPlanArgs = undefined;   // (re-planned from what Review planned, kept below)
        const planInput = this.planInputFor(source, message, activeEnvironment, environmentVariables, asRun);
        // (Review's plan: its Requests table pages through it; the confirmation's own plan leaves it as it is)
        if (!asRun) this.lastPlanInput = planInput;
        const plan = await planBatch(planInput);
        for (const request of plan.requests as Array<PlanRequest & { bodyText?: string; unencodedBodyText?: string }>) {
            if (request.body === null) continue;
            const text = JSON.stringify(request.body, null, 2);
            try {
                const encoded = encodeBase64Fields(text);
                request.bodyText = encoded.encodedJson;
                if (encoded.hasEncodingMarkers) request.unencodedBodyText = encoded.unencodedJson;
                request.size = calculateJsonSize(encoded.encodedJson);
            } catch {
                request.bodyText = text;
            }
        }
        return plan;
    }

    /** What a plan is made from: the rows, the endpoint (`asRun`: as the run reads it) and the environment. */
    private planInputFor(
        source: { headers: string[]; rows: string[][] },
        message: RunBatchMessage,
        activeEnvironment: { baseUrl?: string } | undefined,
        environmentVariables: Record<string, string>,
        asRun?: APIEndpointConfig
    ): BatchPlanInput {
        const ui = asRun ? undefined : message.uiArrayConfig;
        const endpoint = this.forRun(asRun || this.endpointConfig);
        const enabled = (endpoint.dataLoadingConfig?.repeatableArrays || []).filter((a: { enabled?: boolean }) => a.enabled);
        const saved = enabled[0];
        // (as the run reads it: the smallest enabled Rows per request, run-orchestrator getArrayRepetitionConfig)
        const runReps = enabled.length ? Math.min(...enabled.map((a: { maxRepetitions: number }) => a.maxRepetitions)) : undefined;
        return {
            endpoint,
            baseUrl: activeEnvironment?.baseUrl,
            headers: source.headers,
            rows: source.rows,
            mappings: message.mappings || [],
            // Same default as the page (getSavedArrayRepetitionValue): the saved Reps, else 1
            reps: asRun ? (runReps || 1) : (ui?.maxRepetitions || saved?.maxRepetitions || 1),
            arrayPath: ui?.arrayPath || saved?.arrayPath || null,
            queryParamRepetition: message.queryParamRepetition?.enabled ? message.queryParamRepetition : null,
            environmentVariables,
            // (the numbers the run will send, read from the counter, nothing drawn: James, 2026-12-16)
            sequence: { endpointId: this.endpointId, peek: (id, arrayPath) => this.ports.endpoints.peekSequence(id, arrayPath) }
        };
    }

    /** GitHub Issue #396: null when the batch started. */
    private describeStartFailure(result: unknown): BatchStartFailure | null {
        return describeBatchStartFailure(result);
    }

    /** GitHub Issue #396: tell the user why the batch did not start. The tab stays open. */
    private async reportStartFailure(failure: BatchStartFailure): Promise<void> {
        try {
            await reportBatchStartFailure(failure, {
                hasPanel: () => !this.closed,
                postToPage: pageMessage => { this.session.post(pageMessage); },
                // The tab is gone: force a native-visible toast so a refused batch is never lost.
            });
        } catch (error) {
            console.error('[RunBatchWebview] Could not report why the batch did not start:', error);
        }
    }

    /**
     * GitHub Issue #307: rename the endpoint's template variables to the columns they were
     * mapped to (TemplateRename), and tell the user what changed. Failure is reported, never
     * thrown: the batch itself has already run.
     */
    private async applyTemplateChains(endpointId: string, chains: Record<string, string>): Promise<void> {
        try {
            const endpointManager = this.ports.endpoints;
            const endpoint = await endpointManager.getEndpoint(endpointId);
            if (!endpoint) { return; }
            if (this.sendsObject(endpoint)) {
                this.ports.toast.info('This endpoint sends an object: change its template on the object\'s page (Objects).');
                return;
            }
            await endpointManager.updateEndpoint(endpointId, chainsIntoEndpoint(endpoint as unknown as Record<string, unknown>, chains) as unknown as typeof endpoint);
            this.ports.toast.info(`Updated the ${endpoint.name} template: the functions on ${Object.keys(chains).join(', ')}`);
        } catch (error) {
            console.error('[RunBatchWebview] Could not write the functions into the endpoint template:', error);
            this.ports.toast.warn(`The functions could not be written into the endpoint template: ${error instanceof Error ? error.message : String(error)}`, { forceNative: true });
        }
    }

    private async applyTemplateRenames(endpointId: string, renames: Record<string, string>): Promise<void> {
        try {
            const endpointManager = this.ports.endpoints;
            const endpoint = await endpointManager.getEndpoint(endpointId);
            if (!endpoint) { return; }
            if (this.sendsObject(endpoint)) {
                this.ports.toast.info('This endpoint sends an object: rename its template\'s values on the object\'s page (Objects).');
                return;
            }
            const updated = TemplateRename.renameInEndpoint(endpoint, renames);
            await endpointManager.updateEndpoint(endpointId, updated);
            const list = Object.entries(renames).map(([from, to]) => `${from} → ${to}`).join(', ');
            this.ports.toast.info(`Updated the ${endpoint.name} template: ${list}`);
        } catch (error) {
            console.error('[RunBatchWebview] Could not update the endpoint template:', error);
            this.ports.toast.warn(`The batch ran, but the endpoint template could not be updated: ${error instanceof Error ? error.message : String(error)}`, { forceNative: true });
        }
    }

    private async handleSaveEndpoint(message: RunBatchMessage): Promise<void> {

        try {
            // Validate endpoint data
            if (!message.endpoint) {
                throw new Error('No endpoint data provided in saveEndpoint message');
            }

            const endpointData = message.endpoint;

            // Get endpoint manager from service container
            const endpointManager = this.ports.endpoints;

            // Check if endpoint exists (should always exist in Run Batch context)
            let existingEndpoint = null;
            if (endpointData.id && endpointData.id !== 'new' &&
                endpointData.id !== '{{ENDPOINT_ID}}' && endpointData.id !== 'NEW') {
                existingEndpoint = await endpointManager.getEndpoint(endpointData.id);
            }

            if (!existingEndpoint) {
                throw new Error(`Endpoint not found: ${endpointData.id}`);
            }

            // Run Batch saves only its own settings: the array reps and the #307 mapping. The page sends
            // its whole copy of the endpoint, as it was when the tab opened; the rest of it is never written back. (James,
            // 2026-12-10: Map's formula written into the template at Next: Validate was put back to the old one, in the
            // body Run Batch reads, by the mapping's save straight after it.) On an endpoint that has never had a
            // dataLoadingConfig, the schema's required fields would be missing and the save refused: start from defaults.
            const sent = (endpointData.dataLoadingConfig || {}) as Record<string, unknown>;
            const settings = Object.fromEntries(RUN_BATCH_SETTINGS.filter(key => key in sent).map(key => [key, sent[key]]));
            const update = {
                dataLoadingConfig: {
                    ...createDefaultDataLoadingConfig(),
                    ...(existingEndpoint.dataLoadingConfig || {}),
                    ...settings
                }
            } as Partial<typeof existingEndpoint>;

            // Save the updated endpoint configuration
            const savedEndpoint = this.asRun(await endpointManager.updateEndpoint(existingEndpoint.id, update));

            // Update our local copy of the endpoint config
            this.endpointConfig = savedEndpoint;

            // Send success response so CSV handler can proceed with execution
            this.session.post({
                type: 'endpointSaved',
                endpoint: savedEndpoint,
                success: true
            });
        } catch (error) {
            console.error('[RunBatchWebview] Failed to save endpoint:', error);
            this.session.post({
                type: 'endpointSaveError',
                error: error instanceof Error ? error.message : 'Unknown error'
            });
        }
    }

    // Delegate handlers to endpoint manager patterns


    private async handleGenerateBulkJson(message: RunBatchMessage): Promise<void> {

        try {
            // No counter: Review only looks, so it never draws from the account's {{A8:sequence}} counter. It used to
            // draw one number each time Review opened (a gap in the run's numbers); with none, draws count on from
            // the counter's next as read (options.peekSequence), else the start value (JsonGenerator.uncountedDraws).
            const jsonGenerator = new JsonGenerator();
            const arrayRepetitionHelper = new ArrayRepetitionHelper();

            // GitHub Issue #135: Accept parsed data from frontend to avoid CSV parsing issues
            // Frontend now sends properly parsed data, avoiding issues with quoted values containing commas
            let headers: string[];
            let dataLines: string[];
            let dataRows: string[][];

            if (message.parsedData && message.parsedData.headers && message.parsedData.rows && message.parsedData.rows.length > 0) {
                // Use pre-parsed data from frontend (preferred path)
                headers = message.parsedData.headers;
                dataRows = message.parsedData.rows;

                // Apply source format conversions before JSON generation
                dataRows = applySourceFormatConversions(dataRows, headers, message.mappings || []);

                // Convert rows back to CSV lines format for compatibility with existing code
                dataLines = dataRows.map(row => csvLine(row));
            } else {
                // Fallback: Parse CSV data (legacy path, kept for backward compatibility)
                const csvDataString = typeof message.csvData === 'string' ? message.csvData : '';
                if (!csvDataString) {
                    throw new Error('No CSV data provided');
                }

                const lines = csvDataString.split('\n');
                headers = lines[0].split(',').map((h: string) => h.trim().replace(/"/g, ''));
                dataLines = lines.slice(1).filter((line: string) => line.trim().length > 0);
                dataRows = dataLines.map(line => line.split(',').map(v => v.trim().replace(/"/g, '')));
            }

            if (dataLines.length === 0) {
                throw new Error('No data rows found in CSV file');
            }

            // Use UI array config if provided, otherwise use saved endpoint config
            let repeatableArrays = this.endpointConfig.dataLoadingConfig?.repeatableArrays || [];

            // Override with UI config if provided (for preview purposes)
            if (message.uiArrayConfig) {
                repeatableArrays = [{
                    arrayPath: message.uiArrayConfig.arrayPath,
                    enabled: true,
                    maxRepetitions: message.uiArrayConfig.maxRepetitions
                }];
            }

            // GitHub Issue #165: Get environment variables for {{ENV:varName}} substitution in preview
            const environmentManager = this.ports.environments;
            const activeEnvironment = await environmentManager.getActiveEnvironment();
            const environmentVariables = activeEnvironment?.variables || {};

            const options = {
                template: this.forRun(this.endpointConfig).body || '{}',
                mappings: message.mappings || [],
                headers: headers,
                repeatableArrays: repeatableArrays,
                endpointId: this.endpointId,
                sequenceStartValue: 1001,
                // (the counter's next, read without drawing: the numbers the run will send; James, 2026-12-16)
                peekSequence: (id: string, arrayPath?: string) => this.ports.endpoints.peekSequence(id, arrayPath),
                environmentVariables: environmentVariables // GitHub Issue #165: ENV variable substitution
            };

            // GitHub Issue #308: the batch plan — what Step 4 shows for EVERY endpoint shape:
            // counts, the first 5 requests (body or URL, with their input rows) and the ⓘ.
            // Built from every row (countData when parsedData is only a preview sample),
            // with the source-format conversions Execute applies.
            const planRowsSource = message.countData?.headers && message.countData.rows?.length
                ? { headers: message.countData.headers, rows: applySourceFormatConversions(message.countData.rows, message.countData.headers, message.mappings || []) }
                : { headers, rows: dataRows };
            const plan = await this.buildPlanForPreview(planRowsSource, message, activeEnvironment, environmentVariables);
            // #470: the plan Review shows; Execute's confirmation plans again from the same rows as the run will send them
            this.lastPlan = plan;
            this.lastPlanError = undefined;
            this.lastPlanArgs = { source: planRowsSource, message, environment: activeEnvironment, variables: environmentVariables };
            // #466/#470: an open Requests table asks again (Review planned again: other rows, mappings, Reps)
            if (this.plannedRequests) this.session.post({ type: 'console.requests.changed', ...(await this.plannedRequests.counts()) });
            const rawBody = (this.endpointConfig.body || '').trim();
            const bodyText = rawBody ? stripJsonCommentsSafe(rawBody).trim() : '';
            if (!bodyText || bodyText === '{}') {
                // No body: the URL is the request. Nothing for the JSON preview path to build.
                this.session.post({ type: 'bulkJsonGenerated', mode: 'preview', plan, jsonPreview: '', detectedArrays: [] });
                return;
            }

            // GitHub Issue #119: Check for nested arrays in template
            const nestedAnalysis = (jsonGenerator as any).analyzeNestedArrays(options.template);

            // Check if array repetition is enabled
            const hasArrayRepetition = options.repeatableArrays &&
                options.repeatableArrays.length > 0 &&
                options.repeatableArrays.some((arr: any) => arr.enabled);

            let result;
            let previewGroups: string[][][] | undefined; // For nested mode metadata

            // GitHub Issue #119: Route to nested array generation if detected
            // GitHub Issue #134: Also allow when outerVariables is empty but middleVariables exists (static wrapper)
            const hasOuterVariables = nestedAnalysis.outerVariables && nestedAnalysis.outerVariables.length > 0;
            const hasMiddleVariables = nestedAnalysis.middleVariables && nestedAnalysis.middleVariables.length > 0;
            if (nestedAnalysis.hasNestedArrays && (hasOuterVariables || hasMiddleVariables)) {
                // GitHub Issue #135: Use dataRows directly instead of re-parsing dataLines
                // GitHub Issue #148: Backend auto-sort removed - frontend handles sorting before Step 3
                const csvDataArray = [headers, ...dataRows];

                // For preview: limit to first N groups (where N = reps or default 3)
                const maxGroupsToShow = message.uiArrayConfig?.maxRepetitions || 3;

                // Route based on nesting level (GitHub Issue #119 - Extended for 3 levels)
                if (nestedAnalysis.nestingLevel === 3) {
                    // 3-level nesting: shipments[].packages[].items[]
                    // generate3LevelNestedArrayJson handles grouping internally
                    // For preview: limit CSV to approximate row count
                    const previewCsvData = [headers, ...csvDataArray.slice(1, maxGroupsToShow * 10)]; // Estimate ~10 rows per group
                    result = await (jsonGenerator as any).generate3LevelNestedArrayJson(previewCsvData, options);

                } else if (nestedAnalysis.nestingLevel === 2) {
                    // 2-level nesting: orders[].items[]
                    // Need to pre-group CSV rows by outer variable
                    // Bug fix: Translate template variable name to mapped CSV column name
                    // Same rule as execution: a new group when ANY variable at the level changes
                    // (JsonGenerator.groupingColumnsFor).
                    const groupByColumns = groupingColumnsForPreview(nestedAnalysis.outerVariables, message.mappings);
                    const csvGroups = arrayRepetitionHelper.groupRowsByFieldValues(
                        csvDataArray,
                        groupByColumns
                    );
                    previewGroups = csvGroups.slice(0, Math.min(maxGroupsToShow, csvGroups.length));
                    result = await (jsonGenerator as any).generateNestedArrayJson(previewGroups, options);

                } else if (nestedAnalysis.nestingLevel === 1) {
                    // GitHub Issue #140: 1-level array with root grouping variables
                    // Template like: { "dest": "{{dest}}", "OriginalOrderLine": [...] }
                    const csvGroups = arrayRepetitionHelper.groupRowsByFieldValues(
                        csvDataArray,
                        groupingColumnsForPreview(nestedAnalysis.outerVariables, message.mappings)
                    );
                    const limitedGroups = csvGroups.slice(0, Math.min(maxGroupsToShow, csvGroups.length));
                    previewGroups = limitedGroups;

                    // Use generateBatchJsonFiles which handles level 1, then extract first result for preview
                    const previewCsv = [headers.join(','), ...limitedGroups.flatMap((g: string[][]) => g.slice(1).map((r: string[]) => r.join(',')))].join('\n');
                    const batchResult = await jsonGenerator.generateBatchJsonFiles(previewCsv, options);
                    if (batchResult.success && batchResult.files.length > 0) {
                        result = { success: true, jsonData: batchResult.files[0].content };
                    } else {
                        throw new Error(batchResult.error || 'Failed to generate 1-level preview');
                    }

                } else {
                    throw new Error(`Unsupported nesting level: ${nestedAnalysis.nestingLevel}`);
                }

            } else if (hasArrayRepetition) {
                // Flat array repetition (existing logic)
                const maxRepetitions = Math.max(...options.repeatableArrays!.filter((arr: any) => arr.enabled).map((arr: any) => arr.maxRepetitions));
                const previewRows = dataLines.slice(0, Math.min(maxRepetitions, dataLines.length));
                result = await jsonGenerator.generateConsolidatedJson(previewRows, options);
            } else {
                // Single row preview
                result = await jsonGenerator.generateSingleRowJson(dataLines[0], options);
            }

            if (!result.success) {
                throw new Error(result.error || 'Failed to generate JSON preview');
            }

            // Run template analysis to detect arrays and variables (GitHub Issue #106)
            const templateParser = new TemplateParser();
            const detectedArrays = templateParser.detectArrays(this.endpointConfig.body || '{}');
            const detectedVariables = templateParser.extractVariables(this.endpointConfig.body || '{}');

            // GitHub Issue #279: Flag which arrays are actually data-driven.
            // An array whose element template contains no {{variable}} placeholders
            // (e.g. AsnRequestedService — three hard-coded fields) can't be driven by
            // CSV rows; repeating it just clones an identical static block. These are
            // filtered out of the Step 4 array picker so they can't be auto-selected.
            const arrayVariableFlags = this.computeArrayVariableFlags(this.endpointConfig.body || '{}');

            // GitHub Issue #279: A fixed "Reps" count is meaningless for 1-level
            // root-grouping arrays — each unique group becomes exactly one request
            // regardless of the value (see JsonGenerator nestingLevel===1 branch, which
            // ignores maxRepetitions). Flag those so the UI can hide the Reps input and
            // only offer it where it actually changes the output (flat repeatable arrays,
            // and multi-level nesting where reps batch groups per file).
            const isRootGrouping = nestedAnalysis.hasNestedArrays && nestedAnalysis.nestingLevel === 1;
            for (const arrayInfo of detectedArrays) {
                (arrayInfo as any).hasItemVariables = arrayVariableFlags[arrayInfo.path] === true;
                (arrayInfo as any).repsApplicable = !(isRootGrouping && arrayInfo.path === nestedAnalysis.outerArray);
            }

            // Send preview result with template analysis (GitHub Issue #106)
            // Convert JSON object to formatted string for display
            const jsonPreviewString = typeof result.jsonData === 'string'
                ? result.jsonData
                : JSON.stringify(result.jsonData, null, 2);

            // GitHub Issue #127: Apply BASE64 encoding for preview
            let encodedPreview = jsonPreviewString;
            let unencodedPreview = jsonPreviewString;
            let hasEncodingMarkers = false;
            let encodedSize = calculateJsonSize(jsonPreviewString);
            let unencodedSize = encodedSize;

            try {
                const encodingResult = encodeBase64Fields(jsonPreviewString);
                encodedPreview = encodingResult.encodedJson;
                unencodedPreview = encodingResult.unencodedJson;
                hasEncodingMarkers = encodingResult.hasEncodingMarkers;
                encodedSize = calculateJsonSize(encodedPreview);
                unencodedSize = calculateJsonSize(unencodedPreview);
            } catch (encodingError) {
                console.error('[RunBatchWebview] BASE64 encoding failed:', encodingError);
                // Continue with unencoded preview - don't block user
            }

            // GitHub Issue #119: Include nested mode info for accurate API call calculation
            const responseMessage: any = {
                type: 'bulkJsonGenerated',
                mode: 'preview',
                jsonPreview: encodedPreview,         // Default: show encoded (what gets sent to API)
                unencodedPreview: unencodedPreview,  // For toggle (debug view)
                hasEncodingMarkers: hasEncodingMarkers,
                encodedSize: formatFileSize(encodedSize),
                unencodedSize: formatFileSize(unencodedSize),
                detectedArrays: detectedArrays,
                detectedVariables: detectedVariables,
                plan
            };

            // Add nested mode metadata if applicable
            if (nestedAnalysis.hasNestedArrays) {
                // GitHub Issue #135: Use dataRows directly
                const csvDataArray = [headers, ...dataRows];
                // Count on EVERY row. dataRows can be a type-converted sample (the frontend's
                // first 50) — right for the preview JSON, wrong for "Total API calls": a
                // sorted file's first 50 rows are often one group. countData is the whole file.
                const countRows = message.countData?.headers && message.countData.rows?.length
                    ? [message.countData.headers, ...applySourceFormatConversions(message.countData.rows, message.countData.headers, message.mappings || [])]
                    : csvDataArray;

                // Root-variable grouping fix: for 2-level/3-level nesting, root-level CSV
                // variables above the outer array each produce their own set of calls.
                let rootVariables: string[] = [];
                if (nestedAnalysis.nestingLevel >= 2) {
                    try {
                        const parsedTemplate = JSON.parse(options.template);
                        const outerArrayName = nestedAnalysis.outerArray || Object.keys(parsedTemplate).find(k => Array.isArray(parsedTemplate[k]));
                        if (outerArrayName) {
                            rootVariables = (jsonGenerator as any).extractVariablesFromObject(parsedTemplate, [outerArrayName]);
                        }
                    } catch {
                        // If parsing fails, count without root groups
                    }
                }

                // Calculate actual maxGroupsToShow used (same logic as preview generation)
                const actualMaxGroupsShown = message.uiArrayConfig?.maxRepetitions || 3;

                // Group on EVERY variable at the level (nested-call-count.ts), like the
                // preview above and execution.
                const count = countNestedCalls({
                    analysis: nestedAnalysis,
                    csvData: countRows,
                    mappings: message.mappings,
                    rootVariables,
                    maxGroupsShown: actualMaxGroupsShown,
                    groupRows: (csv, columns) => arrayRepetitionHelper.groupRowsByFieldValues(csv, columns)
                });

                // For 3-level nesting, use metadata from result; for 2-level, use previewGroups
                const groupsInPreview = nestedAnalysis.nestingLevel === 3
                    ? (result.metadata?.nestingLevel === 3 ? Math.min(actualMaxGroupsShown, count.totalGroups) : 0)
                    : (previewGroups?.length || 0);

                responseMessage.nestedMode = {
                    enabled: true,
                    nestingLevel: nestedAnalysis.nestingLevel,
                    groupingColumn: count.groupingVariable,
                    groupingVariables: count.groupingVariables,
                    totalRows: countRows.length - 1,
                    totalGroups: count.totalGroups,
                    totalTransactions: count.totalTransactions,  // GitHub Issue #150: Single source of truth
                    groupsInPreview: groupsInPreview,
                    maxGroupsShown: actualMaxGroupsShown,
                    estimatedApiCalls: count.totalTransactions  // Use accurate count
                };
            }

            this.session.post(responseMessage);

        } catch (error) {
            console.error('[RunBatchWebview] Bulk JSON generation failed:', error);
            // dobermann#72: nothing Review showed stands; Execute says why rather than run an older plan
            this.lastPlan = undefined;
            this.lastPlanArgs = undefined;
            this.lastPlanError = error instanceof Error ? error.message : String(error);
            this.session.post({
                type: 'bulkJsonGenerated',
                error: `Failed to generate bulk JSON: ${error instanceof Error ? error.message : 'Unknown error'}`
            });
        }
    }

    // GitHub Issue #226: CSV parsing + mismatch detection live in
    // src/utils/csv-mismatch.ts (testable). Thin instance-method delegators
    // are kept so existing call sites (e.g. handleParseCSVForModal) compile
    // unchanged.
    /**
     * GitHub Issue #279: Determine which detected arrays are data-driven.
     *
     * Walks the JSON template the same way TemplateParser.detectArrays() does
     * (identical path construction) and, for each array, records whether its
     * element subtree contains at least one {{...}} placeholder. Arrays whose
     * element is entirely static (e.g. AsnRequestedService) map to `false` and
     * are hidden from the Step 4 array picker — they can't be grouped/repeated
     * from CSV data, so offering them only invites the wrong auto-selection.
     *
     * @param body - The endpoint JSON body template
     * @returns Map of array path -> hasItemVariables
     */
    private computeArrayVariableFlags(body: string): Record<string, boolean> {
        const flags: Record<string, boolean> = {};
        const ROOT_ARRAY_PATH = '$root';
        const placeholderPattern = /\{\{[^}]*\}\}/;

        let parsed: unknown;
        try {
            parsed = JSON.parse(body);
        } catch {
            return flags;
        }

        const walk = (value: unknown, currentPath: string): void => {
            if (Array.isArray(value)) {
                const effectivePath = currentPath || ROOT_ARRAY_PATH;
                const element = value.length > 0 ? value[0] : undefined;
                // Stringify the element subtree: any placeholder anywhere within it
                // (including nested arrays) makes this array a valid grouping target.
                flags[effectivePath] = element !== undefined
                    && placeholderPattern.test(JSON.stringify(element));

                if (value.length > 0) {
                    walk(value[0], `${effectivePath}[]`);
                }
            } else if (value && typeof value === 'object') {
                for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
                    walk(child, currentPath ? `${currentPath}.${key}` : key);
                }
            }
        };

        walk(parsed, '');
        return flags;
    }

    private detectDelimiter(content: string): CsvDelimiter {
        return csvDetectDelimiter(content);
    }

    private parseCSVLine(line: string, delimiter: CsvDelimiter = ','): string[] {
        return csvParseLine(line, delimiter);
    }

    private parseCSVContent(csvContent: string, delimiter?: CsvDelimiter) {
        return csvParseContent(csvContent, delimiter);
    }

    private detectColumnMismatches(csvData: string) {
        return csvDetectColumnMismatches(csvData);
    }

    private async handleGetCurrentEnvironment(): Promise<void> {
        try {
            const environmentManager = this.ports.environments;
            const activeEnvironment = await environmentManager.getActiveEnvironment();

            // #424: with the variables its header shows, for the confirm step's "Sending To".
            // isProduction by the same rule as Execute's confirmation, so Review's warning and
            // the confirmation can't disagree.
            this.session.post({
                type: 'currentEnvironmentData',
                environment: activeEnvironment,
                isProduction: isProductionEnvironment(activeEnvironment),
                // The order this computer writes dates in: Auto-detect reads a column that could be either by it
                dateOrder: systemDateOrder(),
                headerVariables: activeEnvironment ? await environmentManager.getHeaderVariables(activeEnvironment.id).catch(() => []) : []
            });
        } catch (error) {
            console.error('[RunBatchWebview] Failed to get current environment:', error);
        }
    }



    /**
     * Handle file format detection
     */
    private async handleDetectFileFormat(message: RunBatchMessage): Promise<void> {

        try {
            // Delegate to format converter service (get from service container)
            const formatConverter = this.ports.formatConverter;

            let buffer: Uint8Array;
            if (typeof message.fileData === 'object' && (message.fileData as any) instanceof ArrayBuffer) {
                buffer = new Uint8Array(message.fileData as ArrayBuffer);
            } else if (typeof message.fileData === 'string') {
                buffer = new TextEncoder().encode(message.fileData);
            } else {
                throw new Error('Unsupported file data format');
            }
            // An .xlsx is a zip. Anything else under that name (text renamed .xlsx) would be read
            // by the spreadsheet library as a sheet of its text: say it isn't Excel instead.
            if (/\.xlsx$/i.test(message.fileName || '') && !(buffer[0] === 0x50 && buffer[1] === 0x4b)) {
                throw new Error('Not an Excel workbook (an .xlsx file is a zip)');
            }
            const perfT2 = performance.now();
            const result = await formatConverter.detectFormat(message.fileName || 'unknown', buffer);
            console.log(`[PERF #224] T2-T3 detectFormat: ${Math.round(performance.now() - perfT2)}ms`);

            this.session.post({
                type: 'formatDetected',
                format: result.format,
                confidence: result.confidence,
                metadata: result.metadata,
                fileName: message.fileName,
                fileSize: message.fileSize
            });

        } catch (error) {
            console.error('[RunBatchWebview] Format detection failed:', error);
            this.session.post({
                type: 'formatDetected',
                error: `Failed to detect file format: ${error instanceof Error ? error.message : String(error)}`
            });
        }
    }

    /**
     * Handle file format conversion to CSV
     */
    private async handleConvertFileFormat(message: RunBatchMessage): Promise<void> {

        try {
            // Delegate to format converter service
            const formatConverter = this.ports.formatConverter;

            let buffer: Uint8Array | string;
            if (typeof message.fileData === 'object' && (message.fileData as any) instanceof ArrayBuffer) {
                buffer = new Uint8Array(message.fileData as ArrayBuffer);
            } else if (typeof message.fileData === 'string') {
                buffer = message.fileData;
            } else {
                throw new Error('Unsupported file data format');
            }

            // Map format string to enum
            let format: any;
            switch (message.fileFormat?.toLowerCase()) {
                case 'csv':
                    format = SupportedFormat.CSV;
                    break;
                case 'excel':
                    format = SupportedFormat.EXCEL;
                    break;
                case 'tsv':
                    format = SupportedFormat.TSV;
                    break;
                case 'custom':
                    format = SupportedFormat.CUSTOM_DELIMITED;
                    break;
                default:
                    throw new Error(`Unsupported format: ${message.fileFormat}`);
            }

            const perfT6 = performance.now();
            const result = await formatConverter.convertToCSV(buffer, format, message.options || {});
            console.log(`[PERF #224] T6-T7 convertToCSV: ${Math.round(performance.now() - perfT6)}ms`);

            // GitHub Issue #226: Detect column-count mismatches on the converted CSV.
            // The file-upload path previously skipped this check entirely because
            // the frontend short-circuited using `preview` and never re-parsed.
            const columnMismatch = this.detectColumnMismatches(result.csvData);

            this.session.post({
                type: 'formatConversionComplete',
                csvData: result.csvData,
                preview: result.preview,
                metadata: result.metadata,
                columnMismatch: columnMismatch
            });

        } catch (error) {
            console.error('[RunBatchWebview] Format conversion failed:', error);
            this.session.post({
                type: 'formatConversionError',
                error: `Failed to convert file format: ${error instanceof Error ? error.message : String(error)}`
            });
        }
    }


    /**
     * Handle CSV parsing for modal display
     */
    private async handleParseCSVForModal(message: RunBatchMessage): Promise<void> {

        try {
            // Ensure csvData is a string
            const csvDataString = typeof message.csvData === 'string' ? message.csvData : '';
            if (!csvDataString) {
                throw new Error('CSV data is not a string');
            }

            // GitHub Issue #135: Use proper CSV parsing that honors quoted values
            const { headers, rows } = this.parseCSVContent(csvDataString);

            // GitHub Issue #226: Centralised mismatch detection — paste path
            const columnMismatch = this.detectColumnMismatches(csvDataString);

            const preview = {
                headers: headers,
                rows: rows
            };

            const templateVariables = this.extractTemplateVariables(this.endpointConfig);

            this.session.post({
                type: 'csvModalParsed',
                fileName: message.fileName,
                fileSize: message.fileSize,
                rowCount: rows.length,
                columnCount: headers.length,
                preview: preview,
                templateVariables: templateVariables,
                columnMismatch: columnMismatch
            });

        } catch (error) {
            console.error('[RunBatchWebview] CSV parsing failed:', error);
            this.session.post({
                type: 'csvModalParsed',
                error: `Failed to parse CSV: ${error instanceof Error ? error.message : String(error)}`
            });
        }
    }


    /**
     * Handle type transformations for CSV data
     */
    private async handleApplyTypeTransformations(message: RunBatchMessage): Promise<void> {

        try {
            // Ensure csvData is a string
            const csvDataString = typeof message.csvData === 'string' ? message.csvData : '';
            if (!csvDataString) {
                throw new Error('CSV data is not a string');
            }

            const formatConverterService = this.ports.formatConverter;

            // Convert object back to Map for the service
            const typeOverrides = new Map();
            if (message.columnTypes && typeof message.columnTypes === 'object') {
                Object.entries(message.columnTypes).forEach(([key, value]) => {
                    typeOverrides.set(key, value);
                });
            }

            // GitHub Issue #106: csvData already sampled by frontend before sending
            const result = await formatConverterService.applyDataTransformations(csvDataString, typeOverrides);

            this.session.post({
                type: 'typeTransformationCompleted',
                transformedData: result,
                metadata: {} // No metadata returned from current implementation
            });

        } catch (error) {
            console.error('[RunBatchWebview] Type transformations failed:', error);
            this.session.post({
                type: 'typeTransformationsError',
                error: `Failed to apply transformations: ${error instanceof Error ? error.message : String(error)}`
            });
        }
    }

    /**
     * Handle CSV compatibility verification
     */
    private async handleVerifyCSVCompatibility(message: RunBatchMessage): Promise<void> {

        try {
            // Ensure csvData is a string
            const csvDataString = typeof message.csvData === 'string' ? message.csvData : '';
            if (!csvDataString) {
                throw new Error('CSV data is not a string');
            }

            // Parse CSV headers
            const lines = csvDataString.split('\n');
            const headers = lines[0].split(',').map((h: string) => h.trim().replace(/"/g, ''));
            const dataLines = lines.slice(1).filter((line: string) => line.trim().length > 0);

            // GitHub Issue #123: Validate row count against config
            const maxCsvRows = this.ports.settings.get('dbmn', 'execution.maxCsvRows', 100000);

            // GitHub Issue #247: no cap on chained rows. Chain exists so big results need no
            // clipboard or file; its rows are this Run Batch's only possible input.
            if (!this.chain && dataLines.length > maxCsvRows) {
                // Send error - too many rows
                this.session.post({
                    type: 'csvCompatibilityError',
                    error: `CSV file is too large (${dataLines.length.toLocaleString()} rows). Please limit to ${maxCsvRows.toLocaleString()} rows or fewer. You can adjust this limit in Settings > DBMN > Execution > Max CSV Rows.`
                });
                return;
            }

            // (a new table's columns are this file's headings: known only now)
            if (this.choosesTable) await this.chooseTable(csvCells(lines[0]), typeof message.intoTable === 'string' ? message.intoTable : undefined);
            const tableHeadings = this.table?.id ? matchColumns(this.table.columns, csvCells(lines[0])).at : [];

            // Extract template variables from endpoint config
            const templateVariables = this.extractTemplateVariables(this.endpointConfig);

            // Perform auto-mapping
            const mappingStatus = {
                variables: templateVariables.map((variable, i) => {
                    // First try exact case match
                    let matchedColumn = headers.find((header: string) => header === variable.name);

                    // If no exact match, try case-insensitive match
                    if (!matchedColumn) {
                        matchedColumn = headers.find((header: string) =>
                            header.toLowerCase().includes(variable.name.toLowerCase()) ||
                            variable.name.toLowerCase().includes(header.toLowerCase())
                        );
                    }

                    // (a table's columns: by name, no heading used twice)
                    const inTable = this.table?.id ? tableHeadings[this.table.columns.findIndex(c => c.name === variable.name)] ?? -1 : -1;
                    if (inTable >= 0) matchedColumn = headers[inTable];

                    return {
                        name: variable.name,
                        dataType: variable.dataType,
                        mapped: !!matchedColumn,
                        column: matchedColumn || null,
                        // GitHub Issue #175: Include formatModifier for warning filtering
                        formatModifier: variable.formatModifier,
                        // (a table has no body, path or query to group its columns by)
                        sources: this.table ? undefined : variable.sources,
                        bodyPath: variable.bodyPath,
                        // (a new table takes the first columns it has room for; the rest can be mapped instead)
                        leftOut: !!this.table && !this.table.id && i >= LOOKUP_MAX_COLUMNS,
                        // (and each comes from the heading it was named after, whatever its name is now)
                        headingAt: this.table && !this.table.id ? this.table.columns.findIndex(c => c.name === variable.name) : inTable >= 0 ? inTable : undefined
                    };
                })
            };

            // Calculate API call estimation
            const hasArrayRepetition = this.endpointConfig.dataLoadingConfig?.repeatableArrays &&
                this.endpointConfig.dataLoadingConfig.repeatableArrays.length > 0 &&
                this.endpointConfig.dataLoadingConfig.repeatableArrays.some((arr: any) => arr.enabled);

            const maxRepetitions = hasArrayRepetition && this.endpointConfig.dataLoadingConfig?.repeatableArrays ?
                Math.max(...this.endpointConfig.dataLoadingConfig.repeatableArrays.filter((arr: any) => arr.enabled).map((arr: any) => arr.maxRepetitions)) : 100;

            let calculatedApiCalls = hasArrayRepetition ? Math.ceil(dataLines.length / maxRepetitions) : dataLines.length;

            // Root-variable grouping: improve estimation for nested templates with root CSV variables
            // For 2-level/3-level nesting, root variables create separate transactions per unique root value
            try {
                const tempJsonGen = new JsonGenerator();
                const nestedCheck = (tempJsonGen as any).analyzeNestedArrays(this.endpointConfig.body || '{}');

                if (nestedCheck.hasNestedArrays && nestedCheck.nestingLevel >= 2 && nestedCheck.outerArray) {
                    const parsedTpl = JSON.parse(this.endpointConfig.body || '{}');
                    const rootVars = (tempJsonGen as any).extractVariablesFromObject(parsedTpl, [nestedCheck.outerArray]);

                    if (rootVars.length > 0) {
                        // Find root variable's column in CSV headers
                        const rootVarName = rootVars[0];
                        const rootColIdx = headers.indexOf(rootVarName);
                        if (rootColIdx !== -1) {
                            const uniqueRootValues = new Set(dataLines.map((line: string) => {
                                const vals = line.split(',').map((v: string) => v.trim().replace(/"/g, ''));
                                return vals[rootColIdx] || '';
                            }));
                            // Each unique root value produces at least 1 transaction
                            calculatedApiCalls = Math.max(calculatedApiCalls, uniqueRootValues.size);
                        }
                    }
                }
            } catch {
                // If nesting analysis fails, keep original estimate
            }

            const apiCallEstimation = {
                totalRows: dataLines.length,
                apiCalls: calculatedApiCalls,
                arrayRepetition: hasArrayRepetition,
                elementsPerCall: maxRepetitions
            };

            // Get current environment info
            const environmentManager = this.ports.environments;
            const activeEnvironment = await environmentManager.getActiveEnvironment();
            const executionInfo = {
                environment: activeEnvironment?.name || 'Unknown',
                environmentId: activeEnvironment?.id || undefined,
                rowCount: dataLines.length,
                apiCalls: apiCallEstimation.apiCalls
            };

            // Send verification result to webview
            this.session.post({
                type: 'csvCompatibilityVerified',
                mappingStatus: mappingStatus,
                apiCallEstimation: apiCallEstimation,
                executionInfo: executionInfo,
                endpointConfig: {
                    id: this.endpointId,
                    name: this.endpointConfig.name,
                    path: this.endpointConfig.path,
                    method: this.endpointConfig.method,
                    headers: this.endpointConfig.headers || {},
                    queryParams: this.endpointConfig.queryParams || {},
                    body: this.endpointConfig.body || '{}',
                    folder: this.endpointConfig.folder,
                    dataLoadingConfig: this.endpointConfig.dataLoadingConfig
                }
            });

        } catch (error) {
            console.error('[RunBatchWebview] CSV compatibility verification failed:', error);
            this.session.post({
                type: 'csvCompatibilityError',
                error: `Failed to verify CSV compatibility: ${error instanceof Error ? error.message : String(error)}`
            });
        }
    }


    // ========================================================================
    // GitHub Issue #135: Coercion Validation Handlers
    // ========================================================================

    /**
     * Handle sample coercion validation
     * Used for instant feedback when user selects a column mapping
     */
    private async handleValidateSampleCoercion(message: RunBatchMessage): Promise<void> {

        try {
            const formatConverterService = this.ports.formatConverter;

            const result = formatConverterService.validateSampleCoercion(
                message.columnName || '',
                (message.targetType || 'string') as TargetDataType,
                (message.sourceFormat || 'standard') as SourceFormat,
                message.sampleValues || []
            );

            this.session.post({
                type: 'sampleCoercionResult',
                variableIndex: message.variableIndex,
                ...result
            });

        } catch (error) {
            console.error('[RunBatchWebview] Sample coercion validation failed:', error);
            this.session.post({
                type: 'sampleCoercionResult',
                variableIndex: message.variableIndex,
                success: false,
                overallStatus: 'error',
                error: error instanceof Error ? error.message : 'Unknown error'
            });
        }
    }

    /**
     * Handle full coercion validation
     * Used when user clicks "Next" to validate ALL rows
     */
    private async handleValidateFullCoercion(message: RunBatchMessage): Promise<void> {

        try {
            const formatConverterService = this.ports.formatConverter;

            // Build validation request
            const validationRequest = {
                mappings: (message.validationMappings || []).map(m => ({
                    variableName: m.variableName,
                    csvColumn: m.csvColumn,
                    targetType: m.targetType as any,
                    sourceFormat: m.sourceFormat as any
                })),
                rows: message.rows || [],
                headers: message.headers || []
            };

            const result = formatConverterService.validateFullCoercion(validationRequest);
            this.session.post({
                type: 'fullCoercionResult',
                ...result
            });

        } catch (error) {
            console.error('[RunBatchWebview] Full coercion validation failed:', error);
            this.session.post({
                type: 'fullCoercionResult',
                success: false,
                overallStatus: 'error',
                totalRows: 0,
                rowsWithErrors: 0,
                columnResults: [],
                skipRowIndices: [],
                error: error instanceof Error ? error.message : 'Unknown error'
            });
        }
    }

    /**
     * GitHub Issue #148: Analyze template for nested arrays and check if CSV data needs sorting
     */
    private async handleAnalyzeNestedArraySorting(message: any): Promise<void> {

        try {
            // GitHub Issue #223: Only analyze template structure — no CSV data needed
            const analysis = this.csvSortingService.analyzeNestedArrayRequirements(
                message.templateBody,
                message.mappedColumns,
                message.variableToColumn
            );

            this.session.post({
                type: 'sortingAnalysisResult',
                requiresSorting: analysis.requiresSorting,
                sortColumns: analysis.sortColumns,
                arrayPaths: analysis.arrayPaths,
                explanation: analysis.explanation
            });
        } catch (error) {
            console.error('[RunBatchWebview] Error analyzing nested array sorting:', error);
            this.session.post({
                type: 'sortingAnalysisResult',
                requiresSorting: false,
                error: error instanceof Error ? error.message : String(error)
            });
        }
    }

    /**
     * GitHub Issue #148: Get detailed explanation of why sorting is needed
     */
    private async handleGetSortingExplanation(message: any): Promise<void> {

        const explanation = this.csvSortingService.getSortingExplanation(
            message.sortColumns || [],
            message.arrayPaths || []
        );

        this.session.post({
            type: 'sortingExplanation',
            explanation
        });
    }

    /**
     * #466/#470: Review's Requests table: Ready rows from the batch plan, a page at a time (the Console's stored-run
     * source takes over at Execute). The same messages the Console's table sends; bodies as Execute sends them.
     */
    private async handlePlannedRequests(message: Record<string, unknown>): Promise<void> {
        this.plannedRequests ??= new PlannedBatchRequests({
            input: () => this.lastPlanInput,
            total: () => this.lastPlan?.totals.requests ?? 0,
            headers: () => this.endpointConfig?.headers as Record<string, unknown> | undefined,
            bodyText: body => {
                const text = JSON.stringify(body, null, 2);
                try { return encodeBase64Fields(text).encodedJson; } catch { return text; }
            }
        });
        const source = this.plannedRequests;
        const seq = message.seq;
        try {
            switch (message.type) {
                case 'console.requests.page':
                    this.session.post({ type: 'console.requests.rows', seq, ...(await source.page(message as unknown as RequestPageQuery)) });
                    return;
                case 'console.requests.detail':
                    this.session.post({ type: 'console.requests.detail', seq, detail: (await source.detail(String(message.id ?? ''))) ?? null });
                    return;
                case 'console.requests.columns':
                    this.session.post({ type: 'console.requests.columnTree', seq, tree: await source.columnTree() });
                    return;
                case 'console.requests.counts':
                    this.session.post({ type: 'console.requests.counts', ...(await source.counts()) });
                    return;
                default:
                    return;   // shown: nothing changes on its own before Execute
            }
        } catch (error) {
            this.session.post({ type: message.type === 'console.requests.page' ? 'console.requests.rows' : String(message.type), seq, rows: [], total: 0, of: 0, error: error instanceof Error ? error.message : String(error) });
        }
    }
}

/**
 * Where a run's rows go, as Review's Sending to shows it: the method, then the environment's base URL and the endpoint's
 * path with the environment's values filled in, one slash between them. '' without a base URL.
 */
export function sendingUrl(baseUrl: string | undefined, variables: Record<string, string> | undefined, method: string | undefined, path: string | undefined): string {
    if (!baseUrl) return '';
    const base = fillBaseUrl(baseUrl, variables).replace(/\/+$/, '');
    const filled = substituteEnvVariables(String(path || ''), variables);
    return `${String(method || 'POST').toUpperCase()} ${base}${filled.startsWith('/') ? '' : '/'}${filled}`;
}
