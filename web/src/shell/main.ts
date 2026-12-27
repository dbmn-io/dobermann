// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The web app's page. The Hub page and its tabs are the extension's own screens (src/webviews);
 * the host that answers them (host.ts: the catalogue, the engines, the run history, every
 * screen's controller) runs in a worker (host-worker.ts, Dobermann issue 47), so the page only
 * draws. This is what stays here:
 *   - the sign-in check, before anything starts
 *   - the theme (#373), which is the page's own
 *   - passing the screens' messages to the host and the host's to the screens
 *   - what only a page can do, when the host asks (PAGE_CALLS; the host's side is page.ts)
 *
 * The page's first script (vite.config.ts) installs `acquireVsCodeApi` and queues what the
 * screens post until this is listening.
 */
// First, before any other module is evaluated: the page's backend (#377)
import '../backend';
import { chooseSystemTheme, chooseTheme, currentThemeMenu, endThemeHint, onThemeChanged, startTheme, themeHintDue } from './theme';
import { signInLinkProblem, supabase, takeHandedOverSignIn, takeSignInLink } from '../supabase';
import { desktopBridge } from './desktop';
import type { Message, PageEvent, PageStart, ToHost, ToPage } from './page';

interface ShellWindow extends Window {
    /** Filled by the page's first script: what the screens posted before we were ready. */
    __dbmnHostQueue: Message[];
    __dbmnShell?: { receive(message: Message): void };
    /** Set by dbmn-modal.js once the page answers modal requests. */
    __dbmnModalBridgeAttached?: boolean;
    /** Dev only: set by an e2e test before the page loads. */
    __DBMN_BACKEND__?: unknown;
    __DBMN_E2E_PUBLIC_SITE__?: boolean;
    __dbmnTestWorkspaceFolder?: Promise<FileSystemDirectoryHandle>;
    HubTabs?: { getState(): { tabs: Array<{ dirty?: boolean }> } };
}

const shell = window as unknown as ShellWindow;
const DEV = (import.meta as { env?: { DEV?: boolean } }).env?.DEV === true;

// #373: the page in its theme before anything else paints
startTheme();

async function start(): Promise<void> {
    const client = supabase();
    // A sign-in handed over by dbmn.io after a VS Code sign-in, out of the address bar either way
    await takeHandedOverSignIn(client);
    const session = (await client.auth.getSession()).data.session;
    // #376: an email link's code is spent (or refused) by now; out of the address bar either way
    const link = takeSignInLink();
    if (!session) {
        const problem = link.failed ? 'expired' : link.fromLink ? await signInLinkProblem() : undefined;
        location.replace(problem ? `/signin.html?link=${problem}` : '/signin.html');
        return;
    }

    const worker = new Worker(new URL('./host-worker.ts', import.meta.url), { type: 'module', name: 'dbmn-host' });
    const send = (message: ToHost) => worker.postMessage(message);
    const event = (name: PageEvent, data?: unknown) => send({ k: 'event', name, data });
    const toScreens = (message: Message) => window.postMessage(message, location.origin);

    // Closing or reloading this page stops a running batch and drops every unsaved tab (an edited
    // endpoint or environment, Run Batch data not yet run), so the browser asks first. Ctrl+W is
    // the browser's own shortcut, so this is the only guard it gets.
    // (beforeunload can't wait, so the host keeps the running count up to date here.)
    let batchesRunning = 0;
    let restarting = false;
    window.addEventListener('beforeunload', leaving => {
        if (restarting || (batchesRunning === 0 && !(shell.HubTabs?.getState().tabs ?? []).some(tab => tab.dirty))) return;
        leaving.preventDefault();
        leaving.returnValue = '';
    });

    // #373: Settings › Appearance › Theme is this page's (VS Code themes itself): the options, and the pick
    const offerThemes = () => toScreens({ type: 'themeOptions', ...currentThemeMenu(), hint: themeHintDue() });
    onThemeChanged(offerThemes);

    const desktop = desktopBridge();
    /** What the host asks of the page (page.ts `call`): each answers with its value. */
    const PAGE_CALLS: Record<string, (...args: never[]) => unknown> = {
        // (`noopener` gives the page no window back even when one opened: nothing to tell by)
        open: (url: string, target: string, features: string) => Boolean(window.open(url, target, features)) || /noopener/.test(features),
        clipboardRead: () => navigator.clipboard.readText(),
        clipboardWrite: (text: string) => navigator.clipboard.writeText(text),
        download: (name: string, bytes: Uint8Array) => {
            const url = URL.createObjectURL(new Blob([bytes as BlobPart]));
            const anchor = Object.assign(document.createElement('a'), { href: url, download: name });
            document.body.appendChild(anchor);
            anchor.click();
            anchor.remove();
            setTimeout(() => URL.revokeObjectURL(url), 10_000);
            return name;
        },
        modalsListening: async (withinMs?: number) => {
            const deadline = withinMs === undefined ? Infinity : Date.now() + withinMs;
            while (!shell.__dbmnModalBridgeAttached && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
            return !!shell.__dbmnModalBridgeAttached;
        },
        canPickFolder: () => typeof window.showDirectoryPicker === 'function',
        memory: () => {
            const m = (performance as unknown as { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
            return m ? { used: m.usedJSHeapSize, limit: m.jsHeapSizeLimit } : undefined;
        },
        pickFolder: () => window.showDirectoryPicker!({ id: 'dbmn-workspace', mode: 'readwrite' }).catch(() => undefined),   // undefined: cancelled
        // (`denied` when the site's File editing permission is blocked: the browser then refuses without asking)
        askFolderPermission: (handle: FileSystemDirectoryHandle) => handle.requestPermission({ mode: 'readwrite' }).catch(() => 'denied' as const),
        // Dev server only (never a production build): the folder an e2e test hands over (workspace-folder.ts)
        testWorkspaceFolder: () => (DEV ? shell.__dbmnTestWorkspaceFolder : undefined),
        desktop: (method: string, ...args: unknown[]) => (desktop as unknown as Record<string, (...a: unknown[]) => unknown>)[method](...args)
    };
    /** Keys the host wants gone from localStorage when the page closes (page.removeAtClose): removed here, as it closes. */
    const removedAtClose = new Set<string>();
    let closing = false;
    /** What the host tells the page (page.ts `tell`): nothing to answer. */
    const PAGE_TELLS: Record<string, (...args: never[]) => void> = {
        go: (url: string) => location.replace(url),
        reload: (forRestart: boolean) => { restarting = forRestart; location.reload(); },
        title: (text: string) => { document.title = text; },
        // The Hub's page is wired and has its state: what tests (and anything else) wait for
        ready: () => { offerThemes(); document.body.dataset.dbmnHost = 'ready'; },
        startFailed: (message: string) => showStartFailed(message),
        running: (count: number) => { batchesRunning = count; },
        store: (key: string, value: string | null) => {
            if (closing && removedAtClose.has(key)) return;
            try {
                if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
            } catch {
                // Storage blocked or full: this device's state just isn't remembered
            }
        },
        removeAtClose: (key: string) => { removedAtClose.add(key); },
        desktop: (method: string, ...args: unknown[]) => { (desktop as unknown as Record<string, (...a: unknown[]) => unknown>)[method](...args); }
    };

    worker.addEventListener('message', ({ data }: MessageEvent<ToPage>) => {
        if (data.k === 'screen') {
            toScreens(data.message);
        } else if (data.k === 'tell') {
            (PAGE_TELLS[data.name] as (...args: unknown[]) => void)?.(...data.args);
        } else if (data.k === 'call') {
            void (async () => (PAGE_CALLS[data.name] as (...args: unknown[]) => unknown)(...data.args))().then(
                value => send({ k: 'answer', id: data.id, value }),
                error => send({ k: 'answer', id: data.id, error: error instanceof Error ? error.message : String(error) })
            );
        }
    });
    // The worker itself failed (its script didn't load, or something threw outside any handler)
    worker.addEventListener('error', failure => {
        console.error('[dbmn] the host stopped:', failure.message);
        if (document.body.dataset.dbmnHost !== 'ready') showStartFailed(failure.message || 'Its host did not load.');
    });

    const storage: Record<string, string> = {};
    try {
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i)!;
            storage[key] = localStorage.getItem(key) ?? '';
        }
    } catch {
        // Storage blocked (a private window): the host starts with none
    }
    const begin: PageStart = {
        storage,
        visible: document.visibilityState === 'visible',
        backend: DEV ? shell.__DBMN_BACKEND__ : undefined,
        desktop: desktop ? { v: desktop.v, backend: desktop.backend } : undefined,
        flags: DEV ? { __DBMN_E2E_PUBLIC_SITE__: shell.__DBMN_E2E_PUBLIC_SITE__ } : {}
    };
    send({ k: 'start', start: begin });

    document.addEventListener('visibilitychange', () => event(document.visibilityState === 'visible' ? 'visible' : 'hidden'));
    // (the browser waking a tab it had put to sleep)
    document.addEventListener('resume', () => event('resume'));
    window.addEventListener('pagehide', () => {
        closing = true;
        for (const key of removedAtClose) { try { localStorage.removeItem(key); } catch { /* storage blocked */ } }
        event('pagehide');
    });
    // (shown again from the browser's back/forward store: it carries on)
    window.addEventListener('pageshow', () => { closing = false; });
    // The page's beat, for the host's black box (black-box.ts): four a second, as its timer was
    setInterval(() => event('beat'), 250);
    window.addEventListener('focus', () => event('focus'));
    // Another tab of this app changed what this browser keeps: the host's copy follows
    window.addEventListener('storage', change => {
        if (change.storageArea === localStorage && change.key !== null) event('storage', { key: change.key, value: change.newValue });
    });
    // An OAuth provider comes back to /oauth-callback.html, which tells its opener (oauth.ts)
    window.addEventListener('message', message => {
        if (message.origin === location.origin && (message.data as { type?: string } | null)?.type === 'dbmn-oauth-callback') event('message', message.data);
    });

    // As a webview's host gets them: each of the screens' messages as it arrives
    const fromScreens = (message: Message) => {
        if (message.type === 'setTheme') {
            chooseTheme(String(message.id ?? ''));
        } else if (message.type === 'themeHintDone') {
            endThemeHint();
        } else if (message.type === 'setSystemTheme') {
            if (message.mode === 'light' || message.mode === 'dark') chooseSystemTheme(message.mode, String(message.id ?? ''));
        } else {
            send({ k: 'screen', message });
        }
    };
    shell.__dbmnShell = { receive: fromScreens };
    shell.__dbmnHostQueue.splice(0).forEach(fromScreens);
}

/** The app can't start and no modal can say so: the words in the page instead. */
function showStartFailed(message: string): void {
    if (document.querySelector('.dbmn-web-start-error')) return;
    document.body.insertAdjacentHTML('afterbegin', `<p class="dbmn-web-start-error">DBMN couldn't start. ${message.replace(/</g, '&lt;')}</p>`);
}

start().catch(error => showStartFailed(error instanceof Error ? error.message : String(error)));
