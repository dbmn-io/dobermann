// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The shape of a System's paging rule (see paging-rule.ts), on its own so the System schema can
 * use it without importing anything else.
 */
import { z } from 'zod';

const path = z.string().trim().min(1);

export const PagingRuleSchema = z.object({
    /** The query field the page number goes in (`page`). */
    pageField: path,
    /** The number of the first page (0 or 1). */
    firstPage: z.number().int().min(0).max(1),
    /** The query field the page size goes in (`size`). */
    sizeField: path,
    /** Where a response keeps the number of rows in all (`header.totalCount`). */
    totalPath: path,
    /** Where a response keeps the page size it sent (`header.size`); without it, the rows are counted. */
    sizePath: path.optional(),
    /**
     * The System's page size override (James, 2026-12-20: "don't set a page size ever, only allow people to set
     * an override against the System"): Get pages sends it as the size. Without it no size is sent at all, and
     * the API's own page size is what comes back. The user is never asked for one.
     */
    pageSize: z.number().int().min(1).optional()
});

export type PagingRule = z.infer<typeof PagingRuleSchema>;

/** A paging rule as stored, or undefined when there is none or it does not parse. */
export function readPagingRule(value: unknown): PagingRule | undefined {
    const parsed = PagingRuleSchema.safeParse(value);
    return parsed.success ? parsed.data : undefined;
}

