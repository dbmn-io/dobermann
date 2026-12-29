// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The Hub's Account page (James, 2026-12-29): Profile (who you are, the course under way), Storage (what your account
 * keeps, and what never leaves this computer), Stats and Achievements. Signed out, the sign-in alone. It shares the
 * Hub's vscode API, and sends `accountReady` so the host knows when to push the first state.
 *
 *   HubAccount.updateKept(hubState)     each Hub state: how much of each thing there is, and how many runs
 *   HubAccount.refreshUsageState()      the usage sharing switch changed
 *
 * Another course is another entry in `course` (puppy-school.ts) and another box on Profile and Achievements.
 */
(function() {
    'use strict';

    let initialised = false;
    // Whether a stats refresh is in flight. Starts true because opening the
    // Account section triggers a refresh, so the footer says so from first
    // paint until it settles.
    let statsRefreshing = true;
    /** The last authStateUpdate: null until the host has said. */
    let auth = null;
    let tabs = null;

    const TABS = [
        { id: 'profile', label: 'Profile', icon: 'user' },
        { id: 'storage', label: 'Storage', icon: 'folder' },
        { id: 'stats', label: 'Stats', icon: 'chart-column' },
        { id: 'achievements', label: 'Achievements', icon: 'award' }
    ];
    const GRADUATE_BADGE = 'ps_graduate';

    const byId = id => document.getElementById(id);
    const day = at => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    const count = n => Number(n || 0).toLocaleString();

    /** An element with its class and words: text only, never markup. */
    function make(tag, className, words) {
        const el = document.createElement(tag);
        if (className) el.className = className;
        if (words !== undefined) el.textContent = words;
        return el;
    }

    function show(id) {
        if (tabs) tabs.value = id;
        document.querySelectorAll('[data-account-pane]').forEach(pane => { pane.hidden = pane.dataset.accountPane !== id; });
    }

    function init() {
        if (initialised) { return; }
        initialised = true;

        const vscode = window.vscode;
        if (!vscode) {
            console.error('[HubAccount] window.vscode not present — hub.js must run first');
            return;
        }

        tabs = byId('accountTabs');
        if (tabs) {
            tabs.choices = TABS;
            tabs.addEventListener('dbmn-choices-change', event => show(event.detail.id));
            show('profile');
        }

        // ── Inbound messages from the host ───────────────────────────────
        window.addEventListener('message', function(event) {
            const message = event.data || {};
            switch (message.type) {
                case 'authStateUpdate':
                    renderAuthState(message);
                    break;
                case 'statsRefreshing':
                    statsRefreshing = !!message.refreshing;
                    renderUsage();
                    renderStatus();
                    break;
                case 'connectivityWarning':
                    showFooterNotification('warning', message.message, { persistent: true });
                    byId('footer-refresh-session-btn')?.classList.remove('hidden');
                    break;
                case 'badgeStateUpdate':
                    renderBadgeState(message);
                    break;
                case 'flexionTechStatus':
                    renderFlexionTechSection(message);
                    break;
                case 'flexionTechImportResult':
                    handleFlexionTechResult(message);
                    break;
            }
        });

        // Tell the host this delegate is wired up — host pushes initial auth
        // state in response.
        vscode.postMessage({ type: 'accountReady' });
    }

    /**
     * Badges and the course. Display only: what is done, and every label, arrives from the host (badge.service.ts,
     * puppy-school.ts) and the artwork comes from shared/badges.js. A locked badge is a generic outline
     * (Badges.lockedSvg): its art is not drawn at all until it is earned.
     */
    function renderBadgeState(message) {
        const state = message.state;
        // The dot on the Account nav icon: something was earned since they last looked here.
        const navButton = document.querySelector('.hub-nav-item[data-section="account"]');
        if (navButton) {
            const unseen = state ? state.unseen.length : 0;
            navButton.classList.toggle('has-unseen-badge', unseen > 0);
            navButton.title = unseen > 0 ? 'DBMN account — new badge earned' : 'DBMN account';
        }
        renderCourse(message);
        renderBadges(state ? state.badges : []);
    }

    /** Profile's course: a bar a lesson, and what the next one is about. */
    function renderCourse(message) {
        const course = message.course;
        const button = byId('puppy-school-btn');
        if (button) button.textContent = message.actionLabel || 'Start Puppy School';
        if (!course || !byId('course-lessons')) return;
        const done = course.lessons.filter(lesson => lesson.done).length;
        const finished = course.next === null;
        button?.classList.toggle('btn-primary', !finished);
        button?.classList.toggle('btn-secondary', finished);
        byId('course-heading').textContent = finished ? 'Courses finished' : done ? 'Courses under way' : 'Courses';
        byId('course-title').textContent = course.title;
        byId('puppy-school-progress').textContent = finished
            ? (course.graduatedAt ? `Graduated ${day(course.graduatedAt)}` : 'Every lesson done')
            : done ? `${done} of ${course.lessons.length} lessons done` : 'Hands-on lessons on a practice API. They open in your browser, and each one earns a badge.';
        byId('course-lessons').replaceChildren(...course.lessons.map((lesson, i) => {
            const item = make('li', lesson.done ? 'is-done' : i === course.next ? 'is-next' : '', lesson.title);
            const when = lesson.done ? (lesson.doneAt ? `Done ${day(lesson.doneAt)}` : 'Done') : i === course.next ? 'Next' : '';
            item.append(make('small', '', when));
            return item;
        }));
        byId('course-next').hidden = finished;
        if (finished) return;
        const next = course.lessons[course.next];
        byId('course-next-title').textContent = `${done ? 'Next: ' : 'Start with '}${next.title}`;
        byId('course-next-about').textContent = next.about;
        byId('course-next-time').textContent = `About ${next.minutes} minutes`;
    }

    /** Achievements' trail, and the latest badge on Profile's initials. */
    function renderBadges(badges) {
        const grid = byId('badge-grid');
        if (!grid) return;
        const earned = badges.filter(badge => badge.earnedAt);
        const next = badges.find(badge => !badge.earnedAt);
        byId('badge-count').textContent = badges.length ? `${earned.length} of ${badges.length} badges earned` : 'Each lesson you finish earns a badge.';
        grid.replaceChildren(...badges.map(badge => {
            // "Puppy School Lesson 1 — First Contact" (the server's catalogue): the lesson it is for
            const lesson = (badge.description.split(' — ')[1] || '').trim();
            const item = make('li', badge.earnedAt ? 'is-done' : badge === next ? 'is-next' : '');
            item.title = badge.description;
            const art = make('span', 'hub-account-art');
            // Trusted, bundled SVG keyed by id — never server-supplied markup.
            art.innerHTML = !window.Badges ? '' : badge.earnedAt ? window.Badges.badgeSvg(badge.id) : window.Badges.lockedSvg(badge.id);
            // Its trick is said once it is earned; until then, what earns it
            item.append(art, make('strong', '', badge.earnedAt ? badge.name : lesson || badge.name),
                make('small', '', badge.earnedAt ? [lesson, day(badge.earnedAt)].filter(Boolean).join(', ') : badge === next ? 'Next to earn' : ''));
            return item;
        }));
        const latest = earned.find(badge => badge.id === GRADUATE_BADGE)
            || earned.slice().sort((a, b) => Date.parse(b.earnedAt) - Date.parse(a.earnedAt))[0];
        byId('account-badge').innerHTML = latest && window.Badges ? window.Badges.badgeSvg(latest.id) : '';
    }

    function renderAuthState(state) {
        auth = state;
        const signedIn = !!state.isAuthenticated;
        byId('signed-out-view').classList.toggle('hidden', signedIn);
        byId('signed-in-view').classList.toggle('hidden', !signedIn);
        byId('footer-sign-out-btn').classList.toggle('hidden', !signedIn);
        // The session exists but its refresh is dead (auth_error): said in the footer, with the button that mends it
        byId('footer-refresh-session-btn').classList.toggle('hidden', !signedIn || state.connectivityStatus !== 'auth_error');
        // Where the endpoints are kept: Storage's first line, or under the sign-in when signed out with the account's copy
        const kept = byId('catalogueStorageRow');
        if (signedIn) byId('account-kept-pane').prepend(kept);
        else byId('signed-out-view').after(kept);
        if (signedIn) renderWho(state);
        renderUsage();
        renderStatus();
    }

    function renderWho(state) {
        const email = state.email || '';
        // (an account with no name of its own is given its email as one: said once)
        const name = state.displayName && state.displayName !== email ? state.displayName : '';
        const words = (name || email.split('@')[0]).split(/[\s._-]+/).filter(Boolean);
        byId('account-initials').textContent = (words.length > 1 ? [words[0], words[words.length - 1]] : words)
            .map(word => Array.from(word)[0].toUpperCase()).join('');
        byId('account-name').textContent = name;
        byId('account-name').hidden = !name;
        byId('account-email').textContent = email;
    }

    /** The footer: signed in or not, and what is wrong or still loading. */
    function renderStatus() {
        const status = byId('accountStatus');
        if (!status || !auth) return;
        const [words, tone] = !auth.isAuthenticated ? ['Signed out', '']
            : auth.connectivityStatus === 'auth_error' ? ['Your sign-in has expired. Everything still runs.', 'warn']
                : statsRefreshing ? ['Updating your stats…', ''] : ['Signed in', 'ok'];
        status.textContent = words;
        status.setAttribute('tone', tone);
    }

    /** Stats: this week large, all time under it. A dash where there is nothing to show (offline, or sharing off). */
    function renderUsage() {
        const figures = byId('account-figures');
        if (!figures) return;
        const stats = auth && auth.telemetryStats;
        const sharingOff = document.body.classList.contains('telemetry-off');
        const week = stats && !sharingOff ? stats.weekly : null;
        const all = stats ? stats.alltime : null;
        figures.replaceChildren(...[
            ['Rows', s => count(s.rowsProcessed)],
            ['API calls', s => count(s.apiCalls)],
            ['Batches', s => count(s.batchRuns)],
            ['Run time', s => formatRunTime(s.totalExecutionTimeMs)]
        ].map(([name, read]) => {
            const box = make('div');
            const title = make('dt', '', `${name} `);
            title.append(make('span', '', 'this week'));
            box.append(title, make('dd', '', week ? read(week) : '–'), make('dd', '', all ? `${read(all)} all time` : ''));
            return box;
        }));
        figures.parentElement.title = auth && auth.usage && auth.usage.weekStart ? `Week of ${auth.usage.weekStart}` : '';
    }

    const HERE = 'This computer only';
    const PLACES = { account: 'Your DBMN account', device: HERE, offline: 'This computer, from your DBMN account' };
    let keptShown = '';

    /** Storage's table: a line for each kind of thing, how many there are and where they are kept. */
    function updateKept(state) {
        const table = byId('accountKept');
        if (!table) return;
        const where = state.catalogueStorage?.where;
        const place = PLACES[where] || '—';
        const lookups = state.lookupTables || [];
        const hereOnly = where === 'account' ? lookups.filter(lookup => lookup.localOnly).length : 0;
        const runs = typeof state.transactionsTotal === 'number' ? state.transactionsTotal : (state.transactions || []).length;
        const rows = [
            ['Endpoints', (state.endpoints || []).length, place],
            ['Environments', (state.environments || []).length, place],
            ['Objects', (state.businessObjects || []).length, place],
            // (a Standard System is DBMN's, not theirs)
            ['Systems', (state.systems || []).filter(system => system.scope !== 'global').length, place],
            ['Queries', (state.queries || []).length, place],
            ['Lookup tables', lookups.length - hereOnly, place],
            ...(hereOnly ? [['Lookup tables', hereOnly, HERE]] : []),
            ['Runs in History', state.historyLoading ? '…' : runs, HERE],
            ['Passwords and tokens', '', `${HERE}, encrypted`]
        ].map(([what, many, kept]) => ({ what, many: typeof many === 'number' ? count(many) : many, kept }));
        const now = JSON.stringify(rows);
        if (now === keptShown) return;
        keptShown = now;
        table.columns = [
            { id: 'what', name: 'What', sortable: false },
            { id: 'many', name: 'How many', sortable: false },
            { id: 'kept', name: 'Where it is kept', sortable: false }
        ];
        table.rows = rows;
    }

    function formatRunTime(ms) {
        if (!ms || ms <= 0) { return '0s'; }
        const seconds = Math.floor(ms / 1000);
        const minutes = Math.floor(seconds / 60);
        const hours = Math.floor(minutes / 60);
        const days = Math.floor(hours / 24);

        if (days > 0) { return days + 'd ' + (hours % 24) + 'h'; }
        if (hours > 0) { return hours + 'h ' + (minutes % 60) + 'm'; }
        if (minutes > 0) { return minutes + 'm ' + (seconds % 60) + 's'; }
        return seconds + 's';
    }

    // Delegates to the shared fixed-overlay DbmnToast (loaded by the Hub).
    function showFooterNotification(type, message, options) {
        options = options || {};
        if (window.DbmnToast) {
            window.DbmnToast.show(type, message, {
                durationMs: options.duration,
                persistent: options.persistent,
                shake: options.shake,
                dismissible: options.dismissible
            });
        }
    }

    function renderFlexionTechSection(status) {
        const section = document.getElementById('flexiontech-migration-section');
        const autoDiv = document.getElementById('flexiontech-auto');
        const manualDiv = document.getElementById('flexiontech-manual');

        if (!status.installed) {
            section.classList.add('hidden');
            return;
        }
        section.classList.remove('hidden');

        if (status.hasApi) {
            autoDiv.classList.remove('hidden');
            manualDiv.classList.add('hidden');
        } else {
            autoDiv.classList.add('hidden');
            manualDiv.classList.remove('hidden');
            const versionLabel = document.getElementById('flexiontech-version-label');
            if (versionLabel) { versionLabel.textContent = 'v' + status.version; }
        }
    }

    function handleFlexionTechResult(message) {
        const btnText = document.getElementById('migration-btn-text');
        const spinner = document.getElementById('migration-btn-spinner');
        const importBtn = document.getElementById('migration-import-btn');
        const buttons = document.getElementById('migration-buttons');
        const resultEl = document.getElementById('migration-result');

        spinner.classList.add('hidden');
        importBtn.disabled = false;
        btnText.textContent = 'Import Environments & Endpoints';

        if (message.success) {
            const skipped = message.endpointsSkipped + message.environmentsSkipped;
            let text = 'Imported ' + message.endpointsImported + ' endpoints and ' +
                message.environmentsImported + ' environments.';
            if (skipped > 0) { text += ' (' + skipped + ' duplicates skipped)'; }

            resultEl.textContent = text;
            resultEl.className = 'footer-notification notification-info';
            resultEl.classList.remove('hidden');
            buttons.classList.add('hidden');

            const postImport = document.getElementById('migration-post-import');
            if (postImport) { postImport.classList.remove('hidden'); }

            showFooterNotification('info', 'Migration complete!');
        } else {
            resultEl.textContent = message.error;
            resultEl.className = 'footer-notification notification-error';
            resultEl.classList.remove('hidden');
        }
    }

    // Global handlers — the markup's data-click actions (registered below; #372: no inline handlers).
    // GitHub Issue #263: opens the shared DbmnModal sign-in flow on the host.
    window.handleSignIn = function() { window.vscode.postMessage({ type: 'signIn' }); };
    window.handleSignOut = function() { window.vscode.postMessage({ type: 'signOut' }); };
    window.handleOpenPuppySchool = function() { window.vscode.postMessage({ type: 'openPuppySchool' }); };
    window.handleRefreshSession = function() { window.vscode.postMessage({ type: 'refreshSession' }); };

    window.handleFlexionTechImport = function() {
        const btn = document.getElementById('migration-import-btn');
        const btnText = document.getElementById('migration-btn-text');
        const spinner = document.getElementById('migration-btn-spinner');
        const resultEl = document.getElementById('migration-result');

        btn.disabled = true;
        btnText.textContent = 'Importing...';
        spinner.classList.remove('hidden');
        resultEl.classList.add('hidden');

        window.vscode.postMessage({ type: 'importFromFlexionTech' });
    };

    window.handleDismissFlexionTech = function() {
        window.vscode.postMessage({ type: 'dismissFlexionTechMigration' });
        document.getElementById('flexiontech-migration-section').classList.add('hidden');
    };

    // "Open Import / Export": the Hub's Import / Export tab, on Import
    window.handleOpenImportExport = function() {
        window.vscode.postMessage({ type: 'openImportExport', mode: 'import' });
    };

    // #372: what the Hub's markup may call (data-click).
    window.DbmnActions?.register({
        handleSignIn: () => window.handleSignIn(),
        handleSignOut: () => window.handleSignOut(),
        handleOpenPuppySchool: () => window.handleOpenPuppySchool(),
        handleRefreshSession: () => window.handleRefreshSession(),
        handleFlexionTechImport: () => window.handleFlexionTechImport(),
        handleDismissFlexionTech: () => window.handleDismissFlexionTech(),
        handleOpenImportExport: () => window.handleOpenImportExport(),
    });

    // #419: the Hub tells the page when the telemetry switch changes, so Stats stops counting this week
    window.HubAccount = { init: init, updateKept: updateKept, refreshUsageState: renderUsage };

    // Self-init guarantee. hub.js orchestrates embedded modules by calling
    // `window.HubAccount.init()` from its own init() — but hub.js is a deferred
    // script that executes BEFORE this one (hub.js precedes account-frontend.js
    // in hub.html, and deferred scripts run in document order with the document
    // already parsed, so hub.js's init() runs synchronously). At that moment
    // `window.HubAccount` is still undefined, so hub.js silently skips it and the
    // `accountReady` handshake never fires — the backend account delegate then
    // never subscribes to auth state and the panel never reflects sign-in.
    // Self-initialising here closes that gap; the `initialised` guard makes
    // hub.js's later (no-op) call safe.
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
