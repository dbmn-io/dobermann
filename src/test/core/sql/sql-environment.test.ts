// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * SQL endpoints (dobermann#75): a Database System's environment. The New environment dialog asks no URL for one; the
 * editor saves its database (it was once dropped on save) and Test Connection says who it signed in as, and whether
 * that user could change data.
 */
import { expect } from 'chai';
import { EnvironmentManager } from '../../../environmentManager';
import { SystemManager } from '../../../systemManager';
import { memoryStoreContext } from '../../../platform/memory/memory-store-context';
import { EnvironmentEditorController } from '../../../screens/environment/environment-editor.controller';
import type { EnvironmentEditorPorts } from '../../../screens/environment/environment-editor.ports';
import { promptNewEnvironmentInModal, type NewEnvironmentDraft } from '../../../screens/new-environment-prompt';
import type { DbmnModalResult, DbmnModalSpec } from '../../../screens/modal.types';
import { ScreenSession } from '../../../screens/screen-session';
import type { SqlConnectionCheck, SqlConnectionSettings } from '../../../services/sql/sql-runner';

type Message = Record<string, unknown>;
const DATABASE = { host: '127.0.0.1', port: 54322, name: 'postgres', user: 'dbmn_reader', password: 'secret', ssl: 'off' as const, schema: 'legacy_wms' };

async function setUp() {
    const context = memoryStoreContext();
    const systems = new SystemManager(context);
    const environments = new EnvironmentManager(context as never);
    const db = await systems.addSystem({ name: 'legacywms', kind: 'database', engine: 'postgresql' });
    const api = await systems.addSystem({ name: 'playground' });
    return { systems, environments, db, api };
}

function editor(ports: Partial<EnvironmentEditorPorts>, itemId?: string, draft?: NewEnvironmentDraft) {
    const posted: Message[] = [];
    const session = new ScreenSession({ post: m => posted.push(m) }, { openExternal: () => undefined });
    const controller = new EnvironmentEditorController(session, {
        confirmDestructive: async () => true,
        toast: { info: () => undefined, error: m => { throw new Error(m); } },
        host: { close: () => undefined },
        ...ports
    } as EnvironmentEditorPorts, itemId, draft);
    return { controller, posted, last: (type: string) => [...posted].reverse().find(m => m.type === type) };
}

describe('SQL endpoints: a database environment', () => {
    it('New environment asks no URL for a Database System', async () => {
        const { systems, db } = await setUp();
        const host = {
            async showModal(spec: DbmnModalSpec): Promise<DbmnModalResult> {
                const fields = { system: db.id, baseUrl: '' };
                await spec.actions.find(a => a.id === 'continue')!.onSubmit!(fields);
                return { actionId: 'continue', fields };
            }
        };
        expect(await promptNewEnvironmentInModal(systems, host)).to.deep.equal({ systemId: db.id, baseUrl: '', name: '' });
    });

    it('a new System chosen there: Type asked once, a database needs no URL, and Base URL is shown for API Systems only', async () => {
        const { systems, db, api } = await setUp();
        const shown: DbmnModalSpec[] = [];
        const answers: Array<Record<string, string>> = [{ system: '__new__', type: 'postgresql', baseUrl: '' }, { name: 'erpdb' }];
        const host = {
            async showModal(spec: DbmnModalSpec): Promise<DbmnModalResult> {
                shown.push(spec);
                const fields = answers.shift()!;
                const action = spec.actions.find(a => a.onSubmit)!;
                await action.onSubmit!(fields);
                return { actionId: action.id, fields };
            }
        };
        const draft = await promptNewEnvironmentInModal(systems, host) as NewEnvironmentDraft;
        expect(draft.baseUrl).to.equal('');
        expect((await systems.getAllSystems()).find(s => s.id === draft.systemId)).to.include({ name: 'erpdb', kind: 'database', engine: 'postgresql' });
        expect(shown[1].fields!.map(f => f.id)).to.deep.equal(['name']);
        const url = shown[0].fields!.find(f => f.id === 'baseUrl')!;
        expect(url.showWhen).to.deep.equal([{ system: ['', api.id] }, { system: ['__new__'], type: ['api'] }]);
        expect(url.showWhen!.some(w => (w.system || []).includes(db.id))).to.equal(false);
    });

    it('saves its database and loads it again, and the page is told which Systems are databases', async () => {
        const { systems, environments, db } = await setUp();
        const { controller, last } = editor({ environments, systems });
        await controller.handle({ type: 'ready' });
        expect((last('systemsList')!.systems as Message[]).map(s => `${s.name}:${s.kind ?? 'api'}`)).to.deep.equal(['legacywms:database', 'playground:api']);
        await controller.handle({ type: 'saveEnvironment', environment: { id: '', name: 'Legacy WMS Test DB', systemId: db.id, authMethod: 'none', database: DATABASE } });
        const saved = last('environmentSaved')!.environment as { id: string };
        expect((await environments.getEnvironment(saved.id))!.database).to.deep.equal(DATABASE);
        const reopened = editor({ environments, systems }, saved.id);
        await reopened.controller.handle({ type: 'ready' });
        expect((reopened.last('environmentLoaded')!.environment as Message).database).to.deep.equal(DATABASE);
    });

    it('Test Connection says who it signed in as, and when that user could change data', async () => {
        const { systems, environments, db, api } = await setUp();
        const asked: SqlConnectionSettings[] = [];
        let canWrite = false;
        const checkDatabase = async (settings: SqlConnectionSettings): Promise<SqlConnectionCheck> => {
            asked.push(settings);
            return { user: settings.engine === 'postgresql' ? settings.user : '', serverVersion: '17', canWrite };
        };
        const { controller, last } = editor({ environments, systems, checkDatabase });
        await controller.handle({ type: 'testDatabase', systemId: db.id, database: DATABASE });
        expect(last('databaseTested')).to.deep.include({ ok: true, canWrite: false, message: 'Connected as dbmn_reader, read only.' });
        expect(asked[0]).to.include({ engine: 'postgresql', host: '127.0.0.1', port: 54322, database: 'postgres', schema: 'legacy_wms' });
        canWrite = true;
        await controller.handle({ type: 'testDatabase', systemId: db.id, database: DATABASE });
        expect(last('databaseTested')).to.deep.include({ ok: true, canWrite: true });
        await controller.handle({ type: 'testDatabase', systemId: db.id, database: { ...DATABASE, password: '' } });
        expect(last('databaseTested')).to.deep.include({ ok: false, message: 'This environment needs its password' });
        await controller.handle({ type: 'testDatabase', systemId: api.id, database: DATABASE });
        expect(last('databaseTested')!.ok).to.equal(false);
    });

    it('Browse… beside File: offered where a file dialog exists, and the chosen file comes back', async () => {
        const { systems, environments } = await setUp();
        const opened: Array<string | undefined> = [];
        let choice: string | undefined = '~/Dobermann-Workspace/.dbmn/executions.db';
        const { controller, last, posted } = editor({ environments, systems, pickDatabaseFile: async current => { opened.push(current); return choice; } });
        await controller.handle({ type: 'browseDatabaseFile', current: '  ~/old.db ' });
        expect(opened).to.deep.equal(['~/old.db']);
        expect(last('databaseFilePicked')).to.deep.include({ file: '~/Dobermann-Workspace/.dbmn/executions.db' });
        choice = undefined;
        const before = posted.length;
        await controller.handle({ type: 'browseDatabaseFile', current: '' });
        expect(opened[1]).to.equal(undefined);
        expect(posted.length, 'nothing chosen, nothing posted').to.equal(before);
    });
});
