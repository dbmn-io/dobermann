// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * "New System" in a DbmnModal: validate on submit (inline field errors), create, return it.
 * Core: the endpoint and environment editors and the Hub use it in both hosts. Moved from
 * services/ui/dbmn-prompts.ts promptForNewSystemName, which keeps only VS Code's native
 * fallback for callers with no webview.
 */
import { SystemConfig, validateShortIdentifier } from '../data-loading/system-schema';
import { SQL_ENGINES } from '../services/sql/sql-settings';
import type { SqlEngine } from '../services/sql/sql-runner';
import { ModalHost } from './modal.types';

/** Minimal shape of SystemManager this helper needs. */
export interface SystemManagerLike {
    getAllSystems(): Promise<Array<{ name: string }>>;
    addSystem(config: { name: string; kind?: 'api' | 'database'; engine?: SqlEngine }): Promise<SystemConfig>;
}

/**
 * dobermann#75: a System is an API or a database, never both: Type picks it, a database by its engine. `kind`: the type
 * it starts on (a database from an SQL endpoint's editor).
 */
export interface NewSystemOptions {
    kind?: 'api' | 'database';
    /** Its Type, already chosen (New environment asks it): 'api' or an engine. Not asked again. */
    type?: string;
}

/** Makes a System from a name and a Type ('api' or an engine). Throws, in words for the user, when either can't be. */
export async function createNamedSystem(systemManager: SystemManagerLike, name: string, type: string): Promise<SystemConfig> {
    // Read again each time, so one made meanwhile somewhere else can't have the same name
    const existingNames = new Set((await systemManager.getAllSystems()).map(s => s.name.toLowerCase()));
    const problem = validateShortIdentifier(name, { kind: 'System', existingNames });
    if (problem) throw new Error(problem);
    const engine = SQL_ENGINES.find(e => e.value === type);
    if (!engine && type !== 'api') throw new Error(`Unknown Type "${type}"`);
    return systemManager.addSystem(engine
        ? { name: name.trim().toLowerCase(), kind: 'database', engine: engine.value }
        : { name: name.trim().toLowerCase() });
}

/** @returns the created System, or `undefined` if the user cancelled. */
export async function promptNewSystemInModal(systemManager: SystemManagerLike, host: ModalHost, options: NewSystemOptions = {}): Promise<SystemConfig | undefined> {
    let created: SystemConfig | undefined;
    const result = await host.showModal({
        title: 'New System',
        body: 'Short lowercase name — letters and digits only (a–z 0–9), max 16 characters.',
        fields: [{
            id: 'name',
            type: 'text',
            label: 'System name',
            placeholder: 'e.g. WMS, ERP, Training Ground',
            autoFocus: true
        }, ...(options.type ? [] : [{
            id: 'type',
            type: 'choices' as const,
            label: 'Type',
            value: options.kind === 'database' ? SQL_ENGINES[0].value : 'api',
            options: [{ value: 'api', label: 'API' }, ...SQL_ENGINES.map(e => ({ value: e.value, label: e.label }))]
        }])],
        actions: [
            { id: 'cancel', label: 'Cancel', variant: 'secondary' },
            {
                id: 'create',
                label: 'Create',
                variant: 'primary',
                onSubmit: async (fields) => {
                    try {
                        created = await createNamedSystem(systemManager, fields.name || '', options.type ?? fields.type ?? 'api');
                    } catch (error) {
                        const e = (error instanceof Error ? error : new Error(String(error))) as Error & { fieldErrors?: Record<string, string> };
                        e.fieldErrors = { name: e.message };
                        throw e;
                    }
                }
            }
        ],
        dismissible: true,
        size: 'sm'
    });
    if (result.actionId !== 'create') return undefined;
    return created;
}
