// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * SQL endpoints (dobermann#75): the endpoint editor's host for a query. Format and the check as it is typed come from
 * the host; the page is told which Systems are databases and whether the environment in the header is one; Run sends a
 * query straight to Run (no objects, no paging).
 */
import { expect } from 'chai';
import type { APIEndpointConfig } from '../../../apiConfigManager';
import type { EnvironmentConfig } from '../../../environmentManager';
import { EndpointEditorController } from '../../../screens/endpoint/endpoint-editor.controller';
import { EndpointEditorPorts } from '../../../screens/endpoint/endpoint-editor.ports';
import { ScreenSession } from '../../../screens/screen-session';

type Message = Record<string, unknown>;

const QUERY = { id: 'sql-low', name: 'Stock below reorder point', method: 'SQL', path: '', headers: {}, queryParams: {}, body: 'select sku from item where sku like {{Prefix}}', systemId: 'lw' } as unknown as APIEndpointConfig;
const DB_ENV = { id: 'db-test', name: 'Legacy WMS Test DB', systemId: 'lw', variables: { Site: 'DC01' }, isActive: true } as unknown as EnvironmentConfig;
const API_ENV = { id: 'tg', name: 'Training Ground', systemId: 'pg', isActive: true } as unknown as EnvironmentConfig;
const SYSTEMS = [{ id: 'lw', name: 'legacywms', kind: 'database', engine: 'postgresql' }, { id: 'pg', name: 'playground' }];

function editor(active: EnvironmentConfig) {
    const posted: Message[] = [];
    const ran: APIEndpointConfig[] = [];
    const session = new ScreenSession({ post: m => posted.push(m) }, { openExternal: () => undefined });
    const ports = {
        endpoints: { getEndpoint: async (id: string) => (id === QUERY.id ? QUERY : undefined), addEndpoint: async () => QUERY, updateEndpoint: async () => QUERY, deleteEndpoint: async () => true },
        environments: { getActiveEnvironment: async () => active, getEnvironmentToken: async () => undefined },
        systems: { getAllSystems: async () => SYSTEMS, getSystem: async (id: string) => SYSTEMS.find(s => s.id === id), addSystem: async () => { throw new Error('unused'); } },
        objects: { getAllObjects: async () => { throw new Error('a query has no objects'); } },
        confirmDestructive: async () => true,
        toast: { info: () => undefined, warn: () => undefined, error: (m: string) => { throw new Error(m); } },
        readClipboard: async () => '',
        runApi: async (ep: APIEndpointConfig) => { ran.push(ep); },
        openRunBatch: async () => undefined,
        openEnvironmentWithVariables: async () => undefined,
        saveFile: async (name: string) => name,
        host: { close: () => undefined, saved: () => undefined, saveFailed: () => undefined }
    } as unknown as EndpointEditorPorts;
    return { controller: new EndpointEditorController(session, ports, { itemId: QUERY.id }), posted, ran };
}

const last = (posted: Message[], type: string) => [...posted].reverse().find(m => m.type === type);

describe('SQL endpoints: the editor', () => {
    it('formats a query, and says why one it cannot read is not formatted', async () => {
        const { controller, posted } = editor(DB_ENV);
        await controller.handle({ type: 'formatSql', sql: 'select a, b from t where c = {{X}}' });
        expect(last(posted, 'sqlFormatted')).to.deep.equal({ type: 'sqlFormatted', sql: 'SELECT a,\n       b\nFROM   t\nWHERE  c = {{X}}' });
        await controller.handle({ type: 'formatSql', sql: "select 'open" });
        expect(last(posted, 'sqlFormatted')!.error).to.be.a('string');
    });

    it('checks a query as it is typed: what Run would refuse, on its line, answered to the same seq', async () => {
        const { controller, posted } = editor(DB_ENV);
        await controller.handle({ type: 'checkSql', sql: 'select 1\nfrom t', seq: 4 });
        expect(last(posted, 'sqlChecked')).to.deep.equal({ type: 'sqlChecked', seq: 4, ok: true });
        await controller.handle({ type: 'checkSql', sql: 'select 1\nfrom t\nwhere a = \'{{X}}\'', seq: 5 });
        expect(last(posted, 'sqlChecked')).to.include({ seq: 5, ok: false, line: 3 });
        await controller.handle({ type: 'checkSql', sql: 'delete from t', seq: 6 });
        expect(last(posted, 'sqlChecked')).to.include({ seq: 6, ok: false });
    });

    it('marks the database Systems, and says whether the environment in the header is a database', async () => {
        const db = editor(DB_ENV);
        await db.controller.handle({ type: 'ready' });
        await db.controller.handle({ type: 'getCurrentEnvironment' });
        expect((last(db.posted, 'systemsList')!.systems as Message[]).map(s => `${s.name}:${s.kind ?? 'api'}`)).to.deep.equal(['legacywms:database', 'playground:api']);
        expect((last(db.posted, 'currentEnvironmentData')!.environment as Message).database).to.equal(true);
        const api = editor(API_ENV);
        await api.controller.handle({ type: 'getCurrentEnvironment' });
        expect((last(api.posted, 'currentEnvironmentData')!.environment as Message).database).to.equal(false);
    });

    it('Run sends the saved query straight to Run: no objects or paging', async () => {
        const { controller, ran } = editor(DB_ENV);
        await controller.handle({ type: 'executeAPIInBackground', endpointId: QUERY.id });
        expect(ran).to.deep.equal([QUERY]);
    });
});
