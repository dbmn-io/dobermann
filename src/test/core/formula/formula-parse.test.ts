// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Reading a formula (dobermann#30): every example in the issue, the four marks, brackets one level
 * deep, a comma read as a space, every mistake's words, a word still being typed, if's tests, lookup,
 * a chain from its own value (Map, templates), a template's flags, the old `ifblank`, and what the
 * cursor is on.
 *   npm run test:core
 */
import * as assert from 'assert';
import {
    formatChain, formulaCursor, parseFormula, parseSteps, stepAt,
    type FormulaChain, type ParseOptions, type ParseResult, type TokenKind
} from '../../../services/formula';

const COLUMNS = ['sku', 'uom', 'onHand', 'allocated', 'unitCost', 'status', 'description', 'lot number'];
const TABLES = [{ name: 'uom', columns: ['tms', 'wms', 'label'] }, { name: 'status', columns: ['wms', 'erp'] }];
const OPTS: ParseOptions = { columns: COLUMNS, tables: TABLES };

const read = (text: string, o: ParseOptions = OPTS): ParseResult => parseFormula(text, o);
const good = (text: string, o: ParseOptions = OPTS): FormulaChain => {
    const r = read(text, o);
    assert.ok(r.ok, `${text}: ${JSON.stringify(r.problems)} ${JSON.stringify(r.incomplete)}`);
    return r.chain!;
};
/** The one mistake a formula has: its words and the text it underlines. */
const mistake = (text: string, o: ParseOptions = OPTS): { message: string; at: string } => {
    const r = read(text, o);
    assert.ok(!r.ok, `${text} should not read`);
    assert.ok(r.problems.length >= 1, `${text}: no mistake (incomplete: ${JSON.stringify(r.incomplete)})`);
    return { message: r.problems[0].message, at: text.slice(r.problems[0].start, r.problems[0].end) };
};
const kinds = (text: string, o: ParseOptions = OPTS): [string, TokenKind][] => read(text, o).tokens.map(t => [t.text, t.kind]);
/** Steps without where they were typed, to compare by what they are. */
const bare = (c: FormulaChain): unknown => JSON.parse(JSON.stringify(c, (k, v) => (k === 'start' && typeof v === 'number') || k === 'end' || k === 'text' ? undefined : v));

describe('Formula: reading', () => {
    it("reads every example in dobermann#30, and writes each back as typed", () => {
        const examples = [
            '@sku | trim | upper | first:10',
            "@uom | if:blank 'EA' | upper | lookup:uom tms wms",
            '@onHand | subtract:@allocated | multiply:@unitCost | round:2',
            "@onHand | subtract:@allocated | if:<50 'Reorder' 'OK'",
            '@onHand | subtract:@allocated | divide:(@onHand | add:@allocated)'
        ];
        for (const text of examples) assert.strictEqual(formatChain(good(text)), text);
        const c = good('@onHand | subtract:@allocated | divide:(@onHand | add:@allocated)');
        assert.deepStrictEqual(bare(c), {
            start: { kind: 'column', name: 'onHand' },
            steps: [
                { fn: 'subtract', other: { kind: 'column', name: 'allocated' } },
                { fn: 'divide', other: { kind: 'bracket', chain: { start: { kind: 'column', name: 'onHand' }, steps: [{ fn: 'add', other: { kind: 'column', name: 'allocated' } }] } } }
            ]
        });
    });

    it('the mock-up\'s examples read too', () => {
        for (const text of [
            "@status | if:='On hold' @allocated @onHand",
            "@sku | trim | upper | join:@ ' / ' @uom",
            "@sku | trim | upper | replace:'-' '' | first:10",
            "@description | oneline | if:blank 'No description' | first:20",
            "@status | if:='Available' 'Y' 'N'",
            '@sku | trim | upper | last:7'
        ]) good(text);
        good('@unitCost | readnum:currency | multiply:1.1 | round:2', { ...OPTS, readFile: true });
        good('@description | readdate:dd/mm/yyyy', { ...OPTS, readFile: true });
    });

    it('colours each piece by what it is: column, function, text, number, test, name, mark', () => {
        assert.deepStrictEqual(kinds("@uom | if:blank 'EA' | lookup:uom tms wms"), [
            ['@uom', 'column'], ['|', 'mark'], ['if', 'function'], [':', 'mark'], ['blank', 'test'], ["'EA'", 'text'],
            ['|', 'mark'], ['lookup', 'function'], [':', 'mark'], ['uom', 'name'], ['tms', 'name'], ['wms', 'name']
        ]);
        assert.deepStrictEqual(kinds('@onHand | if:>=@allocated 1 0'), [
            ['@onHand', 'column'], ['|', 'mark'], ['if', 'function'], [':', 'mark'], ['>=', 'test'], ['@allocated', 'column'], ['1', 'number'], ['0', 'number']
        ]);
        assert.deepStrictEqual(kinds('@sku | first:x'), [['@sku', 'column'], ['|', 'mark'], ['first', 'function'], [':', 'mark'], ['x', 'error']]);
    });

    it('a name with spaces in double quotes; text with a space, and a quote written twice', () => {
        const c = good("@\"lot number\" | replace:'it''s' 'a b'");
        assert.deepStrictEqual(c.start, { kind: 'column', name: 'lot number', start: 0, end: 13 });
        assert.deepStrictEqual(bare(c), { start: { kind: 'column', name: 'lot number' }, steps: [{ fn: 'replace', from: "it's", to: 'a b' }] });
        assert.strictEqual(formatChain(c), "@\"lot number\" | replace:'it''s' 'a b'");
    });

    it('a comma typed from habit is read as a space', () => {
        assert.deepStrictEqual(bare(good("@sku | replace:'-', ''")), bare(good("@sku | replace:'-' ''")));
        assert.deepStrictEqual(bare(good("@status | if:='On hold', @allocated, @onHand")), bare(good("@status | if:='On hold' @allocated @onHand")));
        assert.deepStrictEqual(bare(good('@uom | lookup:uom, tms, wms')), bare(good('@uom | lookup:uom tms wms')));
    });

    it('numbers: whole, decimal, negative; names and functions any case', () => {
        const c = good('@onHand | multiply:-1.5 | ROUND:0 | Upper');
        assert.deepStrictEqual(bare(c), { start: { kind: 'column', name: 'onHand' }, steps: [
            { fn: 'multiply', other: { kind: 'number', value: -1.5 } }, { fn: 'round', places: 0 }, { fn: 'upper' }] });
        assert.deepStrictEqual(good('@SKU').start, { kind: 'column', name: 'sku', start: 0, end: 4 });
    });

    it('brackets go wherever a column can: a value, if\'s test, Then and Otherwise, the start', () => {
        good('@onHand | add:(@allocated | multiply:2)');
        good('@onHand | if:>(@allocated | add:10) (@onHand | subtract:1) 0');
        good('(@onHand | add:@allocated) | divide:2');
        // (a bracket may start from a typed value)
        good('@onHand | divide:(100 | subtract:@allocated)');
    });

    it('a bracket inside a bracket is refused, pointing to a calculated column', () => {
        assert.deepStrictEqual(mistake('@onHand | add:(@onHand | add:(@allocated | add:1))'),
            { message: "Brackets can't go inside brackets. Make the inner sum a calculated column.", at: '(' });
    });

    it("a function's colon can be left out: a space starts its values, and tidy is the text with the colon written (James, 2026-12-11)", () => {
        const cases: [string, string][] = [
            ["@sku | join @ '-' '11'", "@sku | join:@ '-' '11'"],
            ["@sku | join   @ @uom | trim", "@sku | join:@ @uom | trim"],
            ['@onHand | round 2 | add 1', '@onHand | round:2 | add:1'],
            ["@uom | list 'EA' 'CS' | join '-' @", "@uom | list:'EA' 'CS' | join:'-' @"],
            ['@onHand | add (@allocated | multiply 2)', '@onHand | add:(@allocated | multiply:2)'],
            ["@sku | join @ '-' '11' | first:3", "@sku | join:@ '-' '11' | first:3"]
        ];
        for (const [typed, kept] of cases) {
            const r = read(typed);
            assert.ok(r.ok, `${typed}: ${JSON.stringify(r.problems)} ${JSON.stringify(r.incomplete)}`);
            assert.strictEqual(r.tidy, kept, typed);
            // (it reads as the text with its colons does)
            assert.strictEqual(formatChain(r.chain!), formatChain(good(kept)), typed);
            assert.strictEqual(read(kept).tidy, undefined, kept);
        }
        // (nothing after the name, or the next step: no colon to write; round's value can be left out)
        for (const text of ['@onHand | round | add:1', '@onHand | round ', '@sku | trim | upper']) assert.strictEqual(read(text).tidy, undefined, text);
        // (a function that takes no values still wants its | before what follows)
        assert.deepStrictEqual(mistake('@sku | trim upper'), { message: 'Put | before the next function', at: 'upper' });
        // (a value it needs, left out, is still said)
        assert.ok(mistake('@sku | join | trim').message.startsWith('join needs its Values: as many as you like'));
    });

    it("join takes any number of values; @ alone is the value so far (James, 2026-12-11)", () => {
        for (const text of ["@uom | join:'ACAU-' @", "@uom | join:@ '12' '-' 14 'get ready'", "@uom | join:@ '11'", "@sku | join:@ ' ' @uom", '@sku | join:@ @uom @ (@uom | upper)']) {
            assert.strictEqual(formatChain(good(text)), text, text);
        }
        const step = good("@uom | join:'ACAU-' @ 14 @sku").steps[0];
        assert.deepStrictEqual(step.fn === 'join' && step.parts.map(p => p.kind), ['text', 'self', 'number', 'column']);
        assert.deepStrictEqual(kinds("@uom | join:'A' @ @sku"), [['@uom', 'column'], ['|', 'mark'], ['join', 'function'], [':', 'mark'], ["'A'", 'text'], ['@', 'column'], ['@sku', 'column']]);
        // (typed without the colon too)
        assert.strictEqual(read("@uom | join 'ACAU-' @").tidy, "@uom | join:'ACAU-' @");
        // (no @ alone: a mistake that says both ways to write it, never the value assumed in front)
        assert.deepStrictEqual(mistake("@sku | join:'-' '11'"), { message: "join needs @ for the value so far. In front: join:@ '-' '11'   On the end: join:'-' '11' @", at: "join:'-' '11'" });
        assert.ok(mistake("@sku | join ' ' @uom | trim").message.startsWith('join needs @ for the value so far'));
        // (@ alone anywhere else still wants a column's name)
        assert.ok(!read('@onHand | add:@ | trim').ok);
    });

    it("a bare word after a list's quoted values is the next function with its | left out, not one of the values (James, 2026-12-11)", () => {
        assert.deepStrictEqual(mistake("@uom | list:'EA' 'CS' join"), { message: 'Put | before the next function', at: 'join' });
        const c = formulaCursor("@uom | list:'EA' 'CS' joi", 25, OPTS);
        assert.deepStrictEqual([c.place, c.word, c.from], ['next', 'joi', 22]);
        assert.deepStrictEqual(mistake('@onHand | round:2 trim'), { message: 'Put | before the next function', at: 'trim' });
        assert.strictEqual(formulaCursor('@onHand | round 2 tri', 21, OPTS).place, 'next');
        // (a table's name is still a bare word)
        good('@uom | list:uom tms');
    });

    it('every mistake says what to type', () => {
        const cases: [string, string, string, ParseOptions?][] = [
            ['sku | trim', 'Start with a column: type @ to pick one', 'sku'],
            ["'EA' | trim", 'Start with a column: type @ to pick one', "'EA'"],
            ['@price | trim', 'No column called price', '@price'],
            ['@sku trim', 'Put | before the next function', 'trim'],
            ['@sku | | trim', 'A function name goes after |', '|'],
            ['@sku | trim)', 'Nothing opens this bracket', ')'],
            ['@sku | add:()', 'Nothing to work out inside the brackets', '()'],
            ['@sku | (@uom | trim)', 'A function goes after |. Brackets go inside one: | divide:(…)', '(@uom | trim)'],
            ['@sku | @uom', 'A function goes after |. A column goes inside one: | add:@uom', '@uom'],
            ['@sku | shout | trim', 'No function called shout', 'shout'],
            ['@sku | readnum:currency', "Read number is only in Run Batch's Map", 'readnum'],
            ["@sku | join:@ ' ' uom", "Put @ before a column's name, or single quotes round text", 'uom'],
            ["@sku | if:=EA 'x'", "Put @ before a column's name, or single quotes round text", 'EA'],
            ['@sku | lookup:units tms wms', 'No lookup table called units. There are: uom, status', 'units'],
            ['@sku | lookup:uom tms erp', 'uom has no column called erp. It has: tms, wms, label', 'erp'],
            ["@sku | lookup:'uom' tms wms", "A lookup table's name is written as it is, with no quotes or @: uom", "'uom'"],
            ['@sku | lookup:uom @sku=', "The table's column goes first: column=@sku", '@sku='],
            ['@sku | first:(@onHand | add:1)', "Count can't be worked out in brackets: it is a number", '(@onHand | add:1)'],
            ['@sku | replace:- x', "Text goes in single quotes: '-'", '-'],
            ['@sku | replace:@uom', 'Replace is text, in single quotes', '@uom'],
            ['@sku | first:two', 'Count is a number', 'two'],
            ['@sku | first:0', 'Count is a whole number, 1 or more', '0'],
            ['@sku | round:1.5', 'Places is a whole number, 0 or more', '1.5'],
            ['@sku | readdate:yyyymmdd', 'Written as is one of: dd/mm/yyyy, mm/dd/yyyy, yyyy/mm/dd, iso, unix, excel', 'yyyymmdd', { ...OPTS, readFile: true }],
            ['@sku | trim:2', 'trim takes no values', '2'],
            ['@sku | first:2 3', 'first takes 1 value', '3'],
            ["@sku | if:blank 'a' 'b' 'c'", 'if takes 3 values', "'c'"],
            ['@sku | first | upper', 'first needs its Count: a whole number, 1 or more', 'first'],
            ['@sku | lookup:uom tms | upper', 'lookup needs its To column: the column it becomes', 'lookup:uom tms'],
            ['@sku | if:> | upper', "Put a value after >: @ for a column, a number, 'text' or a (bracket)", '>']
        ];
        for (const [text, message, at, o] of cases) assert.deepStrictEqual(mistake(text, o), { message, at }, text);
    });

    it('a word still being typed at the end is incomplete, not a mistake', () => {
        const typing: [string, string][] = [
            ['', 'Start with a column: type @ to pick one'],
            ['@', "Type a column's name after @"],
            ['@sk', 'No column called sk'],
            ['@"lot num', 'Close the name with "'],
            ['@sku |', 'A function name goes after |'],
            ['@sku | tri', 'No function called tri'],
            ['@sku | first:', 'first needs its Count: a whole number, 1 or more'],
            ["@sku | replace:'ab", "Close the text with a '"],
            ['@uom | if:bla', 'Finish the test: blank, !blank, or a comparison'],
            ['@uom | if:blank ', 'if needs its Then: @ for a column, a number, \'text\', or a (bracket)'],
            ['@uom | if:>=', "Put a value after >=: @ for a column, a number, 'text' or a (bracket)"],
            ['@uom | lookup:uo', 'No lookup table called uo. There are: uom, status'],
            ['@uom | lookup:uom tm', 'uom has no column called tm. It has: tms, wms, label'],
            ['@onHand | divide:(@onHand | add:@allocated', 'Close the bracket with )']
        ];
        for (const [text, message] of typing) {
            const r = read(text);
            assert.deepStrictEqual(r.problems, [], text);
            assert.strictEqual(r.ok, false, text);
            assert.strictEqual(r.incomplete?.message, message, text);
            assert.ok(r.tokens.every(t => t.kind !== 'error'), `${text}: ${JSON.stringify(r.tokens)}`);
        }
        // (the same word with more after it is a mistake)
        assert.strictEqual(mistake('@sku | tri | upper').message, 'No function called tri');
        assert.strictEqual(mistake('@sk | trim').message, 'No column called sk');
        // (the word being typed keeps its colour, marked as still being typed)
        const t = read('@sku | tri').tokens.find(x => x.text === 'tri')!;
        assert.deepStrictEqual([t.kind, t.incomplete], ['function', true]);
    });

    it('the chain as far as it reads, even with a mistake later', () => {
        const r = read('@sku | trim | shout | upper');
        assert.strictEqual(r.ok, false);
        assert.deepStrictEqual(r.chain!.steps.map(s => s.fn), ['trim']);
        assert.deepStrictEqual(r.steps.map(s => [s.fn, s.ok]), [['trim', true], [null, false], ['upper', true]]);
        assert.strictEqual(r.chain!.steps[0].text, 'trim');
    });

    it('if with each test: blank, !blank, = != > >= < <= ~ !~, against a value, a column or a bracket', () => {
        const tests = ['blank', '!blank', "='EA'", "!='EA'", '>50', '>=@allocated', '<(@allocated | add:1)', "<=0.5", "~'hold'", "!~'hold'"];
        for (const t of tests) {
            const c = good(`@onHand | if:${t} 'yes' 'no'`);
            const step = c.steps[0];
            assert.ok(step.fn === 'if');
            assert.strictEqual(formatChain(c), `@onHand | if:${t} 'yes' 'no'`);
        }
        // (Otherwise can be left out; Then and Otherwise can be columns)
        const c = good("@status | if:='On hold' @allocated");
        assert.deepStrictEqual(bare(c), { start: { kind: 'column', name: 'status' }, steps: [
            { fn: 'if', test: { op: '=', value: { kind: 'text', value: 'On hold' } }, then: { kind: 'column', name: 'allocated' } }] });
        // (a space after the comparison is allowed; a value with no comparison is `=`, as the mock-up reads it)
        assert.deepStrictEqual(bare(good("@uom | if:= 'EA' 'x'")), bare(good("@uom | if:='EA' 'x'")));
        assert.deepStrictEqual(bare(good("@uom | if:'EA' 'x'")), bare(good("@uom | if:='EA' 'x'")));
    });

    it("ifblank:'x' is still read, as if:blank 'x', with a hint to convert", () => {
        const r = read("@uom | ifblank:'EA' | upper");
        assert.ok(r.ok);
        assert.deepStrictEqual(bare(r.chain!), { start: { kind: 'column', name: 'uom' }, steps: [
            { fn: 'if', test: { op: 'blank' }, then: { kind: 'text', value: 'EA' }, old: 'ifblank' }, { fn: 'upper' }] });
        assert.deepStrictEqual(r.oldSpellings.map(o => [o.message, o.now]), [['ifblank is written if:blank now', "if:blank 'EA'"]]);
        assert.strictEqual(formatChain(r.chain!), "@uom | if:blank 'EA' | upper");
    });

    it('a chain with no start begins from its own value (Map, templates); @ still names another', () => {
        const self: ParseOptions = { columns: COLUMNS, self: true };
        assert.deepStrictEqual(bare(good('trim | upper', self)), { start: { kind: 'self' }, steps: [{ fn: 'trim' }, { fn: 'upper' }] });
        assert.deepStrictEqual(bare(good('| multiply:@unitCost | round:2', self)), bare(good('multiply:@unitCost | round:2', self)));
        assert.deepStrictEqual(good('', self).steps, []);
        assert.deepStrictEqual(good('@uom | trim', self).start, { kind: 'column', name: 'uom', start: 0, end: 4 });
        assert.strictEqual(formatChain(good('trim | first:3', self)), 'trim | first:3');
        // (without `self`, a start is needed)
        assert.strictEqual(mistake('trim | upper').message, 'Start with a column: type @ to pick one');
    });

    it('a calculated column may start from a typed value', () => {
        assert.deepStrictEqual(bare(good('100 | subtract:@onHand', { ...OPTS, valueStart: true })),
            { start: { kind: 'number', value: 100 }, steps: [{ fn: 'subtract', other: { kind: 'column', name: 'onHand' } }] });
        good("'EA' | join:@ ' ' @uom", { ...OPTS, valueStart: true });
    });

    it("a template's step part: parseSteps, its flags last", () => {
        const o = { columns: ['qty', 'unitPrice'], flags: ['opt', 'null', 'asString', 'noTrim'] };
        const r = parseSteps('| multiply:@unitPrice | round:2 | opt | asString', o);
        assert.ok(r.ok, JSON.stringify(r.problems));
        assert.deepStrictEqual(r.chain!.flags, ['opt', 'asString']);
        assert.deepStrictEqual(r.chain!.steps.map(s => s.fn), ['multiply', 'round']);
        assert.strictEqual(formatChain(r.chain!), 'multiply:@unitPrice | round:2 | opt | asString');
        assert.strictEqual(parseSteps('opt | trim', o).problems[0].message, 'Flags go last: put trim before opt');
        assert.strictEqual(parseSteps('trim | opt:1', o).problems[0].message, 'opt takes no values');
        assert.strictEqual(parseSteps('multiply:@price | round:2', o).problems[0].message, 'No column called price');
    });

    it('names are checked only when given: any column and table reads, for the caller to resolve', () => {
        const c = good('@anything | lookup:any from to', {});
        assert.deepStrictEqual(bare(c), { start: { kind: 'column', name: 'anything' }, steps: [{ fn: 'lookup', table: 'any', from: 'from', to: 'to' }] });
    });

    it('stepAt: the step the cursor is in', () => {
        const text = '@sku | trim | first:10';
        const r = read(text);
        assert.strictEqual(stepAt(r, 2), -1);
        assert.strictEqual(stepAt(r, text.indexOf('trim') + 2), 0);
        assert.strictEqual(stepAt(r, text.length), 1);
    });
});

describe('Formula: what the cursor is on', () => {
    const at = (text: string, o: ParseOptions = OPTS) => formulaCursor(text, text.length, o);

    it('the start, a function name, a function\'s value, and after a finished step', () => {
        assert.deepStrictEqual([at('@s').place, at('@s').word, at('@s').accepts], ['start', '@s', ['column', 'bracket']]);
        const fn = at('@sku | up');
        assert.deepStrictEqual([fn.place, fn.word, fn.from, fn.step], ['function', 'up', 7, 0]);
        const next = at('@sku | trim ');
        assert.deepStrictEqual([next.place, next.accepts], ['next', ['pipe']]);
    });

    it("names the value being typed, which of the function's, and what can go there", () => {
        const c = at("@sku | replace:'a' ");
        assert.deepStrictEqual([c.place, c.fn?.name, c.arg, c.argSpec?.label, c.accepts, c.hint],
            ['value', 'replace', 1, 'With', ['text'], "With: text, in 'single quotes' (left out, the text is removed)"]);
        const count = at('@sku | trim | first:1');
        assert.deepStrictEqual([count.step, count.arg, count.word, count.accepts], [1, 0, '1', ['number']]);
        const text = at("@sku | replace:'ab");
        assert.deepStrictEqual([text.inText, text.word], [true, "'ab"]);
    });

    it("if: the test first, then after a comparison what it compares with; lookup: the table, then its columns", () => {
        assert.deepStrictEqual(at('@onHand | if:').accepts, ['test']);
        assert.deepStrictEqual(at('@onHand | if:bl').word, 'bl');
        const after = at('@onHand | if:>=');
        assert.deepStrictEqual([after.afterTest, after.accepts], [true, ['column', 'number', 'text', 'bracket']]);
        const then = at('@onHand | if:>=10 ');
        assert.deepStrictEqual([then.arg, then.argSpec?.label], [1, 'Then']);
        assert.deepStrictEqual(at('@uom | lookup:u').accepts, ['table']);
        const col = at('@uom | lookup:uom t');
        assert.deepStrictEqual([col.accepts, col.table, col.word, col.argSpec?.label], [['tableColumn'], 'uom', 't', 'From column']);
    });

    it('inside a bracket: its own step, and no bracket inside it', () => {
        const c = at('@onHand | divide:(@onHand | add:');
        assert.deepStrictEqual([c.inBracket, c.step, c.fn?.name, c.accepts], [true, 0, 'add', ['column', 'number', 'text']]);
    });

    it('a position in the middle: what is before it', () => {
        const text = '@sku | trim | first:10';
        const c = formulaCursor(text, text.indexOf('trim') + 2, OPTS);
        assert.deepStrictEqual([c.place, c.word], ['function', 'tr']);
    });

    it('a function with no more values says so', () => {
        const c = at('@sku | first:2 ');
        assert.deepStrictEqual([c.accepts, c.hint], [['pipe'], 'first takes no more values: | for the next function']);
    });
});
