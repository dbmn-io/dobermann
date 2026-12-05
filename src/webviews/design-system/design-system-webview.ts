// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The design system's page in VS Code: a Hub tab showing the shared components
 * (src/screens/design-system/design-system-page.ts). A development build's reference; the
 * page runs nothing but the formula builder's demo, answered by designSystemMessage.
 */
import * as vscode from 'vscode';
import { WebviewBase } from '../shared/webview-base';
import { WebviewMessage } from '../shared/types';
import { buildDesignSystemPage } from '../../screens/design-system/design-system-page';
import { designSystemMessage } from '../../screens/design-system/design-system-screen';

export class DesignSystemWebview extends WebviewBase {
    getWebviewType(): string {
        return 'designSystem';
    }

    protected getWebviewTitle(): string {
        return 'Design system';
    }

    protected getViewColumn(): vscode.ViewColumn {
        return vscode.ViewColumn.Two;
    }

    async getHtmlContent(): Promise<string> {
        return buildDesignSystemPage(rel => this.getWebviewUri(rel).toString());
    }

    async handleMessage(message: WebviewMessage): Promise<void> {
        // (the page holds no data: only the formula builder's demo asks, answered on its made-up rows)
        await designSystemMessage(message as unknown as Record<string, unknown>, m => { void this.panel?.webview.postMessage(m); });
    }
}
