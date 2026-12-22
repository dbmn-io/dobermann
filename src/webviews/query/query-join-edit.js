// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Advanced: a join, written (James, 2026-12-17: "we press the button on the row… and then we can edit the join and
 * do all sorts of things"; "I like how it updates below and shows you what's left out, joined").
 *
 * Top to bottom, as the agreed mock has it: how the views join (the app's own pictures and names, across the top);
 * the join as text, a line a test, with what can be typed offered as it is typed (@ a column, | a function, and / or
 * on a new line); a search; and the sample: the first rows of the view joined to, each with the rows that share its
 * key, every test with its own = or ≠ and the row's status (the heading filters by status, as Results' does).
 *
 * It only draws and asks: the host reads the text, says what doesn't read (under the box, the table kept and
 * dimmed) and works the sample out (query.joinPreview). Nothing is saved until Apply. Typed text is never lost to
 * a stray Esc or click: once changed, a click outside does nothing and Cancel asks once.
 *
 *   QueryJoinEdit.open({ kind, kinds, glyph, text, columns, ask, closed, canCompare, note })
 *     → Promise<null | { delete: true } | { kind, lines }>
 */
(function () {
    'use strict';
    const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== null && text !== undefined) e.textContent = text; return e; };
    const icon = name => { const i = el('i', 'query-je-icon'); i.dataset.icon = name; return i; };
    const HINT = 'Type @ for a column, | for a function. Start a line with and. A plain word is text: = GTP';
    const SAYS = { compare: () => 'Same records, side by side', inner: () => 'Only rows both have', left: (l) => `Every ${l} row`, right: (l, r) => `Every ${r} row`, outer: () => 'Every row of both' };

    function open(opts) {
        return new Promise(resolve => {
            const veil = el('div', 'query-je-veil');
            const win = el('div', 'query-je');
            win.setAttribute('role', 'dialog');
            win.setAttribute('aria-modal', 'true');
            win.setAttribute('aria-label', `Edit join: ${opts.leftName} and ${opts.joiningName}`);
            let kind = opts.kind;
            let functions = [];
            let last = null;            // the last sample that read
            let written = false;
            const hide = new Set();     // statuses filtered out
            let seq = 0;
            let later = 0;

            /* ── how the views join ── */
            const kinds = el('div', 'query-je-kinds');
            kinds.setAttribute('role', 'radiogroup');
            kinds.setAttribute('aria-label', 'How the views join');
            opts.kinds.forEach(([id, label]) => {
                const b = el('button', 'query-je-kind');
                b.type = 'button';
                b.dataset.kind = id;
                b.setAttribute('role', 'radio');
                const pic = el('span', 'query-je-kind-pic');
                pic.append(opts.glyph(id));
                const words = el('span', 'query-je-kind-words');
                words.append(el('b', '', label), el('span', '', (SAYS[id] || (() => ''))(opts.leftName, opts.joiningName)));
                b.append(pic, words);
                b.addEventListener('click', () => { kind = id; disarm(); paint(); });
                kinds.append(b);
            });

            /* ── the join, written ── */
            // The formula bar's own look (shared/dbmn-formula.css): the fx mark, the coloured text under a see-through
            // text box, Functions at its end. The same colours mean the same things as in the Functions window
            const box = el('div', 'query-je-box');
            const bar = el('div', 'dbmn-fx-bar');
            const mark = el('span', 'dbmn-fx-mark');
            mark.setAttribute('aria-hidden', 'true');
            mark.dataset.icon = 'fx';
            const hl = el('pre', 'dbmn-fx-hl');
            hl.setAttribute('aria-hidden', 'true');
            const area = el('textarea', 'dbmn-fx-input query-je-input');
            area.spellcheck = false;
            area.autocomplete = 'off';
            area.setAttribute('autocapitalize', 'off');
            area.setAttribute('aria-label', 'The join, a line a test');
            area.value = (opts.text && opts.text.length ? opts.text : ['']).join('\n');
            const main = el('div', 'dbmn-fx-main');
            main.append(hl, area);
            const fnBtn = el('button', 'dbmn-fx-fnbtn query-je-fn');
            fnBtn.type = 'button';
            fnBtn.setAttribute('aria-haspopup', 'true');
            const chev = el('span', 'dbmn-fx-chev');
            chev.dataset.icon = 'chevron-down';
            fnBtn.append('Functions', chev);
            bar.append(mark, main, fnBtn);
            const pop = el('div', 'query-je-pop');
            pop.hidden = true;
            box.append(bar, pop);
            // The text, coloured: a column, a function, text in quotes, a number, and / or and the signs. A column no
            // view has is underlined (one still being typed, the start of a name, is not)
            const known = opts.columns.map(c => c.at.toLowerCase());
            const PIECE = /(@"[^"\n]*"?|@[^\s"'|:()=!~<>,]*)|('(?:[^'\n]|'')*'?)|(\|\s*)([A-Za-z]+)?|(!==|==|!=|>=|<=|=|~|>|<)|(^|\n|[ \t])(and|or)(?=[ \t]|$)|(\b\d+(?:\.\d+)?\b)|(\bjoin(?=\s*:))/gi;
            const colour = () => {
                const t = area.value;
                const out = [];
                let at = 0;
                const add = (text, cls, bad) => { if (!text) return; if (!cls) { out.push(document.createTextNode(text)); return; } const s = el('span', `dbmn-fx-t-${cls}${bad ? ' is-bad' : ''}`, text); if (bad) s.title = 'No view has this column'; out.push(s); };
                let m;
                PIECE.lastIndex = 0;
                while ((m = PIECE.exec(t))) {
                    if (!m[0]) { PIECE.lastIndex += 1; continue; }
                    add(t.slice(at, m.index));
                    if (m[1]) { const c = m[1].toLowerCase(); add(m[1], 'column', c.length > 1 && !known.some(k => k.startsWith(c))); }
                    else if (m[2]) add(m[2], 'text');
                    else if (m[3]) { add(m[3], 'mark'); add(m[4], 'function'); }
                    else if (m[5]) add(m[5], 'test query-je-op');
                    else if (m[7]) { add(m[6]); add(m[7], 'test'); }
                    else if (m[8]) add(m[8], 'number');
                    else add(m[9], 'function');
                    at = m.index + m[0].length;
                }
                add(t.slice(at) + '\n');
                hl.replaceChildren(...out);
            };
            const msg = el('div', 'query-je-msg', opts.note || HINT);
            const put = (text, replace) => {
                const a = area.selectionStart - (replace || 0);
                area.value = area.value.slice(0, a) + text + area.value.slice(area.selectionEnd);
                area.selectionStart = area.selectionEnd = a + text.length;
                area.focus();
                changed();
            };
            let offers = [];
            let pick = 0;
            function suggest() {
                const upTo = area.value.slice(0, area.selectionStart);
                let m;
                let list = [];
                let typed = '';
                if ((m = /@"?[^\s"'|:()=!~<>]*$/.exec(upTo))) {
                    typed = m[0];
                    const want = typed.replace(/^@"?/, '').toLowerCase();
                    list = opts.columns.filter(c => c.label.toLowerCase().includes(want)).map(c => ({ text: c.at, says: c.sample, kind: 'column' }));
                } else if ((m = /\|\s*lookup:\s*(?:(\S+)\s+(?:(\S+)\s+)?)?([^\s|]*)$/i.exec(upTo))) {
                    // lookup: its table, then the column the value is in, then the column it becomes
                    typed = m[3];
                    const want = typed.toLowerCase();
                    const table = m[1] && (opts.lookups || []).find(t => t.name.toLowerCase() === m[1].toLowerCase());
                    list = !m[1] ? (opts.lookups || []).filter(t => t.name.toLowerCase().includes(want)).map(t => ({ text: `${t.name} `, says: `${t.count} rows: ${t.columns.map(c => c.name).join(', ')}`, kind: 'lookup table' }))
                        : table ? table.columns.filter(c => c.name.toLowerCase().includes(want) && c.name.toLowerCase() !== (m[2] || '').toLowerCase()).map(c => ({ text: `${c.name} `, says: m[2] ? 'the column it becomes' : 'the column the value is in', kind: 'column' })) : [];
                } else if ((m = /\|\s*([a-z]*)$/i.exec(upTo))) {
                    // a function by any word for it: its name, its plain name, then the other words people use ("vlookup", "right")
                    typed = m[1];
                    const q = typed.toLowerCase();
                    const rank = f => (f.name.startsWith(q) ? 1 : f.label.toLowerCase().split(' ').some(w => w.startsWith(q)) ? 2 : (f.words || []).some(w => w.startsWith(q)) ? 3 : 0);
                    list = functions.map(f => [rank(f), f]).filter(r => r[0]).sort((a, b) => a[0] - b[0]).map(([, f]) => ({ text: f.typed.replace(/<[^>]*>.*$/, ''), says: `${f.label}: ${f.description}`, kind: 'function', name: f.name }));
                } else if (upTo.includes('\n') && (m = /\n([a-z]*)$/i.exec(upTo)) && 'and'.startsWith(m[1].toLowerCase())) {
                    typed = m[1];
                    list = [{ text: 'and ', says: 'this line must hold too', kind: 'word' }];
                }
                // (what is already typed in full is not offered again: Enter is a new line then)
                if (list.length && list[0].text.trim() === typed.trim() && typed) list = [];
                offers = list.slice(0, 8).map(o => Object.assign({ typed: typed.length }, o));
                pick = 0;
                draw();
            }
            function draw() {
                pop.replaceChildren();
                pop.hidden = !offers.length;
                pop.style.top = `${12 + 22 * area.value.slice(0, area.selectionStart).split('\n').length}px`;
                offers.forEach((o, n) => {
                    const row = el('button', `query-je-offer${n === pick ? ' is-on' : ''}`);
                    row.type = 'button';
                    row.append(el('code', '', o.text.trim()), el('span', 'query-je-offer-says', o.says || ''), el('span', 'query-je-offer-kind', o.kind));
                    row.addEventListener('mousedown', e => { e.preventDefault(); take(n); });
                    pop.append(row);
                });
            }
            // (a pick that leaves more to say, lookup's table and columns, offers the next at once)
            const take = n => { const o = offers[n]; if (!o) return; offers = []; draw(); put(o.text, o.typed); };
            // Functions: the Functions window's own list (its looks: dbmn-formula.css): a search by any word, the
            // functions under their groups, one line each, the one under the pointer with its example
            const catPop = el('div', 'dbmn-fx-catpop query-je-cat');
            catPop.hidden = true;
            const catFind = el('input', 'dbmn-modal-input dbmn-fx-search');
            catFind.type = 'search';
            catFind.placeholder = 'Search: caps, lookup, decimal…';
            catFind.setAttribute('aria-label', 'Search the functions');
            const cat = el('div', 'dbmn-fx-cat');
            cat.setAttribute('role', 'list');
            catPop.append(catFind, cat);
            box.append(catPop);
            let catHi = '';
            const rankFn = (f, q) => (!q ? 1 : f.name.startsWith(q) ? 1 : f.label.toLowerCase().split(' ').some(w => w.startsWith(q)) ? 2 : f.label.toLowerCase().includes(q) || f.name.includes(q) ? 3 : (f.words || []).some(w => w.startsWith(q)) ? 4 : f.description.toLowerCase().includes(q) ? 5 : 0);
            const catFound = () => { const q = catFind.value.trim().toLowerCase(); return functions.map(f => [rankFn(f, q), f]).filter(r => r[0]).sort((a, b) => (q ? a[0] - b[0] : 0)).map(r => r[1]); };
            const addFn = f => { openCat(false); put(`${/[\s|]$/.test(area.value.slice(0, area.selectionStart)) || !area.value ? '' : ' '}| ${f.typed.replace(/<[^>]*>.*$/, '')}`); };
            function paintCat() {
                const found = catFound();
                if (!found.some(f => f.name === catHi)) catHi = found.length ? found[0].name : '';
                const kids = [];
                if (!found.length) kids.push(el('div', 'dbmn-fx-none', `No function matches "${catFind.value.trim()}". Try another word for it.`));
                const searched = !!catFind.value.trim();
                let group = '';
                found.forEach(f => {
                    // (searched: best first, no headings; not searched: under their groups, in the list's order)
                    if (!searched && f.group !== group) { group = f.group; kids.push(el('h3', '', group)); }
                    const b = el('button', `dbmn-fx-opt${catHi === f.name ? ' is-hi' : ''}`);
                    b.type = 'button';
                    b.tabIndex = -1;
                    b.dataset.fn = f.name;
                    b.setAttribute('role', 'listitem');
                    const n = el('span', 'dbmn-fx-opt-name', f.label);
                    n.append(el('code', 'dbmn-fx-typed', f.typed));
                    b.append(n, el('span', 'dbmn-fx-desc', f.description));
                    if (f.example) { const eg = el('span', 'dbmn-fx-eg'); eg.append(el('code', 'dbmn-fx-typed', f.example.formula), el('span', 'dbmn-fx-why', `${f.example.from} → ${f.example.to}`)); b.append(eg); }
                    b.addEventListener('mousedown', e => e.preventDefault());
                    b.addEventListener('click', () => addFn(f));
                    b.addEventListener('mousemove', () => { if (catHi !== f.name) { catHi = f.name; cat.querySelectorAll('.dbmn-fx-opt').forEach(o => o.classList.toggle('is-hi', o === b)); } });
                    kids.push(b);
                });
                cat.replaceChildren(...kids);
                const on = cat.querySelector('.is-hi');
                if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest' });
            }
            function openCat(on) {
                catPop.hidden = !on;
                fnBtn.classList.toggle('is-open', on);
                fnBtn.setAttribute('aria-expanded', String(on));
                if (!on) return;
                offers = []; draw();
                // (under the button, its right edge on the button's; as tall as the screen has room for)
                const r = fnBtn.getBoundingClientRect();
                catPop.style.top = `${r.bottom + 4}px`;
                catPop.style.right = `${Math.max(8, window.innerWidth - r.right)}px`;
                catPop.style.left = 'auto';
                catPop.style.maxHeight = `${Math.max(180, Math.min(420, window.innerHeight - r.bottom - 16))}px`;
                catFind.value = '';
                catHi = '';
                paintCat();
                catFind.focus();
            }
            fnBtn.addEventListener('click', () => openCat(catPop.hidden));
            catFind.addEventListener('input', paintCat);
            catFind.addEventListener('keydown', e => {
                const found = catFound();
                const at = found.findIndex(f => f.name === catHi);
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (found.length) { catHi = found[(at + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length].name; paintCat(); } }
                else if (e.key === 'Enter') { e.preventDefault(); if (found[at]) addFn(found[at]); }
                else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); openCat(false); area.focus(); }
            });
            catFind.addEventListener('blur', () => setTimeout(() => { if (!catPop.contains(document.activeElement)) openCat(false); }, 120));

            /* ── what it does to the rows ── */
            const search = el('div', 'query-je-search');
            const find = el('input', 'query-je-find');
            find.type = 'text';
            find.spellcheck = false;
            find.placeholder = 'Search rows: a word in any column of either view, or @ for a column';
            find.setAttribute('aria-label', 'Search the rows of both views');
            // @ offers the columns of both views, then the signs, as every table's search does (the shared engine's own list)
            const findPop = el('div', 'query-je-pop query-je-findpop');
            findPop.hidden = true;
            search.append(icon('search'), find, findPop);
            let findOffers = [];
            let findPick = 0;
            const findDraw = () => {
                findPop.replaceChildren();
                findPop.hidden = !findOffers.length;
                findOffers.forEach((o, n) => {
                    const row = el('button', `query-je-offer${n === findPick ? ' is-on' : ''}`);
                    row.type = 'button';
                    row.append(el('code', '', o.text), el('span', 'query-je-offer-says', o.label || ''));
                    row.addEventListener('mousedown', e => { e.preventDefault(); findTake(n); });
                    findPop.append(row);
                });
            };
            const findSuggest = () => {
                const upTo = find.value.slice(0, find.selectionStart);
                const all = window.SearchMatcher && window.SearchMatcher.columnSuggestions && /@[^\s]*$/.test(upTo) ? window.SearchMatcher.columnSuggestions(upTo, (last && last.searchColumns) || opts.columns.map(c => c.label)) : [];
                findOffers = all.slice(0, 8);
                findPick = 0;
                findDraw();
            };
            const findTake = n => {
                const o = findOffers[n];
                if (!o) return;
                const caret = find.selectionStart;
                find.value = find.value.slice(0, o.start) + o.text + find.value.slice(caret);
                find.selectionStart = find.selectionEnd = o.start + o.text.length;
                find.focus();
                find.dispatchEvent(new Event('input'));
            };
            find.addEventListener('keydown', e => {
                if (!findOffers.length) return;
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); findPick = (findPick + (e.key === 'ArrowDown' ? 1 : findOffers.length - 1)) % findOffers.length; findDraw(); }
                else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); findTake(findPick); }
                else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); findOffers = []; findDraw(); }
            });
            find.addEventListener('blur', () => setTimeout(() => { findOffers = []; findDraw(); }, 120));
            const table = el('div', 'query-je-table');
            const said = el('div', 'query-je-said');
            const del = el('button', 'query-je-del', 'Delete join');
            const cancel = el('button', 'btn btn-secondary', 'Cancel');
            const ok = el('button', 'btn btn-primary', 'Apply');
            del.type = cancel.type = ok.type = 'button';
            const foot = el('div', 'query-je-foot');
            foot.append(del, said, cancel, ok);

            // (a line that is only its word, just started, isn't one yet)
            const lines = () => area.value.split('\n').map(l => l.trim()).filter(l => l && !/^(and|or)$/i.test(l));
            // (the same words for every kind: a compare's key is joined on like any other, it is the columns and the results
            // that are compared, later: James, 2026-12-17, "The key isn't compared")
            const NAMES = () => ({ joined: 'Joined', out: 'Left out', none: 'No match' });

            /** The table and the footer, from the last sample that read, for the kind picked. */
            function paint() {
                kinds.querySelectorAll('.query-je-kind').forEach(b => {
                    b.classList.toggle('is-on', b.dataset.kind === kind);
                    b.setAttribute('aria-checked', String(b.dataset.kind === kind));
                    if (b.dataset.kind === 'compare') {
                        const no = kind !== 'compare' && (written || !opts.canCompare);
                        b.disabled = no;
                        b.title = no ? (written ? 'Compare matches on keys only: this join has a formula, a condition or an "or"' : opts.noCompare || '') : '';
                    }
                });
                if (!last) return;
                const p = last;
                const keepsLeft = kind === 'left' || kind === 'outer' || kind === 'compare';
                const names = NAMES();
                const t = el('table', 'query-je-tab');
                const head = el('tr');
                p.heads.forEach(h => {
                    if (h.word) head.append(el('th', 'query-je-word', h.word));
                    head.append(el('th', '', h.left), el('th', 'query-je-mid', ''), el('th', '', h.right));
                });
                const status = el('th', 'query-je-res');
                const sb = el('button', `query-je-status${hide.size ? ' is-filtered' : ''}`);
                sb.type = 'button';
                sb.append(el('span', '', hide.size ? 'Status (filtered)' : 'Status'), icon('chevron-down'));
                sb.title = 'Filter by status';
                const tally = { joined: 0, out: 0, none: 0 };
                p.rows.forEach(r => { tally[r.status] += 1; });
                sb.addEventListener('click', e => window.DbmnContextMenu && window.DbmnContextMenu.show(e, ['joined', 'out', 'none'].map(id => ({ id, label: names[id], detail: String(tally[id]), checked: !hide.has(id) })).concat([{ id: 'all', label: 'Show every status' }]), id => {
                    if (!id) return;
                    if (id === 'all') hide.clear(); else if (hide.has(id)) hide.delete(id); else hide.add(id);
                    paint();
                }));
                status.append(sb);
                head.append(status);
                t.append(head);
                const mark = (h, pass) => (h.op.includes('~') ? (pass ? '~' : '≁') : pass ? '=' : '≠');
                p.rows.forEach(r => {
                    if (hide.has(r.status)) return;
                    const tr = el('tr', `is-${r.status}${r.first ? ' is-first' : ''}`);
                    r.cells.forEach((c, i) => {
                        const h = p.heads[i];
                        if (h.word) tr.append(el('td', 'query-je-word', ''));
                        const mid = el('td', 'query-je-mid');
                        if (c.pass !== null) mid.append(el('span', `query-je-mark ${c.pass ? 'is-yes' : 'is-no'}`, mark(h, c.pass)));
                        // (a space at either end of a value is shown: it is why a key doesn't match)
                        const shown = v => (v === null ? '' : v.replace(/^ +| +$/g, s => '·'.repeat(s.length)));
                        tr.append(el('td', '', shown(c.left)), mid, el('td', c.right === null && c.pass === false ? 'query-je-norow' : '', c.right === null ? (c.pass === false ? `no row of ${p.joiningName}` : '') : shown(c.right)));
                    });
                    const res = el('td', 'query-je-res');
                    const pill = (cls, text) => el('span', `query-je-pill ${cls}`, text);
                    if (r.status === 'joined') res.append(pill('is-in', names.joined));
                    else if (r.status === 'out') res.append(pill('is-out', names.out), el('span', 'query-je-why', `line ${r.fails.join(', ')} fails`));
                    else res.append(pill('is-none', names.none), el('span', 'query-je-why', keepsLeft ? `kept, ${p.joiningName} blank` : 'dropped'));
                    // (searched, and found in a column the join doesn't show: said, so the row is not a puzzle)
                    if (r.found && !r.cells.some(c => [c.left, c.right].some(v => v !== null && v.toLowerCase().includes(find.value.trim().toLowerCase())))) {
                        res.append(el('span', 'query-je-found', `${r.found.of === 'left' ? p.baseName : p.joiningName}.${r.found.column}: ${r.found.value}`));
                    }
                    tr.append(res);
                    t.append(tr);
                    if (r.more) {
                        const more = el('tr', 'is-more');
                        const td = el('td', '', `… and ${r.more.joined + r.more.out} more of ${p.joiningName} for this row: ${r.more.joined} joined, ${r.more.out} left out`);
                        td.colSpan = 99;
                        more.append(td);
                        t.append(more);
                    }
                });
                if (t.rows.length === 1) {
                    const none = el('tr', 'is-more');
                    const td = el('td', '', find.value.trim() ? 'No sample rows match the search' : 'No rows with the statuses shown');
                    td.colSpan = 99;
                    none.append(td);
                    t.append(none);
                }
                table.replaceChildren(t);
                const c = p.counts;
                const blankLeft = keepsLeft ? c.none : 0;
                const sample = p.read.base < p.read.baseOf || p.read.joining < p.read.joiningOf;
                const looked = find.value.trim() && sample ? ` · searched the first ${p.read.base.toLocaleString()} of ${p.read.baseOf.toLocaleString()} rows` : '';
                said.textContent = `${c.tried} of ${p.baseName}: ${c.joined + blankLeft} ${c.joined + blankLeft === 1 ? 'row' : 'rows'} out · ${c.joined} joined${blankLeft ? ` · ${blankLeft} with ${p.joiningName} blank` : ''}${c.joined > c.matched ? ' · rows repeat' : ''}${looked || (sample ? ' (sample)' : '')}`;
                if (window.Icons) window.Icons.injectIcons(win);
            }

            /** Ask the host for the sample of what is written now. */
            function ask(first) {
                clearTimeout(later);
                seq += 1;
                const mine = seq;
                opts.ask({ lines: lines(), find: find.value.trim(), functions: !!first }).then(answer => {
                    // (nothing written yet: nothing is wrong, there is just nothing to show)
                    if (!lines().length) answer = Object.assign({}, answer, { error: opts.note || HINT, line: -1, quiet: true });
                    if (mine !== seq || !veil.isConnected) return;
                    if (answer.functions) functions = answer.functions;
                    if (answer.error) {
                        msg.textContent = answer.line >= 0 ? `Line ${answer.line + 1}: ${answer.error}` : answer.error;
                        msg.classList.toggle('is-bad', !answer.quiet);
                        table.classList.add('is-stale');
                        ok.disabled = true;
                        return;
                    }
                    last = answer.preview;
                    written = !!answer.written;
                    msg.textContent = opts.note || HINT;
                    msg.classList.remove('is-bad');
                    table.classList.remove('is-stale');
                    ok.disabled = false;
                    paint();
                });
            }
            const changed = () => { disarm(); colour(); suggest(); table.classList.add('is-stale'); clearTimeout(later); later = setTimeout(ask, 300); };
            area.addEventListener('input', changed);
            area.addEventListener('click', suggest);
            area.addEventListener('blur', () => setTimeout(() => { offers = []; draw(); }, 120));
            find.addEventListener('input', () => { findSuggest(); table.classList.add('is-stale'); clearTimeout(later); later = setTimeout(ask, 300); });

            /* ── leaving ── */
            const first = area.value;
            const dirty = () => area.value !== first || kind !== opts.kind;
            let armed = false;
            const disarm = () => { armed = false; cancel.textContent = 'Cancel'; cancel.classList.remove('is-armed'); };
            const onKey = e => { if (e.key === 'Escape' && e.target !== area) { e.preventDefault(); leave(); } if (e.key === 'Tab') trap(e); };
            const done = result => {
                clearTimeout(later);
                seq += 1;
                document.removeEventListener('keydown', onKey, true);
                veil.remove();
                if (opts.closed) opts.closed();
                resolve(result);
            };
            const leave = () => {
                if (!dirty() || armed) { done(null); return; }
                armed = true;
                cancel.textContent = 'Discard changes';
                cancel.classList.add('is-armed');
                cancel.focus();
            };
            const trap = e => {
                const stops = Array.from(win.querySelectorAll('button:not([disabled]), textarea, input')).filter(n => n.offsetParent);
                if (!stops.length) return;
                const at = stops.indexOf(document.activeElement);
                if (e.shiftKey && at <= 0) { e.preventDefault(); stops[stops.length - 1].focus(); }
                else if (!e.shiftKey && at === stops.length - 1) { e.preventDefault(); stops[0].focus(); }
            };
            area.addEventListener('keydown', e => {
                if (offers.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); pick = (pick + (e.key === 'ArrowDown' ? 1 : offers.length - 1)) % offers.length; draw(); return; }
                if (offers.length && (e.key === 'Enter' || e.key === 'Tab')) { e.preventDefault(); e.stopPropagation(); take(pick); return; }
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (!ok.disabled) ok.click(); return; }
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (offers.length) { offers = []; draw(); } else leave(); }
            });
            cancel.addEventListener('click', leave);
            veil.addEventListener('mousedown', e => { if (e.target === veil && !dirty()) done(null); });
            document.addEventListener('keydown', onKey, true);
            ok.addEventListener('click', () => done({ kind, lines: lines() }));
            del.addEventListener('click', () => {
                if (!del.classList.contains('is-armed')) { del.classList.add('is-armed'); del.textContent = 'Delete join?'; return; }
                done({ delete: true });
            });

            win.append(kinds, box, msg, search, table, foot);
            veil.append(win);
            document.body.append(veil);
            if (window.Icons) window.Icons.injectIcons(win);
            colour();
            paint();
            ask(true);
            area.focus();
            area.selectionStart = area.selectionEnd = area.value.length;
        });
    }

    window.QueryJoinEdit = { open };
})();
