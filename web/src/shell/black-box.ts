// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The web app's black box (src/services/diagnostics/black-box.ts): its notes in this browser's storage, its
 * lines in the app's log. The screens' host runs in a worker beside the page: work that takes long there leaves the
 * screens waiting for their answers, and work on the page's own thread freezes it. Either is the app not responding;
 * this is how it says, after the fact, what it was doing.
 */
import { page } from './page';
import { BlackBox, type BlackBoxStore } from '../../../src/services/diagnostics/black-box';
import { appLog } from './app-log';

/**
 * How often the page is heard from. A stall is timed from the last beat before it, so it is said short by up to one
 * beat: at a second, a 3.5 s stall was said as anything from 2.5 to 3.5 s, by where it fell between beats (the tester's
 * round, 2026-12-01: the black-box spec passed or failed by when the page started). A quarter second times it to
 * within that; the note in storage is still kept once a second (BlackBox.beat).
 */
const BEAT_MS = 250;

/** The browser's storage, or nothing when it is refused (a private window): the box then keeps no notes. */
function browserStore(): BlackBoxStore {
    const none: BlackBoxStore = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined, keys: () => [] };
    try {
        const store = localStorage;
        store.getItem('dbmn.blackbox.');
        return {
            getItem: key => store.getItem(key),
            setItem: (key, value) => store.setItem(key, value),
            removeItem: key => store.removeItem(key),
            keys: () => Array.from({ length: store.length }, (_, i) => store.key(i) ?? '')
        };
    } catch {
        return none;
    }
}

export const blackBox = new BlackBox({
    store: browserStore(),
    log: (level, message) => { appLog.write({ level, source: 'app', message }); }
});

/** Once the log is kept: say what an earlier page left unfinished, and listen for this one stopping. */
export function startBlackBox(): void {
    blackBox.recover();
    // The beat is the page's (main.ts), heard here: late when the page's thread was held (it could not draw or take a
    // click), and late when this host was busy (it could not answer one). Either way the app did not respond.
    page.on('beat', () => blackBox.beat(BEAT_MS, page.visible()));
    page.on('visible', () => blackBox.awake());
    // (the browser waking a tab it had put to sleep)
    page.on('resume', () => blackBox.awake());
    page.on('pagehide', () => blackBox.closing());
    // (the page may be gone before that is heard: it removes the note itself as it closes)
    page.removeAtClose(blackBox.noteKey);
    // A page shown again from the browser's back/forward store carries on: its note is kept again at the next beat
}

/** A message handled with its note kept: `await noted('Hub', message, () => hub.handle(message))`. */
export async function noted<T>(where: string, message: Record<string, unknown>, work: () => Promise<T>): Promise<T> {
    const done = blackBox.handling(where, message);
    try { return await work(); } finally { done(); }
}
