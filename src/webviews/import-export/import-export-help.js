// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Import / Export's help map for help mode (shared/help-mode.js): which part documents where on
 * dbmn.io/docs/import-export/. The screen is drawn at runtime, so the parts are named here; the Import | Export
 * switch carries data-help in the page's markup.
 */
(function () {
    'use strict';
    if (!window.HelpMode) return;
    window.HelpMode.register([
        // Import: File
        { selector: '#ieDrop', help: 'import-export#import' },
        { selector: '#ieChoose', help: 'import-export#import' },
        // Import: Review. What a Postman collection brings (folders as tags, headers) is its own section
        { selector: '#ieTagInput', help: 'import-export#review' },
        { selector: '#ieSystem', help: 'import-export#review' },
        { selector: '#ieWork .ie-checks:has(#ieHeadersInfo)', help: 'import-export#importing-from-postman-collections' },
        { selector: '#ieReview', help: 'import-export#review' },
        { selector: '#ieReviewReports', help: 'import-export#review' },
        { selector: '#ieImport', help: 'import-export#review' },
        // Import: Done
        { selector: '#ieDone', help: 'import-export#import' },
        // Export
        { selector: '#ieExportKind', help: 'import-export#export' },
        { selector: '#ieCredentials', help: 'import-export#credentials' },
        { selector: '#ieExport', help: 'import-export#export' },
        { selector: '#ieExportGo', help: 'import-export#export' }
    ]);
})();
