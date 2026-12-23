// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The lookup table screen's help map for help mode (shared/help-mode.js), dobermann#37: its
 * controls open Lookup tables on dbmn.io/docs/query/. A heading or a row is outlined once
 * (`first`); the menus a heading or a row opens (right-click) are the table's, and their items
 * open the same section.
 */
(function () {
    'use strict';
    if (!window.HelpMode) return;
    window.HelpMode.register([
        { selector: '#lookupTable .dbmn-saved-btn', help: 'query#lookup-edit' },
        { selector: '#lookupTable .search-input', help: 'query#lookup-edit' },
        { selector: '#lookupTable .dbmn-table-special', help: 'query#hidden-characters' },
        { selector: '#lookupTable thead th:not(.dbmn-row-gutter)', help: 'query#lookup-columns', first: true },
        { selector: '#lookupTable .dbmn-table-body tr', help: 'query#lookup-edit', first: true },
        { selector: '#lookupTable .dbmn-table-add-row', help: 'query#lookup-edit' },
        { selector: '#lookupImport', help: 'query#lookup-import' },
        { selector: '#lookupStatus', help: 'query#lookup-edit' },
        { selector: '#lookupGone', help: 'query#lookup' },
        // The table's menus: a heading's (its columns) and a row's
        { selector: '.dbmn-context-menu:has([data-action="rename"]) .dbmn-context-menu-item', help: 'query#lookup-columns' },
        { selector: '.dbmn-context-menu-item', help: 'query#lookup-edit' }
    ]);
}());
