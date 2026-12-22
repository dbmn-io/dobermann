// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #62: the rule window: one rule, written in Argot, flagged as an Error or a Warning, saved on a
 * place the caller offers (an endpoint, a System). Opened to create a rule (a key right-clicked
 * in a response, or New rule in a rules list), to change one, or to override one from above.
 *
 * When the caller has a response to hand, the rule's field offers that response's fields as
 * `@path` lines ready to use (typing @ lists them), and Try reports how many of the run's
 * responses the rule finds, without saving.
 *
 * Portable: no vscode, the modal through the screen's session.
 */
import { modalNotesError, type DbmnModalSpec, type DbmnModalResult } from '../modal.types';
import { generateResponseRuleId, reasonFor, responseMatches, ruleIsReadable, valuesFound, type ResponseRule } from '../../services/response-rules/response-rules';
import * as responseKeyAtScript from '../../webviews/shared/response-key-at.js';
import { sharedScript } from '../../utils/shared-script';

const { ruleLine, argotPath } = sharedScript<{
    ruleLine(path: string[], value: unknown): string;
    argotPath(path: string[]): string;
}>(responseKeyAtScript, 'ResponseKeyAt');

export interface RulePlaceOption { value: string; label: string; description: string }

export interface RuleWindowOptions {
    title: string;
    /** The rule as it starts: a rule being changed (its id kept), or what a right-click wrote. */
    start?: Partial<Pick<ResponseRule, 'id' | 'when' | 'reason' | 'flag' | 'enabled' | 'overrides'>>;
    /** Where it can be saved; more than one is a choice. */
    places: RulePlaceOption[];
    place?: string;
    /** A line under the title. */
    intro?: string;
    /** A response to offer the fields of. */
    sample?: unknown;
    /** Tries the rule on the run's responses: the words for under the rule. */
    tryRule?(when: string): Promise<string>;
    save(rule: ResponseRule, place: string): Promise<void>;
}

type FieldError = Error & { fieldErrors?: Record<string, string> };
function fieldError(field: string, message: string): FieldError {
    const error = new Error(message) as FieldError;
    error.fieldErrors = { [field]: message };
    return error;
}

const INTRO = 'A response this rule finds is flagged, even when the server answered 200. Write it in Argot, as in search: ' +
    'a space means and, a comma means or. Type @ for the response\'s fields.';

/** The rule as saved and where, or undefined when the person cancelled. */
export async function openRuleWindow(
    showModal: (spec: DbmnModalSpec) => Promise<DbmnModalResult>,
    options: RuleWindowOptions
): Promise<{ rule: ResponseRule; place: string } | undefined> {
    const start = options.start || {};
    const lines = options.sample === undefined ? { rules: [], paths: [] } : fieldLines(options.sample);
    let saved: { rule: ResponseRule; place: string } | undefined;
    const ruleFrom = (fields: Record<string, string>): ResponseRule => {
        const when = (fields.when || '').trim();
        if (!ruleIsReadable(when)) throw fieldError('when', 'Write what the response has, for example @success=false');
        const reason = (fields.reason || '').trim();
        if (reason && !/^@\S/.test(reason)) throw fieldError('reason', 'Name a field, starting with @, for example @messages.Description');
        return {
            id: start.id || generateResponseRuleId(),
            when,
            flag: fields.flag === 'warning' ? 'warning' : 'error',
            enabled: start.enabled ?? true,
            ...(reason ? { reason } : {}),
            ...(start.overrides ? { overrides: start.overrides } : {})
        };
    };
    const place = options.place || options.places[0]?.value || '';
    const result = await showModal({
        title: options.title,
        body: options.intro ? `${options.intro} ${INTRO}` : INTRO,
        fields: [
            {
                id: 'when', type: 'text', label: 'When the response has', value: start.when || '', autoFocus: true,
                placeholder: '@success=false',
                ...(lines.rules.length ? { suggestions: lines.rules } : {})
            },
            {
                id: 'reason', type: 'text', label: 'Reason, from (optional)', value: start.reason || '', placeholder: '@messages.Description',
                note: 'The field whose words are shown as the reason. Its name is enough: @Description finds it wherever it is.',
                ...(lines.paths.length ? { suggestions: lines.paths } : {})
            },
            {
                id: 'flag', type: 'radio', label: 'Flag it as', value: start.flag || 'error',
                options: [
                    { value: 'error', label: 'Error', description: 'It needs attention. Reprocess takes it.' },
                    { value: 'warning', label: 'Warning', description: 'It got through, and needs a look.' }
                ]
            },
            ...(options.places.length > 1
                ? [{ id: 'on', type: 'radio' as const, label: 'Save it on', value: place, options: options.places }]
                : [])
        ],
        actions: [
            { id: 'cancel', label: 'Cancel', variant: 'secondary' },
            ...(options.tryRule ? [{
                id: 'try', label: 'Try on this run', variant: 'secondary' as const,
                onSubmit: async (fields: Record<string, string>) => {
                    const rule = ruleFrom(fields);
                    throw modalNotesError({ when: await options.tryRule!(rule.when), ...reasonNote(rule, options.sample) });
                }
            }] : []),
            {
                id: 'save', label: 'Save rule', variant: 'primary',
                onSubmit: async fields => {
                    const rule = ruleFrom(fields);
                    const on = options.places.length > 1 ? (fields.on || place) : place;
                    await options.save(rule, on);
                    saved = { rule, place: on };
                }
            }
        ],
        dismissible: true,
        size: 'md',
        help: { doc: 'response-rules' }
    });
    return result.actionId === 'save' ? saved : undefined;
}

/**
 * A response's fields as rule lines (`@data.FailedCount>0`) and as paths (`@messages.Description`),
 * each once, for the window to offer. A list's items are read as the list (a rule finds a list
 * when any item matches), so `@messages.Description` covers every message.
 */
export function fieldLines(body: unknown, limit = 300): { rules: string[]; paths: string[] } {
    let value = body;
    if (typeof value === 'string') {
        try { value = JSON.parse(value); } catch { return { rules: [], paths: [] }; }
    }
    const rules = new Set<string>();
    const paths = new Set<string>();
    const walk = (node: unknown, path: string[]): void => {
        if (rules.size >= limit) return;
        if (Array.isArray(node)) {
            node.slice(0, 20).forEach(item => walk(item, path));
            return;
        }
        if (node !== null && typeof node === 'object') {
            const entries = Object.entries(node as Record<string, unknown>);
            for (const [key, child] of entries) walk(child, [...path, key]);
            return;
        }
        if (!path.length) return;
        rules.add(ruleLine(path, node));
        if (typeof node === 'string' && node.trim()) paths.add(argotPath(path));
    };
    walk(value, []);
    return { rules: [...rules], paths: [...paths] };
}

/** What Try says: how many of a run's answered responses (2xx/3xx bodies) the rule finds. */
/** Try's word on the reason: what it reads in the response the rule is made from (#62). */
export function reasonNote(rule: ResponseRule, sample: unknown): { reason?: string } {
    if (!rule.reason || sample === undefined) return {};
    const found = valuesFound(sample, rule.reason).some(value => value !== null && value !== '');
    return { reason: found ? `In this response it reads: ${reasonFor(rule, sample)}` : `${rule.reason} isn't in this response.` };
}

export function tryWords(when: string, bodies: unknown[], more = false): string {
    const found = bodies.filter(body => responseMatches(when, body)).length;
    const of = `${bodies.length}${more ? '+' : ''}`;
    if (!bodies.length) return 'This run has no answered responses to try it on.';
    if (!found) return `Finds none of the ${of} answered responses in this run.`;
    return found === bodies.length
        ? `Finds all ${of} answered responses in this run: check it doesn't flag ones that worked.`
        : `Finds ${found} of the ${of} answered responses in this run.`;
}
