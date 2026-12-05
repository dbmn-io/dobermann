// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The web and desktop app's window title: the active environment, so a tab says where its
 * requests go. The tab's icon already says which app it is, so the name is only there when no
 * environment is active. A local or test stack is marked, so a test bed's tab is told from the
 * real one's.
 */
export const APP_TITLE = 'DBMN';

export function windowTitle(environmentName: string | undefined, backendProfile: string): string {
    const name = environmentName?.trim() || APP_TITLE;
    return backendProfile === 'production' ? name : `${name} (${backendProfile})`;
}
