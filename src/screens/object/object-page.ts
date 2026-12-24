// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A business object's page (src/screens/object, dobermann#74). Any host: `asset` maps a path under src/webviews
 * to a URL. Laid out as the endpoint editor is: its details, then Body with the variant drop-down to its right
 * (James, 2026-12-20: a drop-down there, not a panel), the open variant's tags and its body; then the endpoints
 * that send it. The footer: Save, and whether what shows is kept.
 */
import type { AssetUrl } from '../pages';
import { ENDPOINT_FORMULA_SCRIPTS, ENDPOINT_FORMULA_STYLES, sharedStyleLinks } from '../pages';

export function buildObjectPage(asset: AssetUrl, config: { name: string }): string {
    const script = (rel: string) => `<script src="${asset(rel)}"></script>`;
    const title = String(config.name || 'Object').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] as string));
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${title}</title>
    ${sharedStyleLinks(asset, ['atomic', 'core', 'buttons', 'modals', 'tables', 'toast', 'dbmn-footer', 'dbmn-variants'])}
    ${ENDPOINT_FORMULA_STYLES.map(f => `<link rel="stylesheet" href="${asset(f)}">`).join('\n    ')}
    <link rel="stylesheet" href="${asset('object/object.css')}">
</head>
<body class="editor-slide-in object-body">
    ${script('shared/button-contrast.js')}
    ${script('shared/dbmn-actions.js')}
    <div class="editor-window-controls">
        <button type="button" class="editor-window-btn icon" data-window-action="maximize" data-icon="maximize-2" title="Maximise" aria-label="Maximise"></button>
        <button type="button" class="editor-window-btn icon" data-window-action="close" data-icon="x" title="Close" aria-label="Close"></button>
    </div>

    <main class="object-page">
        <h1 class="object-heading" data-help="objects#object-tab"><span class="icon" data-icon="package"></span><span id="objectHeading">${title}</span></h1>

        <!-- One line (James, 2026-12-22: "condense the object details… the body central"): name and System on the left,
             the description quiet on the right. -->
        <div class="object-details" data-help="objects#object-tab">
            <span class="object-label">Name</span>
            <span id="objectName" class="object-value object-name"></span>
            <span class="object-label">System</span>
            <button type="button" id="objectSystem" class="dbmn-variant-picker-btn object-system-btn" aria-haspopup="menu" data-help="objects#change-system"></button>
            <input type="text" id="objectDescription" class="object-description" placeholder="Description" aria-label="Description" />
        </div>

        <section id="bodySection" class="border border-radius-4 p-15 mb-20 object-body-section">
            <!-- Body, the variant and its tags on one line -->
            <div class="flex align-center gap-12 mb-10 object-body-head">
                <h2 class="m-0" data-help="objects#object-tab">Body</h2>
                <dbmn-variant-picker id="objectVariants" editable data-help="objects#variants"></dbmn-variant-picker>
                <dbmn-tags id="objectTags" class="object-tags" aria-label="This variant's tags" data-help="objects#variants"></dbmn-tags>
            </div>
            <!-- The Request Body editor itself (shared/dbmn-body-editor.js, James 2026-12-22: "it's gotta be what was in the
                 body"): its toolbar, suggestions, colouring, checks and full window. The plain box stands in until Monaco loads. -->
            <div class="object-body-editor mb-15"><div data-dbmn-body-editor></div></div>
            <textarea id="objectEditorText" class="object-editor-text" spellcheck="false" hidden></textarea>
            <p class="object-error" id="objectError" role="status" hidden></p>
        </section>

        <section class="border border-radius-4 p-15 mb-20">
            <h2 class="m-0 mb-10" data-help="objects#placing">Sent by</h2>
            <p class="color-description mb-10">An endpoint sends this object when its body places it: <code id="objectSlot"></code>, the whole body, or inside it (in a list, it repeats per row).</p>
            <div id="objectSentBy" class="object-sent-by"></div>
        </section>
        <p class="object-gone" id="objectGone" hidden>This object has been deleted.</p>
    </main>

    <dbmn-footer class="object-footer">
        <dbmn-actions>
            <button type="button" class="btn btn-secondary" data-click="copySlot" data-help="objects#placing">Copy placement</button>
            <button type="button" class="btn btn-secondary" id="objectShare" data-click="shareObject" data-help="objects#share">Share…</button>
            <button type="button" class="btn btn-secondary object-run-btn" id="objectRun" data-click="runObject" data-help="objects#run" title="Run this variant, by an endpoint that sends it (change it at Review: Send by)"><span class="icon" data-icon="play"></span><span>Run</span></button>
            <button type="button" class="btn btn-secondary object-run-btn" id="objectRunFile" data-click="runObjectFile" data-help="objects#run" title="Run this variant for every row of a file"><span class="icon" data-icon="folder-tree-play"></span><span>Run file</span></button>
            <button type="button" class="btn btn-primary" id="objectSave" data-click="saveObject" data-help="objects#object-tab" disabled>Save Object</button>
        </dbmn-actions>
        <dbmn-status id="objectStatus"></dbmn-status>
    </dbmn-footer>

    <script src="https://cdn.jsdelivr.net/npm/monaco-editor@0.45.0/min/vs/loader.js"></script>
    ${script('shared/monaco-loader-config.js')}
    ${script('shared/dbmn-body-editor.js')}
    ${script('shared/monaco-theme.js')}
    ${script('shared/help-mode.js')}
    ${script('shared/dbmn-modal.js')}
    ${script('shared/dbmn-context-menu.js')}
    ${script('shared/dbmn-toast.js')}
    ${script('shared/dbmn-clipboard.js')}
    ${script('shared/icons.js')}
    ${script('shared/dbmn-footer.js')}
    ${script('shared/tag-suggest.js')}
    ${script('shared/dbmn-tags.js')}
    ${script('shared/dbmn-variant-picker.js')}
    ${script('shared/editor-window-controls.js')}
    ${script('shared/json-comment-stripper.js')}
    ${script('shared/json-error-locate.js')}
    ${script('shared/jsonc-parser.js')}
    ${script('shared/line-block.js')}
    ${script('shared/template-rules.js')}
    ${ENDPOINT_FORMULA_SCRIPTS.filter(f => f !== 'shared/dbmn-context-menu.js').map(script).join('\n    ')}
    ${script('endpoint/modules/template-completions.js')}
    ${script('endpoint/modules/template-fx.js')}
    ${script('object/object-page.js')}
</body>
</html>`;
}
