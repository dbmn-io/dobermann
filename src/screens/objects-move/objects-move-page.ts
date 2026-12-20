// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Move to objects' page (src/screens/objects-move, dobermann#74). Any host: `asset` maps a path under src/webviews
 * to a URL. Built as Import / Export is: a heading, a table of what there is to choose over the footer (what you
 * can do on the left, the steps on the right). Every piece is a design-system one; the script only passes what
 * the controller sends to them.
 */
import type { AssetUrl } from '../pages';
import { sharedStyleLinks } from '../pages';

export function buildObjectsMovePage(asset: AssetUrl): string {
    const script = (rel: string) => `<script src="${asset(rel)}"></script>`;
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Move to objects</title>
    ${sharedStyleLinks(asset, ['atomic', 'core', 'buttons', 'modals', 'tables', 'tabs', 'toast', 'console', 'search', 'data-transformer', 'column-drag', 'column-head', 'dbmn-footer', 'dbmn-table'])}
    <link rel="stylesheet" href="${asset('objects-move/objects-move.css')}">
</head>
<body class="editor-slide-in om-body">
    ${script('shared/button-contrast.js')}
    ${script('shared/dbmn-actions.js')}
    <div class="editor-window-controls">
        <button type="button" class="editor-window-btn icon" data-window-action="maximize" data-icon="maximize-2" title="Maximise" aria-label="Maximise"></button>
        <button type="button" class="editor-window-btn icon" data-window-action="close" data-icon="x" title="Close" aria-label="Close"></button>
    </div>

    <main class="om-page dbmn-band">
        <h1 class="om-heading" data-help="objects#move-to-objects"><span class="icon" data-icon="boxes"></span>Move endpoints to objects</h1>
        <p class="om-lead" id="omLead">Endpoints that send the same kind of document become one object, each different document one of its variants. Every endpoint moved sends exactly what it sends now.</p>
        <div class="om-undo" id="omUndo" hidden></div>
        <div class="om-work" id="omWork"></div>
    </main>

    <dbmn-footer class="om-footer">
        <dbmn-actions id="omActions"></dbmn-actions>
        <dbmn-steps id="omSteps" label="Steps"></dbmn-steps>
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
    ${script('shared/icons.js')}
    ${script('shared/dbmn-footer.js')}
    ${script('shared/dbmn-table.js')}
    ${script('shared/editor-window-controls.js')}
    ${script('objects-move/objects-move-page.js')}
</body>
</html>`;
}
