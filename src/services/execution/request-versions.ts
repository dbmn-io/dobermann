// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A request's versions: each time it is sent again (Reprocess, or its JSON edited and sent: James, 2026-12-19) the
 * request and response it had are kept beside it as `…_attemptN`, and the request file takes what is sent next. The
 * transaction window shows v1 … vN: what each sent and what came back. The current version is the request's own files.
 *
 *   attempt 1 = v1, the first send; the request's reprocessCount says how many are kept; the current one is
 *   v(reprocessCount + 1).
 *
 * A request kept before this (only its response was kept) shows that version's response, and no request.
 */
import {
    readRunFileIfExists, removeRunFile, runFileExists, writeRunFile
} from '../run-content/run-content-store';

/** The run files a version reads and writes (the run content store; a test gives its own). */
export interface VersionFiles {
    exists(path: string): boolean;
    read(path: string): string | undefined;
    write(path: string, content: string): void;
    remove(path: string): void;
}

const STORE: VersionFiles = {
    exists: runFileExists,
    read: readRunFileIfExists,
    write: writeRunFile,
    remove: removeRunFile
};

/** A request's files and how many earlier sends it keeps. */
export interface VersionedRequest {
    requestFile?: string;
    responseFile?: string;
    reprocessCount?: number;
    status?: string;
    httpStatus?: number;
}

/** One send of a request, as the transaction window shows it. */
export interface RequestVersion {
    /** 1, 2, … in the order sent */
    version: number;
    /** the request's own files, as it stands now */
    current: boolean;
    /** completed / error, from the response it had (the current one: the request's own status) */
    status: string;
    http: number | null;
    /** what was sent; null when it was not kept (a version kept before requests were) */
    requestBody: string | null;
    /** the response file's text as written (headers and data); null: none came back */
    responseText: string | null;
    /** its body differs from the version before it: someone edited it */
    edited: boolean;
}

/** `…/name.json` → `…/name_attempt2.json` (the response's naming since #151; the request follows it). */
export function attemptPath(file: string, attempt: number): string {
    const slash = Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\'));
    const dot = file.lastIndexOf('.');
    const ext = dot > slash ? file.slice(dot) : '';
    return `${ext ? file.slice(0, -ext.length) : file}_attempt${attempt}${ext}`;
}

/** The attempt the request's files are kept as when it is sent again: one past those already kept. */
export function nextAttempt(request: VersionedRequest): number {
    return (request.reprocessCount || 0) + 1;
}

/**
 * Keep the request's current send as an attempt, before it is sent again: the response moved aside (the next send
 * writes its own), the request copied (it is sent again from its own file). Returns the attempt number used.
 */
export function keepAttempt(request: VersionedRequest, files: VersionFiles = STORE): number {
    const attempt = nextAttempt(request);
    if (request.requestFile) {
        const text = files.read(request.requestFile);
        if (text !== undefined) files.write(attemptPath(request.requestFile, attempt), text);
    }
    if (request.responseFile && files.exists(request.responseFile)) {
        const text = files.read(request.responseFile);
        if (text !== undefined) {
            files.write(attemptPath(request.responseFile, attempt), text);
            files.remove(request.responseFile);
        }
    }
    return attempt;
}

/**
 * The JSON to send in place of what was sent, as it will be written: laid out like a request file. Throws, saying
 * where, when it is not JSON (a request file is JSON; an edit that isn't is never sent).
 */
export function editedRequestText(body: string): string {
    const text = String(body ?? '').trim();
    if (!text) throw new Error('The request is empty.');
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch (error) {
        throw new Error(`The request isn't valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
    return JSON.stringify(parsed, null, 2);
}

/** Write what is to be sent next into the request's file (after keepAttempt). */
export function writeEditedRequest(requestFile: string, body: string, files: VersionFiles = STORE): void {
    files.write(requestFile, editedRequestText(body));
}

/** The HTTP status a response file records, or null. */
function httpOf(responseText: string | null): number | null {
    if (!responseText) return null;
    try {
        const parsed = JSON.parse(responseText) as { httpStatus?: unknown };
        return typeof parsed.httpStatus === 'number' ? parsed.httpStatus : null;
    } catch {
        return null;
    }
}

/** Two request bodies the same, JSON compared as values (its layout aside). */
function sameBody(a: string | null, b: string | null): boolean {
    if (a === null || b === null) return true;   // not kept: nothing to say it changed
    try { return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b)); } catch { return a.trim() === b.trim(); }
}

/** Every send of the request, v1 first; one (the current) for a request never sent again. */
export function requestVersions(request: VersionedRequest, files: VersionFiles = STORE): RequestVersion[] {
    const kept = Math.max(0, request.reprocessCount || 0);
    const read = (path: string | undefined) => (path && files.exists(path) ? files.read(path) ?? null : null);
    const versions: RequestVersion[] = [];
    for (let attempt = 1; attempt <= kept; attempt++) {
        const responseText = request.responseFile ? read(attemptPath(request.responseFile, attempt)) : null;
        const http = httpOf(responseText);
        versions.push({
            version: attempt,
            current: false,
            status: http !== null && http >= 200 && http < 300 ? 'completed' : 'error',
            http,
            requestBody: request.requestFile ? read(attemptPath(request.requestFile, attempt)) : null,
            responseText,
            edited: false
        });
    }
    const responseText = read(request.responseFile);
    versions.push({
        version: kept + 1,
        current: true,
        status: request.status || 'pending',
        http: typeof request.httpStatus === 'number' ? request.httpStatus : httpOf(responseText),
        requestBody: read(request.requestFile),
        responseText,
        edited: false
    });
    for (let i = 1; i < versions.length; i++) versions[i].edited = !sameBody(versions[i - 1].requestBody, versions[i].requestBody);
    return versions;
}
