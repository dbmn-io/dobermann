// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * An AI assistant in VS Code (../supabase/assistant-start.ts), on VS Code's own services: it runs with the Hub closed too,
 * as long as the window is open and signed in to DBMN. It follows the sign-in: another account, another assistant.
 */
import * as vscode from 'vscode';
import { createClient } from '@supabase/supabase-js';
import { startAssistant, type AssistantEngine, type AssistantHandle, type AssistantHere } from '../supabase/assistant-start';
import { ServiceTokens, type IServiceContainer } from '../../container/service-container.interface';
import { ExecutionCommands } from '../../commands/execution-commands';
import { LookupTablesStore } from '../../services/lookup-tables/lookup-tables';
import { getBackend } from '../../services/dbmn-backend/backend-config';
import { getToast } from '../../services/notifications/get-toast';
import type { IDbmnAuthService } from '../../services/dbmn-auth/dbmn-auth.interface';
import type { ModalHost } from '../../screens/modal.types';
import { vsCodeLookupFolder } from './vscode-execution-storage';
import { dbmnSettings } from './vscode-settings';

export interface VsCodeAssistantDeps extends Pick<AssistantHere, 'endpoints' | 'environments' | 'systems' | 'objects' | 'state' | 'log'> {
    auth: IDbmnAuthService;
    container: IServiceContainer;
}

export class VsCodeAssistant implements vscode.Disposable {
    private current?: { userId: string; assistant: AssistantHandle };
    private readonly subscriptions: vscode.Disposable[] = [];
    private readonly listeners = new Set<() => void>();

    constructor(private readonly deps: VsCodeAssistantDeps) {}

    start(): void {
        this.subscriptions.push(
            this.deps.auth.onAuthStateChanged(() => this.follow()),
            // An AI may have been connected or removed elsewhere meanwhile
            vscode.window.onDidChangeWindowState(state => { if (state.focused) void this.current?.assistant.refresh(); })
        );
        this.follow();
    }

    /** For the Hub's Settings; undefined signed out. */
    get hub(): AssistantHandle['hub'] | undefined { return this.current?.assistant.hub; }

    onChanged(listener: () => void): vscode.Disposable {
        this.listeners.add(listener);
        return { dispose: () => { this.listeners.delete(listener); } };
    }

    dispose(): void {
        this.current?.assistant.stop();
        this.current = undefined;
        this.subscriptions.splice(0).forEach(s => s.dispose());
        this.listeners.clear();
    }

    private readonly changed = () => { this.listeners.forEach(listener => listener()); };

    private follow(): void {
        const { auth, container, log } = this.deps;
        const expired = auth.getAuthState().connectivityStatus === 'auth_error';
        const userId = auth.isAuthenticated() && !expired ? auth.getSession()?.userId : undefined;
        if (userId === this.current?.userId) return;
        this.current?.assistant.stop();
        this.current = undefined;
        if (userId) {
            const accessToken = async () => {
                const result = await auth.ensureValidSession();
                return result.status === 'success' ? result.session.accessToken : undefined;
            };
            const { endpoints, environments, systems, objects, state } = this.deps;
            this.current = { userId, assistant: startAssistant({
                app: 'DBMN for VS Code', userId, accessToken, endpoints, environments, systems, objects, state, log, changed: this.changed,
                client: createClient(getBackend().apiUrl, getBackend().anonKey, { accessToken: async () => await accessToken() ?? null }),
                lookups: new LookupTablesStore(vsCodeLookupFolder()),
                settings: dbmnSettings(),
                runs: new ExecutionCommands(container),
                metadata: container.resolve(ServiceTokens.ExecutionMetadataService),
                records: container.resolve(ServiceTokens.ExecutionMetadataManager),
                engine: () => container.resolve<AssistantEngine>(ServiceTokens.BatchExecutionEngine),
                // (the Hub's own dialogs: Connect an AI is asked for from there)
                modal: () => {
                    const showModal = (globalThis as Record<string, unknown>).dbmnShowModal as ModalHost['showModal'] | undefined;
                    return showModal ? { showModal } as ModalHost : undefined;
                },
                toast: { info: message => getToast()?.info(message) },
                copy: async text => { await vscode.env.clipboard.writeText(text); }
            }) };
        }
        this.changed();
    }
}
