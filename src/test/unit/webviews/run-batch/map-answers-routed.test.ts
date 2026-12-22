// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * dobermann#30: every answer the Run Batch host posts to Map (`map.*`, `template.*`) is routed by the page
 * (run-batch-page.js) to the CSV handler. One left out was never heard: Map's fx button waited on `map.templateChain`
 * and its builder never opened (the tester's web round, 2026-12-01).
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as path from 'path';

const SRC = path.resolve(__dirname, '../../../../../src');

describe('Run Batch: every Map answer the host posts reaches the page (dobermann#30)', () => {
    it('each map.* and template.* type the controller posts has a case in run-batch-page.js and in data-transformer.js', () => {
        const controller = fs.readFileSync(path.join(SRC, 'screens/run-batch/run-batch.controller.ts'), 'utf8');
        const page = fs.readFileSync(path.join(SRC, 'webviews/run-batch/run-batch-page.js'), 'utf8');
        const posted = new Set(Array.from(controller.matchAll(/session\.post\(\{\s*type:\s*'((?:map|template)\.[A-Za-z]+)'/g), m => m[1]));
        expect(posted.size).to.be.greaterThan(4);
        const missing = [...posted].filter(type => !page.includes(`case '${type}':`));
        expect(missing).to.deep.equal([]);
        // (#53: and again in data-transformer.js, which hands each to the question waiting on it: map.formulaGroups was
        //  routed by the page but not there, and a list's whole-file counts never came)
        const csv = fs.readFileSync(path.join(SRC, 'webviews/shared/data-transformer.js'), 'utf8');
        expect([...posted].filter(type => !csv.includes(`case '${type}':`))).to.deep.equal([]);
    });
});
