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
        // (keyed as path.resolve names them on this computer: 'D:\\a\\b.css' on Windows)
        const files: Record<string, string> = {
            [path.resolve('/a/b.css')]: '@import "c/d.css";\n.b{}',
            [path.resolve('/a/c/d.css')]: '.d{}',
            [path.resolve('/a/e.css')]: '.e{}'
        };
        const css = inlineCssImports('@import url("b.css");\n@import url(\'e.css\') ;\n.main{}', '/a', (f: string) => files[f]);
        expect(css).to.equal('.d{}\n.b{}\n.e{}\n.main{}');
    });

    it('leaves an import it can\'t find, or one that leaves the files (a URL), as it was; never loops', () => {
        const css = inlineCssImports('@import url("gone.css");\n@import url("https://x.test/y.css");\n.m{}', '/a', () => undefined);
        expect(css).to.equal('@import url("gone.css");\n@import url("https://x.test/y.css");\n.m{}');
        const loop = inlineCssImports('@import "a.css";', '/l', (f: string) => f === path.resolve('/l/a.css') ? '@import "a.css";\n.a{}' : undefined);
        expect(loop).to.equal('\n.a{}');
    });
});

// 2026-12-10: the fix above reached service-aware-base.ts only. webview-base.ts bakes in stylesheets for most screens
// (Run Batch, endpoints, environments, the Console…) and still read the file as it was, so 0.5.2's VS Code tabs had no
// button fill or border. Every place that bakes a stylesheet in reads it through inlineCssImports.
describe('every stylesheet baked into a page keeps what it imports', () => {
    const SRC = path.resolve(__dirname, '../../../../src');
    const files: string[] = [];
    const walk = (dir: string) => fs.readdirSync(dir, { withFileTypes: true }).forEach(d => {
        const full = path.join(dir, d.name);
        if (d.isDirectory()) { if (d.name !== 'test') walk(full); } else if (/\.ts$/.test(d.name)) files.push(full);
    });
    walk(SRC);

    it('a file that writes <style data-embedded-from> reads the CSS with inlineCssImports, never as it is', () => {
        const baking = files.filter(f => /<style data-embedded-from/.test(fs.readFileSync(f, 'utf8')));
        expect(baking.map(f => path.relative(SRC, f).replace(/\\/g, '/')).sort()).to.include.members(['base/service-aware-base.ts', 'webviews/shared/webview-base.ts']);
        const raw = baking.filter(f => {
            const text = fs.readFileSync(f, 'utf8');
            return !/inlineCssImports\(/.test(text) || /const css = fs\.readFileSync\(/.test(text);
        });
        expect(raw.map(f => path.relative(SRC, f)), 'baked in without its @imports').to.deep.equal([]);
    });
});
