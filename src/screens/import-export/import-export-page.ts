// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The Import / Export screen's page (dbmn-platform#482). Any host: `asset` maps a path under src/webviews to a URL.
 *
 * One screen, two jobs, switched at the top (a fixed set: <dbmn-choices>). Each is a table over what there is to
 * take (the file's rows, or what you have) above the footer: what you can do on the left, the steps on the right.
 * Everything in it is a design-system piece; the page's script (import-export-page.js) only passes what the
 * controller sends to them (import-export.screen.ts works out every row).
 */
import type { AssetUrl } from '../pages';
import { sharedStyleLinks } from '../pages';

export function buildImportExportPage(asset: AssetUrl, mode: 'import' | 'export' = 'import'): string {
    const script = (rel: string) => `<script src="${asset(rel)}"></script>`;
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Import / Export</title>
    ${sharedStyleLinks(asset, ['atomic', 'core', 'buttons', 'modals', 'tables', 'tabs', 'toast', 'console', 'search', 'data-transformer', 'compare', 'column-drag', 'column-head', 'query', 'dbmn-footer', 'dbmn-table'])}
    <link rel="stylesheet" href="${asset('import-export/import-export-page.css')}">
</head>
<body class="editor-slide-in ie-body" data-mode="${mode === 'export' ? 'export' : 'import'}">
    ${script('shared/button-contrast.js')}
    ${script('shared/dbmn-actions.js')}
    <div class="editor-window-controls">
        <button type="button" class="editor-window-btn icon" data-window-action="maximize" data-icon="maximize-2" title="Maximise" aria-label="Maximise"></button>
        <button type="button" class="editor-window-btn icon" data-window-action="close" data-icon="x" title="Close" aria-label="Close"></button>
    </div>

    <main class="ie-page dbmn-band">
        <div class="ie-top">
            <dbmn-choices id="ieMode" label="Import or export" data-help="import-export"></dbmn-choices>
        </div>
        <div class="ie-work" id="ieWork"></div>
        <input type="file" id="ieFile" class="ie-file-input" accept=".zip,.json,application/zip,application/json" hidden>
    </main>

    <dbmn-footer class="ie-footer">
        <dbmn-actions id="ieActions"></dbmn-actions>
        <dbmn-steps id="ieSteps" label="Steps"></dbmn-steps>
    </dbmn-footer>

    ${script('shared/search-words.js')}
    ${script('shared/search-matcher.js')}
    ${script('shared/value-formatter.js')}
    ${script('shared/cell-detail.js')}
    ${script('shared/virtual-window.js')}
    ${script('shared/column-drag.js')}
    ${script('shared/column-head.js')}
    ${script('shared/help-mode.js')}
    ${script('shared/dbmn-modal.js')}
    ${script('shared/dbmn-context-menu.js')}
    ${script('shared/dbmn-toast.js')}
    ${script('shared/dbmn-clipboard.js')}
    ${script('shared/icons.js')}
    ${script('shared/dbmn-choices.js')}
    ${script('shared/dbmn-footer.js')}
    ${script('shared/dbmn-table.js')}
    ${script('shared/editor-window-controls.js')}
    ${script('import-export/import-export-page.js')}
</body>
</html>`;
}
