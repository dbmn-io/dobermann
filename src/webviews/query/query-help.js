// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Query's help map for help mode (shared/help-mode.js), dobermann#36: which control documents
 * where, on dbmn.io/docs/query/. One list, as the Console's (console/modules/console-help.js).
 *
 * The rest is said where the piece is made: a menu item's `help` (shared/dbmn-context-menu.js),
 * a dialog's `help` (shared/dbmn-modal.js, its title), the search box's data-help. A control
 * that opens a menu opens it in help mode (aria-haspopup), so its items can be reached; a
 * disabled one opens its docs. A control repeated per view, column or row is outlined once
 * (`first`). The first match wins: the narrower selectors come first.
 */
(function () {
    'use strict';
    if (!window.HelpMode) return;
    window.HelpMode.register([
        // Top: the query's name, the views' slots, Add a view / Add a file
        { selector: '#queryName', help: 'query#saved' },
        { selector: '#queryViews .compare-result-btn', help: 'query#view-lines', first: true },
        { selector: '#queryAddBtn', help: 'query#views' },
        { selector: '#queryAddFileBtn', help: 'query#views' },

        // Views
        { selector: '#queryViewRows .query-count-btn', help: 'query#view-lines', first: true },
        { selector: '#queryViewRows .dbmn-lanes-gutter', help: 'query#view-lines', first: true },

        // Join (a compare's line first: its own section)
        { selector: '#queryJoins .query-compare .query-join-kind', help: 'query#compare' },
        { selector: '#queryJoins .query-join-kind', help: 'query#join' },   // (every join's: a query has few)
        { selector: '#queryJoins .dbmn-fx-btn', help: 'query#functions', first: true },
        { selector: '#queryJoins select', help: 'query#join', first: true },
        { selector: '#queryJoins .compare-tool-btn', help: 'query#join', first: true },
        { selector: '#queryJoins .query-count-btn', help: 'query#join', first: true },
        { selector: '#queryJoins .query-add-join', help: 'query#join' },

        // Columns
        { selector: '#queryCalcBtn', help: 'query#calculated' },
        { selector: '#queryColumns .query-rep-fx', help: 'query#functions', first: true },
        { selector: '#queryColumns .query-free-compare', help: 'query#compare', first: true },
        { selector: '#queryColumns .query-rep-name', help: 'query#columns', first: true },
        { selector: '#queryColumns .query-rep-add', help: 'query#columns', first: true },
        { selector: '#queryColumns .query-free-cell', help: 'query#columns', first: true },
        { selector: '#queryColumns .compare-tool-btn', help: 'query#columns', first: true },
        { selector: '#queryColumnsEmpty', help: 'query#columns' },

        // Results: the toolbar (the search box says its own: query#search-types)
        { selector: '#queryStatusTools .toggle-btn', help: 'query#toolbar' },
        { selector: '#queryTotals', help: 'query#toolbar' },
        { selector: '#querySpecial', help: 'query#hidden-characters' },
        { selector: '#queryClearFilters', help: 'query#filters' },
        { selector: '#queryDistinctLabel', help: 'query#toolbar' },
        { selector: '#querySaved .dbmn-saved-btn', help: 'query#saved-searches' },
        { selector: '#queryReads', help: 'query#search-types' },
        { selector: '#queryNotNumbers', help: 'query#number' },
        // Results: the table
        { selector: '#queryStatusMenu, #queryRelationMenu', help: 'query#filters' },
        { selector: '#queryTable thead .compare-head-btn', help: 'query#filters', first: true },
        { selector: '#queryTable thead .compare-status-head', help: 'query#status' },
        { selector: '#queryTable thead th', help: 'query#headings', first: true },
        { selector: '#queryTable tbody tr:not(.dbmn-table-spacer)', help: 'query#record', first: true },

        // Footer: Back and Next, Actions (its items say their own), the steps
        { selector: '#queryBackBtn, #queryNextBtn', help: 'query#start' },
        { selector: '#queryActionsBtn', help: 'query#export' },
        { selector: '#queryStepper .dbmn-step[data-step="1"]', help: 'query#views' },
        { selector: '#queryStepper .dbmn-step[data-step="2"]', help: 'query#join' },
        { selector: '#queryStepper .dbmn-step[data-step="3"]', help: 'query#columns' },
        { selector: '#queryStepper .dbmn-step[data-step="4"]', help: 'query#results' },
        { selector: '#queryStepper .dbmn-steps-summary', help: 'query#start' }
    ]);
}());
