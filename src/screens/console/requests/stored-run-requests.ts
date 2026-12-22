// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A stored run's requests as Requests rows (#466). Light on purpose (James, 2026-11-20: "let's be
 * efficient with resources"): the run's records (only the columns a row needs) give every row's
 * figures and are kept until the run changes; a request's two files (what was sent, what came back)
 * are opened only for the rows on the page asked for, one at a time.
 *
 * A search that reaches the bodies or the response headers opens every request's files once. It
 * never holds the page (in the web and desktop apps this shares the page's thread): it works in
 * slices of a few milliseconds, a newer search stops it, and only the matching ids are kept until
 * the run changes. Measured on a generated run of 5,000 requests of 200 items: see the commit.
 * The columns that live only in the files (content type, sizes, response headers) don't sort: a sort
 * would open all of them on every change of a live run.
 */
import { readSqlRequest } from '../../../services/sql/sql-request-executor';
import * as searchMatcherScript from '../../../webviews/shared/search-matcher.js';
import { sharedScript } from '../../../utils/shared-script';
import { isEmptyRequestBody } from '../../../services/console/request-body';
import { requestVersions } from '../../../services/execution/request-versions';
import { canSplitBody } from '../../../services/transaction-preparation/helpers/split-array';
import { ruleOutcomeOf, type RuleOutcome } from '../../../services/response-rules/response-rules';
import {
    PREVIEW_READ_LIMIT, RESPONSE_COLUMNS, REQUEST_COLUMNS, RUN_COLUMNS, bodySummary, compareRows, headerKey, headerPairs, rowCount, urlWithQuery,
    type HeaderPair, type RequestColumn, type RequestColumnTree, type RequestDetail, type RequestPage, type RequestPageQuery,
    type RequestRecords, type RequestRow, type RequestSort, type RequestSource
} from './request-rows';

interface SearchPlan {
    terms: { columns: string[]; test(value: unknown): boolean }[];
    rowMatches(hit: (term: number) => boolean): boolean;
}
const { parseSearchExpression, planSearch } = sharedScript<{ parseSearchExpression(text: string): unknown; planSearch(parsed: unknown, columns: unknown[]): SearchPlan }>(searchMatcherScript, 'SearchMatcher');

/** A request's record: what a row is made from (storage's BatchMemberRequestRow, or a whole record). */
export interface RequestRecord {
    id: string;
    status: string;
    httpStatus?: number;
    httpStatusText?: string;
    runTime?: number;
    startedAt?: Date | string;
    rowStart?: number;
    rows?: string;
    endpointMethod?: string;
    endpointPath?: string;
    requestHeaders?: Record<string, string>;
    requestQueryParams?: Record<string, string>;
    errorMessage?: string;
    reprocessCount?: number;
    logPath?: string;
    requestFile?: string;
    responseFile?: string;
    /** #62: the response rule that flagged it (the lean query reads it; a whole record has its testResults) */
    rule?: RuleOutcome;
    testResults?: unknown;
}

/** What the source reads: the run's requests (in the order they were made) and their files. */
export interface StoredRunPorts {
    requests(): Promise<RequestRecord[]>;
    files: {
        exists(path: string): boolean;
        read(path: string): string;
        /**
         * These files, before they are read, where the host reads them from somewhere slow (the web app on the
         * workspace folder: a batch's requests are only listed as its Console opens, 2026-12-07). Unset: all there.
         */
        load?(paths: string[]): Promise<void>;
    };
    /** How many requests have each status, counted by the store (cheap: no records read). */
    countByStatus?: () => Promise<Record<string, number>>;
    /** Lets the page breathe between slices of a long search (a test can make it immediate). */
    yieldNow?: () => Promise<void>;
}

/** A request's two files, read. */
interface ReadFiles {
    requestBody: string | null;
    requestBytes: number | null;
    responseBody: string | null;
    responseBytes: number | null;
    responseHeaders: HeaderPair[];
}

/** How many requests' files a search over the files asks for at a time, where they are read from somewhere slow. */
const LOAD_AHEAD = 2000;

/** Columns whose values are only in the files. */
/** Byte lengths, in Node and the browser alike. */
const utf8 = new TextEncoder();
/** A request that has had its answer: its response is expected. */
const FINISHED = new Set(['completed', 'error', 'warning', 'failed']);
const FILE_COLUMNS = new Set(['request', 'response', 'contentType', 'responseHeaders', 'requestBytes', 'responseBytes']);
export const needsFiles = (id: string) => FILE_COLUMNS.has(id) || id.startsWith('response header: ');

/** The Requests tab's columns shown before the page says (the default View). */
const DEFAULT_COLUMNS: RequestColumn[] = [
    ...RUN_COLUMNS.filter(c => ['n', 'status', 'http', 'timeMs', 'sent', 'rowStart', 'reprocessCount'].includes(c.id)),
    { id: 'request', name: 'Request' }, { id: 'response', name: 'Response' },
    { id: 'requestHeaders', name: 'Request headers' }, { id: 'responseHeaders', name: 'Response headers' }
];

/**
 * What was sent, kept as text for the page's search when it is no longer than this (most are far shorter). A smooth
 * screen first, memory after (James, 2026-12-09: "we're going to hold a little bit more in memory … I'd rather that
 * and then we can optimize memory afterwards").
 */
export const REQUEST_TEXT_LIMIT = PREVIEW_READ_LIMIT;

/** Response header names kept for the tree: past this, a run with odd headers stops adding. */
const MAX_HEADER_NAMES = 500;
/** Responses read for the tree's header names before any page is. */
const TREE_SAMPLE = 20;
/** The longest a search works before letting the page breathe. */
const SLICE_MS = 12;

const breathe = () => new Promise<void>(resolve => setTimeout(resolve, 0));

export class StoredRunRequests implements RequestSource {
    private version = 0;
    /** The run's records, until it changes. */
    private records: { version: number; list: RequestRecord[] } | null = null;
    /** One search's answer over the files (the matching ids), until the run changes. */
    private kept: { key: string; version: number; ids: Set<string> } | null = null;
    /** The search working through the files now; a newer one stops it. */
    private scan: { key: string; token: number; done: Promise<Set<string> | null> } | null = null;
    private token = 0;
    private readonly responseHeaderNames = new Map<string, string>();

    constructor(private readonly ports: StoredRunPorts) {}

    /** The run changed (a request ran, was reprocessed): its records and file answers are read again. */
    changed(): void {
        this.version++;
        this.records = null;
    }

    /**
     * Whether the requests as last read include one in flight. Such a reading can be behind: a result is told before
     * its status is stored, and the last request of a run that doesn't end has no later word.
     */
    heldUnfinished(): boolean {
        return !!this.records && this.records.list.some(r => r.status === 'running');
    }

    /**
     * Reads the run's requests again and says whether a status differs from the last reading (then that reading is
     * the new one). For a request last read in flight whose end was never told.
     */
    async readAgainForChange(): Promise<boolean> {
        const held = this.records;
        if (!held) return false;
        const now = await this.ports.requests();
        if (this.records !== held) return false;   // read again meanwhile
        const was = new Map(held.list.map(r => [r.id, r.status]));
        const differs = now.length !== held.list.length || now.some(r => was.get(r.id) !== r.status);
        if (differs) this.changed();
        return differs;
    }

    /** How many requests have each status (the live `changed` message, the Status filter). */
    async counts(): Promise<{ total: number; counts: Record<string, number> }> {
        // (counted by the store while the records aren't held: a live run's tab counts stay cheap)
        if (!this.records && this.ports.countByStatus) {
            const counts = await this.ports.countByStatus();
            return { total: Object.values(counts).reduce((a, b) => a + b, 0), counts };
        }
        const requests = await this.list();
        const counts: Record<string, number> = {};
        for (const r of requests) { const s = shownStatus(r); counts[s] = (counts[s] || 0) + 1; }
        return { total: requests.length, counts };
    }

    async page(query: RequestPageQuery): Promise<RequestPage> {
        const requests = await this.list();
        // (the Status heading's filter: only the statuses ticked; `of` stays the run's whole size)
        const only = Array.isArray(query.statuses) ? new Set(query.statuses.map(String)) : null;
        const all = requests.map((r, i) => recordRow(r, i + 1));
        const rows = only ? all.filter(r => only.has(r.status)) : all;
        const byId = new Map(requests.map(r => [r.id, r]));
        const ordered = await this.order(rows, byId, query);
        if (!ordered) return { rows: [], total: 0, of: all.length };   // a newer search took over: this answer is not wanted
        const offset = Math.max(0, query.offset || 0);
        const limit = Math.max(0, query.limit || 0);
        const page = ordered.slice(offset, offset + limit);
        await this.loaded(page.map(row => byId.get(row.id)!));
        const shown = page.map(row => this.withFiles(row, byId.get(row.id)!));
        return { rows: shown, total: ordered.length, of: all.length };
    }

    /** What each request's record was when last sent to the page (allRecords): its place and its row as text. */
    private sent: { ids: string[]; rows: Map<string, string> } | null = null;
    /** What was sent, per request, read from its file once (allRecords). */
    private sentBodies = new Map<string, { key: string; request: RequestRow['request']; text: string | null }>();

    /**
     * Every request's record for a page that holds the run (James, 2026-12-09: Requests drawn from the run in memory,
     * as Completed is, not asked for 200 rows at a time). No response: the page has its own. `since`: only the records
     * that changed since the last answer (a live run), or all of them when the run's order is not the one sent.
     */
    async allRecords(since: boolean): Promise<RequestRecords> {
        const requests = await this.list();
        const rows = requests.map((r, i) => recordRow(r, i + 1));
        // (what was sent: its file read once per request, a few thousand at a time where files are read from somewhere slow)
        const unread = requests.filter(r => !this.sentBodyHeld(r));
        for (let at = 0; at < unread.length; at += LOAD_AHEAD) await this.loaded(unread.slice(at, at + LOAD_AHEAD));
        rows.forEach((row, i) => {
            const body = this.sentBody(requests[i]);
            row.request = body.request;
            row.requestText = body.text;
            // (its response file's name: a response the page loaded from storage is known by it, not by the request's
            //  id. response-data-extractor names those after their file; ones told live carry the id. James, 2026-12-09:
            //  the first requests of a run, finished before the Console's first load, showed no Response in Requests)
            row.responseName = requests[i].responseFile ? requests[i].responseFile!.split(/[\\/]/).pop() ?? null : null;
        });
        const counts: Record<string, number> = {};
        for (const row of rows) counts[row.status] = (counts[row.status] || 0) + 1;
        const was = this.sent;
        const texts = rows.map(row => JSON.stringify(row));
        // (the same requests in the same places, perhaps more after them: only what changed; else all of them)
        const inPlace = !!was && since && was.ids.length <= rows.length && was.ids.every((id, i) => rows[i].id === id);
        const changed = inPlace ? rows.filter((row, i) => was!.rows.get(row.id) !== texts[i]) : rows;
        this.sent = { ids: rows.map(row => row.id), rows: new Map(rows.map((row, i) => [row.id, texts[i]])) };
        return { rows: changed, full: !inPlace, total: rows.length, counts };
    }

    private sentBodyKey(r: RequestRecord): string {
        return `${r.reprocessCount ?? 0}|${r.requestFile ?? ''}`;
    }
    private sentBodyHeld(r: RequestRecord): boolean {
        const held = this.sentBodies.get(r.id);
        return !!held && held.key === this.sentBodyKey(r);
    }
    /** What a request sent, as a row shows it: kept once its file is there. */
    private sentBody(r: RequestRecord): { request: RequestRow['request']; text: string | null } {
        const key = this.sentBodyKey(r);
        const held = this.sentBodies.get(r.id);
        if (held && held.key === key) return held;
        const { files } = this.ports;
        let text: string | null = null;
        if (r.requestFile && files.exists(r.requestFile)) {
            try { text = files.read(r.requestFile); } catch { text = null; }
        }
        const body = text === null ? null : (isEmptyRequestBody(text) ? '' : text);
        const made = {
            key,
            request: bodySummary(isSqlRecord(r) ? sqlText(body) : body, body === null ? null : utf8.encode(body).length),
            text: body !== null && body.length <= REQUEST_TEXT_LIMIT ? body : null
        };
        if (body !== null) this.sentBodies.set(r.id, made);
        return made;
    }

    async columnTree(): Promise<RequestColumnTree> {
        const requests = await this.list();
        const requestNames = new Map<string, string>();
        for (const r of requests) {
            for (const name of Object.keys(r.requestHeaders || {})) {
                if (!requestNames.has(name.toLowerCase())) requestNames.set(name.toLowerCase(), name);
            }
        }
        // (the response headers' names: from the responses read so far, and the first few)
        await this.loaded(requests.slice(0, TREE_SAMPLE));
        for (const r of requests.slice(0, TREE_SAMPLE)) this.readFiles(r);
        return {
            run: RUN_COLUMNS, request: REQUEST_COLUMNS, response: RESPONSE_COLUMNS,
            requestHeaders: [...requestNames.values()],
            responseHeaders: [...this.responseHeaderNames.values()]
        };
    }

    async detail(id: string): Promise<RequestDetail | undefined> {
        const requests = await this.list();
        const at = requests.findIndex(x => x.id === id);
        if (at < 0) return undefined;
        const r = requests[at];
        await this.loaded([r]);
        const files = this.readFiles(r, true);
        // A finished request whose response isn't there yet (the web app writes a run's files a moment behind; a
        // single run's window asks as it ends): its record is read again next time, not kept as it was
        if (files.responseBody === null && FINISHED.has(String(r.status || ''))) this.records = null;
        const row = recordRow(r, at + 1);
        return {
            id, method: row.method, url: row.url, query: row.query,
            requestHeaders: row.requestHeaders, responseHeaders: files.responseHeaders,
            requestBody: files.requestBody, responseBody: files.responseBody,
            rows: row.rowStart !== null && row.rowEnd !== null ? [row.rowStart, row.rowEnd] : null,
            row,
            // (a version says how that send went: Completed; Fixed is the request's, shown on its row)
            ...(this.versionsOf(r, row.status === 'fixed' ? 'completed' : row.status)),
            splittable: canSplitBody(files.requestBody)
        };
    }

    private async list(): Promise<RequestRecord[]> {
        const version = this.version;
        if (this.records && this.records.version === version) return this.records.list;
        const list = await this.ports.requests();
        if (version === this.version) this.records = { version, list };
        return list;
    }

    /** The rows the search keeps, in the sort's order; null when a newer search stopped this one. */
    private async order(rows: RequestRow[], byId: Map<string, RequestRecord>, query: RequestPageQuery): Promise<RequestRow[] | null> {
        const search = (query.search || '').trim();
        const columns = query.columns && query.columns.length ? query.columns : DEFAULT_COLUMNS;
        // (the columns only the files hold don't sort: see the top)
        const sort: RequestSort | null = query.sort && !needsFiles(query.sort.id) ? query.sort : null;
        let plan: SearchPlan | null = null;
        // A column name still being typed ("@status", no operator yet) is not a search: it was read as a plain word and
        // every request's files were opened for it, on each pause in the typing (James, 2026-11-26: typing dragged)
        const typingAColumn = /^@[^=~!<>\s]*$/.test(search);
        if (search && !typingAColumn) plan = planSearch(parseSearchExpression(search), columns.map(c => ({ id: c.id, name: c.name, type: 'string', hidden: !!c.hidden })));
        let kept: RequestRow[];
        if (plan && plan.terms.some(t => t.columns.some(needsFiles))) {
            const key = JSON.stringify({ search, columns: columns.map(c => [c.id, !!c.hidden]) });
            const ids = await this.searchFiles(key, plan, rows, byId);
            if (!ids) return null;
            kept = rows.filter(r => ids.has(r.id));
        } else {
            kept = plan ? rows.filter(row => matches(plan!, row)) : rows.slice();
        }
        return kept.sort(compareRows(sort));
    }

    /** The ids of the requests a search over the files matches: kept per run version, worked out a slice at a time. */
    private async searchFiles(key: string, plan: SearchPlan, rows: RequestRow[], byId: Map<string, RequestRecord>): Promise<Set<string> | null> {
        const version = this.version;
        if (this.kept && this.kept.key === key && this.kept.version === version) return this.kept.ids;
        if (this.scan && this.scan.key === key) return this.scan.done;
        const token = ++this.token;
        const yieldNow = this.ports.yieldNow || breathe;
        const done = (async () => {
            const ids = new Set<string>();
            let sliceStart = Date.now();
            for (let at = 0; at < rows.length; at++) {
                const row = rows[at];
                if (token !== this.token) return null;
                // (where files are read from somewhere slow: a few thousand at a time, as the search reaches them)
                if (at % LOAD_AHEAD === 0) {
                    await this.loaded(rows.slice(at, at + LOAD_AHEAD).map(r => byId.get(r.id)!));
                    if (token !== this.token) return null;
                }
                const files = this.readFiles(byId.get(row.id)!, false, false);
                if (matches(plan, searchRow(row, files))) ids.add(row.id);
                if (Date.now() - sliceStart >= SLICE_MS) {
                    await yieldNow();
                    sliceStart = Date.now();
                }
            }
            if (token !== this.token) return null;
            this.kept = { key, version, ids };
            return ids;
        })();
        this.scan = { key, token, done };
        try {
            return await done;
        } finally {
            if (this.scan && this.scan.token === token) this.scan = null;
        }
    }

    /**
     * What a finished request's files gave a row (its two previews and its response headers), kept by request: a row
     * drawn again doesn't read its files again. Each was read and parsed whole on every page: with responses of 500
     * records, switching to the tab, scrolling and typing all dragged (James, 2026-11-26, 487 such requests). The
     * small summary is kept, never the bodies. A request sent again (its reprocess count) or changed is read again.
     */
    private summaries = new Map<string, { key: string; request: RequestRow['request']; response: RequestRow['response']; responseHeaders: HeaderPair[] }>();

    /** These requests' files, where the host reads them from somewhere slow (`files.load`). */
    private async loaded(records: RequestRecord[]): Promise<void> {
        const load = this.ports.files.load;
        if (!load) return;
        const paths = records.flatMap(r => [r.requestFile, r.responseFile]).filter((p): p is string => !!p);
        if (paths.length) await load(paths);
    }

    /** A row with what its files hold, for the page. */
    private withFiles(row: RequestRow, record: RequestRecord): RequestRow {
        const key = `${record.status}|${record.reprocessCount ?? 0}|${record.requestFile ?? ''}|${record.responseFile ?? ''}`;
        let held = this.summaries.get(record.id);
        if (!held || held.key !== key) {
            const files = this.readFiles(record);
            const contentType = files.responseHeaders.find(h => h.name.toLowerCase() === 'content-type')?.value ?? null;
            held = {
                key,
                request: bodySummary(isSqlRecord(record) ? sqlText(files.requestBody) : files.requestBody, files.requestBytes),
                response: bodySummary(files.responseBody, files.responseBytes, contentType),
                responseHeaders: files.responseHeaders
            };
            // (only once it has ended and its response is there: the web app writes a run's files a moment behind)
            if (FINISHED.has(String(record.status || '')) && files.responseBody !== null) this.summaries.set(record.id, held);
            else this.summaries.delete(record.id);
        }
        const full: RequestRow = { ...row, request: held.request, response: held.response, responseHeaders: held.responseHeaders };
        for (const h of held.responseHeaders) full[headerKey('response', h.name)] = h.value;
        return full;
    }

    /** A request sent more than once: each send, for the window's v1 … vN (request-versions.ts). */
    private versionsOf(r: RequestRecord, status: string): Pick<RequestDetail, 'versions'> {
        if (!r.reprocessCount) return {};
        const { files } = this.ports;
        const versions = requestVersions({ ...r, status }, {
            exists: p => files.exists(p),
            read: p => { try { return files.read(p); } catch { return undefined; } },
            write: () => undefined,
            remove: () => undefined
        });
        return {
            versions: versions.map(v => {
                const response = parseResponseFile(v.responseText, true);
                return {
                    version: v.version, current: v.current, status: v.status, http: v.http, edited: v.edited,
                    requestBody: v.requestBody === null ? null : (isEmptyRequestBody(v.requestBody) ? '' : v.requestBody),
                    responseBody: response.body, responseHeaders: response.headers,
                    requestHeaders: v.details ? headerPairs(v.details.headers) : null,
                    query: v.details ? { ...v.details.query } : null
                };
            })
        };
    }

    /** A request's files. `pretty`: the response body laid out (the transaction window); else compact. */
    private readFiles(record: RequestRecord, pretty = false, sizes = true): ReadFiles {
        const { files } = this.ports;
        const read = (path: string | undefined): { text: string | null; bytes: number | null } => {
            if (!path || !files.exists(path)) return { text: null, bytes: null };
            try {
                const text = files.read(path);
                // (TextEncoder, not Buffer: the web app has no Buffer, and its ReferenceError, caught here, made every
                //  body there read as missing: no response in the window, nothing in Request/Response, round 38c)
                // (a search has no use for the size: encoding each body to count its bytes was a cost per file)
                return { text, bytes: sizes ? utf8.encode(text).length : null };
            } catch {
                return { text: null, bytes: null };
            }
        };
        const request = read(record.requestFile);
        const response = read(record.responseFile);
        const parsed = parseResponseFile(response.text, pretty);
        for (const h of parsed.headers) {
            const lower = h.name.toLowerCase();
            if (!this.responseHeaderNames.has(lower) && this.responseHeaderNames.size < MAX_HEADER_NAMES) this.responseHeaderNames.set(lower, h.name);
        }
        return {
            requestBody: request.text === null ? null : (isEmptyRequestBody(request.text) ? '' : request.text),
            requestBytes: request.bytes,
            responseBody: parsed.body,
            responseBytes: response.bytes,
            responseHeaders: parsed.headers
        };
    }
}

/** A request's row from its record alone (no file opened). */
/**
 * A request's status as the Requests tab shows it: a Warning (#62, an error a response rule flagged so); Fixed, a request
 * sent again after it failed and now through (James, 2026-12-19: "see things fixed as a separate status… filterable").
 * Saved, both stay as they were (error, completed): the run's counts, its Completed tab and Reprocess read those.
 */
export function shownStatus(r: RequestRecord): string {
    const status = r.status || 'pending';
    const rule = r.rule || ruleOutcomeOf(r.testResults);
    if (status === 'error' && rule?.flag === 'warning') return 'warning';
    if (status === 'completed' && (r.reprocessCount ?? 0) > 0) return 'fixed';
    return status;
}

export function recordRow(r: RequestRecord, n: number): RequestRow {
    const query = { ...(r.requestQueryParams || {}) };
    const requestHeaders = headerPairs(r.requestHeaders);
    const sent = r.startedAt instanceof Date ? r.startedAt.toISOString() : (r.startedAt ? String(r.startedAt) : null);
    const rowStart = typeof r.rowStart === 'number' ? r.rowStart : null;
    // #62: an error a response rule flagged as a Warning is shown as a Warning
    const rule = r.rule || ruleOutcomeOf(r.testResults);
    const status = r.status || 'pending';
    const row: RequestRow = {
        id: r.id,
        n,
        status: shownStatus(r),
        // (dobermann#75: a query has no HTTP code; its run record's 200 only says it ran)
        http: typeof r.httpStatus === 'number' && !isSqlRecord(r) ? r.httpStatus : null,
        httpText: r.httpStatusText || null,
        timeMs: typeof r.runTime === 'number' ? r.runTime : null,
        sent,
        rowStart,
        rowEnd: rowStart === null ? null : rowStart + rowCount(r.rows) - 1,
        method: (r.endpointMethod || '').toUpperCase(),
        url: urlWithQuery(r.endpointPath || '', query),
        query,
        request: null,
        response: null,
        requestHeaders,
        responseHeaders: [],
        reason: r.errorMessage || null,
        rule: rule?.when ?? null,
        ruleOn: rule?.savedOn ?? null,
        reprocessCount: r.reprocessCount ?? 0,
        // (sent again after it failed, and now through: Fixed. James, 2026-12-19)
        ...(status === 'completed' && (r.reprocessCount ?? 0) > 0 ? { fixed: true } : {}),
        // (as the Logs window finds them: the record's log path, or the .log beside its request file; with only the
        // first, a batch's requests offered no Logs in the window opened from this tab. James, 2026-11-26)
        hasLogs: !!(r.logPath || r.requestFile)
    };
    for (const h of requestHeaders) row[headerKey('request', h.name)] = h.value;
    return row;
}

/**
 * A response file: { headers, data } as a request writes it (execution-file.service.ts); an older
 * single run's { _meta: { responseHeaders }, …data }; or plain text.
 */
/**
 * A JSON Lines response file (format.kind 'jsonl', its data the records) as its lines again: a record a line, the lines
 * that weren't JSON put back where they were (blank lines aren't kept, so a place can shift by those). Else null.
 */
export function jsonLinesOf(file: Record<string, unknown>): string | null {
    const format = file.format as { kind?: string; invalid?: Array<{ line: number; text: string }> } | undefined;
    if (!format || format.kind !== 'jsonl' || !Array.isArray(file.data)) return null;
    const lines = (file.data as unknown[]).map(record => JSON.stringify(record));
    (format.invalid || []).slice().sort((a, b) => a.line - b.line).forEach(bad => {
        lines.splice(Math.min(Math.max(0, bad.line - 1), lines.length), 0, String(bad.text ?? ''));
    });
    return lines.join('\n');
}

export function parseResponseFile(text: string | null, pretty = true): { body: string | null; headers: HeaderPair[] } {
    if (text === null) return { body: null, headers: [] };
    const out = (v: unknown) => (pretty ? JSON.stringify(v, null, 2) : JSON.stringify(v));
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { return { body: text, headers: [] }; }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const o = parsed as Record<string, unknown>;
        if ('data' in o && ('httpStatus' in o || 'headers' in o)) {
            // (a JSON Lines body is kept as its records and the lines that weren't JSON: given back as received,
            //  a record a line, the others where they were, as Raw's card did; the window reads it as JSON Lines)
            const lines = jsonLinesOf(o);
            if (lines !== null) return { body: lines, headers: headerPairs(o.headers as Record<string, unknown>) };
            return { body: o.data === undefined ? null : out(o.data), headers: headerPairs(o.headers as Record<string, unknown>) };
        }
        if (o._meta && typeof o._meta === 'object') {
            const { _meta, ...rest } = o;
            return { body: out(rest), headers: headerPairs((_meta as Record<string, unknown>).responseHeaders as Record<string, unknown>) };
        }
    }
    return { body: out(parsed), headers: [] };
}

/** A row as the search reads it, with its files' text (whole bodies, not previews). */
function searchRow(row: RequestRow, files: ReadFiles): RequestRow {
    const full: RequestRow = { ...row, responseHeaders: files.responseHeaders, __requestText: files.requestBody ?? '', __responseText: files.responseBody ?? '' };
    const contentType = files.responseHeaders.find(h => h.name.toLowerCase() === 'content-type')?.value ?? '';
    full.__contentType = contentType;
    for (const h of files.responseHeaders) full[headerKey('response', h.name)] = h.value;
    return full;
}

/** What a column of a row reads as, for the search. */
function searchValue(row: RequestRow, id: string): unknown {
    switch (id) {
        case 'request': return row.__requestText ?? row.request?.preview ?? '';
        case 'response': return row.__responseText ?? row.response?.preview ?? '';
        case 'contentType': return row.__contentType ?? row.response?.contentType ?? '';
        case 'requestHeaders': return row.requestHeaders.map(h => `${h.name}: ${h.value}`).join('\n');
        case 'responseHeaders': return row.responseHeaders.map(h => `${h.name}: ${h.value}`).join('\n');
        case 'rowStart': return row.rowStart === null ? '' : `${row.rowStart}–${row.rowEnd}`;
        default: return row[id] ?? '';
    }
}

function matches(plan: SearchPlan, row: RequestRow): boolean {
    return plan.rowMatches(i => plan.terms[i].columns.some(id => plan.terms[i].test(searchValue(row, id))));
}

/** dobermann#75: a query's run. */
function isSqlRecord(r: { endpointMethod?: string }): boolean {
    return String(r.endpointMethod || '').toUpperCase() === 'SQL';
}
/** A query's run keeps `{ sql, values }`: the row shows the query. */
function sqlText(body: string | null): string | null {
    return body === null ? null : readSqlRequest(body)?.sql ?? body;
}
