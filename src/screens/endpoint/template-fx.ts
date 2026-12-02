// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * fx in the endpoint's Request Body (dobermann#30, James 2026-12-02: "bring the new editor experience to the template";
 * the agreed mock-up: fx beside each variable, fx on the toolbar in place of Modifier, "Open the formula builder…" on `|`).
 * The same builder as Map's, on the body as it stands in the editor (saved or not):
 *
 *   - the variable's chain, read as Map reads it (steppedVariablesOf): what the builder opens with;
 *   - the builder's view: no file here, so its rows are values the person types to try it on (testRows), and a list or
 *     lookup shows the values it holds after them;
 *   - Apply: the chain written into the variable's placeholder(s) (writeVariableChain, as Update Endpoint Template does).
 */
import { writeVariableChain } from '../../data-loading/template-write';
import { answerFormula, type BuilderMessage, type FormulaView } from '../../services/formula';
import type { LookupTable } from '../../services/lookup-tables/lookup-tables';
import { steppedVariablesOf } from '../../webviews/run-batch/batch-template-variables';

/** The variable's chain in this body ('' with none): what the builder opens with. */
export function templateFxChain(body: string, variable: string): string {
    const found = steppedVariablesOf({ body }).find(v => v.name === variable && !v.fx);
    return found ? found.steps : '';
}

/** The builder's view for a variable of the body, tried on the values typed (`tests`). */
export function templateFxView(m: { ask: BuilderMessage; variable: string; tests?: readonly string[]; variables?: readonly string[] }, tables: readonly LookupTable[]): FormulaView & { edit?: { text: string; select: [number, number] } } {
    const tests = (m.tests ?? []).map(String);
    return answerFormula(m.ask, {
        columns: (m.variables ?? []).filter(v => v !== m.variable),
        inputs: true,
        rows: tests.map(t => ({ values: {}, self: t })),
        tables: tables.map(t => ({ name: t.name, columns: t.columns, rows: t.rows })),
        self: true,
        selfName: m.variable,
        result: 'Sends',
        startNote: 'A value to try',
        testRows: true
    });
}

/** The body with the variable's chain written in (every placeholder of it; its type, checks and flags kept), and
 *  `blank` (fx's When blank: opt, null or neither) when given. */
export function templateFxWrite(body: string, variable: string, chain: string, blank?: '' | 'opt' | 'null'): string {
    return writeVariableChain(body, variable, chain, blank);
}
