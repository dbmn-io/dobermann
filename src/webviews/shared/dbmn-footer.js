// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The footer every main screen wears, as custom elements (the design system: see the Design
 * system tab of a development build, src/webviews/design-system).
 *
 *   <dbmn-footer>
 *       <dbmn-actions>
 *           <button class="btn btn-secondary" data-click="query:back">Back</button>
 *           <button class="btn btn-primary" data-click="query:next">Next: Columns</button>
 *       </dbmn-actions>
 *       <dbmn-steps id="steps" label="Query steps"></dbmn-steps>
 *   </dbmn-footer>
 *
 * Left, what the user can do: standard buttons, the main one last. Right, how far along, in one
 * box of one height: <dbmn-steps> when the tasks are the user's, <dbmn-progress> when they are
 * the system's, <dbmn-status> for a few words. One of them at a time, never two.
 *
 * The elements draw in the page itself (no shadow root): the shared sheets, the theme's colours,
 * help mode and DbmnActions reach inside as they reach any element. They hold no business
 * logic: a screen sets what to show and hears what was clicked.
 *
 * Needs shared/icons.js (loaded first) and shared/dbmn-footer.css.
 *
 * ── <dbmn-steps> ──
 *   el.steps = [{ label: 'Views', help: 'reports#views' }, …];   // once
 *   el.render(states, current);     // states[i]: { status, issue, checking, title, waitsFor }
 *                                   // status: current, done, needs, available, blocked, pending, locked, skipped
 *   el.addEventListener('dbmn-step', e => goTo(e.detail.step));   // 1-based; only steps that are open
 *   el.summary = ['3 views', '19 columns', '412 of 5,310 rows'];  // what is on screen
 *   el.summary = ['3 views', { text: '1.2M rows', title: '1,234,567 rows' }];   // a part shortened, whole on hover
 *   el.folded = true;               // the wizard is done: the steps slide away behind the summary
 *                                   // button, which opens the list of steps
 *
 * The current step's highlight slides from step to step, and folding is shown, not cut: the user
 * sees where the steps went. Neither moves for someone who asked for less motion.
 *
 * ── <dbmn-progress phase="Executing" count="91 of 501" note="<1m left" value="18" tone="ok|warn|error" busy> ──
 *   One line: what is happening, how far, and the one time that matters now (`note`: time left
 *   while it runs, time taken once done).
 *   el.stats = [{ label: 'Started', value: '09:15:02' }, { label: 'Taken', value: '13s' }, …];
 *                                   // the rest, a click (or a hover) away
 *   A figure the user may change takes its choices or its limits:
 *     { id: 'threads', label: 'Threads', value: 8, options: [1, 2, 4, 8, 16], max: 8 }   a button each; over `max`, switched off
 *     { id: 'retries', label: 'Retries', value: 2, min: 0, max: 5 }                      less and more buttons
 *     { id: 'stopOnError', label: 'Stop on next error', value: false }                   true or false: a switch
 *   The box asks with 'dbmn-progress-change' ({ id, value }); the screen decides (its controller
 *   keeps the limits) and sets the figure it settles on.
 *   stop[="Stop counting"]   a Stop link at the end: fires 'dbmn-progress-stop'; the screen stops it
 *   again[="Count again"]    once stopped, the link that starts it again: fires 'dbmn-progress-again'
 *   since="<ISO or ms>"      with no note: how long it has been going ("12 s"), counted by the element
 *   busy                     no figure yet: the fill sweeps
 *   inline                   in a page, above what it works on (Query's Results, its Join step): the
 *                            width it is given, the words wrapping under one another when narrow.
 *     <dbmn-progress inline phase="Comparing the records" count="420,000 records" value="29" note="About 40 s left" stop>
 *     <dbmn-progress inline busy phase="Comparing the records" since="2026-11-21T23:40:00Z" stop>   total not known yet
 *     <dbmn-progress inline tone="warn" phase="A large compare: 4 views, 420,000 records" note="About 40 s" stop>
 *     <dbmn-progress inline tone="error" phase="Too large to compare here: …">                      a refusal: no bar
 *     <dbmn-progress inline phase="Stopped" again="Count again">
 * ── <dbmn-status tone="ok|warn|error">Saved</dbmn-status> ──
 *   (inline: in a page, not the footer: the words in the tone's colour, edged in it, wrapping:
 *    <dbmn-status inline tone="warn">36 values repeat in C3: BL's record is compared with each.</dbmn-status>)
 */
(function () {
    'use strict';

    if (!window.customElements || customElements.get('dbmn-footer')) return;

    const CLICKABLE = ['done', 'needs', 'available'];
    /** Folding and unfolding: how long a step takes to slide behind (or out from behind) its neighbour. */
    const STAGE = 150;
    const FOLD_PROPS = ['--fold-x', '--fold-wait', '--fold-time', '--fold-z'];
    const DONE = ['done', 'skipped'];

    const icon = name => (window.Icons && window.Icons.icon(name)) || '';

    /** "12 s", "3 min 5 s": how long since a moment (ms). */
    function secondsSince(from) {
        const s = Math.max(0, Math.round((Date.now() - from) / 1000));
        return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
    }

    function make(tag, className, text) {
        const el = document.createElement(tag);
        if (className) el.className = className;
        if (text !== undefined) el.textContent = text;
        return el;
    }

    /** What a step's mark shows: a tick once done, a turning loader while it works, "!" when it needs the user, else its number. */
    function markFor(st, n) {
        if (st.checking) return { key: 'loader', html: icon('loader') };
        if (DONE.includes(st.status)) return { key: 'check', html: icon('check') };
        if (st.issue) return { key: '!', text: '!' };
        return { key: String(n), text: String(n) };
    }

    function setMark(el, mark) {
        if (el.dataset.mark === mark.key) return;
        el.dataset.mark = mark.key;
        if (mark.html) el.innerHTML = mark.html; else el.textContent = mark.text;
    }

    class DbmnFooter extends HTMLElement {
        connectedCallback() {
            // The window's bottom edge, as every screen's footer is (core.css); `inline` leaves it where it is put
            if (!this.hasAttribute('inline')) this.classList.add('webview-footer');
            if (!this.hasAttribute('role')) this.setAttribute('role', 'contentinfo');
        }
    }

    class DbmnActions extends HTMLElement {
        connectedCallback() {
            if (!this.hasAttribute('role')) this.setAttribute('role', 'group');
            if (!this.hasAttribute('aria-label')) this.setAttribute('aria-label', 'Actions');
        }
    }

    class DbmnStatus extends HTMLElement {
        connectedCallback() {
            if (!this.hasAttribute('role')) this.setAttribute('role', 'status');
        }
    }

    class DbmnProgress extends HTMLElement {
        static get observedAttributes() { return ['phase', 'count', 'value', 'note', 'stop', 'again', 'since']; }

        constructor() {
            super();
            this._stats = [];
            this._onOutside = e => { if (!this.contains(e.target)) this._close(); };
            this._onKey = e => { if (e.key === 'Escape' && this._list) { this._close(); this.focus(); } };
        }

        connectedCallback() {
            if (!this._fill) {
                // (the fill is cut to the box's corners by its own track, so the stats can open outside the box)
                const track = make('span', 'dbmn-progress-track');
                track.setAttribute('aria-hidden', 'true');
                this._fill = make('span', 'dbmn-progress-fill');
                track.append(this._fill);
                this._phase = make('span', 'dbmn-progress-phase');
                this._count = make('span', 'dbmn-progress-count');
                this._more = make('span', 'dbmn-progress-more');
                this._more.setAttribute('aria-hidden', 'true');
                this._more.innerHTML = icon('chevron-up');
                this._track = track;
                // Stop while it runs, Again once stopped: the screen hears them and decides
                this._acts = make('span', 'dbmn-progress-acts');
                this._stopBtn = this._act('stop', 'Stop');
                this._againBtn = this._act('again', 'Again');
                this._acts.append(this._stopBtn, this._againBtn);
                this.replaceChildren(track, this._phase, this._count, this._acts, this._more);
                this.addEventListener('click', event => {
                    // (a click inside the list is the list's own; asked of the click's path, since stepping a figure draws the list again mid-click)
                    if (!this._stats.length || (this._list && event.composedPath().includes(this._list))) return;
                    if (this._list) this._close(); else this._open();
                });
                this.addEventListener('keydown', event => {
                    if (!this._stats.length || (event.key !== 'Enter' && event.key !== ' ') || event.target !== this) return;
                    event.preventDefault();
                    if (this._list) this._close(); else this._open();
                });
            }
            this._draw();
        }

        disconnectedCallback() { this._close(); this._tick(false); }

        /**
         * The fill glides to each new figure rather than jumping (James, 2026-11-22: "dook dook dook").
         * The glide is an animation of the fill's scale, which runs on the graphics side: it keeps moving
         * while the page's thread is busy (in the web app Query reads a view on that same thread, so
         * anything the page animates itself freezes, then jumps). It is linear and a little longer than the
         * time between figures, so it is still moving when the next one arrives: one steady run, never a
         * hop then a wait. Each glide starts from where the fill is by its own reckoning: a CSS transition
         * would restart from where the busy page last heard it was, sometimes well behind, and the fill
         * jumped back. Its first figure, a figure going back, a sweep, or reduced motion: there at once.
         */
        _glide(value) {
            const now = performance.now();
            const fill = this._fill;
            const still = this._shown == null || value < this._shown || !this.isConnected || this.hasAttribute('busy')
                || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
            if (!still && value === this._shown) return;
            const from = this._showing(now);
            if (this._anim) { this._anim.cancel(); this._anim = null; }
            this._run = null;
            // (where it rests once a glide is over, and where it is at once without one)
            this.style.setProperty('--progress-x', String(value / 100));
            const was = this._at;
            this._at = now;
            this._shown = value;
            if (still) {
                // (nothing moving yet: its pace is learnt afresh from the figures that move it)
                this._gap = 0;
                this._moving = false;
                return;
            }
            // How often figures come, from the gaps between figures that moved it, smoothed so one late
            // figure doesn't slow the whole run. Never the time it sat still before its first move (a view
            // waiting its turn): that paced the glide far slower than the figures, so it was still at half
            // when the reading was done, and finished with a jump.
            if (this._moving) {
                const gap = now - was;
                this._gap = this._gap ? this._gap * 0.5 + gap * 0.5 : gap;
            }
            this._moving = true;
            let glide = this._gap ? Math.round(Math.min(1000, Math.max(200, this._gap * 1.3))) : 300;
            // (to the end: quickly, so a finished run reads as finished)
            if (value >= 100) glide = Math.min(glide, 300);
            const to = value / 100;
            if (typeof fill.animate !== 'function') return;
            this._anim = fill.animate([{ transform: `scaleX(${from})` }, { transform: `scaleX(${to})` }], { duration: glide, easing: 'linear' });
            this._run = { from, to, start: now, glide };
        }
        /** Where the fill is now, as a scale (0 to 1): part way along its glide, or at rest. */
        _showing(now) {
            const run = this._run;
            if (!run) return (this._shown || 0) / 100;
            const part = Math.min(1, Math.max(0, (now - run.start) / run.glide));
            return run.from + (run.to - run.from) * part;
        }

        /** A Stop or Again link: fires dbmn-progress-stop / dbmn-progress-again, never opens the stats. */
        _act(name, words) {
            const btn = make('button', `dbmn-progress-act text-link is-${name}`, words);
            btn.type = 'button';
            btn.hidden = true;
            btn.addEventListener('click', event => {
                event.stopPropagation();
                this.dispatchEvent(new CustomEvent(`dbmn-progress-${name}`, { bubbles: true }));
            });
            btn.addEventListener('keydown', event => event.stopPropagation());
            return btn;
        }

        /** The time since `since`, counted here a second at a time while nothing else is said. */
        _tick(on) {
            if (on && !this._timer) this._timer = setInterval(() => this._draw(), 1000);
            if (!on && this._timer) { clearInterval(this._timer); this._timer = 0; }
        }

        attributeChangedCallback() { this._draw(); }

        /**
         * The figures behind the one line (started, time taken, time left, how fast, how many
         * failed…): [{ label, value }]. With some set, a click on the box lists them.
         */
        set stats(list) {
            this._stats = Array.isArray(list) ? list.filter(item => item && item.label) : [];
            this._draw();
        }
        get stats() { return this._stats; }

        _draw() {
            if (!this._fill) return;
            const phase = this.getAttribute('phase') || '';
            const count = this.getAttribute('count') || '';
            // The one time that matters now, beside the count: how long is left while it runs, how long it took once done
            // (no time of its own given: how long it has been going, when the screen says since when)
            const since = this.getAttribute('since');
            const from = since ? (/^\d+$/.test(since) ? Number(since) : new Date(since).getTime()) : NaN;
            const elapsed = isNaN(from) ? '' : secondsSince(from);
            const note = this.getAttribute('note') || elapsed;
            this._tick(!this.getAttribute('note') && !!elapsed && this.isConnected);
            const value = Math.max(0, Math.min(100, Number(this.getAttribute('value')) || 0));
            const stop = this.getAttribute('stop');
            const again = this.getAttribute('again');
            this._stopBtn.hidden = stop === null;
            if (stop !== null) this._stopBtn.textContent = stop || 'Stop';
            this._againBtn.hidden = again === null;
            if (again !== null) this._againBtn.textContent = again || 'Again';
            const acts = stop !== null || again !== null;
            this._acts.hidden = !acts;
            // A bar with links in it is a group holding the bar (a progressbar's insides are not
            // reachable); without, the element is the bar
            const bar = acts ? this._track : this;
            const other = acts ? this : this._track;
            ['aria-valuemin', 'aria-valuemax', 'aria-valuenow', 'aria-valuetext'].forEach(a => other.removeAttribute(a));
            if (acts) { this.setAttribute('role', 'group'); this.setAttribute('aria-label', phase || 'Progress'); this._track.removeAttribute('aria-hidden'); }
            else { this.removeAttribute('aria-label'); this._track.removeAttribute('role'); this._track.setAttribute('aria-hidden', 'true'); }
            bar.setAttribute('role', 'progressbar');
            bar.setAttribute('aria-valuemin', '0');
            bar.setAttribute('aria-valuemax', '100');
            const right = [count, note].filter(Boolean).join(' · ');
            if (this._phase.textContent !== phase) this._phase.textContent = phase;
            if (this._count.textContent !== right) this._count.textContent = right;
            this._glide(value);
            bar.setAttribute('aria-valuenow', String(Math.round(value)));
            bar.setAttribute('aria-valuetext', [phase, count, note].filter(Boolean).join(', '));
            const more = this._stats.length > 0;
            this.classList.toggle('has-stats', more);
            this._more.hidden = !more;
            if (more) {
                this.tabIndex = 0;
                this.setAttribute('aria-haspopup', 'true');
                this.setAttribute('aria-expanded', this._list ? 'true' : 'false');
                // Everything on hover too, for a glance without a click
                this.title = this._stats.map(item => `${item.label}: ${typeof item.value === 'boolean' ? (item.value ? 'Yes' : 'No') : item.value}`).join('\n');
            } else {
                this.removeAttribute('tabindex');
                this.removeAttribute('aria-haspopup');
                this.removeAttribute('aria-expanded');
                this.removeAttribute('title');
                this._close();
            }
            if (this._list) this._fillList();
        }

        _fillList() {
            // (a figure being stepped keeps the keyboard's place when the list is drawn again)
            const held = this._list.contains(document.activeElement) ? document.activeElement.dataset.step : '';
            const fresh = this._stats.map(item => {
                const row = make('div', 'dbmn-progress-stat');
                const value = make('span', 'dbmn-progress-stat-value');
                const steps = typeof item.min === 'number' || typeof item.max === 'number';
                if (typeof item.value === 'boolean') {
                    // A yes or no the user may change (stop on the next error): a switch
                    const btn = make('button', 'dbmn-progress-switch');
                    btn.type = 'button';
                    btn.dataset.step = `${item.id || item.label}:switch`;
                    btn.setAttribute('role', 'switch');
                    btn.setAttribute('aria-checked', item.value ? 'true' : 'false');
                    btn.setAttribute('aria-label', item.label);
                    if (item.title) btn.title = item.title;
                    btn.append(make('span', 'dbmn-progress-switch-thumb'));
                    btn.addEventListener('click', () => {
                        this.dispatchEvent(new CustomEvent('dbmn-progress-change', { bubbles: true, detail: { id: item.id || item.label, value: !item.value } }));
                    });
                    value.append(btn);
                } else if (Array.isArray(item.options)) {
                    // A figure with set choices (threads: 1, 2, 4, 8, 16): a button each, the one in use
                    // pressed. A choice over the limit shows, switched off, so the user sees it exists
                    value.classList.add('is-choices');
                    value.setAttribute('role', 'group');
                    value.setAttribute('aria-label', item.label);
                    item.options.forEach(option => {
                        const btn = make('button', 'dbmn-progress-choice', String(option));
                        btn.type = 'button';
                        btn.dataset.step = `${item.id || item.label}:${option}`;
                        const on = String(option) === String(item.value);
                        const over = typeof item.max === 'number' && Number(option) > item.max;
                        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
                        btn.disabled = over || (typeof item.min === 'number' && Number(option) < item.min);
                        if (over) btn.title = item.overTitle || `Up to ${item.max} here`;
                        btn.addEventListener('click', () => {
                            if (on) return;
                            this.dispatchEvent(new CustomEvent('dbmn-progress-change', { bubbles: true, detail: { id: item.id || item.label, value: option } }));
                        });
                        value.append(btn);
                    });
                } else if (!steps) value.textContent = String(item.value);
                else {
                    // A figure the user may change (how many requests run at once): less, the figure, more.
                    // The box only asks: the screen decides, and sets the figure it settles on
                    const now = Number(item.value) || 0;
                    const by = item.step || 1;
                    const change = (dir, name, to) => {
                        const btn = make('button', 'dbmn-progress-step');
                        btn.type = 'button';
                        btn.dataset.step = `${item.id || item.label}:${dir}`;
                        btn.innerHTML = icon(dir < 0 ? 'minus' : 'plus');
                        btn.title = `${name} ${item.label.toLowerCase()}`;
                        btn.setAttribute('aria-label', btn.title);
                        btn.disabled = (typeof item.min === 'number' && to < item.min) || (typeof item.max === 'number' && to > item.max);
                        btn.addEventListener('click', () => {
                            this.dispatchEvent(new CustomEvent('dbmn-progress-change', { bubbles: true, detail: { id: item.id || item.label, value: to } }));
                        });
                        return btn;
                    };
                    value.classList.add('is-stepped');
                    value.append(change(-1, 'Fewer', now - by), make('span', 'dbmn-progress-step-value', String(item.value)), change(1, 'More', now + by));
                    if (typeof item.max === 'number') value.title = `Up to ${item.max}`;
                }
                row.append(make('span', 'dbmn-progress-stat-label', item.label), value);
                return row;
            });
            // A row that comes out the same stays as it is: the figures are set again every tick of a run, and a
            // button swapped between the press and the release loses the click (James, 2026-12-10: "clicking the
            // Threads button is really NOT responsive… some clicks are lost"). Only the rows that changed are swapped.
            const had = Array.from(this._list.children);
            if (had.length === fresh.length) fresh.forEach((row, i) => { if (had[i].outerHTML !== row.outerHTML) had[i].replaceWith(row); });
            else this._list.replaceChildren(...fresh);
            if (held) {
                const again = Array.from(this._list.querySelectorAll('.dbmn-progress-step, .dbmn-progress-choice, .dbmn-progress-switch')).find(btn => btn.dataset.step === held);
                if (again && !again.disabled) again.focus();
            }
        }

        _open() {
            this._list = make('div', 'dbmn-progress-stats');
            this._list.setAttribute('role', 'group');
            this._list.setAttribute('aria-label', 'Progress in detail');
            this._fillList();
            this.append(this._list);
            this.removeAttribute('title');
            this.setAttribute('aria-expanded', 'true');
            this._more.innerHTML = icon('chevron-down');
            document.addEventListener('mousedown', this._onOutside, true);
            document.addEventListener('keydown', this._onKey, true);
        }

        _close() {
            if (!this._list) return;
            this._list.remove();
            this._list = null;
            document.removeEventListener('mousedown', this._onOutside, true);
            document.removeEventListener('keydown', this._onKey, true);
            if (this._more) this._more.innerHTML = icon('chevron-up');
            if (this.isConnected) this._draw();
        }
    }

    class DbmnSteps extends HTMLElement {
        constructor() {
            super();
            this._steps = [];
            this._states = [];
            this._current = 1;
            this._summary = [];
            this._built = false;
            this._onOutside = e => { if (!this.contains(e.target)) this._close(); };
            this._onKey = e => { if (e.key === 'Escape' && this._list) { this._close(); this._summaryBtn.focus(); } };
        }

        connectedCallback() {
            this.setAttribute('role', 'navigation');
            if (this.hasAttribute('label')) this.setAttribute('aria-label', this.getAttribute('label'));
            if (typeof ResizeObserver === 'function' && !this._sizes) {
                // The names give way before the buttons beside them do
                this._sizes = new ResizeObserver(() => this._fit());
                const footer = this.closest('dbmn-footer');
                this._sizes.observe(footer || this);
            }
            this._draw();
        }

        disconnectedCallback() {
            this._close();
            clearTimeout(this._foldTimer);
            if (this._sizes) { this._sizes.disconnect(); this._sizes = null; }
        }

        set steps(list) {
            this._steps = Array.isArray(list) ? list : [];
            this._built = false;
            this._draw();
        }
        get steps() { return this._steps; }

        set summary(parts) {
            // (a part is its words, or { text, title }: shortened on screen, whole on hover)
            this._summary = Array.isArray(parts) ? parts.filter(p => p && (typeof p !== 'object' || p.text)) : parts ? [parts] : [];
            this._draw();
        }
        get summary() { return this._summary; }

        set folded(on) { this.toggleAttribute('folded', !!on); this._draw(); }
        get folded() { return this.hasAttribute('folded'); }

        /** Show the steps as they stand. The element never decides a step itself. */
        render(states, current) {
            this._states = Array.isArray(states) ? states : [];
            this._current = current || 1;
            this._draw();
        }

        _build() {
            this._row = make('span', 'dbmn-steps-row');
            // One highlight behind the current step: it slides to the next (placed by _place)
            this._indicator = make('span', 'dbmn-steps-indicator');
            this._indicator.setAttribute('aria-hidden', 'true');
            this._buttons = this._steps.map((step, i) => {
                const btn = make('button', 'dbmn-step');
                btn.type = 'button';
                btn.dataset.step = String(i + 1);
                if (step.help) btn.setAttribute('data-help', step.help);
                const label = make('span', 'dbmn-step-label', step.label);
                // (its name again, unseen and bold, holds the width the current step's bold name takes:
                // the steps are one width whichever is current, so they never shift as the wizard walks)
                label.dataset.text = step.label;
                btn.append(make('span', 'dbmn-step-mark'), label);
                btn.addEventListener('click', () => { if (!btn.disabled) this._go(i + 1); });
                if (i) {
                    const gap = make('span', 'dbmn-step-gap');
                    gap.setAttribute('aria-hidden', 'true');
                    gap.innerHTML = icon('chevron-right');
                    this._row.append(gap);
                }
                this._row.append(btn);
                return btn;
            });
            this._of = make('span', 'dbmn-steps-of');
            this._row.append(this._of);

            this._summaryBtn = make('button', 'dbmn-steps-summary');
            this._summaryBtn.type = 'button';
            this._summaryBtn.setAttribute('aria-haspopup', 'true');
            this._summaryBtn.setAttribute('aria-expanded', 'false');
            this._summaryBtn.title = 'The steps behind what is shown: click to go back to one';
            this._summaryBtn.addEventListener('click', () => (this._list ? this._close() : this._open()));
            this.replaceChildren(this._indicator, this._row, this._summaryBtn);
            this._built = true;
        }

        _draw() {
            if (!this.isConnected || !this._steps.length) return;
            if (!this._built) this._build();
            const folded = this.folded;

            this._steps.forEach((step, i) => {
                const n = i + 1;
                const st = this._states[i] || { status: n === this._current ? 'current' : 'pending' };
                const btn = this._buttons[i];
                const open = CLICKABLE.includes(st.status);
                btn.className = `dbmn-step is-${st.status}` + (st.checking ? ' is-checking' : '') + (st.issue ? ` has-${st.issue}` : '');
                btn.disabled = !open;
                if (st.status === 'current') btn.setAttribute('aria-current', 'step'); else btn.removeAttribute('aria-current');
                setMark(btn.firstChild, markFor(st, n));
                const says = st.summary ? `: ${st.summary}` : '';
                btn.title = st.title !== undefined ? st.title
                    : st.status === 'blocked' ? `${st.waitsFor || 'An earlier step'} needs you first`
                    : st.status === 'pending' ? 'Not reached yet'
                    : open ? `${n < this._current ? 'Back to' : 'Go to'} ${step.label}${says}`
                    : st.checking ? `${step.label}: working` : `${step.label}${says}`;
                btn.setAttribute('aria-label', `Step ${n} of ${this._steps.length}, ${step.label}` + (st.checking ? ', working' : '')
                    + (open || st.status === 'current' ? '' : ', not available yet'));
            });
            this._of.textContent = `${this._current} of ${this._steps.length}`;

            if (folded) {
                const parts = this._summary.length ? this._summary : [(this._steps[this._current - 1] || {}).label || ''];
                // Something is still being worked out behind what is shown: the tick turns into the loader
                const working = !!(this._states[this._current - 1] || {}).checking;
                const mark = make('span', 'dbmn-step-mark' + (working ? ' is-working' : ''));
                mark.innerHTML = icon(working ? 'loader' : 'check');
                const kids = [mark];
                parts.forEach((part, i) => {
                    if (i) { const dot = make('span', 'dbmn-steps-dot', '·'); dot.setAttribute('aria-hidden', 'true'); kids.push(dot); }
                    const words = part && typeof part === 'object' ? part : { text: String(part) };
                    const span = make('span', 'dbmn-steps-part', String(words.text));
                    if (words.title) span.title = String(words.title);
                    kids.push(span);
                });
                const chevron = make('span', 'dbmn-steps-chevron');
                chevron.setAttribute('aria-hidden', 'true');
                chevron.innerHTML = icon(this._list ? 'chevron-down' : 'chevron-up');
                kids.push(chevron);
                this._summaryBtn.replaceChildren(...kids);
                if (this._list) this._fillList();
            }
            if (folded !== this._isFolded) this._setFolded(folded);
            this._fit();
            this._place();
        }

        /** The highlight goes behind the current step: put there the first time, sliding after that. */
        _place() {
            if (!this._built || this._isFolded) return;
            const btn = this._buttons[this._current - 1];
            if (!btn || !btn.offsetWidth) return;
            this._behind(btn);
            if (!this._ready) {
                // In place before anything may move, so opening the screen slides nothing
                requestAnimationFrame(() => { this._ready = true; this.classList.add('is-ready'); });
            }
        }

        /** Put the highlight behind a step, where it is now. */
        _behind(btn) {
            // (measured to the part of a pixel: whole pixels leave it a pixel off its step at some widths)
            const box = btn.getBoundingClientRect();
            const mine = this.getBoundingClientRect();
            this._indicator.style.setProperty('--x', `${box.left - mine.left - this.clientLeft}px`);
            this._indicator.style.setProperty('--w', `${box.width}px`);
        }

        /**
         * Steps to summary, or back. Folding is shown: the steps slide one behind the next to the
         * right, then the summary takes their place, so the user sees where they went and what
         * brings them back.
         */
        _setFolded(folded) {
            const still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            const moving = !!this._ready && !still && this.offsetWidth > 0;
            this._isFolded = folded;
            clearTimeout(this._foldTimer);
            this.classList.remove('is-folding', 'is-folding-go', 'just-folded', 'is-unfolding', 'is-unfolding-go');
            this.style.removeProperty('width');
            // (a slide still running when its timer fires is finished first: the cards are home before anything is measured.
            //  On a busy machine the slides start late and were measured part-way, and the highlight was left where the
            //  first step was passing, 21px off, with nothing to put it right once they landed: 2026-12-11)
            const settle = () => this._buttons.forEach(btn => {
                if (btn.getAnimations) btn.getAnimations().forEach(a => { if (a.transitionProperty === 'transform') a.finish(); });
                FOLD_PROPS.forEach(name => btn.style.removeProperty(name));
            });
            if (this._buttons) { settle(); this._buttons.forEach(btn => btn.removeAttribute('data-fold-from')); }
            // Every step that shows, with how far it is from the last one's place: where the cards stack
            const cards = () => {
                const shown = this._buttons.filter(btn => btn.offsetWidth > 0);
                const end = shown.length ? shown[shown.length - 1].getBoundingClientRect().left : 0;
                shown.forEach((btn, i) => {
                    btn.style.setProperty('--fold-x', `${end - btn.getBoundingClientRect().left}px`);
                    btn.style.setProperty('--fold-time', `${(shown.length - 1 - i) * STAGE}ms`);
                    btn.style.setProperty('--fold-z', String(i + 1));
                });
                return shown;
            };
            if (!folded) {
                this._close();
                this._row.hidden = false;
                this._summaryBtn.hidden = true;
                if (moving) {
                    // The fold, backwards: the cards start stacked where the summary was and deal out
                    // to the left, the nearest home first and the first step last
                    // In order, so nothing jumps: the step they were on keeps the highlight while the
                    // cards deal out; once they are home the highlight slides from it to the step asked for
                    const shown = cards();
                    const from = shown[shown.length - 1];
                    if (from) from.setAttribute('data-fold-from', '');
                    this.classList.add('is-unfolding');
                    void this.offsetWidth;   // (stacked is drawn before they move)
                    this.classList.add('is-unfolding-go');
                    this._foldTimer = setTimeout(() => {
                        this.classList.remove('is-unfolding', 'is-unfolding-go');
                        settle();
                        if (from) {
                            from.removeAttribute('data-fold-from');
                            // The highlight is put behind the step they were on, at once...
                            this.classList.remove('is-ready');
                            this._behind(from);
                            void this.offsetWidth;
                            this.classList.add('is-ready');
                        }
                        // ...and from there it slides to the one asked for
                        this._place();
                    }, Math.max(0, shown.length - 1) * STAGE + 80);
                }
                return;
            }
            if (!moving) {
                this._row.hidden = true;
                this._summaryBtn.hidden = false;
                return;
            }
            // A cascade: each step slides behind the one after it, like cards, until they are all
            // behind the last; then the summary takes their place. Step i sets off as step i-1
            // reaches it and they travel on together (the same speed all the way), so it reads as
            // one after another, not all at once.
            this.style.width = `${this.offsetWidth}px`;
            const shown = cards();
            // (folding, each sets off as the one before reaches it)
            shown.forEach((btn, i) => btn.style.setProperty('--fold-wait', `${i * STAGE}ms`));
            this.classList.add('is-folding');
            void this.offsetWidth;   // (where they start is drawn before they move)
            this.classList.add('is-folding-go');
            this._foldTimer = setTimeout(() => {
                this._row.hidden = true;
                this._summaryBtn.hidden = false;
                this.classList.remove('is-folding', 'is-folding-go');
                this.style.removeProperty('width');
                settle();
                // The summary grows out of where they went, and its arrow lifts once: they are behind it
                this.classList.add('just-folded');
                this._foldTimer = setTimeout(() => this.classList.remove('just-folded'), 900);
            }, Math.max(0, shown.length - 1) * STAGE + 80);
        }

        /** Too narrow for every step's name beside the buttons: show the current one and "2 of 4". */
        _fit() {
            if (!this._built || this._isFolded) { this.classList.remove('is-tight'); return; }
            this.classList.remove('is-tight');
            const footer = this.closest('dbmn-footer');
            if (!footer) return;
            const actions = footer.querySelector('dbmn-actions');
            const room = footer.clientWidth - (actions ? actions.offsetWidth : 0) - 44;
            if (room > 0 && this.offsetWidth > room) this.classList.add('is-tight');
            this._place();
        }

        _go(n) {
            this._close();
            this.dispatchEvent(new CustomEvent('dbmn-step', { bubbles: true, detail: { step: n } }));
        }

        _fillList() {
            const items = this._steps.map((step, i) => {
                const n = i + 1;
                const st = this._states[i] || {};
                const item = make('button', 'dbmn-steps-item' + (st.status === 'current' ? ' is-current' : ''));
                item.type = 'button';
                item.dataset.step = String(n);
                item.setAttribute('role', 'menuitem');
                const mark = make('span', 'dbmn-step-mark');
                setMark(mark, st.status === 'current' ? { key: String(n), text: String(n) } : markFor(st, n));
                item.append(mark, make('span', 'dbmn-steps-item-name', step.label));
                const open = CLICKABLE.includes(st.status);
                item.disabled = !open && st.status !== 'current';
                item.addEventListener('click', () => { if (open) this._go(n); else this._close(); });
                return item;
            });
            this._list.replaceChildren(...items);
        }

        _open() {
            this._list = make('div', 'dbmn-steps-list');
            this._list.setAttribute('role', 'menu');
            this._list.setAttribute('aria-label', this.getAttribute('label') || 'Steps');
            this._fillList();
            this.append(this._list);
            this._summaryBtn.setAttribute('aria-expanded', 'true');
            document.addEventListener('mousedown', this._onOutside, true);
            document.addEventListener('keydown', this._onKey, true);
            this._draw();
        }

        _close() {
            if (!this._list) return;
            this._list.remove();
            this._list = null;
            document.removeEventListener('mousedown', this._onOutside, true);
            document.removeEventListener('keydown', this._onKey, true);
            if (this._summaryBtn) {
                this._summaryBtn.setAttribute('aria-expanded', 'false');
                if (this._isFolded && this.isConnected) this._draw();
            }
        }
    }

    customElements.define('dbmn-footer', DbmnFooter);
    customElements.define('dbmn-actions', DbmnActions);
    customElements.define('dbmn-status', DbmnStatus);
    customElements.define('dbmn-progress', DbmnProgress);
    customElements.define('dbmn-steps', DbmnSteps);
})();
