// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Issue #324: the VS Code shell's sql.js execution storage. It builds `SqlJsStorageOptions` from
 * the extension context and the Dobermann workspace folder, and shows the corruption-recovery
 * notice natively.
 */
import { addMemoryParts } from '../../services/diagnostics/memory-log';
import { DATA_DIR } from '../../services/workspace/workspace-layout';
import * as vscode from 'vscode';
import * as path from 'path';
import { SqlJsExecutionStorage } from '../../services/storage/sqljs-execution-storage.service';
import { ensureDobermannWorkspaceFolder, getDobermannWorkspaceFolder } from '../../utils/workspace-helper';
import { useQueryFolder } from '../../services/query/query-folder';
import { LoggerRegistry } from '../../utils/logger-registry';
import { QueryFileStore } from '../../services/query/query-file-store';
import type { LookupFolder } from '../../services/lookup-tables/lookup-tables';

/**
 * Saved queries are kept in the workspace folder's Queries folder (query-folder), where the web
 * and desktop apps on the same folder see them too. Said once, before anything reads a query:
 * the Hub and a query's tab both make their query files first.
 */
let queryFolderSet = false;
function useVsCodeQueryFolder(): void {
    if (queryFolderSet) return;
    queryFolderSet = true;
    useQueryFolder({ root: () => getDobermannWorkspaceFolder()?.fsPath });
}

/** A query's file views keep their rows in the query's own folder (query-file-store). */
export function createVsCodeQueryFiles(): QueryFileStore {
    useVsCodeQueryFolder();
    return new QueryFileStore({
        dataDir: async () => vscode.Uri.joinPath(await ensureDobermannWorkspaceFolder(), DATA_DIR).fsPath
    });
}

/**
 * Lookup tables, one JSON file each, in the workspace folder's Lookup Tables folder. One object for
 * the whole extension: every lookup store built on it hears the others' changes (the Hub saves, an open query reruns).
 */
let lookupFolder: LookupFolder | undefined;
export function vsCodeLookupFolder(): LookupFolder {
    useVsCodeQueryFolder();
    if (!lookupFolder) {
        lookupFolder = { workspaceRoot: async () => (await ensureDobermannWorkspaceFolder()).fsPath };
    }
    return lookupFolder;
}

export function createVsCodeExecutionStorage(context: vscode.ExtensionContext): SqlJsExecutionStorage {
    const storage = new SqlJsExecutionStorage({
        resolveDatabaseDir: async () => {
            // Ensure DBMN's folder in the workspace (.dbmn, #344) exists
            const workspaceUri = await ensureDobermannWorkspaceFolder();
            const dobermannDir = vscode.Uri.joinPath(workspaceUri, DATA_DIR);
            await vscode.workspace.fs.createDirectory(dobermannDir);
            return dobermannDir.fsPath;
        },
        wasmPath: path.join(context.extensionPath, 'dist', 'sql-wasm.wasm'),
        schemaPath: path.join(context.extensionPath, 'dist', 'services', 'storage', 'sqlite-schema.sql'),
        logger: LoggerRegistry.getDiagnosticLogger(),
        // (the runs' word lists for @@ search: made in the background, so a search never waits for them)
        indexWordsAfterMs: 20_000,
        notifyCorruptionRecovered: showCorruptionRecoveredNotice
    });
    // (what it keeps in memory, in the memory lines in Logs)
    addMemoryParts(() => storage.memoryParts());
    return storage;
}

/**
 * Show the persistent native notification after corruption recovery.
 * Uses vscode.window directly (not the IToastService) — DB init runs
 * during early activation when the toast service may not yet be wired
 * onto globals. Action buttons keep the notification in the panel
 * until the user acknowledges it; without buttons VS Code would
 * auto-dismiss after ~5 seconds.
 */
function showCorruptionRecoveredNotice(corruptPath: string, loadErr: unknown): void {
    const errMsg = loadErr instanceof Error ? loadErr.message : String(loadErr);
    const message =
        `DBMN: Transaction history database was corrupted on load and has been reset.\n\n` +
        `Your other DBMN data (environments, endpoints, settings, sign-in) is untouched — only the ` +
        `local transaction-history store was affected.\n\n` +
        `Your previous database has been preserved at:\n${corruptPath}\n\n` +
        `If you need help recovering the history, contact support@dbmn.io and attach the corrupted file ` +
        `(or send the path above). Cause reported by SQLite: "${errMsg}".`;

    const supportSubject = encodeURIComponent('DBMN — Corrupted transaction database (recovery request)');
    const supportBody = encodeURIComponent(
        `Hi DBMN support,\n\n` +
        `My transaction database was corrupted and reset on extension activation.\n\n` +
        `Corrupted file (preserved): ${corruptPath}\n` +
        `SQLite error: ${errMsg}\n\n` +
        `Please advise on recovery options.\n\nThanks.`
    );
    const mailto = `mailto:support@dbmn.io?subject=${supportSubject}&body=${supportBody}`;

    // Fire-and-forget — never block activation on this notification.
    Promise.resolve().then(() =>
        vscode.window.showWarningMessage(
            message,
            { modal: false },
            'Show Backup File',
            'Copy File Path',
            'Email Support'
        )
    ).then(choice => {
        if (choice === 'Show Backup File') {
            vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(corruptPath));
        } else if (choice === 'Copy File Path') {
            vscode.env.clipboard.writeText(corruptPath);
            vscode.window.showInformationMessage(`Copied: ${corruptPath}`);
        } else if (choice === 'Email Support') {
            vscode.env.openExternal(vscode.Uri.parse(mailto));
        }
    }).then(undefined, () => { /* user dismissed — fine */ });
}
