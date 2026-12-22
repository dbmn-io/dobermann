// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A result dragged from History onto a query (src/services/query/query-drop.ts): where it may land and
 * what each place says; a result that can't come in says why (James, 2026-12-16: "gray out those batches
 * and say why"; the same result twice: "confusing"; "replace with UAT or compare to SIT… nice and intuitive").
 *   npm run test:core
 */
import * as assert from 'assert';
import { dropPlan, dropPlanMany, dropRefusal, dropWhen, runRefusal, runsOwner, type DropView, type DroppedRun } from '../../../services/query/query-drop';

const view = (id: string, more: Partial<DropView> = {}): DropView => ({ id, name: id, endpointId: 'lia', executionId: `run-${id}`, environment: 'SIT', executedAt: '2026-12-16T06:00:00Z', ...more });
const run = (more: Partial<DroppedRun> = {}): DroppedRun => ({ id: 'run-new', endpointId: 'lia', executionType: 'batch', status: 'completed', environment: 'UAT', executedAt: '2026-12-16T07:00:00Z', ...more });

describe('Query: a result dropped on a query', () => {
    it('refuses the result a view already reads, and names the view', () => {
        assert.strictEqual(dropRefusal([view('Assignments')], run({ id: 'run-Assignments' })), 'Already in this query (Assignments)');
    });

    it('refuses a run still going, a batch that did not fetch every page, and one request of a batch', () => {
        assert.strictEqual(dropRefusal([], run({ status: 'running' })), 'Still running');
        assert.strictEqual(dropRefusal([], run({ incomplete: true })), 'Incomplete: not every page was fetched');
        assert.strictEqual(dropRefusal([], run({ executionType: 'batch_member' })), 'One request of a batch: drag the batch itself');
    });

    it('takes a failed run: an error result is a result too', () => {
        assert.strictEqual(dropRefusal([], run({ status: 'failed' })), '');
    });

    it('a result of an endpoint the query reads: Replace and Compare on that view, by environment', () => {
        const plan = dropPlan([view('Assignments'), view('Stock', { endpointId: 'stk' })], run());
        assert.deepStrictEqual(plan, { refuse: '', newView: '', views: [{ view: 'Assignments', replace: 'Replace SIT with UAT', compare: 'Compare UAT with SIT' }] });
    });

    it('two results of one environment are told apart by when they ran', () => {
        const [target] = dropPlan([view('Assignments')], run({ environment: 'SIT' })).views;
        assert.strictEqual(target.replace, `Replace ${dropWhen('2026-12-16T06:00:00Z')} with ${dropWhen('2026-12-16T07:00:00Z')}`);
        assert.strictEqual(target.compare, `Compare ${dropWhen('2026-12-16T07:00:00Z')} with ${dropWhen('2026-12-16T06:00:00Z')}`);
    });

    it('never offers a file, or a view\'s later runs, as a place to drop', () => {
        const views = [view('Assignments'), view('Assignments_C1', { runOf: 'Assignments' }), view('Sheet', { endpointId: '', executionId: '', file: { name: 'a.csv' } })];
        assert.deepStrictEqual(dropPlan(views, run()).views.map(t => t.view), ['Assignments']);
    });

    it('a full query takes no new view, and Replace still works', () => {
        const views = Array.from({ length: 10 }, (_, i) => view(`v${i}`, { endpointId: i === 0 ? 'lia' : `e${i}` }));
        const plan = dropPlan(views, run());
        assert.strictEqual(plan.newView, 'This query is full: 10 views');
        assert.deepStrictEqual(plan.views, [{ view: 'v0', replace: 'Replace SIT with UAT', compare: '' }]);
    });

    it('four results of one endpoint, or a compare of four: no Compare, and no fifth as a new view', () => {
        const four = [view('a'), view('b', { runOf: 'a' }), view('c', { runOf: 'a' }), view('d', { runOf: 'a' })];
        const plan = dropPlan(four, run(), 4);
        assert.strictEqual(plan.newView, 'A query takes 4 results of one endpoint');
        assert.strictEqual(plan.views[0].compare, '');
        assert.strictEqual(plan.views[0].replace, 'Replace SIT with UAT');
        // (room among the endpoint's results, none in the compare)
        assert.strictEqual(dropPlan([view('a')], run(), 4).views[0].compare, '');
    });

    it('one view\'s runs to a query: with inventory\'s runs in it, a carriers result is offered Replace only, and the Compare half says why (James, 2026-12-17)', () => {
        const views = [view('inventory'), view('inventory_C1', { runOf: 'inventory' }), view('carriers', { endpointId: 'car' })];
        assert.strictEqual(runsOwner(views)?.id, 'inventory');
        const why = 'A query compares one view\'s runs, and this one compares inventory\'s';
        assert.strictEqual(runRefusal(views, 'carriers'), why);
        // (the view that has the runs, and a run of it, take another)
        assert.strictEqual(runRefusal(views, 'inventory'), '');
        assert.strictEqual(runRefusal(views, 'inventory_C1'), '');
        assert.deepStrictEqual(dropPlan(views, run({ endpointId: 'car' }), 2).views, [{ view: 'carriers', replace: 'Replace SIT with UAT', compare: '', compareOff: why }]);
        assert.strictEqual(dropPlan(views, run(), 2).views[0].compare, 'Compare UAT with SIT');
        // No runs yet: any view takes the first
        assert.strictEqual(runRefusal([view('inventory'), view('carriers', { endpointId: 'car' })], 'carriers'), '');
    });

    it('several dragged together: the next slot says how many come in, how many are left out and why, or why none can', () => {
        assert.deepStrictEqual(dropPlanMany(['', '', '', '']), { refuse: '', newView: '', views: [], says: 'Drop here: 4 results' });
        assert.strictEqual(dropPlanMany(['', 'Already in this query (Stock)', '', '']).says, 'Drop here: 3 of 4 results (1 left out: already in this query (Stock))');
        assert.strictEqual(dropPlanMany(['', 'Still running', 'Already in this query (Stock)']).says, 'Drop here: 1 of 3 results (2 left out: the query can\'t take them)');
        assert.strictEqual(dropPlanMany(['Still running', 'Still running']).refuse, 'None of the 2: still running');
        assert.strictEqual(dropPlanMany(['Still running', 'Already in this query (Stock)']).refuse, 'None of the 2 can come into this query');
    });
});
