// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Formulas (dobermann#30): the one definition the builder, Query's engine, calculated columns, Run
 * Batch's Map and templates' steps all use. Pure TypeScript: no DOM, no VS Code. This is the API other
 * code imports; keep it stable.
 *
 *     @sku | trim | upper | first:10
 *     @uom | if:blank 'EA' | upper | lookup:uom tms wms
 *     @onHand | subtract:@allocated | divide:(@onHand | add:@allocated)
 *
 * Reading (formula-parse.ts)
 *   parseFormula(text, options?)      → ParseResult: ok, chain (as far as it reads), tokens (kind + span,
 *                                       for colour), problems (span + words), incomplete (the word still
 *                                       being typed), steps (every top-level step's span), oldSpellings.
 *                                       Options: columns, tables (check names), self (may start with a
 *                                       function: Map, templates), valueStart (calculated column),
 *                                       readFile (readnum/readdate: Map), flags (a template's).
 *   parseSteps(text, options?)        → a template's step part (`| multiply:@unitPrice | round:2 | opt`):
 *                                       parseFormula with `self`. In a template `@x` is another variable.
 *   formulaCursor(text, pos, options?) → what the cursor is on: start / function / value / next, the step,
 *                                       the function and which of its values, what can go there (accepts),
 *                                       the hint, and the word being typed (from, word) for the lists.
 *   stepAt(result, pos)               → the top-level step the position is in (the table marks it).
 *   formatChain / formatStep / formatOperand / formatColumn / formatText → a formula written out.
 *
 * The functions (formula-catalogue.ts)
 *   FORMULA_FUNCTIONS, FORMULA_GROUPS, formulaFunction(name), formulaFunctions({ readFile }),
 *   searchFormulaFunctions(query, { readFile }) (any word: "caps", "vlookup", "decimal"),
 *   functionStarter(f) (a function written with its starting values), IF_TESTS, OLD_SPELLINGS.
 *
 * Working it out (formula-eval.ts)
 *   traceRow(chain, row)              → RowTrace: start, each step's ins (columns and brackets it pulls
 *                                       in), if's test, its value, a failure ("couldn't work out: " +
 *                                       failed), lookup miss / twice; the value; misses.
 *   evaluateRow(chain, row)           → { value, failed?, misses }.
 *   row: { column(name), self?, tables? }; lookupTablesByName(tables) makes `tables` from saved ones.
 *   compileFormula(chain, ctx) / compileSteps(chain, ctx) → engine Expr(s) for Query.
 *                                       ctx: { column(name) → Expr, self?, lookup?(table, from, to) →
 *                                       the engine's names }. Read number / Read date throw
 *                                       FormulaCompileError (Map only).
 *   stepExpr(step, x, args, lookup?)  → one step as its engine call: the single definition of each.
 *   formulaColumns(chain), formulaTables(chain), formulaLoop(formulas) (a loop to refuse, named).
 *   isBlankValue(v), HIDDEN_CHARACTERS: what `blank` means (the table's ¶ list).
 *
 * The builder (formula-builder.ts)
 *   analyseFormula(ask, ctx)          → FormulaView: everything the builder draws (pieces, hint, the list at the
 *                                       cursor, the step table, the list of functions) on a screen's sample rows.
 *   addFunction(text, pos, name)      → the formula with a function added after the cursor's step.
 *
 * Saved 0.5.0 steps (formula-convert.ts)
 *   stepsToFormula(start, fns, names, { valueStart? }) / calcToFormula(calc, names) → { ok, chain, text }
 *                                       or { ok: false, error } (the caller keeps the old steps).
 *   formulaToSteps(chain, ids)        → 0.5.0 steps where they say exactly the same.
 */
export * from './formula-catalogue';
export * from './formula-parse';
export * from './formula-eval';
export * from './formula-convert';
export * from './formula-builder';
