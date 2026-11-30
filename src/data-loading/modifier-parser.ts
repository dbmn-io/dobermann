// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Modifier Parser for GitHub Issue #175
 *
 * Parses modifier strings from template variables into structured modifier objects.
 *
 * SYNTAX:
 * - Colon (:) after type = FORMAT (dates only)
 * - Pipe (|) after type or format = MODIFIER
 *
 * Template Format:
 *   {{VAR:type|modifier1|modifier2}}        → Type + modifiers
 *   {{VAR:type:format|modifier1|modifier2}} → Type + format + modifiers (dates)
 *
 * The modifier portion uses pipe-delimited chains:
 *   "3-50"          → length range 3-50 chars
 *   "3-"            → min length 3 chars
 *   "-50"           → max length 50 chars
 *   ">0|rnd(2)"     → greater than 0, round to 2 decimals
 *   "upper|3-50"    → uppercase, then validate 3-50 chars
 *   "+2d"           → add 2 days (date math)
 *
 * For dates with both format and modifier:
 *   formatModifier = "iso|+2d" → format=iso, modifier=+2d
 */

import { DataType } from './types';
import {
    Modifier,
    ParsedModifiers,
    MODIFIER_TYPE_COMPATIBILITY
} from './modifier-types';
import * as templateRulesScript from '../webviews/shared/template-rules.js';
import { sharedScript } from '../utils/shared-script';
import { readTemplateSteps } from './template-steps';

/**
 * The one reader (dobermann#29): template-rules.js, which Validate's grid and the body editor load too. This file
 * gives its readings their types; it reads nothing itself.
 */
export const TemplateRules = sharedScript<typeof templateRulesScript>(templateRulesScript, 'TemplateRules');

/**
 * Parse a modifier string into structured modifier objects
 *
 * @param modifierString - The modifier portion after the type (e.g., "3-50|upper")
 * @param dataType - The data type of the variable
 * @returns Parsed modifiers with any errors
 */
export function parseModifiers(modifierString: string, dataType: DataType, opts: { fx?: boolean } = {}): ParsedModifiers {
    return checkSteps(TemplateRules.parseModifiers(modifierString, dataType), dataType, !!opts.fx);
}

/**
 * The steps read by the formula parser (the page's reader only tells a step from a rule): one it can't read is said.
 * A bare word that isn't a function (`|foo`) is an unknown modifier, as it always was, and left out; anything else
 * that can't be read stops the value (never sent without its step).
 */
function checkSteps(parsed: ParsedModifiers, dataType: DataType, fx = false): ParsedModifiers {
    if (!parsed.steps) return parsed;
    const kept: string[] = [];
    TemplateRules.splitTop(parsed.steps, '|').map(s => s.trim()).filter(Boolean).forEach((step, at) => {
        const bare = /^[a-z]+$/i.test(step);
        if (bare && dataType === 'boolean') {
            parsed.errors.push(`Boolean type does not support modifiers: ${step}`);
            return;
        }
        // (an FX: value's chain may start from an input it declares, #30: `description | upper`; any other's first step
        // is a function, so a word that is none is an unknown modifier, as it always was)
        const reading = readTemplateSteps(step, { inputStart: fx && at === 0 });
        if (reading.ok) { kept.push(step); return; }
        if (bare) {
            parsed.errors.push(`Unknown ${dataType === 'datetime' ? 'date' : dataType} modifier: ${step}`);
            parsed.modifiers = parsed.modifiers.filter(m => !(m.kind === 'step' && m.text === step));
            return;
        }
        parsed.errors.push(`${step}: ${reading.problem}`);
        kept.push(step);
    });
    parsed.steps = kept.length ? kept.join(' | ') : undefined;
    if (parsed.steps === undefined) delete parsed.steps;
    return parsed;
}

/** What `lu` is now (it was never in a release). */
export const LU_REPLACED = TemplateRules.LU_REPLACED;

/** What's said of an ifblank whose text isn't in single quotes: how to write it. */
export function ifBlankUnquoted(text: string): string {
    return TemplateRules.ifBlankUnquoted(text);
}

/**
 * `list:table[:column]`, `list:'a' 'b'` or `lookup:table:from>to` as a lookup modifier, or what is wrong with it.
 */
export function parseLookupModifier(token: string): Modifier | string {
    return TemplateRules.parseLookupModifier(token);
}

/**
 * Extract modifiers from a format modifier string: a date's format (iso, YYYY-MM-DD) apart from its rules (+2d, opt).
 */
export function extractModifiersFromFormat(
    formatModifier: string | undefined,
    dataType: DataType,
    opts: { fx?: boolean } = {}
): { formatOnly?: string; modifiers: ParsedModifiers } {
    const found = TemplateRules.extractModifiersFromFormat(formatModifier, dataType);
    return { ...found, modifiers: checkSteps(found.modifiers, dataType, !!opts.fx) };
}

/**
 * Validate that modifiers are compatible with the data type
 *
 * @param modifiers - Parsed modifiers to validate
 * @param dataType - The data type to check against
 * @returns Array of error messages (empty if valid)
 */
export function validateModifierCompatibility(
    modifiers: ParsedModifiers,
    dataType: DataType
): string[] {
    const errors: string[] = [];
    const allowedTypes = MODIFIER_TYPE_COMPATIBILITY[dataType];

    for (const modifier of modifiers.modifiers) {
        // (a lookup goes with any type: the value is looked up as text; a step changes the value before the type reads it)
        if (modifier.kind === 'lookup' || modifier.kind === 'step') continue;
        const modifierType = modifier.kind === 'dateMath' ? 'dateMath' : modifier.type;
        if (!allowedTypes.includes(modifierType)) {
            errors.push(`Modifier '${modifierType}' is not valid for type '${dataType}'`);
        }
    }

    return errors;
}

/**
 * Serialize modifiers back to string format
 *
 * Useful for debugging and displaying parsed modifiers
 */
export function serializeModifiers(modifiers: ParsedModifiers): string {
    if (modifiers.modifiers.length === 0) {
        return '';
    }

    const parts: string[] = [];

    for (const mod of modifiers.modifiers) {
        parts.push(serializeSingleModifier(mod));
    }

    return parts.join('|');
}

function serializeSingleModifier(modifier: Modifier): string {
    switch (modifier.kind) {
        case 'step':
            return modifier.text;
        case 'lookup':
            if (modifier.values) return `list:${modifier.values.map(v => `'${v}'`).join(' ')}`;
            return modifier.to !== undefined ? `lookup:${modifier.table}:${modifier.from}>${modifier.to}` : `list:${modifier.table}${modifier.from ? ':' + modifier.from : ''}`;
        case 'string':
            switch (modifier.type) {
                case 'trim':
                    return 'trim';
                case 'noTrim':
                    return 'noTrim';
                case 'upper':
                    return 'upper';
                case 'lower':
                    return 'lower';
                case 'exactLength':
                    return `${modifier.length}`;
                case 'minLength':
                    return `${modifier.min}-`;
                case 'maxLength':
                    return `-${modifier.max}`;
                case 'lengthRange':
                    return `${modifier.min}-${modifier.max}`;
            }
            break;

        case 'number':
            switch (modifier.type) {
                case 'greaterThan':
                    return `>${modifier.value}`;
                case 'greaterOrEqual':
                    return `>=${modifier.value}`;
                case 'lessThan':
                    return `<${modifier.value}`;
                case 'lessOrEqual':
                    return `<=${modifier.value}`;
                case 'integer':
                    return 'int';
                case 'round':
                    return `rnd(${modifier.decimals})`;
                case 'floor':
                    return 'floor';
                case 'ceil':
                    return 'ceil';
            }
            break;

        case 'dateMath':
            const sign = modifier.amount >= 0 ? '+' : '';
            return `${sign}${modifier.amount}${modifier.unit}`;
    }

    return '';
}
