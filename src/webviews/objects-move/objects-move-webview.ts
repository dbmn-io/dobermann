// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Objectify in VS Code (dobermann#74): a Hub tab running the shared ObjectsMoveController
 * (src/screens/objects-move).
 */
import * as vscode from 'vscode';
import { WebviewBase } from '../shared/webview-base';
import { WebviewMessage } from '../shared/types';
import { ObjectsMoveController, type ObjectsMoveMessage, type ObjectsMovePorts } from '../../screens/objects-move/objects-move.controller';
import { buildObjectsMovePage } from '../../screens/objects-move/objects-move-page';

export class ObjectsMoveWebview extends WebviewBase {
    private readonly controller: ObjectsMoveController;

    constructor(context: vscode.ExtensionContext, ports: Omit<ObjectsMovePorts, 'toast'>, startId: string) {
        super(context);
        this.controller = new ObjectsMoveController(this.session, {
            ...ports,
            toast: {
                info: m => this.toast?.info(m),
                warn: m => this.toast?.warn(m),
                error: m => this.toast?.error(m)
            }
        }, { startId });
    }

    getWebviewType(): string {
        return 'objectsMove';
    }

    protected getWebviewTitle(): string {
        return 'Objectify';
    }

    protected getViewColumn(): vscode.ViewColumn {
        return vscode.ViewColumn.Two;
    }

    async getHtmlContent(): Promise<string> {
        return buildObjectsMovePage(rel => this.getWebviewUri(rel).toString());
    }

    async handleMessage(message: WebviewMessage): Promise<void> {
        await this.controller.handleMessage(message as unknown as ObjectsMoveMessage);
    }

    dispose(): void {
        this.controller.dispose();
        super.dispose();
    }
}
