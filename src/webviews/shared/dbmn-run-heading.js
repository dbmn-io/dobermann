// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * <dbmn-run-heading>: a run's one line at the top of its screen (design system; James, 2026-11-24, the Console and
 * Run Batch mock, #464): the environment as a link, the run's name renamed in place (<dbmn-name>, as on Query),
 * ⓘ for the run's details, and the run's tabs with their counts. It replaces the Console's heading band and its
 * Settings tab; Run Batch wears the same line, its tabs appearing as the run takes shape (Input, then Requests).
 *
 *   <dbmn-run-heading id="heading"></dbmn-run-heading>
 *   heading.environment = { name: 'DBMN Local' };          // the link's words; a click: dbmn-run-heading-environment
 *   heading.environment = { name: 'Staging', headers: [{ name: 'org', value: '101-TEST' }] }   // and the header values the
 *                                     run sent, after the name ("Staging · 101-TEST"; James, 2026-12-17: "almost more important
 *                                     than the environment", several virtual environments on one)
 *   heading.name = 'Inventory-Errors 20 Nov 20:14';        // the name; heading.unnamed = true for a default one
 *   heading.tabs = [{ id: 'input', label: 'Input', count: 1000 },
 *                   { id: 'requests', label: 'Requests', count: 5 },
 *                   { id: 'success', label: 'Completed', count: 4, tone: 'ok' },
 *                   { id: 'errors', label: 'Error', count: 1, tone: 'error' }];
 *   heading.active = 'requests';
 *   heading.marks = [node];          // the screen's own marks after ⓘ, as it made them (none by default)
 *   { id: 'input', label: 'Input', count: 1000, issues: 3 }   // issues: an amber count to fix; a click on it:
 *                                                            // dbmn-run-heading-issues { id } (the tab itself still switches)
 *   heading.setIssues('input', 2);
 *   heading.setCount('errors', 2);  heading.setHidden('errors', false);   // as the run goes; heading.has('errors')
 *
 *   dbmn-run-heading-tab   { id }   a tab was picked (the screen sets `active` when it has moved)
 *   dbmn-run-heading-info  {}       ⓘ (the screen opens the run's details)
 *   dbmn-run-heading-environment {} the environment's link
 *   heading.endpoint = { name: 'Update item' };           // its endpoint: an icon before the name, the name in its tooltip; a click: dbmn-run-heading-endpoint
 *   dbmn-run-heading-endpoint {}    the endpoint's link (James, 2026-12-17: "the link for the actual endpoint is really hard to get to")
 *   heading.sent = { object: 'Purchase order', variant: 'Default' };   what the run sent (dobermann#74): first, a link, its
 *                                    package icon; a click: dbmn-run-heading-object (the object opened on that variant)
 *   dbmn-name-change       { name } bubbles up from the name, as <dbmn-name> sends it
 *
 * The tabs wear <dbmn-choices>' look (shared/dbmn-choices.js, issue #46): a recessed track, the open one raised,
 * each with its icon (by id, or `icon`), its word and its count; narrow, the words go first, then the counts. No
 * colour: `tone` is accepted and no longer tints (James, 2026-12-08: shapes, not colours). A count that changes
 * pulses once. A tab's `count` left out shows no count; `hidden: true` keeps the tab unseen.
 * Draws in the page (no shadow root); no business logic. Needs dbmn-name.js, dbmn-choices.js and icons.js; styles in
 * tabs.css.
 */
(function () {
    'use strict';
    if (typeof window === 'undefined' || !window.customElements || customElements.get('dbmn-run-heading')) return;

    // Each tab's icon by its id (a tab may name its own: icon): Lucide, from icons.js (issue #46, James 2026-12-08)
    const ICONS = { requests: 'layers', input: 'file-spreadsheet', success: 'circle-check', errors: 'circle-x', links: 'link', raw: 'scroll-text', request: 'file-text', logs: 'scroll-text' };
    // (the count as it is: the Console's tabs, lessons and specs read "1200", not "1,200")
    const count = n => String(n);
    function make(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    class DbmnRunHeading extends HTMLElement {
        constructor() {
            super();
            this._environment = null;
            this._endpoint = null;
            this._name = '';
            this._unnamed = false;
            this._tabs = [];
            this._active = null;
            this._counts = new Map();   // (each tab's last count, to pulse one that changed)
            this._built = false;
        }
        set environment(e) { this._environment = e || null; this._drawEnvironment(); }
        /** The run's endpoint, when it still exists: its name as a link (null: none shown). */
        set endpoint(e) { this._endpoint = e && e.name ? e : null; this._drawEndpoint(); }
        get endpoint() { return this._endpoint; }
        /** The business object and variant the run sent (dobermann#74): the line leads with them (null: none). */
        set sent(s) { this._sent = s && s.object ? s : null; this._drawSent(); }
        get sent() { return this._sent || null; }
        get environment() { return this._environment; }
        set name(v) { this._name = v || ''; if (this._nameEl) this._nameEl.value = this._name; }
        get name() { return this._name; }
        set unnamed(v) { this._unnamed = !!v; if (this._nameEl) this._nameEl.unnamed = this._unnamed; }
        get unnamed() { return this._unnamed; }
        set tabs(list) { this._tabs = Array.isArray(list) ? list : []; this._drawTabs(); }
        get tabs() { return this._tabs; }
        /** The screen's own marks after ⓘ (the Console's "Runs in DBMN for VS Code"): nodes it made, put in as they are. */
        set marks(nodes) { this._marks = Array.isArray(nodes) ? nodes.filter(Boolean) : []; if (this._marksEl) this._marksEl.replaceChildren(...this._marks); }
        set active(id) { this._active = id; this._drawTabs(); }
        get active() { return this._active; }
        /** One tab's count, or whether it shows, changed as the run goes (the rest kept): the screen never edits the buttons. */
        setCount(id, n) { this._patch(id, { count: n }); }
        setHidden(id, hidden) { this._patch(id, { hidden: !!hidden }); }
        setIssues(id, n) { this._patch(id, { issues: Number(n) || 0 }); }
        has(id) { return this._tabs.some(t => t && t.id === id && !t.hidden); }
        _patch(id, change) {
            let changed = false;
            this._tabs = this._tabs.map(t => {
                if (!t || t.id !== id) return t;
                if (Object.keys(change).every(k => t[k] === change[k])) return t;
                changed = true;
                return { ...t, ...change };
            });
            if (changed) this._drawTabs();
        }

        connectedCallback() {
            if (this._built) return;
            this._built = true;
            this.setAttribute('role', 'banner');
            const title = make('div', 'dbmn-run-title');
            this._envEl = make('button', 'dbmn-run-env');
            this._envEl.type = 'button';
            this._envEl.addEventListener('click', () => this.dispatchEvent(new CustomEvent('dbmn-run-heading-environment', { bubbles: true })));
            const colon = make('span', 'dbmn-run-sep', ':');
            colon.setAttribute('aria-hidden', 'true');
            this._nameEl = document.createElement('dbmn-name');
            this._nameEl.setAttribute('label', 'Run name');
            this._nameEl.setAttribute('max', '80');
            this._nameEl.value = this._name;
            this._nameEl.unnamed = this._unnamed;
            const info = make('button', 'dbmn-run-info icon');
            info.type = 'button';
            info.dataset.icon = 'info';
            if (window.Icons) window.Icons.setIcon(info, 'info');
            info.title = 'This run: where it went, how it ran';
            info.setAttribute('aria-label', info.title);
            info.addEventListener('click', () => this.dispatchEvent(new CustomEvent('dbmn-run-heading-info', { bubbles: true })));
            // The endpoint: one click to it (the Endpoints rail's icon, then its name)
            this._endpointEl = make('button', 'dbmn-run-endpoint');
            this._endpointEl.type = 'button';
            this._endpointEl.addEventListener('click', () => this.dispatchEvent(new CustomEvent('dbmn-run-heading-endpoint', { bubbles: true })));
            this._marksEl = make('span', 'dbmn-run-marks');
            this._marksEl.replaceChildren(...(this._marks || []));
            // What was sent (dobermann#74): the object and its variant, a link to them
            this._sentEl = make('button', 'dbmn-run-sent');
            this._sentEl.type = 'button';
            this._sentEl.addEventListener('click', () => this.dispatchEvent(new CustomEvent('dbmn-run-heading-object', { bubbles: true })));
            // (environment : [endpoint] name ⓘ: James, 2026-12-17, "environment: ICON for endpoint batch name (info)";
            //  an object's run: environment : [object · variant] [endpoint] name ⓘ, James 2026-12-21)
            title.append(this._envEl, colon, this._sentEl, this._endpointEl, this._nameEl, info, this._marksEl);
            // (its tabs wear <dbmn-choices>' look, a recessed track, and give way as it does: words, then counts)
            this._tabsEl = make('div', 'dbmn-run-tabs dbmn-choices');
            this._tabsEl.setAttribute('role', 'tablist');
            this.append(title, this._tabsEl);
            if (window.ResizeObserver) new ResizeObserver(() => this._fitSoon()).observe(this);
            this._drawEnvironment();
            this._drawEndpoint();
            this._drawSent();
            this._drawTabs();
        }

        _drawSent() {
            if (!this._sentEl) return;
            const s = this._sent;
            this._sentEl.hidden = !s;
            this._sentEl.replaceChildren();
            if (!s) return;
            const icon = make('span', 'dbmn-run-sent-icon');
            icon.dataset.icon = 'package';
            if (window.Icons) window.Icons.setIcon(icon, 'package');
            this._sentEl.append(icon, make('span', 'dbmn-run-sent-object', s.object));
            if (s.variant) this._sentEl.append(make('span', 'dbmn-run-sent-sep', '·'), make('span', 'dbmn-run-sent-variant', s.variant));
            this._sentEl.title = `Open ${s.object}${s.variant ? ` on ${s.variant}` : ''}, the object this run sent`;
            this._sentEl.setAttribute('aria-label', this._sentEl.title);
        }

        _drawEndpoint() {
            if (!this._endpointEl) return;
            const e = this._endpoint;
            this._endpointEl.hidden = !e;
            this._endpointEl.replaceChildren();
            if (!e) return;
            const icon = make('span', 'dbmn-run-endpoint-icon');
            icon.dataset.icon = 'notebook-tabs';
            if (window.Icons) window.Icons.setIcon(icon, 'notebook-tabs');
            // (the icon alone, before the run's name, dressed as ⓘ: a run's name is most often its endpoint's, and the two side by
            // side were too much (James, 2026-12-17: "It's just too much stuff here now"); its name is in the tooltip)
            this._endpointEl.append(icon);
            this._endpointEl.title = `Open the endpoint ${e.name}`;
            this._endpointEl.setAttribute('aria-label', this._endpointEl.title);
        }

        _drawEnvironment() {
            if (!this._envEl) return;
            const e = this._environment;
            this._envEl.hidden = !e;
            this._envEl.replaceChildren();
            const headers = e && Array.isArray(e.headers) ? e.headers.filter(h => h && h.value !== undefined && h.value !== null && String(h.value) !== '') : [];
            if (e) {
                this._envEl.append(make('span', 'dbmn-run-env-name', e.name));
                // (each header value the run sent, after the name: what tells one virtual environment from another)
                headers.forEach(h => this._envEl.append(' · ', make('span', 'dbmn-run-env-header', String(h.value))));
            }
            this._envEl.title = e
                ? `Open the environment ${e.name}` + (headers.length ? `\n${headers.map(h => `${h.name}: ${h.value}`).join('\n')}` : '')
                : '';
            const sep = this.querySelector('.dbmn-run-sep');
            if (sep) sep.hidden = !e;
        }

        _drawTabs() {
            if (!this._tabsEl) return;
            const tabs = this._tabs.filter(Boolean);
            // (the same tabs as drawn: each kept and brought up to date, so a click never lands on a button being
            //  replaced while the counts go live; other tabs: drawn again. A hidden tab is kept, unseen, with its count)
            const have = [...this._tabsEl.children];
            let arrived = [];
            if (have.length !== tabs.length || have.some((b, i) => b.dataset.tab !== tabs[i].id)) {
                // (the tabs it had are kept, the new ones made: only a new one is seen to arrive)
                const byId = new Map(have.map(b => [b.dataset.tab, b]));
                const next = tabs.map(t => byId.get(t.id) || this._tabButton(t));
                arrived = next.filter(b => !byId.has(b.dataset.tab));
                this._tabsEl.replaceChildren(...next);
            }
            [...this._tabsEl.children].forEach((b, i) => this._fillTab(b, tabs[i]));
            // A tab that arrives on a heading already on screen grows in (James, 2026-12-10, Run Batch's Requests at
            // Review: "GROW the BLACK BOX, then have Requests grow into its spot… NO SHIFT"); the first drawing doesn't
            const seen = this.isConnected && this.getClientRects().length > 0;
            if (seen && this._shown) arrived.filter(b => !b.hidden).forEach(b => this._growIn(b));
            // (shown: on screen with tabs. A heading drawn empty and then given its tabs is opening, not gaining one)
            if (seen && tabs.some(t => !t.hidden)) this._shown = true;
            // (fitted again only when the tabs' widths can have changed: a tab in or out, a word, a count's number of
            //  digits. A live run's counts change four times a second, and each fit measured the track again: 740 ms of
            //  a 45 s run, 2026-12-09. A change of room is the ResizeObserver's)
            const shape = tabs.map(t => [t.id, !!t.hidden, t.label, t.count === undefined || t.count === null ? -1 : count(t.count).length, t.issues || 0].join('|')).join(';');
            if (shape !== this._fitShape) { this._fitShape = shape; this._fitSoon(); }
        }
        /**
         * A new tab grows in, in two parts: the track widens by the tab's width, the tab itself still unseen; then its
         * icon, word and count grow into the room. Only the track's right edge moves: nothing before it shifts. The
         * fit waits for the end (it would measure a tab half grown and give the words away).
         */
        _growIn(b) {
            if (!b.animate || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
            const width = b.getBoundingClientRect().width;
            if (!width) return;
            const parts = [...b.children];
            this._growing = (this._growing || 0) + 1;
            b.style.overflow = 'hidden';
            parts.forEach(p => { p.style.opacity = '0'; });
            const widen = b.animate([
                { width: '0px', minWidth: '0px', paddingLeft: '0px', paddingRight: '0px', marginLeft: '0px', marginRight: '0px' },
                { width: `${width}px`, minWidth: '0px' }
            ], { duration: 220, easing: 'cubic-bezier(0.2, 0, 0, 1)' });
            widen.finished.catch(() => undefined).then(() => {
                b.style.overflow = '';
                const shows = parts.map(p => p.animate([
                    { opacity: 0, transform: 'scale(0.6)' },
                    { opacity: 1, transform: 'scale(1)' }
                ], { duration: 200, easing: 'cubic-bezier(0.2, 0, 0, 1.2)' }));
                parts.forEach(p => { p.style.opacity = ''; });
                return Promise.all(shows.map(a => a.finished.catch(() => undefined)));
            }).then(() => {
                this._growing -= 1;
                if (!this._growing) this._fitSoon();
            });
        }
        _fitSoon() {
            if (this._growing) return;
            if (this._fitting || !this._tabsEl || !window.DbmnChoices) return;
            this._fitting = requestAnimationFrame(() => { this._fitting = 0; if (this.isConnected) window.DbmnChoices.fit(this._tabsEl); });
        }
        _tabButton(t) {
            const b = make('button', 'tab-item dbmn-run-tab dbmn-choice');
            b.type = 'button';
            b.dataset.tab = t.id;
            b.setAttribute('role', 'tab');
            const icon = t.icon || ICONS[t.id];
            if (icon) {
                const i = make('span', 'dbmn-choice-icon');
                i.setAttribute('aria-hidden', 'true');
                if (window.Icons) window.Icons.setIcon(i, icon);
                b.append(i);
            } else {
                b.classList.add('no-icon');
            }
            b.append(make('span', 'dbmn-run-tab-label dbmn-choice-label'));
            b.addEventListener('click', event => {
                if (event.target.closest('.dbmn-run-issues')) return;
                this.dispatchEvent(new CustomEvent('dbmn-run-heading-tab', { bubbles: true, detail: { id: t.id } }));
            });
            return b;
        }
        _fillTab(b, t) {
            const on = t.id === this._active;
            b.classList.toggle('active', on);
            b.classList.toggle('is-on', on);
            // (the name in the tooltip: the word may have made way for the icon)
            const hasCount = t.count !== undefined && t.count !== null;
            b.title = hasCount ? `${t.label}: ${count(t.count)}` : t.label;
            b.setAttribute('aria-selected', String(on));
            b.hidden = !!t.hidden;
            b.querySelector('.dbmn-run-tab-label').textContent = t.label;
            let badge = b.querySelector('.dbmn-run-count');
            if (t.count === undefined || t.count === null) { if (badge) badge.remove(); }
            else {
                if (!badge) {
                    badge = make('span', 'tab-count dbmn-run-count dbmn-choice-count');
                    badge.dataset.tab = t.id;   // (as every tab strip's count: .tab-count[data-tab])
                    b.querySelector('.dbmn-run-tab-label').after(badge);
                }
                badge.className = 'tab-count dbmn-run-count dbmn-choice-count';
                const text = count(t.count);
                if (badge.textContent !== text) badge.textContent = text;
                const was = this._counts.get(t.id);
                if (was !== undefined && was !== t.count) {
                    badge.classList.add('is-changed');
                    setTimeout(() => badge.classList.remove('is-changed'), 400);
                }
                this._counts.set(t.id, t.count);
            }
            // (issues: an amber count of what needs fixing, the Input tab's invalid rows; a click on it says so)
            let issues = b.querySelector('.dbmn-run-issues');
            if (!(t.issues > 0)) { if (issues) issues.remove(); }
            else {
                if (!issues) {
                    issues = make('span', 'dbmn-run-issues');
                    issues.setAttribute('role', 'button');
                    issues.tabIndex = 0;
                    const ask = event => { event.stopPropagation(); this.dispatchEvent(new CustomEvent('dbmn-run-heading-issues', { bubbles: true, detail: { id: t.id } })); };
                    issues.addEventListener('click', ask);
                    issues.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); ask(event); } });
                    b.append(issues);
                }
                issues.textContent = count(t.issues);
                issues.title = t.issuesTitle || `${count(t.issues)} to fix: show them`;
                issues.setAttribute('aria-label', issues.title);
            }
        }
    }
    customElements.define('dbmn-run-heading', DbmnRunHeading);
})();
