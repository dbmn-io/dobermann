// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * <dbmn-table>: a table of rows, with everything a DBMN table does. The rows are the page's own
 * (`rows`), or stay with the screen and are asked for as they scroll into view (`source`). Made
 * from the shared pieces the Query, Compare and Console tables are made from:
 *
 *   the search box     search-matcher.js: words, "exact", -not, a,b either, @column=value
 *   a heading          column-head.js: the icon sorts (one way, the other, then as given),
 *                      x removes, the right edge resizes, a double-click fits, a right-click
 *                      lists it all; column-drag.js: the name drags the column to another place
 *   the rows           virtual-window.js: only the rows in view are drawn, however many there are
 *   a long value       cell-detail.js: a click opens it in full (a long one, or one cut off by its column)
 *
 *   <dbmn-table id="orders" label="Orders" searchable removable></dbmn-table>
 *
 *   orders.columns = [{ id: 'order_no', name: 'order_no' }, { id: 'qty', name: 'qty', numbers: true },
 *                     { id: 'state', name: 'State', render: (value, row) => chipFor(value) }];
 *   orders.rows = [{ order_no: 'SO-10412', qty: 24, state: 'Open' }, …];
 *   orders.addEventListener('dbmn-table-shown', e => …e.detail.shown, e.detail.total…);
 *
 * Attributes: `editable` (a cell at a time, as a spreadsheet: below), `searchable` (the search box and the count), `removable` (x on a heading),
 * `locked` (columns can be neither moved nor removed), `label` (what the table holds, for a
 * screen reader), `placeholder` (the search box's).
 *
 * A column: { id, name, numbers, type, className (on its heading and its cells: a colour the screen
 * owns), render(value, row), pinned, group, head(th) }.
 *   pinned: true            it stays where it is (a key, a status): never moved or removed, nothing moves past it;
 *                           and it keeps its measured width when a narrow table stretches to fill its box
 *   width: 160              its starting width in px (the screen measured what it needs: a status of
 *                           several tags), never stretched; the user's resize still wins
 *   wrap: true              its cells wrap onto a second line rather than widening it (a status of DIFF and Missing)
 *   group: { id, name, head(th), count }   consecutive columns with one group share a heading over theirs (a field,
 *                           and BL, C1, C2 under it): the group moves and is removed as one, and its
 *                           right edge sizes its columns evenly; each column under it sorts and resizes on its own
 *   count: { n, on, title } a count pill on the heading (James, 2026-11-24: Query's DIFF counts, Validate's invalid
 *                           counts, one piece): a click asks for only those rows, again for all, as
 *                           dbmn-table-count { id, on }; a funnel after it while on. The screen filters
 *   filter: { label, items: [{ value, label | node(), count, on }] }   the heading's ▾ opens the shared filter menu
 *                           (a tick per line to show it, Only beside each, its count): each change is
 *                           dbmn-table-filter { id, values } (null: every line); a funnel after the ▾ while any
 *                           line is off. A Status column's filter (DIFF / SAME, INVALID / VALID). The screen filters
 *   table.clearFilters()    every count off and every filter back to all, as those events (a toolbar's funnel)
 *   table.addTools(node)    the screen's own controls on the search line, between the box and the count (Run Batch's
 *                           Review: Rows per request and its other settings, as the mock has them; James 2026-11-25)
 *   head(th)                adds what the screen wants to the column's heading (a count, a filter)
 *   sortable: false         no sort for it (a status the screen filters instead)
 *   removable: false        it stays (no x, no Remove): the screen's own column (the Console's Reason)
 *   within: ['location']    the objects it sits in, outermost first: it moves only among the columns
 *                           of its own object (or past an object beside it, which moves aside as one);
 *                           let go outside them, it stays, and the table tells dbmn-table-outside { id }
 *   cell(td, value, row)    after the cell is drawn: the screen marks it (a value that differs, its tint);
 *                           a long value it marks .cell-expandable with data-full (and data-title)
 *                           opens in full on a click, as the table's own do
 *
 * Rows the screen acts on:
 *   orders.rowClass = row => 'is-flagged';       a class on a row's <tr>
 *   orders.emptyText = ({ searched }) => 'No rows match the filters.';   what an empty table says (else its own words)
 *   orders.redrawHeads();             the headings drawn again (their head(th) hooks run again: a count
 *                                     changed), with the order, widths and sort as they are
 *   orders.addEventListener('dbmn-table-row', e => open(e.detail.row));        a click on a row
 *   orders.addEventListener('dbmn-table-row-menu', e => …e.detail.row, e.detail.event…);   a right-click on a row
 *       (not a click that opens a long value, a list of records or anything with its own action;
 *       a right-click is the screen's to show a menu for: the browser's own is kept from it) `type` ('text', 'number', 'yesno', 'date', 'nested') is what the
 * search box says the column is and which operators it offers; left out, the table looks at the
 * values (a date is ISO 8601 text). No type is ever shown in a heading. `numbers` says the column sorts as numbers (its sort icon is 0 to
 * 1, where text's is A to Z); left out, the table looks at the values: a column of numbers or of
 * true and false sorts as numbers. A value that is a number sits right.
 *
 * ── Editing: the `editable` attribute (rows the page holds) ──
 *   Typing mode, as a data-entry grid: every cell is drawn as a box, and a click puts the caret in
 *   it where it was clicked. Enter keeps the value and goes down, Tab across (on to the next row at
 *   the end of one), Up and Down a row, each already open for typing; a click elsewhere keeps it.
 *   Esc gives it up and leaves the cell held: the arrow keys, Tab, Home, End and Page Up/Down move
 *   the hold, typing or Enter opens it again, Delete empties it. A yes/no cell turns over on a
 *   click, Space or Enter. A block copied from a spreadsheet pastes
 *   from the held cell (tab between cells, a line a row); Ctrl+C copies the cell. Ctrl+Z undoes,
 *   Ctrl+Y (or Ctrl+Shift+Z) does again; a paste is one step.
 *   { id, name, editable: false }        a column that is only read
 *   { id, name, editable: row => bool }  read on the rows it says false for (a value the page fills there)
 *   { id, editor: { type: 'date' | 'time' | 'datetime-local' | 'number', value: v => 'yyyy-mm-dd' | null, step } }
 *                                        the browser's own box for it (value: the cell's value as that box
 *                                        takes it; null when it can't, and the box is plain text)
 *   { id, editor: { type: 'checkbox' } }  yes/no: Enter or a double-click turns it over
 *   { id, editor: { options: () => ['EA', 'CS', …] } }  a list of these under the box (a lookup table's valid values):
 *      (an option may be { value, hint }: the hint is said quietly beside it, never written)
 *                                        open on a click, Enter or F2, on typing (which narrows it), on Space, Alt+↓ or F4; ↑ ↓ move
 *                                        through it, Enter or a click takes one, Esc closes it; any text still goes
 *                                        `anyValue: true`: suggestions only, none marked until ↑ ↓, so what is typed stays
 *   { id, choices: row => null | { options: ['SHIP-A', …], value: 'SHIP-A', text? } }   a cell whose value is one of several
 *                                        (a lookup with more than one match): drawn with "1 of 3" and a drop-down button on it. A click on
 *                                        it, or Alt+↓ on the held cell, lists them; dbmn-table-pick { row, id, value } says which was
 *                                        picked, and the screen keeps it. `text`: what the cell shows, when it is more than the value
 *   orders.onCellKey = (event, held) => true   the screen sees each key first (held: { index, id, row,
 *                                        editing?, value? }); true when it took it (Ctrl+D, Tab adding a row)
 *   orders.held; orders.select(index, id); orders.write([{ index | row, id, value }], kind); orders.edit()
 *   dbmn-table-undo { redo }    before Ctrl+Z / Ctrl+Y: preventDefault() and the screen undoes (its history)
 *   dbmn-table-paste { text, index, id }   before a paste: preventDefault() and the screen reads it
 *   orders.addEventListener('dbmn-table-edit', e => …e.detail.kind ('edit' | 'paste' | 'undo' | 'redo'),
 *       e.detail.changes [{ row, id, index, value, old }], e.detail.left (pasted cells with nowhere to go)…);
 *   A listener may change a change's `value`, or refuse them all with preventDefault(); otherwise
 *   the table writes them into the rows and draws them. A number stays a number when it reads as one.
 *
 * ── Picking rows: `selectable` (a tick box per row) or `selectable="single"` (one at a time) ──
 *   A click on a row picks it (again: not, unless single); Shift-click picks every row from the last
 *   one clicked; the heading's box picks every row shown (the search's), or none.
 *   orders.selected: the rows picked (in the order given); orders.selected = [rows] picks them.
 *   dbmn-table-select { selected } after each change. dbmn-table-row-open { row, index } on a
 *   double-click (a picker's Add; any table that is not editable): preventDefault() says it opened; otherwise
 *   the double-click selects the cell's whole value, kept to copy.
 *
 * ── A table people keep (a lookup table): with `editable` ──
 *   `add-row`       an empty row is always last (James, 2026-12-24: "Always have an empty row, we never have an add
 *                   row button anywhere in the app"). Typed in, it is a row, and another empty one follows; a row
 *                   left empty is nothing. `rows` include that last empty row (orders.filled: the rows with
 *                   something in them, what a screen keeps and counts). A row is empty when its text is (a
 *                   yes/no cell does not count). dbmn-table-add-row { row, blank: true } as it is made
 *                   (detail.row may be filled; not cancelable). `add-row="blank"` is the same thing, its older name
 *   `row-delete`    the row's number first; on hover a bin deletes the row
 *                   (orders.rowDeletable = row => false: that row has its number only)
 *   `row-delete="end"`  no numbers: the bin at the end of the row, on hover; the empty last row has none
 *                   (orders.rowAction = row => ({ icon, title, run, label? }) | null: that row's own button in place of
 *                   its bin, always shown: a row the screen brings in from elsewhere; `label` a word on it, and
 *                   orders.rowActionWidth the column's width for it)
 *                   (dbmn-table-delete-row { row, index } first: cancelable)
 *                   Ctrl+Z puts a deleted row back and takes an added one away. After any of
 *                   these: dbmn-table-rows { kind: 'add' | 'delete', row, index, rows }
 *   `row-move`      a row moves: Alt+↑ / Alt+↓ on its held cell, or a right-click's Move up / Move down /
 *                   Move to top (dbmn-table-move-row { row, from, to } first: cancelable). Among the rows
 *                   shown: with a search on, a row passes the shown row above or below it. Not while a
 *                   column sorts the rows (the order shown is not the order kept). Ctrl+Z puts it back.
 *                   After: dbmn-table-rows { kind: 'move', row, index, rows }
 *   `edit-columns`  a column's heading menu: Rename column…, Add a column after, Delete column
 *                   (dbmn-table-columns { kind: 'rename' | 'add' | 'delete', id, name, old?, after? }
 *                   first: cancelable; on add the screen may set detail.id). Delete takes the
 *                   column's values from every row. Needs DbmnModal (the name, the confirm).
 *   `as-number`     a column of text: Treat as number (Treat as text again): dbmn-table-as-number { id, on }; the
 *                   screen checks the values and gives the column again as { numbers: true, asNumber: true }
 *   { id, key: true }   a key: a key on its heading; a value in two rows, or none, is amber with
 *                   the reason on hover. orders.keyProblems: [{ row, id, value, kind: 'duplicate' | 'missing' }]
 *   { id, unique: true }  each value in one row: a repeat is amber with the reason on hover (a
 *                   blank is fine; nothing is refused). A lookup table's columns.
 *   A page that keeps the empty last row itself (Run's table) says which it is: isEmptyLast = row => true or false.
 *   With `add-row`, Tab past the last cell of a row goes on to the empty one, so a table goes in without the mouse.
 *
 * ── A live list: following the newest rows ──
 *   <dbmn-table follow="top">        the newest rows are at the top (follow="bottom": at the bottom)
 *   While the newest row is in view, rows given later keep it in view. Scrolled away from it, the
 *   rows on screen stay where they are and the new ones are counted; back at that end, it follows
 *   again. Only for a live feed (Logs): a table without `follow` never moves by itself.
 *   orders.following                  // true while it follows; set it to start or stop
 *   orders.setRows(rows, { older: true })   // rows added at the far end (a log's earlier lines): the view stays put
 *   orders.setRows(rows, { kept: true })    // a live list that grew: the rows it had are the same objects, unchanged, so
 *                                           // the ones on screen are not drawn again while they are still the rows there
 *   orders.addEventListener('dbmn-table-follow', e => …e.detail.following, e.detail.unseen…);
 *
 * ── Rows inside a row ──
 *   A value that is a list of records (an order's lines) shows as "3 records" with a chevron, and
 *   opens INSIDE its cell: a small table with its own headings, which sort and can be removed.
 *   Two such columns in one row each open in their own cell. The first 100 show. What is open
 *   stays open through a search or a sort (it goes by the row, not by where the row sits).
 *   orders.rowKey = row => row.order_no;      // what makes a row the same row; needed with `source`
 *   { id: 'lines', name: 'lines', nested: { count: row => row.lineCount, rows: row => fetchLines(row) } }
 *                                             // records that are fetched when the cell is opened
 *   nested: { controls: (row, value) => button }   // the screen's own buttons beside "3 records"
 *   nested: { noun: 'header' }                       // "6 headers" in place of "6 records"
 *   nested: { action: (row, record) => button }      // the screen's own button at the end of each record's line
 *                                             // (the Console's "Set as Row"); a click on one is the screen's
 *
 * ── Rows that stay with the screen ──
 *   orders.source = { total: 5310, page: (start, count, { search, sort }) => rows | Promise };
 *       Only the pages in view are asked for; a row not yet in is an empty row of the right
 *       height. `page` may answer { rows, total } when only the answer knows how many there are,
 *       and { rows, total, of } to say how many there are before the search ("12 of 105,010 rows").
 *       The table neither searches nor sorts these: it says what was asked and asks again.
 *   orders.reload();                  // the rows changed (a search, Distinct): ask again, from the top
 *   orders.reload({ keep: true });    // the same, staying where it is (a live refresh)
 *   orders.addEventListener('dbmn-table-search', e => …e.detail.text, e.detail.reads…);   then it asks again itself
 *       (`reads`: the search in words, "Reading this as: placed (date) after 12 Nov 2026", for a
 *       screen to show under its own box; the table shows it under its own)
 *   orders.addEventListener('dbmn-table-layout', e => …e.detail.change, e.detail.layout…);
 *       change: 'sorted' | 'moved' | 'removed' | 'resized', with { id, to, width } as fits;
 *       layout: { order: [ids], hidden: [ids], widths: { id: px } (the ones the user set), sort,
 *               recordHidden: ['lines.qty'] (columns removed from a column's records),
 *               recordsWide: ['lines'] (columns whose records open full width, under their row) }.
 *       A column removed from a column's records is told with { records: column id, key }.
 *       A sort's icon is a clock until the new rows land. Both events are told for `rows` too.
 *   orders.layout = saved;            // after `columns`: the order, widths, hidden columns and sort kept
 *   orders.searchWith(input, mirror); // the screen's own search box, with the @column suggestions
 *   { id: 'BL:qty', name: 'BL', search: [{ id, name: 'qty', aliases: ['BL.qty'], listed, type }] }
 *                                     // a column searched by other names than its heading's, or standing for
 *                                     // several; search: false, not searched at all (searchedOf, below)
 *   orders.reads                      // the search in words, for a screen that says it by its own box
 *   (every table)            as wide as its columns, never stretched to fill; its left edge on the screen band's (core.css
 *                            --dbmn-band, or --band-fit where a screen widens it), under the controls above it, and wider to
 *                            the right as columns come or widen, moved left only as far as it needs the room; its own scrollbars
 *   <dbmn-table fill>        stretched to fill its box, and gives the room back when the box narrows
 *   column.minWidth          the least a column is sized to (room to type in an empty one: Validate's)
 *   <dbmn-table searchable saved-searches>  its own box with a ★ (needs dbmn-saved-searches.js): orders.savedSearches =
 *                                     [{ name, text }]; dbmn-saved-change { searches } after a save, rename or delete
 *   orders.searchFields = [{ id: 'body', name: 'body', get: row => row.request.body }];
 *                                     // (a field may have `aliases`, other names it answers to, and `listed`,
 *                                     // the names `@` offers for it; `adds: true`, naming it asks the screen
 *                                     // to add it: dbmn-table-add-column { id, name })
 *                                     // fields the search reaches that are not columns: @body names them
 *                                     // (a plain word looks only in the columns shown), @ suggests them
 *                                     // (with every column, shown or not). `@@word` is the Hub's alone.
 *   orders.totals = { qty: '12,410' } // a row under the rows, from the screen; null takes it away. A total may be
 *                                     // { value, className, title }: the screen's mark on it, in the row and in its
 *                                     // card; `title` its own words under the pointer; `card` a column's summary
 *                                     // ({ title, lines: [{ name, value, pct?, pick? }], more? }: ColumnSummary.present):
 *                                     // under the pointer, a click keeps it; a line with `pick` searches for it
 *   orders.busy = true;               // something is looking: the search box's glass is the spinner
 *                                     // (with `source` it turns by itself while rows are asked for)
 *   orders.shown                      // with `rows`: the rows the search shows, in the order shown
 *
 * It draws in the page (no shadow root) and holds no business logic: it shows the rows it is
 * given. What is searched, sorted, moved or resized is the table's own view of them, and the
 * rows given are never changed.
 *
 * Needs icons.js, search-matcher.js, column-head.js, column-drag.js, virtual-window.js and
 * dbmn-context-menu.js; cell-detail.js (with value-formatter.js and dbmn-modal.js) for long
 * values. Styles: dbmn-table.css over tables.css, console.css (the search box), column-head.css
 * and column-drag.css.
 */
(function () {
    'use strict';

    if (!window.customElements || customElements.get('dbmn-table')) return;

    const ROW_H = 22;
    /** A value longer than this (or of more than one line) opens in full on a click; shorter ones widen with their column. */
    const LONG = 100;
    /** Rows asked for at a time, and how many pages are kept before the furthest are let go. */
    const PAGE = 200;
    const ROW_GUTTER = '__row';   // (`row-delete`: the row number column the table draws itself)
    const ROW_PICK = '__pick';    // (`selectable`: the tick-box column the table draws itself)
    /** The table's own columns, not the screen's: never in `columns`, a layout or a new row. */
    const own = id => id === ROW_GUTTER || id === ROW_PICK;
    /** Each open cell's list of values gets its own id. */
    let cellOptionLists = 0;
    const KEEP_PAGES = 60;
    /** A scroll moves the window of rows drawn once the view has gone this many rows (fewer: the rows drawn cover it). */
    const SHIFT_ROWS = 6;
    /** Typing is never held up: over this many rows a search waits for a pause in the typing, then runs a little at a time and stops at the next key. */
    const SEARCH_AT_ONCE = 3000;
    const SEARCH_PAUSE = 120;
    const SEARCH_SLICE_MS = 8;
    /** Records shown when a cell's list of them is opened. */
    const NEST_MAX = 100;
    /** As wide as a column grows by itself to show its opened records. */
    const NEST_WIDE = 560;
    const isRecord = v => !!v && typeof v === 'object' && !Array.isArray(v);

    /**
     * The heading rows kept when `rows` would draw them the same: identical, or the same elements with only words and
     * titles changed (a count, "4 in Status"), which are put in place. Anything else (a class, a column, a sort) and
     * they are drawn new. `head`: the thead. Not compared: what column-head.js marks on the headings in the page as their
     * widths change (col-narrow and the widths it was measured at): the kept ones keep theirs, which are right.
     */
    const SAME_IF_ONLY = new Set(['title', 'aria-label']);
    const LAID_OUT = new Set(['data-icons-width', 'data-whole-at']);
    const classesOf = el => (el.getAttribute('class') || '').split(/\s+/).filter(c => c && c !== 'col-narrow').sort().join(' ');
    function keepHeads(head, rows) {
        if (!head || head.children.length !== rows.length) return false;
        const old = [...head.children];
        const fits = (a, b) => {
            if (a.nodeType !== b.nodeType) return false;
            if (a.nodeType === Node.TEXT_NODE) return true;
            if (a.nodeType !== Node.ELEMENT_NODE) return a.isEqualNode(b);
            if (a.tagName !== b.tagName || a.childNodes.length !== b.childNodes.length) return false;
            const names = new Set([...a.getAttributeNames(), ...b.getAttributeNames()]);
            for (const name of names) {
                if (SAME_IF_ONLY.has(name) || LAID_OUT.has(name)) continue;
                if (name === 'class' ? classesOf(a) !== classesOf(b) : a.getAttribute(name) !== b.getAttribute(name)) return false;
            }
            return [...a.childNodes].every((child, i) => fits(child, b.childNodes[i]));
        };
        if (!old.every((row, i) => fits(row, rows[i]))) return false;
        const put = (a, b) => {
            if (a.nodeType === Node.TEXT_NODE) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
            if (a.nodeType !== Node.ELEMENT_NODE) return;
            for (const name of SAME_IF_ONLY) {
                const value = b.getAttribute(name);
                if (value === null) a.removeAttribute(name); else if (a.getAttribute(name) !== value) a.setAttribute(name, value);
            }
            a.childNodes.forEach((child, i) => put(child, b.childNodes[i]));
        };
        old.forEach((row, i) => put(row, rows[i]));
        return true;
    }

    function make(tag, className, text) {
        const el = document.createElement(tag);
        if (className) el.className = className;
        if (text !== undefined) el.textContent = text;
        return el;
    }
    const count = n => Number(n || 0).toLocaleString();
    // (a share of the rows, as the totals card says it: whole per cent, <1% for a few)
    const share = (n, all) => !all ? '' : n / all < 0.01 ? '<1%' : `${Math.round(n / all * 100)}%`;
    /** A Lucide icon by name (icons.js), in a span the card's CSS sizes. */
    function iconOf(name) {
        const span = make('span', 'dbmn-summary-icon');
        span.setAttribute('aria-hidden', 'true');
        span.innerHTML = window.Icons.icon(name);
        return span;
    }
    /** A cell that opens in full shows so on hover: the maximise icon at its right edge (console.css). */
    function expandIcon(td) {
        if (!window.Icons || !window.Icons.icon || td.querySelector(':scope > .cell-expand-icon')) return;
        const icon = make('span', 'cell-expand-icon');
        icon.setAttribute('aria-hidden', 'true');
        icon.innerHTML = window.Icons.icon('maximize-2');
        td.append(icon);
    }
    /** Worth opening in full though short: JSON, BASE64, ZPL (cell-detail.js). */
    const structured = text => !!(window.CellDetail && window.CellDetail.worthOpening && text && window.CellDetail.worthOpening(text));
    function textOf(value) {
        if (value === null || value === undefined) return '';
        return typeof value === 'object' ? JSON.stringify(value) : String(value);
    }

    /*
     * Hidden characters shown, as Word's ¶ (`specialCharacters`, James 2026-11-22): spaces, tabs, line
     * breaks, non-breaking spaces and characters that draw nothing (zero-width, byte-order mark, controls).
     * Each is kept in the cell, in a span of its own, and its mark is drawn over it by CSS (dbmn-table.css):
     * the text itself never changes, so a copy, the column's fit and the cell's detail read the real text.
     */
    /** The names a search may use for these columns: each one's name, and its aliases (typed, never in the @ list). */
    const namesOf = columns => columns.flatMap(c => [c.name, ...(c.aliases || [])]);
    /**
     * A column as the search takes it. Under a group heading (Validate's In and Out under a variable, a
     * compared column's BL and C1) it also answers to the heading, and to the heading, a dot and its own name:
     * `@qty` is every column under qty, `@qty.C1` the one (#34). Those are the names `@` lists for it
     * (`listed`), so two groups' columns are told apart; its own name alone still does when typed.
     */
    const asSearched = c => {
        const name = c.name || c.id;
        const under = c.group && c.group.name && window.SearchMatcher && window.SearchMatcher.groupNames ? window.SearchMatcher.groupNames(c.group.name, name) : [];
        const aliases = [...(Array.isArray(c.aliases) ? c.aliases : []), ...under];
        return { id: c.id, name, ...(aliases.length ? { aliases } : {}), ...(under.length ? { listed: under } : {}) };
    };
    /**
     * How a column is searched when it is not simply by the name on its heading (`search`, on a column):
     *   false                                   not at all: the screen filters it its own way (a compare's Status)
     *   [{ id, name, aliases?, listed?, type? }]  the names it answers to: one whose heading is not the name searched
     *                                           (Query's `BL` under qty is @qty and @BL.qty), or the several it
     *                                           stands for (a compact compared column holds each result's cell).
     * `id` is what the screen's rows are searched by; `listed`, the names `@` offers for it (else its name).
     * Left out: its own name, and its group's (asSearched).
     */
    const searchedOf = c => {
        if (c.search === false) return [];
        if (!Array.isArray(c.search)) return [asSearched(c)];
        return c.search.filter(x => x && x.id).map(x => ({
            id: x.id, name: x.name || x.id,
            ...(Array.isArray(x.aliases) && x.aliases.length ? { aliases: x.aliases.slice() } : {}),
            ...(Array.isArray(x.listed) && x.listed.length ? { listed: x.listed.slice() } : {}),
            ...(x.type ? { type: x.type } : {})
        }));
    };
    /** A field of the screen's as the search takes it: its name, the other names it answers to (`aliases`), and the ones `@` lists (`listed`). */
    const fieldSearched = f => ({
        id: f.id, name: f.name || f.id,
        ...(Array.isArray(f.aliases) && f.aliases.length ? { aliases: f.aliases.slice() } : {}),
        ...(Array.isArray(f.listed) && f.listed.length ? { listed: f.listed.slice() } : {})
    });
    /** The names `@` lists for these columns, each once: a column's own, or its group's and its own under it. */
    const listedOf = columns => [...new Set(columns.flatMap(c => c.listed || [c.name]))];
    /** Of the names these columns answer to, the ones no column shown answers to (a group's name is shown while any column under it is). */
    const unseenOf = (columns, names) => {
        const seen = new Set(names(columns.filter(c => !c.hidden)).map(n => String(n).toLowerCase()));
        return [...new Set(names(columns.filter(c => c.hidden)))].filter(n => !seen.has(String(n).toLowerCase()));
    };

    /* The list is the search's (search-matcher.js HIDDEN_CHARACTER), so ¶ and a `blank` search always agree
       (#30). Read when first needed: a page loads search-matcher.js before this, as every table's search needs
       it; a harness without it marks only white space. */
    let SPECIAL_ONE = null;
    let SPECIAL_ALL = null;
    const special = () => {
        if (!SPECIAL_ONE) {
            SPECIAL_ONE = (window.SearchMatcher && window.SearchMatcher.HIDDEN_CHARACTER) || /\s/;
            SPECIAL_ALL = new RegExp(`\\r\\n|${SPECIAL_ONE.source}`, 'g');
        }
        return SPECIAL_ONE;
    };
    /** (marks for at most this many characters of a cell: past it, a cell shows nothing more) */
    const SPECIAL_MAX = 2000;
    function hasSpecial(text) { return text === '' || special().test(text); }
    function specialMark(found, breaks) {
        const matcher = window.SearchMatcher;
        const kind = matcher && matcher.hiddenCharacterKind ? matcher.hiddenCharacterKind(found)
            : found === ' ' ? 'space' : /[\r\n]/.test(found) ? 'break' : found === '\t' ? 'tab' : 'code';
        const mark = make('span', `dbmn-sc is-${kind}${kind === 'break' && breaks ? ' is-breaking' : ''}`, found);
        if (kind === 'code') mark.dataset.code = found.codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
        return mark;
    }
    /**
     * A text with its hidden characters marked: a fragment for a cell. `breaks`: a line break also ends the
     * line (a column that wraps, a record's window); without, the row stays one line and the break is only "↵".
     * Empty text is a grey "blank" (an empty cell is a missing value; "" was given).
     */
    function showSpecial(text, opts) {
        const breaks = !!(opts && opts.breaks);
        const frag = document.createDocumentFragment();
        const whole = text === null || text === undefined ? '' : String(text);
        if (whole === '') { frag.append(make('span', 'dbmn-sc is-blank')); return frag; }
        const part = whole.slice(0, SPECIAL_MAX);
        special();
        let at = 0;
        for (const found of part.matchAll(SPECIAL_ALL)) {
            if (found.index > at) frag.append(part.slice(at, found.index));
            frag.append(specialMark(found[0], breaks));
            at = found.index + found[0].length;
        }
        if (at < whole.length) frag.append(whole.slice(at));
        return frag;
    }

    /** A total as the screen gave it: a value, or { value, className } when the screen marks it (Query: a total
        that differs from the Baseline's wears its DIFF class, in the totals row and on its line in the card). */
    const totalValue = got => (got && typeof got === 'object' ? got.value : got);
    const totalClass = got => (got && typeof got === 'object' && got.className ? String(got.className) : '');

    class DbmnTable extends HTMLElement {
        constructor() {
            super();
            this._all = [];         // every column given
            this._columns = [];     // the ones shown, in the order shown
            this._rows = [];
            this._view = [];        // the rows shown (searched, sorted): indexes into _rows
            this._sort = null;      // { id, dir }
            this._widths = {};      // by column id, once sized or set
            this._rendered = { start: -1, end: -1 };
            this._rowH = ROW_H;
            this._lastTop = 0;
            this._way = 1;          // the way it last scrolled: the rows are drawn further ahead that way
            this._built = false;
            this._set = {};         // widths the user set (the rest are measured)
            this._source = null;    // rows that stay with the screen
            this._pages = new Map();
            this._was = new Map();  // asked again in place: the pages before, shown until each one's new page lands
            this._asked = new Set();
            this._gen = 0;          // answers to an earlier asking are dropped
            this._fresh = false;    // asked again; the first page is not in yet
            this._total = 0;
            this._totals = null;
            this._open = new Map();     // rows with a list of records open: row key → Map(column id → its state)
            this._subHidden = {};       // record columns the user removed, by column id
            this._wide = new Set();     // columns whose records open full width, under their row
            this.rowKey = null;         // row => what makes it the same row (else the row object itself)
            this._following = true;     // (with `follow`) the newest row is kept in view
            this._unseen = 0;           // rows that came while it was not
        }

        connectedCallback() {
            if (!this._built) this._build();
            if (window.ResizeObserver && !this._seen) {
                // Sized when first seen (a table behind another tab has no width to measure), and its window follows its height
                // (and when its box widens after that, a table narrower than the box fills it again: James, 2026-11-24,
                // Results on an ultrawide sat at the width it was first measured at)
                this._seen = new ResizeObserver(() => {
                    const fresh = !this._sized;
                    if (fresh) this._size();
                    // (narrower too: the room it was given goes back, down to what each column asks. James, 2026-12-18:
                    //  widened then narrowed, the columns stayed wide)
                    else if (Math.abs(this._scroll.clientWidth - (this._boxW || 0)) > 1) this._fill();
                    this._boxW = this._scroll.clientWidth;
                    this._render(fresh);
                });
                this._seen.observe(this._scroll);
            }
            // (placed again when the box or the table changes width; a `fill` table is its box's width)
            if (window.ResizeObserver && !this.hasAttribute('fill') && !this._banded && this.parentElement) {
                this._banded = new ResizeObserver(() => this._bandStart());
                this._banded.observe(this);
                this._banded.observe(this.parentElement);
            }
            this._refresh();
        }

        /**
         * Where the table starts (James, 2026-12-21: "Columns should be left aligned. as we add columns, or make wider, they grow to
         * the right"): the table starts where the band does, so its first column sits under the controls above it, and it
         * widens to the right. One wider than the band is centred, so it runs past the band evenly on both sides (James,
         * 2026-12-22: "once we spill over, I want it centered so it's even left and right"), down to the box's own edge,
         * before it scrolls.
         */
        _bandStart() {
            const box = this.parentElement;
            if (!box) return;
            const cs = getComputedStyle(box);
            const room = box.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
            const own = getComputedStyle(this);
            const band = Math.max(parseFloat(own.getPropertyValue('--dbmn-band')) || 1280, parseFloat(own.getPropertyValue('--band-fit')) || 0);
            const edge = Math.max(0, (room - band) / 2);
            const left = Math.floor(Math.max(0, Math.min(edge, (room - this.offsetWidth) / 2)));
            if (this._bandLeft !== left) { this._bandLeft = left; this.style.setProperty('--band-start', `${left}px`); }
            // Its own search line stays in the band whatever the rows do (James, 2026-12-21, Review's Requests: "why is
            // all columns all the way over to the left?"): moved back right by what the rows moved left, no wider than the band
            const back = Math.max(0, Math.floor(edge) - left);
            if (this._toolsBack !== back) { this._toolsBack = back; this.style.setProperty('--band-tools', `${back}px`); }
            const most = Math.floor(Math.min(band, room));
            if (this._toolsMost !== most) { this._toolsMost = most; this.style.setProperty('--band-tools-max', `${most}px`); }
        }

        disconnectedCallback() {
            if (this._seen) { this._seen.disconnect(); this._seen = null; }
            if (this._banded) { this._banded.disconnect(); this._banded = null; }
            this._totalCardClose();
        }

        set columns(list) {
            this._all = Array.isArray(list) ? list.filter(c => c && !own(c.id)) : [];
            // (`row-delete`: the row's number first, a bin on it to delete the row)
            if (this.getAttribute('row-delete') === 'end') this._all.push(this._gutterColumn());
            else if (this.hasAttribute('row-delete')) this._all.unshift(this._gutterColumn());
            // (`selectable`: a tick box first of all, to pick rows)
            if (this.hasAttribute('selectable')) this._all.unshift(this._pickColumn());
            this._keyCounts = null;
            this._columns = this._all.slice();
            // (the fields a search has asked the screen to add: asked again once the columns change)
            this._asked = new Set();
            this._sort = null;
            // A column given again keeps its width, measured or set (James, 2026-11-24: a filter click redrew Query's
            // headings and every column was measured again on the rows left: "the button moves"). Measured afresh only
            // when a column is new
            const was = this._widths || {}, wasSet = this._set || {};
            this._widths = {};
            this._set = {};
            this._all.forEach(c => { if (was[c.id] > 0) { this._widths[c.id] = was[c.id]; if (wasSet[c.id]) this._set[c.id] = true; } });
            this._sized = !this._sizedEmpty && this._columns.length > 0 && this._columns.every(c => this._widths[c.id] > 0);
            this._refresh();
        }
        get columns() { return this._columns.filter(c => !own(c.id)); }
        /** The rows with something in them (`add-row`: without the empty one last). */
        get filled() { return this._rows.filter(row => !this._rowEmpty(row)); }

        set rows(list) {
            this._before(Array.isArray(list) ? list.length - this._rows.length : 0);
            this._rows = Array.isArray(list) ? list : [];
            this._blankKeep();
            this._keyCounts = null;
            if (this._picked && this._picked.size) { const now = new Set(this._rows); this._picked.forEach(r => { if (!now.has(r)) this._picked.delete(r); }); }
            this._source = null;
            this._kinds = null;
            this._types = null;
            this._sized = this._sized && Object.keys(this._widths).length > 0;
            // Sized before it had any rows (they came later): sized again now there is something to measure
            if (this._sizedEmpty && this._rows.length) this._unsize();
            this._refresh();
        }
        get rows() { return this._rows; }
        /** The rows shown: what the search leaves, in the order shown (a screen's totals add these up). */
        get shownRows() { return this._view.map(i => this._rows[i]); }
        /** Rows given again; `older`: the new ones are older, at the far end from the newest (a log's
         *  earlier lines, asked for by scrolling to them): the view stays exactly where it is. */
        setRows(list, opts) {
            this._far = !!(opts && opts.older);
            // `kept`: the rows it had are given again as they were, the same objects (a live list that grew): the
            // rows on screen are left alone when they are still the rows there, and only the room around them changes
            this._kept = !!(opts && opts.kept);
            try { this.rows = list; } finally { this._far = false; this._kept = false; }
        }

        /** The rows the search shows, in the order shown (rows the page holds). */
        get shown() { return this._source ? [] : this._view.map(i => this._rows[i]); }

        /** Rows that stay with the screen: { total, page(start, count, { search, sort }) }. Asked for from the top. */
        set source(source) {
            this._source = source && typeof source.page === 'function' ? source : null;
            this._rows = [];
            this._view = [];
            // (a search waiting for its pause to ask: asked now, once)
            clearTimeout(this._searchTimer);
            if (this._source) this._again(false);
            else this._refresh();
        }
        get source() { return this._source; }

        /** The screen's rows changed: ask again. From the top, or `keep` the place (a live refresh). `total` when it is known. */
        reload(opts) {
            if (!this._source) return;
            const more = opts && typeof opts.total === 'number' ? opts.total - this._total : 0;
            if (opts && typeof opts.total === 'number') this._source.total = opts.total;
            if (opts && opts.keep) this._before(more);
            // (a search still waiting for its pause to ask: this is that asking, once)
            clearTimeout(this._searchTimer);
            this._again(!!(opts && opts.keep));
        }

        /** Something is looking (a search the screen runs): the search box's glass turns into the steps' spinner. */
        get busy() { return !!this._busy; }
        set busy(on) { this._busy = !!on; this._glass(); }
        _glass() {
            const glass = this._tools && this._tools.querySelector('.dbmn-table-glass');
            if (!glass) return;
            const on = this._busy || (!!this._source && this._fresh);
            if (glass.classList.contains('is-busy') === on) return;
            glass.classList.toggle('is-busy', on);
            this.toggleAttribute('aria-busy', on);
            if (window.Icons) window.Icons.setIcon(glass, on ? 'loader' : 'search');
        }

        redrawHeads() {
            if (!this._built) return;
            this._heads();
            // (an open filter menu takes the new counts, under its arrow drawn again)
            if (this._filterOpen) {
                const th = this._head && this._head.querySelector(`th[data-col="${CSS.escape(this._filterOpen)}"] .dbmn-head-btn`);
                if (th) { this._filterAnchor = th; th.setAttribute('aria-expanded', 'true'); }
                this._drawFilter();
            }
        }
        /**
         * A column brought into view, sideways (James, 2026-11-23: a column a search adds is
         * "brought into focus… scroll to right"). `id`: a column, or a key inside one (`data.lines.lot`
         * is the lines column's), whose heading is scrolled to; its heading is lit for a moment.
         */
        reveal(id) {
            if (!this._built || !id || !this._scroll) return;
            const ids = this._columns.map(c => c.id);
            let at = String(id);
            while (at && !ids.includes(at)) at = at.includes('.') ? at.slice(0, at.lastIndexOf('.')) : '';
            const th = at && this._head ? [...this._head.querySelectorAll('th[data-col]')].find(h => h.dataset.col === at) : null;
            if (!th) return;
            const box = this._scroll.getBoundingClientRect();
            const head = th.getBoundingClientRect();
            const sticky = [...this._head.querySelectorAll('th[data-pinned="true"]')].reduce((w, h) => Math.max(w, h.getBoundingClientRect().right - box.left), 0);
            if (head.right > box.right) this._scroll.scrollLeft += head.right - box.right + 8;
            else if (head.left < box.left + sticky) this._scroll.scrollLeft -= box.left + sticky - head.left + 8;
            th.classList.remove('is-revealed');
            void th.offsetWidth;
            th.classList.add('is-revealed');
            setTimeout(() => th.classList.remove('is-revealed'), 1600);
        }

        /**
         * Hidden characters shown (as Word's ¶), the whole table or none of it: in every text cell a faint
         * mark over each space (·), tab (→), line break (↵) and non-breaking space (°), a boxed code for a
         * character that draws nothing, and a grey "blank" for empty text. Drawing only: copy, search, sort
         * and the cell's detail keep the real text. A column's own `render` (a Node) or `cell` draws its own:
         * it may use DbmnTable.showSpecial, reading this.
         */
        set specialCharacters(on) {
            on = !!on;
            if (this._specialBtn) this._specialBtn.setAttribute('aria-pressed', String(on));
            if (on === !!this._special) return;
            this._special = on;
            if (this._table) this._table.classList.toggle('shows-special', on);
            if (this._built) this._render(true);
        }
        get specialCharacters() { return !!this._special; }

        /**
         * The ¶ toggle (#30: on every table with a search box, beside the search): a `.dbmn-toggle` with the
         * pilcrow, kept pressed while specialCharacters is on. A `searchable` table puts it beside its own box;
         * a screen whose own box searches the table (searchWith: the Console) puts it beside that box. A click
         * turns ¶ over and tells the screen: dbmn-table-special { on, auto: false }.
         */
        get specialToggle() {
            if (!this._specialBtn) {
                const b = make('button', 'dbmn-toggle dbmn-table-special');
                b.type = 'button';
                b.dataset.icon = 'pilcrow';
                b.title = 'Show hidden characters';
                b.setAttribute('aria-label', 'Show hidden characters');
                b.setAttribute('aria-pressed', String(!!this._special));
                if (window.Icons) window.Icons.setIcon(b, 'pilcrow');
                b.addEventListener('click', () => {
                    this.specialCharacters = !this._special;
                    this._tellSpecial(false);
                });
                this._specialBtn = b;
            }
            return this._specialBtn;
        }
        _tellSpecial(auto) {
            this.dispatchEvent(new CustomEvent('dbmn-table-special', { bubbles: true, detail: { on: !!this._special, auto } }));
        }
        /**
         * A `blank` search shows why a cell matched (#30): when some of the cells it found only look empty
         * (hidden characters, not truly empty), ¶ comes on by itself and says so, as Query's Results does when
         * the only differences are hidden characters. Once per search: turned off by hand, it stays off for it.
         * `rows`: the rows the search found that are in hand.
         */
        _whyBlank(rows) {
            const matcher = window.SearchMatcher;
            const text = this.search.trim();
            if (!text || !/blank/i.test(text) || this._special || !matcher || !matcher.looksBlankTest || this._blankShown === text) return;
            const test = matcher.looksBlankTest(matcher.parseSearchExpression(text), this._searchColumns());
            if (!test) return;
            const read = this._readField();
            if (!(rows || []).some(row => row && test(row, read))) return;
            this._blankShown = text;
            this.specialCharacters = true;
            this._tellSpecial(true);
            if (window.DbmnToast && window.DbmnToast.info) window.DbmnToast.info('Hidden characters shown: some of the cells your blank search found are not empty, only hidden characters.');
        }

        /** A row of totals under the rows, by column id, from the screen. */
        set totals(map) {
            this._totals = map && typeof map === 'object' ? map : null;
            if (this._built) this._feet();
        }
        get totals() { return this._totals; }

        /** What a screen saves of the table: the order, the hidden columns, the widths the user set, the sort. */
        get layout() {
            const shown = this._columns.map(c => c.id).filter(id => !own(id));
            const widths = {};
            Object.keys(this._set).forEach(id => { if (this._widths[id]) widths[id] = this._widths[id]; });
            // (the columns removed from a column's records, as `<column>.<key>`)
            const recordHidden = [];
            Object.keys(this._subHidden).forEach(id => Object.keys(this._subHidden[id]).forEach(key => recordHidden.push(`${id}.${key}`)));
            return { order: shown, hidden: this._all.map(c => c.id).filter(id => !own(id) && !shown.includes(id)), widths, sort: this._sort ? { id: this._sort.id, dir: this._sort.dir } : null, recordHidden, recordsWide: [...this._wide] };
        }
        /** Every shown column's width as drawn now (set by hand or not): what a screen taking this one's place starts from. */
        get widths() {
            const out = {};
            this._columns.forEach(c => { if (!own(c.id) && this._widths[c.id] > 0) out[c.id] = Math.round(this._widths[c.id]); });
            return out;
        }
        set layout(saved) {
            const l = saved || {};
            const hidden = Array.isArray(l.hidden) ? l.hidden : [];
            const order = Array.isArray(l.order) ? l.order : [];
            const place = id => { const at = order.indexOf(id); return at < 0 ? order.length : at; };
            // (a column the saved layout does not know keeps its place after the ones it does)
            this._columns = this._all.filter(c => !hidden.includes(c.id)).map((c, i) => ({ c, i })).sort((a, b) => place(a.c.id) - place(b.c.id) || a.i - b.i).map(x => x.c);
            if (!this._columns.length) this._columns = this._all.slice();
            Object.keys(l.widths || {}).forEach(id => {
                const w = Number(l.widths[id]);
                if (w > 0 && this._all.some(c => c.id === id)) { this._widths[id] = Math.round(w); this._set[id] = true; }
            });
            this._sort = l.sort && l.sort.id && this._all.some(c => c.id === l.sort.id) ? { id: l.sort.id, dir: l.sort.dir === 'desc' ? 'desc' : 'asc' } : null;
            // Columns whose records open full width
            if (Array.isArray(l.recordsWide)) this._wide = new Set(l.recordsWide.filter(id => this._all.some(c => c.id === id)));
            // Columns removed from a column's records: `<column>.<key>`, by the longest column id it starts with
            if (Array.isArray(l.recordHidden)) {
                this._subHidden = {};
                const ids = this._all.map(c => c.id).sort((a, b) => b.length - a.length);
                l.recordHidden.forEach(path => {
                    const id = ids.find(c => String(path).startsWith(`${c}.`));
                    if (id) (this._subHidden[id] = this._subHidden[id] || {})[String(path).slice(id.length + 1)] = true;
                });
            }
            this._refresh();
            this._recolour();
        }

        /** `saved-searches`: the saved searches its ★ offers ([{ name, text }]: the screen's list, kept where the table is). */
        get savedSearches() { return this._saved ? this._saved.searches : (this._savedList || []); }
        set savedSearches(list) {
            this._savedList = Array.isArray(list) ? list : [];
            if (this._saved) this._saved.searches = this._savedList;
        }
        /** What the search box holds (the table's own, or the screen's); set it to search from script. */
        set search(text) { const input = this._box(); if (input) { input.value = text || ''; this._searched(); if (this._saved) this._saved.refresh(); } }
        get search() { const input = this._box(); return input ? input.value : ''; }
        /** The search in words ("Reading this as: placed (date) after 12 Nov 2026"), for a screen that says it by its own box. */
        get reads() { return this._reading(this.search); }
        /**
         * The columns a search the screen runs itself filters (a box the table does not own: Query's
         * Results), by id: their headings show the funnel, and its click is the screen's
         * (`dbmn-table-unfilter`, { id }). null: the table's own box says.
         */
        set filtered(ids) { this._filtered = Array.isArray(ids) ? ids.slice() : null; this._refunnel(); }
        get filtered() { return Array.isArray(this._filtered) ? this._filtered.slice() : null; }
        /** The headings drawn again when the columns the search filters change. */
        _refunnel() {
            const key = [...this._filteredIds()].sort().join('\u0001');
            if (key === (this._funnelKey || '')) return;
            this._funnelKey = key;
            if (this._head && this._columns && this._columns.length) this._heads();
        }

        /** The screen's own search box searches this table, with the @column suggestions. `mirror`: its coloured copy, when it has one. */
        searchWith(input, mirror) {
            if (!input || this._outer === input) return;
            this._outer = input;
            this._outerMirror = mirror || null;
            input.addEventListener('input', () => this._searched());
            this._suggest(input);
        }
        /** The search box in use: the screen's, else the table's own when it shows one. */
        _box() { return this._outer || (this.hasAttribute('searchable') ? this._input : null); }
        _suggest(input) {
            const matcher = window.SearchMatcher;
            if (!matcher || !matcher.attachColumnSuggest) return;
            matcher.attachColumnSuggest({
                input,
                types: (heading, path) => this._typeOf(heading, path),
                // (every column searched, shown or not, and the screen's hidden fields: `@` suggests them all)
                headings: () => listedOf(this._searchColumns()),
                hidden: () => this._unseenNames(),
                // (of those, the ones a search for adds: the table's own hidden columns, and the fields the screen adds)
                adds: () => listedOf(this._addable()),
                // `@column.` lists the keys inside that column's nested data (of the rows in hand)
                keys: (heading, path) => matcher.nestedKeysFor(this._source ? this._inHand() : this._rows, this._all.map(c => ({ id: c.id, name: c.name || c.id })), heading, path, (row, id) => row[id]),
                // `@column=` lists the values it holds, most first, among the rows the rest of the search finds
                values: (heading, rest) => this._valuesFor(heading, rest),
                // "Paste a list…": a window takes the values (James, 2026-12-22: "here's your list")
                ...(window.DbmnModal ? { list: ask => this._pasteList(ask) } : {})
            });
        }
        /** The column a search heading names (its name, or a name it answers to), or undefined. */
        _columnNamed(heading) {
            const low = String(heading).toLowerCase();
            return this._all.find(c => !own(c.id) && namesOf(searchedOf(c)).some(n => String(n).toLowerCase() === low))
                || (this._fields || []).find(f => namesOf([fieldSearched(f)]).some(n => String(n).toLowerCase() === low));
        }
        /**
         * A column's values for the search box's list: [{ value, count, label }], most first (200 at most),
         * among the rows `rest` (the search without the term being typed) finds. The screen's own when it
         * pages its rows in (`valuesOf`, set by the screen; it may answer later, then the list is drawn again).
         */
        _valuesFor(heading, rest) {
            if (this._source) return typeof this.valuesOf === 'function' ? (this.valuesOf(heading, rest) || []) : [];
            const column = this._columnNamed(heading);
            const matcher = window.SearchMatcher;
            if (!column || !matcher) return [];
            const rows = this._rows;
            const key = `${column.id}\u0000${rest || ''}`;
            const kept = this._valuesKept;
            // (counted already, or being counted: the list is drawn again when they are)
            if (kept && kept.rows === rows && kept.length === rows.length && kept.key === key) return kept.list || [];
            const job = { rows, length: rows.length, key, list: null };
            this._valuesKept = job;
            const read = this._readField();
            const terms = rest ? matcher.parseSearchExpression(rest) : null;
            const columns = rest ? this._searchColumns() : null;
            const counts = new Map();
            // (and how many cells are blank, null or missing: the box offers those words only when there are some)
            const words = Object.keys(matcher.CELL_WORDS || {});
            const wordCounts = words.map(() => 0);
            let all = 0;
            let i = 0;
            // (counted for a while: true when every row is)
            const countFor = until => {
                while (i < rows.length && performance.now() < until) {
                    const end = Math.min(rows.length, i + 500);
                    for (; i < end; i++) {
                        const row = rows[i];
                        if (this._isBlank(row)) continue;   // (the empty last row holds no value, blank or not)
                        if (terms && !matcher.matchesRow(terms, row, columns, read)) continue;
                        all++;
                        const v = read(row, column.id);
                        for (let w = 0; w < words.length; w++) if (matcher.CELL_WORDS[words[w]].test(v)) wordCounts[w]++;
                        // (nested data and blanks are left to the words after them: blank, null, missing)
                        if (v === null || v === undefined || typeof v === 'object') continue;
                        const text = String(v);
                        if (text.trim() !== '') counts.set(text, (counts.get(text) || 0) + 1);
                    }
                }
                return i >= rows.length;
            };
            const done = () => {
                job.list = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 200)
                    .map(([value, n]) => ({ value, count: n, label: `${count(n)} · ${share(n, all)}` }))
                    .concat(words.map((word, w) => ({ word, count: wordCounts[w], label: count(wordCounts[w]) })));
            };
            if (rows.length <= SEARCH_AT_ONCE) { countFor(Infinity); done(); return job.list; }
            // Many rows: counted in slices after the key, so typing is never held; the list is drawn again then
            const slice = () => {
                if (this._valuesKept !== job) return;
                if (rows !== this._rows) { this._valuesKept = null; return; }
                if (!countFor(performance.now() + SEARCH_SLICE_MS)) { setTimeout(slice, 0); return; }
                done();
                const box = this._box();
                if (box) box.dispatchEvent(new Event('dbmn-suggest-refresh'));
            };
            setTimeout(slice, 0);
            return [];
        }
        /**
         * The "Paste a list…" window: a table of one column to paste into (James, 2026-12-22: "a one column table
         * that we can paste into and it just automatically separates the values"). A paste in any shape (lines, tabs,
         * commas…) becomes a value a row, repeats once; beside each, how many rows hold it, or "not found".
         * Resolves the values, or null when closed.
         */
        async _pasteList(ask) {
            const matcher = window.SearchMatcher;
            const column = this._columnNamed(ask.column);
            const exact = ask.op === '==' || ask.op === '!==';
            const name = column ? (column.name || column.id) : ask.column;
            // (what the column holds, once: how many rows hold each value; none for a table the screen pages in)
            let held = null;
            if (!this._source && column) {
                const read = this._readField();
                held = new Map();
                for (const row of this._rows) {
                    const v = read(row, column.id);
                    if (v === null || v === undefined || typeof v === 'object') continue;
                    const text = exact ? String(v) : String(v).toLowerCase();
                    held.set(text, (held.get(text) || 0) + 1);
                }
            }
            const rowsOf = v => (held ? held.get(exact ? v : String(v).toLowerCase()) || 0 : null);
            const body = document.createElement('div');
            body.className = 'dbmn-list-paste';
            const grid = document.createElement('dbmn-table');
            grid.className = 'dbmn-list-paste-table';
            ['editable', 'add-row', 'row-delete', 'fill'].forEach(a => grid.setAttribute(a, ''));
            grid.columns = [{ id: 'v', name }].concat(held ? [{
                id: 'n', name: 'rows', editable: false,
                render: (_, row) => { const v = String(row.v || '').trim(); if (!v) return ''; const n = rowsOf(v); return n ? count(n) : 'not found'; },
                cell: (td, _, row) => { const v = String(row.v || '').trim(); td.classList.toggle('dbmn-list-paste-gone', !!v && !rowsOf(v)); }
            }] : []);
            const says = document.createElement('div');
            says.className = 'dbmn-list-paste-says';
            body.append(grid, says);
            const valuesNow = () => matcher.pastedValues(grid.rows.map(r => String(r.v == null ? '' : r.v)).join('\n'));
            const tell = () => {
                const values = valuesNow();
                says.textContent = '';
                if (!values.length) { says.textContent = 'Paste the values: from a spreadsheet, a grid, an email; split by lines, tabs or commas'; return; }
                const parts = [`${count(values.length)} value${values.length === 1 ? '' : 's'}`];
                const missing = held ? values.filter(v => !rowsOf(v)) : [];
                if (held) {
                    const rows = values.reduce((n, v) => n + rowsOf(v), 0);
                    parts.push(`${count(values.length - missing.length)} found in ${count(rows)} row${rows === 1 ? '' : 's'}`);
                }
                says.append(document.createTextNode(parts.join(' · ')));
                if (missing.length) {
                    const gone = document.createElement('span');
                    gone.className = 'dbmn-list-paste-missing';
                    gone.textContent = ` · ${count(missing.length)} not found`;
                    says.append(gone);
                    // (copied by the app's one way to copy, which works in VS Code too)
                    if (window.DbmnClipboard) {
                        const copy = document.createElement('button');
                        copy.type = 'button';
                        copy.className = 'dbmn-list-paste-copy';
                        copy.textContent = 'Copy them';
                        copy.addEventListener('click', () => {
                            Promise.resolve(window.DbmnClipboard.writeText(missing.join('\n'))).then(ok => { copy.textContent = ok ? 'Copied' : 'Copy failed'; });
                        });
                        says.append(copy);
                    }
                }
            };
            // The values as rows: split, repeats once, an empty row to type in when there are none
            const lay = values => {
                grid.rows = (values.length ? values : ['']).map(v => ({ v }));
                tell();
            };
            lay(ask.values || []);
            // A paste: split into rows where the held cell is (in place of it), whatever it was split by
            grid.addEventListener('dbmn-table-paste', event => {
                event.preventDefault();
                const cells = grid.rows.map(r => String(r.v == null ? '' : r.v));
                const at = grid.held ? Math.max(0, grid.rows.indexOf(grid.held.row)) : cells.length;
                cells.splice(at, grid.held ? 1 : 0, event.detail.text);
                lay(matcher.pastedValues(cells.join('\n')));
            });
            // A value typed with commas or tabs in it: split too; any other change, counted again
            grid.addEventListener('dbmn-table-edit', event => {
                const split = (event.detail.changes || []).some(ch => /[\t\n,;|]/.test(String(ch.value)));
                setTimeout(() => (split ? lay(valuesNow()) : tell()), 0);
            });
            grid.addEventListener('dbmn-table-rows', () => setTimeout(tell, 0));
            // (the first cell held, so Ctrl+V goes straight in, once the window has placed its focus)
            setTimeout(() => { if (typeof grid.select === 'function' && grid.isConnected) grid.select(0, 'v'); }, 60);
            // (and a paste anywhere else in the window, its buttons say, joins the grid at its end)
            const elsewhere = event => {
                if (event.defaultPrevented || !body.isConnected || grid.contains(event.target)) return;
                const text = event.clipboardData ? event.clipboardData.getData('text/plain') : '';
                if (!text) return;
                event.preventDefault();
                lay(matcher.pastedValues(grid.rows.map(r => String(r.v == null ? '' : r.v)).concat([text]).join('\n')));
            };
            document.addEventListener('paste', elsewhere);
            const out = await window.DbmnModal.show({
                title: `Filter ${name} by a list`,
                body,
                actions: [{ id: 'cancel', label: 'Cancel', variant: 'secondary' }, { id: 'filter', label: 'Filter', variant: 'primary' }]
            });
            document.removeEventListener('paste', elsewhere);
            if (!out || out.actionId !== 'filter') return null;
            return valuesNow();
        }
        /** What kind of column a heading names (or a key inside it), for the search box: the screen's word, else what its values are. */
        _typeOf(heading, path) {
            const matcher = window.SearchMatcher;
            const low = String(heading).toLowerCase();
            const inside = path && path.length;
            // (a name the screen gave its kind with: Query's columns, whose kind the host knows)
            const said = inside ? null : this._all.filter(c => !own(c.id)).flatMap(searchedOf).find(x => x.type && namesOf([x]).some(n => String(n).toLowerCase() === low));
            if (said) return said.type;
            const column = this._all.find(c => !own(c.id) && namesOf(searchedOf(c)).some(n => String(n).toLowerCase() === low))
                || (this._fields || []).find(f => namesOf([fieldSearched(f)]).some(n => String(n).toLowerCase() === low));
            if (!column || !matcher || !matcher.typeOfValues) return '';
            if (!inside && column.type) return column.type;
            if (!inside && column.numbers) return 'number';
            const key = `${column.id}.${(path || []).join('.')}`;
            if (!this._types) this._types = {};
            if (this._types[key] === undefined) {
                const rows = (this._source ? this._inHand() : this._rows).slice(0, 200);
                const read = this._readField();
                let values = rows.map(row => (row ? read(row, column.id) : null));
                // (a key inside nested data: the values under it, whichever record they are in)
                (path || []).forEach(part => {
                    const want = part.toLowerCase();
                    const next = [];
                    const dig = v => {
                        if (Array.isArray(v)) v.forEach(dig);
                        else if (v && typeof v === 'object') Object.keys(v).forEach(k => { if (k.toLowerCase() === want) next.push(v[k]); });
                    };
                    values.forEach(dig);
                    values = next;
                });
                if (!rows.length) return '';
                this._types[key] = matcher.typeOfValues(values);
            }
            return this._types[key];
        }
        /** The search in words, under the box: "Reading this as: placed (date) after 12 Nov 2026". */
        _reading(text, columns) {
            const matcher = window.SearchMatcher;
            const cols = columns || this._searchColumns();
            return matcher && matcher.describeSearch ? matcher.describeSearch(text, namesOf(cols), (heading, path) => this._typeOf(heading, path), undefined, unseenOf(cols, namesOf)) : '';
        }
        /** The box coloured: what it names, told apart as shown, not shown, or no column (one look at the columns per key). */
        _colour(mirror, text, columns) {
            if (!window.SearchMatcher || !mirror) return;
            window.SearchMatcher.renderHighlight(mirror, text, namesOf(columns), unseenOf(columns, namesOf));
        }
        _inHand() {
            const rows = [];
            this._pages.forEach(page => { if (rows.length < 2000) rows.push(...page); });
            return rows;
        }

        _build() {
            // (the design system's search line, .dbmn-toolbar: the same CSS as every screen's)
            this._tools = make('div', 'dbmn-table-tools dbmn-toolbar');
            const container = make('div', 'search-container');
            const wrapper = make('div', 'search-input-wrapper');
            const glass = make('span', 'search-icon-inset dbmn-table-glass');
            glass.setAttribute('aria-hidden', 'true');
            glass.dataset.icon = 'search';
            this._mirror = make('div', 'search-input-mirror');
            this._mirror.setAttribute('aria-hidden', 'true');
            this._input = make('input', 'search-input');
            this._input.type = 'text';
            this._input.spellcheck = false;
            this._input.autocomplete = 'off';
            this._input.placeholder = this.getAttribute('placeholder') || 'Search rows, or @column=value';
            this._input.setAttribute('aria-label', `Search ${this.getAttribute('label') || 'the rows'}`);
            wrapper.append(glass, this._mirror, this._input);
            // (¶ just right of the search, in its line, as tall as the box: #30, dbmn-table.css)
            container.append(wrapper, ...(this.hasAttribute('searchable') ? [this.specialToggle] : []));
            this._count = make('span', 'search-results dbmn-table-count');
            this._count.setAttribute('role', 'status');
            this._tools.append(container, ...(this._extraTools || []), this._count);
            // `saved-searches`: the box's ★ beside it (shared/dbmn-saved-searches.js), for a table with its own box
            // (James, 2026-11-23: "that saved search should be everywhere where we have a search box"). The screen
            // keeps the list: savedSearches = [{ name, text }], and dbmn-saved-change tells it of a change
            if (this.hasAttribute('saved-searches') && window.customElements && customElements.get('dbmn-saved-searches')) {
                // (inside the box at its right end, star only: the one look in every screen, James 2026-11-23)
                this._saved = document.createElement('dbmn-saved-searches');
                this._saved.className = 'search-box-saved';
                wrapper.append(this._saved);
                this._saved.input = this._input;
                if (this._savedList) this._saved.searches = this._savedList;
            }
            // What the search is read as, in words, under the box (only while it asks something of a column)
            this._reads = make('div', 'form-hint dbmn-table-reads');
            this._reads.setAttribute('role', 'status');
            this._reads.hidden = true;

            this._scroll = make('div', 'table-container dbmn-table-scroll');
            this._table = make('table', 'data-table dbmn-table-grid' + (this._special ? ' shows-special' : ''));
            if (this.hasAttribute('label')) this._table.setAttribute('aria-label', this.getAttribute('label'));
            this._cols = make('colgroup');
            this._head = make('thead');
            this._above = make('tbody', 'dbmn-table-spacer');
            this._body = make('tbody', 'dbmn-table-body');
            this._below = make('tbody', 'dbmn-table-spacer');
            this._above.setAttribute('aria-hidden', 'true');
            this._below.setAttribute('aria-hidden', 'true');
            this._foot = make('tfoot', 'dbmn-table-foot');
            this._table.append(this._cols, this._head, this._above, this._body, this._below, this._foot);
            this._scroll.append(this._table);
            this.replaceChildren(this._tools, this._reads, this._scroll);
            if (window.Icons) window.Icons.injectIcons(this._tools);

            const matcher = window.SearchMatcher;
            this._input.addEventListener('input', () => this._searched());
            if (matcher && matcher.followScroll) matcher.followScroll(this._input, this._mirror);
            this._suggest(this._input);

            this._scroll.addEventListener('scroll', () => { this._render(false); this._scrolledBy(); }, { passive: true });
            this._head.addEventListener('click', event => {
                const th = event.target.closest('th');
                if (!th) return;
                if (event.target.closest('.col-hide-btn')) {
                    if (th.dataset.group !== undefined && th.dataset.col === undefined) this._removeUnit(this._unitOf(th));
                    else this._remove(this._indexOf(th));
                    return;
                }
                const column = this._columns[this._indexOf(th)];
                if (column && event.target.closest('.col-sort-btn')) {
                    const dir = this._sort && this._sort.id === column.id ? this._sort.dir : '';
                    // One way, the other, then as the rows were given
                    this._sortBy(column, dir === '' ? 'asc' : dir === 'asc' ? 'desc' : null);
                }
            });
            this._head.addEventListener('contextmenu', event => {
                const th = event.target.closest('th');
                if (th) this._menu(event, th);
            });
            this._body.addEventListener('click', event => {
                if (this._nestClick(event)) return;
                // `selectable`: a click on a row (or its box) picks it
                if (this._pickClick(event)) return;
                // Editable: the press on the cell (mousedown) has opened it for typing already
                if (this._editClick(event)) return;
                const td = event.target.closest('td.cell-expandable');
                if (!td) { this._rowEvent('dbmn-table-row', event); return; }
                if (!window.CellDetail || String(window.getSelection())) return;
                const column = this._columns[td.cellIndex];
                // (a screen's cell may name itself better than its column: "SO-1: qty · BL")
                window.CellDetail.open(td.dataset.full || td.textContent, { title: td.dataset.title || (column ? column.name || column.id : undefined) });
            });

            // (a value only cut off by its column's width is not a link: the column widens to show it,
            // and the pointer on it shows it whole; only a long, many-line or structured value opens)

            // A right-click on a row is the screen's (its record, its menu), when it listens for it
            this._body.addEventListener('contextmenu', event => this._rowEvent('dbmn-table-row-menu', event));
            // A double-click on a row: the screen's Open (a picker's Add), when the screen takes it (preventDefault);
            // else the cell's whole value is selected and kept, to copy (James, 2026-12-22: "the text selection
            // disappears and I can't copy it"). A double-click alone stops at a dash: SKU-WOOF-001 is one value
            this._body.addEventListener('dblclick', event => {
                if (this._editable() || !window.getSelection) return;
                const selection = window.getSelection();
                const picked = selection.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
                selection.removeAllRanges();
                const told = this._rowEvent('dbmn-table-row-open', event);
                if (told && told.defaultPrevented) return;
                const td = event.target.closest('td');
                if (!td || !this._body.contains(td) || td.classList.contains('has-nested') || event.target.closest('button, a, input, select, textarea')) {
                    if (picked) selection.addRange(picked);
                    return;
                }
                const whole = document.createRange();
                whole.selectNodeContents(td);
                selection.addRange(whole);
            });

            const head = window.ColumnHead;
            if (head) {
                // A column's right edge sizes it; a group's sizes its columns, evenly
                const own = th => th.dataset.col !== undefined;
                head.attachResize(this._head, {
                    canResize: th => !!this._sized && (own(th) || th.dataset.group !== undefined),
                    widthOf: th => th.getBoundingClientRect().width,
                    setWidth: (th, width) => (own(th) ? this._setWidth(this._indexOf(th), width) : this._setGroupWidth(th, width)),
                    done: (th, width) => {
                        if (own(th)) this._tell('resized', { id: th.dataset.col, width });
                        else this._groupColumns(th).forEach(c => this._tell('resized', { id: c.id, width: this._widths[c.id] }));
                    },
                    fit: th => (own(th) ? this._fit(this._indexOf(th)) : this._groupColumns(th).forEach(c => this._fit(this._columns.indexOf(c))))
                });
            }
            if (window.ColumnDrag) {
                this._drag = window.ColumnDrag.attach({
                    table: this._table,
                    scroller: this._scroll,
                    canDrag: (th, event) => !!event.target.closest('.column-name.is-movable') && !this._fresh,
                    // Grouped or pinned columns: the places are the groups and the single columns, and a
                    // pinned one never moves (nor anything past it); the table draws itself again on a move
                    units: th => (this._leveled() ? this._levelUnits(th) : this._grouped() ? this._dragUnits() : this._plainUnits(th)),
                    fixed: th => th.dataset.pinned === 'true',
                    onMove: (from, to) => (this._leveled() ? this._movedLevel(from, to) : this._grouped() ? this._movedUnit(this._freeAt(from), this._freeAt(to)) : this._moved(from, to)),
                    // (let go well outside its own: the screen says where it can go)
                    onOutside: () => { if (this._held) this.dispatchEvent(new CustomEvent('dbmn-table-outside', { bubbles: true, detail: { id: this._held.id } })); },
                    // (a press that moved nothing is a click or a right-click: nothing is drawn again, so a menu just opened stays)
                    onEnd: () => {
                        if (!this._dragged) return;
                        const id = this._dragged;
                        this._dragged = null;
                        this._heads();
                        this._render(true);
                        this._tell('moved', { id, to: this._columns.findIndex(c => c.id === id) });
                    }
                });
            }
            this._built = true;
            if (this.hasAttribute('editable')) this._editInit();
        }

        /** Everything again: the columns or the rows changed. */
        _refresh() {
            if (!this._built || !this.isConnected) return;
            // (made editable after it was built: the formula builder, once its rows say they can be typed into)
            if (this.hasAttribute('editable')) this._editInit();
            this._tools.hidden = !this.hasAttribute('searchable');
            this._heads();
            // Many rows given while the box holds a search (a live list): searched a little at a
            // time, as when typing. The rows on screen stay, where they are, until it is done
            if (!this._source && this._rows.length > SEARCH_AT_ONCE && this._terms()) {
                this._stale = true;
                if (!this._sized) this._size();
                this._searchInSlices(true);
                return;
            }
            this._apply();
            if (!this._sized) this._size();
            // (set before it was on the page: the first page is asked for now)
            if (this._source && this._fresh) this._ask(0);
            this._render(true);
            if (!this._source) this._after();
        }

        /* ── A live list: following the newest rows ── */

        _edge() { const at = this.getAttribute('follow'); return at === null ? '' : at === 'bottom' ? 'bottom' : 'top'; }
        get following() { return !!this._edge() && this._following; }
        set following(on) {
            this._following = !!on;
            if (this._following) { this._unseen = 0; this._toEdge(); }
            this._tellFollow();
        }
        _tellFollow() {
            this.dispatchEvent(new CustomEvent('dbmn-table-follow', { bubbles: true, detail: { following: this.following, unseen: this._unseen } }));
        }
        /** Moves the view without it counting as the user scrolling. */
        _hold(move) {
            this._holding = true;
            move();
            requestAnimationFrame(() => { this._holding = false; });
        }
        _toEdge() {
            if (!this._built) return;
            const s = this._scroll;
            this._hold(() => { s.scrollTop = this._edge() === 'bottom' ? s.scrollHeight : 0; });
            this._render(false);
        }
        /** New rows are about to be shown (`more` of them): note where the view is, to keep it there or follow. */
        _before(more) {
            if (!this._edge() || !this._built) { this._pending = null; return; }
            const s = this._scroll;
            // (scrolled away since the last rows, its scroll event not yet heard: it has stopped following)
            if (this._following && !this._atEdge()) this._following = false;
            this._pending = { more: Math.max(0, more), top: s.scrollTop, fromBottom: s.scrollHeight - s.scrollTop, far: !!this._far };
        }
        /** The new rows are drawn: at the newest while following, else exactly where it was, the new ones counted. */
        _after() {
            const was = this._pending;
            this._pending = null;
            if (!was || !this._edge()) return;
            const s = this._scroll;
            // Older rows, at the far end: nothing on screen moves, and nothing new to count
            if (was.far) { this._hold(() => { s.scrollTop = was.top; }); this._render(false); return; }
            if (this._following) this._toEdge();
            else {
                this._unseen += was.more;
                // New rows at the top push the rest down: the view goes down with them
                this._hold(() => { s.scrollTop = this._edge() === 'top' ? s.scrollHeight - was.fromBottom : was.top; });
                this._render(false);
            }
            this._tellFollow();
        }
        _atEdge() {
            const s = this._scroll;
            return this._edge() === 'bottom' ? s.scrollHeight - s.scrollTop - s.clientHeight < 30 : s.scrollTop <= 30;
        }
        /** The user scrolled: away from the newest stops following, back to it starts again. */
        _scrolledBy() {
            if (this._holding || !this._edge()) return;
            const at = this._atEdge();
            if (at === this._following) return;
            this._following = at;
            if (at) this._unseen = 0;
            this._tellFollow();
        }

        /* ── Rows that stay with the screen ── */

        /** Ask again: what is in hand is let go, and the first page asked for. The rows drawn stay until it lands. */
        _again(keep) {
            this._gen += 1;
            // In place (a column taken out, a live refresh): the rows in hand are shown until their
            // new ones land, page by page, so nothing on screen goes blank meanwhile. From the top: let go
            if (keep) { const was = new Map(this._was); this._pages.forEach((rows, page) => was.set(page, rows)); this._was = was; }
            else this._was = new Map();
            this._pages.clear();
            this._asked.clear();
            // (where an open row now sits is not known until its page is in: it closes)
            this._open.clear();
            this._fresh = true;
            this._glass();
            this._keep = keep;
            if (typeof this._source.total === 'number') this._total = this._source.total;
            if (this._built && this.isConnected) { this._ask(0); if (!this._head.firstChild) this._refresh(); }
        }
        _ask(page) {
            if (this._asked.has(page) || this._pages.has(page)) return;
            this._asked.add(page);
            const gen = this._gen;
            let answer;
            try { answer = this._source.page(page * PAGE, PAGE, { search: this.search.trim(), sort: this._sort ? { id: this._sort.id, dir: this._sort.dir } : null }); }
            catch (error) { answer = Promise.reject(error); }
            Promise.resolve(answer).then(got => {
                if (gen !== this._gen) return;   // asked again since: this answer is of rows no longer wanted
                this._asked.delete(page);
                this._was.delete(page);
                this._pages.set(page, Array.isArray(got) ? got : (got && Array.isArray(got.rows) ? got.rows : []));
                if (got && typeof got.total === 'number') this._total = got.total;
                if (got && !Array.isArray(got)) this._of = typeof got.of === 'number' ? got.of : null;
                this._landed(page);
            }, () => { if (gen === this._gen) this._asked.delete(page); });
        }
        _landed(page) {
            if (this._fresh) {
                if (page !== 0) return;
                this._fresh = false;
                this._glass();
                this._sorting = false;
                this._kinds = null;
                this._types = null;
                this._heads();   // (a sort's clock is its arrow again)
                this._apply();
                if (!this._sized || this._sizedEmpty) { this._unsize(); this._size(); }
                const kept = this._keep;
                if (!this._keep) this._scroll.scrollTop = 0;
                this._keep = false;
                this._rendered = { start: -1, end: -1 };
                this._render(true);
                if (kept) this._after();
                // (a `blank` search: ¶ on when some cells it found only look empty, of the first page)
                this._whyBlank(this._pages.get(0));
                return;
            }
            this._rendered = { start: -1, end: -1 };
            this._render(true);
        }
        /** Row `i` of the rows shown; while its page is on its way, the row there before (asked again in place), else undefined. */
        _rowAt(i) {
            if (!this._source) return this._rows[this._view[i]];
            const page = Math.floor(i / PAGE);
            const got = this._pages.get(page);
            if (!got) {
                this._ask(page);
                const was = this._was.get(page);
                return was ? was[i - page * PAGE] : undefined;
            }
            return got[i - page * PAGE];
        }
        _length() { return this._source ? this._total : this._view.length; }

        /** Whether a column sorts as numbers (0 to 1) or as text (A to Z): what the screen said, else what its values are. */
        _numbers(column) {
            if (!column) return false;
            if (column.numbers !== undefined) return !!column.numbers;
            if (!this._kinds) this._kinds = {};
            if (this._kinds[column.id] === undefined) {
                const rows = this._source ? (this._pages.get(0) || []) : this._rows;
                let seen = 0, numbers = 0;
                for (let i = 0; i < rows.length && seen < 200; i++) {
                    const value = rows[i] ? rows[i][column.id] : null;
                    if (value === null || value === undefined || value === '') continue;
                    seen += 1;
                    if (typeof value === 'number' || typeof value === 'boolean') numbers += 1;
                }
                if (!rows.length) return false;   // (nothing to look at yet: asked again when there is)
                this._kinds[column.id] = seen > 0 && numbers === seen;
            }
            return this._kinds[column.id];
        }

        /** Tell the screen what changed about the columns, with the layout as it now stands. */
        _tell(change, more) {
            this._recolour();
            this.dispatchEvent(new CustomEvent('dbmn-table-layout', { bubbles: true, detail: Object.assign({ change, layout: this.layout }, more || {}) }));
        }
        /** Measured widths are measured again (the ones the user set stay). */
        _unsize() {
            Object.keys(this._widths).forEach(id => { if (!this._set[id]) delete this._widths[id]; });
            this._sized = false;
            this._sizedEmpty = false;
        }

        /* ── Units: a group of columns, or a column on its own ── */

        _grouped() { return this._columns.some(c => c.group || c.pinned); }

        /* ── Levels: a column moves only among its own (`within`: the objects it sits in) ── */

        _leveled() { return this._columns.some(c => Array.isArray(c.within) && c.within.length); }
        /**
         * The places a column can take: the columns beside it in the same object, each one, or a
         * run of them that sit in an object inside it (moved past as one). Its heading first.
         */
        _levelUnits(th) {
            const i = this._indexOf(th);
            const column = this._columns[i];
            if (!column) return [];
            const path = column.within || [];
            // (a pinned column is no place to move to, and nothing moves past it)
            const inside = c => !c.pinned && path.every((p, k) => (c.within || [])[k] === p);
            let a = i, b = i;
            while (a > 0 && inside(this._columns[a - 1])) a--;
            while (b < this._columns.length - 1 && inside(this._columns[b + 1])) b++;
            const places = [];
            for (let k = a; k <= b; k++) {
                const key = (this._columns[k].within || [])[path.length];
                const last = places[places.length - 1];
                if (key !== undefined && last && last.key === key) last.at.push(k);
                else places.push({ key, at: [k] });
            }
            const rows = Array.from(this._body.rows).filter(r => r.cells.length === this._columns.length);
            const units = places.map(place => {
                const heads = place.at.map(k => this._head.querySelector(`th[data-col="${CSS.escape(this._columns[k].id)}"]`));
                // (its headings move with it too, the first one included: all of an object's columns slide as one)
                const cells = heads.filter(Boolean);
                place.at.forEach(k => rows.forEach(r => cells.push(r.cells[k])));
                // (as wide as all its columns: the drag measures its places by them)
                const first = heads[0], last = heads[heads.length - 1];
                const left = first ? first.offsetLeft : 0;
                const width = last ? last.offsetLeft + last.offsetWidth - left : 0;
                return { head: first, cells, ids: place.at.map(k => this._columns[k].id), left, width };
            }).filter(u => u.head);
            this._held = { id: column.id, units };
            return units;
        }
        /** A place among its own taken: its columns go before (or after) the ones there. */
        _movedLevel(from, to) {
            const units = this._held ? this._held.units : [];
            const moving = units[from], target = units[to];
            if (!moving || !target || from === to) return;
            const gone = new Set(moving.ids);
            const rest = this._columns.filter(c => !gone.has(c.id));
            const block = this._columns.filter(c => gone.has(c.id));
            const anchor = to > from ? target.ids[target.ids.length - 1] : target.ids[0];
            const at = rest.findIndex(c => c.id === anchor) + (to > from ? 1 : 0);
            rest.splice(at, 0, ...block);
            this._columns = rest;
            this._dragged = moving.ids[0];
        }
        /** The columns shown, as the places they move between: a group's columns together, others one by one. */
        _units() {
            const units = [];
            this._columns.forEach((column, index) => {
                const last = units[units.length - 1];
                if (column.group && last && last.group && last.group.id === column.group.id) last.columns.push({ column, index });
                else units.push({ group: column.group || null, pinned: !!column.pinned, columns: [{ column, index }] });
            });
            return units;
        }
        _indexOf(th) {
            const id = th && th.dataset.col;
            return id === undefined ? -1 : this._columns.findIndex(c => c.id === id);
        }
        _unitOf(th) {
            const id = th.dataset.group;
            return this._units().find(u => u.group && u.group.id === id);
        }
        /** A place among the units that move, as a place among all of them (pinned ones never move). */
        _freeAt(n) {
            const free = this._units().map((u, i) => (u.pinned ? -1 : i)).filter(i => i >= 0);
            return free[Math.max(0, Math.min(free.length - 1, n))];
        }
        /** Each unit that moves: its heading and every cell of its columns, the places a drag moves between (column-drag.js). */
        _dragUnits() {
            const rows = Array.from(this._body.rows).concat(Array.from(this._foot.rows));
            return this._units().filter(unit => !unit.pinned).map(unit => {
                const head = unit.group ? this._head.querySelector(`th[data-group="${CSS.escape(unit.group.id)}"]:not([data-col])`)
                    : this._head.querySelector(`th[data-col="${CSS.escape(unit.columns[0].column.id)}"]`);
                // (a group's name goes with its columns, a column's own heading (over both heading rows) with its
                // cells: each lifts with them and slides aside with them when passed)
                const cells = head ? [head] : [];
                unit.columns.forEach(({ column, index }) => {
                    if (unit.group) { const sub = this._head.querySelector(`th[data-col="${CSS.escape(column.id)}"]`); if (sub) cells.push(sub); }
                    rows.forEach(r => { if (r.cells.length === this._columns.length && r.cells[index]) cells.push(r.cells[index]); });
                });
                return { head, cells };
            }).filter(u => u.head);
        }
        /** No groups: every heading of the row pressed is a place, its cells moved as the drag goes (column-drag.js's own way). */
        _plainUnits(th) {
            const ths = Array.from(th.parentElement.cells);
            const all = Array.from(this._table.rows).filter(r => r.cells.length === ths.length);
            return ths.map((head, i) => ({ head, index: i, cells: all.map(r => r.cells[i]) }));
        }
        _movedUnit(from, to) {
            const units = this._units();
            const moving = units[from];
            if (!moving || moving.pinned) return;
            units.splice(to, 0, units.splice(from, 1)[0]);
            this._columns = units.flatMap(u => u.columns.map(x => x.column));
            const id = moving.group ? moving.group.id : moving.columns[0].column.id;
            this._heads();
            this._rendered = { start: -1, end: -1 };
            this._render(true);
            this._tell('moved', { id, to });
        }
        _removeUnit(unit) {
            if (!unit || unit.pinned || this.hasAttribute('locked')) return;
            const gone = new Set(unit.columns.map(x => x.column.id));
            if (gone.size >= this._columns.length) return;
            this._columns = this._columns.filter(c => !gone.has(c.id));
            const sorted = this._sort && gone.has(this._sort.id);
            if (sorted) { this._sort = null; if (!this._source) this._apply(); }
            this._heads();
            this._render(true);
            this._tell('removed', { id: unit.group ? unit.group.id : unit.columns[0].column.id, ids: [...gone] });
            if (sorted && this._source) this._again(true);
            this._unsearch(unit.columns.map(x => x.column));
        }

        /**
         * The columns the search box filters: those its @column terms name (the box the table
         * searches with), or the screen's own list (`filtered`, for a box the table does not own).
         */
        _filteredIds() {
            if (Array.isArray(this._filtered)) return new Set(this._filtered);
            const input = this._box();
            const text = input ? input.value : '';
            const matcher = window.SearchMatcher;
            if (!text.trim() || !matcher || !matcher.columnsIn) return new Set();
            return new Set(matcher.columnsIn(text, this._searchColumns()));
        }
        /** A column's heading funnel: the search filters it; a click takes its terms out of the box. */
        /* ---------- A heading's count and filter (one piece for Query's DIFF counts and Validate's invalid ones) ---------- */

        _headButton(className, icon, title, onClick) {
            const b = make('button', className + ' icon');
            b.type = 'button';
            b.dataset.icon = icon;
            if (window.Icons) window.Icons.setIcon(b, icon);
            b.title = title;
            b.setAttribute('aria-label', title);
            // (never the start of a drag, a sort or the heading's menu)
            ['pointerdown', 'mousedown'].forEach(type => b.addEventListener(type, event => event.stopPropagation()));
            b.addEventListener('click', event => { event.stopPropagation(); onClick(b); });
            return b;
        }
        _countHead(th, column, name) {
            const c = column.count;
            const n = Number(c.n) || 0;
            if (!n && !c.on) return;
            const box = make('span', 'dbmn-head-filter');
            const pill = make('button', 'tab-count dbmn-head-count' + (c.on ? ' is-active' : ''), count(n));
            pill.type = 'button';
            pill.title = c.title || (c.on ? `Showing only these rows in ${name}: click for every row` : `${count(n)} in ${name}: click to show only them`);
            ['pointerdown', 'mousedown'].forEach(type => pill.addEventListener(type, event => event.stopPropagation()));
            pill.addEventListener('click', event => {
                event.stopPropagation();
                this.dispatchEvent(new CustomEvent('dbmn-table-count', { bubbles: true, detail: { id: column.id, on: !c.on } }));
            });
            box.append(pill);
            if (c.on) box.append(this._headButton('dbmn-head-funnel', 'funnel', `Show every row in ${name}`, () =>
                this.dispatchEvent(new CustomEvent('dbmn-table-count', { bubbles: true, detail: { id: column.id, on: false } }))));
            (th.querySelector('.column-name') || th).append(box);
        }
        _filterHead(th, column, name) {
            const f = column.filter;
            const label = f.label || name;
            const filtering = (f.items || []).some(i => !i.on);
            // (always shown beside the name, as Query's Status arrow is: not in the actions that show on hover)
            const box = make('span', 'dbmn-head-filter');
            const arrow = this._headButton('dbmn-head-btn', 'chevron-down', filtering ? `Filter ${label} (active filter)` : `Filter ${label}`, b => this._openFilter(column.id, b));
            arrow.setAttribute('aria-haspopup', 'dialog');
            arrow.setAttribute('aria-expanded', String(this._filterOpen === column.id));
            box.append(arrow);
            if (filtering) box.append(this._headButton('dbmn-head-funnel', 'funnel', `Clear the ${label} filter`, () => this._sendFilter(column.id, null)));
            (th.querySelector('.column-name') || th).after(box);
        }
        _sendFilter(id, values) {
            this.dispatchEvent(new CustomEvent('dbmn-table-filter', { bubbles: true, detail: { id, values } }));
        }
        /** The shared filter menu: Show (a tick) and Only (a radio) per line, its label or pill, its count. */
        _openFilter(id, anchor) {
            if (this._filterOpen === id) { this._closeFilter(); return; }
            this._closeFilter();
            this._filterOpen = id;
            const menu = this._filterMenu || (this._filterMenu = make('div', 'dbmn-filter-menu'));
            menu.setAttribute('role', 'dialog');
            document.body.append(menu);
            this._filterAnchor = anchor;
            anchor.setAttribute('aria-expanded', 'true');
            this._drawFilter();
            const r = anchor.getBoundingClientRect();
            menu.style.left = Math.max(4, Math.min(window.innerWidth - menu.offsetWidth - 4, r.left)) + 'px';
            menu.style.top = (r.bottom + 4) + 'px';
            this._filterAway = event => {
                if (event.type === 'keydown' && event.key !== 'Escape') return;
                if (event.type === 'mousedown' && (menu.contains(event.target) || anchor.contains(event.target))) return;
                this._closeFilter();
            };
            document.addEventListener('mousedown', this._filterAway, true);
            document.addEventListener('keydown', this._filterAway, true);
        }
        _closeFilter() {
            if (this._filterMenu) this._filterMenu.remove();
            if (this._filterAnchor) this._filterAnchor.setAttribute('aria-expanded', 'false');
            if (this._filterAway) { document.removeEventListener('mousedown', this._filterAway, true); document.removeEventListener('keydown', this._filterAway, true); }
            this._filterOpen = null; this._filterAnchor = null; this._filterAway = null;
        }
        _drawFilter() {
            const column = this._all.find(c => c.id === this._filterOpen);
            if (!column || !column.filter || !this._filterMenu) { this._closeFilter(); return; }
            const items = column.filter.items || [];
            const onCount = items.filter(i => i.on).length;
            const head = make('div', 'dbmn-filter-line dbmn-filter-heading');
            head.append(make('span', '', 'Show'), make('span', '', 'Only'));
            const lines = items.map((item, k) => {
                const alone = onCount === 1 && item.on;
                const name = item.label || String(item.value);
                const row = make('div', 'dbmn-filter-line');
                const tick = make('label', 'dbmn-filter-control dbmn-filter-tick');
                tick.title = `Show ${name}`;
                const box = make('input');
                box.type = 'checkbox';
                box.id = `${this._uid || (this._uid = 't' + Math.random().toString(36).slice(2, 8))}-f-${k}`;
                box.checked = !!item.on;
                box.addEventListener('change', () => {
                    const values = items.filter(i => (i === item ? box.checked : i.on)).map(i => i.value);
                    this._sendFilter(column.id, values.length === items.length ? null : values);
                });
                tick.append(box);
                const only = make('label', 'dbmn-filter-control dbmn-filter-only' + (alone ? ' is-alone' : ''));
                only.title = alone ? 'Show every line again' : `Only ${name}`;
                const radio = make('input');
                radio.type = 'radio';
                // (one group per menu: picking one Only clears the others at once, before the menu is drawn again)
                radio.name = `${this._uid}-f-only`;
                radio.checked = alone;
                radio.setAttribute('aria-label', only.title);
                radio.addEventListener('click', () => this._sendFilter(column.id, alone ? null : [item.value]));
                only.append(radio);
                const label = make('label', 'dbmn-filter-name');
                label.htmlFor = box.id;
                label.title = tick.title;
                if (typeof item.node === 'function') label.append(item.node()); else label.textContent = name;
                row.append(tick, only, label, make('span', 'dbmn-filter-count', item.count === undefined ? '' : typeof item.count === 'number' ? count(item.count) : String(item.count)));
                return row;
            });
            this._filterMenu.replaceChildren(head, ...lines);
        }
        /** Every count off and every filter back to all (a toolbar's funnel): the screen hears each as its own event. */
        addTools(node) {
            if (!node) return;
            (this._extraTools = this._extraTools || []).push(node);
            if (this._tools && this._count) this._tools.insertBefore(node, this._count);
        }

        clearFilters() {
            this._all.forEach(c => {
                if (c.count && c.count.on) this.dispatchEvent(new CustomEvent('dbmn-table-count', { bubbles: true, detail: { id: c.id, on: false } }));
                if (c.filter && (c.filter.items || []).some(i => !i.on)) this._sendFilter(c.id, null);
            });
        }

        _funnel(column, name) {
            const b = make('button', 'dbmn-col-funnel icon');
            b.type = 'button';
            b.dataset.icon = 'funnel';
            if (window.Icons) window.Icons.setIcon(b, 'funnel');
            b.title = 'Clear this column\'s search';
            b.setAttribute('aria-label', `Clear the search on ${name}`);
            // (never the start of a drag, a sort or the heading's menu)
            ['pointerdown', 'mousedown'].forEach(type => b.addEventListener(type, event => event.stopPropagation()));
            b.addEventListener('click', event => {
                event.stopPropagation();
                if (Array.isArray(this._filtered)) {
                    this.dispatchEvent(new CustomEvent('dbmn-table-unfilter', { bubbles: true, detail: { id: column.id } }));
                    return;
                }
                this._unsearch([column], true);
            });
            return b;
        }
        /**
         * Columns gone from the table take their @column terms out of the search box (James,
         * 2026-11-23: "if a column is removed from table, so should its search filter"); a term that
         * names a column still shown stays. `all`: every term naming them (the funnel's click).
         */
        _unsearch(columns, all) {
            const input = this._box();
            const matcher = window.SearchMatcher;
            if (!input || !input.value.trim() || !matcher || !matcher.withoutColumns || Array.isArray(this._filtered)) return;
            const shown = all ? [] : this._columns.flatMap(searchedOf);
            const next = matcher.withoutColumns(input.value, columns.flatMap(searchedOf), shown);
            if (next === input.value) return;
            input.value = next;
            // (as if typed: the table searches again, and the screen's own box listeners hear it)
            input.dispatchEvent(new Event('input', { bubbles: true }));
        }
        /**
         * What a search for adds (James, 2026-11-23: "@ search which returns column that is hidden,
         * should ADD the column… stay"): the table's own columns not shown, and the screen's
         * fields marked `adds` (a record's keys the Console's View does not have yet).
         */
        _addable() {
            const shown = new Set(this._columns.map(c => c.id));
            const hidden = this._all.filter(c => !own(c.id) && !shown.has(c.id)).flatMap(searchedOf);
            const fields = (this._fields || []).filter(f => f.adds && !this._all.some(c => c.id === f.id)).map(fieldSearched);
            return hidden.concat(fields);
        }
        /**
         * A finished @name term (its operator typed, or a space after it) naming one column not
         * shown shows it, at the end, and it stays; naming one of the screen's `adds` fields asks the
         * screen to add it (`dbmn-table-add-column`, { id, name }). A term that names a column
         * shown is that column's; one naming several is left for the @ list to settle.
         */
        _addNamed() {
            const input = this._box();
            const matcher = window.SearchMatcher;
            if (!input || !input.value.trim() || !matcher || !matcher.columnTerms || Array.isArray(this._filtered)) return;
            const addable = this._addable();
            if (!addable.length) return;
            const shown = this._columns.filter(c => !own(c.id)).flatMap(searchedOf);
            const named = matcher.columnTerms(input.value).filter(t => t.done)
                .map(t => matcher.columnsIn(input.value.slice(t.start, t.end), shown.concat(addable)));
            const ids = new Set(shown.map(c => c.id));
            const showing = [];
            named.forEach(found => {
                if (found.length !== 1 || ids.has(found[0])) return;
                const column = this._all.find(c => !own(c.id) && searchedOf(c).some(x => x.id === found[0]));
                if (column) {
                    this._columns.push(column);
                    searchedOf(column).forEach(x => ids.add(x.id));
                    showing.push(column.id);
                    return;
                }
                if (this._asked.has(found[0])) return;
                this._asked.add(found[0]);
                const field = (this._fields || []).find(f => f.id === found[0]);
                this.dispatchEvent(new CustomEvent('dbmn-table-add-column', { bubbles: true, detail: { id: found[0], name: field ? field.name || field.id : found[0] } }));
            });
            if (!showing.length) return;
            this._heads();
            this._render(true);
            this.reveal(showing[showing.length - 1]);
            // (told as the user's own change: a screen that keeps the layout keeps it shown)
            this._tell('shown', { id: showing[0], ids: showing });
        }

        _heads() {
            const head = window.ColumnHead;
            const units = this._units();
            const two = units.some(u => u.group);
            const movable = units.filter(u => !u.pinned).length > 1 && !this.hasAttribute('locked');
            const removable = this.hasAttribute('removable') && !this.hasAttribute('locked');
            const top = make('tr');
            const sub = make('tr');
            // One column's heading: its name, its sort, and its edge; `own`: its name moves it
            const columnHead = (column, own) => {
                const name = column.name || column.id;
                const th = make('th', 'sortable-header' + (column.className ? ` ${column.className}` : ''));
                th.dataset.col = column.id;
                if (column.pinned) th.dataset.pinned = 'true';
                const content = make('div', 'flex align-center column-header-content');
                const actions = make('span', 'header-actions');
                const dir = this._sort && this._sort.id === column.id ? this._sort.dir : '';
                th.classList.toggle('sort-asc', dir === 'asc');
                th.classList.toggle('sort-desc', dir === 'desc');
                if (head) {
                    if (column.sortable !== false) actions.append(head.sortButton({ label: name, numbers: this._numbers(column), dir }));
                    if (own && movable && removable && !column.pinned && column.removable !== false) actions.append(head.hideButton({ label: name }));
                }
                // (a column under a group's name moves its whole group)
                const moves = movable && !column.pinned;
                const label = make('span', 'column-name' + (moves ? ' is-movable' : ''), name);
                label.title = (moves ? (own ? 'Hold and drag to move this column. ' : 'Hold and drag to move these columns. ') : '') + `@${name}= searches it`;
                // The key: its values one per row
                if (column.key) {
                    th.classList.add('is-key');
                    const key = make('span', 'dbmn-key-mark');
                    if (window.Icons) window.Icons.setIcon(key, 'key-round');
                    label.prepend(key);
                    label.title += '. The key: each value in one row only';
                }
                content.append(label);
                // The search box filters this column (an @column term names it): the funnel, a click clears it
                // (a column searched by other names, or standing for several: filtered when any of them is)
                const filteredNow = this._filteredIds();
                if (filteredNow.has(column.id) || searchedOf(column).some(x => filteredNow.has(x.id))) content.append(this._funnel(column, name));
                content.append(actions);
                th.append(content);
                if (head) th.append(head.edge());
                if (column.filter) this._filterHead(th, column, name);
                if (column.count) this._countHead(th, column, name);
                if (typeof column.head === 'function') column.head(th);
                return th;
            };
            units.forEach(unit => {
                if (!unit.group) {
                    const th = columnHead(unit.columns[0].column, true);
                    if (two) th.rowSpan = 2;
                    top.append(th);
                    return;
                }
                // A group: its name over its columns; the group moves and is removed as one
                const g = unit.group;
                const th = make('th', 'dbmn-table-group' + (g.className ? ` ${g.className}` : ''));
                th.colSpan = unit.columns.length;
                th.dataset.group = g.id;
                const content = make('div', 'flex align-center column-header-content');
                const actions = make('span', 'header-actions');
                if (head && movable && removable) actions.append(head.hideButton({ label: g.name || g.id }));
                const label = make('span', 'column-name' + (movable ? ' is-movable' : ''), g.name || g.id);
                label.title = movable ? 'Hold and drag to move these columns' : '';
                content.append(label, actions);
                th.append(content);
                if (head) th.append(head.edge());
                // (a group's count: Side by side's field heading over its runs; the event names the group's id)
                if (g.count) this._countHead(th, g, g.name || g.id);
                if (typeof g.head === 'function') g.head(th);
                top.append(th);
                unit.columns.forEach(({ column }) => {
                    const s = columnHead(column, false);
                    s.dataset.group = g.id;
                    s.classList.add('dbmn-table-sub');
                    sub.append(s);
                });
            });
            const rows = two ? [top, sub] : [top];
            if (window.Icons) rows.forEach(row => window.Icons.injectIcons(row));
            // The heading row as it is, when it would be drawn the same (only its counts' words changed, at most). A live
            // run draws the headings again several times a second (its counts, the statuses coming and going, each
            // change's first page): a click whose press and release fell either side of a new row landed on a button
            // that was gone, and was lost (#20, back on 2026-12-08: the counts' check in dbmn-requests.js held only
            // while the statuses stayed the same, and every page 0 drew them anyway). Its buttons look their column up
            // when pressed, so the ones kept do what the new ones would.
            if (!keepHeads(this._head, rows)) this._head.replaceChildren(...rows);
            // The second row of headings sits under the first, both in view as the rows scroll
            // (the first row in the page: the one just built, or the one kept)
            if (two) requestAnimationFrame(() => { const first = this._head.firstElementChild; if (first) this._table.style.setProperty('--table-head-1', `${first.getBoundingClientRect().height}px`); });
            this._colgroup();
            this._feet();
        }

        /** The totals row, when the screen gave one: under the rows, and it stays in view. */
        _feet() {
            if (!this._totals) { this._foot.replaceChildren(); return; }
            const tr = make('tr');
            this._columns.forEach(column => {
                const got = this._totals[column.id];
                const value = totalValue(got), mark = totalClass(got);
                const text = value === undefined || value === null ? '' : typeof value === 'number' ? count(value) : String(value);
                // (a total the screen wrote out ("2,520") sits right too, like the numbers above it)
                const numeric = column.numbers || typeof value === 'number' || /^-?[\d,]+(?:\.\d+)?$/.test(text);
                const td = make('td', (numeric ? 'text-right' : '') + (column.wrap ? ' dbmn-cell-wrap' : '') + (column.className ? ` ${column.className}` : '') + (mark ? ` ${mark}` : ''), text);
                // (its whole value under the pointer, however narrow its column; a group's total: every
                // total of its group, one under another, in a card instead)
                // (a summary of the column, ColumnSummary's: its card under the pointer, a click keeps it open)
                // (a compared column's cell: its summary when its group has no totals to set side by side, as text has none)
                if (got && typeof got === 'object' && got.card && !(column.group && this._groupTotals(column))) { td.classList.add('has-summary'); td._summary = got.card; }
                else if (got && typeof got === 'object' && got.title) td.title = String(got.title);   // (the screen's own words: why there is no total)
                else if (text && !this._groupTotals(column)) td.title = `Total: ${text}`;
                else if (text) td.classList.add('has-group-total');
                tr.append(td);
            });
            this._foot.replaceChildren(tr);
            this._fitFeet();
            if (!this._footHover) {
                this._footHover = true;
                this._foot.addEventListener('mouseover', event => {
                    const summary = event.target.closest('td.has-summary');
                    if (summary) { this._summaryCard(summary); return; }
                    const td = event.target.closest('td.has-group-total');
                    if (td) this._totalCard(td); else if (!this._cardPinned) this._totalCardClose();
                });
                // (a summary's card stays while the pointer goes up into it: closed a moment after it leaves both)
                this._foot.addEventListener('mouseleave', () => this._cardLater());
                this._foot.addEventListener('click', event => {
                    const td = event.target.closest('td.has-summary');
                    if (!td) return;
                    if (this._cardPinned && this._card && this._card._for === td) { this._totalCardClose(); return; }
                    this._summaryCard(td);
                    this._cardPinned = true;
                });
                this._scroll.addEventListener('scroll', () => this._totalCardClose(), { passive: true });
            }
        }
        /** The totals of a column's group (BL, C1, C2…) when it has more than one: [{ column, text }], else null. */
        _groupTotals(column) {
            if (!column || !column.group || !this._totals) return null;
            const all = this._columns.filter(c => c.group && c.group.id === column.group.id);
            // (a summary of text ("4 values", "59 blank") is no total to set beside another: only figures are)
            const figure = got => !(got && typeof got === 'object' && got.card) || /^-?[\d,.\s]+$/.test(String(totalValue(got)));
            const got = all.map(c => ({ column: c, value: totalValue(this._totals[c.id]), mark: totalClass(this._totals[c.id]), figure: figure(this._totals[c.id]) })).filter(x => x.figure && x.value !== undefined && x.value !== null && x.value !== '');
            if (got.length < 2) return null;
            return got.map(x => ({ column: x.column, text: typeof x.value === 'number' ? count(x.value) : String(x.value), mark: x.mark }));
        }
        /**
         * A compared column's totals side by side are hard to compare: under the pointer, all of them in
         * one card, one under another, the numbers lined up on the right, each beside its result's name
         * (in its colour); a total not the same as the first is marked.
         */
        _totalCard(td) {
            const column = this._columns[td.cellIndex];
            const totals = this._groupTotals(column);
            if (!totals) { this._totalCardClose(); return; }
            if (this._card && this._card._for === td) return;
            this._totalCardClose();
            const card = make('div', 'dbmn-total-card');
            card.setAttribute('role', 'tooltip');
            card._for = td;
            card.append(make('div', 'dbmn-total-card-title', `${column.group.name || column.group.id}: totals`));
            const list = make('div', 'dbmn-total-card-lines');
            // (the screen's own marks when it gave any, on the whole line; else a total not the same as the first)
            const marked = totals.some(t => t.mark);
            totals.forEach((t, i) => {
                const name = make('span', `dbmn-total-card-name${t.column.className ? ` ${t.column.className}` : ''}${t.mark ? ` ${t.mark}` : ''}`, t.column.name || t.column.id);
                const value = make('span', 'dbmn-total-card-value' + (!marked && i > 0 && t.text !== totals[0].text ? ' is-different' : '') + (t.mark ? ` ${t.mark}` : '') + (t.column === column ? ' is-this' : ''), t.text);
                list.append(name, value);
            });
            card.append(list);
            document.body.append(card);
            // Above the total, its right edge at the cell's (the totals sit at the bottom of the box)
            const at = td.getBoundingClientRect();
            const box = card.getBoundingClientRect();
            card.style.left = `${Math.max(4, Math.min(at.right - box.width, window.innerWidth - box.width - 4))}px`;
            card.style.top = `${Math.max(4, at.top - box.height - 6)}px`;
            this._card = card;
        }
        _totalCardClose() {
            clearTimeout(this._cardTimer);
            this._cardPinned = false;
            if (this._outside) { document.removeEventListener('mousedown', this._outside, true); document.removeEventListener('keydown', this._outside, true); this._outside = null; }
            if (this._card) { this._card.remove(); this._card = null; }
        }
        /** Closed a moment from now, unless the pointer comes back into the card, or a click keeps it. */
        _cardLater() {
            clearTimeout(this._cardTimer);
            this._cardTimer = setTimeout(() => { if (!this._cardPinned) this._totalCardClose(); }, 250);
        }
        /**
         * A column's summary under its total (the screen's { value, card }, ColumnSummary's): Sum, Average, Min, Max for
         * numbers; for text the values found most, each with its count and share, and the blanks. A line that names a
         * search puts it in the search box (James, 2026-12-21: "clicking further then filters by that"): the search box
         * stays the whole search, the card keeps no filter of its own.
         */
        _summaryCard(td) {
            if (this._card && this._card._for === td) { clearTimeout(this._cardTimer); return; }
            this._totalCardClose();
            const column = this._columns[td.cellIndex];
            const data = td._summary;
            if (!column || !data) return;
            const card = make('div', 'dbmn-total-card dbmn-summary-card');
            card._for = td;
            card.append(make('div', 'dbmn-total-card-title', data.title || ''));
            const lines = make('table', 'dbmn-summary-lines');
            const box = this._box();
            // (Sum, Average, Min, Max have no share and are no search: no empty columns after them)
            const shares = (data.lines || []).some(line => line.pct);
            (data.lines || []).forEach(line => {
                const term = box && line.pick ? this._termFor(column, line.pick, data.searchAs) : '';
                const tr = make('tr', term ? 'is-pick' : '');
                const name = make('td', 'dbmn-summary-name');
                name.title = line.name;
                // (Sum, Average, Min, Max, Blank, Filled: their Lucide icons; a value is its own text)
                if (line.icon && window.Icons && window.Icons.icon) name.append(iconOf(line.icon));
                name.append(make('span', '', line.name));
                // (a line to search for: a funnel at its end, as the pointer comes to it)
                tr.append(name, make('td', 'dbmn-summary-value', line.value || ''));
                if (shares) {
                    const go = make('td', 'dbmn-summary-go');
                    if (term && window.Icons && window.Icons.icon) go.append(iconOf('funnel'));
                    tr.append(make('td', 'dbmn-summary-pct', line.pct || ''), go);
                }
                if (term) {
                    tr.dataset.term = term;
                    tr.title = `Search ${term}`;
                    tr.tabIndex = 0;
                    tr.setAttribute('role', 'button');
                }
                lines.append(tr);
            });
            card.append(lines);
            if (data.more) card.append(make('div', 'dbmn-summary-more', data.more));
            const pick = event => {
                const tr = event.target.closest('tr[data-term]');
                if (!tr) return;
                this._addTerm(tr.dataset.term);
                this._totalCardClose();
            };
            card.addEventListener('click', pick);
            card.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pick(event); } });
            card.addEventListener('mouseenter', () => clearTimeout(this._cardTimer));
            card.addEventListener('mouseleave', () => this._cardLater());
            document.body.append(card);
            // Above the total, its right edge at the cell's (the totals sit at the bottom of the box)
            const at = td.getBoundingClientRect();
            const size = card.getBoundingClientRect();
            card.style.left = `${Math.max(4, Math.min(at.right - size.width, window.innerWidth - size.width - 4))}px`;
            card.style.top = `${Math.max(4, at.top - size.height - 6)}px`;
            this._card = card;
            // (a click elsewhere, or Escape, closes it)
            this._outside = event => {
                if (event.type === 'keydown' ? event.key === 'Escape' : !card.contains(event.target) && event.target !== td && !td.contains(event.target)) this._totalCardClose();
            };
            document.addEventListener('mousedown', this._outside, true);
            document.addEventListener('keydown', this._outside, true);
        }
        /**
         * The search for a summary's line: `@status==Error`, `@note=blank`, `@note!=blank` (search-matcher.js's grammar).
         * `as`: the name the screen said to search by (a compared column's one result, `BL.uom`), else the heading.
         */
        _termFor(column, pick, as) {
            const quote = text => (text === '' || /[\s,"=<>!~|*?]|\.\./.test(text) || /^(blank|null|missing)$/i.test(text) ? `"${text.replace(/"/g, '')}"` : text);
            const name = `@${quote(String(as || column.name || column.id))}`;
            if (pick.blank) return `${name}=blank`;
            if (pick.filled) return `${name}!=blank`;
            return `${name}==${quote(String(pick.is))}`;
        }
        /** A term added to the search box (after what is there, a space between: "and"), searched as typed. */
        _addTerm(term) {
            const box = this._box();
            if (!box || !term) return;
            const now = box.value.trim();
            if (now.split(/\s+/).includes(term)) return;
            box.value = now ? `${now} ${term}` : term;
            box.dispatchEvent(new Event('input', { bubbles: true }));
            box.focus();
        }
        /** A total cut by its column (Totals put on after the columns were sized): the column widens to show it, unless the user set its width. */
        _fitFeet() {
            const tr = this._foot.rows[0];
            if (!tr || !this._sized || !window.ColumnHead) return;
            let grew = false;
            this._columns.forEach((column, i) => {
                const td = tr.cells[i];
                if (!td || !td.textContent || this._set[column.id] || !td.clientWidth || td.scrollWidth <= td.clientWidth + 1) return;
                const need = Math.min(window.ColumnHead.MAX_FIT, window.ColumnHead.textWidth(td, td.textContent) + 20);
                if (need > (this._widths[column.id] || 0)) { this._widths[column.id] = Math.round(need); grew = true; }
            });
            if (grew) this._colgroup();
        }

        _colgroup() {
            if (!this._sized) { this._cols.replaceChildren(); return; }
            let sum = 0;
            this._cols.replaceChildren(...this._columns.map(column => {
                const col = make('col');
                const width = this._widths[column.id] || (window.ColumnHead ? window.ColumnHead.MIN_WIDTH : 40);
                col.style.width = `${width}px`;
                sum += width;
                return col;
            }));
            this._table.style.width = `${sum}px`;
            this._pins();
        }

        /**
         * `sticky-pins`: the pinned columns the table starts with (a row's number, its status) stay in view as the
         * rest scroll sideways under them. Up to three; each one's place is the widths before it (dbmn-table.css).
         */
        _pins() {
            let count = 0;
            if (this.hasAttribute('sticky-pins') && this._sized) {
                let left = 0;
                while (count < 3 && this._columns[count] && this._columns[count].pinned && !this._columns[count].group) {
                    this.style.setProperty(`--pin-left-${count + 1}`, `${left}px`);
                    left += this._widths[this._columns[count].id] || (window.ColumnHead ? window.ColumnHead.MIN_WIDTH : 40);
                    count++;
                }
            }
            if (count) this.dataset.pins = String(count); else delete this.dataset.pins;
        }

        /** Each column as wide as its heading and the first rows need, then held there: scrolling never shifts a column. A narrow table fills its window. */
        _size() {
            if (!this._columns.length || !this._scroll.clientWidth) return;
            this._table.classList.remove('is-sized');
            // Measured at the width its content asks for: not stretched to its box (stretched, the
            // rounded widths add up to a pixel or two more than the box and it scrolls sideways),
            // and not squeezed into it by one long value either
            this._table.style.width = 'max-content';
            this._cols.replaceChildren();
            this._above.replaceChildren();
            this._below.replaceChildren();
            const sample = this._source ? (this._pages.get(0) || []).slice(0, 40)
                : this._stale ? this._rows.slice(0, 40) : this._view.slice(0, 40).map(i => this._rows[i]);
            // (with no rows yet it is sized by its headings, and again when the first rows come)
            this._sizedEmpty = !sample.length;
            this._drawnAt = null;   // (the body no longer holds the rows drawn for the view)
            this._body.replaceChildren(...sample.map(row => this._row(row)));
            if (!this._head.firstChild) return;
            if (this._body.firstChild) this._rowH = this._body.firstChild.getBoundingClientRect().height || ROW_H;
            // Each column's own heading (under its group's, when it has one), in column order.
            // (in the table's own pixels: a dialog still zooming in draws it smaller for a moment, and
            // widths measured then would cut every value short; offsetWidth is never scaled)
            const drawn = this._table.getBoundingClientRect().width;
            const scale = drawn > 0 && this._table.offsetWidth > 0 ? drawn / this._table.offsetWidth : 1;
            // (what each column asks for, up to the double-click fit's limit; held to 420 unless there's room: a column
            // the screen draws itself, Compact's value and the other run's pill, was cut before its pill, James 2026-11-24)
            // (a cell is capped by the shared cell style, so its heading under-reads a column the screen draws itself:
            // for a drawn data column, its cells' own content width counts too, the sampled rows' widest)
            const cellsNeed = this._columns.map((c, i) => {
                if (!c.render || c.pinned) return 0;
                let most = 0;
                for (const tr of this._body.rows) { const td = tr.cells[i]; if (td && td.scrollWidth > most) most = td.scrollWidth; }
                return most;
            });
            // (a table not stretched has no spare room: each heading is measured with the funnel a search would put on it,
            //  so lighting a filter moves nothing and hides none of its icons. James, 2026-11-24: "column widths change
            //  when I click the 3 to filter"; 2026-12-18)
            const stand = [];
            if (!this.hasAttribute('fill')) this._columns.forEach(c => {
                if (c.pinned || c.search === false) return;
                const th = this._head.querySelector(`th[data-col="${CSS.escape(c.id)}"]`);
                const content = th && th.querySelector('.column-header-content');
                if (!content || content.querySelector('.dbmn-col-funnel')) return;
                const f = this._funnel(c, c.name || c.id);
                const actions = content.querySelector('.header-actions');
                if (actions) content.insertBefore(f, actions); else content.append(f);
                stand.push(f);
            });
            const asks = this._columns.map((c, i) => {
                if (Number(c.width) > 0) return Math.round(Number(c.width));
                const th = this._head.querySelector(`th[data-col="${CSS.escape(c.id)}"]`);
                const heading = th ? Math.ceil(th.getBoundingClientRect().width / scale) : 80;
                // (`minWidth`: room to type in a column whose heading is short and has no rows yet: Validate's)
                return Math.min(window.ColumnHead.MAX_FIT, Math.max(heading, cellsNeed[i], Number(c.minWidth) || 0));
            });
            // (`natural`: every column as wide as it asks, up to the fit limit, and the table as wide as its columns,
            // centred, never stretched to fill its box: Query's Results on a wide window, James 2026-11-24)
            // (every table, unless it asks to `fill` its box: James, 2026-12-18. `natural` was Query's alone)
            stand.forEach(f => f.remove());
            const natural = !this.hasAttribute('fill');
            let widths = asks.map(w => (natural ? w : Math.min(420, w)));
            const sum = widths.reduce((a, b) => a + b, 0);
            const room = natural ? 0 : this._scroll.clientWidth;
            // A table narrower than its box fills it: the room goes to the data columns. A pinned
            // column (a status, a key, the row numbers) or one given its width keeps what it needs:
            // stretched in proportion, the widest (a status of many tags) would grow the most
            const stays = this._columns.map(c => !!c.pinned || Number(c.width) > 0);
            // Not stretched: each data column still as wide as its values further down need, not only the first rows
            // it was measured on (up to 420, as a measured width is), so nothing lower down is cut. (James, 2026-12-18:
            // "I don't wanna lose functionality")
            if (natural) {
                const needs = this._needs(widths, stays);
                widths = widths.map((w, i) => (stays[i] ? w : Math.max(w, needs[i])));
            }
            if (sum < room) {
                // The spare room goes first to a column whose values further down are wider than the
                // first rows it was measured on (they would be cut), up to what they need; what is
                // left, to every data column in proportion
                let spare = room - sum;
                const needs = this._needs(widths, stays);
                const short = needs.map((n, i) => (stays[i] ? 0 : Math.max(0, Math.max(n, asks[i]) - widths[i])));
                const lacking = short.reduce((a, b) => a + b, 0);
                if (lacking > 0) {
                    const give = Math.min(spare, lacking);
                    widths = widths.map((w, i) => w + Math.floor(short[i] * give / lacking));
                    spare = room - widths.reduce((a, b) => a + b, 0);
                }
                const grows = widths.reduce((a, w, i) => a + (stays[i] ? 0 : w), 0);
                if (spare > 0 && grows > 0) widths = widths.map((w, i) => (stays[i] ? w : Math.floor(w * (grows + spare) / grows)));
                else if (spare > 0 && !grows) widths = widths.map(w => Math.floor(w * room / (room - spare)));
            }
            this._columns.forEach((column, i) => { if (!this._widths[column.id]) this._widths[column.id] = widths[i]; });
            // (what each asked before any room was shared out: a narrower box gives that room back, _fill)
            this._askedWidths = {};
            this._columns.forEach((column, i) => { this._askedWidths[column.id] = Math.min(this._widths[column.id], natural ? asks[i] : Math.min(420, asks[i])); });
            this._sized = true;
            this._table.classList.add('is-sized');
            this._colgroup();
            this._rendered = { start: -1, end: -1 };
        }

        /**
         * The box changed width after the table was sized: the data columns (not pinned, not given a width, not resized
         * by hand) go back to what they asked and share the room there is, so a table fills a wider box and gives the
         * room back when it narrows, never below what each column asked (then it scrolls).
         */
        _fill() {
            if (!this.hasAttribute('fill')) return;
            const room = this._scroll.clientWidth;
            if (!room || !this._sized) return;
            const ids = this._columns.map(c => c.id);
            const grows = this._columns.map(c => !c.pinned && !(Number(c.width) > 0) && !this._set[c.id]);
            const asked = this._askedWidths || {};
            const base = ids.map((id, i) => (grows[i] && asked[id] > 0 ? asked[id] : this._widths[id] || 0));
            const sum = base.reduce((a, b) => a + b, 0);
            const g = base.reduce((a, w, i) => a + (grows[i] ? w : 0), 0);
            if (!g) return;
            const spare = Math.max(0, room - sum);
            const next = base.map((w, i) => (grows[i] ? Math.floor(w * (g + spare) / g) : w));
            if (ids.every((id, i) => next[i] === this._widths[id])) return;
            ids.forEach((id, i) => { this._widths[id] = next[i]; });
            this._colgroup();
            this._rendered = { start: -1, end: -1 };
        }

        /**
         * What each data column's values need, across the rows the table holds (not only the first
         * ones it was measured on): its widest value's text in the cells' own font, and the cell's
         * padding; at most 420 as a measured width is. A column the screen draws itself (render)
         * keeps its measured width.
         */
        _needs(widths, stays) {
            const rows = this._source ? [].concat(...this._pages.values()) : this._rows;
            if (!rows.length || typeof document === 'undefined') return widths.slice();
            const step = Math.max(1, Math.ceil(rows.length / 3000));
            const canvas = this._measure || (this._measure = document.createElement('canvas'));
            const pen = canvas.getContext && canvas.getContext('2d');
            if (!pen) return widths.slice();
            return this._columns.map((column, i) => {
                if (stays[i] || column.render || column.nested) return widths[i];
                // The three longest texts (the widest is nearly always among them)
                const longest = [];
                for (let r = 0; r < rows.length; r += step) {
                    const value = rows[r] ? rows[r][column.id] : null;
                    if (value === null || value === undefined || typeof value === 'object') continue;
                    const text = typeof value === 'number' ? count(value) : String(value);
                    if (longest.length < 3 || text.length > longest[longest.length - 1].length) {
                        longest.push(text);
                        longest.sort((a, b) => b.length - a.length);
                        if (longest.length > 3) longest.pop();
                    }
                }
                if (!longest.length) return widths[i];
                const td = this._body.querySelector(`td:nth-child(${i + 1})`);
                const style = td ? getComputedStyle(td) : null;
                pen.font = style ? style.font : '13px sans-serif';
                const pad = style ? (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0) + 2 : 20;
                const text = Math.max(...longest.map(t => pen.measureText(t).width));
                return Math.min(420, Math.max(widths[i], Math.ceil(text + pad)));
            });
        }

        _setWidth(i, width) {
            const column = this._columns[i];
            if (!column) return 0;
            const w = Math.max(window.ColumnHead.MIN_WIDTH, Math.round(width));
            this._widths[column.id] = w;
            this._set[column.id] = true;
            this._colgroup();
            return w;
        }

        _groupColumns(th) { return this._columns.filter(c => c.group && c.group.id === th.dataset.group); }
        /** A group as wide as asked: its columns share the width evenly. */
        _setGroupWidth(th, width) {
            const columns = this._groupColumns(th);
            if (!columns.length) return 0;
            const each = Math.max(window.ColumnHead.MIN_WIDTH, Math.round(width / columns.length));
            columns.forEach(c => { this._widths[c.id] = each; this._set[c.id] = true; });
            this._colgroup();
            return each * columns.length;
        }

        /** As wide as its name and the values on screen need. */
        _fit(i) {
            const th = this._columns[i] && this._head.querySelector(`th[data-col="${CSS.escape(this._columns[i].id)}"]`);
            if (!th) return;
            const name = th.querySelector('.column-name');
            const actions = th.querySelector('.header-actions');
            const wide = window.ColumnHead.textWidth;
            let need = wide(name, name.textContent) + actions.offsetWidth + 22;
            Array.from(this._body.rows).forEach(r => { if (!r._main && r.cells[i]) need = Math.max(need, wide(r.cells[i], r.cells[i].textContent) + 20); });
            const width = this._setWidth(i, Math.min(window.ColumnHead.MAX_FIT, need));
            this._tell('resized', { id: this._columns[i].id, width });
        }

        /**
         * The height rows are drawn for: the scroll box's, never more than twice the window's. A box that is not bounded
         * grows with what is drawn, and would draw (and ask for) every row: Review's 67,000 requests took 5 GB,
         * 2026-11-25. Hidden (0): 400.
         */
        _viewHeight(box) {
            const own = box.clientHeight || 400;
            const most = Math.max(400, (window.innerHeight || 800) * 2);
            return Math.min(own, most);
        }

        _row(row) {
            // (a row whose page is on its way: empty, and as tall as any other)
            const tr = make('tr', row ? '' : 'dbmn-table-waiting');
            if (row && typeof this.rowClass === 'function') {
                const extra = this.rowClass(row);
                if (extra) tr.className = String(extra);
            }
            if (row && this._picked && this._picked.has(row)) tr.classList.add('is-picked');
            this._columns.forEach(column => {
                const value = row ? row[column.id] : null;
                const td = make('td', (column.numbers || typeof value === 'number' ? 'text-right' : '') + (column.wrap ? ' dbmn-cell-wrap' : '') + (column.className ? ` ${column.className}` : ''));
                td.dataset.col = column.id;   // (every cell names its column: a screen reads which cell a click landed in)
                if (!row) { td.textContent = '\u00a0'; tr.append(td); return; }
                // Editable: a cell that takes no typing is drawn plain; a yes/no one turns over on a click
                if (this._editable() && !this._canEdit(column, row)) td.classList.add('dbmn-cell-readonly');
                else if (this._editable() && column.editor && column.editor.type === 'checkbox') td.classList.add('dbmn-cell-box');
                if (this._nestCount(column, value, row) > 0) {
                    td.classList.add('has-nested');
                    td.append(this._nest(column, value, row));
                    tr.append(td);
                    return;
                }
                const choice = this._choiceOf(column, row);
                const drawn = choice ? this._choiceNode(column, row, choice) : column.render ? column.render(value, row) : undefined;
                if (drawn instanceof Node) td.append(drawn);
                else {
                    const text = drawn === undefined ? textOf(value) : String(drawn);
                    // (hidden characters shown: marked over the real text; "" given is "blank", a missing value stays empty)
                    if (this._special && (text === '' ? value === '' || drawn === '' : hasSpecial(text))) td.append(showSpecial(text, { breaks: !!column.wrap }));
                    else td.textContent = text;
                    // (a value cut short by its column's width is whole on hover)
                    if (text.length > 20) td.title = text;
                    if (text.length > LONG || text.includes('\n') || (value && typeof value === 'object') || structured(text)) {
                        td.classList.add('cell-expandable');
                        td.title = 'Click to see it all';
                        td.dataset.full = typeof value === 'object' && value ? JSON.stringify(value) : text;
                    }
                }
                if (typeof column.cell === 'function') column.cell(td, value, row);
                if (column.key || column.unique) this._markKey(td, column, value, row);
                if (td.classList.contains('cell-expandable')) expandIcon(td);
                tr.append(td);
            });
            if (row && this._open.size && this._wide.size) this._wideRows(tr, row);
            return tr;
        }

        /** A cell's choices (column.choices), when there are two or more to pick from on this row. */
        _choiceOf(column, row) {
            const c = row && column && typeof column.choices === 'function' ? column.choices(row) : null;
            return c && Array.isArray(c.options) && c.options.length > 1 ? c : null;
        }
        /** Its value, "1 of 3" and the drop-down's arrow on one button. */
        _choiceNode(column, row, choice) {
            const at = choice.options.indexOf(choice.value);
            const box = make('span', 'dbmn-cell-choice');
            box.append(make('span', 'dbmn-cell-choice-value', choice.text !== undefined ? choice.text : choice.value));
            const button = make('button', 'dbmn-cell-choice-open');
            button.type = 'button';
            button.tabIndex = -1;
            button.setAttribute('aria-haspopup', 'menu');
            button.setAttribute('aria-label', `${column.name || column.id}: ${choice.value}, ${at + 1} of ${choice.options.length} matches. Pick another`);
            button.title = `${choice.options.length} matches: click to pick another (Alt+↓)`;
            button.append(make('span', '', `${at + 1} of ${choice.options.length}`));
            const arrow = make('span', 'dbmn-cell-choice-arrow');
            if (window.Icons && window.Icons.icon) arrow.innerHTML = window.Icons.icon('chevron-down'); else arrow.textContent = '▾';
            button.append(arrow);
            // (on the press, before a cell open for typing closes and the rows are drawn again)
            button.addEventListener('mousedown', event => {
                if (event.button !== 0) return;
                event.preventDefault();
                event.stopPropagation();
                if (this._editing) this._editing.finish(true, null, true);
                const index = this._indexOfRow(row);
                if (index >= 0 && this._editable()) { this._active = { index, id: column.id }; this._markActive(); }
                this._openChoices(row, column.id);
            });
            // (a screen reader's click comes with no press)
            button.addEventListener('click', event => { event.stopPropagation(); if (event.detail === 0) this._openChoices(row, column.id); });
            box.append(button);
            return box;
        }
        /** The list of a cell's choices, under its button. False when it has none. */
        _openChoices(row, id) {
            const column = this._columns.find(c => c.id === id);
            const choice = this._choiceOf(column, row);
            if (!choice || !window.DbmnContextMenu) return false;
            const tr = this._mainAt(this._indexOfRow(row) - this._rendered.start);
            const td = tr && tr.cells[this._columns.indexOf(column)];
            const button = td && td.querySelector('.dbmn-cell-choice-open');
            if (!button) return false;
            window.DbmnContextMenu.show(button, choice.options.map((o, i) => ({ id: String(i), label: o, checked: o === choice.value })), at => {
                this.dispatchEvent(new CustomEvent('dbmn-table-pick', { bubbles: true, detail: { row, id, value: choice.options[Number(at)] } }));
                if (this._keys) this._keys.focus({ preventScroll: true });
            });
            return true;
        }

        /** The rows shown: the search's, in the sort's order. */
        _apply() {
            if (this._source) {
                // The screen's rows: it searched and sorted them, and knows how many there are
                this._view = [];
                this._rendered = { start: -1, end: -1 };
                const all = this._total;
                // (`of`: how many there are before the search, when the screen says)
                const of = typeof this._of === 'number' && this._of !== all ? this._of : null;
                const text = of !== null ? `${count(all)} of ${count(of)} rows` : `${count(all)} row${all === 1 ? '' : 's'}`;
                if (this._count.textContent !== text) this._count.textContent = text;
                this.dispatchEvent(new CustomEvent('dbmn-table-shown', { bubbles: true, detail: { shown: all, total: all, text } }));
                return;
            }
            this._run = (this._run || 0) + 1;   // (a search still running in slices is of rows or words no longer wanted)
            this._stale = false;
            const terms = this._terms();
            let view = this._rows.map((_, i) => i);
            if (terms) view = view.filter(i => terms.matches(this._rows[i]));
            this._show(view);
        }
        /** What the search box asks, ready to try on a row; null when it asks nothing. */
        _terms() {
            const matcher = window.SearchMatcher;
            const text = this.search.trim();
            if (!text || !matcher) return null;
            const terms = matcher.parseSearchExpression(text);
            const columns = this._searchColumns();
            const read = this._readField();
            return { matches: row => matcher.matchesRow(terms, row, columns, read) };
        }
        /** What a search reaches: every column (shown or not, the table's own left out) and the screen's hidden fields. */
        _searchColumns() {
            // (`hidden`: not shown. A plain word skips it; `@name` reaches it. `@@word` is the Hub's alone: here the plain word)
            const shown = new Set(this._columns.map(c => c.id));
            const columns = this._all.filter(c => !own(c.id)).flatMap(c => searchedOf(c).map(x => ({ ...x, hidden: !shown.has(c.id) })));
            // (a field may answer to other names too, `aliases`, as a column does)
            const fields = (this._fields || []).filter(f => !columns.some(c => c.id === f.id)).map(f => ({ ...fieldSearched(f), hidden: true }));
            return columns.concat(fields);
        }
        /** The names of what is searched but not shown: columns removed from view, and the screen's hidden fields. */
        _unseenNames() {
            return unseenOf(this._searchColumns(), listedOf);
        }
        /** A row's value for a column or a hidden field (a field may say how to read it). */
        _readField() {
            const byId = new Map((this._fields || []).filter(f => typeof f.get === 'function').map(f => [f.id, f.get]));
            return (row, id) => (byId.has(id) ? byId.get(id)(row) : row ? row[id] : undefined);
        }
        /**
         * Fields the search reaches that are not columns (an endpoint's body, a run's headers):
         * [{ id, name, get?(row) }]. `@name` names them (a plain word looks only in the
         * columns shown), `@name` names them, `@` suggests them.
         */
        set searchFields(list) {
            this._fields = Array.isArray(list) ? list.filter(f => f && f.id) : [];
            this._types = null;
            if (this._built && this.search.trim()) this._searched();
        }
        get searchFields() { return (this._fields || []).slice(); }
        /** The rows the search found, put in the sort's order and counted. */
        _show(view) {
            if (this._sort) {
                const { id, dir } = this._sort;
                const numbers = this._numbers(this._all.find(c => c.id === id));
                const sign = dir === 'desc' ? -1 : 1;
                view.sort((a, b) => {
                    const x = this._rows[a][id], y = this._rows[b][id];
                    const order = numbers ? (Number(x) || 0) - (Number(y) || 0)
                        : textOf(x).localeCompare(textOf(y), undefined, { numeric: true, sensitivity: 'base' });
                    return order ? sign * order : a - b;
                });
            }
            // (the empty last row: last whatever the sort, not there while a search is on, and never counted)
            const blank = this._isBlank(this._rows[this._rows.length - 1]) ? this._rows.length - 1 : -1;
            if (blank >= 0) view = view.filter(i => i !== blank);
            const total = this._rows.length - (blank < 0 ? 0 : 1);
            const found = view.length;
            if (blank >= 0 && !this.search.trim()) view.push(blank);
            this._view = view;
            this._places = null;
            this._openAt = null;
            this._rendered = { start: -1, end: -1 };
            const says = found === total ? `${count(total)} row${total === 1 ? '' : 's'}` : `${count(found)} of ${count(total)} rows`;
            if (this._count.textContent !== says) this._count.textContent = says;
            this.dispatchEvent(new CustomEvent('dbmn-table-shown', { bubbles: true, detail: { shown: found, total, text: says } }));
            // (a `blank` search: ¶ on when some cells it found only look empty)
            if (found) this._whyBlank(view.map(i => this._rows[i]));
        }
        /**
         * The search over many rows, without holding up the typing: a few milliseconds of rows at
         * a time, giving way to the keyboard between, and dropped the moment another key comes
         * (_searched and _apply move `_run` on). The rows on screen stay until it is done.
         */
        _searchInSlices(keep) {
            const run = this._run = (this._run || 0) + 1;
            const terms = this._terms();
            const rows = this._rows;
            const view = [];
            let i = 0;
            const slice = () => {
                if (run !== this._run || rows !== this._rows) return;
                const until = performance.now() + SEARCH_SLICE_MS;
                while (i < rows.length && performance.now() < until) {
                    const end = Math.min(rows.length, i + 250);
                    for (; i < end; i++) if (!terms || terms.matches(rows[i])) view.push(i);
                }
                if (i < rows.length) { setTimeout(slice, 0); return; }
                this._stale = false;
                this._show(view);
                if (!keep) this._scroll.scrollTop = 0;
                this._render(true);
                if (keep) this._after();
            };
            slice();
        }

        /**
         * A column removed or shown again: searched again (a plain word looks only in the columns
         * shown), so the box's colours and the line under it follow too. Other changes (a width, a
         * sort) leave the search as it is.
         */
        _recolour() {
            const input = this._box();
            const shownNow = this._columns.map(c => c.id).join('\u0001');
            const changed = this._shownBefore !== undefined && this._shownBefore !== shownNow;
            this._shownBefore = shownNow;
            if (!input || !input.value.trim()) return;
            if (changed) { this._searched(); return; }
            const columns = this._searchColumns();
            this._colour(input === this._input ? this._mirror : this._outerMirror, input.value, columns);
            if (input === this._input) { const reads = this._reading(input.value, columns); this._reads.textContent = reads; this._reads.hidden = !reads; }
        }
        _searched() {
            const input = this._box();
            const mirror = input === this._input ? this._mirror : this._outerMirror;
            const text = input ? input.value : '';
            // (a column named that the table does not have shows red in the box; one not shown, purple)
            const columns = this._searchColumns();
            this._colour(mirror, text, columns);
            const reads = this._reading(text, columns);
            if (input === this._input) { this._reads.textContent = reads; this._reads.hidden = !reads; }
            this._addNamed();
            this._refunnel();
            this.dispatchEvent(new CustomEvent('dbmn-table-search', { bubbles: true, detail: { text: text.trim(), reads } }));
            if (this._source) {
                // The screen's rows: asked for again a moment after the last key, from the top
                clearTimeout(this._searchTimer);
                this._searchTimer = setTimeout(() => { if (this._source) this._again(false); }, 250);
                return;
            }
            clearTimeout(this._searchTimer);
            if (this._rows.length > SEARCH_AT_ONCE) {
                // Many rows: the key shows at once (the box is coloured above), and the rows are
                // searched after a pause in the typing; a search already running stops here
                this._run = (this._run || 0) + 1;
                this._searchTimer = setTimeout(() => this._searchInSlices(), SEARCH_PAUSE);
                return;
            }
            this._apply();
            this._scroll.scrollTop = 0;
            this._render(true);
        }

        _sortBy(column, dir) {
            if (this._source) {
                if (this._fresh) return;   // one asking at a time
                // The click is answered at once: the icon is a clock until the rows land
                const at = this._columns.indexOf(column);
                const th = at >= 0 && this._head.firstChild ? this._head.firstChild.cells[at] : null;
                if (th && window.ColumnHead) window.ColumnHead.wait(th.querySelector('.col-sort-btn'), dir || 'asc');
                this._sort = dir ? { id: column.id, dir } : null;
                this._tell('sorted', { id: column.id });
                this._again(false);
                return;
            }
            this._sort = dir ? { id: column.id, dir } : null;
            this._heads();
            this._apply();
            // (a sort is read from its first row, as a search is)
            this._scroll.scrollTop = 0;
            this._render(true);
            this._tell('sorted', { id: column.id });
        }

        _moved(from, to) {
            if (!this._dragged) this._dragged = this._columns[from].id;
            const columns = this._columns.slice();
            columns.splice(to, 0, columns.splice(from, 1)[0]);
            this._columns = columns;
        }

        _moveTo(from, to) {
            if (from === to) return;
            this._moved(from, to);
            const id = this._dragged;
            this._dragged = null;
            this._heads();
            this._render(true);
            this._tell('moved', { id, to });
        }

        _remove(i) {
            if (this._columns.length < 2 || this.hasAttribute('locked')) return;
            const gone = this._columns[i];
            if (!gone || gone.removable === false) return;
            this._columns = this._columns.filter((_, at) => at !== i);
            const sorted = this._sort && this._sort.id === gone.id;
            if (sorted) { this._sort = null; if (!this._source) this._apply(); }
            this._heads();
            this._render(true);
            this._tell('removed', { id: gone.id });
            // (the screen's rows were in that column's order: asked for again as given)
            if (sorted && this._source) this._again(true);
            this._unsearch([gone]);
        }

        _menu(event, th) {
            if (!window.DbmnContextMenu || !window.ColumnHead) return;
            const locked = this.hasAttribute('locked');
            const units = this._units();
            const movable = units.filter(u => !u.pinned).length > 1 && !locked;
            // A group's heading: it moves and goes as one
            if (th.dataset.group !== undefined && th.dataset.col === undefined) {
                const at = units.findIndex(u => u.group && u.group.id === th.dataset.group);
                const unit = units[at];
                const firstFree = units.findIndex(u => !u.pinned);
                window.ColumnHead.menu(event, {
                    first: at === firstFree, last: at === units.length - 1,
                    move: movable ? where => this._movedUnit(at, where === 'start' ? firstFree : units.length - 1) : null,
                    remove: movable && this.hasAttribute('removable') ? () => this._removeUnit(unit) : null
                });
                return;
            }
            const i = this._indexOf(th);
            const column = this._columns[i];
            if (!column) return;
            const last = this._columns.length - 1;
            const sorted = this._sort && this._sort.id === column.id;
            // Under a group, or pinned: it sorts and fits; moving and removing are its group's
            const own = !column.group && !column.pinned;
            if (this._leveled() && own) {
                const units = this._levelUnits(th);
                const at = units.findIndex(u => u.ids[0] === column.id);
                const movable_ = units.length > 1 && !locked;
                window.ColumnHead.menu(event, {
                    numbers: this._numbers(column),
                    dir: sorted ? this._sort.dir : '',
                    sorted: !!this._sort,
                    first: at === 0, last: at === units.length - 1,
                    sort: column.sortable === false ? null : dir => this._sortBy(column, dir),
                    move: !movable_ ? null : where => {
                        this._movedLevel(at, where === 'start' ? 0 : units.length - 1);
                        const id = this._dragged;
                        this._dragged = null;
                        this._heads();
                        this._render(true);
                        this._tell('moved', { id, to: this._columns.findIndex(c => c.id === id) });
                    },
                    fit: () => this._fit(i),
                    extra: this._columnEdits(column).concat(this._asNumberItems(column)),
                    remove: last === 0 || !this.hasAttribute('removable') || locked || column.removable === false ? null : () => this._remove(i)
                });
                return;
            }
            const grouped = this._grouped();
            const unitAt = grouped ? units.findIndex(u => u.columns.some(x => x.column.id === column.id)) : i;
            const firstFree = grouped ? units.findIndex(u => !u.pinned) : 0;
            window.ColumnHead.menu(event, {
                numbers: this._numbers(column),
                dir: sorted ? this._sort.dir : '',
                sorted: !!this._sort,
                first: unitAt === firstFree, last: grouped ? unitAt === units.length - 1 : i === last,
                sort: column.sortable === false ? null : dir => this._sortBy(column, dir),
                move: !own || !movable ? null : where => (grouped ? this._movedUnit(unitAt, where === 'start' ? firstFree : units.length - 1) : this._moveTo(i, where === 'start' ? 0 : last)),
                fit: () => this._fit(i),
                extra: this._columnEdits(column).concat(this._asNumberItems(column)),
                remove: !own || last === 0 || !this.hasAttribute('removable') || locked || column.removable === false ? null : () => this._remove(i)
            });
        }

        _spacer(body, height) {
            if (!height) return body.replaceChildren();
            // (there already: only its height changes, the row is not made again)
            const had = body.firstElementChild && body.firstElementChild.firstElementChild;
            if (had && had.colSpan === this._columns.length) { had.style.height = `${height}px`; return; }
            const td = make('td');
            td.colSpan = this._columns.length;
            td.style.height = `${height}px`;
            const tr = make('tr');
            tr.append(td);
            body.replaceChildren(tr);
        }

        /** Whether the rows drawn last still cover the view (with `marginPx` to spare) and are the same rows at the same places. */
        _stillDrawn(total, at, marginPx) {
            // (where they were drawn: `_rendered` is cleared whenever the rows are given, to have them drawn again)
            const was = this._drawnAt, rows = this._drawnRows;
            if (!was || was.start < 0 || was.end > total || rows.length !== was.end - was.start || !this._body.firstChild) return false;
            // (drawn at another row height: their places are not where they would be now, so drawn whole)
            if (was.rowH !== at.rowHeight) return false;
            if (window.VirtualWindow.needsRender(Object.assign({ rendered: was, marginPx }, at))) return false;
            for (let i = was.start; i < was.end; i++) if (rows[i - was.start] !== this._rowAt(i)) return false;
            return true;
        }

        /**
         * Rows given again where a few of the ones drawn are new objects (a live run: a request on screen finished): only
         * those are built again, in their places; the rest stay. False when the drawn rows don't cover the view or too
         * many changed (then all are drawn). 2026-12-09: a running batch's Requests tab drew its whole screenful again
         * four times a second for the one or two requests on it that finished.
         */
        _patchDrawn(total, at, marginPx) {
            const was = this._drawnAt, rows = this._drawnRows;
            if (!was || was.start < 0 || was.end > total || rows.length !== was.end - was.start || !this._body.firstChild) return false;
            if (was.rowH !== at.rowHeight) return false;
            if (window.VirtualWindow.needsRender(Object.assign({ rendered: was, marginPx }, at))) return false;
            const changed = [];
            for (let i = was.start; i < was.end; i++) if (rows[i - was.start] !== this._rowAt(i)) changed.push(i);
            if (changed.length > Math.max(4, rows.length / 3)) return false;
            const mains = Array.from(this._body.rows).filter(tr => !tr._main);
            if (mains.length !== rows.length) return false;
            const made = [];
            for (const i of changed) {
                const old = mains[i - was.start];
                const row = this._rowAt(i);
                const fresh = this._drawn(this._row(row));
                old.before(...fresh);
                if (old._under) old._under.forEach(under => under.remove());
                old.remove();
                rows[i - was.start] = row;
                made.push(...fresh);
            }
            if (window.Icons) made.forEach(tr => window.Icons.injectIcons(tr));
            if (made.length && this._active) this._markActive();
            return true;
        }

        /** Whether the body holds exactly the rows last drawn for the view (so some can stay as the window moves). */
        _shiftable() {
            const at = this._drawnAt, r = this._rendered;
            return !!at && !!this._drawnRows && r.start === at.start && r.end === at.end && this._drawnRows.length === at.end - at.start && !!this._body.firstChild;
        }
        /** The window moved to `next` over rows partly drawn: the ones out of it go, the ones new to it are built; the rest stay. False: not done (drawn whole instead). */
        _shiftDrawn(move, next, total, rowHeight) {
            const body = this._body, was = this._drawnAt;
            let rows = this._drawnRows;
            const out = tr => { if (tr._under) tr._under.forEach(under => under.remove()); tr.remove(); };
            for (let k = 0; k < move.dropFront; k++) { const tr = body.firstElementChild; if (!tr) return false; out(tr); }
            for (let k = 0; k < move.dropBack; k++) { const last = body.lastElementChild; if (!last) return false; out(last._main || last); }
            rows = rows.slice(move.dropFront, rows.length - move.dropBack);
            const build = (from, to) => {
                const made = [], data = [];
                for (let i = from; i < to; i++) { const row = this._rowAt(i); data.push(row); made.push(...this._drawn(this._row(row))); }
                return { made, data };
            };
            const made = [];
            if (move.addFront) { const front = build(next.start, was.start); body.prepend(...front.made); rows = front.data.concat(rows); made.push(...front.made); }
            if (move.addBack) { const back = build(was.end, next.end); body.append(...back.made); rows = rows.concat(back.data); made.push(...back.made); }
            if (window.Icons) made.forEach(tr => window.Icons.injectIcons(tr));
            const pad = window.VirtualWindow.paddings({ start: next.start, end: next.end, totalRows: total, rowHeight });
            this._spacer(this._above, pad.top);
            this._spacer(this._below, pad.bottom);
            this._rendered = { start: next.start, end: next.end };
            this._drawnRows = rows;
            this._drawnAt = { start: next.start, end: next.end, rowH: rowHeight };
            if (this._active) this._markActive();
            this._forgetFarPages(next.start);
            return true;
        }
        /** Pages far from the view are let go: scrolled back to, they are asked for again. */
        _forgetFarPages(start) {
            if (this._pages.size <= KEEP_PAGES) return;
            const here = Math.floor(start / PAGE);
            Array.from(this._pages.keys()).sort((a, b) => Math.abs(b - here) - Math.abs(a - here)).slice(0, this._pages.size - (KEEP_PAGES - 20)).forEach(k => this._pages.delete(k));
        }

        /** Draw the rows in view (and a little past them). `force`: even when the ones drawn still cover it. */
        _render(force) {
            if (!this._built || (this._drag && this._drag.isDragging())) return;
            // Asked again and the first page not in yet: the rows drawn stay as they are until it lands
            if (this._source && this._fresh && this._body.firstChild) return;
            // The rows changed and are still being searched: the same
            if (this._stale) return;
            const total = this._length();
            if (!total) {
                this._above.replaceChildren();
                this._below.replaceChildren();
                const searched = !!(this._source ? this.search.trim() : this._rows.length);
                // The screen may say it better (its own filters: "No rows match the filters.")
                const said = typeof this.emptyText === 'function' ? this.emptyText({ searched }) : '';
                const td = make('td', 'dbmn-table-none', this._source && this._fresh ? '' : said || (searched ? 'No rows match the search.' : 'No rows.'));
                td.colSpan = Math.max(1, this._columns.length);
                const tr = make('tr');
                tr.append(td);
                this._drawnAt = null;   // (the body no longer holds the rows drawn for the view)
                this._body.replaceChildren(tr);
                this._rendered = { start: -1, end: -1 };
                this._editing = null;
                return;
            }
            const box = this._scroll;
            // (records full width are as wide as the window the rows scroll in: they stay in it as the table scrolls sideways)
            if (box.clientWidth) this._table.style.setProperty('--table-nest-room', `${box.clientWidth}px`);
            const open = this._openList();
            if (open.length) { this._renderTall(force, total, open); return; }
            const at = { scrollTop: box.scrollTop, viewportHeight: this._viewHeight(box), rowHeight: this._rowH, totalRows: total };
            const win = window.VirtualWindow;
            // How far the view moved since it was last looked at: the faster, the further ahead the rows are drawn and
            // the sooner they are drawn again (virtual-window.js `sizing`; #25: 700px ahead and 150px left, whatever
            // the view's height or the speed, left an ordinary scroll looking at no rows). Drawn for another reason
            // (rows given, a page landed): as at rest, and ahead in the way it last went (down, to begin with)
            const moved = box.scrollTop - this._lastTop;
            this._lastTop = box.scrollTop;
            if (moved) this._way = Math.sign(moved);
            const size = win.sizing({ viewportHeight: at.viewportHeight, speed: force ? 0 : moved });
            // Scrolled: the window moves with the view a few rows at a time, the rows still in it left as drawn and only
            // the ones that came into it built (`_shiftDrawn`). Drawn whole each time, 220 rows of 17 columns held the
            // page 50 to 130 ms a draw, and the view scrolled on past the rows meanwhile (#25, 2026-12-08: a finished
            // run of 100,000 rows showed its headings over an empty table while it scrolled)
            if (!force && this._shiftable()) {
                const next = win.computeWindow(Object.assign({ overscanAhead: size.overscanAhead, overscanBehind: size.overscanBehind, direction: this._way || 1 }, at));
                next.start -= next.start % 2;
                next.atEnd = next.end >= total;
                const move = win.shift(this._rendered, next, SHIFT_ROWS);
                if (move === false) return;                       // (not moved a few rows yet)
                if (move && this._shiftDrawn(move, next, total, at.rowHeight)) return;
            }
            else if (!force && !win.needsRender(Object.assign({ rendered: this._rendered, marginPx: size.marginPx }, at))) return;
            // Rows given again as they were (`kept`): the ones drawn stay when they still cover the view and are still
            // the rows at their places (#25: a live run redrew 170 rows each time results landed, under the scroll)
            if (force && this._kept && this._drawnRows && (this._stillDrawn(total, at, size.marginPx) || this._patchDrawn(total, at, size.marginPx))) {
                this._rendered = { start: this._drawnAt.start, end: this._drawnAt.end };
                // (both spacers from the row height now: nothing is left as an earlier draw made it)
                const pad = win.paddings({ start: this._rendered.start, end: this._rendered.end, totalRows: total, rowHeight: at.rowHeight });
                this._spacer(this._above, pad.top);
                this._spacer(this._below, pad.bottom);
                return;
            }
            const seen = win.computeWindow(Object.assign({ overscanAhead: size.overscanAhead, overscanBehind: size.overscanBehind, direction: this._way || 1 }, at));
            // (an even start keeps the rows' stripes where they were)
            const start = seen.start - (seen.start % 2);
            const rows = [], drawn = [];
            for (let i = start; i < seen.end; i++) { const row = this._rowAt(i); drawn.push(row); rows.push(...this._drawn(this._row(row))); }
            this._body.replaceChildren(...rows);
            if (window.Icons) window.Icons.injectIcons(this._body);
            const pad = win.paddings({ start, end: seen.end, totalRows: total, rowHeight: at.rowHeight });
            this._spacer(this._above, pad.top);
            this._spacer(this._below, pad.bottom);
            this._rendered = { start, end: seen.end };
            this._drawnRows = drawn;
            this._drawnAt = { start, end: seen.end, rowH: at.rowHeight };
            if (this._active) this._markActive();
            this._forgetFarPages(start);
        }
    }

    /* ── Rows inside a row: a list of records, opened in its cell ── */
    Object.assign(DbmnTable.prototype, {
        _keyOf(row) { return this.rowKey ? this.rowKey(row) : row; },
        /** How many records the cell holds; 0 when it is not a list of records. */
        _nestCount(column, value, row) {
            if (column.nested && typeof column.nested.count === 'function') return Number(column.nested.count(row)) || 0;
            if (!Array.isArray(value) || !value.length) return 0;
            for (let i = 0; i < Math.min(5, value.length); i++) if (!isRecord(value[i])) return 0;
            return value.length;
        },
        _stateOf(row, id) {
            const cells = this._open.get(this._keyOf(row));
            return cells ? cells.get(id) : undefined;
        },
        /** "3 records" with its chevron and, when open, the records under it: all inside the cell. */
        _nest(column, value, row) {
            const count_ = this._nestCount(column, value, row);
            const state = this._stateOf(row, column.id);
            const wrap = make('div', 'expandable-array dbmn-nest');
            const toggle = make('button', 'expand-toggle dbmn-nest-toggle');
            toggle.type = 'button';
            toggle.setAttribute('aria-expanded', state ? 'true' : 'false');
            const chevron = make('span', 'expand-icon');
            chevron.dataset.icon = state ? 'chevron-down' : 'chevron-right';
            // (nested.noun names what they are: "6 headers"; records unless said)
            const noun = (column.nested && column.nested.noun) || 'record';
            toggle.append(chevron, document.createTextNode(`${count(count_)} ${noun}${count_ === 1 ? '' : 's'}`));
            // The screen's own controls beside it (the Console's "Set as Row"): their clicks are the screen's
            const extra = column.nested && typeof column.nested.controls === 'function' ? column.nested.controls(row, value) : null;
            const controls = (Array.isArray(extra) ? extra : extra ? [extra] : []).filter(n => n instanceof Node);
            // Full width, under the row, or in this cell: for every row's records of this column (kept with the layout)
            const wide = this._wide.has(column.id);
            const span = make('button', 'dbmn-nest-span icon');
            span.type = 'button';
            span.dataset.icon = wide ? 'fold-horizontal' : 'unfold-horizontal';
            span.title = wide ? 'Show the records in their cell' : 'Show the records full width, under the row';
            span.setAttribute('aria-label', span.title);
            span.setAttribute('aria-pressed', String(wide));
            const line = make('div', 'array-controls dbmn-nest-controls');
            line.append(toggle, ...controls, span);
            wrap.append(line);
            if (state && !wide) wrap.append(this._nestBody(column, value, row, state));
            return wrap;
        },
        _nestBody(column, value, row, state) {
            const box = make('div', 'array-content dbmn-nest-content');
            if (state.rows === undefined) {
                // Its records come with the row, or are fetched now it is opened
                const got = column.nested && typeof column.nested.rows === 'function' ? column.nested.rows(row) : value;
                if (got && typeof got.then === 'function') {
                    state.rows = null;
                    got.then(rows => { state.rows = Array.isArray(rows) ? rows : []; this._render(true); }, () => { state.rows = []; state.failed = true; this._render(true); });
                } else state.rows = Array.isArray(got) ? got : [];
            }
            if (state.rows === null) { box.append(make('span', 'dbmn-nest-note', 'Fetching the records…')); return box; }
            if (state.failed) { box.append(make('span', 'dbmn-nest-note', 'The records could not be fetched.')); return box; }
            const hidden = this._subHidden[column.id] || {};
            const keys = [];
            state.rows.slice(0, 20).forEach(r => { if (isRecord(r)) Object.keys(r).forEach(k => { if (!keys.includes(k) && !hidden[k]) keys.push(k); }); });
            let rows = state.rows.map((r, i) => ({ r, i }));
            if (state.sort && keys.includes(state.sort.id)) {
                const { id, dir } = state.sort;
                const sign = dir === 'desc' ? -1 : 1;
                const numbers = rows.every(x => x.r[id] === null || x.r[id] === undefined || typeof x.r[id] === 'number' || typeof x.r[id] === 'boolean');
                rows.sort((a, b) => {
                    const x = a.r[id], y = b.r[id];
                    const order = numbers ? (Number(x) || 0) - (Number(y) || 0) : textOf(x).localeCompare(textOf(y), undefined, { numeric: true, sensitivity: 'base' });
                    return order ? sign * order : a.i - b.i;
                });
                state.numbers = numbers;
            }
            const table = make('table', 'data-table nested-data-table dbmn-nest-table');
            table.setAttribute('aria-label', `${column.name || column.id}: its records`);
            const head = make('tr');
            const many = keys.length > 1;
            keys.forEach(key => {
                const th = make('th');
                th.dataset.sub = key;
                const content = make('div', 'flex align-center column-header-content');
                const actions = make('span', 'header-actions');
                const dir = state.sort && state.sort.id === key ? state.sort.dir : '';
                const sample = state.rows.find(r => isRecord(r) && r[key] !== null && r[key] !== undefined);
                const numbers = !!sample && (typeof sample[key] === 'number' || typeof sample[key] === 'boolean');
                if (window.ColumnHead) {
                    actions.append(window.ColumnHead.sortButton({ label: key, numbers, dir }));
                    if (many) actions.append(window.ColumnHead.hideButton({ label: key }));
                }
                content.append(make('span', 'column-name', key), actions);
                th.append(content);
                head.append(th);
            });
            // The screen's own button at the end of each record's line (Requests' "Add as a column"): its click is the screen's
            const action = column.nested && typeof column.nested.action === 'function' ? column.nested.action : null;
            if (action) head.append(make('th', 'dbmn-nest-action-head'));
            const thead = make('thead');
            thead.append(head);
            const tbody = make('tbody');
            rows.slice(0, NEST_MAX).forEach(({ r }) => {
                const tr = make('tr');
                keys.forEach(key => {
                    const v = isRecord(r) ? r[key] : undefined;
                    const text = textOf(v);
                    const td = make('td', typeof v === 'number' ? 'text-right' : '', text);
                    if (text.length > 20) td.title = text;
                    if (text.length > LONG || text.includes('\n') || (v && typeof v === 'object')) {
                        td.classList.add('cell-expandable');
                        td.title = 'Click to see it all';
                        td.dataset.full = v && typeof v === 'object' ? JSON.stringify(v) : text;
                        td.dataset.name = key;
                        expandIcon(td);
                    }
                    tr.append(td);
                });
                if (action) {
                    const td = make('td', 'dbmn-nest-action');
                    const node = action(row, r);
                    if (node instanceof Node) td.append(node);
                    tr.append(td);
                }
                tbody.append(tr);
            });
            table.append(thead, tbody);
            box.append(table);
            if (state.rows.length > NEST_MAX) box.append(make('span', 'dbmn-nest-note', `The first ${NEST_MAX} of ${count(state.rows.length)} records`));
            return box;
        },
        /** A click inside a cell's records: open or close them, sort them, remove one of their columns, see a long value. True when it was one. */
        /** A row drawn, and the rows of its records drawn full width under it. */
        _drawn(tr) { return tr._under ? [tr, ...tr._under] : [tr]; },
        /** Where a drawn row is among the rows (a row of records full width counts as its row's). */
        _mainIndex(tr) {
            const main = tr._main || tr;
            let i = 0;
            for (const r of this._body.rows) {
                if (r === main) return i;
                if (!r._main) i++;
            }
            return -1;
        },
        /** The row drawn at a place among the rows. */
        _mainAt(i) {
            let n = 0;
            for (const r of this._body.rows) {
                if (r._main) continue;
                if (n === i) return r;
                n++;
            }
            return null;
        },
        /** A row's open records of a full-width column: a row of their own under it, across the table. */
        _wideRows(tr, row) {
            const under = [];
            this._columns.forEach(column => {
                if (!this._wide.has(column.id)) return;
                const state = this._stateOf(row, column.id);
                const value = row[column.id];
                const n = this._nestCount(column, value, row);
                if (!state || !n) return;
                const below = make('tr', 'dbmn-nest-wide-row');
                const td = make('td', 'has-nested dbmn-nest-wide');
                td.colSpan = this._columns.length;
                td.dataset.col = column.id;
                const box = make('div', 'dbmn-nest-wide-box');
                box.append(make('div', 'dbmn-nest-wide-name', `${column.name || column.id} · ${count(n)} record${n === 1 ? '' : 's'}`), this._nestBody(column, value, row, state));
                td.append(box);
                below.append(td);
                below._main = tr;
                under.push(below);
            });
            if (under.length) tr._under = under;
        },
        _nestClick(event) {
            const td = event.target.closest('td.has-nested');
            if (!td || !this._body.contains(td)) return false;
            const tr = td.parentElement._main || td.parentElement;
            const index = this._rendered.start + this._mainIndex(tr);
            const row = this._rowAt(index);
            const column = this._all.find(c => c.id === td.dataset.col);
            if (!row || !column) return true;
            const key = this._keyOf(row);
            // (the screen's own button on a record's line: its click is the screen's, nothing of the table's)
            if (event.target.closest('.dbmn-nest-action')) return true;
            if (event.target.closest('.dbmn-nest-toggle')) {
                let cells = this._open.get(key);
                if (cells && cells.has(column.id)) {
                    cells.delete(column.id);
                    if (!cells.size) this._open.delete(key);
                } else {
                    if (!cells) { cells = new Map(); this._open.set(key, cells); }
                    cells.set(column.id, { at: index, extra: 0 });
                }
                this._openAt = null;
                this._render(true);
                // (the same chevron takes the keyboard again: the cell was drawn anew)
                let again = this._mainAt(index - this._rendered.start);
                // Opened: its column grows to show the records whole (to a limit, and never a width the user set)
                const inner = again && again.querySelector(`td[data-col="${window.CSS && CSS.escape ? CSS.escape(column.id) : column.id}"] .dbmn-nest-table`);
                if (inner && this._sized && !this._set[column.id]) {
                    const need = Math.min(NEST_WIDE, Math.ceil(inner.getBoundingClientRect().width) + 18);
                    if (need > (this._widths[column.id] || 0)) {
                        this._widths[column.id] = need;
                        this._colgroup();
                        this._render(true);
                        again = this._mainAt(index - this._rendered.start);
                    }
                }
                const button = again && again.querySelector(`td[data-col="${window.CSS && CSS.escape ? CSS.escape(column.id) : column.id}"] .dbmn-nest-toggle`);
                if (button) button.focus({ preventScroll: true });
                return true;
            }
            // Full width or in the cell: every row's records of this column, kept with the layout
            if (event.target.closest('.dbmn-nest-span')) {
                const wide = !this._wide.has(column.id);
                if (wide) this._wide.add(column.id); else this._wide.delete(column.id);
                this._render(true);
                this._tell('records-wide', { id: column.id, wide });
                const again = this._mainAt(index - this._rendered.start);
                const button = again && again.querySelector(`td[data-col="${window.CSS && CSS.escape ? CSS.escape(column.id) : column.id}"] .dbmn-nest-span`);
                if (button) button.focus({ preventScroll: true });
                return true;
            }
            const state = this._stateOf(row, column.id);
            const th = event.target.closest('th[data-sub]');
            if (th && state) {
                const sub = th.dataset.sub;
                if (event.target.closest('.col-sort-btn')) {
                    const dir = state.sort && state.sort.id === sub ? state.sort.dir : '';
                    state.sort = dir === '' ? { id: sub, dir: 'asc' } : dir === 'asc' ? { id: sub, dir: 'desc' } : null;
                    this._render(true);
                } else if (event.target.closest('.col-hide-btn')) {
                    // Gone from every row's records of this column, as a column of the table would be
                    (this._subHidden[column.id] = this._subHidden[column.id] || {})[sub] = true;
                    this._render(true);
                    this._tell('removed', { id: `${column.id}.${sub}`, records: column.id, key: sub });
                }
                return true;
            }
            const cell = event.target.closest('td.cell-expandable');
            if (cell && cell !== td && window.CellDetail && !String(window.getSelection())) {
                window.CellDetail.open(cell.dataset.full || cell.textContent, { title: `${column.name || column.id} · ${cell.dataset.name || ''}` });
            }
            return true;
        },
        /** A click (or right-click) on a row, not on anything with its own action: told with the row. */
        _rowEvent(type, event) {
            const tr = event.target.closest('tr');
            if (!tr || !this._body.contains(tr) || tr.classList.contains('dbmn-table-waiting')) return;
            if (event.target.closest('button, a, input, select, td.has-nested') || String(window.getSelection())) return;
            const index = this._rendered.start + this._mainIndex(tr);
            const row = this._rowAt(index);
            if (!row) return;
            if (type === 'dbmn-table-row-menu') event.preventDefault();
            // (`event`: the click itself, for a menu at the pointer)
            const told = new CustomEvent(type, { bubbles: true, cancelable: true, detail: { row, index, event } });
            // `row-move`: a right-click's own menu, unless the screen shows its own (preventDefault)
            if (this.dispatchEvent(told) && type === 'dbmn-table-row-menu' && this.hasAttribute('row-move')) this._rowMenu(event, row);
            return told;
        },

        /** The rows shown that have records open, in order, each with how much taller it is: [{ index, state… }]. */
        _openList() {
            if (!this._open.size) return [];
            let where = null;
            if (!this._source) {
                // Where each open row sits now (a search or a sort moved it, or took it out of view)
                if (!this._openAt) {
                    this._openAt = new Map();
                    for (let i = 0; i < this._view.length; i++) {
                        const key = this._keyOf(this._rows[this._view[i]]);
                        if (this._open.has(key)) this._openAt.set(key, i);
                    }
                }
                where = this._openAt;
            }
            const list = [];
            this._open.forEach((cells, key) => {
                const first = cells.values().next().value;
                const index = where ? where.get(key) : first.at;
                if (index === undefined) return;
                let extra = 0;
                cells.forEach(state => { extra = Math.max(extra, state.extra || 0); });
                list.push({ index, extra, cells });
            });
            return list.sort((a, b) => a.index - b.index);
        },
        /** The rows in view when some are taller than the rest (their records are open). */
        _renderTall(force, total, open) {
            const box = this._scroll;
            const h = this._rowH;
            const win = this._tall(open, total, h);
            const top = box.scrollTop, tall = this._viewHeight(box);
            const need = { start: win.indexAt(Math.max(0, top - 150)), end: Math.min(total, win.indexAt(top + tall + 150) + 1) };
            if (!force && this._rendered.start <= need.start && this._rendered.end >= need.end) return;
            this._lastTop = top;
            let start = win.indexAt(Math.max(0, top - 350));
            start -= start % 2;
            const end = Math.min(total, win.indexAt(top + tall + 700) + 1);
            const rows = [], mains = [];
            for (let i = start; i < end; i++) { const tr = this._row(this._rowAt(i)); mains.push(tr); rows.push(...this._drawn(tr)); }
            this._drawnAt = null;   // (the body no longer holds the rows drawn for the view)
            this._body.replaceChildren(...rows);
            if (window.Icons) window.Icons.injectIcons(this._body);
            this._rendered = { start, end };
            if (this._active) this._markActive();
            // How tall each open row turned out (with its records' own row, full width): the rows under it are placed by that
            open.forEach(o => {
                const tr = o.index >= start && o.index < end ? mains[o.index - start] : null;
                if (!tr) return;
                const under = (tr._under || []).reduce((sum, u) => sum + u.getBoundingClientRect().height, 0);
                const extra = Math.max(0, tr.getBoundingClientRect().height + under - h);
                o.extra = extra;
                o.cells.forEach(state => { state.extra = extra; });
            });
            const placed = this._tall(open, total, h);
            this._spacer(this._above, placed.topOf(start));
            this._spacer(this._below, Math.max(0, placed.height - placed.topOf(end)));
        },
        /** Where rows sit when the open ones are taller: the top of a row, and the row at a height. */
        _tall(open, total, h) {
            const height = total * h + open.reduce((sum, o) => sum + o.extra, 0);
            return {
                height,
                topOf(i) {
                    let top = i * h;
                    for (const o of open) { if (o.index < i) top += o.extra; else break; }
                    return top;
                },
                indexAt(y) {
                    let shift = 0;
                    for (const o of open) {
                        const top = o.index * h + shift;
                        if (y < top) break;
                        if (y < top + h + o.extra) return o.index;
                        shift += o.extra;
                    }
                    return Math.max(0, Math.min(total - 1, Math.floor((y - shift) / h)));
                }
            };
        }
    });


    /* ── Editing (the `editable` attribute): a cell at a time, as a spreadsheet ── */
    Object.assign(DbmnTable.prototype, {
        _editable() { return this.hasAttribute('editable') && !this._source; },
        /** Hold a cell (and bring it into view), as a click does. */
        select(index, id) { this._select(index, id); },
        /** Give cells values, as typing does: told first (dbmn-table-edit), kept, drawn. */
        write(changes, kind) { this._writeCells(changes || [], kind || 'edit'); },
        /** Edit the held cell now, as Enter does. */
        /** The held cell's box, as Enter opens it; `{ list: true }`: with its list of values showing. */
        edit(how) {
            // (holding a cell may have opened its box already)
            if (this._editing && how && how.list && this._editing.showList) this._editing.showList();
            else this._editStart(undefined, how);
        },
        /** What a column takes: not one marked editable: false, nor a cell that holds a list of records. */
        _canEdit(column, row) {
            // (`editable` may be a function of the row: a cell the page fills itself on some rows, Run Batch's Validate)
            const editable = typeof column.editable === 'function' ? !row || column.editable(row) !== false : column.editable !== false;
            return !!column && editable && !(row && this._nestCount(column, row[column.id], row) > 0);
        },
        /** The keys, paste and copy come to a hidden box while the table has hold of them (a page gets the clipboard only in a box). */
        _editInit() {
            if (this._keys) return;
            const keys = make('textarea', 'dbmn-table-keys');
            keys.setAttribute('aria-hidden', 'true');
            keys.tabIndex = -1;
            keys.addEventListener('keydown', event => this._editKey(event));
            keys.addEventListener('paste', event => this._editPaste(event));
            keys.addEventListener('copy', event => this._editCopy(event));
            keys.addEventListener('blur', () => this.classList.remove('is-editing-grid'));
            keys.addEventListener('focus', () => this.classList.add('is-editing-grid'));
            this.append(keys);
            this._keys = keys;
            this._undo = [];
            this._redo = [];
            this._body.addEventListener('mousedown', event => this._editPress(event));
        },
        /**
         * Typing mode: a press on a cell opens it for typing, the caret where it was pressed (the
         * open box keeps its focus: the press is not let take it). A yes/no cell turns over instead.
         */
        _editPress(event) {
            if (!this._editable() || event.button !== 0) return;
            if (event.target.closest('button, a, select, textarea, td.has-nested, .dbmn-cell-input')) return;
            const at = this._cellAt(event.target);
            if (!at) return;
            event.preventDefault();
            const column = this._columns.find(c => c.id === at.id);
            if (column && column.editor && column.editor.type === 'checkbox') {
                this._select(at.index, at.id, { hold: true });
                this._editStart(undefined, {});
                return;
            }
            this._select(at.index, at.id, { caret: this._caretAt(event) });
        },
        /** Where in the cell's text a press landed (the caret goes there), or 'end'. */
        _caretAt(event) {
            const td = event.target.closest('td');
            let node = null, offset = 0;
            if (document.caretPositionFromPoint) {
                const p = document.caretPositionFromPoint(event.clientX, event.clientY);
                if (p) { node = p.offsetNode; offset = p.offset; }
            } else if (document.caretRangeFromPoint) {
                const r = document.caretRangeFromPoint(event.clientX, event.clientY);
                if (r) { node = r.startContainer; offset = r.startOffset; }
            }
            if (!td || !node || node.nodeType !== 3 || !td.contains(node)) return 'end';
            const walk = document.createTreeWalker(td, NodeFilter.SHOW_TEXT);
            let before = 0;
            for (let n = walk.nextNode(); n && n !== node; n = walk.nextNode()) before += n.nodeValue.length;
            return before + offset;
        },
        /** The place among the rows shown of a row the page holds (-1: not shown). */
        _indexOfRow(row) {
            return this._source ? -1 : this._view.findIndex(i => this._rows[i] === row);
        },
        /**
         * The open box after the rows are drawn again (a scroll, a check that redraws the marks): it
         * moves into its cell's new drawing with what was typed and the caret. Scrolled out of view,
         * what was typed is kept.
         */
        _keepEditing() {
            const e = this._editing;
            if (e.td.isConnected && e.td.contains(e.input)) return;
            const index = this._indexOfRow(e.row);
            const col = this._columns.findIndex(c => c.id === e.id);
            const tr = index >= 0 ? this._mainAt(index - this._rendered.start) : null;
            const td = tr && col >= 0 ? tr.cells[col] : null;
            if (!td) { e.finish(true, null, true); return; }
            this._active = { index, id: e.id };
            let sel = null;
            try { sel = [e.input.selectionStart, e.input.selectionEnd]; } catch (error) { sel = null; }
            this._openBox(td, e.input, e.text);
            e.td = td;
            e.input.focus({ preventScroll: true });
            try { if (sel && sel[0] !== null) e.input.setSelectionRange(sel[0], sel[1]); } catch (error) { /* (a date box has no caret) */ }
            // (its list of values moves with it)
            if (e.place) e.place();
        },
        /**
         * The box laid over its cell: the cell keeps its text, hidden, so it is the size it was, and
         * the box's text starts where the cell's did. Opening a cell moves nothing.
         */
        _openBox(td, input, text) {
            const style = window.getComputedStyle(td);
            const ghost = make('span', 'dbmn-cell-ghost', text || '\u00a0');
            const edge = 2;   // (the box's border)
            input.style.paddingLeft = `${Math.max(0, parseFloat(style.paddingLeft) - edge)}px`;
            input.style.paddingRight = `${Math.max(0, parseFloat(style.paddingRight) - edge)}px`;
            input.style.textAlign = style.textAlign;
            td.classList.add('dbmn-cell-editing');
            td.replaceChildren(ghost, input);
        },
        /** Ctrl+Z / Ctrl+Y: the screen's history when it has one (dbmn-table-undo), else the table's. */
        _undoKey(redo) {
            const asked = new CustomEvent('dbmn-table-undo', { bubbles: true, cancelable: true, detail: { redo } });
            if (!this.dispatchEvent(asked)) return;
            if (redo) this._redoLast(); else this._undoLast();
        },
        /** Tab: the next cell that takes typing, on to the next row's first at the end of one. */
        _tab(dir) {
            const to = this._tabTarget(this._active, dir);
            if (!to) return;
            if (to.end) { this._select(to.index, this._columns[this._columns.length - 1].id); return; }
            // (a cell with a list of values opens on its list: ↑ ↓ and Enter pick, typing narrows it. James, 2026-12-17: "it
            //  looks like you can type something. It feels a bit off")
            this._select(to.index, to.id, { list: true });
        },
        /** Where Tab goes from a cell, the next cell that takes typing ({ end, index }: past the last cell of the last row). */
        _tabTarget(a, dir) {
            if (!a) return null;
            const cols = this._columns;
            let index = a.index;
            let c = cols.findIndex(col => col.id === a.id);
            const length = this._length();
            for (let guard = 0; guard < cols.length * 2 + 2; guard++) {
                c += dir;
                if (c >= cols.length) {
                    // Past the last cell of the last row: nowhere to go (with `add-row` that row is the empty one)
                    if (index >= length - 1) return { end: true, index };
                    index += 1; c = 0;
                }
                if (c < 0) { if (index <= 0) { c = 0; break; } index -= 1; c = cols.length - 1; }
                if (this._canEdit(cols[c], this._rowAt(index))) break;
            }
            return { index, id: cols[c].id };
        },
        /**
         * `settle(row)`: a screen whose cells follow from others (a value the template fills) gives a promise, kept once
         * the edited row is worked out. Tab never waits for it (keys typed meanwhile go where Tab went); when it is kept,
         * a Tab that landed on a cell now read-only, or passed one now open, is put right, unless something was typed
         * there or the user has moved on.
         */
        _settleTab(row, origin, way) {
            const wait = typeof this.settle === 'function' ? this.settle(row) : null;
            if (!origin || !wait || typeof wait.then !== 'function') return;
            const landed = this._active;
            const put = () => {
                const now = this._active;
                if (!now || !landed || now.index !== landed.index || now.id !== landed.id) return;
                const open = this._editing;
                if (open && open.input.value !== open.text) return;
                const to = this._tabTarget(origin, way);
                if (!to || to.add || (to.index === landed.index && to.id === landed.id)) {
                    // (nowhere further, the cell landed on the last: now read-only, its box and list close and it stays
                    //  held, so the next Tab goes on from there. James, 2026-12-18: reason last, picked = ordered, its list
                    //  opened over OK)
                    const column = this._columns.find(c => c.id === landed.id);
                    if (open && column && !this._canEdit(column, this._rowAt(landed.index))) {
                        open.finish(false, null, true);
                        this._markActive();
                        this._keys.focus({ preventScroll: true });
                        return;
                    }
                    this._render(true);
                    return;
                }
                if (open) open.finish(false, null, true);
                else this._render(true);
                this._select(to.index, to.id, { list: true });
                this._markActive();
                if (!this._editing) this._keys.focus({ preventScroll: true });
            };
            wait.then(put, () => undefined);
        },
        /** Where a cell is: the row's place among the rows shown, and its column. */
        _cellAt(target) {
            const td = target && target.closest && target.closest('td');
            if (!td || !this._body.contains(td) || td.parentElement._main || td.parentElement.classList.contains('dbmn-table-waiting')) return null;
            const column = this._columns[td.cellIndex];
            const index = this._rendered.start + this._mainIndex(td.parentElement);
            return column && index >= 0 ? { index, id: column.id } : null;
        },
        /** A click on a cell: the press before it has opened it (_editPress); nothing more to do. */
        _editClick(event) {
            if (!this._editable()) return false;
            if (event.target.closest('.dbmn-cell-input')) return true;
            if (event.target.closest('button, a, input, select, textarea, td.has-nested')) return false;
            return !!this._cellAt(event.target);
        },
        /**
         * Hold a cell; in an editable table it opens for typing straight away (the caret at `how.caret`,
         * a number or 'end'; arriving by a key, its text selected, so typing replaces it). `how.hold`:
         * held only. A cell that takes no typing (editable: false, a yes/no, a list of records) is held.
         */
        _select(index, id, how) {
            const length = this._length();
            if (!length || !this._columns.length) return;
            index = Math.max(0, Math.min(length - 1, index));
            if (!this._columns.some(c => c.id === id)) id = this._columns[0].id;
            if (this._editing) {
                if (this._editing.id === id && this._indexOfRow(this._editing.row) === index) return;
                this._editing.finish(true, null, true);
            }
            const before = this._active;
            this._active = { index, id };
            // `dbmn-table-held`: the cell held now, and its row (a screen that treats the row being typed in its own way)
            if (!before || before.index !== index || before.id !== id) {
                this.dispatchEvent(new CustomEvent('dbmn-table-held', { bubbles: true, detail: { index, id, row: this._rowAt(index) } }));
            }
            this._editInit();
            this._intoView();
            this._markActive();
            this._keys.focus({ preventScroll: true });
            if (this._editable() && !(how && how.hold)) this._editStart(undefined, Object.assign({ auto: true }, how));
        },
        /** The held cell drawn as held (it moves with the drawing as the rows scroll). */
        _markActive() {
            if (!this._built) return;
            if (this._editing) this._keepEditing();
            this._body.querySelectorAll('td.dbmn-cell-active').forEach(td => td.classList.remove('dbmn-cell-active'));
            const a = this._active;
            if (!a || this._editing) return;
            const tr = this._mainAt(a.index - this._rendered.start);
            const at = this._columns.findIndex(c => c.id === a.id);
            const td = tr && at >= 0 ? tr.cells[at] : null;
            if (td) td.classList.add('dbmn-cell-active');
        },
        /** The held cell in view: the rows scroll to it, and the columns sideways. */
        _intoView() {
            const a = this._active;
            if (!a) return;
            const s = this._scroll;
            const head = this._head.getBoundingClientRect().height;
            const top = a.index * this._rowH, bottom = top + this._rowH;
            if (top < s.scrollTop) s.scrollTop = top;
            else if (bottom + head > s.scrollTop + s.clientHeight) s.scrollTop = bottom + head - s.clientHeight;
            this._render(false);
            const tr = this._mainAt(a.index - this._rendered.start);
            const td = tr && tr.cells[this._columns.findIndex(c => c.id === a.id)];
            if (td && td.scrollIntoView) td.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        },
        _move(rows, cols) {
            const a = this._active;
            if (!a) return;
            // (down onto the empty last row: its first box, ready for the next row)
            if (rows === 1 && cols === 0 && this._isBlank(this._rowAt(a.index + 1))) {
                const next = this._rowAt(a.index + 1);
                const first = this._columns.find(c => !(c.editor && c.editor.type === 'checkbox') && this._canEdit(c, next));
                if (first) { this._select(a.index + 1, first.id); return; }
            }
            const at = this._columns.findIndex(c => c.id === a.id);
            const col = this._columns[Math.max(0, Math.min(this._columns.length - 1, at + cols))];
            this._select(a.index + rows, col ? col.id : a.id);
        },
        _editKey(event) {
            const a = this._active;
            if (!a) return;
            // The screen first (its own keys: Ctrl+D, a Tab that adds a row): true means it took the key
            if (typeof this.onCellKey === 'function' && this.onCellKey(event, this.held) === true) { event.preventDefault(); return; }
            const mod = event.ctrlKey || event.metaKey;
            const page = Math.max(1, Math.floor(this._scroll.clientHeight / this._rowH) - 1);
            const k = event.key;
            const undo = mod && (k === 'z' || k === 'Z') && !event.shiftKey;
            const redo = mod && ((k === 'y' || k === 'Y') || ((k === 'z' || k === 'Z') && event.shiftKey));
            if (undo || redo) {
                event.preventDefault();
                this._undoKey(redo);
                return;
            }
            if (mod) return;   // (copy and paste come as their own events)
            // Alt+↓ on a cell with several to pick from: its list
            if (event.altKey && k === 'ArrowDown' && this._openChoices(this._rowAt(a.index), a.id)) { event.preventDefault(); return; }
            // `row-move`: Alt+↑ / Alt+↓ moves the held cell's row, the cell held with it
            if (event.altKey && (k === 'ArrowUp' || k === 'ArrowDown') && this.hasAttribute('row-move')) {
                event.preventDefault();
                this._moveRow(this._rowAt(a.index), k === 'ArrowUp' ? -1 : 1);
                return;
            }
            const moves = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1], PageDown: [page, 0], PageUp: [-page, 0] };
            if (moves[k]) { event.preventDefault(); this._move(...moves[k]); return; }
            if (k === 'Tab') { event.preventDefault(); this._tab(event.shiftKey ? -1 : 1); return; }
            if (k === 'Home') { event.preventDefault(); this._select(a.index, this._columns[0].id); return; }
            if (k === 'End') { event.preventDefault(); this._select(a.index, this._columns[this._columns.length - 1].id); return; }
            // (a cell with valid values opens with its list, #32)
            if (k === 'Enter' || k === 'F2') { event.preventDefault(); this._editStart(undefined, { list: true }); return; }
            if (k === 'Escape') { this._active = null; this._markActive(); this._keys.blur(); return; }
            if (k === 'Delete' || k === 'Backspace') { event.preventDefault(); this._writeCells([{ index: a.index, id: a.id, value: '' }], 'edit'); return; }
            // A key that types: the cell is edited, starting from it
            if (k.length === 1 && !event.altKey) {
                event.preventDefault();
                const held = this._columns.find(c => c.id === a.id);
                if (k === ' ' && held && held.editor && typeof held.editor.options === 'function') this._editStart(undefined, { list: true });
                else this._editStart(k);
            }
        },
        /**
         * The held cell becomes a box to type in: Enter keeps it and goes down, Tab across, Up and
         * Down a row, Esc gives it up (the cell stays held). `how`: { auto } it opened by being held
         * (a yes/no is not turned over by that), { caret } where the caret goes.
         */
        _editStart(typed, how) {
            const a = this._active;
            if (!a || this._editing) return;
            const row = this._rowAt(a.index);
            const column = this._columns.find(c => c.id === a.id);
            if (!row || !this._canEdit(column, row)) return;
            const tr = this._mainAt(a.index - this._rendered.start);
            const td = tr && tr.cells[this._columns.indexOf(column)];
            if (!td) return;
            const old = row[column.id];
            const editor = column.editor || {};
            // A yes/no cell: Enter or a double-click turns it over, no box
            if (editor.type === 'checkbox') {
                if (how && how.auto) return;
                const on = /^(true|yes|y|1)$/i.test(textOf(old).trim());
                this._writeCells([{ index: a.index, id: column.id, value: on ? 'false' : 'true' }], 'edit');
                return;
            }
            const input = make('input', 'dbmn-cell-input');
            input.type = 'text';
            input.value = typed !== undefined ? typed : textOf(old);
            // A date, a time, a number: the box the browser has for it, when the value reads as one
            if (editor.type && typed === undefined) {
                const shown = typeof editor.value === 'function' ? editor.value(old) : textOf(old);
                if (shown !== null && shown !== undefined) {
                    try { input.type = editor.type; } catch (error) { input.type = 'text'; }
                    if (editor.type !== 'number') input.value = shown;
                    if (editor.step) input.step = String(editor.step);
                }
            }
            if (editor.type === 'number') input.inputMode = 'decimal';
            /*
             * The values it may take: a list of the table's own, under the box (#32). It was the browser's own list on
             * a text box, which the browser showed when it chose, filtered by whatever the cell already held (so a cell
             * to fix, or a space, showed nothing), and lost to a click. Every value shows until something is typed;
             * typing narrows it, the ones that start with it first.
             */
            const options = typeof editor.options === 'function' ? editor.options(row) : null;
            const values = Array.isArray(options) && options.length ? options.slice(0, 2000).map(o => String(o && typeof o === 'object' ? o.value : o)) : null;
            const hints = new Map((values ? options : []).filter(o => o && typeof o === 'object' && o.hint).map(o => [String(o.value), String(o.hint)]));
            const MOST = 200;
            let list = null, shown = [], at = -1, touched = typed !== undefined;
            const placeList = () => {
                if (!list) return;
                const r = input.getBoundingClientRect();
                const room = window.innerHeight - r.bottom - 8, tall = Math.min(list.scrollHeight, 240);
                const above = room < Math.min(tall, 120) && r.top > room;
                list.style.maxHeight = `${Math.max(60, Math.min(240, above ? r.top - 8 : room))}px`;
                list.style.left = `${r.left}px`;
                list.style.minWidth = `${r.width}px`;
                list.style.top = above ? '' : `${r.bottom + 2}px`;
                list.style.bottom = above ? `${window.innerHeight - r.top + 2}px` : '';
            };
            const markList = () => {
                if (!list) return;
                Array.from(list.children).forEach((el, i) => {
                    el.classList.toggle('is-active', i === at);
                    el.setAttribute('aria-selected', String(i === at));
                    if (i === at && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
                });
            };
            const closeList = () => { if (list) { list.remove(); list = null; at = -1; } };
            const drawList = () => {
                if (!list) return;
                const want = touched ? input.value.trim().toLowerCase() : '';
                const starts = want ? values.filter(v => v.toLowerCase().indexOf(want) === 0) : values;
                shown = (want ? starts.concat(values.filter(v => v.toLowerCase().indexOf(want) > 0)) : starts).slice(0, MOST);
                // (nothing is marked until something is typed or ↓ pressed: Enter on a cell just opened keeps its value)
                // (`anyValue`: the list only suggests, so nothing typed is ever swapped for one of its values)
                at = touched && shown.length && !editor.anyValue ? 0 : -1;
                list.replaceChildren(...shown.map(v => {
                    const hint = hints.get(v);
                    const el = make('div', 'dbmn-cell-option' + (v === input.value ? ' is-current' : ''), hint ? undefined : v);
                    if (hint) el.append(make('span', '', v), make('span', 'dbmn-cell-option-hint', hint));
                    el.setAttribute('role', 'option');
                    el.addEventListener('click', () => { input.value = v; closeList(); finish(true); });
                    return el;
                }));
                list.hidden = !shown.length;
                placeList();
                markList();
            };
            const openList = () => {
                if (!values || list) return;
                list = make('div', 'dbmn-cell-options');
                list.setAttribute('role', 'listbox');
                // (a press on the list never takes the typing from the box: the box closing took the list with it)
                list.addEventListener('mousedown', event => event.preventDefault());
                document.body.append(list);
                drawList();
            };
            if (values) input.classList.add('has-options');
            input.setAttribute('aria-label', `${column.name || column.id}, row ${a.index + 1}`);
            this._openBox(td, input, textOf(old));
            input.focus();
            const end = input.value.length;
            try {
                if (typed !== undefined) input.setSelectionRange(end, end);
                else if (how && how.caret !== undefined) {
                    const at = how.caret === 'end' ? end : Math.max(0, Math.min(end, how.caret));
                    input.setSelectionRange(at, at);
                } else input.select();
            } catch (error) { /* (a date box has no caret) */ }
            if (values && (typed !== undefined || (how && (how.caret !== undefined || how.list)))) openList();
            const start = input.value;
            let done = false;
            // `quiet`: the screen has moved things itself (a key it took): no focus taken back
            // `tab`: Tab's way (1 or -1), so the move can be put right once the screen has worked the row out (settle)
            const finish = (keep, then, quiet, tab) => {
                if (done) return;
                done = true;
                closeList();
                this._editing = null;
                const index = this._indexOfRow(row);
                const changed = keep && input.value !== textOf(old) && index >= 0;
                if (changed) this._writeCells([{ index, row, id: column.id, value: input.value }], 'edit');
                else this._render(true);
                const origin = this._active;
                if (then) then();
                this._markActive();
                if (!quiet && !this._editing) this._keys.focus({ preventScroll: true });
                if (changed && tab) this._settleTab(row, origin, tab);
            };
            this._editing = { input, td, row, id: column.id, finish, text: textOf(old), place: placeList, showList: openList };
            const text = input.type === 'text';
            if (values) {
                input.addEventListener('input', () => { touched = true; if (list) drawList(); else openList(); });
                // (a click in the open box: the list again, if Esc closed it)
                input.addEventListener('mousedown', () => { if (!list) openList(); });
            }
            input.addEventListener('keydown', event => {
                // The screen's keys while typing too (Tab at the end of a row adds one)
                if (typeof this.onCellKey === 'function' && this.onCellKey(event, Object.assign({ editing: true, value: input.value }, this.held)) === true) {
                    event.preventDefault();
                    event.stopPropagation();
                    finish(true, null, true);
                    return;
                }
                const k = event.key;
                const mod = event.ctrlKey || event.metaKey;
                // The list of values: its own keys first
                if (values && !mod) {
                    const take = handled => { if (handled !== false) event.preventDefault(); event.stopPropagation(); };
                    if (list && !event.altKey && (k === 'ArrowDown' || k === 'ArrowUp')) {
                        take();
                        if (shown.length) { at = at < 0 ? (k === 'ArrowDown' ? 0 : shown.length - 1) : (at + (k === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length; markList(); }
                        return;
                    }
                    if (!list && ((event.altKey && k === 'ArrowDown') || k === 'F4' || (k === ' ' && !touched))) { take(); openList(); return; }
                    // (Space on a value not yet typed over: the list, never a space in its place)
                    if (list && k === ' ' && !touched) { take(); return; }
                    if (list && k === 'Escape') { take(); closeList(); return; }
                    if (list && at >= 0 && (k === 'Enter' || k === 'Tab')) {
                        input.value = shown[at];
                        closeList();
                        if (k === 'Enter') { take(); finish(true, () => this._move(event.shiftKey ? -1 : 1, 0)); return; }
                    }
                }
                // Ctrl+Z with nothing typed here: the table's (or the screen's) last change, and the box opens again
                if (mod && !event.altKey && /^[zZyY]$/.test(k) && input.value === start) {
                    event.preventDefault();
                    event.stopPropagation();
                    finish(false);   // (held while it is undone: the keys stay in the table)
                    this._undoKey(k === 'y' || k === 'Y' || event.shiftKey);
                    const back = this._active;
                    if (back) this._select(back.index, back.id);
                    return;
                }
                // `row-move`: Alt+↑ / Alt+↓ while typing keeps what was typed, then moves the row
                if (event.altKey && !mod && (k === 'ArrowUp' || k === 'ArrowDown') && this.hasAttribute('row-move')) {
                    event.preventDefault();
                    event.stopPropagation();
                    finish(true, () => this._moveRow(row, k === 'ArrowUp' ? -1 : 1));
                    return;
                }
                const page = Math.max(1, Math.floor(this._scroll.clientHeight / this._rowH) - 1);
                const rows = { Enter: event.shiftKey ? -1 : 1, PageDown: page, PageUp: -page };
                if (text && !event.altKey && !mod) { rows.ArrowDown = 1; rows.ArrowUp = -1; }
                if (rows[k] !== undefined) { event.preventDefault(); finish(true, () => this._move(rows[k], 0)); }
                else if (k === 'Tab') { event.preventDefault(); const way = event.shiftKey ? -1 : 1; finish(true, () => this._tab(way), false, way); }
                else if (k === 'Escape') { event.preventDefault(); finish(false); }
                event.stopPropagation();
            });
            // A block from a spreadsheet pasted into the box: pasted across and down, as on a held cell
            input.addEventListener('paste', event => {
                const pasted = event.clipboardData ? event.clipboardData.getData('text/plain') : '';
                if (!/[\t\n]/.test(pasted.replace(/[\r\n]+$/, ''))) return;
                event.preventDefault();
                finish(false);
                this._pasteBlock(pasted);
                const back = this._active;
                if (back) this._select(back.index, back.id);
            });
            // A click elsewhere keeps what was typed. Not the box being moved as the rows are drawn
            // again: the browser blurs it on the way, and _keepEditing has it back in focus by now
            // (gone to a box or button outside the rows, the search box: the keys stay there, not taken back)
            input.addEventListener('blur', event => queueMicrotask(() => {
                const to = event.relatedTarget;
                const away = !!to && to !== this._keys && !this._scroll.contains(to);
                if (!done && input.isConnected && document.activeElement !== input) finish(true, null, away);
            }));
        },
        /** Many cells pasted from a spreadsheet: tab between cells, a line a row, from the held cell. */
        _editPaste(event) {
            const a = this._active;
            if (!a || this._editing) return;
            const text = event.clipboardData ? event.clipboardData.getData('text/plain') : '';
            if (!text) return;
            event.preventDefault();
            this._pasteBlock(text);
        },
        _pasteBlock(text) {
            const a = this._active;
            if (!a) return;
            // A screen that reads pasted data its own way (commas, pipes, rows to add) takes it here
            const asked = new CustomEvent('dbmn-table-paste', { bubbles: true, cancelable: true, detail: { text, index: a.index, id: a.id } });
            if (!this.dispatchEvent(asked)) return;
            const lines = text.replace(/\r\n?/g, '\n').split('\n');
            if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
            const at = this._columns.findIndex(c => c.id === a.id);
            const changes = [];
            let left = 0;
            lines.forEach((line, r) => {
                line.split('\t').forEach((value, c) => {
                    const column = this._columns[at + c];
                    const index = a.index + r;
                    if (!column || index >= this._length()) { left += 1; return; }
                    changes.push({ index, id: column.id, value });
                });
            });
            this._writeCells(changes, 'paste', left);
        },
        _editCopy(event) {
            const a = this._active;
            if (!a || !event.clipboardData) return;
            const row = this._rowAt(a.index);
            event.preventDefault();
            event.clipboardData.setData('text/plain', row ? textOf(row[a.id]) : '');
        },
        /**
         * Values given to cells: told first (the screen may change a value, or refuse them all), then
         * kept in the rows and drawn. A number stays a number when what was typed reads as one.
         */
        _writeCells(changes, kind, left) {
            const told = changes.map(ch => {
                // (undo and redo go by the row itself: a sort since has moved it)
                const row = ch.row || this._rowAt(ch.index);
                const column = this._columns.find(c => c.id === ch.id);
                if (!row || !this._canEdit(column, row)) return null;
                const old = row[ch.id];
                let value = ch.value;
                if (typeof value === 'string' && typeof old === 'number' && value.trim() !== '' && isFinite(Number(value))) value = Number(value);
                return { row, id: ch.id, index: ch.index, value, old };
            }).filter(Boolean);
            if (!told.length) return;
            const event = new CustomEvent('dbmn-table-edit', { bubbles: true, cancelable: true, detail: { kind, changes: told, left: left || 0 } });
            if (!this.dispatchEvent(event)) { this._render(true); this._markActive(); return; }
            told.forEach(ch => { ch.row[ch.id] = ch.value; });
            const grew = this._blankKeep();
            this._keyCounts = null;
            if (kind !== 'undo' && kind !== 'redo') { this._undo.push(told); this._redo = []; }
            this._kinds = null;
            // (the empty last row typed in: another follows, so the rows shown are counted again)
            if (grew) this._refresh(); else this._render(true);
            // A value typed or pasted longer than its column: the column widens to it (up to the fit's limit), as it
            // was sized to its values at first; never narrower, and not a column the user has sized (James, 2026-12-24:
            // "if we've got a really long value … grow the column")
            if (!this.hasAttribute('fill') && this._body) {
                const ids = [...new Set(told.map(ch => ch.id))].filter(id => !this._set[id]);
                const cut = ids.some(id => [...this._body.querySelectorAll(`td[data-col="${CSS.escape(id)}"]`)].some(td => td.scrollWidth > td.clientWidth + 1));
                if (cut) { this._unsize(); this._size(); this._render(true); }
            }
            this._markActive();
        },
        _undoLast() {
            const last = this._undo.pop();
            if (!last) return;
            this._redo.push(last);
            if (last.rows) { this._rowsAgain(last, true); return; }
            this._writeCells(last.map(ch => ({ row: ch.row, index: ch.index, id: ch.id, value: ch.old })), 'undo');
        },
        _redoLast() {
            const last = this._redo.pop();
            if (!last) return;
            this._undo.push(last);
            if (last.rows) { this._rowsAgain(last, false); return; }
            this._writeCells(last.map(ch => ({ row: ch.row, index: ch.index, id: ch.id, value: ch.value })), 'redo');
        }
    });

    /* ── Picking rows (`selectable`): a tick box per row; `selectable="single"`, one row at a time ── */
    Object.assign(DbmnTable.prototype, {
        _single() { return this.getAttribute('selectable') === 'single'; },
        _pickedSet() {
            if (!this._picked) this._picked = new Set();
            return this._picked;
        },
        /** The tick-box column: a box per row, and in its heading one for every row shown (not with `single`). */
        _pickColumn() {
            return {
                id: ROW_PICK, name: '', pinned: true, sortable: false, removable: false, editable: false,
                className: 'dbmn-pick-cell',
                render: (value, row) => {
                    const box = make('input', 'dbmn-pick-box');
                    box.type = this._single() ? 'radio' : 'checkbox';
                    box.tabIndex = -1;
                    box.checked = this._pickedSet().has(row);
                    const at = this._placeOf(row);
                    box.setAttribute('aria-label', `Pick row ${at + 1}`);
                    return box;
                },
                head: th => {
                    th.classList.add('dbmn-pick-cell');
                    // (the column has no name of its own to show)
                    const name = th.querySelector('.column-name');
                    if (name) name.textContent = '';
                    if (this._single()) return;
                    const all = make('input', 'dbmn-pick-all');
                    all.type = 'checkbox';
                    all.setAttribute('aria-label', 'Pick every row shown');
                    const shown = this._view.map(i => this._rows[i]);
                    const n = shown.filter(r => this._pickedSet().has(r)).length;
                    all.checked = n > 0 && n === shown.length;
                    all.indeterminate = n > 0 && n < shown.length;
                    all.addEventListener('click', event => {
                        event.stopPropagation();
                        // (the rows shown now: a search still looking when the heading was drawn has since finished)
                        const now = this._view.map(i => this._rows[i]);
                        const picked = now.filter(r => this._pickedSet().has(r)).length;
                        const on = !(picked > 0 && picked === now.length);
                        now.forEach(r => { if (on) this._pickedSet().add(r); else this._pickedSet().delete(r); });
                        this._pickedChanged();
                    });
                    if (name) name.after(all); else th.prepend(all);
                }
            };
        },
        /** A click on a row (or its box): picked; with `single`, only it. Shift: every row from the last one clicked. */
        _pickClick(event) {
            if (!this.hasAttribute('selectable')) return false;
            // A table that is also `editable`: only the box ticks a row, so a click in a cell is free to edit it
            // (Import's Review, dbmn-platform#482)
            if (this._editable() && !event.target.closest('.dbmn-pick-box')) return false;
            if (event.target.closest('button, a, select, textarea, td.has-nested') || (event.target.closest('input') && !event.target.closest('.dbmn-pick-box'))) return false;
            // (text being selected is not a pick; but Shift-click picks a run, whatever text it selected on the way)
            if (event.shiftKey && window.getSelection) window.getSelection().removeAllRanges();
            else if (String(window.getSelection()) && !event.target.closest('.dbmn-pick-box')) return false;
            const tr = event.target.closest('tr');
            if (!tr || !this._body.contains(tr) || tr._main) return false;
            const index = this._rendered.start + this._mainIndex(tr);
            const row = this._rowAt(index);
            if (!row) return false;
            const set = this._pickedSet();
            if (this._single()) {
                set.clear();
                set.add(row);
            } else if (event.shiftKey && this._pickFrom !== undefined) {
                const [a, b] = [Math.min(this._pickFrom, index), Math.max(this._pickFrom, index)];
                for (let i = a; i <= b; i++) { const r = this._rowAt(i); if (r) set.add(r); }
            } else if (set.has(row)) set.delete(row);
            else set.add(row);
            this._pickFrom = index;
            this._pickedChanged();
            // (the row's own click still reaches the screen: dbmn-table-row)
            this._rowEvent('dbmn-table-row', event);
            return true;
        },
        /**
         * The rows drawn show what is picked, changed in place: drawn again, a double-click's second
         * click would land on a new row and never be a double-click (an Open).
         */
        _pickedChanged() {
            const set = this._pickedSet();
            Array.from(this._body.children).forEach(tr => {
                if (tr._main || tr.classList.contains('dbmn-table-waiting')) return;
                const row = this._rowAt(this._rendered.start + this._mainIndex(tr));
                if (!row) return;
                const on = set.has(row);
                tr.classList.toggle('is-picked', on);
                const box = tr.querySelector('input.dbmn-pick-box');
                if (box) box.checked = on;
            });
            this._heads();
            this.dispatchEvent(new CustomEvent('dbmn-table-select', { bubbles: true, detail: { selected: this.selected } }));
        }
    });

    /** The rows picked (`selectable`), in the order the rows were given; set it to pick them. */
    Object.defineProperty(DbmnTable.prototype, 'selected', {
        get() {
            const set = this._pickedSet();
            return this._rows.filter(r => set.has(r));
        },
        set(rows) {
            const set = this._pickedSet();
            set.clear();
            (Array.isArray(rows) ? rows : []).forEach(r => set.add(r));
            if (this._single() && set.size > 1) { const first = set.values().next().value; set.clear(); set.add(first); }
            if (this._built) { this._render(true); this._heads(); }
        }
    });

    /* ── A table people keep (a lookup table): rows added and deleted, columns added, renamed and
          deleted, a key whose values are one per row ── */
    Object.assign(DbmnTable.prototype, {
        /** The row number column (`row-delete`): the row's place, and on hover a bin that deletes it. */
        _gutterColumn() {
            const end = this.getAttribute('row-delete') === 'end';
            const table = this;
            return {
                id: ROW_GUTTER, name: end ? ' ' : '#', pinned: !end, sortable: false, removable: false, editable: false,
                // (read when the table is sized, not when its columns are set: a screen may give rowActionWidth after
                // them, and its button was cut to "Ove" in a 32px column, the endpoint's Override, 2026-12-26)
                get width() { return end ? (table.rowActionWidth || 32) : undefined; },
                className: end ? 'dbmn-row-gutter dbmn-row-end' : 'dbmn-row-gutter',
                render: (value, row) => {
                    const place = this._placeOf(row);
                    const wrap = make('span', 'dbmn-row-cell');
                    // (`row-delete="end"`: the screen's own button for a row, in place of its bin)
                    const action = end && typeof this.rowAction === 'function' ? this.rowAction(row) : null;
                    if (action) {
                        const b = make('button', 'dbmn-row-action');
                        b.type = 'button';
                        b.title = action.title || '';
                        b.setAttribute('aria-label', action.title || '');
                        // (a word on it, when the screen gives one: "Override"; then the icon only if named)
                        if (action.label) { b.classList.add('has-label'); if (action.icon && window.Icons) window.Icons.setIcon(b, action.icon); b.append(document.createTextNode(action.label)); }
                        else if (window.Icons) window.Icons.setIcon(b, action.icon || 'pencil');
                        // (on the press, as the bin's)
                        b.addEventListener('mousedown', event => { if (event.button !== 0) return; event.preventDefault(); event.stopPropagation(); action.run(row); });
                        b.addEventListener('click', event => { event.stopPropagation(); if (event.detail === 0) action.run(row); });
                        wrap.append(b);
                        return wrap;
                    }
                    // (the empty last row: nothing to delete)
                    if (this._isBlank(row)) { if (!end) wrap.append(make('span', 'dbmn-row-num', String(place + 1))); return wrap; }
                    // (a row the screen keeps from being deleted: its number only)
                    if (typeof this.rowDeletable === 'function' && !this.rowDeletable(row)) { if (!end) wrap.append(make('span', 'dbmn-row-num', String(place + 1))); return wrap; }
                    const bin = make('button', 'dbmn-row-delete');
                    bin.type = 'button';
                    bin.title = 'Delete row (Ctrl+Z to undo)';
                    bin.setAttribute('aria-label', `Delete row ${place + 1}`);
                    if (window.Icons) window.Icons.setIcon(bin, 'trash-2');
                    // On the press, not the click: a cell open for typing closes on the press and the
                    // rows are drawn again, so the click would land on a bin no longer there
                    bin.addEventListener('mousedown', event => {
                        if (event.button !== 0) return;
                        event.preventDefault();
                        event.stopPropagation();
                        this._deleteRow(row);
                    });
                    // (the keyboard's Enter or Space on the bin: a click with no press before it)
                    bin.addEventListener('click', event => { event.stopPropagation(); if (event.detail === 0) this._deleteRow(row); });
                    if (!end) wrap.append(make('span', 'dbmn-row-num', String(place + 1)));
                    wrap.append(bin);
                    return wrap;
                }
            };
        },
        /** `add-row`: an empty row always last. */
        _blankOn() { return this.hasAttribute('add-row') && this._editable(); },
        /** Is this that last empty row: no bin, no move, no key asked of it, never counted. */
        _isBlank(row) {
            if (!row || row !== this._rows[this._rows.length - 1]) return false;
            return typeof this.isEmptyLast === 'function' ? !!this.isEmptyLast(row) : this._blankOn() && this._rowEmpty(row);
        },
        /** Nothing typed in it: every text cell empty (a yes/no cell does not count). */
        _rowEmpty(row) {
            return !(this._all || []).some(c => !own(c.id) && !(c.editor && c.editor.type === 'checkbox') && textOf(row[c.id]).trim());
        },
        /** One empty row last, never two (an undo can empty the row before it). True when the rows changed. */
        _blankKeep() {
            // (no columns yet: every row would read as empty)
            if (!this._blankOn() || !(this._all || []).some(c => !own(c.id))) return false;
            const rows = this._rows;
            const had = rows.length;
            while (rows.length > 1 && this._rowEmpty(rows[rows.length - 1]) && this._rowEmpty(rows[rows.length - 2])) rows.pop();
            if (rows.length && this._rowEmpty(rows[rows.length - 1])) { if (rows.length !== had) this._places = null; return rows.length !== had; }
            const row = {};
            (this._all || []).forEach(c => { if (!own(c.id)) row[c.id] = ''; });
            const made = new CustomEvent('dbmn-table-add-row', { bubbles: true, detail: { row, blank: true } });
            this.dispatchEvent(made);
            rows.push(made.detail.row || row);
            this._places = null;
            return true;
        },
        /** A row's place among the rows shown (-1: not shown). */
        _placeOf(row) {
            if (!this._places) {
                this._places = new Map();
                this._view.forEach((i, at) => this._places.set(this._rows[i], at));
            }
            const at = this._places.get(row);
            return at === undefined ? -1 : at;
        },
        /** Rows added or deleted (and put back): the screen hears dbmn-table-rows { kind, row, index, rows }. */
        _rowsChanged(kind, row, index) {
            this._blankKeep();
            this._keyCounts = null;
            this._refresh();
            this.dispatchEvent(new CustomEvent('dbmn-table-rows', { bubbles: true, detail: { kind, row, index, rows: this._rows } }));
        },
        /** `row-delete`: the row goes (Ctrl+Z puts it back). dbmn-table-delete-row first (cancelable). */
        _deleteRow(row) {
            const index = this._rows.indexOf(row);
            if (index < 0) return;
            this._editInit();
            if (this._editing) this._editing.finish(true, null, true);
            if (typeof this.rowAction === 'function' && this.rowAction(row)) return;
            if (this._isBlank(row)) return;
            const asked = new CustomEvent('dbmn-table-delete-row', { bubbles: true, cancelable: true, detail: { row, index } });
            if (!this.dispatchEvent(asked)) return;
            this._rows.splice(index, 1);
            this._undo.push({ rows: 'delete', row, at: index });
            this._redo = [];
            this._rowsChanged('delete', row, index);
        },
        /** Undo (back) or redo of a row added or deleted. */
        _rowsAgain(entry, back) {
            if (entry.rows === 'move') {
                const at = this._rows.indexOf(entry.row);
                if (at < 0) return;
                this._rows.splice(at, 1);
                this._rows.splice(back ? entry.from : entry.to, 0, entry.row);
                this._rowsChanged('move', entry.row, back ? entry.from : entry.to);
                this._holdRow(entry.row);
                return;
            }
            const remove = (entry.rows === 'add') === back;
            if (remove) {
                const at = this._rows.indexOf(entry.row);
                if (at >= 0) this._rows.splice(at, 1);
                this._rowsChanged('delete', entry.row, at);
            } else {
                this._rows.splice(Math.min(entry.at, this._rows.length), 0, entry.row);
                this._rowsChanged('add', entry.row, entry.at);
            }
        },

        /** Rows may move now: `row-move` on an editable table, and no column sorting them. */
        _rowsMove() { return this.hasAttribute('row-move') && this._editable() && !this._sort; },
        /**
         * `row-move`: `row` up (-1) or down (1) past the row shown beside it, or to the top ('top').
         * In the kept order it takes that row's place (with a search on, the rows not shown between
         * stay where they are). dbmn-table-move-row first (cancelable). True when it moved.
         */
        _moveRow(row, step) {
            if (!row || !this._rowsMove() || this._isBlank(row)) return false;
            const from = this._rows.indexOf(row);
            if (from < 0) return false;
            let to;
            if (step === 'top') {
                if (from === 0) return false;
                to = 0;
            } else {
                const beside = this._view[this._placeOf(row) + step];
                if (beside === undefined || this._isBlank(this._rows[beside])) return false;
                to = beside;
            }
            this._editInit();
            if (this._editing) this._editing.finish(true, null, true);
            const asked = new CustomEvent('dbmn-table-move-row', { bubbles: true, cancelable: true, detail: { row, from, to } });
            if (!this.dispatchEvent(asked)) return false;
            // (up: before the row passed; down: after it, which is `to` once the row is out)
            this._rows.splice(from, 1);
            this._rows.splice(to, 0, row);
            this._undo.push({ rows: 'move', row, from, to });
            this._redo = [];
            this._rowsChanged('move', row, to);
            this._holdRow(row);
            return true;
        },
        /** The row's cell held again where it now is (the column held before, else its first). */
        _holdRow(row) {
            const at = this._placeOf(row);
            if (at < 0) return;
            const id = (this._active && this._columns.some(c => c.id === this._active.id)) ? this._active.id
                : (this._columns.find(c => !own(c.id)) || {}).id;
            if (id) this._select(at, id);
        },
        /** `row-move`: a right-click on a row: Move up, Move down, Move to top (and Delete row with `row-delete`). */
        _rowMenu(event, row) {
            if (!window.DbmnContextMenu || !this._editable() || this._isBlank(row)) return;
            const place = this._placeOf(row);
            const sorted = !!this._sort;
            const why = sorted ? 'Not while a column sorts the rows: take the sort off first' : '';
            const items = [
                { id: 'up', label: 'Move up', icon: 'arrow-up', disabled: sorted || place <= 0, title: why || 'Alt+↑' },
                { id: 'down', label: 'Move down', icon: 'arrow-down', disabled: sorted || place < 0 || place >= this._view.length - 1 || this._isBlank(this._rowAt(place + 1)), title: why || 'Alt+↓' },
                { id: 'top', label: 'Move to top', icon: 'arrow-up-to-line', disabled: sorted || this._rows.indexOf(row) === 0, title: why }
            ];
            if (this.hasAttribute('row-delete')) items.push({ separator: true }, { id: 'delete', label: 'Delete row', icon: 'trash-2', danger: true });
            window.DbmnContextMenu.show(event, items, id => {
                if (id === 'delete') this._deleteRow(row);
                else this._moveRow(row, id === 'top' ? 'top' : id === 'up' ? -1 : 1);
            });
        },

        /**
         * `as-number`: a column of text the screen may read as numbers, for its total and its sort ("Treat as number",
         * James 2026-12-21), and back ("Treat as text"). The table only asks: dbmn-table-as-number { id, on }; the screen
         * checks every value and gives the columns again, the one it took as { numbers: true, asNumber: true }.
         */
        _asNumberItems(column) {
            if (!this.hasAttribute('as-number') || column.nested || column.group) return [];
            const ask = on => () => this.dispatchEvent(new CustomEvent('dbmn-table-as-number', { bubbles: true, detail: { id: column.id, on } }));
            if (column.asNumber) return [{ id: 'as-text', label: 'Treat as text', icon: 'arrow-down-a-z', run: ask(false) }];
            if (this._numbers(column)) return [];
            return [{ id: 'as-number', label: 'Treat as number', icon: 'arrow-down-0-1', run: ask(true) }];
        },
        /** `edit-columns`: a column's heading menu renames it, adds one after it, or deletes it. */
        _columnEdits(column) {
            if (!this._editable() || !this.hasAttribute('edit-columns') || own(column.id) || column.editable === false || !window.DbmnModal) return [];
            const data = this._all.filter(c => !own(c.id));
            const items = [
                { id: 'rename', label: 'Rename column…', icon: 'pencil', run: () => this._renameColumn(column) },
                { id: 'add', label: 'Add a column after', icon: 'plus', run: () => this._addColumn(column) }
            ];
            if (data.length > 1) items.push({ id: 'delete', label: 'Delete column', icon: 'trash-2', danger: true, run: () => this._deleteColumn(column) });
            return items;
        },
        /** A column's name, asked for: one no other column has. Resolves to the name, or null. */
        async _askName(title, value, action, mine) {
            const result = await window.DbmnModal.show({
                title,
                fields: [{ id: 'name', type: 'text', label: 'Name', value: value || '', required: true }],
                actions: [{ id: 'cancel', label: 'Cancel', variant: 'secondary' }, { id: 'ok', label: action, variant: 'primary' }]
            });
            if (!result || result.actionId !== 'ok') return null;
            const name = String((result.fields && result.fields.name) || '').trim();
            if (!name) return null;
            if (this._all.some(c => c !== mine && !own(c.id) && String(c.name || c.id).toLowerCase() === name.toLowerCase())) {
                await window.DbmnModal.alert({ title: 'That name is taken', body: `There is already a column named ${name}.` });
                return null;
            }
            return name;
        },
        /** Columns changed: dbmn-table-columns { kind, id, name, … } first (cancelable; the screen may change detail.id). */
        _columnsAsk(detail) {
            const asked = new CustomEvent('dbmn-table-columns', { bubbles: true, cancelable: true, detail });
            return this.dispatchEvent(asked) ? asked.detail : null;
        },
        async _renameColumn(column) {
            const name = await this._askName(`Rename ${column.name || column.id}`, column.name || column.id, 'Rename', column);
            if (!name || name === column.name) return;
            if (!this._columnsAsk({ kind: 'rename', id: column.id, name, old: column.name })) return;
            column.name = name;
            this._refresh();
        },
        async _addColumn(after) {
            const name = await this._askName('Add a column', '', 'Add', null);
            if (!name) return;
            // Its id: the name, made unique (the screen may give its own)
            let id = name;
            for (let n = 2; this._all.some(c => c.id === id); n++) id = `${name} ${n}`;
            const told = this._columnsAsk({ kind: 'add', id, name, after: after.id });
            if (!told) return;
            const column = { id: told.id, name };
            this._all.splice(this._all.indexOf(after) + 1, 0, column);
            this._columns.splice(this._columns.indexOf(after) + 1, 0, column);
            this._rows.forEach(row => { if (!(column.id in row)) row[column.id] = ''; });
            this._sized = false;
            this._refresh();
            const first = this._view.length ? 0 : -1;
            if (first >= 0) this._select(first, column.id);
        },
        async _deleteColumn(column) {
            const name = column.name || column.id;
            const yes = await window.DbmnModal.confirm({ title: `Delete the column ${name}?`, body: 'Its values go from every row.', confirmLabel: 'Delete', confirmVariant: 'danger' });
            if (!yes || !this._columnsAsk({ kind: 'delete', id: column.id, name })) return;
            if (this._editing) this._editing.finish(false, null, true);
            this._all = this._all.filter(c => c !== column);
            this._columns = this._columns.filter(c => c !== column);
            this._rows.forEach(row => { delete row[column.id]; });
            if (this._active && this._active.id === column.id) this._active = null;
            // (its edits can no longer be undone)
            this._undo = (this._undo || []).filter(entry => entry.rows || !entry.some(ch => ch.id === column.id));
            this._redo = [];
            this._sized = false;
            this._keyCounts = null;
            this._refresh();
        },

        /** How many rows hold a key column's value (over every row, not only those shown). */
        _keyCount(id, value) {
            if (!this._keyCounts) this._keyCounts = new Map();
            let counts = this._keyCounts.get(id);
            if (!counts) {
                counts = new Map();
                this._rows.forEach(row => {
                    const v = textOf(row[id]).trim();
                    if (v) counts.set(v, (counts.get(v) || 0) + 1);
                });
                this._keyCounts.set(id, counts);
            }
            return counts.get(textOf(value).trim()) || 0;
        },
        /** A key column's cell: amber when its value is in another row too, or when it has none. */
        _markKey(td, column, value, row) {
            const text = textOf(value).trim();
            const name = column.name || column.id;
            // `unique`: each value in one row, a repeat amber; a blank is fine (a key needs a value)
            if (column.unique && !column.key) {
                const n = text ? this._keyCount(column.id, value) : 0;
                if (n > 1) {
                    td.classList.add('dbmn-cell-key-duplicate');
                    // (a lookup takes the first of them, top to bottom: the manager for James, 2026-11-23)
                    td.title = `${text} is in ${name} ${n} times: a lookup in ${name} uses the first, top to bottom` + (this.hasAttribute('row-move') ? ' (Alt+↑ moves a row up)' : '');
                }
                return;
            }
            if (!text) {
                if (row && this._isBlank(row)) return;
                td.classList.add('dbmn-cell-key-missing');
                td.title = `${name} is the key: it needs a value`;
                return;
            }
            const n = this._keyCount(column.id, value);
            if (n > 1) {
                td.classList.add('dbmn-cell-key-duplicate');
                td.title = `${name} ${text} is in ${n} rows: a key is in one row only`;
            }
        }
    });

    /** What stops a table with a key from being kept: [{ row, id, value, kind: 'duplicate' | 'missing' }]. */
    Object.defineProperty(DbmnTable.prototype, 'keyProblems', {
        get() {
            const out = [];
            this._columns.filter(c => c.key).forEach(column => {
                this._rows.forEach(row => {
                    if (this._isBlank(row)) return;
                    const text = textOf(row[column.id]).trim();
                    if (!text) out.push({ row, id: column.id, value: '', kind: 'missing' });
                    else if (this._keyCount(column.id, text) > 1) out.push({ row, id: column.id, value: text, kind: 'duplicate' });
                });
            });
            return out;
        }
    });

    /** The held cell: { index (among the rows shown), id, row }, or null. */
    Object.defineProperty(DbmnTable.prototype, 'held', {
        get() {
            const a = this._active;
            if (!a) return null;
            return { index: a.index, id: a.id, row: this._rowAt(a.index) };
        }
    });

    /** For a screen's own cells (a column's render or cell, a record's window): the same marks. */
    DbmnTable.showSpecial = showSpecial;
    DbmnTable.hasSpecial = text => typeof text === 'string' && hasSpecial(text);
    window.DbmnTable = DbmnTable;

    customElements.define('dbmn-table', DbmnTable);
})();
