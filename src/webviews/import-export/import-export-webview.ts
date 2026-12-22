// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The Import / Export screen in VS Code (dbmn-platform#482): a Hub tab running the shared controller
 * (src/screens/import-export). Export asks where to save, as the service's file sink does; Show in folder
 * opens the file's folder.
 */
import * as vscode from 'vscode';
import { WebviewBase } from '../shared/webview-base';
import { WebviewMessage } from '../shared/types';
import { buildImportExportPage } from '../../screens/import-export/import-export-page';
import { createImportExportScreen, ImportExportPorts, ImportExportScreen } from '../../screens/import-export/import-export.screen';

export class ImportExportWebview extends WebviewBase {
    private readonly screen: ImportExportScreen;
    private mode: 'import' | 'export';

    constructor(context: vscode.ExtensionContext, ports: Omit<ImportExportPorts, 'post' | 'reveal' | 'showModal'>, mode: 'import' | 'export') {
        super(context);
        this.mode = mode;
        this.screen = createImportExportScreen({
            ...ports,
            post: message => this.session.post(message),
            showModal: spec => this.session.showModal(spec),
            reveal: async path => { await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(path)); }
        });
    }

    /** dobermann#74: a file dropped or pasted anywhere in DBMN: Import, on its review. */
    file(name: string, base64: string): Promise<void> {
        this.showMode('import');
        return this.screen.file(name, base64);
    }

    /** Already open, asked for again: Import or Export. */
    showMode(mode: 'import' | 'export'): void {
        this.mode = mode;
        this.session.post({ type: 'importExport', event: 'mode', mode });
    }

    getWebviewType(): string {
        return 'importExport';
    }

    protected getWebviewTitle(): string {
        return 'Import / Export';
    }

    protected getViewColumn(): vscode.ViewColumn {
        return vscode.ViewColumn.Two;
    }

    async getHtmlContent(): Promise<string> {
        return buildImportExportPage(rel => this.getWebviewUri(rel).toString(), this.mode);
    }

    async handleMessage(message: WebviewMessage): Promise<void> {
        await this.screen.handle(message as unknown as Record<string, unknown>);
    }

    dispose(): void {
        this.screen.dispose();
        super.dispose();
    }
}
