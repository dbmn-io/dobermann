// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The transaction window's Encoded | Decoded: what is read as base64, and what is left alone —
 * src/webviews/shared/base64-view.js.
 */
import { expect } from 'chai';
import { encodeBase64Fields, utf8ToBase64 } from '../../../../utils/encoding';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { decoded } = require('../../../../webviews/shared/base64-view') as { decoded(text: unknown, indent?: number): string | null };

const read = (body: unknown): unknown => { const out = decoded(JSON.stringify(body)); return out === null ? null : JSON.parse(out); };

describe('Base64View: a body with base64 in it, readable', () => {
    it('a message as Run file sends it (data:BASE64) reads as what went in', () => {
        const order = { OrderId: 'PRE-172', Weight: 4.2, Note: 'Größe 42 ✓', Lines: [{ Item: 'A1' }] };
        const sent = encodeBase64Fields(JSON.stringify({ messages: [{ attributes: { Org: '840' }, 'data:BASE64': order }] })).encodedJson;
        expect(read(JSON.parse(sent))).to.deep.equal({ messages: [{ attributes: { Org: '840' }, data: order }] });
    });

    it('base64 inside what was decoded is decoded too', () => {
        expect(read({ data: utf8ToBase64(JSON.stringify({ inner: utf8ToBase64('{"ok":true}') })) })).to.deep.equal({ data: { inner: { ok: true } } });
    });

    it('text, XML, URL-safe and unpadded base64 are read', () => {
        expect(read({ doc: utf8ToBase64('<Order><Id>7</Id></Order>') })).to.deep.equal({ doc: '<Order><Id>7</Id></Order>' });
        const safe = utf8ToBase64('{"a":"???>>>~~~"}').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        expect(read({ data: safe })).to.deep.equal({ data: { a: '???>>>~~~' } });
    });

    it('a body that is base64 through and through', () => {
        expect(decoded(utf8ToBase64('{"ok":true}'))).to.equal('{\n  "ok": true\n}');
        expect(decoded(utf8ToBase64('Shipment confirmed'))).to.equal('Shipment confirmed');
    });

    it('one line for a line of JSON Lines', () => {
        expect(decoded(JSON.stringify({ data: utf8ToBase64('{"a":1}') }), 0)).to.equal('{"data":{"a":1}}');
    });

    it('ordinary values are left alone: nothing to offer', () => {
        for (const v of ['DO24122026000000000172', 'LEMR000860860202612291145', '00012345600081', 'ShipReqPostManifestDetails', 'Completed', 'EACH', 'true', '',
            '3f2504e04f8941d39a0c0305e82c3301', 'PPK_XNT_IN01_ShipReqPostManifestDetails', '2026-12-30T01:00:00Z']) {
            expect(read({ v }), v).to.equal(null);
        }
        expect(decoded('{"n":12345678,"b":true,"x":null}')).to.equal(null);
        expect(decoded('Not found')).to.equal(null);
        expect(decoded('')).to.equal(null);
        expect(decoded(undefined)).to.equal(null);
    });

    it('a file (its bytes are not text) and a sign-in token stay as they are', () => {
        expect(read({ png: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]).toString('base64') })).to.equal(null);
        expect(read({ token: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl' })).to.equal(null);
    });
});
