// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { expect } from 'chai';
import * as fs from 'fs';
import * as path from 'path';
import { inlineCssImports } from '../../../webviews/shared/inline-css-imports';

// Issue #46: in VS Code a Hub tab's stylesheets are baked into its page as <style> text (its frame can't
// fetch webview resources). core.css's first line, @import url("buttons.css"), then pointed at nothing:
// no screen in a VS Code tab had buttons.css, so no button had a fill or a border, in any theme.
const SHARED = path.resolve(__dirname, '../../../../src/webviews/shared');
const read = (file: string) => { try { return fs.readFileSync(file, 'utf8'); } catch { return undefined; } };

describe('inlineCssImports: a baked-in stylesheet keeps what it imports', () => {
    it('core.css, baked in, carries buttons.css: the main action\'s fill and the other buttons\' tiles', () => {
        const core = path.join(SHARED, 'core.css');
        const css = inlineCssImports(fs.readFileSync(core, 'utf8'), path.dirname(core), read);
        expect(css).to.not.match(/@import\s+url/);
        expect(css).to.contain('body .btn-primary');
        expect(css).to.contain('--dbmn-tile:');
    });

    it('takes every form of @import, relative to the file importing it, and imports within imports', () => {
        const files: Record<string, string> = {
            '/a/b.css': '@import "c/d.css";\n.b{}',
            '/a/c/d.css': '.d{}',
            '/a/e.css': '.e{}'
        };
        const css = inlineCssImports('@import url("b.css");\n@import url(\'e.css\') ;\n.main{}', '/a', (f: string) => files[f]);
        expect(css).to.equal('.d{}\n.b{}\n.e{}\n.main{}');
    });

    it('leaves an import it can\'t find, or one that leaves the files (a URL), as it was; never loops', () => {
        const css = inlineCssImports('@import url("gone.css");\n@import url("https://x.test/y.css");\n.m{}', '/a', () => undefined);
        expect(css).to.equal('@import url("gone.css");\n@import url("https://x.test/y.css");\n.m{}');
        const loop = inlineCssImports('@import "a.css";', '/l', (f: string) => f === '/l/a.css' ? '@import "a.css";\n.a{}' : undefined);
        expect(loop).to.equal('\n.a{}');
    });
});
