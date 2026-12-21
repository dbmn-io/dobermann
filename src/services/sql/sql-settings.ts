// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * SQL endpoints (dobermann#75): where a query runs. A System is an API System or a Database System, never both; a
 * Database System has an engine. Each of its environments is one database (Test, Prod), and the environment chosen in
 * the header is the one an SQL endpoint reads. The password is an environment secret: kept in the device's vault with
 * its other secrets, never shared, never exported unless the export asks for credentials (catalogue-safe-form.ts,
 * credential-redaction.ts).
 */
import type { SqlConnectionSettings, SqlEngine } from './sql-runner';

export type SystemKind = 'api' | 'database';

export const SQL_ENGINES: ReadonlyArray<{ value: SqlEngine; label: string; defaultPort: number }> = [
    { value: 'postgresql', label: 'PostgreSQL', defaultPort: 5432 }
];

/** An environment of a Database System: the database, and how to sign in to it. */
export interface EnvironmentDatabase {
    host: string;
    port: number;
    /** The database's name on the server. */
    name: string;
    user: string;
    /** Secret: in the vault, blanked in what is shared or exported. */
    password?: string;
    ssl: 'verify' | 'require' | 'off';
    /** Names are looked up in this schema, so queries can leave it out. */
    schema?: string;
}

/** The part of a System this needs. */
export interface SystemKindInfo {
    kind?: SystemKind;
    engine?: SqlEngine;
}

/** A System is a Database System only when it says so: every System made before SQL endpoints is an API System. */
export function isDatabaseSystem(system: SystemKindInfo | undefined): boolean {
    return system?.kind === 'database';
}

/**
 * What a query needs to reach the environment's database, or why it can't: the reason is said as the screen shows it.
 */
export function sqlConnectionFor(
    system: SystemKindInfo | undefined,
    environment: { name: string; database?: EnvironmentDatabase } | undefined
): { ok: true; settings: SqlConnectionSettings } | { ok: false; reason: string } {
    if (!environment) return { ok: false, reason: 'Choose a database environment in the header' };
    if (!isDatabaseSystem(system) || !system?.engine) return { ok: false, reason: `${environment.name} is not a database environment` };
    const db = environment.database;
    if (!db || !db.host || !db.name || !db.user) return { ok: false, reason: `${environment.name} needs its host, database and user` };
    if (!db.password) return { ok: false, reason: `${environment.name} needs its password` };
    return {
        ok: true,
        settings: {
            engine: system.engine,
            host: db.host,
            port: db.port || SQL_ENGINES.find(e => e.value === system.engine)!.defaultPort,
            database: db.name,
            user: db.user,
            password: db.password,
            ssl: db.ssl,
            ...(db.schema ? { schema: db.schema } : {})
        }
    };
}
