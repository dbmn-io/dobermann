// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Execute's window, before a run: will a padded sequence run past its width? `D{{A8:sequence | pad:5}}` fits 1 to
 * 99999; with the counter at 99990 and 50 requests, requests 11 to 50 fail as they are built. Said in the window
 * (amber, a line under the sentence), never a check that stops the run: it is not the data that is wrong (James,
 * 2026-12-16: "it's technically not a validation").
 *
 * The endpoint's own counter only ({{A8:sequence}}, no :local, :global or :parent): one number per request, or per
 * array item when it is written inside an array. Pure: the controller reads the counter's next (peekSequence).
 */
import { stripJsonCommentsSafe } from '../../utils/json-comment-stripper';

export interface SequenceWidthInput {
    /** The body template as the run reads it. */
    template: string;
    requests: number;
    rows: number;
    /** The counter's next value, nothing drawn. */
    next: number;
}

const SEQUENCE = /\{\{\s*A8:sequence(?::(?!local\b|global\b|parent\b)[a-z]+)?\s*\|([^}]*)\}\}/gi;
const PAD = /(?:^|\|)\s*pad:\s*(\d+)/i;

interface Padded { key: string; width: number; inArray: boolean }

/** Every padded endpoint-counter sequence in the template: its key, its width, and whether it is per array item. */
function paddedSequences(template: string): Padded[] {
    const found: Padded[] = [];
    const visit = (value: unknown, key: string, inArray: boolean) => {
        if (typeof value === 'string') {
            for (const m of value.matchAll(SEQUENCE)) {
                const pad = PAD.exec(m[1]);
                if (pad) found.push({ key, width: Number(pad[1]), inArray });
            }
        } else if (Array.isArray(value)) {
            value.forEach(v => visit(v, key, true));
        } else if (value && typeof value === 'object') {
            for (const [k, v] of Object.entries(value)) visit(v, k, inArray);
        }
    };
    try {
        visit(JSON.parse(stripJsonCommentsSafe(template)), '', false);
    } catch {
        return [];
    }
    return found;
}

/** The window's lines: one per padded sequence that will run out in this run. */
export function sequenceWidthWarnings(input: SequenceWidthInput): string[] {
    const lines: string[] = [];
    for (const s of paddedSequences(input.template)) {
        if (s.width > 15) continue;
        const most = 10 ** s.width - 1;
        const draws = s.inArray ? input.rows : input.requests;
        const last = input.next + draws - 1;
        if (draws < 1 || last <= most) continue;
        const what = s.inArray ? 'rows' : 'requests';
        const first = Math.max(1, most - input.next + 2);
        const n = (v: number) => v.toLocaleString('en-US');
        const which = first === 1 ? (draws === 1 ? `the ${what.slice(0, -1)}` : `all ${n(draws)} ${what}`)
            : first === draws ? `${what.slice(0, -1)} ${n(first)}` : `${what} ${n(first)} to ${n(draws)}`;
        lines.push(`${s.key || 'A sequence'}: pad:${s.width} fits sequence numbers up to ${most.toLocaleString('en-US')}. ` +
            `The next is ${input.next.toLocaleString('en-US')}, so ${which} will fail.`);
    }
    return lines;
}
