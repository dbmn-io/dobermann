// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Re-run of one request checks the environment's sign-in first, as Run, Resume and Reprocess do
 * (2026-12-22): signed out, it asks, and a cancelled sign-in sends nothing.
 */
import { expect } from 'chai';
import { ConsoleController } from '../../../screens/console/console.controller';
import { ScreenSession } from '../../../screens/screen-session';

function single(signedIn: boolean) {
    const execution: Record<string, unknown> = { id: 'tx-1', executionType: 'individual', status: 'error', environment: 'Prod', environmentId: 'env-1', reprocessCount: 0 };
    const sent: string[] = [];
    const checked: unknown[] = [];
    const toasts: string[] = [];
    const session = new ScreenSession({ post: () => undefined }, { openExternal: () => undefined });
    const ports = {
        metadata: { getExecution: async () => execution, updateExecution: async (_id: string, change: Record<string, unknown>) => { Object.assign(execution, change); } },
        individualEngine: { executeIndividual: async (id: string) => { sent.push(id); } },
        authGate: { ensureAuthenticatedForBatch: async (batch: unknown) => { checked.push(batch); return signedIn; } },
        state: { get: () => undefined, update: async () => undefined },
        logger: { log: () => undefined, error: () => undefined },
        toast: { info: (m: string) => toasts.push(m), warn: () => undefined, error: (m: string) => toasts.push(m) }
    };
    const controller = new ConsoleController(session, ports as never, { type: 'individual', executionId: 'tx-1', responseFiles: [] } as never);
    return { controller, execution, sent, checked, toasts };
}

describe('Console Re-run: the sign-in first', () => {
    it('signed out and not signed in: nothing is sent, and the request is left as it was', async () => {
        const h = single(false);
        try {
            await h.controller.handle({ type: 'rerunTransaction', payload: { executionId: 'tx-1' } } as never);
            expect(h.checked).to.have.length(1);
            expect(h.checked[0]).to.include({ environmentId: 'env-1', environment: 'Prod' });
            expect(h.sent).to.deep.equal([]);
            expect(h.execution.status).to.equal('error');
            expect(h.execution.reprocessCount).to.equal(0);
            expect(h.toasts.join(' ')).to.contain('Re-run cancelled');
        } finally { h.controller.dispose(); }
    });

    it('signed in: it is sent', async () => {
        const h = single(true);
        try {
            await h.controller.handle({ type: 'rerunTransaction', payload: { executionId: 'tx-1' } } as never);
            expect(h.checked).to.have.length(1);
            expect(h.sent).to.deep.equal(['tx-1']);
        } finally { h.controller.dispose(); }
    });
});
