// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Which records a request's body holds, for Split (#74): a body that is an array, or an object whose `Data`
 * (or `data`, `items`, `records`, `transactions`) is one. One rule for the splitter and for the Console, which
 * offers Split on a request only when its body holds more than one record.
 */

const WRAPPERS = ['Data', 'data', 'items', 'records', 'transactions'];

/** The records a parsed body holds and the key that holds them (null: the body is the array); null when none. */
export function splitArrayOf(body: unknown): { arrayData: unknown[]; wrapperKey: string | null } | null {
    if (Array.isArray(body)) return { arrayData: body, wrapperKey: null };
    if (!body || typeof body !== 'object') return null;
    const record = body as Record<string, unknown>;
    for (const key of WRAPPERS) {
        if (Array.isArray(record[key])) return { arrayData: record[key] as unknown[], wrapperKey: key };
    }
    return null;
}

/** A request body's text holds more than one record, so Split can make a request of each. */
export function canSplitBody(text: string | null | undefined): boolean {
    if (!text) return false;
    try {
        const found = splitArrayOf(JSON.parse(text));
        return !!found && found.arrayData.length > 1;
    } catch {
        return false;
    }
}
