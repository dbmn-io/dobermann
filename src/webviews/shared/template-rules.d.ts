// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/** Types for template-rules.js: the one reader of a template variable's spelling, and the one verdict on a value. */
import type { DataType } from '../../data-loading/types';
import type { Modifier, ModifierResult, ParsedModifiers } from '../../data-loading/modifier-types';

/** One old spelling, and how it is written now. */
export interface SpellingConvert { old: string; now: string }

/** Everything after a variable's name and colon, read. */
export interface SuffixReading {
    type: DataType | 'list' | 'lookup';
    dataType: DataType;
    /** The rules as one pipe-separated chain (the formatModifier), whichever way they were written. */
    chain: string;
    /** Why it can't be used (every row fails on it), else null. */
    error: string | null;
    /** A `list ` or `lookup ` with no table yet: a hint while typing (error says it too, for the run). */
    unfinished: string | null;
    converts: SpellingConvert[];
    /** The whole suffix as it is written now. */
    now: string;
    /** The other variables its steps use (@name). */
    refs: string[];
    badType?: string;
    badExtra?: string;
    /** Written now: the type, its checks and its flags (`number >0 int opt`); the steps (`round:2`). */
    head?: string;
    /** Its checks (extras) as written now: `>0`, `int`, `..10`, a date's format or shift. */
    checks?: string[];
    steps?: string[];
    /** opt, null, asString, noTrim: written after the type and checks (James, 2026-12-02). */
    flags?: string[];
}

export interface A8Reading { name: string; base: string; converts: SpellingConvert[]; now: string; error: string | null; /** a sequence's: 'string' when written `sequence string` (#484) */ type?: 'string' | 'number'; /** something sent as written that may not be meant (#484) */ warning?: string }

export interface ContentReading extends SuffixReading {
    kind: 'user' | 'a8' | 'env';
    name: string;
    inferred: boolean;
    hasExplicitType: boolean;
    /** The whole content written now (the editor's convert offers this). */
    newContent: string;
    envName?: string;
    a8?: A8Reading;
    /** `{{:type}}` with no JSON key to name it. */
    keyless?: boolean;
    /** `{{FX:name:type | @x | …}}`: a calculated value, worked out from other variables, never mapped. */
    fx?: boolean;
}

export interface VerdictOptions {
    /** Leave a date unshifted (the run shifts it after its time zone). */
    keepDates?: boolean;
    /** The steps worked out (on the host: template-steps.ts), or pending while Validate waits for the host. */
    steps?: (value: string) => { value: unknown } | { failed: string } | { pending: true };
    /** A calculated value (it uses @): no checks of its own, its inputs are checked. */
    calculated?: boolean;
    /** Another variable's value in this row, for a check that names it (`number <=@ordered`). */
    refValue?: (name: string) => unknown;
}

export type Verdict = ModifierResult & { stage?: 'step' | 'type' | 'check'; notes?: string[]; pending?: boolean };

export const TYPES: string[];
export const DATA_TYPES: DataType[];
export const BOOLEAN_TRUE: string[];
export const BOOLEAN_FALSE: string[];
export const LU_REPLACED: string;
export function splitTop(text: string, sep: string): string[];
/** A placeholder's content spaced as Format writes it: `name:type extras | step | flag` (spacing only). */
export function spacedContent(content: string): string;
/** Every placeholder in a template's text spaced so (the body editor's Format). */
export function spaceTemplate(text: string): string;
/** Braces that don't pair up round a variable, each with where, why and its fix. */
export interface BraceProblem { start: number; end: number; message: string; marks: [number, number][]; fix: { title: string; start: number; end: number; text: string }; oneBrace?: string }
export function braceProblems(text: string): BraceProblem[];
/** Only the words in one brace (`{gtin}`, an error): for the path, query parameters and headers. */
export function oneBraces(text: string): BraceProblem[];
/** The first of them in one line, with its line number, for a refusal; '' when all pair up. */
export function bracesInWords(text: string): string;
export function indexOfTop(text: string, ch: string): number;
export function words(text: string): string[];
export function unquote(word: string): string;
export function refsIn(text: string): string[];
export function readSuffix(suffix: string, fx?: boolean): SuffixReading;
export function readContent(content: string, key?: string | null): ContentReading;
export function readA8(rest: string): A8Reading;
export function parseModifiers(modifierString: string, dataType: DataType): ParsedModifiers;
/** The valid values a variable's steps offer: the first list or lookup step's table and column, or its values (#30). */
export function listOffer(steps: string[] | string | undefined): { kind: 'list' | 'lookup'; table: string; from: string; to?: string; values?: string[]; keys?: string[]; filled?: true } | null;
export function extractModifiersFromFormat(formatModifier: string | undefined, dataType: DataType): { formatOnly?: string; modifiers: ParsedModifiers };
export function isModifierToken(token: string, dataType: DataType): boolean;
export function isStepToken(token: string, dataType: DataType): boolean;
export function stepText(token: string): string;
export function ifBlankUnquoted(text: string): string;
export function applyModifiers(value: string, dataType: DataType, modifiers: ParsedModifiers, opts?: VerdictOptions): Verdict;
export function blankIsFine(mods: ParsedModifiers | undefined): boolean;
/** "Blank sends OlpnId", for an empty field whose steps fill a blank; '' when they don't. */
export function blankHint(mods: ParsedModifiers | undefined): string;
export function hasValidationModifiers(mods: ParsedModifiers): boolean;
export function calendarDate(value: string): Date | null;
export function readDateTime(value: string): Date | null;
export function shiftDate(date: Date, mod: { amount: number; unit: string }): Date;
