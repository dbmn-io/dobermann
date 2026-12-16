// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The list of functions (dobermann#30): every function in the issue's table, in its group, each
 * described, found by any word for it, and written with its starting values when taken.
 *   npm run test:core
 */
import * as assert from 'assert';
import {
    FORMULA_FUNCTIONS, FORMULA_GROUPS, formulaFunction, formulaFunctions, functionStarter, parseFormula, searchFormulaFunctions
} from '../../../services/formula';

describe('Formula: the list of functions', () => {
    it("has every function in the issue's table, in its group", () => {
        const table: Record<string, string[]> = {
            Text: ['trim', 'upper', 'lower', 'dropzeros', 'pad', 'first', 'last', 'replace', 'oneline', 'join', 'text', 'length'],
            Numbers: ['number', 'add', 'subtract', 'multiply', 'divide', 'pctfrom', 'round', 'floor', 'ceil'],
            Conditions: ['if'],
            Lookup: ['lookup', 'list'],
            'Reading a file': ['readnum', 'readdate']
        };
        assert.deepStrictEqual([...FORMULA_GROUPS], Object.keys(table));
        for (const g of FORMULA_GROUPS) assert.deepStrictEqual(FORMULA_FUNCTIONS.filter(f => f.group === g).map(f => f.name), table[g], g);
    });

    it('each says what it does, what it takes and gives, how it is typed, with an example that reads', () => {
        for (const f of FORMULA_FUNCTIONS) {
            assert.ok(f.label && f.description && f.takes && f.gives && f.typed.startsWith(f.name), f.name);
            const r = parseFormula(f.example.formula, { readFile: true });
            assert.ok(r.ok, `${f.name}: ${f.example.formula} ${JSON.stringify(r.problems)}`);
        }
    });

    it('is found by any word for a function: "caps", "vlookup", "decimal"', () => {
        assert.strictEqual(searchFormulaFunctions('caps')[0].name, 'upper');
        assert.strictEqual(searchFormulaFunctions('vlookup')[0].name, 'lookup');
        assert.strictEqual(searchFormulaFunctions('decimal')[0].name, 'round');
        assert.strictEqual(searchFormulaFunctions('translate')[0].name, 'lookup');
        assert.strictEqual(searchFormulaFunctions('ifblank')[0].name, 'if');
        assert.strictEqual(searchFormulaFunctions('plus')[0].name, 'add');
        assert.strictEqual(searchFormulaFunctions('sub')[0].name, 'subtract');
        assert.deepStrictEqual(searchFormulaFunctions('zzz'), []);
    });

    it("Read number and Read date are only Map's", () => {
        assert.ok(!formulaFunctions().some(f => f.mapOnly));
        assert.ok(!searchFormulaFunctions('parse').some(f => f.mapOnly));
        assert.ok(searchFormulaFunctions('parse', { readFile: true }).some(f => f.name === 'readnum'));
    });

    it('a function taken from the list is written with its starting values; ifblank is read but not offered', () => {
        assert.strictEqual(functionStarter(formulaFunction('first')!), 'first:4');
        assert.strictEqual(functionStarter(formulaFunction('replace')!), "replace:'-' ''");
        assert.strictEqual(functionStarter(formulaFunction('if')!), "if:blank ''");
        assert.strictEqual(functionStarter(formulaFunction('trim')!), 'trim');
        assert.strictEqual(formulaFunction('ifblank'), undefined);
    });
});
