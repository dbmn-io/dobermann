// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { expect } from 'chai';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const VirtualWindow = require('../../../../webviews/shared/virtual-window');

// GitHub Issue #287: console virtual scroll showed blank rows while scrolling.
// Root cause: the window was sized in rows from an assumed 30px row height,
// but rows actually render ~19.4px tall, so almost no buffer existed below
// the viewport. Windowing is now sized in pixels from the measured height.

const ACTUAL_ROW_HEIGHT = 19.390625; // measured in Chromium for the Report table
const VIEWPORT = 467;

describe('virtual-window — console virtual scroll windowing (Issue #287)', () => {
    describe('computeWindow', () => {
        const base = {
            viewportHeight: VIEWPORT,
            rowHeight: ACTUAL_ROW_HEIGHT,
            totalRows: 5000,
            overscanAhead: 1400,
            overscanBehind: 467,
        };

        it('renders at least the ahead-overscan in pixels below the viewport when scrolling down', () => {
            const scrollTop = 30000;
            const w = VirtualWindow.computeWindow({ ...base, scrollTop, direction: 1 });
            const renderedBottomPx = w.end * ACTUAL_ROW_HEIGHT;
            expect(renderedBottomPx - (scrollTop + VIEWPORT)).to.be.at.least(1400);
            expect(scrollTop - w.start * ACTUAL_ROW_HEIGHT).to.be.at.least(467);
        });

        it('puts the larger overscan above the viewport when scrolling up', () => {
            const scrollTop = 30000;
            const w = VirtualWindow.computeWindow({ ...base, scrollTop, direction: -1 });
            expect(scrollTop - w.start * ACTUAL_ROW_HEIGHT).to.be.at.least(1400);
            expect(w.end * ACTUAL_ROW_HEIGHT - (scrollTop + VIEWPORT)).to.be.at.least(467);
        });

        it('uses the ahead-overscan on both sides when direction is unknown', () => {
            const scrollTop = 30000;
            const w = VirtualWindow.computeWindow({ ...base, scrollTop, direction: 0 });
            expect(scrollTop - w.start * ACTUAL_ROW_HEIGHT).to.be.at.least(1400);
            expect(w.end * ACTUAL_ROW_HEIGHT - (scrollTop + VIEWPORT)).to.be.at.least(1400);
        });

        it('includes the last row when scrollTop is past the end (scrollbar flung to the bottom)', () => {
            const w = VirtualWindow.computeWindow({ ...base, scrollTop: 10_000_000, direction: 1 });
            expect(w.end).to.equal(5000);
            expect(w.start).to.be.within(0, 5000);
            // The viewport's rows must be inside the window.
            const maxScrollTop = 5000 * ACTUAL_ROW_HEIGHT - VIEWPORT;
            expect(w.start * ACTUAL_ROW_HEIGHT).to.be.at.most(maxScrollTop);
        });

        it('starts at row 0 at the top', () => {
            const w = VirtualWindow.computeWindow({ ...base, scrollTop: -50, direction: -1 });
            expect(w.start).to.equal(0);
            expect(w.end).to.be.greaterThan(0);
        });

        it('returns an empty window for no rows', () => {
            const w = VirtualWindow.computeWindow({ ...base, totalRows: 0, scrollTop: 0, direction: 0 });
            expect(w).to.deep.equal({ start: 0, end: 0 });
        });

        it('renders everything when the data is shorter than viewport plus overscan', () => {
            const w = VirtualWindow.computeWindow({ ...base, totalRows: 20, scrollTop: 0, direction: 0 });
            expect(w).to.deep.equal({ start: 0, end: 20 });
        });

        it('does not divide by zero on an unmeasured row height', () => {
            const w = VirtualWindow.computeWindow({ ...base, rowHeight: 0, scrollTop: 0, direction: 0 });
            expect(Number.isFinite(w.start)).to.equal(true);
            expect(Number.isFinite(w.end)).to.equal(true);
        });
    });

    describe('needsRender', () => {
        const base = { viewportHeight: VIEWPORT, rowHeight: ACTUAL_ROW_HEIGHT, totalRows: 5000, marginPx: VIEWPORT };

        it('is true when nothing has been rendered yet', () => {
            expect(VirtualWindow.needsRender({ ...base, rendered: { start: -1, end: -1 }, scrollTop: 0 })).to.equal(true);
        });

        it('is false for a small scroll that stays well inside the rendered rows', () => {
            // Rendered 1000..1200 → 19390..23268px; viewport 20000..20467.
            const rendered = { start: 1000, end: 1200 };
            expect(VirtualWindow.needsRender({ ...base, rendered, scrollTop: 20000 })).to.equal(false);
        });

        it('is true when the viewport bottom nears the last rendered row', () => {
            const rendered = { start: 1000, end: 1200 };
            const scrollTop = 1200 * ACTUAL_ROW_HEIGHT - VIEWPORT - 100; // 100px of rows left below
            expect(VirtualWindow.needsRender({ ...base, rendered, scrollTop })).to.equal(true);
        });

        it('is true when the viewport top nears the first rendered row', () => {
            const rendered = { start: 1000, end: 1200 };
            const scrollTop = 1000 * ACTUAL_ROW_HEIGHT + 100;
            expect(VirtualWindow.needsRender({ ...base, rendered, scrollTop })).to.equal(true);
        });

        it('is true when the viewport has jumped outside the rendered rows entirely', () => {
            const rendered = { start: 1000, end: 1200 };
            expect(VirtualWindow.needsRender({ ...base, rendered, scrollTop: 80000 })).to.equal(true);
        });

        it('is false near an edge that is already the start or end of the data', () => {
            const atEnd = { start: 4800, end: 5000 };
            const bottomScroll = 5000 * ACTUAL_ROW_HEIGHT - VIEWPORT;
            expect(VirtualWindow.needsRender({ ...base, rendered: atEnd, scrollTop: bottomScroll })).to.equal(false);
            const atStart = { start: 0, end: 200 };
            expect(VirtualWindow.needsRender({ ...base, rendered: atStart, scrollTop: 0 })).to.equal(false);
        });
    });

    describe('paddings', () => {
        it('top + rows + bottom equals the full scroll height', () => {
            const p = VirtualWindow.paddings({ start: 1000, end: 1200, totalRows: 5000, rowHeight: ACTUAL_ROW_HEIGHT });
            const total = p.top + (1200 - 1000) * ACTUAL_ROW_HEIGHT + p.bottom;
            expect(total).to.be.closeTo(5000 * ACTUAL_ROW_HEIGHT, 1e-6);
            expect(p.top).to.be.closeTo(1000 * ACTUAL_ROW_HEIGHT, 1e-6);
        });

        it('is zero at both ends when every row is rendered', () => {
            expect(VirtualWindow.paddings({ start: 0, end: 50, totalRows: 50, rowHeight: 20 })).to.deep.equal({ top: 0, bottom: 0 });
        });
    });

    // Issue #25: the shared table drew a fixed 700px ahead and drew again only with 150px left, so an ordinary
    // scroll reached space with no rows in it. The sizing the old Console table had (#287) is the windowing's own now.
    describe('sizing', () => {
        const VIEW = 800;

        it('at rest draws well over a screenful ahead, and a screenful behind', () => {
            const s = VirtualWindow.sizing({ viewportHeight: VIEW, speed: 0 });
            expect(s.overscanAhead).to.be.at.least(1500);
            expect(s.overscanAhead).to.be.at.least(VIEW * 2);
            expect(s.overscanBehind).to.be.at.least(VIEW);
        });

        it('draws again while at least a screenful is still left ahead', () => {
            const s = VirtualWindow.sizing({ viewportHeight: VIEW, speed: 0 });
            expect(s.marginPx).to.be.at.least(VIEW);
            // (below what a fresh window leaves, or it would draw again at once)
            expect(s.marginPx).to.be.below(s.overscanAhead);
        });

        it('a short view still gets 1500px ahead', () => {
            expect(VirtualWindow.sizing({ viewportHeight: 200, speed: 0 }).overscanAhead).to.equal(1500);
            expect(VirtualWindow.sizing({ viewportHeight: 200, speed: 0 }).overscanBehind).to.equal(400);
        });

        it('draws further ahead, and sooner, the faster the scroll', () => {
            const slow = VirtualWindow.sizing({ viewportHeight: 300, speed: 100 });
            const fast = VirtualWindow.sizing({ viewportHeight: 300, speed: 900 });
            expect(fast.overscanAhead).to.equal(2700);
            expect(fast.overscanAhead).to.be.above(slow.overscanAhead);
            expect(fast.marginPx).to.be.above(slow.marginPx);
        });

        it('never draws more than 3000px ahead, however tall the view or fast the scroll', () => {
            expect(VirtualWindow.sizing({ viewportHeight: 2000, speed: 0 }).overscanAhead).to.equal(3000);
            expect(VirtualWindow.sizing({ viewportHeight: 800, speed: 2999 }).overscanAhead).to.equal(3000);
        });

        it('a jump past what could have been drawn (a scrollbar drag) draws the view and one more, not thousands of pixels', () => {
            const s = VirtualWindow.sizing({ viewportHeight: VIEW, speed: 50000 });
            expect(s.jump).to.equal(true);
            expect(s.overscanAhead).to.equal(VIEW);
            expect(s.marginPx).to.be.at.most(s.overscanAhead / 2);
        });

        it('an unmeasured view or speed is treated as none', () => {
            const s = VirtualWindow.sizing({ viewportHeight: NaN, speed: undefined });
            expect(s.overscanAhead).to.equal(1500);
            expect(s.overscanBehind).to.equal(400);
            expect(s.jump).to.equal(false);
        });

        it('with its own window, a wheel scroll always lands on rows already drawn', () => {
            // A 10,000-row table scrolled 120px at a time: before each draw the view is inside the rows drawn
            const rowHeight = 22, totalRows = 10000;
            let top = 0, rendered = { start: -1, end: -1 }, last = 0;
            for (let step = 0; step < 400; step++) {
                const speed = Math.abs(top - last), direction = Math.sign(top - last);
                last = top;
                if (step > 0) {
                    expect(rendered.start * rowHeight, `step ${step}`).to.be.at.most(top);
                    expect(rendered.end * rowHeight, `step ${step}`).to.be.at.least(top + VIEW);
                }
                const s = VirtualWindow.sizing({ viewportHeight: VIEW, speed });
                const at = { scrollTop: top, viewportHeight: VIEW, rowHeight, totalRows };
                if (VirtualWindow.needsRender({ ...at, rendered, marginPx: s.marginPx })) {
                    rendered = VirtualWindow.computeWindow({ ...at, direction, overscanAhead: s.overscanAhead, overscanBehind: s.overscanBehind });
                }
                top += 120;
            }
        });
    });

    describe('averageRowHeight', () => {
        it('averages measured heights', () => {
            expect(VirtualWindow.averageRowHeight([19, 20, 21], 30)).to.equal(20);
        });

        it('ignores zero and non-finite heights (detached or hidden rows)', () => {
            expect(VirtualWindow.averageRowHeight([0, NaN, 19.5, 19.5], 30)).to.equal(19.5);
        });

        it('falls back when nothing usable was measured', () => {
            expect(VirtualWindow.averageRowHeight([], 30)).to.equal(30);
            expect(VirtualWindow.averageRowHeight([0, 0], 30)).to.equal(30);
        });
    });

    // Issue #25 (2026-12-08): a scroll drew every row in the window again, 220 rows of 17 columns, and held the page
    // 50 to 130 ms each time; the view scrolled on past the rows meanwhile. The window now moves over the rows drawn.
    describe('shift: the rows drawn become the window wanted, keeping the rows in both', () => {
        const STEP = 6;

        it('scrolled down a few rows: that many come off the front and go on the back', () => {
            expect(VirtualWindow.shift({ start: 100, end: 320 }, { start: 110, end: 330 }, STEP)).to.deep.equal({ dropFront: 10, addFront: 0, dropBack: 0, addBack: 10 });
        });

        it('scrolled up: off the back, on the front', () => {
            expect(VirtualWindow.shift({ start: 100, end: 320 }, { start: 88, end: 308 }, STEP)).to.deep.equal({ dropFront: 0, addFront: 12, dropBack: 12, addBack: 0 });
        });

        it('turned round (more is drawn ahead than behind): the ends move by different amounts', () => {
            expect(VirtualWindow.shift({ start: 100, end: 320 }, { start: 10, end: 250 }, STEP)).to.deep.equal({ dropFront: 0, addFront: 90, dropBack: 70, addBack: 0 });
        });

        it('moved less than the step at both ends: the rows drawn stand', () => {
            expect(VirtualWindow.shift({ start: 100, end: 320 }, { start: 104, end: 324 }, STEP)).to.equal(false);
            expect(VirtualWindow.shift({ start: 100, end: 320 }, { start: 100, end: 320 }, STEP)).to.equal(false);
        });

        it('a small move that reaches the first or the last row is made at once (nothing more would scroll them in)', () => {
            expect(VirtualWindow.shift({ start: 2, end: 222 }, { start: 0, end: 220 }, STEP)).to.deep.equal({ dropFront: 0, addFront: 2, dropBack: 2, addBack: 0 });
            expect(VirtualWindow.shift({ start: 700, end: 997 }, { start: 703, end: 1000, atEnd: true }, STEP)).to.deep.equal({ dropFront: 3, addFront: 0, dropBack: 0, addBack: 3 });
            expect(VirtualWindow.shift({ start: 700, end: 997 }, { start: 703, end: 1000 }, STEP), 'not said to be the end: a small move as any other').to.equal(false);
        });

        it('a jump past the rows drawn (a scrollbar drag), or nothing drawn yet: null, drawn whole', () => {
            expect(VirtualWindow.shift({ start: 100, end: 320 }, { start: 320, end: 540 }, STEP)).to.equal(null);
            expect(VirtualWindow.shift({ start: 100, end: 320 }, { start: 5000, end: 5220 }, STEP)).to.equal(null);
            expect(VirtualWindow.shift({ start: 5000, end: 5220 }, { start: 0, end: 220 }, STEP)).to.equal(null);
            expect(VirtualWindow.shift({ start: -1, end: -1 }, { start: 0, end: 220 }, STEP)).to.equal(null);
            expect(VirtualWindow.shift(undefined, { start: 0, end: 220 }, STEP)).to.equal(null);
        });

        it('what is kept, taken off and added always makes the window wanted', () => {
            for (const [was, next] of [[{ start: 100, end: 320 }, { start: 110, end: 330 }], [{ start: 100, end: 320 }, { start: 10, end: 250 }], [{ start: 0, end: 220 }, { start: 180, end: 400 }], [{ start: 50, end: 60 }, { start: 40, end: 200 }]]) {
                const move = VirtualWindow.shift(was, next, 1);
                const rows = Array.from({ length: was.end - was.start }, (_, i) => was.start + i).slice(move.dropFront, was.end - was.start - move.dropBack);
                const front = Array.from({ length: move.addFront }, (_, i) => next.start + i), back = Array.from({ length: move.addBack }, (_, i) => was.end + i);
                expect([...front, ...rows, ...back]).to.deep.equal(Array.from({ length: next.end - next.start }, (_, i) => next.start + i));
            }
        });
    });
});
