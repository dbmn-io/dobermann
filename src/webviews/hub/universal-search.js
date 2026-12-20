// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * UniversalSearch: one search over the Hub's three lists at once (2026-12-05).
 *
 * James: "a universal search that sort of pops up over the top of everything… it brings up the endpoints and
 * it brings up when you've executed that all in one view… broken down into their categories. If we search by
 * tag, then it would show me any endpoints with that tag, any executions of endpoints with that tag in the
 * history, and then any queries that are using the endpoints."
 *
 * Nothing here is a second search: the box is the Hub's box (SearchWords.attach), the rule is the tables'
 * (SearchWords.rowTest over each list's own fields), and every row is drawn by the list it comes from
 * (Catalogue.drawRow, Transactions.drawRow, CompareList.drawRow), so a click, a right-click and the run
 * buttons do here what they do there. "Show all" writes the same text into that list's box.
 *
 * What it adds to a row is what it belongs to, at its right: an endpoint's tags, a run's endpoint's tags, the
 * endpoints a report was built on. They are shown, so plain words find them: type a tag and all three answer.
 *
 * It lives in the centre of the header and opens over the middle of the window (James, 2026-12-06: "I think A is
 * good. And I like the shortcut key too": Ctrl+K, or / when nothing is being typed).
 *
 * Its saved searches (James, 2026-12-06: "can we also have saved searches here too?") are the Hub lists' ★
 * (shared/dbmn-saved-searches.js) in its box, kept with theirs in the Hub's preferences. With nothing typed
 * they are listed first, and the three lists' own saved searches after them, each one a click or Enter away.
 *
 * Build a search is the lists' builder for all three at once; it writes the box. There is no "search only
 * History" here (James, 2026-12-06: "of course it's everywhere. If someone WANTS to only search history, there
 * is the rail search").
 *
 *   UniversalSearch.init({ postMessage, getState, getSavedSearches, setSavedSearches, openDrawer, closeDrawer })
 *   UniversalSearch.update(state)        // the lists changed
 *   UniversalSearch.open(text?) / close() / toggle()
 *   UniversalSearch.onHistoryAll()       // the older runs arrived
 *   UniversalSearch.onPosted(message)    // a message the Hub posted: one that opens a tab closes the search
 *   UniversalSearch.find(text, state)    // the three lists' answers (what the tests read)
 *   UniversalSearch.counted(section, n)  // a list drew n rows for the search: its count on the rail
 *   UniversalSearch.useQuery(text)       // a list's own shortcut (Show history): it becomes the one search
 *
 * One search (Dobermann issue 61, James 2026-12-14: "you search in the top and then you click on the… hub to see
 * just endpoints that you filtered on… so I don't have these two searches"): the lists have no box of their own.
 * What is typed here is every list's search: the lists with matches are listed under the box with how many
 * (James 2026-12-14: "we dont need the # on the rail. the rail moves above. similar to tabs in console"), and a list
 * opened from there, or from the rail, shows just those. ↓ from the box reaches them first, then the results. A query naming a field a list does not have (`@status`, a run's) is not that list's: it has
 * no count and says so, rather than a 0 or every row. The box drops its results under it as before, unless a list
 * is pinned open beside the tab: then it drops only the lists, and the pinned one is the answer.
 */
(function () {
    'use strict';

    /** Rows a category shows before "Show all". */
    const SHOWN = 6;
    /**
     * Saved searches: one list, the box's own (issue 61, James 2026-12-15: "yes move old searches to single list").
     * The lists' old ones are moved into it once, by the Hub (hub.js, moveSavedSearchesIntoOne).
     */
    const SAVED_KEY = 'universal';
    const SAVED_FROM = [[SAVED_KEY, '']];
    /** With nothing typed: the last few of each. */
    const RECENT = { endpoints: 5, runs: 5, reports: 3 };
    /** Runs tested per slice: typing is never held (the older runs can be tens of thousands). */
    const SLICE = 2500;
    const PAUSE_MS = 110;
    /** And before the host is asked to read the runs' bodies for an `@@word`. */
    const BODY_PAUSE_MS = 300;
    /**
     * Runs whose bodies the host reads per asking: small enough that the count of those read keeps moving (a run
     * without its word list yet can take seconds: at 200, the count sat at 0 while the newest large batches were read).
     */
    const BODY_BATCH = 10;

    let host = null;
    let isOpen = false;
    let query = '';
    let panel = null;
    let input = null;
    let box = null;
    let saved = null;
    let results = null;
    /** The lists with matches, under the box (<dbmn-choices>): one is opened from here. */
    let strip = null;
    let layer = null;
    let pauseTimer = null;
    /** Each search has a number: a slice of an older one stops when it sees a newer. */
    let searchNo = 0;
    let active = -1;
    let suggestOpen = false;
    const folded = new Set();
    /** 'results' (no list open: the panel under the box) or 'lists' (a list is open: the box alone, the list answers). */
    let mode = 'results';
    /** Each list's count for the search, from its own drawing, and the field that leaves it out (null: it is in). */
    const counts = {};
    const outBy = {};
    /** (writing the search into a list, so its setQuery is not taken for its own shortcut) */
    let pushing = false;
    let pushTimer = null;
    /** The lists by section, and the module that draws each. */
    // (dobermann#74: Objects, their variants: found by name, object, tag or body; @object= names one)
    const SECTIONS = { endpoints: 'catalogue', objects: 'objects', runs: 'transactions', reports: 'compare' };
    const NOUN = { catalogue: 'Endpoints', objects: 'Variants', transactions: 'Runs', compare: 'Reports' };
    const LABEL = { catalogue: 'Endpoints', objects: 'Objects', transactions: 'History', compare: 'Reporting' };
    const ICON = { catalogue: 'notebook-tabs', objects: 'package', transactions: 'history', compare: 'database' };
    const moduleOf = section => (section === 'catalogue' ? window.Catalogue : section === 'objects' ? window.HubObjects : section === 'transactions' ? window.Transactions : window.CompareList);

    const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
    const state = () => (host && host.getState && host.getState()) || {};
    const lower = v => String(v == null ? '' : v).trim().toLowerCase();

    // ─── What each list is searched by ──────────────────────────────────────────────────────────

    function endpointsById(st) {
        return new Map((st.endpoints || []).map(e => [e.id, e]));
    }
    /** A field's copy with another `hidden`, `get` or alias. */
    const change = (fields, id, patch) => fields.map(f => (f.id === id ? Object.assign({}, f, patch) : f));

    /**
     * The three lists, each with its rows' fields. They are the lists' own, with three changes:
     * what this search shows at a row's right (tags, the endpoints used) counts as shown; `@endpoint` names an
     * endpoint in all three; a run's bodies are this search's own asking (the host reads them: `bodies` below).
     */
    function lists(st) {
        const byId = endpointsById(st);
        const C = window.Catalogue, T = window.Transactions, R = window.CompareList;
        const tagsOf = id => ((byId.get(id) || {}).tags || []).map(t => String(t).trim()).filter(Boolean);
        const out = [];
        if (C && C.searchFields) {
            let f = change(C.searchFields(), 'tag', { hidden: false });
            f = f.concat([{ id: 'endpoint', hidden: true, get: e => e.name || '' }]);
            out.push({ id: 'endpoints', label: 'Endpoints', icon: 'notebook-tabs', section: 'catalogue', fields: f, rows: () => st.endpoints || [], tags: e => (e.tags || []).map(t => String(t).trim()).filter(Boolean), uses: () => [] });
        }
        const O = window.HubObjects;
        if (O && O.searchFields && (st.businessObjects || []).length) {
            out.push({ id: 'objects', label: 'Objects', icon: 'package', section: 'objects', fields: O.searchFields(st), rows: () => O.searchRows(st), tags: r => r.tags || [], uses: () => [] });
        }
        if (T && T.searchFields) {
            // (`@@word` inside a run's request and response: the words the host found in each run's files)
            let f = T.searchFields(byId).filter(x => x.id !== 'body').concat([{ id: 'body', hidden: true, get: t => bodies.wordsOf(t.id) }]);
            f = change(f, 'tag', { hidden: false });
            const sub = f.find(x => x.id === 'endpoint'), title = f.find(x => x.id === 'title'), name = f.find(x => x.id === 'name');
            f = change(f, 'endpoint', { get: t => [sub && sub.get(t), title && title.get(t), name && name.get(t)].filter(Boolean) });
            // The current environment's header variables (@org, @region…): their values on each run's row, so a search on
            // one shows what it found (James, 2026-12-06: "headers for the current environment… shown in the result list")
            const active = (st.environments || []).find(e => e.id === st.activeEnvironmentId);
            const shown = (active && Array.isArray(active.headerVariables) ? active.headerVariables : []).map(v => lower(v && v.name)).filter(Boolean);
            const heads = f.filter(x => x.header && shown.includes(lower(x.id)));
            f = f.map(x => (heads.includes(x) ? Object.assign({}, x, { hidden: false }) : x));
            const headsOf = t => heads.map(x => ({ name: x.id, value: String([].concat(x.get(t))[0] || '').trim() })).filter(h => h.value);
            out.push({ id: 'runs', label: 'History', icon: 'history', section: 'transactions', fields: f, rows: null, tags: t => tagsOf(t.endpointId), uses: () => [], heads: headsOf });
        }
        if (R && R.searchFields) {
            let f = R.searchFields(st);
            f = change(f, 'tag', { hidden: false, get: c => reportTags(c, tagsOf) });
            f = change(f, 'endpoint', { hidden: false, get: c => reportEndpoints(c, byId) });
            out.push({ id: 'reports', label: 'Reporting', icon: 'database', section: 'compare', fields: f, rows: () => R.reports(st), tags: c => reportTags(c, tagsOf), uses: c => reportEndpoints(c, byId) });
        }
        return out;
    }
    /** The endpoints a report's views came from, under their names today, each once. */
    function reportEndpoints(c, byId) {
        const names = new Map();
        (c.sources || []).forEach(s => {
            const name = (byId.get(s.endpointId) || {}).name || s.endpointName || '';
            if (name && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
        });
        if (!names.size && c.endpoint) names.set(lower(c.endpoint), c.endpoint);
        return Array.from(names.values());
    }
    /** And their tags, each once. */
    function reportTags(c, tagsOf) {
        const tags = new Map();
        (c.sources || []).forEach(s => tagsOf(s.endpointId).forEach(t => { if (!tags.has(t.toLowerCase())) tags.set(t.toLowerCase(), t); }));
        (c.tags || []).forEach(t => { const k = lower(t); if (k && !tags.has(k)) tags.set(k, String(t).trim()); });
        return Array.from(tags.values());
    }

    /** The `@field`s a query names (`@status=error` → status): a list without one of them has no answer to it. */
    function namedFields(text) {
        const out = [];
        const re = /(^|[\s,])-?@("([^"]*)"|[^\s=!~<>",|@]+)(?=!==|!=|==|=|>=|<=|>|<|~|!~)/g;
        let m;
        while ((m = re.exec(String(text || ''))) !== null) out.push(lower(m[3] !== undefined ? m[3] : m[2]));
        return out;
    }
    /**
     * The query as one list reads it: an `@field` term the list does not have is not its to answer, so it is left
     * off for that list and still narrows the lists that have it (James, 2026-12-06: "our tag… should apply to
     * endpoints and history, and then any status only applies to history"). `{ text, ignored }`.
     */
    function queryFor(text, list) {
        const ignored = [];
        const re = /(^|[\s,])-?@("([^"]*)"|[^\s=!~<>",|@]+)(!==|!=|==|=|>=|<=|>|<|!~|~)("[^"]*"?|[^\s,]*)/g;
        const out = String(text || '').replace(re, (term, lead, name, quoted) => {
            const field = lower(quoted !== undefined ? quoted : name);
            if (knows(list, field)) return term;
            if (!ignored.includes(field)) ignored.push(field);
            return lead;
        });
        return { text: out.replace(/\s+/g, ' ').replace(/^[\s,]+|[\s,]+$/g, ''), ignored };
    }
    // (a short name, `@st`, is the field it stands for, unless the list has a field of that name)
    const fullField = (list, field) => {
        const has = name => list.fields.some(f => lower(f.id) === name || (f.aliases || []).some(a => lower(a) === name));
        const long = window.SearchMatcher && window.SearchMatcher.longName ? window.SearchMatcher.longName(field) : '';
        return !has(field) && long ? long : field;
    };
    const knows = (list, field) => { const name = fullField(list, field); return list.fields.some(f => lower(f.id) === name || (f.aliases || []).some(a => lower(a) === name)); };
    /** The first `@field` the query names that a list does not have: the list is not part of the search (null: it is). */
    function outField(text, list) {
        return namedFields(text).find(f => !knows(list, f)) || null;
    }

    /** The current System's and environment's names (`@system=current`). */
    function current(st) {
        return window.CompareList && window.CompareList.current ? window.CompareList.current(st) : {};
    }

    /** Recently used first (the Hub's own list of them), then by name. */
    function endpointOrder(st) {
        const recent = new Map((st.recentEndpoints || []).map((r, i) => [r.id, i]));
        const rank = e => (recent.has(e.id) ? recent.get(e.id) : 1e9);
        return (a, b) => rank(a) - rank(b) || String(a.name || '').localeCompare(String(b.name || ''));
    }

    /**
     * The answer of the lists that hold their rows (endpoints, reports), and the test for the runs, which are
     * read in slices. `{ id, label, rows, total, skipped, ignored }` per list. `ignored`: the fields the query
     * names that this list doesn't have, left off for it; `skipped`: with those left off nothing was asked of it,
     * so it is not shown (a search for a status alone is History's alone).
     */
    function find(text, st, runs) {
        const W = window.SearchWords;
        const q = String(text || '').trim();
        // #67: an ID typed finds its run, its batch, or the batch a request of it belongs to
        if (window.Transactions && window.Transactions.askForIds) window.Transactions.askForIds(q);
        return lists(st).map(list => {
            const mine = queryFor(q, list);
            // (a field it does not have: not part of the search at all, James 2026-12-14: "As soon as you type status, we're
            // now only searching history"; issue 61)
            if (q && mine.ignored.length) return Object.assign({}, list, { rows: [], total: 0, skipped: mine.ignored[0], ignored: mine.ignored });
            const test = W && mine.text ? W.rowTest(mine.text, list.fields, current(st)) : () => true;
            if (list.id === 'runs') {
                if (!runs) return Object.assign({}, list, { rows: [], total: 0, test, ignored: mine.ignored });
                const hit = runs.filter(test);
                return Object.assign({}, list, { rows: hit, total: hit.length, test, ignored: mine.ignored });
            }
            let rows = list.rows().filter(test);
            if (list.id === 'endpoints') rows = rows.slice().sort(endpointOrder(st));
            return Object.assign({}, list, { rows, total: rows.length, test, ignored: mine.ignored });
        });
    }

    /** With nothing typed: the endpoints last used, the newest runs and reports. */
    function recent(st) {
        const byId = endpointsById(st);
        return lists(st).map(list => {
            let rows = [];
            if (list.id === 'endpoints') rows = (st.recentEndpoints || []).map(r => byId.get(r.id)).filter(Boolean).slice(0, RECENT.endpoints);
            else if (list.id === 'runs') rows = (st.transactions || []).slice(0, RECENT.runs);
            else rows = list.rows().slice(0, RECENT.reports);
            const label = list.id === 'endpoints' ? 'Recent endpoints' : list.id === 'runs' ? 'Latest runs' : list.id === 'objects' ? 'Objects' : 'Latest reports';
            return Object.assign({}, list, { label, rows, total: rows.length, recent: true });
        });
    }

    /** Tags a typed word is part of, with how many endpoints wear each: offered as `@tag=`, the exact one. */
    function tagOffers(text, st) {
        const W = window.SearchWords;
        if (!W || /@tag\s*[=!~]/i.test(text)) return [];
        const words = W.parseWords(W.parseQuery(text).words).include.filter(w => w.length >= 2 && w.charAt(0) !== '@');
        if (!words.length) return [];
        const counts = new Map();
        (st.endpoints || []).forEach(e => new Set((e.tags || []).map(lower).filter(Boolean)).forEach(t => counts.set(t, (counts.get(t) || 0) + 1)));
        const out = [];
        counts.forEach((count, tag) => {
            const word = words.find(w => tag.indexOf(w) !== -1);
            if (word) out.push({ tag, count, word });
        });
        return out.sort((a, b) => (a.tag === a.word ? 0 : 1) - (b.tag === b.word ? 0 : 1) || b.count - a.count || a.tag.localeCompare(b.tag)).slice(0, 5);
    }
    /** The query with that word swapped for `@tag=…` (the box is the whole search: the offer only writes it). */
    function withTag(text, offer) {
        const W = window.SearchWords;
        const term = '@tag=' + (W ? W.formatValue(offer.tag) : offer.tag);
        const esc = offer.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp('(^|\\s)"?' + esc + '"?(?=\\s|$)', 'i');
        return re.test(text) ? text.replace(re, (m, lead) => lead + term) : (text.trim() + ' ' + term).trim();
    }

    // ─── `@@word` inside the runs' requests and responses ───────────────────────────────────────

    /**
     * James, 2026-12-06: "can we get @@ working in history? It's important. If I want to see when an ITEMID has
     * been updated in PROD over the last 7 days." The bodies are files the host reads, as it does for History's
     * own box (`searchTransactionContent`): it is asked for each `@@word` over the runs the rest of the search
     * leaves (so `@env=prod @ran>7d` keeps the reading small), and answers word → the runs holding it. One asking
     * per search: `sig` is what was asked, so the answer redrawing the results does not ask again.
     */
    const bodies = {
        /** (clear of History's own request numbers, which count from 1) */
        requestNo: 1e9,
        sig: '',
        waiting: false,
        found: new Map(),
        words: [],
        ids: [],
        runs: [],
        looked: 0,
        timer: null,
        wordsOf(id) {
            const out = [];
            this.found.forEach((ids, word) => { if (ids.has(id)) out.push(word); });
            return out.join('\n');
        },
        /** Ask, if this search has `@@word`s and was not asked already. `candidates`: the runs the rest of it leaves. */
        ask(words, candidates) {
            const ids = candidates.map(t => t.id);
            const sig = words.join('\u0001') + '|' + ids.length + '|' + (ids[0] || '') + '|' + (ids[ids.length - 1] || '');
            if (sig === this.sig) return;
            clearTimeout(this.timer);
            this.sig = sig;
            this.found = new Map();
            this.words = words;
            this.ids = ids;
            this.runs = candidates;
            this.looked = 0;
            // (any answer still on its way is to an older asking, and a reading still going stops)
            this.stop();
            this.requestNo++;
            this.waiting = ids.length > 0 && !!(host && host.postMessage);
            // (after a pause of its own: each asking reads files, and a word is typed a letter at a time)
            if (this.waiting) this.timer = setTimeout(() => this.next(), BODY_PAUSE_MS);
        },
        /**
         * What it reads, and how far: "Inside the requests and responses of 1,234 runs (79 batches of 98,767 requests,
         * 1,155 single runs) · 200 of 1,234 runs".
         */
        saying() {
            const n = x => x.toLocaleString();
            const runs = this.runs || [];
            const batches = runs.filter(t => t.isBatch || t.executionType === 'batch');
            const requests = batches.reduce((sum, t) => sum + (Number(t.rows) || 0), 0);
            const singles = runs.length - batches.length;
            const parts = [];
            if (batches.length) parts.push(n(batches.length) + (batches.length === 1 ? ' batch' : ' batches') + (requests ? ' of ' + n(requests) + (requests === 1 ? ' request' : ' requests') : ''));
            if (singles) parts.push(n(singles) + (singles === 1 ? ' single run' : ' single runs'));
            const what = 'Inside the requests and responses of ' + n(runs.length) + (runs.length === 1 ? ' run' : ' runs') + (parts.length ? ' (' + parts.join(', ') + ')' : '');
            return what + (this.looked < runs.length ? ' · ' + n(this.looked) + ' of ' + n(runs.length) + ' runs' : '');
        },
        /** The next batch of runs, newest first: the results fill in as each is read, with how far it has got. */
        next() {
            const batch = this.ids.slice(this.looked, this.looked + BODY_BATCH);
            if (!batch.length) { this.waiting = false; return; }
            host.postMessage({ type: 'searchTransactionContent', from: 'universal', terms: this.words, ids: batch, requestId: ++this.requestNo });
        },
        answer(byTerm) {
            Object.keys(byTerm).forEach(w => {
                const key = lower(w);
                if (!this.found.has(key)) this.found.set(key, new Set());
                (byTerm[w] || []).forEach(id => this.found.get(key).add(id));
            });
            this.looked = Math.min(this.ids.length, this.looked + BODY_BATCH);
            this.waiting = this.looked < this.ids.length;
            if (this.waiting) this.next();
        },
        /** A reading the host still has going is told to stop (an empty asking): it holds the app's host while it reads. */
        stop() {
            if (this.waiting && host && host.postMessage) host.postMessage({ type: 'searchTransactionContent', from: 'universal', terms: [], ids: [], requestId: ++this.requestNo });
        },
        clear() { this.stop(); clearTimeout(this.timer); this.requestNo++; this.sig = ''; this.waiting = false; this.found = new Map(); this.ids = []; this.runs = []; this.looked = 0; }
    };
    /** The host's answer for one batch: word → the ids of the runs whose request or response holds it. */
    function onContentSearchResult(message) {
        if (!message || message.requestId !== bodies.requestNo || !bodies.waiting) return;
        bodies.answer(message.matchedByTerm || {});
        if (isOpen) search();
    }
    /** A query without its `@@word`s: what narrows the runs before their bodies are read. */
    const withoutDeep = text => String(text || '').replace(/(^|\s)-?@@("[^"]*"?|\S+)/g, '$1').replace(/\s+/g, ' ').trim();

    // ─── Saved searches ─────────────────────────────────────────────────────────────────────────

    /** Every saved search this box can run: its own first, then the lists' (`from` says which list's). */
    function savedSearches() {
        const all = (host && host.getSavedSearches && host.getSavedSearches()) || {};
        const out = [];
        SAVED_FROM.forEach(([key, from]) => (Array.isArray(all[key]) ? all[key] : []).forEach(s => {
            if (s && s.name && s.text) out.push({ name: String(s.name), text: String(s.text), from });
        }));
        return out;
    }
    const ownSaved = () => savedSearches().filter(s => !s.from).map(s => ({ name: s.name, text: s.text }));
    /** Saved searches whose name a typed word is part of (the box does not hold one of them already). */
    function savedOffers(text) {
        const t = lower(text);
        if (t.length < 2 || t.charAt(0) === '@') return [];
        const all = savedSearches();
        if (all.some(s => lower(s.text) === t)) return [];
        return all.filter(s => lower(s.name).indexOf(t) !== -1).slice(0, 4);
    }

    // ─── The box's `@` list: every list's fields, and their values ───────────────────────────────

    function boxFields() {
        const all = lists(state());
        const headings = [], hidden = [], aliases = [], hiddenAliases = [];
        all.forEach(list => list.fields.forEach(f => {
            const at = headings.findIndex(h => lower(h) === lower(f.id));
            if (at === -1) { headings.push(f.id); if (f.hidden) hidden.push(f.id); }
            // (shown in one list is shown: a field is purple only when no list's rows have it)
            else if (!f.hidden) { const h = hidden.findIndex(x => lower(x) === lower(f.id)); if (h !== -1) hidden.splice(h, 1); }
            (f.aliases || []).forEach(a => { if (!aliases.includes(a)) aliases.push(a); });
        }));
        return { headings, hidden, aliases, hiddenAliases };
    }
    /**
     * The `@` list's line for a field: which lists it searches, and what it is there (James, 2026-12-06: "we need
     * that in a HINT then. where the columns actually report on"). A field one list has narrows that list alone.
     */
    const FIELD_SAYS = {
        '@': 'a word anywhere, inside bodies, headers and errors too',
        name: 'the name', title: 'the run\'s title', endpoint: 'the endpoint it uses', method: 'GET, POST…',
        path: 'the URL path', tag: 'a tag on the endpoint', folder: 'the folder', system: 'the System',
        description: 'the description', body: 'the request body', headers: 'the headers', params: 'the query parameters',
        variables: 'the template\'s variables', status: 'completed, error, stopped…', env: 'the environment',
        environment: 'the environment', http: 'the HTTP status, 200, 404…', requests: 'how many requests it sent',
        error: 'the error message', ran: 'when it ran, @ran>7d', kind: 'Compare, Query or Lookup table',
        details: 'what the row says under its name',
        view: 'the views it reads'
    };
    function describeField(token) {
        const name = lower(String(token).replace(/^@/, '').replace(/^"|"$/g, ''));
        if (name === '@') return FIELD_SAYS['@'];
        const long = window.SearchMatcher && window.SearchMatcher.longName ? window.SearchMatcher.longName(name) : '';
        const own = l => l.fields.some(f => lower(f.id) === name || (f.aliases || []).map(lower).includes(name));
        if (long && !lists(state()).some(own)) return describeField('@' + long);
        const where = lists(state()).filter(own);
        if (!where.length) return '';
        // (an environment's header variable, @org, @region…: History has one for each, the value each run was sent with)
        const header = where.some(l => l.fields.some(f => f.header && lower(f.id) === name));
        const says = header ? 'an environment header variable, as each run sent it' : FIELD_SAYS[name] || '';
        const lists_ = where.length === 3 ? 'all lists' : where.map(l => l.label).join(', ');
        return lists_ + (says ? ' · ' + says : '');
    }
    /** What `@field=` offers: the values the lists have for it, with how many rows (the newest runs only). */
    function fieldValues(heading) {
        const st = state();
        const id = lower(heading);
        const counts = new Map();
        lists(st).forEach(list => {
            const field = list.fields.find(f => lower(f.id) === id);
            if (!field || ['name', 'title', 'path', 'details', 'ran', 'error', 'body', 'description', 'headers', 'params', 'variables'].includes(id)) return;
            const rows = list.id === 'runs' ? (st.transactions || []) : list.rows();
            rows.forEach(row => new Set([].concat(field.get(row)).map(v => String(v == null ? '' : v).trim()).filter(Boolean)).forEach(v => {
                const had = counts.get(v.toLowerCase());
                counts.set(v.toLowerCase(), { value: had ? had.value : v, count: (had ? had.count : 0) + 1 });
            }));
        });
        const out = Array.from(counts.values()).sort((a, b) => b.count - a.count).slice(0, 40);
        if (id === 'system' || id === 'env') out.unshift({ value: 'current', label: 'current ' + (id === 'system' ? 'System' : 'environment') });
        return out;
    }

    // ─── Drawing ────────────────────────────────────────────────────────────────────────────────

    function build() {
        if (panel) return;
        panel = el('div', 'usearch-panel');
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-label', 'Search endpoints, history and reports');
        const head = el('div', 'usearch-head');
        box = el('div', 'catalogue-search usearch-box');
        box.innerHTML = '<svg class="catalogue-search-icon" width="14" height="14" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/></svg>';
        input = el('textarea', 'search-box-input');
        input.id = 'usearchInput';
        input.rows = 1;
        input.placeholder = 'Search endpoints, history and reports';
        input.autocomplete = 'off';
        input.spellcheck = false;
        input.dataset.help = 'hub#search';
        box.appendChild(input);
        // Build a search: the lists' builder, for all three (it writes the box)
        const builder = el('button', 'search-box-builder');
        builder.type = 'button';
        builder.id = 'usearchFilterBtn';
        builder.title = 'Build a search';
        builder.setAttribute('aria-label', 'Build a search');
        builder.dataset.help = 'hub#search';
        builder.innerHTML = '<span class="icon" data-icon="argot"></span>';
        builder.addEventListener('click', openBuilder);
        // Its saved searches: the lists' ★, in the box (kept by the Hub, with theirs)
        if (window.customElements && customElements.get('dbmn-saved-searches')) {
            saved = document.createElement('dbmn-saved-searches');
            saved.id = 'usearchSaved';
            saved.className = 'search-box-saved';
            box.appendChild(saved);
            saved.input = input;
            saved.searches = ownSaved();
            saved.addEventListener('dbmn-saved-change', e => {
                if (host && host.setSavedSearches) host.setSavedSearches((e.detail && e.detail.searches) || []);
                saved.searches = ownSaved();
                if (isOpen) search();
            });
        }
        box.appendChild(builder);
        if (window.Icons) window.Icons.injectIcons(box);
        head.appendChild(box);
        results = el('div', 'usearch-results');
        const foot = el('div', 'usearch-foot');
        foot.innerHTML = '<span class="usearch-keys"><kbd>↑</kbd><kbd>↓</kbd> move <kbd>Enter</kbd> open <kbd>Esc</kbd> close <kbd>@</kbd> fields <kbd>★</kbd> save this search</span>';
        footEl = foot;
        footSays();
        if (window.customElements && customElements.get('dbmn-choices')) {
            strip = document.createElement('dbmn-choices');
            strip.className = 'usearch-lists';
            strip.setAttribute('small', '');
            strip.setAttribute('label', 'Open a list with its matches');
            strip.hidden = true;
            strip.choices = Object.values(SECTIONS).map(section => ({ id: section, label: LABEL[section], icon: ICON[section], hidden: true }));
            strip.addEventListener('click', e => {
                const b = e.target.closest && e.target.closest('.dbmn-choice');
                if (b) goList(b.dataset.choice);
            });
            // (its own keys: ← → move between them (the component's), Enter opens one, ↓ goes on to the results,
            // ↑ and Esc back to the box; none of them reach the panel's keys)
            strip.addEventListener('keydown', e => {
                const b = document.activeElement && document.activeElement.closest && document.activeElement.closest('.dbmn-choice');
                if (e.key === 'Enter' && b) { e.preventDefault(); goList(b.dataset.choice); }
                else if (e.key === 'ArrowDown') { e.preventDefault(); input.focus(); if (items().length) setActive(0); }
                else if (e.key === 'ArrowUp' || e.key === 'Escape') { e.preventDefault(); input.focus(); setActive(-1); }
                else if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End' && e.key !== 'Tab') return;
                e.stopPropagation();
            });
        }
        panel.append(head);
        if (strip) panel.appendChild(strip);
        panel.append(results, foot);

        if (window.SearchWords) window.SearchWords.attach({ input, fields: boxFields, values: fieldValues, describe: describeField, onText: typed });
        else input.addEventListener('input', () => typed(input.value));
        // (was the `@` list open as the key came? then the arrows and Enter are its own)
        input.addEventListener('keydown', () => { suggestOpen = !!box.querySelector('.column-suggest:not([hidden])'); }, true);
        panel.addEventListener('keydown', onKey);
        results.addEventListener('mousemove', e => {
            const item = e.target.closest && e.target.closest('.usearch-item');
            if (item) setActive(items().indexOf(item), false);
        });

        layer = el('div', 'usearch-layer');
        layer.hidden = true;
        layer.addEventListener('mousedown', e => { if (e.target === layer) close(); });
        document.body.appendChild(layer);
    }

    function typed(text) {
        query = text;
        clearTimeout(pushTimer);
        // (while the results drop under the box they are the counts; the lists take the search when it closes, so a
        // run's bodies are never read twice for one @@word)
        if (!isOpen || mode === 'lists') pushTimer = setTimeout(push, PAUSE_MS);
        clearTimeout(pauseTimer);
        // (a pause, then the search: a key is never held)
        pauseTimer = setTimeout(search, PAUSE_MS);
    }

    function search() {
        if (!isOpen || !results || mode !== 'results') return;
        clearTimeout(pauseTimer);
        const mine = ++searchNo;
        const st = state();
        const W = window.SearchWords;
        const text = query.trim();
        const words = W ? W.parseWords(W.parseQuery(text).words) : null;
        const mark = t => (W && words ? W.highlight(t, words) : escapeHtml(t));
        // With nothing typed: no results, the key to Argot (James, 2026-12-06: "a new language that they're going to be
        // using throughout, so don't show any results. They can see that from the hub… a great opportunity to train them")
        if (!text) { bodies.clear(); draw([], st, mark, text, null); return; }
        const found = find(text, st, null);
        const runsList = found.find(l => l.id === 'runs');
        if (!runsList || runsList.skipped || !window.Transactions || !window.Transactions.everyRun) { draw(found, st, mark, text, null); return; }
        // The runs: the newest at once, the older in slices that stop when the next search starts
        const every = window.Transactions.everyRun(st);
        // `@@word`: the host looks inside the bodies of the runs the rest of the search leaves
        const deep = W ? W.deepWords(text).filter(w => w.length >= 2) : [];
        if (deep.length) {
            // (once every run is here: asked over the newest 500 first, the count said "of 500" whatever the history
            // held, James 2026-12-07: "It always says 500… If we're searching through full history then I want to see
            // what that count is")
            if (every.complete) {
                const rest = queryFor(withoutDeep(text), runsList).text;
                const narrow = rest ? W.rowTest(rest, runsList.fields, current(st)) : () => true;
                bodies.ask(deep, every.runs.filter(narrow));
            }
        } else bodies.clear();
        const hits = [];
        let at = 0;
        const slice = () => {
            if (mine !== searchNo || !isOpen) return;
            const end = Math.min(at + SLICE, every.runs.length);
            for (let i = at; i < end; i++) if (runsList.test(every.runs[i])) hits.push(every.runs[i]);
            at = end;
            runsList.rows = hits;
            runsList.total = hits.length;
            const done = at >= every.runs.length;
            draw(found, st, mark, text, { looked: at, of: every.total, complete: every.complete && done });
            if (!done) setTimeout(slice, 0);
        };
        slice();
    }

    // ─── One search: the lists, their counts on the rail ─────────────────────────────────────────

    /** The search into every list: the lists it is part of search it, the others are cleared and say why. */
    function push() {
        clearTimeout(pushTimer);
        const text = String(query || '').trim();
        lists(state()).forEach(list => {
            const section = SECTIONS[list.id];
            const out = text ? outField(text, list) : null;
            outBy[section] = out;
            const mod = moduleOf(section);
            if (mod && mod.setQuery) {
                pushing = true;
                try { mod.setQuery(out ? '' : text); } finally { pushing = false; }
            }
            markOut(section, out);
        });
        paintTrigger();
        drawRail();
    }
    /** A list that is not part of the search: its rows hidden, a line saying why. */
    function markOut(section, out) {
        const sec = document.querySelector('.hub-section[data-section="' + section + '"]');
        if (!sec) return;
        sec.classList.toggle('is-search-out', !!out);
        let note = sec.querySelector(':scope > .hub-search-out-note');
        if (!note) {
            note = el('p', 'hub-search-out-note');
            const head = sec.querySelector(':scope > header');
            if (head) head.after(note); else sec.prepend(note);
        }
        note.hidden = !out;
        // (all its rows still show: James, 2026-12-15, "if we are filtering History, we should show ALL endpoints")
        note.textContent = out ? 'Showing all ' + lower(NOUN[section]) + ': they can\u2019t be searched by @' + out + '.' : '';
    }
    /** A list drew its rows for the search: n of them. */
    function counted(section, n) {
        // (while the results are open, theirs are the counts: the lists take the search when they close)
        if (isOpen && mode === 'results') return;
        counts[section] = n;
        drawRail();
    }
    /**
     * The lists with matches, under the box, each with how many (only those with any: James 2026-12-14, "then we can
     * just show options when there are results"). A list the search is not part of is not offered.
     */
    function drawRail() {
        const searching = !!String(query || '').trim();
        drawFunnels(searching);
        if (!strip) return;
        let any = false;
        Object.values(SECTIONS).forEach(section => {
            const n = counts[section];
            const show = searching && !outBy[section] && typeof n === 'number' && n > 0;
            any = any || show;
            strip.setCount(section, show ? n : null);
            strip.setHidden(section, !show);
        });
        strip.hidden = !any;
        const pinned = mode === 'lists' && host && host.listShown ? host.listShown() : null;
        strip.value = typeof pinned === 'string' ? pinned : null;
    }
    /**
     * A funnel on the rail icon of each list the search is filtering, the box open or closed (James, 2026-12-15:
     * "if we are filtering History, we should show ALL endpoints still i think.. and on History, show the filter
     * icon"). A list the search is not part of shows everything, so it has none.
     */
    function drawFunnels(searching) {
        const text = String(query || '').trim();
        Object.values(SECTIONS).forEach(section => {
            const item = document.querySelector('.hub-nav .hub-nav-item[data-section="' + section + '"]');
            if (!item) return;
            let mark = item.querySelector('.hub-nav-filter');
            const on = searching && !outBy[section];
            if (!('plainTitle' in item.dataset)) item.dataset.plainTitle = item.getAttribute('title') || '';
            if (!on) {
                if (mark) mark.remove();
                if (item.classList.contains('is-filtered')) {
                    item.classList.remove('is-filtered');
                    if (item.dataset.plainTitle) item.title = item.dataset.plainTitle; else item.removeAttribute('title');
                    item.removeAttribute('aria-label');
                }
                return;
            }
            if (!mark) {
                // The table's funnel (dbmn-table's column funnel): an outline in the link colour, and a click clears the
                // search (James, 2026-12-15: "more of a filter button which can be pressed to clear the filter. Same as
                // we have on the table"). A span in the rail's button: a button can't hold a button.
                mark = el('span', 'hub-nav-filter');
                mark.setAttribute('role', 'button');
                mark.innerHTML = window.Icons && window.Icons.icon ? window.Icons.icon('funnel') : '';
                ['pointerdown', 'mousedown'].forEach(type => mark.addEventListener(type, e => e.stopPropagation()));
                mark.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); clearSearch(); });
                item.appendChild(mark);
            }
            item.classList.add('is-filtered');
            const n = counts[section];
            const said = LABEL[section] + ', filtered by ' + text + (typeof n === 'number' ? ': ' + n + ' shown' : '');
            item.title = said;
            item.setAttribute('aria-label', said);
            mark.title = 'Clear the search (Shift+Esc)';
            mark.setAttribute('aria-label', 'Clear the search: ' + text);
        });
    }
    /** The search emptied, every list showing everything again: the rail's funnel, or Shift+Esc anywhere in the Hub. */
    function clearSearch() {
        if (!String(query || '').trim() && !(input && input.value)) return false;
        query = '';
        if (input) input.value = '';
        if (saved && saved.refresh) saved.refresh();
        push();
        if (isOpen) search();
        return true;
    }
    /** Open a list from under the box: unpinned, the results close and the list opens with the matches; pinned, it is the list pinned. */
    function goList(section) {
        if (mode === 'lists') {
            // (the keys go into the list picked, as from the popup: James, 2026-12-15)
            close();
            if (host && host.openDrawer) host.openDrawer(section);
            return;
        }
        close();
        if (host && host.openDrawer) host.openDrawer(section);
    }
    /** The header's box, closed: the search it holds, so a filtered list is never a surprise. */
    function paintTrigger() {
        const trigger = document.getElementById('hubSearchTrigger');
        const label = trigger && trigger.querySelector('.hub-usearch-trigger-label');
        const text = String(query || '').trim();
        if (label) label.textContent = text || 'Search';
        if (trigger) trigger.classList.toggle('has-query', !!text);
    }
    /** A list's own shortcut (Show history, Show all Systems): the one search becomes it. */
    function useQuery(text) {
        if (pushing) return false;
        query = String(text || '');
        if (input) input.value = query;
        push();
        return true;
    }
    /** Is a list pinned open beside the tab? Then the box drops nothing: the list answers. */
    const listShown = () => !!(host && host.listShown && host.listShown());

    function escapeHtml(s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    /** What a row belongs to, at its right: its tags, and for a report the endpoints it was built on. */
    function belongs(list, row, mark) {
        const tags = list.tags(row), uses = list.uses(row), heads = list.heads ? list.heads(row) : [];
        if (!tags.length && !uses.length && !heads.length) return null;
        const wrap = el('span', 'usearch-belongs');
        heads.forEach(h => { const s = el('span', 'usearch-head-value'); s.title = '@' + h.name + '=' + h.value; s.innerHTML = mark(h.value); wrap.appendChild(s); });
        if (uses.length) {
            const u = el('span', 'usearch-uses');
            u.title = 'Built on: ' + uses.join(', ');
            u.innerHTML = mark(uses.join(', '));
            wrap.appendChild(u);
        }
        tags.slice(0, 4).forEach(t => { const s = el('span', 'usearch-tag'); s.innerHTML = mark(t); wrap.appendChild(s); });
        if (tags.length > 4) { const more = el('span', 'usearch-tag usearch-tag-more', '+' + (tags.length - 4)); more.title = tags.slice(4).join(', '); wrap.appendChild(more); }
        return wrap;
    }

    function drawRow(list, row, st, mark) {
        let node = null;
        if (list.id === 'endpoints') node = window.Catalogue.drawRow(row, '', mark);
        else if (list.id === 'objects') node = window.HubObjects.drawSearchRow(row, mark);
        else if (list.id === 'runs') node = window.Transactions.drawRow(row, st, mark);
        else node = window.CompareList.drawRow(row, mark);
        // (this list's marks are its own: nothing is "the selected one" here)
        node.classList.remove('is-selected', 'is-bulk-selected');
        node.classList.add('usearch-item');
        node.tabIndex = -1;
        const b = belongs(list, row, mark);
        if (b) node.appendChild(b);
        return node;
    }

    // ─── A query in front that takes results (on Views or Join): Enter on a run adds it, Ctrl+Enter opens it ───
    // (James, 2026-12-16: "arrow down, press enter, it adds it to the query"; the runs it can't take are greyed, with why)
    let footEl = null;
    const taking = () => (window.HubTabs && window.HubTabs.takingQuery ? window.HubTabs.takingQuery() : null);
    const isRun = node => !!(node && node.classList && node.classList.contains('tx-row') && node.draggable && node.dataset.txId);
    function footSays() {
        if (!footEl) return;
        let line = footEl.querySelector('.usearch-takes');
        const to = taking();
        if (!to) { if (line) line.remove(); return; }
        if (!line) { line = el('span', 'usearch-takes'); footEl.prepend(line); }
        line.innerHTML = '<kbd>Enter</kbd> on a run: add to <b></b> <kbd>Ctrl</kbd><kbd>Enter</kbd> open';
        line.querySelector('b').textContent = to.name;
    }
    function askWhyNot() {
        if (!results || !isOpen) return;
        const rows = Array.from(results.querySelectorAll('.usearch-item')).filter(isRun);
        if (!taking()) { rows.forEach(r => unmark(r)); return; }
        if (rows.length) window.HubTabs.askRefusals(rows.map(r => r.dataset.txId));
    }
    function unmark(row) {
        row.classList.remove('is-not-addable');
        delete row.dataset.whyNot;
        const chip = row.querySelector('.usearch-why');
        if (chip) chip.remove();
    }
    /** The query's answer: of the runs shown, the ones it can't take. */
    function refusals(reasons) {
        if (!results) return;
        Array.from(results.querySelectorAll('.usearch-item')).filter(isRun).forEach(row => {
            const why = reasons[row.dataset.txId];
            unmark(row);
            if (!why) return;
            row.classList.add('is-not-addable');
            row.dataset.whyNot = why;
            row.appendChild(el('span', 'usearch-why', why));
        });
    }
    /** The query in front changed (another tab, another step, a view more): the hint and the greyed runs follow. */
    let askTimer = 0;
    function queryChanged() {
        footSays();
        if (!isOpen) return;
        clearTimeout(askTimer);
        askTimer = setTimeout(askWhyNot, 150);
    }

    function draw(found, st, mark, text, runsState) {
        clearTimeout(askTimer);
        askTimer = setTimeout(() => { footSays(); askWhyNot(); }, 0);
        // (the counts on the rail, while the results are open: theirs)
        found.forEach(list => {
            const section = SECTIONS[list.id];
            outBy[section] = text ? outField(text, list) : null;
            counts[section] = list.total;
        });
        drawRail();
        const keep = active;
        const frag = document.createDocumentFragment();
        const cap = SHOWN;
        // Saved searches a typed word names: one click runs it
        const named = text ? savedOffers(text) : [];
        if (named.length) {
            const line = el('div', 'usearch-offers usearch-offers-saved');
            line.appendChild(el('span', 'usearch-offers-label', 'Saved'));
            named.forEach(s => {
                const b = el('button', 'usearch-offer');
                b.type = 'button';
                b.title = 'Search ' + s.text;
                b.innerHTML = '<span class="usearch-saved-star icon" data-icon="star"></span>';
                b.appendChild(el('span', 'usearch-saved-name', s.name));
                b.addEventListener('click', () => setText(s.text));
                line.appendChild(b);
            });
            frag.appendChild(line);
        }
        // Tags a word is part of: the exact tag, one click
        const offers = text ? tagOffers(text, st) : [];
        if (offers.length) {
            const line = el('div', 'usearch-offers');
            line.appendChild(el('span', 'usearch-offers-label', 'Tag'));
            offers.forEach(o => {
                const b = el('button', 'usearch-offer');
                b.type = 'button';
                b.title = 'Only what is tagged ' + o.tag + ': writes @tag=' + o.tag + ' in the box';
                b.append(el('span', 'usearch-tag', o.tag), el('span', 'usearch-offer-count', String(o.count)));
                b.addEventListener('click', () => setText(withTag(query, o)));
                line.appendChild(b);
            });
            frag.appendChild(line);
        }
        let any = false;
        // With nothing typed: the saved searches first, this box's own and then the lists'
        const kept = text ? [] : savedSearches();
        if (kept.length) {
            any = true;
            const sec = el('section', 'usearch-section');
            sec.dataset.list = 'saved';
            const isFolded = folded.has('saved');
            sec.classList.toggle('is-collapsed', isFolded);
            const head = el('button', 'usearch-section-head');
            head.type = 'button';
            head.setAttribute('aria-expanded', isFolded ? 'false' : 'true');
            head.innerHTML = '<span class="usearch-chevron icon" data-icon="chevron-down"></span><span class="icon" data-icon="star"></span>';
            head.appendChild(el('span', 'usearch-section-name', 'Saved searches'));
            head.addEventListener('click', () => { if (folded.has('saved')) folded.delete('saved'); else folded.add('saved'); search(); });
            sec.appendChild(head);
            if (!isFolded) kept.forEach(s => {
                const row = el('button', 'usearch-saved usearch-item');
                row.type = 'button';
                row.tabIndex = -1;
                row.title = 'Search ' + s.text;
                row.append(el('span', 'usearch-saved-name', s.name), el('span', 'usearch-saved-text', s.text));
                if (s.from) row.appendChild(el('span', 'usearch-saved-from', s.from));
                row.addEventListener('click', () => setText(s.text));
                sec.appendChild(row);
            });
            frag.appendChild(sec);
        }
        // With nothing typed: a few light lines to get people typing, no results (James, 2026-12-06: "just show some
        // really light help text, get people typing… [send] them to the query builder for Argot if they need it")
        if (!text) {
            any = true;
            const hint = el('section', 'usearch-hint');
            hint.appendChild(el('div', 'usearch-hint-line', 'Type to find endpoints, runs and reports.'));
            const tries = el('div', 'usearch-hint-line');
            tries.appendChild(el('span', 'usearch-hint-label', 'Try'));
            EXAMPLES.forEach(x => {
                const b = el('button', 'usearch-hint-example');
                b.type = 'button';
                b.tabIndex = -1;
                b.title = x.title;
                b.innerHTML = paintArgot(x.text);
                b.addEventListener('click', () => setText(x.text));
                tries.appendChild(b);
            });
            hint.appendChild(tries);
            const more = el('div', 'usearch-hint-line usearch-hint-quiet');
            // (the box's own builder icon, drawn here too, so people know which one to look for)
            more.append(el('span', '', 'Type @ for the fields, or click'));
            const build = el('button', 'usearch-hint-icon');
            build.type = 'button';
            build.tabIndex = -1;
            build.title = 'Build a search';
            build.setAttribute('aria-label', 'Build a search');
            build.innerHTML = '<span class="icon" data-icon="argot"></span>';
            build.addEventListener('click', openBuilder);
            more.append(build, el('span', '', 'to build a search.'));
            hint.appendChild(more);
            frag.appendChild(hint);
        }
        found.forEach(list => {
            if (list.skipped) return;
            const loading = list.id === 'runs' && runsState && !runsState.complete;
            if (!list.total && !loading && !(list.id === 'runs' && bodies.waiting)) return;
            any = true;
            const sec = el('section', 'usearch-section');
            sec.dataset.list = list.id;
            const isFolded = folded.has(list.id);
            sec.classList.toggle('is-collapsed', isFolded);
            const head = el('button', 'usearch-section-head');
            head.type = 'button';
            head.setAttribute('aria-expanded', isFolded ? 'false' : 'true');
            head.innerHTML = '<span class="usearch-chevron icon" data-icon="chevron-down"></span><span class="icon" data-icon="' + list.icon + '"></span>';
            head.appendChild(el('span', 'usearch-section-name', list.label));
            // (a field this list doesn't have was left off for it: say so, so its rows are not read as narrowed by it)
            if (list.ignored && list.ignored.length) {
                const note = el('span', 'usearch-section-note', list.ignored.map(f => '@' + f).join(', ') + ' not applied');
                note.title = list.label + ' has no ' + list.ignored.join(' or ') + ': the rest of the search is applied here';
                head.appendChild(note);
            }
            if (!list.recent) head.appendChild(el('span', 'usearch-section-count', list.total.toLocaleString() + (loading ? '…' : '')));
            head.addEventListener('click', () => { if (folded.has(list.id)) folded.delete(list.id); else folded.add(list.id); search(); });
            sec.appendChild(head);
            // Still looking (the runs' bodies for an @@word, or the older runs): a tall band under History's heading that
            // says so in large letters, over the turning stripes (James, 2026-12-06: "just show a large text 'Searching'
            // in history. make it taller")
            if (list.id === 'runs' && (bodies.waiting || loading)) {
                const band = el('div', 'usearch-searching');
                band.setAttribute('role', 'status');
                band.innerHTML = '<span class="usearch-searching-icon icon" data-icon="search"></span>';
                const words = el('span', 'usearch-searching-words');
                words.appendChild(el('span', 'usearch-searching-text', 'Searching…'));
                // (what it is doing, and how far: the lines that were notes under the rows)
                // (what is counted, said in full: runs, a batch being one however many requests it holds)
                const sub = bodies.waiting ? bodies.saying()
                    : runsState.looked < runsState.of ? 'Through every run · ' + runsState.looked.toLocaleString() + ' of ' + runsState.of.toLocaleString()
                        : 'Fetching every run';
                words.appendChild(el('span', 'usearch-searching-sub', sub));
                band.appendChild(words);
                sec.appendChild(band);
            }
            if (!isFolded) {
                list.rows.slice(0, cap).forEach(row => sec.appendChild(drawRow(list, row, st, mark)));
                if (list.total > cap) {
                    const more = el('button', 'usearch-more usearch-item');
                    more.type = 'button';
                    more.tabIndex = -1;
                    more.innerHTML = '<span></span><span class="icon" data-icon="arrow-right"></span>';
                    more.firstChild.textContent = 'Show all ' + list.total.toLocaleString() + ' in ' + list.label;
                    more.addEventListener('click', () => showAll(list));
                    sec.appendChild(more);
                }
            }
            frag.appendChild(sec);
        });
        if (!any) {
            const none = el('div', 'usearch-empty');
            const skipped = found.filter(l => l.skipped);
            none.textContent = !text ? 'Type to search every endpoint, every run and every report.'
                : 'Nothing matches' + (skipped.length === found.length && skipped.length ? ': no list has @' + skipped[0].skipped + '.' : '.');
            if (text && window.SearchWords && !/@@/.test(text)) {
                const hint = el('div', 'usearch-empty-hint');
                hint.innerHTML = 'Plain words look at what a row shows. <span class="search-tok search-tok-deep">@@word</span> looks inside too: an endpoint\'s body and headers, a run\'s request, response and error.';
                none.appendChild(hint);
            }
            frag.appendChild(none);
        }
        results.replaceChildren(frag);
        if (window.Icons) window.Icons.injectIcons(results);
        setActive(Math.min(keep, items().length - 1), false);
    }

    /** The empty box's examples: one of each kind of Argot, a click puts it in the box. */
    const EXAMPLES = [
        { text: 'inventory', title: 'A word: what the rows show' },
        { text: '@status=error', title: 'A field: runs that failed' },
        { text: '@ran>7d', title: 'Ran in the last 7 days' },
        { text: '@@sku', title: 'Inside too: bodies, headers, errors' }
    ];
    /** Argot coloured as the box colours it (SearchWords' tokens). */
    function paintArgot(text) {
        const sm = window.SearchMatcher;
        if (!sm || !sm.tokenizeForDisplay) return escapeHtml(text);
        return sm.tokenizeForDisplay(text, undefined, undefined, { deep: true }).map(seg => '<span class="search-tok search-tok-' + seg.kind + '">' + escapeHtml(seg.text) + '</span>').join('');
    }

    /** That list, with this search in its own box: every row, its grouping, its select mode. */
    function showAll(list) {
        // (that list's own box: a field it doesn't have is left off for it)
        const text = queryFor(query, list).text;
        const target = moduleOf(list.section);
        close();
        if (target && target.setQuery) target.setQuery(text);
        if (host && host.openDrawer) host.openDrawer(list.section);
    }

    // ─── Build a search ─────────────────────────────────────────────────────────────────────────

    /**
     * The lists' builder for all three at once: the System, methods, statuses and tags, as ticks.
     * It starts from the box and writes the box (`@system= @status= @method= @tag=`, then the words typed);
     * nothing but the box holds the search.
     */
    function openBuilder() {
        const W = window.SearchWords;
        if (!W || !window.DbmnModal) return;
        const st = state();
        const parts = W.parseQuery(query);
        const working = {
            current: (parts.systems || []).includes(''),
            methods: (parts.methods || []).slice(),
            statuses: (parts.statuses || []).map(lower),
            tags: (parts.tags || []).map(lower)
        };
        const built = () => W.buildQuery({
            systems: (working.current ? [''] : []).concat((parts.systems || []).filter(Boolean)),
            envs: parts.envs, statuses: working.statuses, methods: working.methods, tags: working.tags, dates: parts.dates, text: parts.text
        });

        const body = el('div', 'dbmn-filters-modal has-side');
        const queryLine = el('div', 'dbmn-filter-query');
        queryLine.innerHTML = '<span class="dbmn-filter-query-label">Search</span><code class="dbmn-filter-query-text"></code>';
        body.appendChild(queryLine);
        const showQuery = () => {
            const q = built();
            const code = queryLine.querySelector('code');
            code.textContent = q || 'everything';
            code.classList.toggle('is-empty', !q);
        };
        const section = heading => { const s = el('section', 'dbmn-filter-section'); s.appendChild(el('h3', 'dbmn-filter-section-title', heading)); return s; };
        const toggle = (list, value) => { const at = list.indexOf(value); if (at === -1) list.push(value); else list.splice(at, 1); return at === -1; };
        const chips = (heading, items, list, cls) => {
            const s = section(heading);
            const row = el('div', 'dbmn-filter-chip-row');
            items.forEach(item => {
                const chip = el('button', 'catalogue-chip ' + cls(item.value));
                chip.type = 'button';
                chip.classList.toggle('is-active', list.includes(item.value));
                chip.append(el('span', 'catalogue-chip-label', item.label), el('span', 'catalogue-chip-count', String(item.count)));
                chip.addEventListener('click', () => { chip.classList.toggle('is-active', toggle(list, item.value)); showQuery(); });
                row.appendChild(chip);
            });
            s.appendChild(row);
            return s;
        };

        // The System
        const sys = section('System');
        const group = el('div', 'dbmn-filter-radio-group');
        [[false, 'All Systems'], [true, 'Current System only']].forEach(([value, label]) => {
            const row = el('label', 'dbmn-filter-radio');
            const r = document.createElement('input');
            r.type = 'radio';
            r.name = 'usearch-system';
            r.checked = working.current === value;
            r.addEventListener('change', () => { if (r.checked) { working.current = value; showQuery(); } });
            row.append(r, el('span', '', label));
            group.appendChild(row);
        });
        sys.appendChild(group);
        body.appendChild(sys);

        // Methods (the endpoints'), statuses (the runs': only History has one)
        const count = (rows, get) => { const m = new Map(); rows.forEach(r => { const k = get(r); if (k) m.set(k, (m.get(k) || 0) + 1); }); return m; };
        const methods = count(st.endpoints || [], e => String(e.method || '').toUpperCase());
        const methodItems = (W.METHODS || []).filter(m => methods.has(m) || working.methods.includes(m)).map(m => ({ value: m, label: m, count: methods.get(m) || 0 }));
        if (methodItems.length) body.appendChild(chips('HTTP method', methodItems, working.methods, m => 'method-' + m));
        const statuses = count(st.transactions || [], t => lower(t.status));
        working.statuses.forEach(s => { if (!statuses.has(s)) statuses.set(s, 0); });
        const statusItems = Array.from(statuses.entries()).sort((a, b) => b[1] - a[1]).map(([s, n]) => ({ value: s, label: s.charAt(0).toUpperCase() + s.slice(1), count: n }));
        if (statusItems.length) {
            const s = chips('Status', statusItems, working.statuses, v => 'status-' + v);
            s.appendChild(el('div', 'dbmn-filter-note', 'Only runs have a status: it narrows History, and the other lists leave it off.'));
            body.appendChild(s);
        }

        // Tags, at the side: a box to find one, then every tag with how many endpoints wear it
        const tags = count((st.endpoints || []).flatMap(e => Array.from(new Set((e.tags || []).map(lower).filter(Boolean)))), t => t);
        working.tags.forEach(t => { if (!tags.has(t)) tags.set(t, 0); });
        const tagSection = section('Tags');
        tagSection.classList.add('is-side');
        const findWrap = el('div', 'dbmn-filter-tags-search');
        const findTag = document.createElement('input');
        findTag.type = 'search';
        findTag.placeholder = 'Search tags…';
        findTag.autocomplete = 'off';
        findWrap.appendChild(findTag);
        const tagList = el('div', 'dbmn-filter-tags-list');
        const drawTags = () => {
            tagList.innerHTML = '';
            const term = lower(findTag.value);
            const rows = Array.from(tags.entries()).filter(([t]) => !term || t.includes(term)).sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]));
            if (!rows.length) { tagList.appendChild(el('div', 'dbmn-filter-tags-empty', term ? 'No matching tags' : 'No tags yet: add tags from the endpoint editor.')); return; }
            rows.forEach(([tag, n]) => {
                const row = el('label', 'dbmn-filter-tags-row');
                const cb = document.createElement('input');
                cb.type = 'checkbox';
                cb.checked = working.tags.includes(tag);
                cb.addEventListener('change', () => { if (cb.checked !== working.tags.includes(tag)) toggle(working.tags, tag); showQuery(); });
                row.append(cb, el('span', 'dbmn-filter-tags-label', tag), el('span', 'dbmn-filter-tags-count', String(n)));
                tagList.appendChild(row);
            });
        };
        findTag.addEventListener('input', drawTags);
        drawTags();
        tagSection.append(findWrap, tagList);
        body.appendChild(tagSection);
        // Above the key: what the language is, and where to learn it (James, 2026-12-06: "a reference to Argot, just to
        // say hey, this is our universal language for searching and building templates")
        const about = el('div', 'usearch-argot-about');
        about.innerHTML = '<span class="usearch-argot-mark icon" data-icon="argot"></span>';
        const aboutText = el('span', 'usearch-argot-about-text');
        aboutText.append(el('strong', '', 'Argot'), document.createTextNode(' is DBMN\'s own language for search: use it wherever you see the '));
        const glass = el('span', 'usearch-argot-glass icon');
        glass.dataset.icon = 'search';
        glass.setAttribute('aria-label', 'search icon');
        aboutText.append(glass, document.createTextNode('. '));
        const learn = el('button', 'usearch-argot-learn', 'Learn Argot');
        learn.type = 'button';
        learn.addEventListener('click', () => { if (host && host.postMessage) host.postMessage({ type: 'openExternalUrl', payload: { url: 'https://dbmn.io/docs/argot/' } }); });
        aboutText.appendChild(learn);
        about.appendChild(aboutText);
        // (one block across the foot, the line then the key, so the layout's rows are as they were: modals.css)
        const foot = el('div', 'usearch-argot-foot');
        foot.appendChild(about);
        foot.insertAdjacentHTML('beforeend', W.legendHtml(true));
        body.appendChild(foot);
        if (window.Icons) window.Icons.injectIcons(about);
        // (the tags stand beside the other choices: how many rows that is, for the layout: modals.css)
        body.style.setProperty('--filter-rows', String(body.children.length - 1));
        showQuery();

        // The builder is a window of its own: the search steps aside for it, and comes back with what was built
        const before = query;
        close();
        window.DbmnModal.show({
            title: 'Build a search',
            body,
            actions: [
                { id: 'reset', label: 'Clear', variant: 'secondary' },
                { id: 'cancel', label: 'Cancel', variant: 'secondary' },
                { id: 'apply', label: 'Use search', variant: 'primary' }
            ],
            size: 'lg'
        }).then(res => {
            // Clear: the builder's parts go, the words typed stay
            if (res && res.actionId === 'reset') open(String(parts.words || '').trim());
            else if (res && res.actionId === 'apply') open(built());
            else open(before);
        });
    }

    // ─── Keys ───────────────────────────────────────────────────────────────────────────────────

    // (with a list pinned the results are not shown: nothing in them is picked)
    const items = () => Array.from(results && mode === 'results' ? results.querySelectorAll('.usearch-item') : []);
    function setActive(index, scroll) {
        const all = items();
        active = all.length ? Math.max(-1, Math.min(index, all.length - 1)) : -1;
        all.forEach((n, i) => n.classList.toggle('is-active', i === active));
        if (scroll !== false && active >= 0) all[active].scrollIntoView({ block: 'nearest' });
    }
    let replaying = false;
    function onKey(e) {
        if (replaying) return;
        // (keys in the saved searches' menu are its own: its name box, its buttons)
        if (saved && saved.contains(e.target)) return;
        if (suggestOpen && e.target === input) { suggestOpen = false; return; }
        // (the lists under the box come first: ↓ from the box reaches them, ↓ again the results; ↑ comes back the same way.
        // James 2026-12-14: "it could even be options on the first DOWN arrow")
        const stripShown = () => !!(strip && !strip.hidden && strip.querySelector('.dbmn-choice:not([hidden])'));
        const toStrip = () => {
            setActive(-1);
            const on = strip.querySelector('.dbmn-choice.is-on:not([hidden])') || strip.querySelector('.dbmn-choice:not([hidden])');
            on.focus();
        };
        if (e.key === 'ArrowDown' && active === -1 && stripShown()) {
            e.preventDefault();
            toStrip();
        } else if (e.key === 'ArrowUp' && active === 0 && stripShown()) {
            e.preventDefault();
            toStrip();
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const n = items().length;
            if (!n) return;
            setActive(e.key === 'ArrowDown' ? (active + 1) % n : (active <= 0 ? n - 1 : active - 1));
        } else if (e.key === 'Enter') {
            const all = items();
            const node = all[active >= 0 ? active : 0];
            if (!node) return;
            e.preventDefault();
            e.stopPropagation();
            if (node.classList.contains('usearch-more') || node.classList.contains('usearch-saved')) { node.click(); return; }
            // A query in front on Views or Join: Enter on a run adds it (the search stays, for the next); Ctrl+Enter opens it.
            // A run it can't take says why on its row, and Enter does nothing
            if (isRun(node) && taking() && !e.ctrlKey && !e.metaKey) {
                if (!node.dataset.whyNot) window.HubTabs.addRunToQuery(node.dataset.txId);
                return;
            }
            // Enter on a list's row opens it to keep (a click previews an endpoint): the row's own rule
            replaying = true;
            try { node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); } finally { replaying = false; }
        } else if (e.key === 'Escape') {
            // (with text in the box, Esc cleared it first: the box's own rule)
            e.preventDefault();
            e.stopPropagation();
            close();
        }
    }

    // ─── Opening, closing, and where it lives ────────────────────────────────────────────────────

    function setText(text) {
        query = text || '';
        if (input) {
            input.value = query;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.focus();
            input.setSelectionRange(query.length, query.length);
        }
    }

    /** The panel opens at the header's height, over the middle of the window (the box is the bar's centre). */
    function place() {
        if (!panel) return;
        if (panel.parentElement !== layer) layer.appendChild(panel);
        const trigger = document.getElementById('hubSearchTrigger');
        if (!trigger) return;
        const r = trigger.getBoundingClientRect();
        if (mode === 'lists') {
            // (the box alone, exactly over the header's: its head's padding either side)
            panel.style.left = Math.round(r.left - 8) + 'px';
            panel.style.width = Math.round(Math.max(r.width, 240) + 16) + 'px';
            panel.style.top = Math.round(r.top - 8) + 'px';
            return;
        }
        const width = Math.max(280, Math.min(760, window.innerWidth - 16));
        panel.style.left = Math.max(8, Math.round((window.innerWidth - width) / 2)) + 'px';
        panel.style.width = width + 'px';
        // (its own box sits exactly over the header's, centre on centre, so opening and closing only grow and shrink it:
        // placed by the panel's edge, the box sat a few pixels lower and the search seemed to drop as it opened)
        panel.style.top = '0px';
        const own = box ? box.getBoundingClientRect() : null;
        const down = own && own.height ? own.top + own.height / 2 : r.height / 2 + 8;
        panel.style.top = Math.max(0, Math.round(r.top + r.height / 2 - down)) + 'px';
    }

    /** The panel's rectangle when its own box is the header's: where opening starts and closing ends. */
    function asTrigger(from) {
        const p = panel.getBoundingClientRect(), b = box ? box.getBoundingClientRect() : null;
        if (!b || !b.width) return { left: from.left, width: from.width, height: from.height + 2 };
        const insetLeft = b.left - p.left, insetRight = p.right - b.right;
        return { left: from.left - insetLeft, width: from.width + insetLeft + insetRight, height: b.bottom - p.top + (b.top - p.top) };
    }

    /** No motion for those who asked for none (the OS setting), and none where the browser cannot animate. */
    const still = () => !panel || !panel.animate || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

    /**
     * Opening, the header's box grows into the panel: from the box's place and width out to the panel's, its
     * results unfolding under it (James, 2026-12-06: "subtle… smooth and fast… barely recognisable. But I want
     * the search input to grow"). The panel's own place is untouched: the animation only starts it elsewhere.
     */
    function grow() {
        if (still()) return;
        panel.getAnimations({ subtree: true }).forEach(a => a.cancel());
        const trigger = document.getElementById('hubSearchTrigger');
        if (!trigger) return;
        const from = trigger.getBoundingClientRect(), to = panel.getBoundingClientRect();
        if (!from.width || !to.width) return;
        const head = panel.querySelector('.usearch-head');
        const start = asTrigger(from);
        const shut = Math.min(to.height, start.height);
        const ease = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
        panel.animate([
            { left: start.left + 'px', width: start.width + 'px', maxHeight: shut + 'px', boxShadow: '0 0 0 rgba(0, 0, 0, 0)' },
            { left: to.left + 'px', width: to.width + 'px', maxHeight: to.height + 'px', boxShadow: '0 12px 32px rgba(0, 0, 0, 0.45)' },
        ], { duration: 160, easing: ease });
        Array.from(panel.children).filter(n => n !== head).forEach(n =>
            n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 140, delay: 40, easing: 'ease-out', fill: 'backwards' }));
    }

    /** Closing, the opening backwards: the panel shrinks back into the header's box and its results fade. */
    function shrink() {
        const trigger = document.getElementById('hubSearchTrigger');
        const head = panel.querySelector('.usearch-head');
        const from = panel.getBoundingClientRect();
        const to = trigger ? trigger.getBoundingClientRect() : null;
        if (!to || !to.width) return panel.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 90, easing: 'ease-in' });
        const end = asTrigger(to);
        const shut = Math.min(from.height, end.height);
        Array.from(panel.children).filter(n => n !== head).forEach(n =>
            n.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 80, easing: 'ease-in', fill: 'forwards' }));
        const run = panel.animate([
            { left: from.left + 'px', width: from.width + 'px', maxHeight: from.height + 'px', boxShadow: '0 12px 32px rgba(0, 0, 0, 0.45)', opacity: 1 },
            { left: end.left + 'px', width: end.width + 'px', maxHeight: shut + 'px', boxShadow: '0 0 0 rgba(0, 0, 0, 0)', opacity: 1, offset: 0.85 },
            { left: end.left + 'px', width: end.width + 'px', maxHeight: shut + 'px', boxShadow: '0 0 0 rgba(0, 0, 0, 0)', opacity: 0 },
        ], { duration: 150, easing: 'cubic-bezier(0.4, 0, 0.6, 1)', fill: 'forwards' });
        // (the results' fades are held to the end of the shrink, then let go, so the next opening starts clean)
        run.finished.then(() => panel.getAnimations({ subtree: true }).forEach(a => a.cancel()), () => {});
        return run;
    }

    function open(text) {
        build();
        mode = listShown() ? 'lists' : 'results';
        if (mode === 'results' && host && host.closeDrawer) host.closeDrawer();
        isOpen = true;
        layer.hidden = false;
        layer.classList.remove('is-closing');
        layer.classList.toggle('is-lists', mode === 'lists');
        place();
        if (mode === 'results') grow();
        if (saved) saved.searches = ownSaved();
        document.body.classList.add('usearch-open');
        if (typeof text === 'string') setText(text);
        else { search(); requestAnimationFrame(() => { input.focus(); input.select(); }); }
    }

    function close() {
        if (!isOpen) return;
        isOpen = false;
        searchNo++;
        // (a reading of the runs' bodies still going stops with it)
        bodies.clear();
        if (saved && saved.close) saved.close();
        document.body.classList.remove('usearch-open');
        // (the lists take the search now: see typed)
        if (mode === 'results') push(); else paintTrigger();
        // (it shrinks back into the header's box rather than vanishing; opened again meanwhile, it stays)
        if (layer && !still() && mode === 'results') {
            panel.getAnimations({ subtree: true }).forEach(a => a.cancel());
            layer.classList.add('is-closing');
            shrink()
                .finished.then(() => { if (!isOpen) layer.hidden = true; layer.classList.remove('is-closing'); }, () => {});
        } else if (layer) layer.hidden = true;
        const trigger = document.getElementById('hubSearchTrigger');
        if (trigger) trigger.focus({ preventScroll: true });
    }

    function toggle() {
        if (isOpen) close(); else open();
    }

    /** A message the Hub posted: one that opens a tab closes the search, as it closes the list drawer. */
    function onPosted(message) {
        if (!isOpen) return;
        const delay = window.HubLayoutMath && window.HubLayoutMath.drawerCloseDelay ? window.HubLayoutMath.drawerCloseDelay(message) : null;
        if (delay == null) return;
        setTimeout(close, delay ? Math.min(delay, 150) : 0);
    }

    function init(hostApi) {
        host = hostApi;
        const trigger = document.getElementById('hubSearchTrigger');
        if (trigger) trigger.addEventListener('click', () => open());
        // Ctrl+K (⌘K), and `/` when nothing is being typed: from anywhere in the Hub
        document.addEventListener('keydown', e => {
            const typing = () => { const t = e.target; return !!(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))); };
            const k = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && String(e.key).toLowerCase() === 'k';
            const slash = e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !typing();
            // Shift+Esc: the search cleared, from anywhere in the Hub, the box included (James, 2026-12-15: "a really
            // easy way to clear the filter. A keyboard shortcut")
            if (e.key === 'Escape' && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
                if (window.DbmnModal && window.DbmnModal.isOpen && window.DbmnModal.isOpen()) return;
                if (clearSearch()) { e.preventDefault(); e.stopPropagation(); }
                return;
            }
            if (!k && !slash) return;
            if (window.DbmnModal && window.DbmnModal.isOpen && window.DbmnModal.isOpen()) return;
            e.preventDefault();
            e.stopPropagation();
            if (k) toggle(); else open();
        }, true);
        window.addEventListener('resize', () => { if (isOpen) place(); });
        // (with a list open the box floats alone and clicks go through to the list: one outside it closes the box)
        document.addEventListener('mousedown', e => {
            if (isOpen && mode === 'lists' && panel && !panel.contains(e.target)) close();
        }, true);
    }

    function update() {
        // (the lists changed: a field a list gains or loses can put it in or out of the search)
        if (String(query || '').trim()) { clearTimeout(pushTimer); pushTimer = setTimeout(push, PAUSE_MS); }
        if (!isOpen) return;
        if (saved) saved.searches = ownSaved();
        search();
    }

    /** The saved searches were changed outside the box (the Hub's one-time move): the ★ follows. */
    function savedChanged() { if (saved) saved.searches = ownSaved(); }

    const api = { init, queryChanged, refusals, update, open, close, toggle, describeField, savedChanged, clearSearch, counted, useQuery, outField, onHistoryAll: update, onPosted, onContentSearchResult, find, recent, tagOffers, withTag, namedFields, savedSearches, savedOffers, openBuilder };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else window.UniversalSearch = api;
})();
