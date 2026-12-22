// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The web app's host in a worker of its own (Dobermann issue 47): the catalogue, the batch
 * engine, the run history, the file layer and every screen's controller. The page (main.ts) only
 * draws, relays the screens' messages and does what only a page can (page.ts).
 *
 * The page's start comes first: the host's modules read the backend and `localStorage` as they load.
 */
import { startPage } from './page';

void startPage().then(async () => {
    const { start, startFailed } = await import('./host');
    start().catch(error => startFailed(error));
});
