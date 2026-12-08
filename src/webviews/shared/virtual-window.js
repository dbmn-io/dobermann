// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Virtual Window (GitHub Issue #287)
 *
 * Windowing maths for the console Report table's virtual scroll: which rows to
 * render for a scroll position, when a re-render is needed, and how tall the
 * spacers above/below the rendered rows must be.
 *
 * Overscan is sized in PIXELS, not rows. The old row-count buffer assumed a
 * 30px row; real rows render ~19px, so almost no buffer existed below the
 * viewport and scrolling showed blank space until the next render.
 *
 * How far past the view to draw, and how soon to draw again, is `sizing`: it grows with the
 * view's height and the scroll's speed. Every table uses it (issue #25: the shared table had
 * fixed, smaller numbers of its own, and a scroll reached space with no rows in it).
 *
 * Pure functions only — NO DOM, NO VS Code API — so it is unit-testable and can
 * run in both the webview (window global) and Node (module.exports).
 *
 * Used by:
 * - shared/dbmn-table.js: _render()
 */

(function (root, factory) {
    const api = factory();
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    if (typeof window !== 'undefined') {
        window.VirtualWindow = api;
    }
})(this, function () {
    'use strict';

    // Guard against an unmeasured (0) or invalid row height.
    function safeRowHeight(rowHeight) {
        return rowHeight > 0 ? rowHeight : 1;
    }

    function clampScrollTop(scrollTop, viewportHeight, rowHeight, totalRows) {
        const maxScrollTop = Math.max(0, totalRows * rowHeight - viewportHeight);
        return Math.min(Math.max(0, scrollTop || 0), maxScrollTop);
    }

    /**
     * Row range to render for a scroll position. The larger overscan goes in
     * the direction of travel; with no known direction it goes on both sides.
     *
     * @param {{ scrollTop: number, viewportHeight: number, rowHeight: number, totalRows: number,
     *           overscanAhead: number, overscanBehind: number, direction: number }} opts
     * @returns {{ start: number, end: number }} end is exclusive
     */
    function computeWindow(opts) {
        const totalRows = opts.totalRows;
        if (!(totalRows > 0)) return { start: 0, end: 0 };
        const rowHeight = safeRowHeight(opts.rowHeight);
        const viewportHeight = Math.max(0, opts.viewportHeight || 0);
        const top = clampScrollTop(opts.scrollTop, viewportHeight, rowHeight, totalRows);
        const above = opts.direction > 0 ? opts.overscanBehind : opts.overscanAhead;
        const below = opts.direction < 0 ? opts.overscanBehind : opts.overscanAhead;
        return {
            start: Math.max(0, Math.floor((top - above) / rowHeight)),
            end: Math.min(totalRows, Math.ceil((top + viewportHeight + below) / rowHeight)),
        };
    }

    /** The most drawn ahead of the view: the table lays out every row it draws, so a jump must not draw hundreds. */
    const MAX_OVERSCAN_PX = 3000;

    /**
     * How far past the view to draw, and how little may be left before drawing again, for a view
     * of this height scrolling at this speed (pixels since the last scroll event). A browser
     * scrolls first and tells the page after, so the rows must be there already: well over a
     * screenful ahead at rest, more the faster the scroll, drawn again while a screenful is left.
     * A jump further than could have been drawn (a scrollbar drag) lands on a fresh window: the
     * view and one more, which grows back to full size on the next scroll.
     *
     * @param {{ viewportHeight: number, speed: number }} opts
     * @returns {{ overscanAhead: number, overscanBehind: number, marginPx: number, jump: boolean }}
     */
    function sizing(opts) {
        const view = Math.max(0, (opts && opts.viewportHeight) || 0);
        const speed = Math.abs((opts && opts.speed) || 0);
        const jump = speed > MAX_OVERSCAN_PX;
        const overscanAhead = jump ? view : Math.min(MAX_OVERSCAN_PX, Math.max(1500, view * 4, speed * 3));
        return {
            overscanAhead,
            overscanBehind: Math.max(400, view),
            // (below what a fresh window leaves ahead, so it does not draw again at once)
            marginPx: Math.min(overscanAhead / 2, Math.max(view, speed * 2)),
            jump,
        };
    }

    /**
     * Whether the rendered rows no longer leave at least `marginPx` of content
     * beyond either edge of the viewport. Edges that are already the start or
     * end of the data never need more rows.
     *
     * @param {{ rendered: { start: number, end: number }, scrollTop: number, viewportHeight: number,
     *           rowHeight: number, totalRows: number, marginPx: number }} opts
     * @returns {boolean}
     */
    function needsRender(opts) {
        const rendered = opts.rendered;
        if (!rendered || rendered.start < 0 || rendered.end < 0) return true;
        const totalRows = Math.max(0, opts.totalRows || 0);
        const rowHeight = safeRowHeight(opts.rowHeight);
        const viewportHeight = Math.max(0, opts.viewportHeight || 0);
        const top = clampScrollTop(opts.scrollTop, viewportHeight, rowHeight, totalRows);
        const bottom = top + viewportHeight;
        const nearTop = rendered.start > 0 && top - rendered.start * rowHeight < opts.marginPx;
        const nearBottom = rendered.end < totalRows && rendered.end * rowHeight - bottom < opts.marginPx;
        return nearTop || nearBottom;
    }

    /**
     * What it takes to turn the rows drawn (`was`) into the window wanted (`next`), keeping the
     * rows in both: how many to take off each end and how many to add. `false`: the window has
     * moved less than `step` rows at both ends (and reaches no new end of the data), so the rows
     * drawn stand. `null`: nothing drawn, or the two do not overlap (a jump): draw whole.
     *
     * @param {{ start: number, end: number }} was end is exclusive
     * @param {{ start: number, end: number }} next
     * @param {number} step
     * @returns {{ dropFront: number, addFront: number, dropBack: number, addBack: number } | false | null}
     */
    function shift(was, next, step) {
        if (!was || was.start < 0 || was.end <= was.start || !next || next.end <= next.start) return null;
        if (next.start >= was.end || next.end <= was.start) return null;
        const front = next.start - was.start, back = next.end - was.end;
        const small = Math.abs(front) < (step || 1) && Math.abs(back) < (step || 1);
        // (rows still to draw at an end of the data are never left for later: nothing more will scroll them in)
        const toAnEnd = (front < 0 && next.start === 0) || (back > 0 && next.atEnd === true);
        if (!front && !back) return false;
        if (small && !toAnEnd) return false;
        return { dropFront: Math.max(0, front), addFront: Math.max(0, -front), dropBack: Math.max(0, -back), addBack: Math.max(0, back) };
    }

    /**
     * Spacer heights that stand in for the unrendered rows above and below.
     *
     * @param {{ start: number, end: number, totalRows: number, rowHeight: number }} opts
     * @returns {{ top: number, bottom: number }}
     */
    function paddings(opts) {
        const rowHeight = safeRowHeight(opts.rowHeight);
        return {
            top: Math.max(0, opts.start) * rowHeight,
            bottom: Math.max(0, opts.totalRows - opts.end) * rowHeight,
        };
    }

    /**
     * Mean of measured row heights, ignoring rows that measured 0 or NaN
     * (detached or hidden). Returns `fallback` when nothing usable remains.
     *
     * @param {number[]} heights
     * @param {number} fallback
     * @returns {number}
     */
    function averageRowHeight(heights, fallback) {
        const usable = (heights || []).filter(h => Number.isFinite(h) && h > 0);
        if (usable.length === 0) return fallback;
        return usable.reduce((sum, h) => sum + h, 0) / usable.length;
    }

    return { computeWindow, needsRender, paddings, averageRowHeight, sizing, shift };
});
