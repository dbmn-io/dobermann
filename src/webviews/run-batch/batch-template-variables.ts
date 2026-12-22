// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { endpointTemplateText, templateInputs } from '../../data-loading/template-inputs';
import { withPlaceholderNames } from '../../data-loading/nameless-placeholders';
import { extractVariablesFromJsonTemplate } from '../../data-loading/json-template-parser';
import { TemplateRules, extractModifiersFromFormat } from '../../data-loading/modifier-parser';
import type { SteppedVariable } from '../../data-loading/template-steps';
import type { DataType } from '../../data-loading/types';

/**
 * Template variables for Run Batch's Map & Transform step, with where each one is used.
 *
 * Issue #130: the body uses the JSON-aware parser, which supports {{}} and {{:type}}
 * shorthand that infers names from JSON keys.
 */

export interface BatchTemplateVariable {
    name: string;
    mappedTo: string | null;
    dataType: string;
    formatModifier?: string;
    /** Where the variable is used: 'body', 'url', 'query_param:<key>', 'header:<key>' */
    sources: string[];
    /** For body variables, the object/array holding it: '' (top level), 'order.shipTo', 'lines[]' */
    bodyPath?: string;
    /** #30: an input a step declares (a bare name): asked for, never sent on its own. */
    input?: true;
}

/** "lines[0].sku" -> "lines[]", "buyerGln" -> "": the container a body value sits in, indices dropped */
export function bodyContainerPath(jsonPath: string): string {
    const normalized = (jsonPath || '').replace(/\[\d+\]/g, '[]');
    // A value directly in an array ("lines[].tags[]") belongs to that array
    if (normalized.endsWith('[]')) {
        return normalized;
    }
    const lastDot = normalized.lastIndexOf('.');
    return lastDot >= 0 ? normalized.substring(0, lastDot) : '';
}

export function extractBatchTemplateVariables(endpointConfig: any): BatchTemplateVariable[] {
    // A {{}} or {{:type}} in the path, a query parameter or a header takes its name from where it stands (James,
    // 2026-12-21: "Take the name"): Map shows AsnId, so the user sees which column fills it
    endpointConfig = endpointConfig ? withPlaceholderNames(endpointConfig) : endpointConfig;
    // name -> info. `sources` says where the variable is used (body, url, query_param:<key>,
    // header:<key>) and `bodyPath` which object/array of the body holds it ("" = top level,
    // "lines[]"), so Map & Transform can group rows by location.
    const variableNames = new Map<string, { dataType: string; formatModifier?: string; sources: string[]; bodyPath?: string }>();

    const addVariable = (name: string, dataType: string, source: string, extra: { formatModifier?: string; bodyPath?: string } = {}) => {
        const existing = variableNames.get(name);
        if (existing) {
            if (!existing.sources.includes(source)) {
                existing.sources.push(source);
            }
            if (existing.bodyPath === undefined && extra.bodyPath !== undefined) {
                existing.bodyPath = extra.bodyPath;
            }
            return;
        }
        variableNames.set(name, { dataType, formatModifier: extra.formatModifier, sources: [source], bodyPath: extra.bodyPath });
    };

    // URL, header and query values are not JSON, so a regex is enough ({{}} is not valid there)
    const addFromText = (text: string, source: string) => {
        const pattern = /\{\{([^}]+)\}\}/g;
        let match;
        while ((match = pattern.exec(text)) !== null) {
            const varName = match[1].trim();

            // Skip A8 special variables
            if (varName.startsWith('A8:') || varName.startsWith('A8.')) {
                continue;
            }

            // GitHub Issue #165: Skip ENV variables (they come from environment, not CSV)
            if (varName.toUpperCase().startsWith('ENV:')) {
                continue;
            }

            // name:type extras | steps, by the one reader (template-rules.js; old and new spellings, #30)
            const read = TemplateRules.readContent(varName);
            if (read.fx) continue;
            addVariable(read.name, read.badType === undefined ? read.dataType : 'string', source, read.chain ? { formatModifier: read.chain } : {});
        }
    };

    // Headers and query params are { key: "value" } or { key: { value, enabled } }
    const addFromKeyedValues = (values: unknown, sourcePrefix: string) => {
        if (!values || typeof values !== 'object') {
            return;
        }
        Object.entries(values as Record<string, unknown>).forEach(([key, value]) => {
            const text = typeof value === 'string' ? value
                : (value && typeof value === 'object' && typeof (value as { value?: unknown }).value === 'string')
                    ? (value as { value: string }).value
                    : JSON.stringify(value ?? '');
            addFromText(text, `${sourcePrefix}:${key}`);
        });
    };

    // Issue #130: Extract from request body using JSON-aware parser
    // This supports {{}} and {{:type}} shorthand syntax
    if (endpointConfig?.body) {
        const bodyStr = typeof endpointConfig.body === 'string' ? endpointConfig.body : JSON.stringify(endpointConfig.body);
        const jsonResult = extractVariablesFromJsonTemplate(bodyStr);

        for (const v of jsonResult.variables) {
            // Skip A8 special variables (they don't require CSV mapping)
            // GitHub Issue #165: Skip ENV variables (they come from environment, not CSV)
            // (#30: nor calculated ones, {{FX:…}}: Map never offers them, as it doesn't A8 and ENV)
            if (v.isA8Variable || v.isEnvVariable || v.isCalculated) {
                continue;
            }

            // Use resolved name (which may be inferred from JSON key)
            // GitHub Issue #175: Include formatModifier for warning filtering
            addVariable(v.resolvedName, v.dataType, 'body', {
                formatModifier: v.formatModifier,
                bodyPath: bodyContainerPath(v.jsonPath)
            });
        }
    }

    if (endpointConfig?.path) {
        addFromText(String(endpointConfig.path), 'url');
    }
    addFromKeyedValues(endpointConfig?.queryParams, 'query_param');
    addFromKeyedValues(endpointConfig?.headers, 'header');

    const variables: BatchTemplateVariable[] = [];
    variableNames.forEach((info, name) => {
        variables.push({
            name,
            mappedTo: null,
            dataType: info.dataType,
            formatModifier: info.formatModifier,
            sources: info.sources,
            bodyPath: info.bodyPath
        });
    });
    // #30: the inputs the template's steps declare (`join:@ ' ' description`): mapped to a file column like a variable,
    // checked on Validate, never sent on their own (`input`)
    for (const input of templateInputs(endpointTemplateText(endpointConfig)).inputs) {
        if (variableNames.has(input.name)) continue;
        variables.push({ name: input.name, mappedTo: null, dataType: input.type, sources: ['input'], input: true });
    }

    return variables;
}

/** The template's variables that have steps (#30), read by the run's reader: what Validate asks the app to work out. */
export function steppedVariablesOf(endpointConfig: unknown): SteppedVariable[] {
    const found: SteppedVariable[] = [];
    const add = (name: string, chain: string | undefined, dataType: string, fx = false): void => {
        if (!chain || found.some(f => f.name === name)) return;
        const mods = extractModifiersFromFormat(chain, dataType as DataType, { fx }).modifiers;
        if (mods.steps) found.push({ name, steps: mods.steps, trim: mods.applyTrim, ...(fx ? { fx: true } : {}) });
    };
    // (the body's calculated values, {{FX:…}}, too: Map leaves them out, Validate works them out)
    const config = endpointConfig as { body?: unknown } | undefined;
    if (config?.body) {
        const bodyStr = typeof config.body === 'string' ? config.body : JSON.stringify(config.body);
        for (const v of extractVariablesFromJsonTemplate(bodyStr).variables) {
            if (!v.isA8Variable && !v.isEnvVariable) add(v.resolvedName, v.formatModifier, v.dataType, !!v.isCalculated);
        }
    }
    for (const v of extractBatchTemplateVariables(endpointConfig)) add(v.name, v.formatModifier, v.dataType);
    return found;
}
