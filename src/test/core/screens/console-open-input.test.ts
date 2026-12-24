// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/** Open input in Run, from a run's Console: its own rows are handed to Run, and nothing is sent (Re-run and Reprocess send the same JSON). */
import { expect } from 'chai';
import { ConsoleController } from '../../../screens/console/console.controller';
import { ScreenSession } from '../../../screens/screen-session';

async function press(run: Record<string, unknown> | null) {
    const opened: unknown[][] = [];
    const said: string[] = [];
    const session = new ScreenSession({ post: () => undefined }, { openExternal: () => undefined });
    const controller = new ConsoleController(session, {
        metadata: { getExecution: async () => run },
        state: { get: () => undefined, update: async () => undefined },
        logger: { log: () => undefined, error: () => undefined },
        toast: { info: (m: string) => said.push(m), warn: () => undefined, error: (m: string) => said.push(m) },
        host: { openRunInput: async (...a: unknown[]) => { opened.push(a); } }
    } as never, { type: 'batch', executionId: 'B1', batchId: 'B1', responseFiles: [] } as never);
    try { await controller.handle({ type: 'console.openInput' } as never); } finally { controller.dispose(); }
    return { opened, said };
}

describe('Console: Open input in Run', () => {
    const run = { id: 'B1', executionType: 'batch', endpointId: 'ep-1', requestFile: '/runs/B1.csv' };
    it('hands over the run\'s input and the variant it sent', async () => {
        expect(await press(run)).to.deep.equal({ opened: [['ep-1', { id: 'B1', file: '/runs/B1.csv' }, undefined]], said: [] });
        expect((await press({ ...run, endpointConfig: { sentObject: { variantId: 'eaches' } } })).opened[0][2]).to.equal('eaches');
    });
    it('a run with no input kept says so', async () => {
        for (const none of [null, { ...run, requestFile: undefined }, { ...run, executionType: 'individual' }]) {
            const r = await press(none);
            expect(r.opened).to.have.length(0);
            expect(r.said).to.have.length(1);
        }
    });
});
