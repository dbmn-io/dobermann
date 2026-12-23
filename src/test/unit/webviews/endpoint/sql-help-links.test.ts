// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { expect } from 'chai';
import { JSDOM } from 'jsdom';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Help mode on SQL endpoints (dobermann#75): every database field of the environment page, and the endpoint editor's
 * request controls while the method is SQL, open the SQL Endpoints page; back on an API method they open their own.
 * Loads the REAL environment.html, endpoint.html, dbmn-body-editor.js (the Request Body's toolbar) and endpoint-sql.js.
 */
const WEBVIEWS = path.resolve(__dirname, '../../../../../src/webviews');
/** The anchors on dbmn.io/docs/sql-endpoints (website/docs/sql-endpoints.md in dbmn-platform). */
const ANCHORS = ['beta', 'read-only', 'database-environment', 'sqlite', 'query', 'variables', 'results'];

function sqlAnchor(help: string | null): string | undefined {
    const m = /^sql-endpoints#(.+)$/.exec(help || '');
    return m ? m[1] : undefined;
}

describe('SQL endpoints: help mode links (#75)', () => {
    it('every database field of the environment page links to a section of the SQL page', () => {
        const html = fs.readFileSync(path.join(WEBVIEWS, 'environment/environment.html'), 'utf8');
        const doc = new JSDOM(html).window.document;
        const fields = doc.querySelectorAll('#envDatabaseFields input, #envDatabaseFields select');
        expect(fields.length).to.be.greaterThan(5);
        fields.forEach(f => {
            const label = doc.querySelector(`label[for="${f.id}"]`);
            expect(sqlAnchor(label && label.getAttribute('data-help')), f.id).to.be.oneOf(ANCHORS);
        });
        for (const id of ['envDbFileBrowse', 'envDbTestBtn']) {
            expect(sqlAnchor(doc.getElementById(id)!.getAttribute('data-help')), id).to.be.oneOf(ANCHORS);
        }
    });

    it('the endpoint editor links to the SQL page while the method is SQL, and to its own pages again after', () => {
        const html = fs.readFileSync(path.join(WEBVIEWS, 'endpoint/endpoint.html'), 'utf8');
        const dom = new JSDOM(html, { runScripts: 'outside-only' });
        // (the Request Body's toolbar is the shared body editor's, put in its placeholder as the script loads)
        dom.window.eval(fs.readFileSync(path.join(WEBVIEWS, 'shared/dbmn-body-editor.js'), 'utf8'));
        dom.window.eval(fs.readFileSync(path.join(WEBVIEWS, 'endpoint/modules/endpoint-sql.js'), 'utf8'));
        const doc = dom.window.document;
        const sql = (dom.window as unknown as { EndpointSql: { apply(): void } }).EndpointSql;
        const method = doc.getElementById('endpointMethod') as HTMLSelectElement;
        // (the Body tab's own link is HelpMode.register's, in endpoint-request.js: the tabs are drawn at run time)
        const controls = ['.ep-request', '#lineVariableBtn', '#formatJsonBtn', '#commentBtn'];
        const links = () => controls.map(s => doc.querySelector(s)!.getAttribute('data-help'));
        const api = links();
        expect(api.every(h => h && !h.startsWith('sql-endpoints'))).to.equal(true);

        method.value = 'SQL';
        sql.apply();
        links().forEach((h, i) => expect(sqlAnchor(h), controls[i]).to.be.oneOf(ANCHORS));

        method.value = 'POST';
        sql.apply();
        expect(links()).to.deep.equal(api);
    });
});
