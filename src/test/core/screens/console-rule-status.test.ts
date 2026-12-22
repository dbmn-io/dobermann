// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #62: a single request (Run API) a rule flagged goes on the Error tab, not Completed. The Console opens before the
 * response is written; when the request ends it reads the response again, and must read its status again too
 * (James on staging, 2026-12-15: "We still have the transaction in Completed tab not Error tab").
 */
import { expect } from 'chai';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConsoleController } from '../../../screens/console/console.controller';
import { ScreenSession } from '../../../screens/screen-session';
import { writeRunFile } from '../../../services/run-content/run-content-store';

const RULE = { id: 'r1', when: '@data.FailedCount>0', flag: 'error', savedOn: 'system' };

describe('A rule-flagged single request goes on the Error tab (#62)', () => {
    it('reads the request\'s status again when its response arrives', async () => {
        const file = join(mkdtempSync(join(tmpdir(), 'rule-status-')), 'transaction-001-response.json');
        writeRunFile(file, JSON.stringify({ httpStatus: 200, data: { data: { FailedCount: 100 } }, headers: {} }));
        const execution = { id: 'exec-1', status: 'error', responseFile: file, testStatus: 'failed', errorMessage: 'Not authorized', testResults: { rule: RULE } };
        const session = new ScreenSession({ post: () => undefined }, { openExternal: () => undefined });
        const controller = new ConsoleController(session, {
            metadata: { getExecution: async () => execution },
            logger: { log: () => undefined, error: () => undefined },
            toast: { info: () => undefined, warn: () => undefined, error: () => undefined }
        } as never, { type: 'individual', executionId: 'exec-1', responseFiles: [], responseFileStatusMap: {} } as never);
        // (opened while it ran: no response yet, so no status for it)
        await (controller as unknown as { reloadFromStorage(id: string, send: boolean): Promise<void> }).reloadFromStorage('exec-1', false);
        const data = (controller as unknown as { loadedRawData: { responses: Array<{ status?: string; metadata?: Record<string, unknown> }> } }).loadedRawData;
        expect(data.responses.map(r => r.status)).to.deep.equal(['error']);
        expect(data.responses[0].metadata).to.include({ errorMessage: 'Not authorized', testStatus: 'failed' });
        expect(data.responses[0].metadata?.rule).to.deep.equal({ when: RULE.when, flag: RULE.flag, savedOn: RULE.savedOn });
        controller.dispose();
    });
});
