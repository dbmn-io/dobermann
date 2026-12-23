// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Modifier Executor for GitHub Issue #175
 *
 * Applies modifiers to values - both transformations and validations.
 *
 * The order (dobermann#30, and since #29 the same on Validate, which asks template-rules.js too):
 * 1. Steps, in the order written: upper, lower, rnd(2) / round:2, floor, ceil, if:blank, lookup:…
 * 2. The type reads the result: a list or lookup (in its table), number, yes/no, date
 * 3. A date's shift (+2d)
 * 4. Its checks: >0, 3-50 (3..50), int
 */

import { DataType } from './types';
import {
    ParsedModifiers,
    ModifierResult,
    DateMathModifier,
    DateMathUnit
} from './modifier-types';
import { TemplateRules } from './modifier-parser';
import { runTemplateSteps, valueAsMapped } from './template-steps';
import type { Verdict, VerdictOptions } from '../webviews/shared/template-rules.js';

/**
 * Apply all modifiers to a value: the one verdict (template-rules.js applyModifiers), which Validate asks too.
 * Lookups go to the host's tables (template-lookups.ts) unless `opts` says otherwise.
 *
 * @param value - The raw string value from CSV
 * @param dataType - The target data type
 * @param modifiers - Parsed modifiers to apply
 * @returns Result with transformed value or error
 */
export function applyModifiers(
    value: string,
    dataType: DataType,
    modifiers: ParsedModifiers,
    opts: VerdictOptions & { row?: Readonly<Record<string, unknown>>; name?: string } = {}
): Verdict {
    try {
        const { row, name, ...rest } = opts;
        // (the steps worked out here, by the formula engine: @x is another variable of the row, as mapped)
        const steps = modifiers.steps ? (v: string) => runTemplateSteps(String(modifiers.steps), v, row ?? {}, undefined, name) : undefined;
        // (a check that names another variable, `number <=@ordered`, reads it from the same row)
        const refValue = (other: string) => (row ? valueAsMapped(row, other) : undefined);
        return TemplateRules.applyModifiers(value, dataType, modifiers, { steps, refValue, ...rest });
    } catch (error) {
        return { success: false, error: `Modifier execution error: ${error}` };
    }
}

/**
 * GitHub Issue #175: Apply date math modifier string to a Date
 * Exported utility for use by template-parser.ts for A8 variables
 *
 * @param date - The base date to modify
 * @param modifierString - The modifier string (e.g., "+4h", "-2d", "+1w")
 * @returns Modified date (returns original if modifier is invalid)
 */
export function applyDateMathToDate(date: Date, modifierString: string): Date {
    // Case-sensitive: M = months, m = minutes
    const match = modifierString.match(/^([+-])(\d+)([dwMyhm])$/);
    if (!match) {
        return date;
    }
    const mod: DateMathModifier = {
        type: 'dateMath',
        amount: parseInt(match[2], 10) * (match[1] === '+' ? 1 : -1),
        unit: match[3] as DateMathUnit
    };
    return TemplateRules.shiftDate(date, mod);
}

/**
 * Apply modifiers and return the final formatted value for JSON output
 *
 * This is a convenience function that combines modifier application with
 * final formatting for JSON template substitution.
 *
 * @param value - Raw string value from CSV
 * @param dataType - Target data type
 * @param modifiers - Parsed modifiers
 * @param formatModifier - Optional format modifier for date/datetime
 * @returns Result with final value ready for JSON substitution
 */
export function applyModifiersAndFormat(
    value: string,
    dataType: DataType,
    modifiers: ParsedModifiers,
    formatModifier?: string
): ModifierResult {
    // First apply all modifiers
    const result = applyModifiers(value, dataType, modifiers);
    if (!result.success) {
        return result;
    }

    // For date/datetime, apply format if specified
    if ((dataType === 'date' || dataType === 'datetime') && result.value instanceof Date) {
        const formatted = formatDateValue(result.value, dataType, formatModifier);
        return { success: true, value: formatted };
    }

    return result;
}

/**
 * Format a date value according to data type and format modifier
 */
function formatDateValue(date: Date, dataType: DataType, formatModifier?: string): string {
    if (dataType === 'date') {
        if (!formatModifier) {
            // Default: YYYYMMDD
            return date.getUTCFullYear().toString() +
                   (date.getUTCMonth() + 1).toString().padStart(2, '0') +
                   date.getUTCDate().toString().padStart(2, '0');
        }
        if (formatModifier.toLowerCase() === 'iso') {
            return date.toISOString().split('T')[0];
        }
        return applyFormatString(date, formatModifier);
    }

    if (dataType === 'datetime') {
        if (!formatModifier) {
            // Default: Local format without ms and Z
            return date.toISOString().replace(/\.\d{3}Z$/, '');
        }

        const modifierLower = formatModifier.toLowerCase();
        switch (modifierLower) {
            case 'iso':
                return date.toISOString();
            case 'date':
                return date.toISOString().split('T')[0];
            case 'time':
                return date.toISOString().split('T')[1].replace(/\.\d{3}Z$/, '');
            case 'local':
                return date.toISOString().replace(/\.\d{3}Z$/, '');
            default:
                return applyFormatString(date, formatModifier);
        }
    }

    return date.toISOString();
}

/**
 * Apply custom format string to date
 */
function applyFormatString(date: Date, format: string): string {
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
    // Replace longest tokens first to avoid partial matches
    const sortedTokens = Object.entries(tokens).sort((a, b) => b[0].length - a[0].length);
    for (const [token, value] of sortedTokens) {
        result = result.split(token).join(value);
    }
    return result;
}

/**
 * Check if modifiers contain any validation modifiers
 *
 * This is useful to determine if we need to run the batch validation gate.
 */
export function hasValidationModifiers(modifiers: ParsedModifiers): boolean {
    return TemplateRules.hasValidationModifiers(modifiers);
}

/**
 * Check if modifiers contain any transform modifiers
 */
export function hasTransformModifiers(modifiers: ParsedModifiers): boolean {
    if (!modifiers.applyTrim) {
        // noTrim is a transform (opt-out of default trim)
        return true;
    }

    for (const mod of modifiers.modifiers) {
        if (mod.kind === 'string') {
            if (['upper', 'lower'].includes(mod.type)) {
                return true;
            }
        }
        if (mod.kind === 'number') {
            if (['round', 'floor', 'ceil'].includes(mod.type)) {
                return true;
            }
        }
        if (mod.kind === 'dateMath' || mod.kind === 'step') {
            return true;
        }
    }
    return false;
}
