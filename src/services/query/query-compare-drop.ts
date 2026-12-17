// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A view's slot dragged onto the compare, on Views and Join (James, 2026-12-17: "I should be able to drag the C
 * inventory to the compare"): what it becomes there, in words.
 *
 *  - A result of the same endpoint, read through the same View, as the view it is dropped on: that view's next run
 *    (C1, C2...), under its heading.
 *  - Anything else, a file too whatever its columns (James, 2026-12-17: "lets treat it like a different endpoint"):
 *    compared with the Baseline in its own slot, as Compare on its join does.
 *  - Nothing, with why: the compare is full.
 *
 * Only a view on its own comes in: one not in the compare, with no runs. Pure: the page draws what this says and the
 * host does what was dropped, both from the same list.
 */
import { MAX_COMPARE_VIEWS } from './query-compare';

export interface CompareDropView {
    id: string;
    name: string;
    file: boolean;
    endpointId?: string;
    view?: string;
    runOf?: string;
}

export interface CompareDrop {
    /** The view dragged. */
    view: string;
    /** The view it is dropped on: a lane's first run. */
    onto: string;
    /** What it becomes: a run of `onto`, a view of its own in the compare, or '' (refused). */
    as: 'run' | 'view' | '';
    /** "C2 of inventory", "Compare with inventory", or why not. */
    says: string;
}

/** Would `view` be a run of `head`? */
export function readsAs(head: CompareDropView, view: CompareDropView): boolean {
    if (head.id === view.id || head.file || view.file) return false;
    return !!head.endpointId && head.endpointId === view.endpointId && (head.view ?? '') === (view.view ?? '');
}

/**
 * Every drop there is: each view on its own, onto each lane of the compare.
 * @param members the compare's views, its Baseline first ([] when the query has no compare)
 * @param nextRun the name a new run of a view would take (C1, C2...)
 */
export function compareDrops(views: CompareDropView[], members: string[], nextRun: (head: string) => string): CompareDrop[] {
    if (!members.length) return [];
    const inCompare = new Set(members);
    const byId = new Map(views.map(v => [v.id, v]));
    const heads = [...new Set(members.map(id => byId.get(id)?.runOf || id))].map(id => byId.get(id)).filter((v): v is CompareDropView => !!v);
    const baseline = byId.get(members[0]);
    const full = members.length >= MAX_COMPARE_VIEWS;
    // (one view's runs to a query: with another view's runs in it, a view of the same endpoint is compared in its own slot)
    const owner = views.find(v => !!v.runOf)?.runOf;
    const out: CompareDrop[] = [];
    for (const view of views) {
        if (inCompare.has(view.id) || view.runOf || views.some(v => v.runOf === view.id)) continue;
        for (const head of heads) {
            if (full) out.push({ view: view.id, onto: head.id, as: '', says: `The compare is full: ${MAX_COMPARE_VIEWS} runs and views` });
            else if (readsAs(head, view) && (!owner || owner === head.id)) out.push({ view: view.id, onto: head.id, as: 'run', says: `${nextRun(head.id)} of ${head.name}` });
            else out.push({ view: view.id, onto: head.id, as: 'view', says: `Compare with ${baseline?.name ?? head.name}` });
        }
    }
    return out;
}
