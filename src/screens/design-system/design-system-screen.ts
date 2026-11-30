// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The design system page's one question for its host: the formula builder's demo (dobermann#30), worked out by the
 * real working out (src/services/formula) on the page's made-up rows, as a screen's host answers its builder.
 * Both hosts (VS Code's design-system-webview.ts and the web app's tab) hand their messages here.
 */
import { answerFormula, type BuilderContext, type BuilderMessage } from '../../services/formula';

export async function designSystemMessage(message: Record<string, unknown>, post: (m: Record<string, unknown>) => void): Promise<void> {
    if (message.type !== 'ds.formula') return;
    try {
        post({ type: 'ds.formula', seq: message.seq, view: answerFormula(message.ask as BuilderMessage, message.ctx as BuilderContext) });
    } catch (error) {
        post({ type: 'ds.formula', seq: message.seq, error: error instanceof Error ? error.message : String(error) });
    }
}
