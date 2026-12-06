// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A request's Logs asked for before its log file is written (#26). The web app writes a run's files a moment behind,
 * so Logs opened as a request ended said only "// No log file available" and never looked again, though the log was
 * there a second later. The real Console controller looks again for a short while before it says so.
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ConsoleController } from '../../../screens/console/console.controller';
import { ScreenSession } from '../../../screens/screen-session';

type Message = Record<string, any>;

function consoleWithOneRequest() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbmn-request-log-'));
    const requestFile = path.join(dir, 'transaction-001.json');
    const logFile = path.join(dir, 'transaction-001.log');
    fs.writeFileSync(requestFile, JSON.stringify({ sku: 'SKU-1' }));
    // (no logPath on the record: the log is looked for beside the request file)
    const member = { id: 'exec_late_1', status: 'completed', endpointMethod: 'GET', endpointPath: '/stock', requestFile, createdAt: new Date() };
    const posted: Message[] = [];
    const session = new ScreenSession({ post: m => posted.push(m) }, { openExternal: () => undefined });
    const ports = {
        metadata: { getBatchMemberExecutions: async () => [member], getExecution: async (id: string) => (id === member.id ? member : null) },
        state: { get: () => undefined, update: async () => undefined },
        logger: { log: () => undefined, error: () => undefined },
        toast: { info: () => undefined, warn: () => undefined, error: () => undefined }
    };
    const controller = new ConsoleController(session, ports as never, { type: 'batch', batchId: 'b-log', responseFiles: [] } as never);
    const ask = async (): Promise<string> => {
        posted.length = 0;
        await controller.handle({ type: 'console.get_transaction_log', correlationId: 'c-1', payload: { executionId: member.id, transactionIndex: 0 } });
        const answer = posted.find(m => m.type === 'console.transaction_log_response');
        expect(answer, 'the Logs window is answered').to.not.equal(undefined);
        // (the reply carries its content as data: createResponseMessage)
        return String(answer!.data.content);
    };
    const done = () => { controller.dispose(); fs.rmSync(dir, { recursive: true, force: true }); };
    return { logFile, ask, done };
}

describe('Console: a request\'s Logs asked for before the log is written (#26)', function () {
    this.timeout(10_000);

    it('a log written half a second after it is asked for is shown, not "No log file available"', async () => {
        const h = consoleWithOneRequest();
        try {
            const written = setTimeout(() => fs.writeFileSync(h.logFile, JSON.stringify({ timestamp: '2026-11-26T02:36:50.000Z', level: 'info', event: 'transaction_created', executionId: 'exec_late_1' }) + '\n'), 500);
            const content = await h.ask();
            clearTimeout(written);
            expect(content).to.not.contain('No log file available');
            expect(content).to.contain('Transaction Log');
            expect(content).to.contain('transaction_created');
        } finally { h.done(); }
    });

    it('a log that never comes says so, after looking for a moment', async () => {
        const h = consoleWithOneRequest();
        try {
            const started = Date.now();
            const content = await h.ask();
            expect(content).to.equal('// No log file available');
            // (it looked again before giving up: not answered at once)
            expect(Date.now() - started).to.be.greaterThan(1000);
        } finally { h.done(); }
    });
});
