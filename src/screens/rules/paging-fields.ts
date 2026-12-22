// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A System's paging rule as the Rules tab's fields give it (services/pagination/paging-rule.ts). Paging is a rule
 * like the 200-error ones, set in the same place: the environment's Rules tab, as fields on the tab, no window
 * (James, 2026-12-20: "they're both just rules and we configure them in that one spot").
 *
 *   Page field [page]  first [0]    Size field [size]
 *   Total at   [totalCount]         Size at    [pageSize]
 *   Page size  [500]  (an override; empty: the API's own, no size sent)
 *
 * Portable: no vscode, no DOM.
 */
import { readPagingRule, type PagingRule } from '../../services/pagination/paging-rule';

/** The rule the fields make, or undefined when they do not make one. */
export function pagingRuleFrom(fields: Record<string, unknown>): PagingRule | undefined {
    const text = (id: string) => String(fields[id] ?? '').trim();
    return readPagingRule({
        pageField: text('pageField'),
        firstPage: text('firstPage') === '' ? NaN : Number(text('firstPage')),
        sizeField: text('sizeField'),
        totalPath: text('totalPath'),
        ...(text('sizePath') ? { sizePath: text('sizePath') } : {}),
        ...(text('pageSize') ? { pageSize: Number(text('pageSize')) } : {})
    });
}
