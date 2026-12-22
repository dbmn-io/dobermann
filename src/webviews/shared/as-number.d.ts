// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/** Types for core's import of as-number.js (shared with the Console page). */
export interface NotNumbers { count: number; first: { at: number; value: unknown }[] }
export function numberOf(value: unknown): number | null;
export function notNumbers(values: Iterable<unknown>, max?: number): NotNumbers;
export function describe(found: NotNumbers): string;
export function total(values: Iterable<unknown>): { sum: number; places: number; any: boolean; bad: number };
export function placesOf(value: unknown): number;
