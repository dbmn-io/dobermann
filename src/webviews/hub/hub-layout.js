// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Hub Layout maths (GitHub Issues #292, #349)
 *
 * The Hub is two columns, rail · tab content, with the list panel (L2) as a
 * drawer that slides over the tab content from the rail's edge. The tab
 * content never changes width when the drawer opens or closes.
 *
 * - `clampDrawerWidth` keeps a dragged drawer width usable and leaves a strip
 *   of tab content showing beside it (the scrim the user clicks to close).
 * - `drawerCloseDelay` decides whether a message the lists post to the host
 *   is a "commit" (it opens or focuses a tab) that should close the drawer.
 * - `sectionForTab` maps a tab to the rail item that owns it, for the rail
 *   highlight while the drawer is closed.
 *
 * Pure functions only — NO DOM, NO VS Code API — so it is unit-testable and
 * runs in both the webview (window.HubLayoutMath) and Node (module.exports).
 *
 * Used by:
 * - hub.js — applyLayout(), wireColResize(), the drawer
 * - hub-tabs.js — page tab id checks
 */

(function (root, factory) {
    const api = factory();
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    if (typeof window !== 'undefined') {
        window.HubLayoutMath = api;
    }
})(this, function () {
    'use strict';

    /** Narrowest usable drawer (endpoint rows: verb + name + path). */
    const MIN_DRAWER_W = 240;
    /** Tab content left showing beside the widest drawer. */
    const DRAWER_GUTTER_W = 48;
    /** The least tab content a pinned drawer leaves beside it; with less room it slides over the tab as before. */
    const MIN_DOCKED_CONTENT_W = 420;
    /** Default drawer width when nothing has been persisted. */
    const DEFAULT_DRAWER_W = 360;
    /** A catalogue single click opens a preview tab; the drawer waits this
     *  long before closing so the second click of a double-click (which keeps
     *  the tab) still lands on the row. */
    const PREVIEW_CLOSE_DELAY_MS = 300;

    /** Messages the lists post that open or focus a tab. */
    const COMMIT_TYPES = new Set([
        'openEndpointAsTab',
        'openEnvironmentAsTab',
        'openTransaction',
        'openBatchAsTab',
        'openCompare',
        'duplicateCompare',
        'newQuery',
        'newLookup',
        'openLookup',
        'importTable',
        'duplicateLookup',
        'openObjectAsTab',
        'newObject',
        'runEndpoint',
        'addEndpoint',
        'addEnvironment'
    ]);

    /** Tab type → the rail section that lists it. */
    const SECTION_BY_TAB_TYPE = {
        endpoint: 'catalogue',
        batch: 'catalogue',
        environment: 'environments',
        console: 'transactions',
        batchConsole: 'transactions',
        compare: 'compare',
        lookup: 'compare',
        object: 'objects',
        logs: 'logs'
    };

    /**
     * Clamp a requested drawer width to [MIN_DRAWER_W, availW − gutter].
     * When the space is too narrow for both, the minimum wins.
     *
     * @param {number} requestedPx
     * @param {number} availW  Width of the tab content area the drawer covers.
     * @returns {number}
     */
    function clampDrawerWidth(requestedPx, availW) {
        const requested = Number.isFinite(requestedPx) && requestedPx > 0 ? requestedPx : DEFAULT_DRAWER_W;
        const width = Number.isFinite(availW) ? availW : 0;
        const maxAllowed = width - DRAWER_GUTTER_W;
        return Math.max(MIN_DRAWER_W, Math.min(requested, maxAllowed));
    }

    /**
     * A pinned drawer sits beside the tab content, which gets narrower (Dobermann issue 5). Its width there: the
     * requested one, narrowed if need be so MIN_DOCKED_CONTENT_W of tab content stays. Null when the Hub is too
     * narrow for the narrowest drawer and that much content: the drawer then slides over the tab, unpinned in effect.
     *
     * @param {number} requestedPx
     * @param {number} availW  Width of the whole tab content area, drawer included.
     * @returns {number|null}
     */
    function dockedDrawerWidth(requestedPx, availW) {
        const width = Number.isFinite(availW) ? availW : 0;
        const room = width - MIN_DOCKED_CONTENT_W;
        if (room < MIN_DRAWER_W) return null;
        return Math.min(clampDrawerWidth(requestedPx, width), room);
    }

    /**
     * How long to wait before closing the drawer after the lists post `msg`.
     *
     * @param {{type?:string, preview?:boolean}} msg
     * @returns {null|number}  null = not a commit, leave the drawer alone.
     */
    function drawerCloseDelay(msg) {
        if (!msg || !COMMIT_TYPES.has(msg.type)) return null;
        if (msg.type === 'openEndpointAsTab' && msg.preview) return PREVIEW_CLOSE_DELAY_MS;
        return 0;
    }

    /**
     * The rail section a tab belongs to.
     *
     * @param {{type?:string, refId?:string}|null|undefined} tab
     * @returns {string|null}
     */
    function sectionForTab(tab) {
        if (!tab) return null;
        if (tab.type === 'page') return tab.refId || null;
        // (a batch's Console that took its Run Batch tab's place stays where that tab was: Endpoints. The rail doesn't
        //  move under the person as they press Execute. James, 2026-12-10: "the screen should NOT CHANGE AT ALL")
        if (tab.type === 'batchConsole' && tab.from === 'batch') return 'catalogue';
        // (a file into a lookup table: Run Batch's screen, Reporting's work)
        if (tab.type === 'batch' && String(tab.refId).startsWith('table:')) return 'compare';
        return SECTION_BY_TAB_TYPE[tab.type] || null;
    }

    /** Page tabs (Settings / Account / Import / Export) are hub-native, not iframes. */
    function isPageTabId(id) {
        return typeof id === 'string' && /^page:/.test(id);
    }

    /** The header's search box: its full width, the narrowest it is still a box, its icon, and the room kept each side. */
    const SEARCH_W = 420;
    const SEARCH_MIN_W = 170;
    const SEARCH_ICON_W = 28;
    const SEARCH_GAP = 12;
    /** What a header variable needs to read as more than its arrow, and the name's own padding and caret. */
    const VAR_MIN_W = 72;
    const ENV_CHROME_W = 40;

    /**
     * Where the header's search box sits in the room between the environment (at the left, beside the logo)
     * and the state at the right: in the centre of the bar while there is room; a wide environment moves it
     * right; with less room it narrows; with too little it is its icon. (James, 2026-12-06: "search goes
     * centre, and environment to the left of dbmn".)
     *
     * @param {{gapLeft:number, gapRight:number, centre:number}} room  x of the room's two ends and of the bar's centre
     * @returns {{left:number, width:number, icon:boolean}}
     */
    function searchBoxFit(room) {
        const space = Math.max(0, room.gapRight - room.gapLeft - 2 * SEARCH_GAP);
        const icon = space < SEARCH_MIN_W;
        const width = icon ? SEARCH_ICON_W : Math.min(SEARCH_W, space);
        const left = Math.max(room.gapLeft + SEARCH_GAP, Math.min(room.centre - width / 2, room.gapRight - SEARCH_GAP - width));
        return { left: Math.round(left), width: Math.round(width), icon };
    }

    /**
     * Do the environment's header variables fold into its drop-down? They do when the bar cannot hold the
     * name, each variable wide enough to read, and the search's icon. It reads only what folding does not
     * change (the name's own width, how many variables, the bar's room), so it never flips back and forth.
     *
     * @param {{start:number, end:number, nameWidth:number, variables:number}} bar  the room from the logo to the state at the right
     * @returns {boolean}
     */
    function foldHeaderVariables(bar) {
        if (!(bar.variables > 0)) return false;
        const needed = bar.nameWidth + ENV_CHROME_W + bar.variables * VAR_MIN_W + SEARCH_ICON_W + 2 * SEARCH_GAP;
        return needed > bar.end - bar.start;
    }

    return {
        searchBoxFit,
        foldHeaderVariables,
        MIN_DRAWER_W,
        DRAWER_GUTTER_W,
        DEFAULT_DRAWER_W,
        PREVIEW_CLOSE_DELAY_MS,
        MIN_DOCKED_CONTENT_W,
        clampDrawerWidth,
        dockedDrawerWidth,
        drawerCloseDelay,
        sectionForTab,
        isPageTabId
    };
});
