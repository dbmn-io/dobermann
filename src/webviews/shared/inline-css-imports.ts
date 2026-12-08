// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * VS Code's embedded tabs can't fetch webview-resource URLs, so webview-base bakes each screen's stylesheets into
 * the HTML as <style> text. An `@import` in that text would then point at nothing (it is read against the tab's
 * page, not the file): issue #46, core.css's `@import url("buttons.css")` lost, so no button in a VS Code tab had a
 * fill or a border, in any theme. This puts each imported file's text where its `@import` was, relative to the
 * file importing it, imports within imports too.
 *
 * Left as they were: an import with a media list, one that leaves the files (a URL with a scheme, or //), and one
 * whose file can't be read. An import already being taken in (a loop) is dropped.
 */
import * as path from 'path';

/** A file's text, or undefined when it can't be read. */
export type CssSource = (file: string) => string | undefined;

const IMPORT = /@import\s+(?:url\(\s*)?["']([^"']+)["']\s*\)?\s*([^;]*);/g;

export function inlineCssImports(css: string, dir: string, read: CssSource, taking: Set<string> = new Set()): string {
    return css.replace(IMPORT, (match: string, href: string, media: string) => {
        if (media.trim() || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(href)) return match;
        const file = path.resolve(dir, href);
        if (taking.has(file)) return '';
        const text = read(file);
        if (text === undefined) return match;
        taking.add(file);
        const inner = inlineCssImports(text, path.dirname(file), read, taking);
        taking.delete(file);
        return inner;
    });
}
