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
import { answerFormula, formulaFunctions, IF_TESTS, starterOf, type BuilderMessage, type FormulaView } from '../../services/formula';
import type { LookupTable } from '../../services/lookup-tables/lookup-tables';
import { steppedVariablesOf } from '../../webviews/run-batch/batch-template-variables';

/** The variable's chain in this body ('' with none): what the builder opens with. */
export function templateFxChain(body: string, variable: string): string {
    const found = steppedVariablesOf({ body }).find(v => v.name === variable && !v.fx);
    return found ? found.steps : '';
}

/** The builder's view for a variable of the body, tried on the values typed (`tests`). */
export function templateFxView(m: { ask: BuilderMessage; variable: string; tests?: readonly string[]; variables?: readonly string[]; dataType?: string }, tables: readonly LookupTable[]): FormulaView & { edit?: { text: string; select: [number, number] } } {
    const tests = (m.tests ?? []).map(String);
    return answerFormula(m.ask, {
        columns: (m.variables ?? []).filter(v => v !== m.variable),
        inputs: true,
        rows: tests.map(t => ({ values: {}, self: t })),
        tables: tables.map(t => ({ name: t.name, columns: t.columns, rows: t.rows })),
        self: true,
        selfName: m.variable,
        ...(m.dataType ? { selfType: m.dataType } : {}),
        result: 'Sends',
        startNote: 'A value to try',
        testRows: true
    });
}

/** A function as the editor offers it after `|` (James, 2026-12-02: "auto complete needs to be fixed": the steps after a
 *  pipe are fx's functions, not the old flags and checks, which are written after the type now). */
export interface TemplateFxFunction {
    name: string; label: string; group: string; description: string; typed: string; snippet: string; tables?: true;
    /** Its values, in order, for the list a space or colon opens on each (James, 2026-12-02: "offer the options for the
     *  function we are in"): what goes there, and the choices where there are some (if's tests, readnum's ways). */
    args: { label: string; kind: string; what: string; starting: string; optional?: true; options?: { typed: string; label: string }[] }[];
    example: string;
}

/** fx's functions for the editor's `|` list, each as a Monaco snippet of what fx's Tab inserts (starterOf): text values
 *  as empty quotes with the cursor in the first, a number selected to type over. list and lookup go in as `list:` and
 *  the tables are offered next. Not the ones that read a file: there is none here. */
export function templateFxFunctions(): TemplateFxFunction[] {
    const esc = (s: string) => s.replace(/[\\$}]/g, m => '\\' + m);
    return formulaFunctions({ readFile: false }).map(f => {
        const args = f.args.map(a => ({
            label: a.label, kind: a.kind, what: a.what, starting: a.starting,
            ...(a.optional ? { optional: true as const } : {}),
            ...(a.kind === 'test' ? { options: IF_TESTS.map(t => ({ typed: t.op, label: t.words })) }
                : a.options ? { options: a.options.map(o => ({ typed: o.typed, label: o.label })) } : {})
        }));
        const base = { name: f.name, label: f.label, group: f.group, description: f.description, typed: f.typed, args,
            example: `${f.example.formula.replace(/^@\w+\s*/, '')}: ${f.example.from} → ${f.example.to}` };
        if (f.name === 'list' || f.name === 'lookup') return { ...base, snippet: f.name + ':', tables: true as const };
        const s = starterOf(f);
        const snippet = !s.select ? esc(s.insert)
            : esc(s.insert.slice(0, s.select[0])) + '${1:' + esc(s.insert.slice(s.select[0], s.select[1])) + '}' + esc(s.insert.slice(s.select[1]));
        return { ...base, snippet };
    });
}

/** The body with the variable's chain written in (every placeholder of it; its type, checks and flags kept), and
 *  `blank` (fx's When blank: opt, null or neither) when given. */
export function templateFxWrite(body: string, variable: string, chain: string, blank?: '' | 'opt' | 'null'): string {
    return writeVariableChain(body, variable, chain, blank);
}
