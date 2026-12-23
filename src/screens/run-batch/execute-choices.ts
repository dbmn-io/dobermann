// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * How a batch runs, from Settings › Execution (James, 2026-12-24: Execute runs at once, no window asking each time):
 * Stop on first error (on unless turned off) and Maximum threads (off: one request at a time; on: as many as the
 * environment allows). And what the confirmation window sends back when it did have to ask (production).
 */
import { threadChoices } from './execute-summary';

/** The part of the host's settings read here. */
export interface ExecuteSettingsReader {
    get<T>(section: string, key: string, defaultValue: T): T;
}

export interface ExecuteSettings {
    stopOnFirstError: boolean;
    threads: number;
}

export function executeSettings(settings: ExecuteSettingsReader | undefined, environment: Parameters<typeof threadChoices>[0] | undefined): ExecuteSettings {
    const read = (key: string, unset: boolean) => settings ? settings.get<boolean>('dbmn', key, unset) === true : unset;
    const allowed = environment ? threadChoices(environment) : [1];
    return {
        stopOnFirstError: read('execution.stopOnFirstError', true),
        threads: read('execution.maximumThreads', false) ? allowed[allowed.length - 1] : 1
    };
}

const MINUTES = [0, 15, 30, 60];

/** The production guard's yes: its Warning frequency (0, 15, 30 or 60 minutes). Undefined: no yes was given. */
export function productionYes(confirm: unknown): number | undefined {
    const production = confirm && typeof confirm === 'object' ? (confirm as { production?: unknown }).production : undefined;
    if (!production || typeof production !== 'object') return undefined;
    const minutes = Number((production as { minutes?: unknown }).minutes);
    return MINUTES.includes(minutes) ? minutes : 0;
}
