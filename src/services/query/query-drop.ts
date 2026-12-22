// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A result dragged from History (or the search) onto a query: where it may land, in words.
 *
 *  - The next slot: a new view.
 *  - A view that reads another result of the same endpoint, two halves: Replace (the view reads this
 *    result instead; its name, joins, columns and functions stay) and Compare (this result beside it).
 *  - Nowhere, with why: the result is already in the query, hasn't finished, is a batch that did not
 *    fetch every page, or the query is full.
 *
 * Pure: the page draws what this says and the host does what was dropped, both from the same plan.
 */
import { isComparableRun } from '../compare/compare-store';
import { MAX_COMPARE_VIEWS } from './query-compare';
import { MAX_QUERY_VIEWS } from './query-store';

/** The run dragged: what History knows of it. */
export interface DroppedRun {
    id: string;
    endpointId?: string;
    executionType?: string;
    status?: unknown;
    environment?: string;
    /** When it ran (ISO). */
    executedAt?: string;
    /** A paginated batch that has not fetched every page. */
    incomplete?: boolean;
}

/** A view of the query, as much as the rules read. */
export interface DropView {
    id: string;
    name: string;
    endpointId?: string;
    executionId?: string;
    environment?: string;
    executedAt?: string;
    file?: unknown;
    runOf?: string;
}

export interface DropTarget {
    /** The view the result is dropped on (a view's first run). */
    view: string;
    /** "Replace SIT with UAT". */
    replace: string;
    /** "Compare UAT with SIT", or '' when the compare has no room for another. */
    compare: string;
    /** Why it can't be compared here though there is room: another view already has the query's runs. */
    compareOff?: string;
}

export interface DropPlan {
    /** Why the result can't come in at all, or ''. */
    refuse: string;
    /** Why it can't be a new view (the query is full), or ''. */
    newView: string;
    /** The views it can replace the result of, or be compared with. */
    views: DropTarget[];
    /** Several results dragged together: what the next slot says ("Drop here: 4 results"). */
    says?: string;
}

/**
 * Several results dragged together (ticked in History; James, 2026-12-17: "select the ones you want… and drag across
 * four all at once"): they come in at the next slot, in the order given, each as it would alone (results of one
 * endpoint and View are one view's runs). The ones the query can't take are left out, and it says how many and why.
 * @param whys why each can't come in, or '' (in the order dragged)
 */
export function dropPlanMany(whys: string[]): DropPlan {
    const total = whys.length;
    const out = whys.filter(Boolean);
    const can = total - out.length;
    if (!can) {
        const same = out.every(w => w === out[0]);
        return { refuse: same ? `None of the ${total}: ${out[0].charAt(0).toLowerCase()}${out[0].slice(1)}` : `None of the ${total} can come into this query`, newView: '', views: [] };
    }
    if (can === total) return { refuse: '', newView: '', views: [], says: `Drop here: ${total} results` };
    const same = out.every(w => w === out[0]);
    const why = same ? `${out[0].charAt(0).toLowerCase()}${out[0].slice(1)}` : 'the query can\'t take them';
    return { refuse: '', newView: '', views: [], says: `Drop here: ${can} of ${total} results (${out.length} left out: ${why})` };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "16 Dec, 17:19", in the user's own time: what tells two results of one environment apart. */
export function dropWhen(iso: string | undefined): string {
    const d = iso ? new Date(iso) : null;
    if (!d || Number.isNaN(d.getTime())) return '';
    const two = (n: number) => String(n).padStart(2, '0');
    return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** Why a result can't come into the query at all, or ''. */
export function dropRefusal(views: DropView[], run: DroppedRun): string {
    const by = views.find(v => !!v.executionId && v.executionId === run.id);
    if (by) return `Already in this query (${by.name})`;
    if (run.executionType !== 'individual' && run.executionType !== 'batch') return 'One request of a batch: drag the batch itself';
    if (!isComparableRun(run)) return 'Still running';
    if (run.incomplete) return 'Incomplete: not every page was fetched';
    return '';
}

/**
 * One view's runs to a query (James, 2026-12-17: "I don't want two compares in a single query… let's restrict what
 * we are doing here"): a query holds one compare, so only one of its views is compared run with run. The view that
 * has runs already, or undefined.
 */
export function runsOwner<T extends { id: string; runOf?: string }>(views: T[]): T | undefined {
    const run = views.find(v => !!v.runOf && views.some(h => h.id === v.runOf));
    return run ? views.find(h => h.id === run.runOf) : undefined;
}

/** Why `of` can't take a run (another view has the query's runs), or ''. */
export function runRefusal(views: { id: string; name: string; runOf?: string }[], of: string): string {
    const owner = runsOwner(views);
    const head = views.find(v => v.id === of);
    const mine = head?.runOf ?? of;
    if (!owner || owner.id === mine) return '';
    return `A query compares one view's runs, and this one compares ${owner.name}'s`;
}

/** Where a result may land in a query, and what each place says. */
export function dropPlan(views: DropView[], run: DroppedRun, compareSize = 1): DropPlan {
    const refuse = dropRefusal(views, run);
    if (refuse) return { refuse, newView: '', views: [] };
    const full = views.length >= MAX_QUERY_VIEWS;
    const ofEndpoint = views.filter(v => !!run.endpointId && v.endpointId === run.endpointId).length;
    const roomToAdd = !full && ofEndpoint < MAX_COMPARE_VIEWS;
    const targets = views.filter(v => !v.file && !v.runOf && !!run.endpointId && v.endpointId === run.endpointId).map(v => {
        // What tells the two apart: their environments, or when they ran if those are the same
        const differ = (v.environment || '') !== (run.environment || '');
        const mine = differ ? (run.environment || 'this result') : (dropWhen(run.executedAt) || 'this result');
        const theirs = differ ? (v.environment || v.name) : (dropWhen(v.executedAt) || v.name);
        const off = runRefusal(views, v.id);
        return {
            view: v.id,
            replace: `Replace ${theirs} with ${mine}`,
            compare: !off && roomToAdd && compareSize < MAX_COMPARE_VIEWS ? `Compare ${mine} with ${theirs}` : '',
            ...(off ? { compareOff: off } : {})
        };
    });
    const newView = full ? `This query is full: ${MAX_QUERY_VIEWS} views`
        : ofEndpoint >= MAX_COMPARE_VIEWS ? `A query takes ${MAX_COMPARE_VIEWS} results of one endpoint`
        : '';
    return { refuse: '', newView, views: targets };
}
