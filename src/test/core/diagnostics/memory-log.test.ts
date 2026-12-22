// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The app's memory, written to its log (memory-log.ts): a line every few minutes and when Logs' Memory button asks,
 * source `memory`, so `@source=memory` lists them. James, 2026-12-09: the web app was at 1 GB; watch it for a week.
 *   npm run test:core
 */
import { expect } from 'chai';
import { ScreenSession } from '../../../screens/screen-session';
import { LogsController } from '../../../screens/logs/logs.controller';
import type { LogsPorts } from '../../../screens/logs/logs.ports';
import { AppLog, localDay, type AppLogPersistence, type LogEntry, type LogLine } from '../../../services/logging/app-log';
import { LogReader } from '../../../services/logging/log-reader';
import { addMemoryParts, currentMemoryLog, memoryPartsAdded, memoryText, startMemoryLog } from '../../../services/diagnostics/memory-log';

const MB = 1048576;

describe('Memory lines in Logs', () => {
    it('says each number in MB, what the heap is of, and the app\'s own parts largest first', () => {
        expect(memoryText({ process: 412 * MB, heapName: 'page JS heap', heapUsed: 230 * MB, heapLimit: 4096 * MB, parts: { 'search word lists': 4 * MB, 'run files held': 21 * MB } }))
            .to.equal('412 MB in use · page JS heap 230 MB of 4,096 MB · run files held 21 MB · search word lists 4 MB');
        expect(memoryText({ heapUsed: 10 * MB, parts: {} })).to.equal('JS heap 10 MB');
        expect(memoryText({ parts: {} })).to.equal('not measurable here');
    });

    it('a line when asked and one each interval, source memory, its numbers in its detail; stopped, no more', async () => {
        const written: LogEntry[] = [];
        let tick: (() => void) | undefined;
        let cleared = false;
        const memory = startMemoryLog(e => written.push(e), async () => ({ heapUsed: 50 * MB, parts: { 'run files held': 3 * MB } }), {
            setInterval: ((fn: () => void) => { tick = fn; return 1; }) as unknown as typeof setInterval,
            clearInterval: (() => { cleared = true; }) as unknown as typeof clearInterval
        });
        expect(currentMemoryLog(), 'the one Logs\' Memory button uses').to.equal(memory);
        await memory.now('asked from Logs');
        tick!();
        await new Promise(resolve => setImmediate(resolve));
        expect(written.map(e => e.message)).to.deep.equal([
            'Memory (asked from Logs): JS heap 50 MB · run files held 3 MB',
            'Memory (every 5 minutes): JS heap 50 MB · run files held 3 MB'
        ]);
        expect(written.every(e => e.source === 'memory' && e.level === 'info')).to.equal(true);
        expect(JSON.parse(written[0].detail as string)).to.deep.include({ heapUsed: 50 * MB, parts: { 'run files held': 3 * MB } });
        memory.stop();
        expect(cleared).to.equal(true);
        expect(currentMemoryLog()).to.equal(undefined);
    });

    it('a reading that fails is a warning line, never a thrown error', async () => {
        const written: LogEntry[] = [];
        const memory = startMemoryLog(e => written.push(e), async () => { throw new Error('no performance.memory'); }, { everyMs: 1e9 });
        await memory.now('app started');
        memory.stop();
        expect(written).to.have.length(1);
        expect(written[0]).to.include({ level: 'warn', source: 'memory', message: 'Memory (app started): could not be read: no performance.memory' });
    });

    it('the parts each piece of the app adds, together; one that throws is left out', () => {
        addMemoryParts(() => ({ 'search word lists': 2 * MB }));
        addMemoryParts(() => { throw new Error('closed'); });
        expect(memoryPartsAdded()).to.include({ 'search word lists': 2 * MB });
    });

    it('Logs\' Memory button writes a line now and shows the memory lines', async () => {
        const lines: LogLine[] = [];
        const days: AppLogPersistence = {
            append: async l => { lines.push(...l); },
            days: async () => [...new Set(lines.map(l => localDay(l.time)))].sort().reverse(),
            read: async day => lines.filter(l => localDay(l.time) === day)
        };
        const log = new AppLog({ saveAfterMs: 0 });
        await log.start(days);
        const memory = startMemoryLog(e => log.write(e), async () => ({ heapUsed: 7 * MB, parts: {} }), { everyMs: 1e9 });
        const posted: Record<string, unknown>[] = [];
        const ports: LogsPorts = {
            reader: new LogReader(days, { runs: async () => [], members: async () => [] }, () => log.recent()),
            redact: t => t,
            files: { save: async () => true },
            toast: { info: () => undefined, warn: () => undefined, error: () => undefined },
            memory
        };
        const controller = new LogsController(new ScreenSession({ post: m => posted.push(m) }, { openExternal: () => undefined }), ports);
        await controller.handleMessage({ type: 'logs.memory' });
        await log.flush();
        for (let i = 0; i < 20 && !posted.some(m => m.type === 'logs.lines'); i++) await new Promise(resolve => setTimeout(resolve, 10));
        memory.stop();
        expect(posted.find(m => m.type === 'logs.searchFor')).to.deep.include({ text: '@source=memory' });
        const shown = posted.filter(m => m.type === 'logs.lines').pop() as { lines: { message: string; source: string }[] };
        expect(shown.lines.map(l => l.message)).to.deep.equal(['Memory (asked from Logs): JS heap 7 MB']);
    });

    it('an app that does not measure memory says so', async () => {
        const toasts: string[] = [];
        const days: AppLogPersistence = { append: async () => undefined, days: async () => [], read: async () => [] };
        const controller = new LogsController(new ScreenSession({ post: () => undefined }, { openExternal: () => undefined }), {
            reader: new LogReader(days, { runs: async () => [], members: async () => [] }, () => []),
            redact: t => t, files: { save: async () => true },
            toast: { info: m => toasts.push(m), warn: () => undefined, error: () => undefined }
        });
        await controller.handleMessage({ type: 'logs.memory' });
        expect(toasts).to.deep.equal(['Memory is not measured in this app.']);
    });
});
