// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A request's versions (James, 2026-12-19): each send kept as `…_attemptN` (request and response), an edit written in
 * the request's place, and v1 … vN read back for the transaction window.
 */
import { expect } from 'chai';
import {
    attemptPath, detailsPath, editedDetails, editedRequestText, templateIn, keepAttempt, requestVersions, writeEditedRequest, type VersionFiles
} from '../../../../services/execution/request-versions';
import { canSplitBody, splitArrayOf } from '../../../../services/transaction-preparation/helpers/split-array';

function memoryFiles(start: Record<string, string> = {}): VersionFiles & { all: Map<string, string> } {
    const all = new Map(Object.entries(start));
    return {
        all,
        exists: p => all.has(p),
        read: p => all.get(p),
        write: (p, c) => { all.set(p, c); },
        remove: p => { all.delete(p); }
    };
}

const REQ = '/run/ep-request-1.json';
const RES = '/run/ep-request-1-response.json';
const response = (httpStatus: number, data: unknown) => JSON.stringify({ httpStatus, headers: { 'content-type': 'application/json' }, data });

describe('request versions', () => {
    it('names an attempt beside its file, the extension kept', () => {
        expect(attemptPath('/a/b/x-response.json', 2)).to.equal('/a/b/x-response_attempt2.json');
        expect(attemptPath('/a/b.c/x.encoded.json', 1)).to.equal('/a/b.c/x.encoded_attempt1.json');
        expect(attemptPath('/a/b.c/noext', 3)).to.equal('/a/b.c/noext_attempt3');
    });

    it('keeps the first send as attempt 1: the request copied, the response moved aside', () => {
        const files = memoryFiles({ [REQ]: '{"a":1}', [RES]: response(400, { error: 'bad' }) });
        const attempt = keepAttempt({ requestFile: REQ, responseFile: RES, reprocessCount: 0 }, files);
        expect(attempt).to.equal(1);
        expect(files.all.get('/run/ep-request-1_attempt1.json')).to.equal('{"a":1}');
        expect(files.all.has(REQ), 'the request stays: it is sent again from it').to.equal(true);
        expect(files.all.has(RES), 'the next send writes its own response').to.equal(false);
        expect(JSON.parse(files.all.get('/run/ep-request-1-response_attempt1.json')!).httpStatus).to.equal(400);
    });

    it('numbers each later send one past those kept (never writing over attempt 1)', () => {
        const files = memoryFiles({ [REQ]: '{"a":2}', [RES]: response(500, {}), '/run/ep-request-1-response_attempt1.json': response(400, {}) });
        expect(keepAttempt({ requestFile: REQ, responseFile: RES, reprocessCount: 1 }, files)).to.equal(2);
        expect(JSON.parse(files.all.get('/run/ep-request-1-response_attempt1.json')!).httpStatus).to.equal(400);
        expect(JSON.parse(files.all.get('/run/ep-request-1-response_attempt2.json')!).httpStatus).to.equal(500);
    });

    it('a request with no response yet (it never got one) keeps just its request, and the Details it went with', () => {
        const files = memoryFiles({ [REQ]: '{"a":1}' });
        keepAttempt({ requestFile: REQ, responseFile: RES, reprocessCount: 0 }, files);
        expect([...files.all.keys()].sort()).to.deep.equal([REQ, '/run/ep-request-1_attempt1.details.json', '/run/ep-request-1_attempt1.json']);
    });

    it('an edit must be JSON, and is written laid out like a request file', () => {
        expect(() => editedRequestText('{"a":')).to.throw(/isn't valid JSON/);
        expect(() => editedRequestText('   ')).to.throw(/empty/);
        const files = memoryFiles({ [REQ]: '{"a":1}' });
        writeEditedRequest(REQ, '{"a":2,"b":[1]}', files);
        expect(files.all.get(REQ)).to.equal('{\n  "a": 2,\n  "b": [\n    1\n  ]\n}');
    });

    it('lists v1 … vN: what each sent and got back, which was edited, the current last', () => {
        const files = memoryFiles({
            '/run/ep-request-1_attempt1.json': '{"qty": 1}',
            '/run/ep-request-1-response_attempt1.json': response(400, { error: 'qty' }),
            '/run/ep-request-1_attempt2.json': '{\n  "qty": 1\n}',          // sent again as it was (only laid out)
            '/run/ep-request-1-response_attempt2.json': response(400, { error: 'qty' }),
            [REQ]: '{"qty": 5}',
            [RES]: response(201, { ok: true })
        });
        const versions = requestVersions({ requestFile: REQ, responseFile: RES, reprocessCount: 2, status: 'completed', httpStatus: 201 }, files);
        expect(versions.map(v => [v.version, v.current, v.status, v.http, v.edited])).to.deep.equal([
            [1, false, 'error', 400, false],
            [2, false, 'error', 400, false],
            [3, true, 'completed', 201, true]
        ]);
        expect(versions[0].requestBody).to.equal('{"qty": 1}');
        expect(JSON.parse(versions[2].responseText!).data).to.deep.equal({ ok: true });
    });

    it('one version for a request never sent again; a send kept before requests were shows no request', () => {
        const files = memoryFiles({ [REQ]: '{}', [RES]: response(200, {}), '/run/ep-request-1-response_attempt1.json': response(503, {}) });
        expect(requestVersions({ requestFile: REQ, responseFile: RES, reprocessCount: 0, status: 'completed' }, files)).to.have.length(1);
        const older = requestVersions({ requestFile: REQ, responseFile: RES, reprocessCount: 1, status: 'completed' }, files);
        expect(older[0].requestBody).to.equal(null);
        expect(older[0].http).to.equal(503);
        expect(older[1].edited, 'nothing to compare it with: not said to be edited').to.equal(false);
    });
});

describe('request versions: the Details (headers and query parameters) each went with', () => {
    it('keeps them beside the request, and v1 … vN show each; a changed header marks the version edited', () => {
        expect(detailsPath(REQ, 1)).to.equal('/run/ep-request-1_attempt1.details.json');
        const files = memoryFiles({ [REQ]: '{"a":1}', [RES]: response(401, { error: 'no' }) });
        keepAttempt({ requestFile: REQ, responseFile: RES, reprocessCount: 0, requestHeaders: { Accept: 'application/json' }, requestQueryParams: { org: 'vic' } }, files);
        files.write(RES, response(201, { ok: true }));
        const versions = requestVersions({ requestFile: REQ, responseFile: RES, reprocessCount: 1, status: 'completed', httpStatus: 201,
            requestHeaders: { Accept: 'application/json', 'X-Demo': 'v2' }, requestQueryParams: { org: 'vic' } }, files);
        expect(versions.map(v => v.details)).to.deep.equal([
            { headers: { Accept: 'application/json' }, query: { org: 'vic' } },
            { headers: { Accept: 'application/json', 'X-Demo': 'v2' }, query: { org: 'vic' } }
        ]);
        expect(versions.map(v => v.edited), 'the body the same, a header added: edited').to.deep.equal([false, true]);
    });

    it('a version kept before Details were has none, and is not called edited for it', () => {
        const files = memoryFiles({ [REQ]: '{"a":1}', '/run/ep-request-1_attempt1.json': '{"a":1}' });
        const versions = requestVersions({ requestFile: REQ, reprocessCount: 1, requestHeaders: { A: '1' } }, files);
        expect(versions[0].details).to.equal(null);
        expect(versions[1].edited).to.equal(false);
    });

    it('an edit is sent as typed: a template\'s {{ }} left in is found (the window warns), and still sent', () => {
        expect(templateIn('{"sku": "{{sku}}"}')).to.equal('{{sku}}');
        expect(templateIn('{"note": "a { b } c"}')).to.equal(null);
        expect(editedRequestText('{"sku": "{{row.sku}}"}')).to.contain('"{{row.sku}}"');
        expect(editedDetails({ headers: [{ name: 'org', value: '{{ENV:org}}' }] }).headers).to.deep.equal({ org: '{{ENV:org}}' });
    });

    it('edited Details: names trimmed, empty rows dropped; a bad or doubled name is said', () => {
        expect(editedDetails({ headers: [{ name: ' X-Demo ', value: 'v2' }, { name: '', value: ' ' }], query: [{ name: 'org', value: 'vic' }] }))
            .to.deep.equal({ headers: { 'X-Demo': 'v2' }, query: { org: 'vic' } });
        expect(() => editedDetails({ headers: [{ name: 'Bad Name', value: 'x' }] })).to.throw('"Bad Name" can\'t be a header name.');
        expect(() => editedDetails({ headers: [{ name: 'Accept', value: 'a' }, { name: 'accept', value: 'b' }] })).to.throw('given twice');
        expect(() => editedDetails({ query: [{ name: '', value: 'x' }] })).to.throw('has a value but no name');
    });
});

describe('split-array: which bodies Split can make a request of each record from', () => {
    it('a root array, or the records under a known key', () => {
        expect(splitArrayOf([1, 2])).to.deep.equal({ arrayData: [1, 2], wrapperKey: null });
        expect(splitArrayOf({ Data: [{ a: 1 }] })).to.deep.equal({ arrayData: [{ a: 1 }], wrapperKey: 'Data' });
        expect(splitArrayOf({ items: [] })!.wrapperKey).to.equal('items');
        expect(splitArrayOf({ other: [1, 2] })).to.equal(null);
        expect(splitArrayOf('text')).to.equal(null);
    });

    it('offers Split only for more than one record', () => {
        expect(canSplitBody('[{"a":1},{"a":2}]')).to.equal(true);
        expect(canSplitBody('{"Data":[{"a":1},{"a":2}]}')).to.equal(true);
        expect(canSplitBody('[{"a":1}]')).to.equal(false);
        expect(canSplitBody('{"a":1}')).to.equal(false);
        expect(canSplitBody('not json')).to.equal(false);
        expect(canSplitBody(null)).to.equal(false);
    });
});
