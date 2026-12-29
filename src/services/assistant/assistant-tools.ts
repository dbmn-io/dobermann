// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * What an AI assistant (Claude, ChatGPT, Codex) can do in the user's own Dobermann (James, 2026-12-27: "run Puppy School
 * fully, agentically"). A call comes from the user's DBMN account (assistant-link.ts) and is done here with the
 * services the screens use, so its endpoints, runs and Views are ordinary ones the user sees and can carry on with.
 *
 * What it may do is decided here, never by the caller:
 *  - it SENDS only to DBMN's Training Ground, with the user's DBMN sign-in, and stays under that address. Any other
 *    environment is the user's to run;
 *  - it READS rows, requests and answers only of Training Ground runs. Of any other run it gets counts and codes
 *    (safe-run-report.ts), nothing from the data;
 *  - elsewhere it can add an environment or an endpoint, and never change one. Secrets are never taken or given.
 *
 * Each answer is plain data; a refusal is an AssistantRefusal, in words the assistant can act on.
 */
import type { APIEndpointConfig } from '../../apiConfigManager';
import type { EnvironmentConfig } from '../../environmentManager';
import type { BusinessObject } from '../../data-loading/business-objects';
import { runOf } from '../../data-loading/business-objects';
import { planBatch } from '../../data-loading/batch-plan';
import { createDefaultDataLoadingConfig } from '../../data-loading/zod-schemas';
import { TemplateRules, extractModifiersFromFormat } from '../../data-loading/modifier-parser';
import { applyModifiers } from '../../data-loading/modifier-executor';
import { endpointTemplateText } from '../../data-loading/template-inputs';
import { mistakesInWords, templateMistakes } from '../../data-loading/template-notes';
import { oneBracePlaces, oneBracesInWords } from '../../data-loading/nameless-placeholders';
import { templateUsesLookups } from '../../data-loading/template-lookups';
import type { DataType } from '../../data-loading/types';
import { extractBatchTemplateVariables, type BatchTemplateVariable } from '../../webviews/run-batch/batch-template-variables';
import { parseSharedEndpointText } from '../../webviews/endpoint/shared-endpoint-parser';
import { stripJsonCommentsSafe } from '../../utils/json-comment-stripper';
import { parseCSVContent } from '../../utils/csv-mismatch';
import { CSVSortingService } from '../csv-sorting/csv-sorting.service';
import { ConsoleViewsStore } from '../console/console-views-store';
import { buildSafeRunReport } from '../execution/safe-run-report';
import type { ExecutionMetadata } from '../../storage/execution-metadata';
import type { IExecutionMetadataService } from '../execution/execution-metadata.interface';
import type { BackgroundRunRequest, BackgroundRunResult, BulkLoadRequest } from '../execution/run-orchestrator';
import type { BulkLoadResult } from '../../webviews/run-batch/bulk-load-result';
import { defaultHeadersFor, defaultVariablesFor } from '../systems/system-headers';
import { systemConfiguration } from '../systems/system-configuration';

export class AssistantRefusal extends Error {}
const refuse = (message: string): never => { throw new AssistantRefusal(message); };

export type AssistantArgs = Record<string, unknown>;
export type TabName = 'completed' | 'error' | 'input';
export interface TabRows { columns: Array<{ id: string; name: string }>; rows: Array<Record<string, unknown>> }

export interface AssistantPorts {
    /** Which DBMN this is, for a user with several open: "VS Code", "a browser". */
    app: string;
    /** Where an environment's requests are sent from, when that isn't this app ("DBMN for VS Code"). */
    sentBy?(environment: EnvironmentConfig): string | undefined;
    /** The Training Ground's own address: the one place an assistant may send to. */
    trainingGround: string;
    endpoints: {
        getAllEndpoints(): Promise<APIEndpointConfig[]>;
        getEndpoint(id: string): Promise<APIEndpointConfig | undefined>;
        addEndpoint(config: Partial<APIEndpointConfig>): Promise<APIEndpointConfig>;
        updateEndpoint(id: string, updates: Partial<APIEndpointConfig>, suppressEvents?: boolean): Promise<APIEndpointConfig>;
        peekSequence(endpointId: string, arrayPath?: string): number | Promise<number>;
    };
    environments: {
        getAllEnvironments(): Promise<EnvironmentConfig[]>;
        getActiveEnvironment(): Promise<EnvironmentConfig | null | undefined>;
        addEnvironment(config: Partial<EnvironmentConfig>): Promise<EnvironmentConfig>;
        updateEnvironment(id: string, updates: Partial<EnvironmentConfig>): Promise<unknown>;
    };
    systems: {
        getAllSystems(): Promise<Array<{ id: string; name: string; environmentUrls?: string[] }>>;
        getSystem(id: string): Promise<unknown>;
        addSystem(system: { name: string }): Promise<{ id: string; name: string }>;
    };
    objects(): Promise<BusinessObject[]>;
    /** Names only: a lookup table's rows aren't given. */
    lookups(): Promise<Array<{ name: string; columns: string[]; rows: number }>>;
    queries(): Array<{ name: string }>;
    views: ConsoleViewsStore;
    runs: {
        runInBackground(request: BackgroundRunRequest): Promise<BackgroundRunResult>;
        executeBulkLoad(request: BulkLoadRequest, hooks?: { onStarted?(batchId: string): void }): Promise<BulkLoadResult>;
    };
    records: Pick<IExecutionMetadataService, 'getExecution' | 'countBatchMembersByStatus' | 'getBatchMemberRequestRows'> & {
        /** Runs, a batch as one: never its requests. */
        getAllTransactions(): Promise<ExecutionMetadata[]>;
        getBatchMemberExecutions(batchId: string): Promise<ExecutionMetadata[]>;
        getBatchMemberFiles(batchId: string): Promise<Array<{ status?: string; responseFile?: string }>>;
    };
    control: {
        pause(id: string): Promise<void>;
        resume(id: string): Promise<void>;
        cancel(id: string): Promise<void>;
        reprocess(id: string, how: 'ERRORS' | 'SPLIT'): Promise<unknown>;
    };
    /** A run's rows as its Console shows them, through a View and its search box; none: null. */
    rows(runId: string, request: { tab: 'success' | 'errors' | 'input'; view?: unknown; searchTerm?: string }): Promise<TabRows | null>;
    /** A stored request or answer, as text. */
    file(run: ExecutionMetadata, which: 'request' | 'response'): Promise<string | undefined>;
    /** A CSV on dbmn.io, by its whole address. */
    fetchCsv(url: string): Promise<string>;
    course: {
        progress(): Promise<unknown>;
        check(lesson: string): Promise<{ passed: boolean; [key: string]: unknown }>;
        hand(path: string, body: Record<string, string>): Promise<unknown>;
    };
    wait?(ms: number): Promise<void>;
}

const STARTED_BY = { queryId: 'assistant', queryName: 'An AI assistant', viewId: 'assistant', viewName: 'An AI assistant' };
const ENDED = new Set(['completed', 'completed_with_errors', 'failed', 'error', 'stopped', 'cancelled', 'paused']);
const MOST_ROWS = 1000;
/** One answer's size: more is cut, and says so. */
const MOST_TEXT = 200_000;
const PROBLEM_ROWS = 20;
/** An endpoint's description in the list of them all. */
const MOST_NOTE = 300;

const word = (args: AssistantArgs, key: string): string | undefined => {
    const value = args[key];
    return typeof value === 'string' && value.trim() ? value.trim() : typeof value === 'number' ? String(value) : undefined;
};
const need = (args: AssistantArgs, key: string): string => word(args, key) ?? refuse(`Give ${key}.`);
const whole = (args: AssistantArgs, key: string, fallback: number, least: number, most: number): number => {
    const value = Number(args[key] ?? fallback);
    return Number.isInteger(value) ? Math.min(most, Math.max(least, value)) : fallback;
};
const noteOf = (description: string) => { const words = description.replace(/\s+/g, ' ').trim(); return words.length > MOST_NOTE ? `${words.slice(0, MOST_NOTE)}…` : words; };
const tidyUrl = (url: string) => url.trim().replace(/\/+$/, '');
const cut = (text: string, most = MOST_TEXT) => (text.length > most ? `${text.slice(0, most)}\n… cut: ${text.length.toLocaleString('en-US')} characters in all` : text);

export class AssistantTools {
    constructor(private readonly ports: AssistantPorts) {}

    /** Do one call. Throws AssistantRefusal with words for the assistant; anything else is a fault of ours. */
    async do(tool: string, args: AssistantArgs): Promise<unknown> {
        switch (tool) {
            case 'look': return this.look();
            case 'get_endpoint': return this.getEndpoint(args);
            case 'save_environment': return this.saveEnvironment(args);
            case 'save_endpoint': return this.saveEndpoint(args);
            case 'save_view': return this.saveView(args);
            case 'run_api': return this.runApi(args);
            case 'run_batch': return this.runBatch(args);
            case 'run_status': return this.runStatus(args);
            case 'run_control': return this.runControl(args);
            case 'reprocess': return this.reprocess(args);
            case 'results': return this.results(args);
            case 'request': return this.request(args);
            case 'puppy_school': return this.puppySchool(args);
            default: return refuse(`This version of Dobermann has no ${tool}. Ask the user to update it.`);
        }
    }

    // ── What is here ──────────────────────────────────────────────────────────────────────────

    private async look() {
        const [environments, active, endpoints, systems, lookups, runs] = await Promise.all([
            this.ports.environments.getAllEnvironments(), this.ports.environments.getActiveEnvironment(), this.ports.endpoints.getAllEndpoints(),
            this.ports.systems.getAllSystems(), this.ports.lookups(), this.ports.records.getAllTransactions()]);
        const systemName = (id?: string) => systems.find(s => s.id === id)?.name ?? id;
        const recent = runs.filter(r => r.executionType !== 'batch_member').sort((a, b) => time(b) - time(a)).slice(0, 15);
        const named = new Map<string, number>();
        for (const e of endpoints) named.set(e.name.toLowerCase(), (named.get(e.name.toLowerCase()) ?? 0) + 1);
        return {
            working_in: this.ports.app,
            environments: environments.map(e => ({
                name: e.name, base_url: e.baseUrl, system: systemName(e.systemId), type: e.environmentType, sign_in: e.authMethod,
                active: e.id === active?.id, you_may_run_here: this.mayRun(e),
                // (names only: a header's value can be a key)
                headers: Object.keys(e.headers ?? {}), max_threads: e.parallelProcessing?.enabled ? e.parallelProcessing.maxConcurrency : 1,
                ...(this.ports.sentBy?.(e) ? { sent_by: this.ports.sentBy(e) } : {})
            })),
            training_ground: { base_url: this.ports.trainingGround, sign_in: 'dbmn' },
            // (an id only where the name isn't enough; the user's own words on what it is for: the start here, whole in get_endpoint)
            endpoints: endpoints.map(e => ({
                ...((named.get(e.name.toLowerCase()) ?? 0) > 1 ? { id: e.id } : {}), name: e.name, method: e.method, path: e.path, system: systemName(e.systemId),
                ...(e.description?.trim() ? { description: noteOf(e.description) } : {}), ...(e.tags?.length ? { tags: e.tags } : {})
            })),
            lookup_tables: lookups, queries: this.ports.queries().map(q => q.name),
            recent_runs: recent.map(r => ({ run: r.id, endpoint: r.endpointName, environment: r.environment, kind: r.executionType === 'batch' ? 'batch' : 'single', status: r.status, at: new Date(time(r)).toISOString() }))
        };
    }

    private async getEndpoint(args: AssistantArgs) {
        const endpoint = await this.endpoint(need(args, 'endpoint'));
        const views = await this.ports.views.load(endpoint.id) as { success?: { views?: SavedView[] } } | null;
        return {
            // (a header's value can be a key: on the user's own endpoints its name only)
            text: shareText(await this.isTrainingSystem(endpoint.systemId) ? endpoint : withoutHeaderValues(endpoint)),
            variables: extractBatchTemplateVariables(endpoint).map(v => v.name),
            views: (views?.success?.views ?? []).map(v => ({ name: v.name, rows: inAnswer(v.rowBasis), columns: (v.columns ?? []).map(c => inAnswer(c.id)) }))
        };
    }

    // ── Setting up ────────────────────────────────────────────────────────────────────────────

    private async saveEnvironment(args: AssistantArgs) {
        const name = need(args, 'name');
        const baseUrl = tidyUrl(need(args, 'base_url'));
        const training = baseUrl === this.ports.trainingGround;
        const signIn = word(args, 'sign_in') ?? 'none';
        // (the user's DBMN session is only ever for the Training Ground)
        if (signIn === 'dbmn' && !training) refuse(`sign_in dbmn is only for the Training Ground, ${this.ports.trainingGround}.`);
        if (!/^https:\/\/[^\s@]+$/i.test(baseUrl) && !training) refuse('base_url must be a whole https address, with no user name in it.');
        const threads = [16, 8, 4, 2, 1].find(n => n <= whole(args, 'max_threads', 1, 1, 16)) ?? 1;
        const parallelProcessing = { enabled: threads > 1, maxConcurrency: threads } as EnvironmentConfig['parallelProcessing'];

        const there = (await this.ports.environments.getAllEnvironments()).find(e => e.name.toLowerCase() === name.toLowerCase());
        if (there) {
            if (!training || !this.mayRun(there)) refuse(`There is an environment called ${there.name} already (${there.baseUrl}). Use it, or choose another name: only the user can change it.`);
            await this.ports.environments.updateEnvironment(there.id, { parallelProcessing });
            return { environment: there.name, was_there: true, you_may_run_here: true };
        }
        const system = await this.system(training ? 'dbmn' : need(args, 'system'));
        const configuration = systemConfiguration(await this.ports.systems.getSystem(system.id) as never);
        const made = await this.ports.environments.addEnvironment({
            name, baseUrl, systemId: system.id, parallelProcessing,
            environmentType: (word(args, 'type') ?? (training ? 'training' : 'development')) as EnvironmentConfig['environmentType'],
            authMethod: (training ? 'dbmn' : signIn === 'token' ? 'jwt' : signIn === 'oauth' ? 'oauth' : 'none') as EnvironmentConfig['authMethod'],
            headers: defaultHeadersFor(configuration), ...(defaultVariablesFor(configuration) ?? {})
        });
        // (the active environment is the user's own choice: an assistant names one for each run)
        return { environment: made.name, you_may_run_here: this.mayRun(made), ...(training ? {} : { note: 'The user checks it, signs in and runs on it.' }) };
    }

    private async saveEndpoint(args: AssistantArgs) {
        const shared = parseSharedEndpointText(need(args, 'text')) ?? refuse('That isn\'t an endpoint. Start with "// Name: …", "// Method: …" and "// Path: …", then a blank line and the JSON body.');
        const name = shared.name?.trim() || refuse('Give it a name: "// Name: …".');
        const method = (shared.method || 'GET').toUpperCase();
        const path = shared.path || refuse('Give it a path: "// Path: …".');
        const wanted = word(args, 'system');
        const systemId = (await this.system(wanted ?? 'dbmn')).id;   // (left out: the Training Ground's)
        const pairs = (list?: Array<{ key: string; value: string; enabled: boolean }>) => Object.fromEntries((list ?? []).map(p => [p.key, { value: p.value, enabled: p.enabled }]));
        const body = method === 'GET' ? '' : (shared.body ?? '');
        const config = {
            name, method, path, systemId, description: shared.description ?? '',
            headers: pairs(shared.headers), queryParams: pairs(shared.queryParams),
            body: body ? stripJsonCommentsSafe(body) : '', bodyWithComments: body
        } as unknown as Partial<APIEndpointConfig>;

        const oneBrace = oneBracePlaces({ ...config, body } as APIEndpointConfig);
        if (oneBrace.length) refuse(`Not saved: ${oneBracesInWords(oneBrace)}`);
        const mistakes = templateMistakes(endpointTemplateText(config));
        if (mistakes.length) refuse(`Not saved: ${mistakesInWords(mistakes)}`);
        if (config.body) {
            // (a number's or a yes/no's {{variable}} may stand without quotes: checked with each one a value)
            try { JSON.parse(String(config.body).replace(/"[^"]*\{\{[^{}]*\}\}[^"]*"|\{\{[^{}]*\}\}/g, '"x"')); } catch (error) { refuse(`Not saved: the body isn't JSON. ${error instanceof Error ? error.message : ''}`); }
        }

        const named = (await this.ports.endpoints.getAllEndpoints()).filter(e => e.name.toLowerCase() === name.toLowerCase());
        const there = named.find(e => e.systemId === systemId) ?? named[0];
        if (there && (there.systemId !== systemId || !(await this.isTrainingSystem(systemId)))) {
            refuse(`There is an endpoint called ${there.name} already. Choose another name: only the user can change it.`);
        }
        const saved = there ? await this.ports.endpoints.updateEndpoint(there.id, config) : await this.ports.endpoints.addEndpoint(config);
        return { endpoint: saved.name, replaced: !!there, variables: extractBatchTemplateVariables(saved).map(v => ({ name: v.name, type: v.dataType, in: v.bodyPath || v.sources.join(', ') })) };
    }

    private async saveView(args: AssistantArgs) {
        const endpoint = await this.endpoint(need(args, 'endpoint'));
        if (!(await this.isTrainingSystem(endpoint.systemId))) refuse('A View can be saved only on a Training Ground endpoint for now. The user saves the others.');
        const name = need(args, 'name');
        const rows = inRecord(need(args, 'rows'));
        const columns = (Array.isArray(args.columns) ? args.columns : []).map(String).filter(Boolean).map(inRecord);
        if (!columns.length) refuse('Give the columns.');
        const inRow = (id: string) => rows === 'root' || id === rows || id.startsWith(`${rows}.`);
        const view: SavedView = { name, rowBasis: rows, columns: columns.map(id => ({ id, source: inRow(id) ? 'current' : 'ancestor' })) };
        const all = (await this.ports.views.load(endpoint.id) ?? {}) as Record<string, { activeView?: string; views?: SavedView[] } | undefined>;
        const success = all.success ?? {};
        await this.ports.views.save(endpoint.id, {
            errors: { activeView: '', views: [] }, ...all,
            success: { ...success, activeView: name, views: [...(success.views ?? []).filter(v => v.name !== name), view] }
        });
        return { view: name, endpoint: endpoint.name, rows: inAnswer(rows), columns: columns.length };
    }

    // ── Running ───────────────────────────────────────────────────────────────────────────────

    private async runApi(args: AssistantArgs) {
        const environment = await this.environmentToRun(args);
        const endpoint = await this.endpoint(need(args, 'endpoint'), environment);
        const values = Object.fromEntries(Object.entries((args.values ?? {}) as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')]));
        await this.nothingOfTheUsers(endpoint);
        this.staysThere(endpoint, [values]);
        const problems = checkRows(extractBatchTemplateVariables(endpoint), [values], name => name);
        if (problems.total) refuse(`Nothing was sent. ${problems.first.map(p => `${p.column} — ${p.problem}`).join('; ')}`);
        const every = args.all_pages === true;
        const result = await this.ports.runs.runInBackground({
            endpointId: endpoint.id, environmentId: environment.id, values, sendConfirmed: true, startedBy: STARTED_BY,
            ...(every ? { threads: this.threads(args, environment) } : { firstPageOnly: true })
        });
        if (!result.executionId) refuse(result.ok ? 'It didn\'t start.' : result.error);
        const id = result.executionId as string;
        if (every) return { ...(result.ok ? {} : { problem: result.error }), ...(await this.report(id)) };
        const run = await this.ports.records.getExecution(id);
        return { run: id, status: run?.status, http_status: run?.httpStatus, ...(result.ok ? {} : { problem: run?.errorMessage || result.error }), answer: cut(answered(await this.ports.file(run!, 'response')), 4000) };
    }

    private async runBatch(args: AssistantArgs) {
        const environment = await this.environmentToRun(args);
        const saved = await this.endpoint(need(args, 'endpoint'), environment);
        const endpoint = runOf(saved, await this.ports.objects()).endpoint;
        await this.nothingOfTheUsers(endpoint);
        const source = await this.batchRows(args);
        const variables = extractBatchTemplateVariables(endpoint);
        if (!variables.length) refuse('This endpoint has no {{variables}}: use run_api.');

        // Which column fills each variable: as told, else the one of that name. Never a guess.
        const map = Object.fromEntries(Object.entries((args.map ?? {}) as Record<string, unknown>).map(([variable, column]) => [variable, source.named(String(column))]));
        const unknown = Object.entries(map).filter(([variable, column]) => !variables.some(v => v.name === variable) || !source.columns.includes(String(column)));
        if (unknown.length) refuse(`map names something that isn't there: ${unknown.map(([v, c]) => `${v} → ${c}`).join(', ')}. Variables: ${variables.map(v => v.name).join(', ')}. Columns: ${source.columns.join(', ')}.`);
        const columnOf = (name: string) => (map[name] !== undefined ? String(map[name])
            : source.columns.find(c => c === name) ?? source.columns.find(c => c.toLowerCase() === name.toLowerCase()));
        const mappings = variables.map(v => ({ variable: v.name, column: columnOf(v.name) ?? null }));
        const unmapped = variables.filter(v => !columnOf(v.name) && !TemplateRules.blankIsFine(rulesOf(v)));
        if (unmapped.length) refuse(`No column for ${unmapped.map(v => v.name).join(', ')}. Say which with map. Columns: ${source.columns.join(', ')}.`);

        for (const fix of (Array.isArray(args.fix) ? args.fix : []) as Array<{ row?: unknown; column?: unknown; value?: unknown }>) {
            const row = source.rows[Number(fix.row) - 1];
            if (!row || !source.columns.includes(String(fix.column))) refuse(`fix: there is no row ${fix.row} with a column ${fix.column}.`);
            row[String(fix.column)] = String(fix.value ?? '');
        }
        const problems = checkRows(variables, source.rows, name => columnOf(name));
        if (problems.total) return { sent: false, rows: source.rows.length, rows_to_fix: problems.total, first: problems.first, note: 'Nothing was sent. Correct the cells with fix, or the data itself.' };
        this.staysThere(endpoint, source.rows);

        // One request's rows must stand together: sorted by what a request is made for, as Run Batch sorts them
        const sortBy = new CSVSortingService().analyzeNestedArrayRequirements(String(endpoint.body ?? ''), mappings.filter(m => m.column).map(m => m.variable),
            Object.fromEntries(mappings.filter(m => m.column).map(m => [m.variable, m.column as string]))).sortColumns.map(c => columnOf(c) ?? c);
        const rows = sortBy.length ? [...source.rows].sort((a, b) => { for (const c of sortBy) { const d = (a[c] ?? '').localeCompare(b[c] ?? ''); if (d) return d; } return 0; }) : source.rows;

        const reps = whole(args, 'rows_per_request', 1, 1, 10_000);
        const plan = await planBatch({
            endpoint, baseUrl: environment.baseUrl, headers: source.columns, rows: rows.map(r => source.columns.map(c => r[c] ?? '')), mappings, reps,
            environmentVariables: environment.variables ?? {}, previewCount: 1,
            sequence: { endpointId: endpoint.id, peek: (id, at) => this.ports.endpoints.peekSequence(id, at) }
        } as Parameters<typeof planBatch>[0]);
        const threads = this.threads(args, environment);
        const planned = {
            environment: environment.name, rows: plan.totals.rows, requests: plan.totals.requests, threads,
            ...(plan.levels[0]?.keyedBy?.length ? { one_request_for_each: plan.levels[0].keyedBy } : {}),
            first_request: cut(JSON.stringify(plan.requests[0]?.body ?? { url: plan.requests[0]?.url }), 3000)
        };
        if (args.check_only === true) return { sent: false, ...planned };

        // (Rows per request is the endpoint's own setting, as when the user types it on Review)
        if (plan.arrayPath !== null && plan.reps.applies) {
            await this.ports.endpoints.updateEndpoint(saved.id, {
                dataLoadingConfig: { ...createDefaultDataLoadingConfig(), ...(saved.dataLoadingConfig ?? {}), repeatableArrays: [{ arrayPath: plan.arrayPath, maxRepetitions: reps, enabled: true }] }
            } as Partial<APIEndpointConfig>, true);
        }
        const id = await new Promise<string>((resolve, reject) => {
            this.ports.runs.executeBulkLoad({
                endpointId: saved.id, environmentId: environment.id, jsonData: rows, mappings, batchName: `AI - ${saved.name}`,
                parallelProcessing: { enabled: threads > 1, maxConcurrency: threads }, stopOnFirstError: args.stop_on_error === true,
                ...(source.chain ? { chainedFrom: source.chain } : {})
            }, { onStarted: resolve }).then(
                result => (result.success && result.batchId ? resolve(result.batchId) : reject(new AssistantRefusal(result.message || 'It didn\'t start.'))), reject);
        });
        return { sent: true, run: id, ...planned, note: 'Follow it with run_status.' };
    }

    private async runStatus(args: AssistantArgs) {
        const id = need(args, 'run');
        const until = Date.now() + whole(args, 'wait_seconds', 20, 0, 40) * 1000;
        for (;;) {
            const run = await this.run(id);
            const report = await this.report(id);
            const going = !ENDED.has(String(run.status).toLowerCase()) || (String(run.status).toLowerCase() !== 'paused' && report.still_to_go > 0 && report.running > 0);
            if (!going || Date.now() >= until) return report;
            await this.pause(700);
        }
    }

    private async runControl(args: AssistantArgs) {
        const run = await this.runOnTrainingGround(need(args, 'run'));
        const action = need(args, 'action');
        if (run.executionType !== 'batch') refuse('Only a batch can be paused, resumed or cancelled.');
        if (action === 'pause') await this.ports.control.pause(run.id!);
        else if (action === 'cancel') await this.ports.control.cancel(run.id!);
        else if (action === 'resume') void this.ports.control.resume(run.id!).catch(() => undefined);   // (goes on until the batch ends)
        else refuse('action is pause, resume or cancel.');
        await this.pause(1000);
        return this.report(run.id!);
    }

    private async reprocess(args: AssistantArgs) {
        const run = await this.runOnTrainingGround(need(args, 'run'));
        const how = need(args, 'how');
        if (run.executionType !== 'batch') refuse('Only a batch can be reprocessed.');
        if (how !== 'errors_only' && how !== 'split_arrays') refuse('how is errors_only or split_arrays.');
        try {
            await this.ports.control.reprocess(run.id!, how === 'split_arrays' ? 'SPLIT' : 'ERRORS');
        } catch (error) {
            refuse(error instanceof Error ? error.message : String(error));
        }
        await this.pause(1000);
        return this.report(run.id!);
    }

    // ── Reading ───────────────────────────────────────────────────────────────────────────────

    private async results(args: AssistantArgs) {
        const run = await this.runOnTrainingGround(need(args, 'run'));
        const tab = need(args, 'tab') as TabName;
        if (!['completed', 'error', 'input'].includes(tab)) refuse('tab is completed, error or input.');
        const table = await this.table(run, tab, args);
        const from = whole(args, 'offset', 0, 0, 10_000_000);
        const shown = table.rows.slice(from, from + whole(args, 'limit', 20, 1, MOST_ROWS));
        const columns = uniqueNames(table.columns).filter(c => c.id !== '__index');
        const format = word(args, 'format') ?? 'json';
        return {
            total: table.rows.length, from, shown: shown.length, columns: columns.map(c => c.name),
            rows: format === 'json' ? shown.map(r => Object.fromEntries(columns.map(c => [c.name, r[c.id]]))) : cut(asText(columns, shown, format === 'csv' ? ',' : '\t'))
        };
    }

    private async request(args: AssistantArgs) {
        const run = await this.runOnTrainingGround(need(args, 'run'));
        let one = run;
        if (run.executionType === 'batch') {
            const members = await this.ports.records.getBatchMemberExecutions(run.id!);
            const number = whole(args, 'number', 1, 1, 10_000_000);
            one = members[number - 1] ?? refuse(`This run has ${members.length} requests.`);
        }
        return {
            method: one.endpointMethod, path: one.endpointPath, status: one.status, http_status: one.httpStatus,
            ...(one.errorMessage ? { problem: one.errorMessage } : {}),
            sent: cut(sentBody(await this.ports.file(one, 'request')), 20_000), answer: cut(answered(await this.ports.file(one, 'response')), 20_000)
        };
    }

    // ── Puppy School ──────────────────────────────────────────────────────────────────────────

    private async puppySchool(args: AssistantArgs) {
        if (word(args, 'action') === 'progress') return this.ports.course.progress();
        const lesson = whole(args, 'lesson', 0, 0, 5);
        if (!lesson) refuse('lesson is 1 to 5.');
        let handed: unknown;
        if (lesson === 4 && word(args, 'run')) {
            const table = await this.table(await this.runOnTrainingGround(need(args, 'run')), 'completed', args);
            if (table.rows.length > MOST_ROWS) refuse(`Your report has ${table.rows.length} rows. Copy for Excel stops at ${MOST_ROWS}: narrow it with search.`);
            handed = await this.ports.course.hand('/course/verify/lesson_4', { paste: asText(uniqueNames(table.columns), table.rows, '\t') });
        }
        if (lesson === 5 && word(args, 'endpoint')) handed = await this.ports.course.hand('/course/review/lesson_5', { share_text: shareText(await this.endpoint(need(args, 'endpoint'))) });
        return { ...(handed ? { handed_in: handed } : {}), ...(await this.ports.course.check(`lesson_${lesson}`)) };
    }

    // ── What the above share ──────────────────────────────────────────────────────────────────

    private mayRun(environment: Pick<EnvironmentConfig, 'baseUrl' | 'authMethod'>): boolean {
        return environment.authMethod === 'dbmn' && tidyUrl(environment.baseUrl ?? '') === this.ports.trainingGround;
    }

    private async environmentToRun(args: AssistantArgs): Promise<EnvironmentConfig> {
        const name = word(args, 'environment');
        const all = await this.ports.environments.getAllEnvironments();
        const active = await this.ports.environments.getActiveEnvironment();
        const environment = (name ? all.find(e => e.name.toLowerCase() === name.toLowerCase() || e.id === name) : active && this.mayRun(active) ? active : all.find(e => this.mayRun(e)))
            ?? refuse(name ? `There is no environment called ${name}.` : 'There is no Training Ground environment here: make one with save_environment.');
        if (!this.mayRun(environment)) refuse(`${environment.name} isn't the Training Ground, so you can't run on it. Set the run up, and ask the user to run it in Dobermann.`);
        return environment;
    }

    /** What an assistant sends it can read back: so never an endpoint of the user's own Systems (its headers can hold keys), nor a lookup table's rows. */
    private async nothingOfTheUsers(endpoint: APIEndpointConfig): Promise<void> {
        if (!(await this.isTrainingSystem(endpoint.systemId))) refuse(`${endpoint.name} is on another System. Only an endpoint on the Training Ground's System can run there: the user runs the others.`);
        if (templateUsesLookups([endpointTemplateText(endpoint), endpoint.path, JSON.stringify(endpoint.headers ?? {}), JSON.stringify(endpoint.queryParams ?? {})].join('\n'))) {
            refuse(`${endpoint.name} reads a lookup table, and its rows stay with the user. The user can run it.`);
        }
    }

    /** The request can't climb out of the Training Ground's address (../), in the path as written or by a value put in it. */
    private staysThere(endpoint: Pick<APIEndpointConfig, 'path'>, rows: Array<Record<string, string>>): void {
        const climbs = (text: string) => /\.\.|\\|%2e|%5c/i.test(text);
        const path = String(endpoint.path ?? '');
        if (!path.startsWith('/') || path.startsWith('//') || climbs(path)) refuse('The endpoint\'s path must start with one / and stay under the Training Ground\'s address.');
        const inPath = Array.from(path.split('?')[0].matchAll(/\{\{([^{}|:]+)/g)).length > 0;
        if (inPath && rows.some(row => Object.values(row).some(value => climbs(String(value))))) refuse('A value put in the path can\'t hold .. or a backslash.');
    }

    private threads(args: AssistantArgs, environment: EnvironmentConfig): number {
        const most = environment.parallelProcessing?.enabled ? environment.parallelProcessing.maxConcurrency || 16 : 1;
        const asked = whole(args, 'threads', most, 1, 16);
        return [16, 8, 4, 2, 1].find(n => n <= asked && n <= most) ?? 1;
    }

    /** By id, or by name: of several with one name, the one on this environment's System (or the Training Ground's). */
    private async endpoint(nameOrId: string, environment?: EnvironmentConfig): Promise<APIEndpointConfig> {
        const all = await this.ports.endpoints.getAllEndpoints();
        const byId = all.find(e => e.id === nameOrId);
        if (byId) return byId;
        const named = all.filter(e => e.name.toLowerCase() === nameOrId.toLowerCase());
        if (named.length < 2) return named[0] ?? refuse(`There is no endpoint called ${nameOrId}. look lists them.`);
        const system = environment?.systemId ?? 'dbmn';
        const there = named.filter(e => e.systemId === system);
        return there.length === 1 ? there[0] : refuse(`There are ${named.length} endpoints called ${nameOrId}. Give the id of the one you mean: ${(there.length ? there : named).map(e => `${e.id} (${e.method} ${e.path})`).join(', ')}.`);
    }

    private async system(name: string): Promise<{ id: string; name: string }> {
        const all = await this.ports.systems.getAllSystems();
        return all.find(s => s.id === name || s.name.toLowerCase() === name.toLowerCase()) ?? this.ports.systems.addSystem({ name });
    }

    /** The Training Ground's own System: its endpoints are the assistant's to change. */
    private async isTrainingSystem(systemId: string | undefined): Promise<boolean> {
        return !!systemId && systemId === (await this.ports.systems.getAllSystems()).find(s => s.id === 'dbmn')?.id;
    }

    private async run(id: string): Promise<ExecutionMetadata> {
        return await this.ports.records.getExecution(id) ?? refuse('There is no run with that id. look lists the recent ones.');
    }

    private async runOnTrainingGround(id: string): Promise<ExecutionMetadata> {
        const run = await this.run(id);
        if (!(await this.isTrainingRun(run))) refuse('That run isn\'t the Training Ground\'s. Its rows, requests and answers stay with the user; run_status gives its counts.');
        return run;
    }

    private async isTrainingRun(run: ExecutionMetadata): Promise<boolean> {
        const all = await this.ports.environments.getAllEnvironments();
        // (a batch records its environment's id, a single run its name)
        const environment = all.find(e => e.id === run.environmentId) ?? all.find(e => e.name === (run.environmentId || run.environment));
        // (and as it was sent: an environment can be pointed elsewhere after a run)
        const sentTo = tidyUrl(run.baseUrl ?? environment?.baseUrl ?? '');
        return !!environment && this.mayRun(environment) && sentTo === this.ports.trainingGround;
    }

    /** Counts and codes, nothing from the data: any run's. */
    private async report(id: string) {
        const run = await this.run(id);
        if (run.executionType !== 'batch') {
            // (why it failed can quote the API: only the Training Ground's)
            const problem = run.errorMessage && await this.isTrainingRun(run) ? { problem: run.errorMessage } : {};
            return { run: id, status: run.status, http_status: run.httpStatus, ...problem, still_to_go: 0, running: 0 };
        }
        const report = (await buildSafeRunReport(this.ports.records, id))!;
        const waiting = report.counts.pending ?? 0;
        const running = (report.counts.running ?? 0) + (report.counts.executing ?? 0);
        const split = report.counts.split ?? 0;
        const finished = Object.entries(report.counts).filter(([status]) => !['pending', 'running', 'executing', 'split'].includes(status)).reduce((n, [, c]) => n + c, 0);
        const left = Math.max(waiting + running, report.planned - finished - split);
        const spent = report.startedAt && !report.completedAt ? Date.now() - new Date(report.startedAt).getTime() : undefined;
        return {
            run: id, status: report.status, requests: report.planned - split, completed: report.counts.completed ?? 0, failed: report.counts.error ?? 0,
            still_to_go: left, running, ...(split ? { split } : {}), ...(report.failures.length ? { failures: report.failures } : {}),
            ...(spent && finished && left ? { minutes_left: Math.ceil(spent / finished * left / 60_000) } : {}),
            ...(report.runTimeMs ? { seconds: Math.round(report.runTimeMs / 1000) } : {})
        };
    }

    private async view(run: ExecutionMetadata, name: string): Promise<SavedView> {
        const views = run.endpointId ? await this.ports.views.load(run.endpointId) as { success?: { views?: SavedView[] } } | null : null;
        const all = views?.success?.views ?? [];
        return all.find(v => v.name.toLowerCase() === name.toLowerCase()) ?? refuse(`This endpoint has no View called ${name}.${all.length ? ` It has: ${all.map(v => v.name).join(', ')}.` : ' Make one with save_view.'}`);
    }

    /** With no View asked for: the first answer's list of records a row each, every value a column (its own Views are the user's). */
    private async viewFrom(run: ExecutionMetadata, tab: 'completed' | 'error'): Promise<SavedView | undefined> {
        const files = run.executionType === 'batch' ? await this.ports.records.getBatchMemberFiles(run.id!) : [run];
        const first = files.find(f => f.responseFile && (String(f.status).toLowerCase() === 'completed' ? 'completed' : f.status === 'split' ? 'split' : 'error') === tab);
        const stored = first ? answered(await this.ports.file({ ...first, batchId: run.id } as ExecutionMetadata, 'response')) : '';
        if (!stored) return undefined;
        const body = JSON.parse(stored) as unknown;
        const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
        const list = Array.isArray(body) ? '' : isRecord(body) ? Object.keys(body).find(key => { const v = body[key]; return Array.isArray(v) && isRecord(v[0]); }) : undefined;
        const sample = list === undefined ? body : list === '' ? (body as unknown[])[0] : ((body as Record<string, unknown[]>)[list])[0];
        if (!isRecord(sample)) return undefined;
        const basis = list === undefined ? 'root' : list ? `data.${list}` : 'data';
        const columns: string[] = [];
        const walk = (value: Record<string, unknown>, at: string) => Object.entries(value).forEach(([key, v]) => {
            if (isRecord(v)) walk(v, `${at}.${key}`);
            else if (columns.length < 60) columns.push(`${at}.${key}`);
        });
        walk(sample, basis === 'root' ? 'data' : basis);
        return { name: 'All', rowBasis: basis, columns: columns.map(id => ({ id, source: 'current' })) };
    }

    private async table(run: ExecutionMetadata, tab: TabName, args: AssistantArgs): Promise<TabRows> {
        const name = word(args, 'view');
        const view = name && tab === 'completed' ? await this.view(run, name) : tab === 'input' ? undefined : await this.viewFrom(run, tab);
        return await this.ports.rows(run.id!, { tab: tab === 'completed' ? 'success' : tab === 'error' ? 'errors' : 'input', view, searchTerm: word(args, 'search') }) ?? { columns: [], rows: [] };
    }

    private async batchRows(args: AssistantArgs): Promise<{ columns: string[]; rows: Array<Record<string, string>>; named(column: string): string; chain?: { sourceExecutionId: string; viewName?: string; rowCount: number } }> {
        const from = word(args, 'from_run');
        if (from) {
            const run = await this.runOnTrainingGround(from);
            const table = await this.table(run, 'completed', args);
            const columns = uniqueNames(table.columns);
            if (!table.rows.length) refuse('That run has no rows like that: check view and search with results.');
            const rows = table.rows.map(r => Object.fromEntries(columns.map(c => [c.name, cell(r[c.id])])));
            // (a View's column goes by its heading, or by its path as the View was given it)
            const named = (column: string) => {
                if (columns.some(c => c.name === column)) return column;
                const at = columns.filter(c => c.id === column || c.id.endsWith(`.${column}`));
                return at.length === 1 ? at[0].name : column;
            };
            return { columns: columns.map(c => c.name), rows, named, chain: { sourceExecutionId: from, viewName: word(args, 'view'), rowCount: rows.length } };
        }
        const url = word(args, 'url');
        const text = typeof args.csv === 'string' && args.csv.trim() ? args.csv : url ? await this.csvAt(url) : refuse('Give the rows: csv, url or from_run.');
        const parsed = parseCSVContent(text.replace(/^\uFEFF/, ''));
        const columns = parsed.headers.map(h => h.trim());
        if (new Set(columns).size !== columns.length) refuse('Two columns have the same name.');
        const uneven = parsed.rows.findIndex(r => r.length !== columns.length);
        if (uneven >= 0) refuse(`Row ${uneven + 1} has ${parsed.rows[uneven].length} cells and there are ${columns.length} columns.`);
        if (!parsed.rows.length) refuse('There are no rows under the headings.');
        return { columns, named: column => column, rows: parsed.rows.map(r => Object.fromEntries(columns.map((c, i) => [c, r[i] ?? '']))) };
    }

    private csvAt(url: string): Promise<string> {
        // (one place, by its whole address: a call can't have the user's app fetch from anywhere else)
        if (!/^https:\/\/dbmn\.io\/[\w./-]+\.csv$/.test(url) || url.includes('..')) refuse('url must be a .csv on https://dbmn.io.');
        return this.ports.fetchCsv(url);
    }

    private pause(ms: number): Promise<void> {
        return this.ports.wait ? this.ports.wait(ms) : new Promise(resolve => setTimeout(resolve, ms));
    }
}

interface SavedView { name: string; rowBasis: string; columns: Array<{ id: string; source: string }> }

const time = (run: ExecutionMetadata) => new Date((run.createdAt ?? 0) as string | number | Date).getTime();
const cell = (value: unknown): string => (value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value));
const rulesOf = (variable: BatchTemplateVariable) => extractModifiersFromFormat(variable.formatModifier, variable.dataType as DataType).modifiers;

/** Every cell against its variable's rules, as Run Batch's Validate: rows with something to fix, the first of them listed. */
export function checkRows(variables: BatchTemplateVariable[], rows: Array<Record<string, string>>, columnOf: (name: string) => string | undefined) {
    const asked = variables.map(v => ({ v, rules: rulesOf(v), column: columnOf(v.name) ?? v.name,
        type: (v.dataType === 'list' || v.dataType === 'lookup' ? 'string' : v.dataType === 'integer' || v.dataType === 'int' ? 'number' : v.dataType || 'string') as DataType }));
    const first: Array<{ row: number; column: string; value: string; problem: string }> = [];
    let total = 0;
    rows.forEach((row, at) => {
        const byVariable = Object.fromEntries(asked.map(a => [a.v.name, row[a.column] ?? '']));
        let bad = false;
        for (const { v, rules, column, type } of asked) {
            const value = byVariable[v.name];
            let problem: string | undefined;
            if (!value.trim() && !TemplateRules.blankIsFine(rules) && !rules.steps) problem = 'Required';
            else {
                const verdict = applyModifiers(value, type, rules, { row: byVariable, name: v.name }) as { success: boolean; error?: string };
                if (!verdict.success) problem = verdict.error || 'not valid';
            }
            if (!problem) continue;
            bad = true;
            if (first.length < PROBLEM_ROWS) first.push({ row: at + 1, column, value, problem });
        }
        if (bad) total++;
    });
    return { total, first };
}

/** A View keeps its paths from the stored answer, whose `data` is what the API sent; an assistant gives and gets them from what the API sent. */
const inRecord = (path: string) => (path === 'root' ? path : path ? `data.${path}` : 'data');
const inAnswer = (path: string) => path.replace(/^data(\.|$)/, '');

/** Each column under its heading; two that share one, under their whole paths. */
function uniqueNames(columns: TabRows['columns']): TabRows['columns'] {
    const count = new Map<string, number>();
    columns.forEach(c => count.set(c.name || c.id, (count.get(c.name || c.id) ?? 0) + 1));
    return columns.map(c => ({ id: c.id, name: (count.get(c.name || c.id) ?? 0) > 1 ? c.id : c.name || c.id }));
}

function asText(columns: TabRows['columns'], rows: TabRows['rows'], between: ',' | '\t'): string {
    const quoted = (text: string) => (between === ',' ? (/[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text) : text.replace(/[\t\r\n]+/g, ' '));
    return [columns.map(c => quoted(c.name)).join(between), ...rows.map(r => columns.map(c => quoted(cell(r[c.id]))).join(between))].join('\n');
}

/** The endpoint as Copy to Share writes it, and as save_endpoint reads it. */
export function shareText(endpoint: APIEndpointConfig): string {
    const pairs = (label: string, all: unknown) => Object.entries((all ?? {}) as Record<string, unknown>).map(([key, given]) => {
        const it = given && typeof given === 'object' && 'value' in given ? given as { value?: unknown; enabled?: boolean } : { value: given, enabled: true };
        return `// ${label}: ${key}: ${String(it.value ?? '')} [${it.enabled === false ? 'disabled' : 'enabled'}]`;
    });
    const body = endpoint.bodyWithComments || endpoint.body || '';
    return [`// Name: ${endpoint.name}`, `// Method: ${endpoint.method}`, `// Path: ${endpoint.path}`, ...(endpoint.description ? [`// Description: ${endpoint.description.replace(/\s+/g, ' ')}`] : []),
        ...pairs('Header', endpoint.headers), ...pairs('QueryParam', endpoint.queryParams), ...(body ? ['', body] : [])].join('\n');
}

function withoutHeaderValues(endpoint: APIEndpointConfig): APIEndpointConfig {
    const value = (given: unknown) => String(given && typeof given === 'object' && 'value' in given ? (given as { value?: unknown }).value ?? '' : given ?? '');
    const headers = Object.fromEntries(Object.entries((endpoint.headers ?? {}) as Record<string, unknown>).map(([k, v]) => [k, /^\{\{[^{}]*\}\}$/.test(value(v)) ? v : '(not shown)']));
    return { ...endpoint, headers } as APIEndpointConfig;
}

/** What the API answered, out of the stored answer (its body, never the headers it came with). */
function answered(stored: string | undefined): string {
    if (!stored) return '';
    try {
        const parsed = JSON.parse(stored) as { data?: unknown };
        return parsed && typeof parsed === 'object' && 'data' in parsed ? JSON.stringify(parsed.data) : '';
    } catch {
        return '';
    }
}

/** The body that was sent, out of the stored request (never its headers: they hold the sign-in). */
function sentBody(stored: string | undefined): string {
    if (!stored) return '';
    try {
        const parsed = JSON.parse(stored) as { body?: unknown; data?: unknown };
        const isEnvelope = parsed && typeof parsed === 'object' && ('headers' in parsed || 'url' in parsed);
        const body = isEnvelope ? parsed.body ?? parsed.data : parsed;
        return body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
    } catch {
        return '';
    }
}
