// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A business object's screen in VS Code (dobermann#74): a Hub tab running the shared ObjectController
 * (src/screens/object).
 */
import * as vscode from 'vscode';
import { WebviewBase } from '../shared/webview-base';
import { WebviewMessage } from '../shared/types';
import { ObjectController, type ObjectMessage, type ObjectPorts } from '../../screens/object/object.controller';
import { buildObjectPage } from '../../screens/object/object-page';

export interface ObjectWebviewConfig {
    id: string;
    name: string;
    ports: Omit<ObjectPorts, 'toast'>;
}

export class ObjectWebview extends WebviewBase {
    private readonly controller: ObjectController;

    constructor(context: vscode.ExtensionContext, private readonly config: ObjectWebviewConfig) {
        super(context);
        this.controller = new ObjectController(this.session, {
            ...config.ports,
            toast: {
                info: m => this.toast?.info(m),
                warn: m => this.toast?.warn(m),
                error: m => this.toast?.error(m)
            }
        }, { id: config.id });
    }

    /** Renamed from the Hub's list while open. */
    rename(name: string): Promise<void> {
        return this.controller.handleMessage({ type: 'object.rename', name });
    }

    getWebviewType(): string {
        return 'object';
    }

    protected getWebviewTitle(): string {
        return this.config.name || 'Object';
    }

    protected getViewColumn(): vscode.ViewColumn {
        return vscode.ViewColumn.Two;
    }

    async getHtmlContent(): Promise<string> {
        return buildObjectPage(rel => this.getWebviewUri(rel).toString(), { name: this.config.name });
    }

    async handleMessage(message: WebviewMessage): Promise<void> {
        await this.controller.handleMessage(message as unknown as ObjectMessage);
    }

    dispose(): void {
        this.controller.dispose();
        super.dispose();
    }
}
