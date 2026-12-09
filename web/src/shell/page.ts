// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The page, as the host sees it from its worker (host-worker.ts). The host runs off the page's
 * thread, as VS Code's extension host runs apart from its webviews, so a running batch, the run
 * history's saves and the file layer never hold up drawing. What only a page can do (open a
 * window, the clipboard, a download, the folder dialog, reload) is asked of it here by message;
 * main.ts answers (PAGE_CALLS there).
 *
 * `localStorage` is the page's too: the worker gets a copy when it starts (startPage), reads from
 * that, and sends each change back. Another tab's changes arrive as the page hears them.
 */
export type Message = Record<string, unknown>;

/** What the page hands the worker before the host starts. */
export interface PageStart {
    storage: Record<string, string>;
    visible: boolean;
    /** The dev server's backend (window.__DBMN_BACKEND__); none in a built site. */
    backend?: unknown;
    /** The desktop app's bridge: its version and backend; its calls go through `desktop`. */
    desktop?: { v: number; backend?: unknown };
    /** Dev only: what an e2e test set on the page before it loaded (window.__DBMN_E2E_PUBLIC_SITE__ …). */
    flags: Record<string, unknown>;
}

/** Page → worker. */
export type ToHost =
    | { k: 'start'; start: PageStart }
    | { k: 'screen'; message: Message }
    | { k: 'answer'; id: number; value?: unknown; error?: string }
    | { k: 'event'; name: PageEvent; data?: unknown };
/** Worker → page. */
export type ToPage =
    | { k: 'screen'; message: Message }
    | { k: 'call'; id: number; name: string; args: unknown[] }
    | { k: 'tell'; name: string; args: unknown[] };

export type PageEvent = 'visible' | 'hidden' | 'pagehide' | 'focus' | 'resume' | 'storage' | 'message' | 'beat';

interface WorkerScope {
    postMessage(message: ToPage, transfer?: Transferable[]): void;
    addEventListener(type: 'message', listener: (event: { data: ToHost }) => void): void;
}
const scope = self as unknown as WorkerScope;

let nextCall = 1;
const waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
const listeners = new Map<PageEvent, Set<(data: unknown) => void>>();
let visible = true;
let flags: Record<string, unknown> = {};
const stored = new Map<string, string>();

/** What the screens posted before the host was ready, and where they go once it is (as the page's first script keeps them). */
export const screens: { queue: Message[]; receive?: (message: Message) => void } = { queue: [] };

function call<T>(name: string, ...args: unknown[]): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const id = nextCall++;
        waiting.set(id, { resolve: resolve as (value: unknown) => void, reject });
        scope.postMessage({ k: 'call', id, name, args });
    });
}
const tell = (name: string, ...args: unknown[]) => scope.postMessage({ k: 'tell', name, args });

export const page = {
    /** A message to the Hub's page (and through it, a tab's frame): what `window.postMessage` was. */
    post: (message: Message) => scope.postMessage({ k: 'screen', message }),
    /** `window.open`: false when the browser blocked it. */
    open: (url: string, target = '_blank', features = 'noopener') => call<boolean>('open', url, target, features),
    /** `location.replace`. */
    go: (url: string) => tell('go', url),
    /** `location.reload`; `restarting`: a running batch does not make the browser ask first. */
    reload: (restarting = false) => tell('reload', restarting),
    title: (text: string) => tell('title', text),
    /** The host is wired and the Hub has its state (what tests wait for; the page offers its themes). */
    ready: () => tell('ready'),
    /** The app couldn't start and the Hub's page can't show a modal: the words in the page instead. */
    startFailed: (message: string) => tell('startFailed', message),
    /** How many batches are running: the page asks before it closes while any is (it can't wait to ask us). */
    running: (count: number) => tell('running', count),
    clipboard: {
        readText: () => call<string>('clipboardRead'),
        writeText: (text: string) => call<void>('clipboardWrite', text)
    },
    /** Save bytes as a download; the browser decides where. */
    download: (name: string, bytes: Uint8Array) => call<string>('download', name, bytes),
    /** Resolves once the Hub's page answers modal requests (dbmn-modal.js attaches after load); false after `withinMs`. */
    modalsListening: (withinMs?: number) => call<boolean>('modalsListening', withinMs),
    /** The browser's folder dialog (it needs the user's click, which only the page has). */
    pickFolder: () => call<FileSystemDirectoryHandle | undefined>('pickFolder'),
    canPickFolder: () => call<boolean>('canPickFolder'),
    /** The page's JavaScript heap (Chrome's performance.memory; the page and its tabs, never this worker): bytes. */
    memory: () => call<{ used: number; limit: number } | undefined>('memory'),
    /** Ask the browser for a folder's permission again (needs the user's click too). */
    askFolderPermission: (handle: FileSystemDirectoryHandle) => call<PermissionState>('askFolderPermission', handle),
    /** Dev only: the folder an e2e test gave the page (window.__dbmnTestWorkspaceFolder). */
    testWorkspaceFolder: () => call<FileSystemDirectoryHandle | undefined>('testWorkspaceFolder'),
    /** The desktop app's main process, through the page's bridge. */
    desktop: <T>(method: string, ...args: unknown[]) => call<T>('desktop', method, ...args),
    visible: () => visible,
    flag: (name: string) => flags[name],
    /** This key of localStorage goes when the page closes, and is not written after: the page does it itself, at once (a message from here would come too late). */
    removeAtClose: (key: string) => tell('removeAtClose', key),
    on(event: PageEvent, listener: (data: unknown) => void): void {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(listener);
    }
};

/** The page's localStorage, from the copy the worker was started with: reads at once, writes sent on. */
const storage: Storage = {
    get length() { return stored.size; },
    key: index => [...stored.keys()][index] ?? null,
    getItem: key => stored.get(key) ?? null,
    setItem: (key, value) => { stored.set(key, String(value)); tell('store', key, String(value)); },
    removeItem: key => { if (stored.delete(key)) tell('store', key, null); },
    clear: () => { for (const key of [...stored.keys()]) storage.removeItem(key); }
};

/**
 * Listen to the page; resolves with what it started us with. Before the host's modules load: they
 * read `window`, `localStorage` and the backend as they are evaluated.
 */
export function startPage(): Promise<PageStart> {
    return new Promise(resolve => {
        scope.addEventListener('message', ({ data }) => {
            if (data.k === 'start') {
                for (const [key, value] of Object.entries(data.start.storage)) stored.set(key, value);
                visible = data.start.visible;
                flags = data.start.flags;
                const global = globalThis as Record<string, unknown>;
                global.window ??= globalThis;
                global.localStorage = storage;
                // (dev server only: a built site has no hand-over, and its bundle must not read one)
                if (import.meta.env.DEV && data.start.backend) global.__DBMN_BACKEND__ = data.start.backend;
                if (data.start.desktop) global.dbmnDesktop = desktopProxy(data.start.desktop);
                resolve(data.start);
            } else if (data.k === 'screen') {
                if (screens.receive) screens.receive(data.message);
                else screens.queue.push(data.message);
            } else if (data.k === 'answer') {
                const call = waiting.get(data.id);
                waiting.delete(data.id);
                if (data.error !== undefined) call?.reject(new Error(data.error));
                else call?.resolve(data.value);
            } else if (data.k === 'event') {
                if (data.name === 'visible') visible = true;
                if (data.name === 'hidden') visible = false;
                if (data.name === 'storage') {
                    const { key, value } = data.data as { key: string; value: string | null };
                    if (value === null) stored.delete(key); else stored.set(key, value);
                }
                for (const listener of listeners.get(data.name) ?? []) listener(data.data);
            }
        });
    });
}

/** The desktop bridge as the host calls it: every call asked of the page, which has the real one. (Its theme listeners are the page's own.) */
function desktopProxy(about: { v: number; backend?: unknown }): unknown {
    return new Proxy(about as Record<string, unknown>, {
        get: (target, name) => (typeof name !== 'string' || name in target || name === 'then'
            ? target[name as string]
            : (...args: unknown[]) => (name === 'cancelFetch' ? tell('desktop', name, ...args) : call('desktop', name, ...args)))
    });
}
