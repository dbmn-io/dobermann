// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The web app's own pages hold no absolute URL in a src or href. The static build refuses one
 * (web/scripts/static-build.ts check: "absolute URL"), and that build is what a deploy runs: a link to dbmn.io
 * written into web/signin.html stopped the 2026-12-12 deploy after every lane had passed. A page's script sets such
 * a link from the backend (getBackend().siteUrl), so a dev page points at its own stack's site.
 * The same rule as the build's, read from the pages' source so it fails here, before a build.
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as path from 'path';

const webDir = path.join(__dirname, '..', '..', '..', '..', 'web');
const pages = fs.readdirSync(webDir).filter(f => f.endsWith('.html'));

describe("the web app's pages: no absolute URL in a src or href", () => {
    it('there are pages to read', () => {
        expect(pages).to.include('signin.html');
    });
    for (const page of pages) {
        it(page, () => {
            const html = fs.readFileSync(path.join(webDir, page), 'utf8');
            const absolute = [...html.matchAll(/\b(?:src|href)="([^"]+)"/g)].map(m => m[1]).filter(url => /^(?:https?:)?\/\//.test(url));
            expect(absolute, `${page}: set it from the page's script instead`).to.deep.equal([]);
        });
    }
});
