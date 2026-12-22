// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/** A key-value store as VS Code's globalState and the browser's device store behave: what was written is what is read. */
export function memoryStore(): { data: Record<string, unknown>; get<T>(key: string): T | undefined; update(key: string, value: unknown): Promise<void> } {
    const data: Record<string, unknown> = {};
    return {
        data,
        get: <T>(key: string) => (data[key] === undefined ? undefined : structuredClone(data[key]) as T),
        update: async (key: string, value: unknown) => { data[key] = structuredClone(value); }
    };
}
