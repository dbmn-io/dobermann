// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * What the endpoint editor needs from its host. VS Code supplies APIEndpointManager,
 * EnvironmentManager, the execution engine and the file system; the web app supplies the
 * Supabase catalogue and the browser.
 */
import type { BusinessObject } from '../../data-loading/business-objects';
import type { APIEndpointConfig } from '../../apiConfigManager';
import type { EnvironmentConfig } from '../../environmentManager';
import type { SystemRecords } from '../environment/environment-editor.ports';

export interface EndpointRecords {
    getEndpoint(id: string): Promise<APIEndpointConfig | undefined>;
    addEndpoint(config: Partial<APIEndpointConfig>): Promise<APIEndpointConfig>;
    updateEndpoint(id: string, updates: Partial<APIEndpointConfig>): Promise<APIEndpointConfig>;
    deleteEndpoint(id: string): Promise<boolean>;
    /** #432: every endpoint, for the tags already in use (suggested as a tag is typed). */
    getAllEndpoints?(): Promise<APIEndpointConfig[]>;
    /** An endpoint was saved somewhere else (Run Batch's Update Endpoint Template): an open editor reloads its body. */
    onEndpointsChanged?(listener: () => void): { dispose(): void };
}

/** The active environment, as the endpoint editor sees it. */
export interface ActiveEnvironment {
    getActiveEnvironment(): Promise<EnvironmentConfig | undefined>;
    getEnvironmentToken(id: string): Promise<string | undefined>;
    /** #62: for the System page's counts and default environment. */
    getAllEnvironments?(): Promise<EnvironmentConfig[]>;
    /** The selected environment, or one of them, changed: an open editor re-reads it. */
    onEnvironmentsChanged?(listener: () => void): { dispose(): void };
}

export interface EndpointEditorPorts {
    endpoints: EndpointRecords;
    environments: ActiveEnvironment;
    systems?: SystemRecords;
    /** dobermann#74: business objects, which an endpoint's body can place (`"{{object: Name}}"`). */
    objects?: {
        getAllObjects(): Promise<BusinessObject[]>;
        /** Make an object (the body's right-click, Make an object…). */
        addObject?(input: { name: string; systemId: string; variants?: BusinessObject['variants'] }): Promise<BusinessObject>;
        updateObject?(id: string, updates: { variants: BusinessObject['variants'] }): Promise<BusinessObject>;
    };
    confirmDestructive(opts: { title?: string; body: string; confirmLabel?: string }): Promise<boolean>;
    toast: { info(message: string): void; warn(message: string): void; error(message: string): void };
    readClipboard(): Promise<string>;
    /** Run: the table when it has values to fill in, else one call, results in the Console (HubController.runEndpoint). */
    run(endpoint: APIEndpointConfig, variantId?: string): Promise<void>;
    /** Run file. dobermann#74: `variantId`, the variant open in the editor, is the one it opens on (Run too). */
    openRunBatch(endpoint: APIEndpointConfig, variantId?: string): Promise<void>;
    /** Share…: a `.dbmn` file with these endpoints and objects (the Object screen's Share; the host asks where). */
    share?(request: { objectIds: string[]; endpointIds: string[]; filename: string }): Promise<{ saved: boolean; path?: string; error?: string }>;
    /** dobermann#74: Objectify this endpoint (a Hub tab). */
    objectify?(endpointId: string): Promise<void>;
    /** GitHub Issue #165: open the environment editor with these variables to fill in. */
    openEnvironmentWithVariables(environmentId: string, variables: string[]): Promise<void>;
    countTransactions?(endpointId: string): Promise<number>;
    /** Save bytes as a file the user picks; the saved file's name, or undefined if cancelled. */
    saveFile(suggestedName: string, bytes: Uint8Array, filters: Record<string, string[]>): Promise<string | undefined>;
    host: {
        maximize?(): void;
        close(): void;
        saved?(endpoint: APIEndpointConfig, wasNew: boolean): void;
        saveFailed?(): void;
    };
}
