// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Parameter Collection Service
 *
 * Collects template variable values from the user before running an endpoint.
 * One DbmnModal with a field per variable, on the host's modal (the Hub). Any host.
 *
 * Issue #130: Now supports {{}} and {{:type}} shorthand syntax for JSON body templates.
 */

import { templateInputs } from '../../data-loading/template-inputs';
import { mistakesInWords, templateMistakes } from '../../data-loading/template-notes';
import type { ModalHost } from '../../screens/modal.types';
import {
    IParameterCollectionService,
    ParameterCollectionResult,
    TemplateVariable
} from './parameter-collection.interface';
import { IExtensionDiagnosticLogger } from '../logging/extension-diagnostic-logger.interface';
import { extractVariablesFromJsonTemplate } from '../../data-loading/json-template-parser';
import { extractModifiersFromFormat, TemplateRules } from '../../data-loading/modifier-parser';
import { applyModifiers } from '../../data-loading/modifier-executor';
import type { FilledField } from '../../screens/modal.types';
import { lookedUpKey, markFixed, probeFor, readsBlank, runTemplateSteps } from '../../data-loading/template-steps';
import { lookupValuesOf, refreshTemplateLookups, type LookupOffer } from '../../data-loading/template-lookups';
import { listOffer } from '../../data-loading/modifier-parser';
import type { DataType } from '../../data-loading/types';
import { offeredValues, runsForFields, type RunValuesHistory } from '../run-values/run-values-history';

/** A variable's list or lookup step (#30: `| list:uom wms`, `| list:'EA' 'SET'`, `| lookup:uom tms wms`): what it offers. */
function lookupOf(variable: TemplateVariable): LookupOffer | undefined {
    return listOffer(variable.formatModifier) ?? undefined;
}

type DbmnModalField = {
    id: string;
    type?: 'text' | 'email' | 'password' | 'number' | 'textarea' | 'select' | 'radio';
    label?: string;
    value?: string;
    placeholder?: string;
    options?: Array<{ value: string; label: string; description?: string }>;
    /** Values a text field offers as it's typed in (a list or lookup type's valid values). */
    suggestions?: string[];
    /** Declarative validation, evaluated client-side by DbmnModal on submit.
     *  Functions can't cross the postMessage boundary, so rules are pure data.
     *  See dbmn-modal.js `validateField`. */
    validate?: {
        required?: boolean;
        pattern?: string;
        integer?: boolean;
        /** Inclusive numeric bounds (≥, ≤) */
        min?: number;
        max?: number;
        /** Exclusive numeric bounds (>, <) */
        gt?: number;
        lt?: number;
        /** String length bounds */
        minLength?: number;
        maxLength?: number;
        message?: string;
    };
};
type DbmnModalSpec = {
    title?: string;
    body?: string;
    fields?: DbmnModalField[];
    actions: Array<{
        id: string;
        label: string;
        variant?: 'primary' | 'secondary' | 'danger';
        /** Async validation/work run before the modal closes. If it throws
         *  with a `fieldErrors: Record<string, string>` property, the modal
         *  keeps open and paints the messages inline against the field ids —
         *  see webview-base.ts's `dbmnModalActionPending` handler. */
        onSubmit?: (fields: Record<string, string>) => Promise<void>;
    }>;
    dismissible?: boolean;
    size?: 'sm' | 'md' | 'lg';
    /** Two-column field layout when this modal has many inputs (e.g. Run API
     *  with >5 template variables). */
    columns?: 1 | 2;
    /** Issue #302: footer Paste button (and Ctrl+V in any field) fills every
     *  matching field from a copied spreadsheet row, header + data row. */
    rowPaste?: boolean;
    /** In help mode the modal title opens https://dbmn.io/docs/<doc>/#<section>. */
    help?: { doc: string; section?: string; title?: string };
    /** The fields the template fills from the others, by id: shown read-only (see modal.types.ts). */
    onFieldsChange?: (fields: Record<string, string>) => Promise<Record<string, FilledField>>;
    /** Earlier runs' values, newest first: ‹ › in the header (see modal.types.ts). */
    history?: { runs: Array<{ at: number; values: Record<string, string> }> };
};
type DbmnModalResult = { actionId: string; fields: Record<string, string> };
type ModalBridge = (spec: DbmnModalSpec) => Promise<DbmnModalResult>;

export class ParameterCollectionService implements IParameterCollectionService {
    constructor(
        private logger: IExtensionDiagnosticLogger,
        /** The values form opens here (VS Code: the Hub's modal; the web app: the Hub page's). */
        private readonly modal: () => ModalHost | undefined = () => undefined,
        /** The values earlier runs were given, on this device: the form opens on the last run's (services/run-values). */
        private readonly history: () => RunValuesHistory | undefined = () => undefined
    ) {}

    async collectParameters(
        template: string,
        endpointName: string,
        url?: string,
        queryParams?: Record<string, string>,
        headers?: Record<string, any>
    ): Promise<ParameterCollectionResult> {
        try {
            // Extract variables with type information from all sources
            const bodyVariables = this.extractUserVariablesWithTypes(template).map(v => ({ ...v, sources: ['body'] }));
            const urlVariables = url ? this.extractVariablesFromUrl(url) : [];
            const queryParamVariables = queryParams ? this.extractVariablesFromQueryParams(queryParams) : [];
            const headerVariables = headers ? this.extractVariablesFromHeaders(headers) : [];

            // Combine and deduplicate variables
            const allVariables = this.deduplicateVariables([
                ...bodyVariables,
                ...urlVariables,
                ...queryParamVariables,
                ...headerVariables
            ]);

            if (allVariables.length === 0) {
                // No user variables to collect
                return {
                    cancelled: false,
                    parameters: {}
                };
            }

            this.logger.debug('[ParameterCollectionService] Collecting parameters', undefined, {
                endpointName,
                variableCount: allVariables.length,
                variables: allVariables.map(v => ({ name: v.name, type: v.typeHint, sources: v.sources }))
            });

            // Preferred path: one DbmnModal with a field per variable.
            return await this.collectViaModal(allVariables, endpointName);

        } catch (error) {
            this.logger.error('[ParameterCollectionService] Error collecting parameters', error instanceof Error ? error : undefined, {
                endpointName,
                template: template.substring(0, 200) // Log first 200 chars
            });

            return {
                cancelled: false,
                error: error instanceof Error ? error.message : 'Failed to collect parameters'
            };
        }
    }

    /**
     * Collect parameters with pre-resolved variables (Issues #113 & #126)
     * Skips prompting for variables that are already resolved from environment/endpoint
     */
    async collectParametersWithPreResolved(
        template: string,
        endpointName: string,
        preResolvedVariables: Record<string, string>,
        url?: string,
        queryParams?: Record<string, string>,
        headers?: Record<string, any>,
        /** The endpoint's id: its runs' values fill the form, and this run's are kept (services/run-values) */
        rememberAs?: string
    ): Promise<ParameterCollectionResult> {
        try {
            // A template with a mistake doesn't run (James, 2026-12-01): said before the dialog opens
            const mistakes = templateMistakes(template);
            if (mistakes.length) {
                return { cancelled: false, error: `The template has a mistake. Fix it in the endpoint's Body first. ${mistakesInWords(mistakes)}` };
            }
            // Extract variables with type information from all sources
            const bodyVariables = this.extractUserVariablesWithTypes(template).map(v => ({ ...v, sources: ['body'] }));
            const urlVariables = url ? this.extractVariablesFromUrl(url) : [];
            const queryParamVariables = queryParams ? this.extractVariablesFromQueryParams(queryParams) : [];
            const headerVariables = headers ? this.extractVariablesFromHeaders(headers) : [];

            // Combine and deduplicate variables
            const allVariables = this.deduplicateVariables([
                ...bodyVariables,
                ...urlVariables,
                ...queryParamVariables,
                ...headerVariables
            ]);

            // Filter out variables that are already resolved
            const unresolvedVariables = allVariables.filter(v => !(v.name in preResolvedVariables));

            this.logger.debug('[ParameterCollectionService] Collecting parameters with pre-resolved', undefined, {
                endpointName,
                totalVariables: allVariables.length,
                preResolvedCount: Object.keys(preResolvedVariables).length,
                unresolvedCount: unresolvedVariables.length,
                preResolvedNames: Object.keys(preResolvedVariables),
                unresolvedNames: unresolvedVariables.map(v => v.name)
            });

            // Start with pre-resolved variables
            const parameters: Record<string, any> = { ...preResolvedVariables };

            // If no unresolved variables, return pre-resolved
            if (unresolvedVariables.length === 0) {
                return {
                    cancelled: false,
                    parameters
                };
            }

            // Preferred path: one DbmnModal with a field per unresolved variable.
            const modalResult = await this.collectViaModal(unresolvedVariables, endpointName, rememberAs);
            if (modalResult.cancelled || modalResult.error) return modalResult;
            return {
                cancelled: false,
                parameters: { ...parameters, ...(modalResult.parameters || {}) }
            };

        } catch (error) {
            this.logger.error('[ParameterCollectionService] Error collecting parameters with pre-resolved', error instanceof Error ? error : undefined, {
                endpointName,
                preResolvedCount: Object.keys(preResolvedVariables).length
            });

            return {
                cancelled: false,
                error: error instanceof Error ? error.message : 'Failed to collect parameters'
            };
        }
    }

    extractUserVariables(template: string): string[] {
        if (!template || template.trim() === '') {
            return [];
        }

        const variables: Set<string> = new Set();
        
        // Match template variables: {{variableName}} or {{variableName:type}}
        const variablePattern = /\{\{([^}]+)\}\}/g;
        let match;

        while ((match = variablePattern.exec(template)) !== null) {
            const fullVariable = match[1].trim();
            
            // Extract variable name (everything before optional :type, or a pipe's modifiers: {{note | ifblank:'none'}})
            const variableName = fullVariable.split(/[:|]/)[0].trim();
            
            // Skip auto-generated variables (check the full variable string)
            if (this.isAutoGeneratedVariable(fullVariable) || this.isAutoGeneratedVariable(variableName)) {
                continue;
            }

            // Skip conditional and loop syntax
            if (variableName.startsWith('#') || variableName.startsWith('/')) {
                continue;
            }

            variables.add(variableName);
        }

        return Array.from(variables);
    }

    /**
     * Extract user variables with their type information
     *
     * Issue #130: Now uses JSON-aware parsing to support {{}} and {{:type}} shorthand syntax.
     * The JSON parser infers variable names from JSON keys when using shorthand.
     */
    extractUserVariablesWithTypes(template: string): TemplateVariable[] {
        const variables = this.placeholderVariablesWithTypes(template);
        // #30: the inputs its steps declare (`join:@ ' ' description`): asked for, never sent on their own
        if (template && template.includes('|')) {
            for (const input of templateInputs(template).inputs) {
                if (variables.some(v => v.name === input.name)) continue;
                variables.push({ name: input.name, isAutoGenerated: false, typeHint: input.type });
            }
        }
        return variables;
    }

    /** The template's placeholders, with their types. */
    private placeholderVariablesWithTypes(template: string): TemplateVariable[] {
        if (!template || template.trim() === '') {
            return [];
        }

        // Issue #130: Try JSON-aware parsing first (for body templates with key inference)
        const trimmedTemplate = template.trim();
        if (trimmedTemplate.startsWith('{') || trimmedTemplate.startsWith('[')) {
            try {
                const jsonResult = extractVariablesFromJsonTemplate(template);

                // If JSON parsing succeeded (even with errors), use its results
                // This handles {{}} and {{:type}} patterns with key inference
                const variables: TemplateVariable[] = [];
                const variableSet = new Set<string>();

                for (const v of jsonResult.variables) {
                    // Skip A8 auto-generated variables, and calculated ones ({{FX:…}}: worked out at the run)
                    if (v.isA8Variable || v.isCalculated) {
                        continue;
                    }

                    // GitHub Issue #165: Skip ENV variables (they come from environment, not user input)
                    if (v.isEnvVariable) {
                        continue;
                    }

                    // Avoid duplicates
                    if (variableSet.has(v.resolvedName)) {
                        continue;
                    }

                    variableSet.add(v.resolvedName);
                    const tv: TemplateVariable = {
                        name: v.resolvedName,
                        isAutoGenerated: false,
                        typeHint: v.hasExplicitType ? v.dataType : undefined
                    };
                    // Only attach when the template actually declared one, so the
                    // returned shape matches the pre-modifier behaviour for callers
                    // (and tests) that don't care about modifiers.
                    if (v.formatModifier) tv.formatModifier = v.formatModifier;
                    variables.push(tv);
                }

                return variables;
            } catch {
                // Fall back to regex-based parsing if JSON parsing fails
            }
        }

        // Fallback: regex-based extraction for non-JSON templates
        const variables: TemplateVariable[] = [];
        const variableSet = new Set<string>();

        // Match template variables: {{variableName}} or {{variableName:type}}
        // Note: This doesn't support {{}} shorthand (only valid in JSON context)
        const variablePattern = /\{\{([^}]+)\}\}/g;
        let match;

        while ((match = variablePattern.exec(template)) !== null) {
            const fullVariable = match[1].trim();

            // The one reader (template-rules.js, the run's own): the name, the type as written (list and lookup
            // too), and the rules as one chain (`>0|int`, `list:uom:wms`), whichever way they were spelled (#30)
            const read = TemplateRules.readContent(fullVariable);
            if (read.fx) continue;
            const variableName = read.kind === 'user' ? read.name : fullVariable.split(':')[0].trim();
            const typeHint: string | undefined = read.kind === 'user' ? (read.hasExplicitType && !read.badType ? read.type : read.chain ? 'string' : undefined) : undefined;
            const formatModifier: string | undefined = read.kind === 'user' && read.chain ? read.chain : undefined;

            // Skip auto-generated variables
            if (this.isAutoGeneratedVariable(fullVariable) || this.isAutoGeneratedVariable(variableName)) {
                continue;
            }

            // GitHub Issue #165: Skip ENV variables (they come from environment, not user input)
            if (variableName.toUpperCase().startsWith('ENV:') || variableName.toUpperCase() === 'ENV') {
                continue;
            }

            // Skip conditional and loop syntax
            if (variableName.startsWith('#') || variableName.startsWith('/')) {
                continue;
            }

            // Avoid duplicates
            if (variableSet.has(variableName)) {
                continue;
            }

            variableSet.add(variableName);
            const tv: TemplateVariable = {
                name: variableName,
                isAutoGenerated: false,
                typeHint
            };
            if (formatModifier) tv.formatModifier = formatModifier;
            variables.push(tv);
        }

        return variables;
    }

    /**
     * Get example value for a data type with context-aware suggestions
     */
    private getExampleValue(type?: string, variableName?: string): string | undefined {
        if (!type) return undefined;

        const lowerType = type.toLowerCase();
        const lowerName = variableName?.toLowerCase() || '';

        switch (lowerType) {
            case 'string':
                // Context-aware string examples
                if (lowerName.includes('name')) return 'John Doe';
                if (lowerName.includes('email')) return 'john@example.com';
                if (lowerName.includes('phone')) return '+1-555-123-4567';
                if (lowerName.includes('city')) return 'New York';
                if (lowerName.includes('country')) return 'USA';
                if (lowerName.includes('code') || lowerName.includes('id')) return 'ABC123';
                return 'Hello World';
                
            case 'number':
                // Context-aware number examples (order matters - more specific first)
                if (lowerName.includes('percent')) return '85';
                if (lowerName.includes('price') || lowerName.includes('cost')) return '99.99';
                if (lowerName.includes('quantity') || lowerName.includes('count')) return '10';
                if (lowerName.includes('year')) return '2024';
                if (lowerName.includes('age')) return '25';
                return '123';
                
            case 'boolean':
                // Context-aware boolean examples with more options
                if (lowerName.includes('active') || lowerName.includes('enabled')) return 'true';
                if (lowerName.includes('deleted') || lowerName.includes('disabled')) return 'false';
                return 'true (or false, 1, 0, yes, no)';
                
            case 'date':
                // More flexible date examples
                return '2024-01-15 (or Jan 15 2024, 01/15/2024)';
                
            default:
                return undefined;
        }
    }

    /**
     * Validate a value for a specific data type with enhanced validation
     */
    private validateValueForType(value: string, type?: string, variableName?: string): { valid: boolean; error?: string } {
        if (!type) {
            return { valid: true };
        }

        const trimmed = value.trim();
        const lowerName = variableName?.toLowerCase() || '';

        switch (type.toLowerCase()) {
            case 'number':
                if (!/^-?\d*\.?\d+$/.test(trimmed)) {
                    return { valid: false, error: 'Please enter a valid number (e.g., 123, -45, 3.14)' };
                }
                
                // Additional number validation based on context
                const numValue = parseFloat(trimmed);
                if (lowerName.includes('percent') && (numValue < 0 || numValue > 100)) {
                    return { valid: false, error: 'Percentage should be between 0 and 100' };
                }
                if (lowerName.includes('age') && (numValue < 0 || numValue > 150)) {
                    return { valid: false, error: 'Age should be between 0 and 150' };
                }
                break;

            case 'boolean':
                const lowerValue = trimmed.toLowerCase();
                if (!['true', 'false', '1', '0', 'yes', 'no', 'y', 'n'].includes(lowerValue)) {
                    return { valid: false, error: 'Please enter: true/false, yes/no, y/n, or 1/0' };
                }
                break;

            case 'date':
                // Accept various date formats
                const dateValue = new Date(trimmed);
                if (isNaN(dateValue.getTime())) {
                    return { valid: false, error: 'Please enter a valid date (2024-01-15, Jan 15 2024, 01/15/2024)' };
                }
                
                // Warn about dates that might be too far in the future or past
                const now = new Date();
                const yearDiff = dateValue.getFullYear() - now.getFullYear();
                if (yearDiff > 10) {
                    return { valid: false, error: 'Date seems too far in the future. Please check the year.' };
                }
                if (yearDiff < -100) {
                    return { valid: false, error: 'Date seems too far in the past. Please check the year.' };
                }
                break;

            case 'string':
                // Enhanced string validation based on variable name context
                if (lowerName.includes('email')) {
                    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
                    if (!emailRegex.test(trimmed)) {
                        return { valid: false, error: 'Please enter a valid email address (e.g., user@example.com)' };
                    }
                }
                
                if (lowerName.includes('phone')) {
                    // Basic phone number validation - allow various formats
                    const phoneRegex = /^[\d\s\-\+\(\)\.]+$/;
                    if (!phoneRegex.test(trimmed) || trimmed.length < 7) {
                        return { valid: false, error: 'Please enter a valid phone number' };
                    }
                }
                
                if (lowerName.includes('url') || lowerName.includes('link')) {
                    try {
                        new URL(trimmed);
                    } catch {
                        return { valid: false, error: 'Please enter a valid URL (e.g., https://example.com)' };
                    }
                }
                break;

            default:
                // Unknown type - no special validation
                break;
        }

        return { valid: true };
    }

    /**
     * Convert a string value to the appropriate type
     */
    private convertValueToType(value: string, type?: string): any {
        if (!type) {
            return value;
        }

        const trimmed = value.trim();

        switch (type.toLowerCase()) {
            case 'number':
                return parseFloat(trimmed);

            case 'boolean':
                const lowerValue = trimmed.toLowerCase();
                return ['true', '1', 'yes', 'y'].includes(lowerValue);

            case 'date':
                // Return as ISO date string (date portion only)
                const dateObj = new Date(trimmed);
                return dateObj.toISOString().split('T')[0]; // YYYY-MM-DD

            case 'datetime':
            case 'timestamp':
                // GitHub Issue #162: Return as ISO datetime string
                // Note: Timezone conversion happens in execution-commands.ts
                return trimmed; // Already in proper format from input

            case 'time':
                // GitHub Issue #162: Return time string as-is (HH:mm:ss)
                // Normalize to HH:mm:ss format
                const parts = trimmed.split(':');
                if (parts.length === 2) {
                    return `${parts[0]}:${parts[1]}:00`;
                }
                return trimmed;

            case 'string':
            default:
                return value;
        }
    }

    replaceVariables(
        template: string,
        parameters: Record<string, any>
    ): string {
        if (!template || !parameters) {
            return template;
        }

        // Replace each parameter in the template
        let result = template;

        for (const [key, value] of Object.entries(parameters)) {
            // Replace all occurrences of {{key}} or {{key:type}}
            const pattern = new RegExp(`\\{\\{${this.escapeRegExp(key)}(?::[^}]+)?\\}\\}`, 'g');
            result = result.replace(pattern, String(value));
        }

        return result;
    }

    /**
     * Replace variables in URL path with proper URL encoding
     */
    replaceVariablesInUrl(
        url: string,
        parameters: Record<string, any>
    ): string {
        if (!url || !parameters) {
            return url;
        }

        let result = url;

        for (const [key, value] of Object.entries(parameters)) {
            // Replace all occurrences of {{key}} or {{key:type}} with URL encoded values
            const pattern = new RegExp(`\\{\\{${this.escapeRegExp(key)}(?::[^}]+)?\\}\\}`, 'g');
            result = result.replace(pattern, encodeURIComponent(String(value)));
        }

        return result;
    }

    /**
     * Replace variables in query parameters with proper URL encoding
     * Supports both legacy string format and new HeaderConfig format (GitHub Issue #108)
     * Only includes enabled query params in the result
     */
    replaceVariablesInQueryParams(
        queryParams: Record<string, string | any>,
        parameters: Record<string, any>
    ): Record<string, string> {
        if (!queryParams || !parameters) {
            return queryParams as Record<string, string>;
        }

        const result: Record<string, string> = {};

        for (const [key, value] of Object.entries(queryParams)) {
            // Handle both string format (legacy) and object format (new with enabled state)
            let paramValue: string;
            let isEnabled = true;

            if (typeof value === 'string') {
                paramValue = value;
            } else if (value && typeof value === 'object' && typeof value.value === 'string') {
                paramValue = value.value;
                isEnabled = value.enabled !== false;
            } else {
                continue; // Skip invalid formats
            }

            // Only include enabled query params
            if (isEnabled) {
                let processedValue = paramValue;

                // GitHub Issue #108: Strip repeatable pattern syntax for individual executions
                // Pattern: "itemId={{item}}[ or ]" → "itemId={{item}}"
                // This removes the [ separator ] part meant for batch operations
                const bracketMatch = processedValue.match(/^(.+?)\[([^\]]*)\]$/);
                if (bracketMatch) {
                    processedValue = bracketMatch[1]; // Extract pattern without [ separator ]
                }

                for (const [paramKey, paramValue] of Object.entries(parameters)) {
                    // Replace all occurrences of {{paramKey}} or {{paramKey:type}} with URL encoded values
                    const pattern = new RegExp(`\\{\\{${this.escapeRegExp(paramKey)}(?::[^}]+)?\\}\\}`, 'g');
                    processedValue = processedValue.replace(pattern, encodeURIComponent(String(paramValue)));
                }

                result[key] = processedValue;
            }
        }

        return result;
    }

    /**
     * Replace variables in headers (no encoding needed)
     * Supports both legacy string format and new HeaderConfig format
     * Only includes enabled headers in the result
     */
    replaceVariablesInHeaders(
        headers: Record<string, any>,
        parameters: Record<string, any>
    ): Record<string, any> {
        if (!headers || !parameters) {
            return headers;
        }

        const result: Record<string, any> = {};

        for (const [key, value] of Object.entries(headers)) {
            // Handle both string format (legacy) and object format (new with enabled state)
            let headerValue: string;
            let isEnabled = true;

            if (typeof value === 'string') {
                headerValue = value;
            } else if (value && typeof value === 'object' && typeof value.value === 'string') {
                headerValue = value.value;
                isEnabled = value.enabled !== false;
            } else {
                continue; // Skip invalid formats
            }

            // Only include enabled headers
            if (isEnabled) {
                let processedValue = headerValue;

                for (const [paramKey, paramValue] of Object.entries(parameters)) {
                    // Replace all occurrences of {{paramKey}} or {{paramKey:type}} without encoding
                    const pattern = new RegExp(`\\{\\{${this.escapeRegExp(paramKey)}(?::[^}]+)?\\}\\}`, 'g');
                    processedValue = processedValue.replace(pattern, String(paramValue));
                }

                result[key] = processedValue;
            }
        }

        return result;
    }

    /**
     * Check if a variable is auto-generated (A8:*, V8:*, etc.)
     */
    private isAutoGeneratedVariable(variableName: string): boolean {
        // Check for A8: prefix (Dobermann auto-generated)
        if (variableName.startsWith('A8:')) {
            return true;
        }

        // Check for V8: prefix (V8 auto-generated, like sequence)
        if (variableName.startsWith('V8:')) {
            return true;
        }

        // Add other auto-generated patterns as needed
        return false;
    }

    /**
     * One DbmnModal with a field per template variable, submitted in a single
     * Run click. Returns:
     *   - `{ error }` when there is no modal host (no Hub open).
     *   - `{ cancelled: true }` if the user dismissed the modal.
     *   - `{ cancelled: false, parameters }` on submit, with values coerced
     *     via `convertValueToType` so downstream code sees typed values.
     */
    private async collectViaModal(
        variables: TemplateVariable[],
        endpointName: string,
        rememberAs?: string
    ): Promise<ParameterCollectionResult> {
        const host = this.modal();
        if (!host) {
            return { cancelled: false, error: 'Open the DBMN Hub to run with values.' };
        }
        const bridge: ModalBridge = spec => host.showModal(spec as never) as Promise<DbmnModalResult>;

        // (a list or lookup type offers its table's values: the tables read first)
        if (variables.some(v => lookupOf(v))) await refreshTemplateLookups();
        // (James, 2026-12-22: the values of the endpoint's last run filled in, ‹ › to its earlier ones; each field offers
        // the values its name was given in any endpoint)
        const history = this.history();
        const kept = history ? await history.load().catch(error => { this.logger.warn('[ParameterCollectionService] Run values not read', { error: String(error) }); return undefined; }) : undefined;
        const runs = runsForFields(kept, rememberAs, variables.map(v => v.name));
        const fields: DbmnModalField[] = variables.map(v => withRemembered(this.buildModalField(v), runs[0]?.values[v.name], lookupOf(v)?.filled ? [] : kept?.valuesOf(v.name) ?? []));

        try {
            const useTwoColumns = variables.length > 5;
            const result = await bridge({
                title: `Run: ${endpointName}`,
                body: `Fill in ${variables.length} template variable${variables.length === 1 ? '' : 's'}.`,
                fields,
                // No Cancel button: ×, Escape and a backdrop click all dismiss,
                // and anything other than 'run' is treated as cancelled below.
                actions: [
                    {
                        id: 'run',
                        label: 'Run',
                        variant: 'primary',
                        // Run each field through the batch-prep validator so
                        // Run API enforces IDENTICAL rules to Run Batch — no
                        // duplicated validation logic. On per-field failure
                        // we throw with `fieldErrors` so the modal paints
                        // inline messages and stays open (see webview-base
                        // `dbmnModalActionPending` handler + dbmn-modal.js
                        // paintFieldErrors).
                        onSubmit: async (fields) => {
                            // (`lu`: the lookup tables read now, so the check sees them as they are)
                            if (variables.some(v => lookupOf(v))) await refreshTemplateLookups();
                            const fieldErrors = this.validateFieldsWithBatchPrep(variables, withPicks(fields));
                            if (Object.keys(fieldErrors).length > 0) {
                                const err = new Error('Some fields need attention') as Error & { fieldErrors?: Record<string, string> };
                                err.fieldErrors = fieldErrors;
                                throw err;
                            }
                        }
                    }
                ],
                dismissible: true,
                size: useTwoColumns || variables.length > 4 ? 'lg' : 'md',
                columns: useTwoColumns ? 2 : 1,
                // Issue #302: a row copied from the source spreadsheet fills the
                // form — the fastest way to smoke-test a template on real data.
                rowPaste: true,
                // A field the template fills from the others (`if:@picked=@ordered 'OK'` on a full pick) shows its value
                // and isn't asked for, as Validate's grid does (James, 2026-12-17: "needs to be consistent")
                onFieldsChange: async (fields) => ({ ...filledByTemplate(variables, fields), ...choicesByTemplate(variables, fields) }),
                help: { doc: 'run-api', title: 'Run help' },
                ...(runs.length ? { history: { runs } } : {})
            });

            if (result.actionId !== 'run') {
                return { cancelled: true };
            }

            // Return raw strings — matches how batch prep hands CSV cells to
            // the downstream JsonGenerator, which applies the template's own
            // type conversions + modifiers. Coercing here would compete with
            // that (e.g. `|asString` would already have been lost to a `Number()`).
            const parameters: Record<string, any> = {};
            for (const variable of variables) {
                parameters[variable.name] = (result.fields[variable.name] ?? '').toString();
            }
            // (kept as Run is clicked: what was typed, before the run's own changes to it)
            if (history && rememberAs) {
                await history.remember(rememberAs, parameters).catch(error => this.logger.warn('[ParameterCollectionService] Run values not kept', { error: String(error) }));
            }
            // (a match picked: sent in the value's place, the value looked up beside it, as Run Batch's rows are)
            const picked = withPicks(result.fields);
            for (const variable of variables) {
                const key = lookedUpKey(variable.name);
                if (picked[key]) { parameters[variable.name] = picked[variable.name]; parameters[key] = picked[key]; }
            }
            return { cancelled: false, parameters };
        } catch (error) {
            this.logger.error('[ParameterCollectionService] Modal collection failed', error instanceof Error ? error : undefined, { endpointName });
            return { cancelled: false, error: error instanceof Error ? error.message : 'Modal collection failed' };
        }
    }

    /** Build the DbmnModal field spec for a single template variable.
     *
     *  Validation is NOT declared client-side — we run every field through
     *  batch prep's `applyModifiers` on the Run action's onSubmit callback,
     *  so Run API and Run Batch share the exact same rule engine. Field
     *  specs only pick the input type (select for boolean, number input for
     *  number, text for the rest) and set a sensible pre-fill for date/time. */
    private buildModalField(variable: TemplateVariable): DbmnModalField {
        const type = (variable.typeHint || '').toLowerCase();
        const label = variable.name;

        // list / lookup (James, 2026-11-23: "we actually give an options list"): the table's valid values
        const lookup = lookupOf(variable);
        if (lookup) {
            // (filled from other fields: a drop-down of its matches once they have values, choicesByTemplate)
            if (lookup.filled) return { id: variable.name, type: 'text', label, placeholder: `Filled from ${lookup.table}` };
            const values = lookupValuesOf(lookup);
            return { id: variable.name, type: 'text', label, placeholder: values.length ? 'Pick, or type to filter' : undefined, suggestions: values };
        }

        if (type === 'boolean') {
            return {
                id: variable.name,
                type: 'select',
                label,
                value: 'true',
                options: [
                    { value: 'true', label: 'true' },
                    { value: 'false', label: 'false' }
                ]
            };
        }

        // (`if:blank @OlpnId`: the empty field says a blank is fine, and what is sent. James, 2026-12-29)
        const placeholder = TemplateRules.blankHint(extractModifiersFromFormat(variable.formatModifier, type === 'number' ? 'number' : 'string').modifiers) || undefined;
        const hint = placeholder ? { placeholder } : {};

        if (type === 'number') {
            return { id: variable.name, type: 'number', label, ...hint };
        }

        // "Now" on this computer's clock: a typed date or time is read in this computer's
        // timezone (and moved to the environment's Target timezone at run), so UTC's clock
        // here would send a time hours out everywhere but UTC.
        const now = new Date();
        const pad = (n: number) => String(n).padStart(2, '0');
        const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
        if (type === 'date') {
            return { id: variable.name, type: 'text', label, value: today };
        }
        if (type === 'datetime' || type === 'timestamp') {
            return {
                id: variable.name,
                type: 'text',
                label,
                value: `${today}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
            };
        }
        if (type === 'time') {
            const t = now.toTimeString().split(' ')[0]; // HH:mm:ss
            return { id: variable.name, type: 'text', label, value: t };
        }

        return { id: variable.name, type: 'text', label, ...hint };
    }

    /** Run every user-typed value through batch prep's own `applyModifiers`
     *  and return a map of per-field error messages. Empty map ⇒ everything
     *  passed. Called from the Run action's onSubmit so failures paint inline
     *  in the modal without dismissing (see dbmn-modal.js paintFieldErrors).
     *
     *  This deliberately uses the SAME code path Run Batch runs against each
     *  CSV row — no separate rule set to keep in sync. */
    private validateFieldsWithBatchPrep(
        variables: TemplateVariable[],
        fields: Record<string, string>
    ): Record<string, string> {
        const errors: Record<string, string> = {};
        for (const variable of variables) {
            const type = (variable.typeHint || '').toLowerCase();
            const dataType: DataType =
                type === 'number' || type === 'boolean' || type === 'date' || type === 'datetime'
                    ? (type as DataType)
                    : 'string';
            const value = (fields[variable.name] ?? '').toString();
            // The chain as the run reads it (a date's format set apart from its rules)
            const chain = variable.formatModifier;
            const parsed = extractModifiersFromFormat(chain, dataType).modifiers;

            // An ifblank whose text isn't in quotes: said on the field, as the editor and Validate say it
            const quoteError = parsed.errors.find(e => /^(Put the text in quotes|ifblank needs)/.test(e));
            if (quoteError) {
                errors[variable.name] = quoteError;
                continue;
            }

            // Batch prep treats every mapping as isRequired: true by default
            // (csv-column-mapper.ts). The template opts out per-variable only
            // with `|opt` or `|null`. For non-string types, applyModifiers
            // would naturally trip on empty (NaN / invalid date), but strings
            // silently pass empty through — this gate keeps the modal's
            // enforcement consistent with the template's declared intent.
            // A blank the steps fill (`list:'A' 'B' | if:@picked=@ordered 'OK'`) is judged after them, as it is sent
            if (value.trim() === '' && !TemplateRules.blankIsFine(parsed) && !stepsFillBlank(parsed.steps, value, fields)) {
                errors[variable.name] = 'Required';
                continue;
            }

            // (@x in a step is another field of the dialog, as typed)
            const result = applyModifiers(value, dataType, parsed, { row: fields, name: variable.name });
            if (!result.success && result.error) {
                errors[variable.name] = result.error;
            }
        }
        return errors;
    }

    /**
     * Extract variables from URL path
     */
    extractVariablesFromUrl(url: string): TemplateVariable[] {
        if (!url || url.trim() === '') {
            return [];
        }

        const variables = this.extractUserVariablesWithTypes(url);
        return variables.map(v => ({ ...v, sources: ['url'] }));
    }

    /**
     * Extract variables from query parameters
     * Supports both legacy string format and new HeaderConfig format (GitHub Issue #108)
     */
    extractVariablesFromQueryParams(queryParams: Record<string, string | any>): TemplateVariable[] {
        const variables: TemplateVariable[] = [];
        if (!queryParams) return variables;

        for (const [key, value] of Object.entries(queryParams)) {
            // Handle both string format (legacy) and object format (new with enabled state)
            let paramValue: string | undefined;
            let isEnabled = true;

            if (typeof value === 'string') {
                paramValue = value;
            } else if (value && typeof value === 'object' && typeof value.value === 'string') {
                paramValue = value.value;
                isEnabled = value.enabled !== false;
            }

            // Only extract variables from enabled query params
            if (paramValue && isEnabled) {
                const paramVariables = this.extractUserVariablesWithTypes(paramValue);
                paramVariables.forEach(v => {
                    variables.push({ ...v, sources: [`query_param:${key}`] });
                });
            }
        }

        return variables;
    }

    /**
     * Extract variables from headers
     * Supports both legacy string format and new HeaderConfig format
     */
    extractVariablesFromHeaders(headers: Record<string, any>): TemplateVariable[] {
        const variables: TemplateVariable[] = [];
        if (!headers) return variables;

        for (const [key, value] of Object.entries(headers)) {
            // Handle both string format (legacy) and object format (new with enabled state)
            let headerValue: string | undefined;
            let isEnabled = true;

            if (typeof value === 'string') {
                headerValue = value;
            } else if (value && typeof value === 'object' && typeof value.value === 'string') {
                headerValue = value.value;
                isEnabled = value.enabled !== false;
            }

            // Only extract variables from enabled headers
            if (headerValue && isEnabled) {
                const headerVariables = this.extractUserVariablesWithTypes(headerValue);
                headerVariables.forEach(v => {
                    variables.push({ ...v, sources: [`header:${key}`] });
                });
            }
        }

        return variables;
    }

    /**
     * Deduplicate variables by name, merging source information
     */
    private deduplicateVariables(variables: TemplateVariable[]): TemplateVariable[] {
        const variableMap = new Map<string, TemplateVariable>();

        for (const variable of variables) {
            const existing = variableMap.get(variable.name);
            if (existing) {
                // Merge sources and keep the most specific type hint
                existing.sources = [...(existing.sources || []), ...(variable.sources || [])];
                if (!existing.typeHint && variable.typeHint) {
                    existing.typeHint = variable.typeHint;
                }
            } else {
                variableMap.set(variable.name, { ...variable });
            }
        }

        return Array.from(variableMap.values());
    }

    /**
     * Format variable sources for user-friendly prompts
     */
    private formatSourcesForPrompt(sources?: string[]): string {
        if (!sources || sources.length === 0) {
            return '';
        }

        const formattedSources = sources.map(source => {
            if (source === 'url') {
                return 'URL path';
            } else if (source.startsWith('query_param:')) {
                return `query parameter "${source.split(':')[1]}"`;
            } else if (source.startsWith('header:')) {
                return `header "${source.split(':')[1]}"`;
            } else {
                return 'request body';
            }
        });

        return ` (used in: ${formattedSources.join(', ')})`;
    }

    /**
     * Escape special regex characters in a string
     */
    private escapeRegExp(string: string): string {
        return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
}

/**
 * A field as the last run left it: its value, when that run gave one (a pick only when it is still one of the
 * choices), and the values its name was given lately offered as it's typed in, before the field's own.
 */
function withRemembered(field: DbmnModalField, last: string | undefined, recent: readonly string[]): DbmnModalField {
    const out: DbmnModalField = { ...field };
    if (last !== undefined && last !== '' && (!out.options || out.options.some(o => o.value === last))) out.value = last;
    if (!out.options) {
        const offered = offeredValues(recent, out.suggestions);
        if (offered) out.suggestions = offered;
    }
    return out;
}

/** Does a blank field's chain fill it from the other fields (`if:@picked=@ordered 'OK'`)? Then it isn't Required. */
function stepsFillBlank(steps: string | string[] | undefined, value: string, fields: Record<string, string>): boolean {
    if (!steps || !steps.length) return false;
    try {
        const answer = runTemplateSteps(String(steps), value, fields);
        return !('failed' in answer) && answer.value !== null && String(answer.value).trim() !== '';
    } catch {
        return false;
    }
}

/** The dialog's fields as a row the steps read: a pick in the value's place, the value it was looked up by beside it. */
function withPicks(fields: Record<string, string>): Record<string, string> {
    const row: Record<string, string> = {};
    for (const [id, value] of Object.entries(fields)) if (!id.startsWith('pick:')) row[id] = value;
    for (const [id, value] of Object.entries(fields)) {
        const name = id.startsWith('pick:') ? id.slice(5) : '';
        if (!name || !value || !fields[name]) continue;
        row[lookedUpKey(name)] = fields[name];
        row[name] = value;
    }
    return row;
}

/** The fields whose lookup has more than one match, by name: what to pick from, the first unless one was picked. */
export function choicesByTemplate(variables: readonly TemplateVariable[], fields: Record<string, string>): Record<string, FilledField> {
    const row = withPicks(fields);
    const found: Record<string, FilledField> = {};
    for (const variable of variables) {
        const steps = extractModifiersFromFormat(variable.formatModifier, dataTypeOf(variable)).modifiers.steps;
        if (!steps || !steps.length) continue;
        try {
            const answer = runTemplateSteps(String(steps), (row[variable.name] ?? '').trim(), row, undefined, variable.name);
            if (!('failed' in answer) && answer.choice) found[variable.name] = { options: answer.choice.options, value: answer.choice.picked, own: answer.choice.own };
        } catch {
            // (a chain the app can't work out offers nothing: the run says why)
        }
    }
    return found;
}

/** The template's run type of a variable, as the dialog reads it. */
function dataTypeOf(variable: TemplateVariable): DataType {
    const type = (variable.typeHint || '').toLowerCase();
    return type === 'number' || type === 'boolean' || type === 'date' || type === 'datetime' ? (type as DataType) : 'string';
}

/**
 * The fields the template fills from the others, whatever is typed in them, by name: the value each is sent as. The
 * same rule as Validate's grid (template-steps markFixed): typing something else in it would change nothing.
 */
export function filledByTemplate(variables: readonly TemplateVariable[], fields: Record<string, string>): Record<string, string> {
    const filled: Record<string, string> = {};
    for (const variable of variables) {
        const steps = extractModifiersFromFormat(variable.formatModifier, dataTypeOf(variable)).modifiers.steps;
        if (!steps || !steps.length) continue;
        const chain = String(steps);
        const own = (fields[variable.name] ?? '').toString();
        try {
            const answer = markFixed(runTemplateSteps(chain, own, fields), own, typed => runTemplateSteps(chain, typed, fields), probeFor(chain), readsBlank(chain, fields, variable.name));
            if (!('failed' in answer) && answer.fixed && answer.value !== null) filled[variable.name] = String(answer.value);
        } catch {
            // (a chain the app can't work out fills nothing: the run says why)
        }
    }
    return filled;
}
