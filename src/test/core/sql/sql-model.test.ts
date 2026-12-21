// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * SQL endpoints (dobermann#75), what is kept: an SQL endpoint has no path and its body is SQL; a System is an API or a
 * Database System; a database environment's password is a secret, never shared or exported without asking.
 */
import { expect } from 'chai';
import { validateAPIEndpointConfig } from '../../../data-loading/zod-schemas';
import { sanitizeEndpointConfig } from '../../../apiConfigManager';
import { sanitizeSystemConfig } from '../../../data-loading/system-schema';
import { environmentSecrets, environmentSecretValues, toCatalogueEnvironment, withEnvironmentSecrets } from '../../../services/catalogue/catalogue-safe-form';
import { redactEnvironmentForExport } from '../../../services/import-export/credential-redaction';
import { isDatabaseSystem, sqlConnectionFor } from '../../../services/sql/sql-settings';
import type { EnvironmentConfig } from '../../../environmentManager';

const endpoint = (over: Record<string, unknown>) => ({ id: 'e1', name: 'Stock below reorder point', path: '', method: 'SQL', headers: {}, queryParams: {}, ...over });

const dbEnvironment = (): EnvironmentConfig => ({
    id: 'db-test', name: 'Legacy WMS Test DB', isActive: true, createdAt: 1, systemId: 'lw',
    database: { host: '127.0.0.1', port: 54322, name: 'postgres', user: 'dbmn_reader', password: 'dbmn-reader-local', ssl: 'off', schema: 'legacy_wms' }
});

describe('SQL endpoints: what is kept', () => {
    it('an SQL endpoint has no path, and its body is SQL, not JSON', () => {
        expect(validateAPIEndpointConfig(endpoint({ body: 'SELECT * FROM stock WHERE sku LIKE {{SkuPrefix}}' })).success).to.equal(true);
        expect(validateAPIEndpointConfig(endpoint({})).success).to.equal(true);
    });

    it('saves as the endpoint store keeps it: the query in its variant is not checked as JSON either', () => {
        const kept = sanitizeEndpointConfig(endpoint({ body: '-- items\nSELECT sku FROM item' }) as never);
        expect(kept.flavours![0].body).to.equal('-- items\nSELECT sku FROM item');
        expect(validateAPIEndpointConfig(kept).success).to.equal(true);
        const post = endpoint({ method: 'POST', path: '/stock', body: '{}', flavours: [{ id: 'f1', name: 'Default', body: 'not json' }] });
        expect(validateAPIEndpointConfig(post).errors!.join()).to.match(/Flavour body must be valid JSON/);
    });

    it('every other method still needs a path starting with /, and a JSON body', () => {
        const noPath = validateAPIEndpointConfig(endpoint({ method: 'GET' }));
        expect(noPath.success).to.equal(false);
        expect(noPath.errors!.join()).to.match(/path is required/);
        expect(validateAPIEndpointConfig(endpoint({ method: 'GET', path: 'stock' })).errors!.join()).to.match(/must start with \//);
        expect(validateAPIEndpointConfig(endpoint({ method: 'POST', path: '/stock', body: 'SELECT 1' })).errors!.join()).to.match(/valid JSON/);
        expect(validateAPIEndpointConfig(endpoint({ method: 'POST', path: '/stock', body: '{ "a": 1 } // note' })).success).to.equal(true);
    });

    it('a System is an API System unless it is made a Database System, which keeps its engine', () => {
        expect(sanitizeSystemConfig({ name: 'warehouse' })).to.not.have.property('kind');
        expect(isDatabaseSystem(sanitizeSystemConfig({ name: 'warehouse' }))).to.equal(false);
        const db = sanitizeSystemConfig({ name: 'legacywms', kind: 'database', engine: 'postgresql' });
        expect(db).to.include({ kind: 'database', engine: 'postgresql' });
        expect(isDatabaseSystem(db)).to.equal(true);
        expect(sanitizeSystemConfig({ name: 'legacywms', kind: 'database' })).to.include({ engine: 'postgresql' });
    });

    it('the password stays on the device: blanked in the shared copy, kept with the secrets, put back from them', () => {
        const env = dbEnvironment();
        const shared = toCatalogueEnvironment(env) as unknown as EnvironmentConfig;
        expect(shared.database).to.deep.include({ host: '127.0.0.1', user: 'dbmn_reader' });
        expect(shared.database).to.not.have.property('password');
        const secrets = environmentSecrets(env);
        expect(secrets).to.deep.equal({ databasePassword: 'dbmn-reader-local' });
        expect(withEnvironmentSecrets(shared, secrets).database!.password).to.equal('dbmn-reader-local');
        expect(environmentSecretValues(env), 'masked in the log').to.include('dbmn-reader-local');
    });

    it('an export leaves the password out unless it asks for credentials, and says so', () => {
        const out = redactEnvironmentForExport(dbEnvironment(), false);
        expect(out.database).to.not.have.property('password');
        expect(out.credentialsRedacted).to.equal(true);
        expect(redactEnvironmentForExport(dbEnvironment(), true).database!.password).to.equal('dbmn-reader-local');
    });

    it('a query reaches the environment in the header only when it is a complete database environment', () => {
        const system = { kind: 'database' as const, engine: 'postgresql' as const };
        expect(sqlConnectionFor(system, dbEnvironment())).to.deep.equal({ ok: true, settings: {
            engine: 'postgresql', host: '127.0.0.1', port: 54322, database: 'postgres', user: 'dbmn_reader', password: 'dbmn-reader-local', ssl: 'off', schema: 'legacy_wms'
        } });
        expect(sqlConnectionFor({}, { name: 'SIT' })).to.deep.equal({ ok: false, reason: 'SIT is not a database environment' });
        expect(sqlConnectionFor(system, undefined).ok).to.equal(false);
        const noPassword = dbEnvironment(); delete noPassword.database!.password;
        expect(sqlConnectionFor(system, noPassword)).to.deep.equal({ ok: false, reason: 'Legacy WMS Test DB needs its password' });
    });
});
