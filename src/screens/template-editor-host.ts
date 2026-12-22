// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The Request Body editor's questions to its host (#30): a template's steps, fx (the formula builder's chain, view,
 * samples, Apply, + Add) and the lookup tables for its list. Moved from the endpoint editor's controller (2026-12-22)
 * so an object's variants, edited in the same editor (shared/dbmn-body-editor.js), are answered the same way.
 */
import { templateStepNotes } from '../data-loading/template-notes';
import { generateSamples } from '../data-loading/sample-values';
import { addTemplateLookupRow, refreshTemplateLookups, templateLookupTables } from '../data-loading/template-lookups';
import { templateFxChain, templateFxFunctions, templateFxView, templateFxWrite } from './endpoint/template-fx';
import type { BuilderMessage } from '../services/formula';

const message = (error: unknown) => error instanceof Error ? error.message : String(error);
type Post = (message: Record<string, unknown>) => void;

/** fx's functions, for the editor's `|` suggestions: sent when the page is ready. */
export function templateFxFunctionsMessage(): Record<string, unknown> {
    return { type: 'template.fxFunctions', functions: templateFxFunctions() };
}

/**
 * The lookup tables' names and columns, for the template editor's list / lookup types: its
 * predictive text offers them, and it marks a table or column that isn't there.
 */
export async function postLookupTables(post: Post): Promise<void> {
    try {
        const tables = await refreshTemplateLookups();
        // (with a few of each column's values, so the editor's list shows what is in it)
        post({ type: 'lookupTables', tables: tables.map(t => ({
            name: t.name,
            columns: t.columns.map(c => c.name),
            samples: Object.fromEntries(t.columns.map(c => [c.name, [...new Set(t.rows.map(r => r[c.id] ?? '').filter(v => v !== ''))].slice(0, 5)]))
        })) });
    } catch { /* the editor works without them */ }
}

/** Answers one of the editor's questions; false when the message is not one of them. */
export async function answerTemplateEditor(msg: Record<string, unknown>, post: Post): Promise<boolean> {
    switch (msg.type) {
        case 'template.checkSteps':
            // #30: a template's steps, read by the formula engine (the page only tells a step from a rule)
            post({ type: 'template.stepNotes', text: msg.text, notes: templateStepNotes(String(msg.text ?? '')) });
            break;
        // #30: fx in the Request Body (the agreed mock-up, James 2026-12-02): the variable's chain, the builder's view
        // on the values typed to try it, Apply written into the body, + Add on a list's table
        case 'template.fxSamples':
            // (#30: Generate in the formula builder: samples for the variable's type, rules and steps)
            post({
                type: 'template.fxSamples', seq: msg.seq,
                values: generateSamples({
                    dataType: String(msg.dataType ?? 'string'),
                    checks: Array.isArray(msg.checks) ? msg.checks.map(String) : [],
                    chain: String(msg.chain ?? ''),
                    have: Array.isArray(msg.have) ? msg.have.map(String) : [],
                    tables: templateLookupTables()
                })
            });
            break;
        case 'template.fxChain':
            post({ type: 'template.fxChain', seq: msg.seq, chain: templateFxChain(String(msg.body ?? ''), String(msg.variable ?? '')) });
            break;
        case 'template.fxView':
            try {
                const tables = msg.fresh ? await refreshTemplateLookups() : templateLookupTables();
                const view = templateFxView({
                    ask: (msg.ask as BuilderMessage) ?? { text: '', pos: null },
                    variable: String(msg.variable ?? ''),
                    tests: Array.isArray(msg.tests) ? msg.tests.map(String) : [],
                    variables: Array.isArray(msg.variables) ? msg.variables.map(String) : [],
                    ...(typeof msg.dataType === 'string' ? { dataType: msg.dataType } : {})
                }, tables);
                post({ type: 'template.fxView', seq: msg.seq, view });
            } catch (error) {
                post({ type: 'template.fxView', seq: msg.seq, error: message(error) });
            }
            break;
        case 'template.fxWrite':
            post({ type: 'template.fxWrite', seq: msg.seq, text: templateFxWrite(String(msg.body ?? ''), String(msg.variable ?? ''), String(msg.chain ?? ''), msg.blank === 'opt' || msg.blank === 'null' || msg.blank === '' ? msg.blank : undefined) });
            break;
        case 'template.fxAddRow':
            try {
                const added = await addTemplateLookupRow({ table: String(msg.table ?? ''), from: String(msg.from ?? ''), to: msg.to === undefined || msg.to === null ? undefined : String(msg.to), value: String(msg.value ?? ''), out: String(msg.out ?? '') });
                post({ type: 'template.fxAddRow', seq: msg.seq, ...added });
            } catch (error) {
                post({ type: 'template.fxAddRow', seq: msg.seq, ok: false, error: message(error) });
            }
            break;
        case 'getLookupTables':
            // #30: the template editor's list opens: the tables read again (one made since the endpoint opened)
            await postLookupTables(post);
            break;
        default:
            return false;
    }
    return true;
}
