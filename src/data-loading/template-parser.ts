// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Template Parser for JSON variable extraction and processing
 *
 * This module handles parsing JSON templates with variable placeholders,
 * extracting variables, detecting arrays, and processing templates with CSV data.
 *
 * Issue #130: Now supports simplified template syntax:
 *   {{}}        → infers variable name from JSON key
 *   {{:type}}   → infers name from key with explicit type
 */

import { stripJsonCommentsSafe } from '../utils/json-comment-stripper';
import { BOOLEAN_FALSE, BOOLEAN_TRUE } from './boolean-words';
import { DataType } from './types';
import {
    extractVariablesFromJsonTemplate,
    resolveTemplateVariables,
    InferredVariable,
    validateNonJsonTemplate,
    TemplateValidationError,
    JsonTemplateParseResult
} from './json-template-parser';
import { extractModifiersFromFormat, TemplateRules } from './modifier-parser';
import { runTemplateSteps, valueAsMapped, withCalculated, type SteppedVariable } from './template-steps';
import { applyModifiers } from './modifier-executor';
import { refreshTemplateLookups, templateUsesLookups } from './template-lookups';
import { ParsedModifiers, ModifierResult } from './modifier-types';

// Re-export for use by other modules
export type { TemplateValidationError, InferredVariable, JsonTemplateParseResult };

/**
 * GitHub Issue #153: Sequence modifier types for nested arrays
 *
 * - 'default': One value per object scope — shared across the request root,
 *   and shared within each array element, with each element taking the next (#288)
 * - 'local': Unique within array, resets for each array instance (in-memory only)
 * - 'global': Unique per item, persisted per array path
 * - 'parent': Reuse parent element's sequence value
 */
export type SequenceModifier = 'default' | 'local' | 'global' | 'parent';

/**
 * GitHub Issue #153: Sequence context for tracking state during nested array processing
 *
 * This context is passed through template processing to enable different
 * sequence behaviors at different nesting levels.
 */
export interface SequenceContext {
    /** The parent element's sequence value (for :parent modifier) */
    parentSequence?: number;
    /** Local counters per array path (for :local modifier) - resets per array instance */
    localCounters: Map<string, number>;
    /** Current array path being processed (e.g., "orders[].items") */
    arrayPath?: string;
    /** Instance ID to distinguish between different array instances for :local */
    arrayInstanceId?: string;
}

export interface TemplateVariable {
    name: string;
    dataType: DataType;
    hasExplicitType: boolean;
    occurrences: number;
    isA8Variable?: boolean;
    /** Issue #130: Whether the name was inferred from JSON key */
    isInferred?: boolean;
    /** GitHub Issue #162: Format modifier for date/datetime types */
    formatModifier?: string;
}

/**
 * GitHub Issue #162: Timezone configuration for date/datetime processing
 */
export interface TimezoneConfig {
    /** Source timezone of the CSV data (e.g., 'Australia/Sydney', 'America/New_York') */
    sourceTimezone?: string;
    /** Target timezone for the API (e.g., 'UTC', 'America/Los_Angeles') */
    targetTimezone?: string;
}

/**
 * GitHub Issue #220: Sentinel path for top-level JSON arrays.
 * When the template is `[{...}]` (array at root), findArraysRecursive assigns this
 * constant so downstream code can handle it instead of an empty string.
 */
export const ROOT_ARRAY_PATH = '$root';

export interface ArrayInfo {
    path: string;
    isRepeatable: boolean;
    elementCount?: number;
}

export interface ParsedTemplate {
    isValid: boolean;
    variables: TemplateVariable[];
    arrays: ArrayInfo[];
    error?: string;
}

export interface ProcessingResult {
    success: boolean;
    processedJson?: string;
    error?: string;
}

/**
 * GitHub Issue #153: Extended sequence manager interface
 *
 * Supports both the standard getNextSequence and the new array-specific sequence methods
 */
export interface ExtendedSequenceManager {
    /** Get the next sequence number for an endpoint (standard behavior) */
    getNextSequence: (id: string) => Promise<number>;
    /** Get the next sequence for a specific array path (for :global modifier) */
    getNextArraySequence?: (endpointId: string, arrayPath: string) => Promise<number>;
}

/**
 * A date value as the calendar day it names, at UTC midnight (so the UTC-written output says that day): YYYY-MM-DD,
 * YYYYMMDD, or an ISO date-time (its day as written). Null for anything else: never `new Date(text)`.
 */
export function calendarDate(value: string): Date | null {
    return TemplateRules.calendarDate(value);
}

export class TemplateParser {
    // Issue #130: Updated regex to allow empty content inside {{}}
    private readonly VARIABLE_REGEX = /\{\{([^}]*)\}\}/g;
    private readonly A8_VARIABLE_REGEX = /\{\{A8:([^}]+)\}\}/gi;
    // GitHub Issue #162: Added 'datetime' type for format modifiers
    private readonly VALID_DATA_TYPES: DataType[] = ['string', 'number', 'boolean', 'date', 'datetime'];
    private readonly VALID_A8_VARIABLES = ['sequence', 'date', 'datetime'];
    // GitHub Issue #153: Valid sequence modifiers
    private readonly VALID_SEQUENCE_MODIFIERS: SequenceModifier[] = ['local', 'global', 'parent'];

    // Cache for A8:sequence value within a single request
    private sequenceCache: Map<string, number> = new Map();

    /**
     * Extract variables from a JSON body template with key inference support (Issue #130)
     *
     * This method uses JSON-aware parsing to infer variable names from keys
     * when using {{}} or {{:type}} syntax.
     *
     * @param jsonTemplate - JSON template string
     * @returns Array of template variables with resolved names
     */
    extractVariablesFromJson(jsonTemplate: string): TemplateVariable[] {
        const result = extractVariablesFromJsonTemplate(jsonTemplate);

        // Convert InferredVariable to TemplateVariable
        // GitHub Issue #162: Include formatModifier for date/datetime types
        return result.variables.map(v => ({
            name: v.resolvedName,
            dataType: v.dataType,
            hasExplicitType: v.hasExplicitType,
            occurrences: 1, // JSON-aware parser deduplicates
            isA8Variable: v.isA8Variable,
            isInferred: v.isInferred,
            formatModifier: v.formatModifier
        }));
    }

    /**
     * Validate a non-JSON template (URL, query params, headers)
     *
     * Returns errors if {{}} or {{:type}} syntax is used outside JSON context.
     *
     * @param template - Template string (URL path, query param value, header value)
     * @param contextName - Context for error messages (e.g., "URL path")
     * @returns Array of validation errors
     */
    validateNonJsonContext(template: string, contextName: string): TemplateValidationError[] {
        return validateNonJsonTemplate(template, contextName);
    }

    /**
     * Extract variables from a template (legacy method - regex-based)
     *
     * For JSON body templates, prefer extractVariablesFromJson() which
     * supports the {{}} and {{:type}} shorthand syntax.
     */
    extractVariables(template: string): TemplateVariable[] {
        const variableMap = new Map<string, TemplateVariable>();
        const matches = template.matchAll(this.VARIABLE_REGEX);

        for (const match of matches) {
            const variableDeclaration = match[1].trim();
            const { name, dataType, hasExplicitType, isA8Variable, formatModifier } = this.parseVariableDeclaration(variableDeclaration);
            
            if (!isA8Variable && !this.isValidVariableName(name)) {
                continue;
            }

            if (isA8Variable && !this.isValidA8Variable(name)) {
                continue;
            }

            const normalizedName = isA8Variable ? name : this.normalizeVariableName(name);
            
            if (variableMap.has(normalizedName)) {
                const existing = variableMap.get(normalizedName)!;
                existing.occurrences++;
            } else {
                variableMap.set(normalizedName, {
                    name: normalizedName,
                    dataType,
                    hasExplicitType,
                    occurrences: 1,
                    isA8Variable,
                    ...(formatModifier ? { formatModifier } : {})
                });
            }
        }

        return Array.from(variableMap.values());
    }

    /**
     * Detect arrays in a JSON template
     */
    detectArrays(template: string): ArrayInfo[] {
        try {
            const parsed = JSON.parse(template);
            const arrays: ArrayInfo[] = [];
            
            this.findArraysRecursive(parsed, arrays);
            
            return arrays;
        } catch (error) {
            return [];
        }
    }

    /**
     * Parse a complete JSON template
     *
     * Issue #130: Now uses JSON-aware parsing to support {{}} and {{:type}} syntax
     */
    parseTemplate(template: string): ParsedTemplate {
        // Validate JSON structure
        try {
            JSON.parse(template);
        } catch (error) {
            return {
                isValid: false,
                variables: [],
                arrays: [],
                error: `Invalid JSON: ${error}`
            };
        }

        // Issue #130: Use JSON-aware extraction for full support of {{}} syntax
        const jsonResult = extractVariablesFromJsonTemplate(template);

        // Check for validation errors from JSON-aware parser
        if (jsonResult.errors.length > 0) {
            const firstError = jsonResult.errors[0];
            // Format error message to match expected format for backward compatibility
            let errorMessage = firstError.message;
            if (firstError.type === 'INVALID_TYPE' && firstError.pattern) {
                // Extract the invalid type from the error message for backward compatibility
                const typeMatch = firstError.message.match(/Unknown type '([^']+)'/);
                if (typeMatch) {
                    errorMessage = `Invalid data type: ${typeMatch[1]}. Supported types: ${this.VALID_DATA_TYPES.join(', ')}`;
                }
            }
            return {
                isValid: false,
                variables: [],
                arrays: [],
                error: errorMessage
            };
        }

        // Convert to TemplateVariable format
        // GitHub Issue #162: Include formatModifier for date/datetime types
        const variables = jsonResult.variables.map(v => ({
            name: v.resolvedName,
            dataType: v.dataType,
            hasExplicitType: v.hasExplicitType,
            occurrences: 1,
            isA8Variable: v.isA8Variable,
            isInferred: v.isInferred,
            formatModifier: v.formatModifier
        }));
        
        // Check for invalid data types
        const invalidTypes = variables
            .filter(v => v.hasExplicitType && !this.VALID_DATA_TYPES.includes(v.dataType))
            .map(v => v.dataType);
            
        if (invalidTypes.length > 0) {
            return {
                isValid: false,
                variables: [],
                arrays: [],
                error: `Invalid data type: ${invalidTypes[0]}. Supported types: ${this.VALID_DATA_TYPES.join(', ')}`
            };
        }

        // Detect arrays
        const arrays = this.detectArrays(template);

        return {
            isValid: true,
            variables,
            arrays
        };
    }

    /**
     * Process a template with CSV data
     */
    /**
     * Get required variables for runtime prompting (excluding A8 variables)
     */
    getRequiredVariablesForPrompt(template: string): TemplateVariable[] {
        const parsed = this.parseTemplate(template);
        if (!parsed.isValid) {
            return [];
        }
        
        // Return only non-A8 variables that need user input
        return parsed.variables.filter(variable => !variable.isA8Variable);
    }

    /**
     * Process template with runtime variables when no CSV file is provided
     * GitHub Issue #153: Added sequenceContext parameter for nested array sequence modifiers
     */
    async processTemplateWithRuntimeVariables(
        template: string,
        runtimeVariables: Record<string, string>,
        endpointId?: string,
        sequenceManager?: ExtendedSequenceManager,
        sequenceContext?: SequenceContext
    ): Promise<ProcessingResult> {
        return this.processTemplateAsync(template, runtimeVariables, undefined, endpointId, sequenceManager, sequenceContext);
    }

    /**
     * Synchronous version for backwards compatibility (no A8 variables)
     * GitHub Issue #162: Added timezoneConfig parameter
     */
    processTemplate(
        template: string,
        csvRow: Record<string, string>,
        repeatConfig?: Record<string, number>,
        timezoneConfig?: TimezoneConfig
    ): ProcessingResult {
        try {
            // Parse the template to get structure
            const parsed = this.parseTemplate(template);
            if (!parsed.isValid) {
                return {
                    success: false,
                    error: parsed.error
                };
            }

            // Placeholders by where they are, as the async version finds them: the new spelling (#30) as well as the old
            const jsonResult = extractVariablesFromJsonTemplate(template);
            const missingColumns = jsonResult.variables
                .filter(v => !v.isA8Variable && !v.isEnvVariable && !v.isCalculated)
                .map(v => v.resolvedName)
                .filter(name => !(name in csvRow));
            if (missingColumns.length > 0) {
                return {
                    success: false,
                    error: `Missing CSV column: ${missingColumns[0]}`
                };
            }

            const conversions: { variable: InferredVariable; value: any }[] = [];
            csvRow = this.rowWithCalculated(jsonResult.variables, csvRow);
            for (const variable of [...jsonResult.variables].sort((a, b) => a.position.start - b.position.start)) {
                // A8 variables are left as they are in this synchronous version, for later processing
                if (variable.isA8Variable) {
                    conversions.push({ variable, value: variable.originalPattern });
                    continue;
                }
                if (variable.isEnvVariable) {
                    const envKey = `ENV:${variable.envVariableName}`;
                    const env = envKey in csvRow ? csvRow[envKey] : variable.envVariableName ? csvRow[variable.envVariableName] : undefined;
                    if (env === undefined) return { success: false, error: `Missing environment variable: ${variable.envVariableName}` };
                    conversions.push({ variable, value: env });
                    continue;
                }
                const value = csvRow[variable.resolvedName];
                let converted = this.convertValue(value, variable.dataType, variable.formatModifier, timezoneConfig, csvRow, !!variable.isCalculated, variable.resolvedName);
                if (converted && typeof converted === 'object' && converted.__nullValue) {
                    converted = null;
                } else if (converted === null && (variable.dataType !== 'string' || variable.formatModifier)) {
                    return {
                        success: false,
                        error: this.lastConvertError
                            ? `${variable.resolvedName}: ${this.lastConvertError}`
                            : `Invalid ${variable.dataType} value: ${value} for variable ${variable.resolvedName}`
                    };
                }
                conversions.push({ variable, value: converted });
            }

            let processedTemplate = this.assemble(template, conversions);

            // Handle array repetition if configured
            if (repeatConfig) {
                processedTemplate = this.processArrayRepetition(processedTemplate, repeatConfig);
            }

            // GitHub Issue #175: Post-process to remove keys with __OMIT_KEY__ markers
            processedTemplate = this.removeOmittedKeys(processedTemplate);

            // Validate the final JSON
            JSON.parse(processedTemplate);

            return {
                success: true,
                processedJson: processedTemplate
            };
        } catch (error) {
            return {
                success: false,
                error: `Template processing error: ${error}`
            };
        }
    }

    /**
     * One string value of a template json-generator fills itself (a header with lines inside it), worked out as
     * processTemplateAsync works out a flat template's: each variable's steps, type and checks (convertValue), asString,
     * opt and null. That path filled values by their type only, so `pad`, `asString` and `if:@a=@b 'OK'` were lost there
     * (2026-12-17). `{ omit: true }`: an `opt` left blank. null: none of this value's own (an A8 or ENV value, a
     * calculated one, or a name the row hasn't): the caller fills it as before. A value its rules refuse throws, as
     * the flat path stops the request.
     */
    fillNestedValue(key: string, text: string, row: Record<string, string>, timezoneConfig?: TimezoneConfig): { value: unknown } | { omit: true } | null {
        if (!text.includes('{{')) return null;
        const json = JSON.stringify({ [key]: text });
        const read = extractVariablesFromJsonTemplate(json);
        // (read alone, the value can't see the template's other variables: @ordered_qty is the row's)
        const errors = read.errors.filter(e => { const m = /^No variable called (\S+)$/.exec(e.message); return !(m && m[1] in row); });
        if (errors.length || !read.variables.length) return null;
        // (a calculated value is in the row once withTemplateCalculated has worked it out: the generator does that for each row)
        if (read.variables.some(v => v.isA8Variable || v.isEnvVariable || !(v.resolvedName in row))) return null;
        const conversions: { variable: InferredVariable; value: any }[] = [];
        for (const variable of [...read.variables].sort((a, b) => a.position.start - b.position.start)) {
            const raw = row[variable.resolvedName];
            let value = this.convertValue(raw, variable.dataType, variable.formatModifier, timezoneConfig, row, !!variable.isCalculated, variable.resolvedName);
            if (value && typeof value === 'object' && value.__nullValue) value = null;
            // (only a value that is the whole JSON value can drop its key: `opt` inside "PRE-{{part|opt}}" is just empty)
            else if (value && typeof value === 'object' && value.__omitKey && text.trim() !== variable.originalPattern) value = '';
            else if (value === null && (variable.dataType !== 'string' || variable.formatModifier)) {
                throw new Error(this.lastConvertError
                    ? `${variable.resolvedName}: ${this.lastConvertError}`
                    : `Invalid ${variable.dataType} value: ${raw} for variable ${variable.resolvedName}`);
            }
            conversions.push({ variable, value });
        }
        const filled = JSON.parse(this.removeOmittedKeys(this.assemble(json, conversions))) as Record<string, unknown>;
        return Object.prototype.hasOwnProperty.call(filled, key) ? { value: filled[key] } : { omit: true };
    }

    /** The last template withTemplateCalculated read, and its variables: the generator asks once per row. */
    private calculatedRead?: { template: string; variables: InferredVariable[] };

    /**
     * A row with a whole template's calculated values ({{FX:…}}) worked out in it, for the generator, which fills a
     * template with an array a piece at a time: each piece then finds its FX value, and @name reads one, wherever in
     * the template it is written (2026-12-26: they went out as the raw "{{FX:…}}"). A template with none: the row.
     */
    withTemplateCalculated(template: string, row: Record<string, string>): Record<string, string> {
        if (!template || !/\{\{\s*fx\s*:/i.test(template)) return row;
        if (this.calculatedRead?.template !== template) {
            let variables: InferredVariable[] = [];
            try { variables = extractVariablesFromJsonTemplate(stripJsonCommentsSafe(template)).variables; } catch { variables = []; }
            this.calculatedRead = { template, variables };
        }
        return this.rowWithCalculated(this.calculatedRead.variables, row);
    }

    /** The row with the template's calculated values ({{FX:…}}) worked out in it, so @name reads them (#30). */
    private rowWithCalculated(variables: InferredVariable[], csvRow: Record<string, string>): Record<string, string> {
        const fx: SteppedVariable[] = [];
        for (const v of variables) {
            if (!v.isCalculated || fx.some(f => f.name === v.resolvedName)) continue;
            const steps = extractModifiersFromFormat(v.formatModifier, v.dataType, { fx: true }).modifiers.steps;
            if (steps) fx.push({ name: v.resolvedName, steps, trim: true, fx: true });
        }
        if (!fx.length) return csvRow;
        const filled = withCalculated(fx, csvRow);
        return Object.fromEntries(Object.entries(filled).map(([k, v]) => [k, v === null || v === undefined ? '' : String(v)]));
    }

    /**
     * The template with each variable's value in place, by the positions the parser found (old and new spellings
     * alike, #30): a typed value that is the whole JSON value is written raw (`5`, `true`, `null`), text is escaped
     * into its string, and a key whose value is left out (`opt`) is marked for removeOmittedKeys.
     */
    private assemble(template: string, conversions: { variable: InferredVariable; value: any }[]): string {
    // Build the result string in a single pass using ORIGINAL template positions
    let processedTemplate = '';
    let lastEnd = 0;

    for (const { variable, value } of conversions) {
        // Add the part of original template before this variable
        processedTemplate += template.substring(lastEnd, variable.position.start);

        // GitHub Issue #175: Handle omitKey marker for |opt modifier
        if (value && typeof value === 'object' && value.__omitKey) {
            // Use a special marker that we'll clean up later
            const omitMarker = `__OMIT_KEY_${variable.resolvedName}__`;
            processedTemplate += omitMarker;
            lastEnd = variable.position.end;
            continue;
        }

        // Check if the pattern is the ENTIRE quoted value: `": "{{...}}"`
        // This means: the character before is `"`, the character after is `"`,
        // AND the `"` before is immediately after `: ` (allowing whitespace)
        const charBefore = variable.position.start > 0 ? template[variable.position.start - 1] : '';
        const charAfter = variable.position.end < template.length ? template[variable.position.end] : '';
        const isDirectlyQuoted = charBefore === '"' && charAfter === '"';

        // Check if this is the entire value (not concatenated with other text)
        // Look backwards from the opening quote to find `:` followed by optional whitespace
        let isEntireValue = false;
        if (isDirectlyQuoted) {
            let checkPos = variable.position.start - 2; // Skip the opening quote
            // Skip whitespace
            while (checkPos >= 0 && /\s/.test(template[checkPos])) {
                checkPos--;
            }
            // Check if we find a colon
            isEntireValue = checkPos >= 0 && template[checkPos] === ':';
        }

        // GitHub Issue #175: Handle null values from |null modifier
        // null must be output as JSON null, not the string "null"
        if (value === null) {
            // Check if we're in a simple quoted context: "{{VAR}}" where we can output JSON null
            // processedTemplate should end with " and the next char should be "
            if (processedTemplate.endsWith('"') && charAfter === '"') {
                // Remove the opening quote and output JSON null
                processedTemplate = processedTemplate.slice(0, -1);
                processedTemplate += 'null';
                // Skip the closing quote
                lastEnd = variable.position.end + 1;
            } else {
                // Concatenated context - output string "null" (edge case)
                processedTemplate += 'null';
                lastEnd = variable.position.end;
            }
        } else if (isEntireValue && variable.hasExplicitType && variable.dataType !== 'string'
            // GitHub Issue #185: |asString forces string output — skip raw JSON path
            && !(variable.formatModifier && variable.formatModifier.split('|').some((p: string) => p.toLowerCase() === 'asstring'))
        ) {
            // For typed non-string values that are the entire value: replace "{{...}}" with raw JSON value
            // e.g., "{{A8:sequence}}" -> 123 (number)
            // Remove the opening quote by trimming processedTemplate
            processedTemplate = processedTemplate.slice(0, -1);
            processedTemplate += JSON.stringify(value);
            // Skip the closing quote by advancing lastEnd
            lastEnd = variable.position.end + 1;
        } else {
            // For string values, concatenated values, or untyped values:
            // Just replace {{...}} with the raw string value
            // e.g., "PRE-{{SKU}}" -> "PRE-TEST123"
            // Escape special JSON characters since value is inside a JSON string context
            // (JSON.stringify's own escaping: quotes, backslashes and control characters such as a tab)
            const escapedValue = JSON.stringify(String(value)).slice(1, -1);
            processedTemplate += escapedValue;
            lastEnd = variable.position.end;
        }
    }

    // Add any remaining part of the template after the last variable
    processedTemplate += template.substring(lastEnd);
        return processedTemplate;
    }

    /**
     * GitHub Issue #175: Remove keys with __OMIT_KEY__ markers from JSON
     *
     * This handles the |opt modifier by removing entire key-value pairs
     * where the value was empty.
     */
    private removeOmittedKeys(jsonString: string): string {
        // Pattern to match: "keyName": "__OMIT_KEY_xxx__" with optional trailing comma
        // Also handles: "__OMIT_KEY_xxx__" with optional trailing comma (for values in arrays)
        const omitPattern = /,?\s*"[^"]+"\s*:\s*"__OMIT_KEY_[^"]+__"\s*,?/g;

        let result = jsonString.replace(omitPattern, (match) => {
            // If the match has comma on both sides, keep one comma
            const hasLeadingComma = match.trimStart().startsWith(',');
            const hasTrailingComma = match.trimEnd().endsWith(',');

            if (hasLeadingComma && hasTrailingComma) {
                return ',';
            }
            return '';
        });

        // Clean up any double commas or trailing commas before } or ]
        result = result.replace(/,\s*,/g, ',');
        result = result.replace(/,\s*}/g, '}');
        result = result.replace(/,\s*]/g, ']');
        result = result.replace(/{\s*,/g, '{');
        result = result.replace(/\[\s*,/g, '[');

        return result;
    }

    /**
     * Asynchronous version with A8 variable support
     *
     * Issue #130: Now supports {{}} and {{:type}} syntax through JSON-aware parsing
     * GitHub Issue #153: Added sequenceContext parameter for nested array sequence modifiers
     */
    async processTemplateAsync(
        template: string,
        csvRow: Record<string, string>,
        repeatConfig?: Record<string, number>,
        endpointId?: string,
        sequenceManager?: ExtendedSequenceManager,
        sequenceContext?: SequenceContext,
        timezoneConfig?: TimezoneConfig
    ): Promise<ProcessingResult> {
        try {
            // Clear sequence cache for new request (only if no context - context means nested processing)
            if (!sequenceContext) {
                this.sequenceCache.clear();
            }

            // `lu`: the lookup tables read again, so an edit made a moment ago counts
            if (templateUsesLookups(template)) await refreshTemplateLookups();

            // Issue #130: Use JSON-aware parsing for full {{}} support
            const jsonResult = extractVariablesFromJsonTemplate(template);

            // Check for parsing errors
            if (jsonResult.errors.length > 0) {
                return {
                    success: false,
                    error: jsonResult.errors[0].message
                };
            }

            // Check for missing CSV columns (excluding A8 variables and ENV variables)
            // GitHub Issue #165: ENV variables are resolved from environment, not CSV
            const missingColumns = jsonResult.variables
                // (a calculated value, {{FX:…}}, is never mapped: its inputs are, #30)
                .filter(v => !v.isA8Variable && !v.isEnvVariable && !v.isCalculated)
                .map(v => v.resolvedName)
                .filter(name => !(name in csvRow));

            if (missingColumns.length > 0) {
                return {
                    success: false,
                    error: `Missing CSV column: ${missingColumns[0]}`
                };
            }

            // Issue #130: Replace variables using position-based replacement
            // Sort by position ascending to build result string from start to end
            const sortedVars = [...jsonResult.variables].sort((a, b) => a.position.start - b.position.start);

            // First, compute all converted values (the calculated ones, {{FX:…}}, worked out into the row first: @name reads them)
            const conversions: { variable: InferredVariable; value: any }[] = [];
            csvRow = this.rowWithCalculated(jsonResult.variables, csvRow);

            // GitHub Issue #153: Determine if we're in an array context
            const isInArray = sequenceContext?.arrayPath !== undefined;

            // GitHub Issue #288: the number every plain {{A8:sequence}} in this
            // call shares when it runs inside an array element. The generators
            // make one call per element, so this scopes it to the element.
            const elementSequence: { value?: number } = {};

            for (const variable of sortedVars) {
                let convertedValue: any;

                if (variable.isA8Variable) {
                    // Process A8 variables - only if sequenceManager is provided
                    // If no sequenceManager, leave A8 variables unchanged for later processing
                    if (!sequenceManager) {
                        // Keep the original pattern - will be processed later
                        convertedValue = variable.originalPattern;
                    } else {
                        // (a value's steps after it, `A8:sequence | pad:5`, run on the number drawn; date shifts
                        //  `|+4h` stay with the value: James, 2026-12-16)
                        const { name: a8Name, steps: a8Steps } = splitA8Steps(variable.resolvedName);
                        // GitHub Issue #153: Pass sequence context for modifier support
                        convertedValue = await this.processA8Variable(
                            a8Name,
                            endpointId,
                            sequenceManager,
                            isInArray,
                            sequenceContext,
                            elementSequence
                        );
                        if (convertedValue === null) {
                            return {
                                success: false,
                                error: `Failed to process A8 variable: ${variable.resolvedName}`
                            };
                        }
                        if (a8Steps) {
                            const ran = runTemplateSteps(a8Steps, String(convertedValue), csvRow);
                            if ('failed' in ran) return { success: false, error: `${variable.resolvedName}: ${ran.failed}` };
                            convertedValue = ran.value;
                        }
                    }
                } else if (variable.isEnvVariable) {
                    // GitHub Issue #165: Process ENV variables - look up from environment variables in csvRow
                    // ENV variables are passed through csvRow with ENV: prefix during batch execution
                    const envKey = `ENV:${variable.envVariableName}`;
                    if (envKey in csvRow) {
                        convertedValue = csvRow[envKey];
                    } else if (variable.envVariableName && variable.envVariableName in csvRow) {
                        // Fallback: check if the env variable name itself is in csvRow
                        convertedValue = csvRow[variable.envVariableName];
                    } else {
                        // ENV variable not found - this should have been caught before execution
                        return {
                            success: false,
                            error: `Missing environment variable: ${variable.envVariableName}`
                        };
                    }
                } else {
                    // Process regular CSV variables - use resolved name to look up value
                    // GitHub Issue #162: Pass formatModifier and timezoneConfig for date/datetime types
                    const value = csvRow[variable.resolvedName];
                    convertedValue = this.convertValue(value, variable.dataType, variable.formatModifier, timezoneConfig, csvRow, !!variable.isCalculated, variable.resolvedName);

                    // GitHub Issue #175: Handle intentional null from |null modifier
                    // __nullValue marker means the modifier system intentionally returned null
                    if (convertedValue && typeof convertedValue === 'object' && convertedValue.__nullValue) {
                        // Convert marker back to actual null for JSON serialization
                        convertedValue = null;
                    }
                    // GitHub Issue #175: Handle actual conversion errors (null without marker)
                    else if (convertedValue === null && (variable.dataType !== 'string' || variable.formatModifier)) {
                        return {
                            success: false,
                            error: this.lastConvertError
                                ? `${variable.resolvedName}: ${this.lastConvertError}`
                                : `Invalid ${variable.dataType} value: ${value} for variable ${variable.resolvedName}`
                        };
                    }
                }

                conversions.push({ variable, value: convertedValue });
            }

            let processedTemplate = this.assemble(template, conversions);

            // Handle array repetition if configured
            if (repeatConfig) {
                processedTemplate = this.processArrayRepetition(processedTemplate, repeatConfig);
            }

            // GitHub Issue #175: Post-process to remove keys with __OMIT_KEY__ markers
            processedTemplate = this.removeOmittedKeys(processedTemplate);

            // Validate the final JSON
            JSON.parse(processedTemplate);

            return {
                success: true,
                processedJson: processedTemplate
            };
        } catch (error) {
            return {
                success: false,
                error: `Template processing error: ${error}`
            };
        }
    }

    /**
     * Suggest data type based on variable name
     */
    suggestDataType(variableName: string): DataType {
        const name = variableName.toUpperCase();
        
        // Number patterns
        if (name.includes('QUANTITY') || name.includes('QTY') || 
            name.includes('COUNT') || name.includes('AMOUNT') ||
            name.includes('PRICE') || name.includes('COST') ||
            name.includes('TOTAL') || name.includes('SUM')) {
            return 'number';
        }
        
        // Boolean patterns
        if (name.includes('ACTIVE') || name.includes('ENABLED') || 
            name.includes('FLAG') || name.includes('IS_') ||
            name.includes('HAS_') || name.includes('CAN_')) {
            return 'boolean';
        }
        
        // Date patterns
        if (name.includes('DATE') || name.includes('TIME') ||
            name.includes('TIMESTAMP') || name.includes('CREATED') ||
            name.includes('UPDATED') || name.includes('MODIFIED')) {
            return 'date';
        }
        
        // Default to string
        return 'string';
    }

    /**
     * Validate variable name
     */
    isValidVariableName(name: string): boolean {
        if (!name || name.trim() === '') {
            return false;
        }
        
        const trimmed = name.trim();
        
        // Variable names cannot start with a number or a dot
        if (/^[0-9.]/.test(trimmed)) {
            return false;
        }
        
        // Variable names can contain alphanumeric characters, spaces, hyphens, underscores and
        // dots — a variable may be named after a dotted source column, `{{location.gln}}`
        // (Run Batch "Update Endpoint Template", GitHub Issue #308).
        const validPattern = /^[a-zA-Z0-9\s\-_.]+$/;
        return validPattern.test(trimmed);
    }

    /**
     * Normalize variable name - preserves original case
     */
    normalizeVariableName(name: string): string {
        return name.trim(); // Preserve original case for accurate matching
    }

    /**
     * Check if A8 variable name is valid
     */
    isValidA8Variable(name: string): boolean {
        if (!name.startsWith('A8:')) {
            return false;
        }
        
        const variableType = name.substring(3).toLowerCase();
        return this.VALID_A8_VARIABLES.includes(variableType);
    }

    /**
     * Get data type for A8 variable
     */
    private getA8VariableType(variableType: string): DataType {
        const type = variableType.toLowerCase();
        switch (type) {
            case 'sequence':
                return 'number';
            case 'date':
            case 'datetime':
                return 'string';
            default:
                return 'string';
        }
    }

    /**
     * A system value outside a body: `{{A8:date…}}` and `{{A8:datetime…}}` in a header, with the same formats and date
     * maths as in a body (James, 2026-12-10: a header's {{A8:datetime}} was sent as typed). Null for any other (a
     * sequence counts per request, and a run's headers are filled once).
     */
    async systemValue(variableName: string): Promise<string | null> {
        if (!/^A8:/i.test(variableName)) return null;
        // Read by the one reader, as a body's is: `A8:date iso +2d` is `A8:date:iso|+2d` (a header written with a
        // space was sent as typed; James, 2026-12-11)
        const read = extractVariablesFromJsonTemplate(JSON.stringify({ value: `{{A8:${variableName.slice(3)}}}` })).variables[0];
        const resolved = read ? read.resolvedName : `A8:${variableName.slice(3)}`;
        const base = resolved.slice(3).split(/[:|]/)[0].trim().toLowerCase();
        if (base !== 'date' && base !== 'datetime') return null;
        const value = await this.processA8Variable(`A8:${resolved.slice(3)}`);
        return value === null || value === undefined ? null : String(value);
    }

    /**
     * Process A8 variable and return its value
     * GitHub Issue #140: Support format specifiers like A8:datetime:iso or A8:datetime:YYYY-MM-DD
     * GitHub Issue #153: Support sequence modifiers like A8:sequence:local, A8:sequence:global, A8:sequence:parent
     * GitHub Issue #175: Support date math modifiers like A8:datetime|+4h, A8:date|+2d
     */
    private async processA8Variable(
        variableName: string,
        endpointId?: string,
        sequenceManager?: ExtendedSequenceManager,
        isInArray: boolean = false,
        sequenceContext?: SequenceContext,
        elementSequence?: { value?: number }
    ): Promise<any> {
        if (!variableName.startsWith('A8:')) {
            return null;
        }

        // GitHub Issue #175: Extract pipe-separated date math modifier first
        // e.g., "A8:datetime|+4h" → fullType="datetime", dateMathMod="+4h"
        // e.g., "A8:datetime:iso|+2d" → fullType="datetime:iso", dateMathMod="+2d"
        let fullType = variableName.substring(3); // Remove "A8:" prefix
        let dateMathMod: string | undefined;

        const pipeIndex = fullType.indexOf('|');
        if (pipeIndex !== -1) {
            dateMathMod = fullType.substring(pipeIndex + 1);
            fullType = fullType.substring(0, pipeIndex);
        }

        const parts = fullType.split(':');
        const baseType = parts[0].toLowerCase();

        let now = new Date();

        // GitHub Issue #175: Apply date math modifier using shared utility
        // (#484: several shifts add up, `|+1d|+4h`; only the first was read, and with it the rest dropped)
        if (dateMathMod && (baseType === 'date' || baseType === 'datetime')) {
            const { applyDateMathToDate } = await import('./modifier-executor');
            for (const shift of dateMathMod.split('|').map(s => s.trim()).filter(Boolean)) now = applyDateMathToDate(now, shift);
        }

        switch (baseType) {
            case 'sequence':
                return await this.processSequenceVariable(
                    parts,
                    endpointId,
                    sequenceManager,
                    isInArray,
                    sequenceContext,
                    elementSequence
                );

            case 'date':
                // GitHub Issue #140: Support format specifiers for date
                const dateFormat = parts.length > 1 ? parts.slice(1).join(':') : undefined;
                if (dateFormat) {
                    // A date's `iso` is the date, 2026-02-17, as a column's `date iso` is; the whole timestamp is
                    // `datetime iso` (it was sent as the timestamp; James, 2026-12-11)
                    if (dateFormat.toLowerCase() === 'iso') return now.toISOString().split('T')[0];
                    return this.formatDateTime(now, dateFormat);
                }
                // Default: Return date in YYYYMMDD format
                return now.getUTCFullYear().toString() +
                       (now.getUTCMonth() + 1).toString().padStart(2, '0') +
                       now.getUTCDate().toString().padStart(2, '0');

            case 'datetime':
                // GitHub Issue #140: Support format specifiers for datetime
                // NEW DEFAULT: UTC time without milliseconds and Z
                const datetimeFormat = parts.length > 1 ? parts.slice(1).join(':') : undefined;
                if (datetimeFormat) {
                    return this.formatDateTime(now, datetimeFormat);
                }
                // Default: Local format (UTC time without ms and Z)
                return now.toISOString().replace(/\.\d{3}Z$/, '');

            default:
                return null;
        }
    }

    /**
     * GitHub Issue #153: Process sequence variable with modifier support
     *
     * Modifiers:
     * - (none/default): One value per object scope — the request root, or one array element (#288)
     * - :local - Unique within array, resets for each array instance
     * - :global - Unique per item, persisted per array path
     * - :parent - Reuse parent element's sequence value
     */
    private async processSequenceVariable(
        parts: string[],
        endpointId?: string,
        sequenceManager?: ExtendedSequenceManager,
        isInArray: boolean = false,
        sequenceContext?: SequenceContext,
        elementSequence?: { value?: number }
    ): Promise<number | string | null> {
        if (!endpointId || !sequenceManager) {
            return null;
        }

        // Parse modifier and optional type from parts
        // Format: sequence[:modifier][:type]
        // Examples: "sequence", "sequence:local", "sequence:global:number"
        const { modifier, outputType } = this.parseSequenceModifier(parts);

        let sequenceValue: number;

        switch (modifier) {
            case 'local':
                // GitHub Issue #153: Local modifier - unique within array, resets per array instance
                sequenceValue = this.getLocalSequence(sequenceContext);
                break;

            case 'global':
                // GitHub Issue #153: Global modifier - persisted per array path
                sequenceValue = await this.getGlobalArraySequence(
                    endpointId,
                    sequenceManager,
                    sequenceContext
                );
                break;

            case 'parent':
                // GitHub Issue #153: Parent modifier - inherit parent's sequence
                sequenceValue = this.getParentSequence(sequenceContext, endpointId);
                break;

            default:
                // Default behavior - one value per scope: the request at the
                // root, each array element inside an array (#288)
                sequenceValue = await this.getDefaultSequence(
                    endpointId,
                    sequenceManager,
                    isInArray,
                    elementSequence
                );
        }

        // (#484: `{{A8:sequence string}}` sends the number as text)
        return outputType && outputType.toLowerCase() === 'string' ? String(sequenceValue) : sequenceValue;
    }

    /**
     * GitHub Issue #153: Parse sequence modifier from variable parts
     *
     * Handles formats like:
     * - ["sequence"] -> { modifier: 'default', outputType: undefined }
     * - ["sequence", "local"] -> { modifier: 'local', outputType: undefined }
     * - ["sequence", "global", "number"] -> { modifier: 'global', outputType: 'number' }
     */
    private parseSequenceModifier(parts: string[]): { modifier: SequenceModifier; outputType?: string } {
        if (parts.length === 1) {
            return { modifier: 'default' };
        }

        const secondPart = parts[1].toLowerCase();

        // Check if second part is a modifier
        if (this.VALID_SEQUENCE_MODIFIERS.includes(secondPart as SequenceModifier)) {
            return {
                modifier: secondPart as SequenceModifier,
                outputType: parts.length > 2 ? parts[2] : undefined
            };
        }

        // Second part is not a modifier, it might be a type (backward compatibility)
        return {
            modifier: 'default',
            outputType: parts[1]
        };
    }

    /**
     * GitHub Issue #153: Get local sequence value (resets per array instance)
     */
    private getLocalSequence(sequenceContext?: SequenceContext): number {
        if (!sequenceContext) {
            // No context - return 1 as first local sequence
            return 1;
        }

        // Build a key that includes the array instance ID to track local counter
        const localKey = sequenceContext.arrayInstanceId || sequenceContext.arrayPath || 'default';

        // Get and increment the local counter for this array instance
        const currentValue = sequenceContext.localCounters.get(localKey) || 0;
        const nextValue = currentValue + 1;
        sequenceContext.localCounters.set(localKey, nextValue);

        return nextValue;
    }

    /**
     * GitHub Issue #153: Get global array sequence value (persisted per array path)
     */
    private async getGlobalArraySequence(
        endpointId: string,
        sequenceManager: ExtendedSequenceManager,
        sequenceContext?: SequenceContext
    ): Promise<number> {
        const arrayPath = sequenceContext?.arrayPath || 'default';

        // Use the extended method if available
        if (sequenceManager.getNextArraySequence) {
            return await sequenceManager.getNextArraySequence(endpointId, arrayPath);
        }

        // Fallback: use regular sequence with array path suffix in cache
        const cacheKey = `${endpointId}:arraySeq:${arrayPath}`;

        // For global, we don't cache - each call gets a new sequence
        // The persistence happens in the sequenceManager
        return await sequenceManager.getNextSequence(endpointId);
    }

    /**
     * GitHub Issue #153: Get parent sequence value (inherit from parent)
     */
    private getParentSequence(sequenceContext?: SequenceContext, endpointId?: string): number {
        if (sequenceContext?.parentSequence !== undefined) {
            return sequenceContext.parentSequence;
        }

        // Fallback: If no parent sequence, try to get from cache (global sequence)
        if (endpointId && this.sequenceCache.has(endpointId)) {
            return this.sequenceCache.get(endpointId)!;
        }

        // Last resort: return 0 to indicate no parent
        return 0;
    }

    /**
     * GitHub Issue #153 / #288: plain {{A8:sequence}} — one number per scope.
     *
     * - At the root of a request, every occurrence shares the request's number.
     * - Inside an array, every occurrence in ONE element shares that element's
     *   number, and each element draws a fresh one:
     *     OriginalOrderId 22, GPCMessageID 22   (root)
     *     Line 1: both fields 23
     *     Line 2: both fields 24
     *
     * This used to draw a new number at every occurrence inside an array, so
     * two fields on the same line got two different numbers.
     * `elementSequence` lives for one processTemplateAsync call, and the
     * generators make one call per array element.
     */
    private async getDefaultSequence(
        endpointId: string,
        sequenceManager: ExtendedSequenceManager,
        isInArray: boolean,
        elementSequence?: { value?: number }
    ): Promise<number> {
        if (isInArray) {
            if (elementSequence?.value !== undefined) {
                return elementSequence.value;
            }
            const elementValue = await sequenceManager.getNextSequence(endpointId);
            if (elementSequence) {
                elementSequence.value = elementValue;
            }
            return elementValue;
        }

        // Root: shared across the whole request (may be pre-seeded by the generator)
        if (this.sequenceCache.has(endpointId)) {
            return this.sequenceCache.get(endpointId)!;
        }

        const sequenceValue = await sequenceManager.getNextSequence(endpointId);
        this.sequenceCache.set(endpointId, sequenceValue);
        return sequenceValue;
    }

    /**
     * GitHub Issue #153: Create a new sequence context for nested array processing
     */
    public createSequenceContext(options?: Partial<SequenceContext>): SequenceContext {
        return {
            parentSequence: options?.parentSequence,
            localCounters: options?.localCounters || new Map<string, number>(),
            arrayPath: options?.arrayPath,
            arrayInstanceId: options?.arrayInstanceId
        };
    }

    /**
     * GitHub Issue #153: Clear the sequence cache
     * Used when processing nested arrays to reset per-request caching
     */
    public clearSequenceCache(): void {
        this.sequenceCache.clear();
    }

    /**
     * GitHub Issue #153: Set a value in the sequence cache
     * Used to pre-cache parent sequence values so root-level {{A8:sequence}} matches :parent
     */
    public setSequenceCache(key: string, value: number): void {
        this.sequenceCache.set(key, value);
    }

    /**
     * GitHub Issue #153: Create a child sequence context for nested arrays
     *
     * @param parentContext - The parent context to inherit from
     * @param parentSequenceValue - The parent's sequence value to pass down
     * @param arrayPath - The current array path
     * @param instanceId - Unique identifier for this array instance
     */
    public createChildSequenceContext(
        parentContext: SequenceContext | undefined,
        parentSequenceValue: number,
        arrayPath: string,
        instanceId?: string
    ): SequenceContext {
        return {
            parentSequence: parentSequenceValue,
            // Create fresh local counters for this array instance
            localCounters: new Map<string, number>(),
            arrayPath,
            arrayInstanceId: instanceId || `${arrayPath}_${Date.now()}`
        };
    }

    /**
     * GitHub Issue #140: Format datetime with named presets or custom format strings
     */
    private formatDateTime(date: Date, format: string): string {
        // Check for named presets first (case-insensitive)
        switch (format.toLowerCase()) {
            case 'local':
                // UTC time without milliseconds and Z suffix
                return date.toISOString().replace(/\.\d{3}Z$/, '');
            case 'iso':
                // Full ISO 8601 with milliseconds and Z
                return date.toISOString();
            case 'date':
                // Date only: YYYY-MM-DD
                return date.toISOString().split('T')[0];
            case 'time':
                // Time only: HH:mm:ss
                return date.toISOString().split('T')[1].replace(/\.\d{3}Z$/, '');
        }

        // Check if it's a custom format string (contains format tokens)
        if (/YYYY|YY|MM|DD|HH|hh|mm|ss|SSS/.test(format)) {
            return this.applyFormatString(date, format);
        }

        // Unknown format - return default local format
        return date.toISOString().replace(/\.\d{3}Z$/, '');
    }

    /**
     * GitHub Issue #140: Apply custom format string to date
     * Tokens: YYYY, YY, MM, DD, HH, hh, mm, ss, SSS, A, Z
     */
    private applyFormatString(date: Date, format: string): string {
        const tokens: Record<string, string> = {
            'YYYY': date.getUTCFullYear().toString(),
            'YY': date.getUTCFullYear().toString().slice(-2),
            'MM': (date.getUTCMonth() + 1).toString().padStart(2, '0'),
            'DD': date.getUTCDate().toString().padStart(2, '0'),
            'HH': date.getUTCHours().toString().padStart(2, '0'),
            'hh': ((date.getUTCHours() % 12) || 12).toString().padStart(2, '0'),
            'mm': date.getUTCMinutes().toString().padStart(2, '0'),
            'ss': date.getUTCSeconds().toString().padStart(2, '0'),
            'SSS': date.getUTCMilliseconds().toString().padStart(3, '0'),
            'A': date.getUTCHours() >= 12 ? 'PM' : 'AM',
            'Z': 'Z'
        };

        let result = format;
        // Replace longest tokens first to avoid partial matches (e.g., YYYY before YY)
        const sortedTokens = Object.entries(tokens).sort((a, b) => b[0].length - a[0].length);
        for (const [token, value] of sortedTokens) {
            result = result.split(token).join(value);
        }
        return result;
    }

    /**
     * Escape special regex characters in variable names
     */
    private escapeRegex(str: string): string {
        return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    /**
     * One `{{…}}` declaration, by the one reader (template-rules.js). `dataType` keeps the whole spec as it always
     * has ("string|opt", "date:iso|+2d"), as JsonGenerator reads it; the type alone is `baseType`, the rules `chain`.
     */
    private parseVariableDeclaration(declaration: string): {
        name: string;
        dataType: DataType;
        hasExplicitType: boolean;
        isA8Variable: boolean;
        formatModifier?: string;
    } {
        const read = TemplateRules.readContent(declaration);
        if (read.kind === 'a8') {
            const a8Type: DataType = read.a8?.type === 'string' ? 'string' : this.getA8VariableType(read.a8?.base || '');
            return { name: read.name, dataType: a8Type, hasExplicitType: true, isA8Variable: true };
        }
        if (read.kind === 'env' || !read.hasExplicitType) {
            return { name: read.name, dataType: 'string', hasExplicitType: false, isA8Variable: false, formatModifier: read.chain || undefined };
        }
        const colon = declaration.indexOf(':');
        return {
            name: read.name,
            dataType: declaration.substring(colon + 1).trim() as DataType,
            hasExplicitType: true,
            isA8Variable: false,
            formatModifier: read.chain || undefined
        };
    }

    private findArraysRecursive(
        obj: any, 
        arrays: ArrayInfo[], 
        currentPath: string = ''
    ): void {
        if (Array.isArray(obj)) {
            // GitHub Issue #220: Use ROOT_ARRAY_PATH sentinel for top-level arrays
            const effectivePath = currentPath || ROOT_ARRAY_PATH;
            arrays.push({
                path: effectivePath,
                isRepeatable: obj.length > 0, // Empty arrays are not repeatable by default
                elementCount: obj.length
            });

            // Process array elements
            if (obj.length > 0) {
                this.findArraysRecursive(obj[0], arrays, `${effectivePath}[]`);
            }
        } else if (obj && typeof obj === 'object') {
            for (const [key, value] of Object.entries(obj)) {
                const newPath = currentPath ? `${currentPath}.${key}` : key;
                this.findArraysRecursive(value, arrays, newPath);
            }
        }
    }

    /**
     * Convert a value to the target data type
     * GitHub Issue #162: Added formatModifier and timezoneConfig parameters for date/datetime types
     * GitHub Issue #175: Added modifier support for string and number types
     *
     * @param value - The string value from CSV
     * @param dataType - Target data type
     * @param formatModifier - Optional format/modifier string (e.g., '3-50|upper', '>0|rnd(2)')
     * @param timezoneConfig - Optional timezone configuration for source/target conversion
     * @returns The converted value, or { value, omitKey } for opt modifier, or null for errors
     */
    /** Why the last value convertValue gave back null could not be converted, when the modifiers said (lu). */
    private lastConvertError?: string;

    private convertValue(value: string, dataType: DataType, formatModifier?: string, timezoneConfig?: TimezoneConfig, row: Readonly<Record<string, unknown>> = {}, calculated = false, name?: string): any {
        this.lastConvertError = undefined;
        // dobermann#29: the one verdict (template-rules.js), the one Validate asks: steps as written, then the type
        // reads the value, then its checks. A rule written wrong is left out here and marked in the editor; a broken
        // list, lookup, ifblank or step stops the row (a code sent unchecked is worse than a row that stops).
        const { formatOnly, modifiers } = extractModifiersFromFormat(formatModifier, dataType, { fx: calculated });
        const blocking = modifiers.errors.find(e => !/^(Unknown (string |number |date )?modifier|Boolean type does not support|Invalid length range|Round decimals)/.test(e));
        if (blocking) {
            this.lastConvertError = blocking;
            return null;
        }
        if (modifiers.errors.length > 0) {
            console.warn(`[TemplateParser] Modifier parse errors: ${modifiers.errors.join(', ')}`);
        }
        // (a calculated value, {{FX:…}}, has no checks of its own: its inputs are checked, #30)
        // (the same field written with no steps sends the value looked up, not the match picked for it elsewhere)
        if (name && !modifiers.steps) value = valueAsMapped({ ...row, [name]: value }, name) as string;
        const verdict = applyModifiers(value ?? '', dataType, modifiers, { keepDates: true, row, calculated, name });
        if (!verdict.success) {
            // (a value its type can't read, with no rules: the run's own words, "Invalid number value: …")
            if (verdict.stage !== 'type') this.lastConvertError = verdict.error;
            return null;
        }
        if (verdict.omitKey) return { __omitKey: true };
        // (null from |null on a blank: a marker, so it is told from a value that couldn't be converted)
        if (verdict.value === null) return { __nullValue: true };
        if ((dataType === 'date' || dataType === 'datetime') && verdict.value instanceof Date) {
            // A date is the calendar day it names, read by its parts (2026-11-25: `new Date(text)` read 05/01/2024
            // US-style); a datetime as written, in UTC unless it names a zone. Then the time zones, the shift (+2d)
            // and the format (iso, YYYY-MM-DD…)
            let date = this.convertTimezone(verdict.value, timezoneConfig?.sourceTimezone, timezoneConfig?.targetTimezone);
            for (const mod of modifiers.modifiers) {
                if (mod.kind === 'dateMath') date = TemplateRules.shiftDate(date, mod);
            }
            return dataType === 'date' ? this.formatDateValue(date, formatOnly) : this.formatDateTimeValue(date, formatOnly);
        }
        return verdict.value;
    }

    /**
     * GitHub Issue #162: Convert date from source timezone to target timezone
     *
     * @param date - The Date object (representing a moment in time)
     * @param sourceTimezone - The timezone the original value was in (e.g., 'Australia/Sydney')
     * @param targetTimezone - The timezone to convert to (e.g., 'UTC')
     * @returns Date object adjusted for the target timezone
     */
    private convertTimezone(date: Date, sourceTimezone?: string, targetTimezone?: string): Date {
        // If no timezone conversion needed, return as-is
        if (!sourceTimezone && !targetTimezone) {
            return date;
        }

        // Default to UTC if not specified
        const source = sourceTimezone || 'UTC';
        const target = targetTimezone || 'UTC';

        // If source and target are the same, no conversion needed
        if (source === target) {
            return date;
        }

        try {
            // Get the offset for source timezone at this date
            // This approach works by getting the formatted date string in each timezone
            // and calculating the difference

            // Format the date in the source timezone to get its local representation
            const sourceFormatter = new Intl.DateTimeFormat('en-US', {
                timeZone: source,
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: false
            });

            // Format the date in the target timezone
            const targetFormatter = new Intl.DateTimeFormat('en-US', {
                timeZone: target,
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: false
            });

            // Get the parts in target timezone
            const targetParts = targetFormatter.formatToParts(date);
            const getPart = (parts: Intl.DateTimeFormatPart[], type: string) =>
                parts.find(p => p.type === type)?.value || '0';

            const year = parseInt(getPart(targetParts, 'year'));
            const month = parseInt(getPart(targetParts, 'month')) - 1; // JS months are 0-indexed
            const day = parseInt(getPart(targetParts, 'day'));
            const hour = parseInt(getPart(targetParts, 'hour'));
            const minute = parseInt(getPart(targetParts, 'minute'));
            const second = parseInt(getPart(targetParts, 'second'));

            // Create a new date representing the same moment in the target timezone
            // We use UTC to avoid double-conversion
            return new Date(Date.UTC(year, month, day, hour, minute, second));
        } catch (error) {
            // If timezone conversion fails (e.g., invalid timezone name), return original
            console.warn(`[TemplateParser] Timezone conversion failed from ${source} to ${target}:`, error);
            return date;
        }
    }

    /**
     * GitHub Issue #162: Format a date value according to the format modifier
     *
     * @param date - The Date object to format
     * @param formatModifier - Optional format modifier
     * @returns Formatted date string
     *
     * Default (no modifier): YYYYMMDD (e.g., "20240104")
     * :iso - YYYY-MM-DD (e.g., "2024-01-04")
     * Custom format - Uses applyFormatString (e.g., "DD-MM-YYYY" -> "04-01-2024")
     */
    private formatDateValue(date: Date, formatModifier?: string): string {
        if (!formatModifier) {
            // Default: YYYYMMDD format (matches A8:date)
            return date.getUTCFullYear().toString() +
                   (date.getUTCMonth() + 1).toString().padStart(2, '0') +
                   date.getUTCDate().toString().padStart(2, '0');
        }

        // Named preset: iso
        if (formatModifier.toLowerCase() === 'iso') {
            return date.toISOString().split('T')[0]; // YYYY-MM-DD
        }

        // Custom format string
        return this.applyFormatString(date, formatModifier);
    }

    /**
     * GitHub Issue #162: Format a datetime value according to the format modifier
     *
     * @param date - The Date object to format
     * @param formatModifier - Optional format modifier
     * @returns Formatted datetime string
     *
     * Default (no modifier): Local format without ms/Z (e.g., "2024-01-04T14:30:00")
     * :iso - Full ISO 8601 (e.g., "2024-01-04T14:30:00.000Z")
     * :date - Date portion only (e.g., "2024-01-04")
     * :time - Time portion only (e.g., "14:30:00")
     * Custom format - Uses applyFormatString
     */
    private formatDateTimeValue(date: Date, formatModifier?: string): string {
        if (!formatModifier) {
            // Default: Local format without milliseconds and Z
            return date.toISOString().replace(/\.\d{3}Z$/, '');
        }

        const modifierLower = formatModifier.toLowerCase();

        switch (modifierLower) {
            case 'iso':
                // Full ISO 8601 with milliseconds and Z
                return date.toISOString();

            case 'date':
                // Date portion only: YYYY-MM-DD
                return date.toISOString().split('T')[0];

            case 'time':
                // Time portion only: HH:mm:ss
                return date.toISOString().split('T')[1].replace(/\.\d{3}Z$/, '');

            case 'local':
                // Explicit local format (same as default)
                return date.toISOString().replace(/\.\d{3}Z$/, '');

            default:
                // Custom format string
                return this.applyFormatString(date, formatModifier);
        }
    }

    private processArrayRepetition(template: string, repeatConfig: Record<string, number>): string {
        try {
            const parsed = JSON.parse(template);
            
            for (const [arrayPath, repetitions] of Object.entries(repeatConfig)) {
                this.repeatArrayAtPath(parsed, arrayPath, repetitions);
            }
            
            return JSON.stringify(parsed, null, 2);
        } catch (error) {
            throw new Error(`Array repetition processing failed: ${error}`);
        }
    }

    private repeatArrayAtPath(obj: any, path: string, repetitions: number): void {
        const pathParts = path.split('.');
        let current = obj;
        
        // Navigate to the parent of the array
        for (let i = 0; i < pathParts.length - 1; i++) {
            const part = pathParts[i].replace('[]', '');
            if (current && typeof current === 'object' && part in current) {
                current = current[part];
                if (Array.isArray(current) && current.length > 0) {
                    current = current[0];
                }
            } else {
                return; // Path not found
            }
        }
        
        // Get the array to repeat
        const arrayKey = pathParts[pathParts.length - 1];
        if (current && typeof current === 'object' && arrayKey in current) {
            const array = current[arrayKey];
            if (Array.isArray(array) && array.length > 0) {
                const originalElement = array[0];
                const repeatedElements = Array(repetitions).fill(null).map(() => 
                    JSON.parse(JSON.stringify(originalElement))
                );
                current[arrayKey] = repeatedElements;
            }
        }
    }
}

/**
 * An A8 value's name and the steps written after it: `A8:sequence | pad:5` is `A8:sequence` then `pad:5`. A date's
 * shifts (`A8:datetime|+4h`) are part of its name, as before; a step is a part starting with a word and a colon.
 */
export function splitA8Steps(resolvedName: string): { name: string; steps: string } {
    const parts = resolvedName.split('|');
    const at = parts.findIndex((p, i) => i > 0 && /^\s*[a-z]+:/i.test(p));
    if (at < 0) return { name: resolvedName.trim(), steps: '' };
    return { name: parts.slice(0, at).join('|').trim(), steps: parts.slice(at).join('|').trim() };
}
