// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * `@@word` in History and the universal search reads the runs' request and response bodies
 * (searchExecutionBodies). A batch's bodies are its requests' (batch_member rows), not its own row's: a word
 * inside one of a batch's requests finds the batch. Real storage, real files.
 *   npm run test:core
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SqlJsExecutionStorage } from '../../../services/storage/sqljs-execution-storage.service';
import { ExecutionMetadata } from '../../../storage/execution-metadata';
import { tempStorageOptions } from '../fixtures/temp-storage';
import { runWordsName } from '../../../services/run-content/run-words';

describe('Body search: a word inside a batch\'s requests finds the batch', function () {
    this.timeout(60_000);
    let tempDir: string;
    let storage: SqlJsExecutionStorage;

    const row = (type: 'individual' | 'batch' | 'batch_member', extra: Partial<ExecutionMetadata> = {}): Omit<ExecutionMetadata, 'id'> => ({
        environment: 'PROD', environmentId: 'env-prod', organization: '',
        endpointId: 'endpoint-1', endpointName: 'Update item', endpointMethod: 'POST', endpointPath: '/item',
        executionType: type, rows: '1', status: 'completed', createdAt: new Date(), ...extra
    });
    const file = (name: string, text: string) => { const p = path.join(tempDir, name); fs.writeFileSync(p, text); return p; };

    beforeEach(async () => { tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'dbmn-body-search-')); });
    afterEach(async () => {
        try { storage.close(); } catch { /* closed */ }
        await fs.promises.rm(tempDir, { recursive: true, force: true });
    });

    it('a single run by its own files; a batch by any of its requests; a batch without the word is not found', async () => {
        storage = new SqlJsExecutionStorage(tempStorageOptions(tempDir));
        await storage.initialize();
        const single = await storage.createExecution(row('individual', { requestFile: file('s.req', '{"ItemId":"ITEM-0042"}'), responseFile: file('s.res', '{"ok":true}') }));
        const other = await storage.createExecution(row('individual', { requestFile: file('o.req', '{"ItemId":"ITEM-9999"}') }));
        const batch = await storage.createExecution(row('batch', { rows: '3' }));
        await storage.createExecution(row('batch_member', { batchId: batch, requestFile: file('b1.req', '{"ItemId":"ITEM-0001"}') }));
        await storage.createExecution(row('batch_member', { batchId: batch, requestFile: file('b2.req', '{"ItemId":"ITEM-0042"}'), responseFile: file('b2.res', '{"updated":1}') }));
        await storage.createExecution(row('batch_member', { batchId: batch, requestFile: file('b3.req', '{"ItemId":"ITEM-0003"}') }));
        const quiet = await storage.createExecution(row('batch', { rows: '1' }));
        await storage.createExecution(row('batch_member', { batchId: quiet, requestFile: file('q1.req', '{"ItemId":"ITEM-0007"}') }));

        const found = await storage.searchExecutionBodies([single, other, batch, quiet], 'item-0042');
        expect(found.slice().sort()).to.deep.equal([single, batch].sort());
        expect(await storage.searchExecutionBodies([batch], 'updated'), 'a response counts too').to.deep.equal([batch]);
        expect(await storage.searchExecutionBodies([quiet, other], 'item-0042')).to.deep.equal([]);
    });

    it('how long it takes: one batch of 5,000 requests, and 2,000 single runs (printed, with a generous ceiling)', async () => {
        storage = new SqlJsExecutionStorage(tempStorageOptions(tempDir));
        await storage.initialize();
        const body = (n: number) => JSON.stringify({ ItemId: `ITEM-${String(n).padStart(6, '0')}`, Description: 'x'.repeat(1500), Quantity: n });
        const batch = await storage.createExecution(row('batch', { rows: '5000' }));
        await storage.createExecutionBatch(Array.from({ length: 5000 }, (_, n) => row('batch_member', { batchId: batch, requestFile: file(`m${n}.req`, body(n)), responseFile: file(`m${n}.res`, '{"ok":true}') })));
        const singles: string[] = [];
        for (let n = 0; n < 2000; n++) singles.push(await storage.createExecution(row('individual', { requestFile: file(`i${n}.req`, body(100000 + n)), responseFile: file(`i${n}.res`, '{"ok":true}') })));

        let t = Date.now();
        expect(await storage.searchExecutionBodies([batch], 'item-004999')).to.deep.equal([batch]);
        const lastOfBatch = Date.now() - t;
        t = Date.now();
        expect(await storage.searchExecutionBodies([batch], 'no-such-item')).to.deep.equal([]);
        const wholeBatch = Date.now() - t;
        t = Date.now();
        expect(await storage.searchExecutionBodies(singles, 'item-101999')).to.have.length(1);
        const allSingles = Date.now() - t;
        console.log(`      body search: a batch of 5,000 requests (10,000 files) ${wholeBatch} ms with no match, ${lastOfBatch} ms matching its last; 2,000 single runs (4,000 files) ${allSingles} ms`);
        expect(wholeBatch).to.be.below(20_000);
        expect(allSingles).to.be.below(20_000);
    });

    it('lets the host\'s other work in while it reads, and stops when it is no longer wanted (2026-12-07)', async () => {
        // James's VS Code history: one @@word read 97,000 batch requests and held the extension host, so nothing
        // else in the app would open, and closing the search did not stop it
        storage = new SqlJsExecutionStorage(tempStorageOptions(tempDir));
        await storage.initialize();
        const body = (n: number) => JSON.stringify({ ItemId: `ITEM-${String(n).padStart(6, '0')}`, Description: 'x'.repeat(1500) });
        const batch = await storage.createExecution(row('batch', { rows: '5000' }));
        await storage.createExecutionBatch(Array.from({ length: 5000 }, (_, n) => row('batch_member', { batchId: batch, requestFile: file(`m${n}.req`, body(n)), responseFile: file(`m${n}.res`, '{"ok":true}') })));

        // the longest the host waits for a turn while the whole batch is read
        let longest = 0, last = Date.now(), turns = 0;
        const tick = setInterval(() => { const now = Date.now(); longest = Math.max(longest, now - last); last = now; turns++; }, 1);
        let t = Date.now();
        await storage.searchExecutionBodies([batch], 'no-such-item');
        const whole = Date.now() - t;
        clearInterval(tick);
        console.log(`      body search: 10,000 files in ${whole} ms; the host got ${turns} turns, the longest wait ${longest} ms`);
        expect(turns, 'the host had turns while it read').to.be.above(2);
        // (a second at most: the bug held the host for the whole read, many seconds; GitHub's Windows runner paused 524 ms once)
        expect(longest, 'never held for long').to.be.below(1000);

        // stopped as soon as the caller no longer wants it: far quicker than the whole read, and nothing found
        let asked = 0;
        t = Date.now();
        // (as a new session with no list yet: the one the search above made is put aside)
        (storage as unknown as { wordsKept: Map<string, unknown> }).wordsKept.clear();
        fs.rmSync(path.join(tempDir, runWordsName(batch)));
        const found = await storage.searchExecutionBodies([batch], 'item-004999', () => ++asked > 3);
        const stoppedAfter = Date.now() - t;
        expect(found, 'it stopped before reaching the matching request').to.deep.equal([]);
        expect(stoppedAfter).to.be.below(Math.max(50, whole / 2));
    });

    describe('a batch\'s word list (2026-12-07: "we need @@ to work, fast everywhere")', () => {
        /** A batch in its own folder, as runs are kept: `status`, and requests holding ITEM-0001.. */
        async function batchIn(folderName: string, count: number, status = 'completed') {
            storage = storage ?? new SqlJsExecutionStorage(tempStorageOptions(tempDir));
            const folder = path.join(tempDir, folderName);
            fs.mkdirSync(folder, { recursive: true });
            const id = await storage.createExecution(row('batch', { rows: String(count), status }));
            const req = (n: number) => { const p = path.join(folder, `t${n}.json`); fs.writeFileSync(p, JSON.stringify({ ItemId: `ITEM-${String(n).padStart(4, '0')}`, Note: 'Blue widget' })); return p; };
            const res = (n: number) => { const p = path.join(folder, `t${n}-response.json`); fs.writeFileSync(p, `{"updated":"PROD-${n}"}`); return p; };
            await storage.createExecutionBatch(Array.from({ length: count }, (_, n) => row('batch_member', { batchId: id, requestFile: req(n + 1), responseFile: res(n + 1) })));
            return { id, folder };
        }
        beforeEach(async () => {
            storage = new SqlJsExecutionStorage(tempStorageOptions(tempDir));
            await storage.initialize();
        });

        it('is made the first time the batch is searched, kept in its folder, and answers from then on', async () => {
            const { id, folder } = await batchIn('batch-a', 50);
            expect(await storage.searchExecutionBodies([id], 'item-0042')).to.deep.equal([id]);
            expect(fs.existsSync(path.join(folder, runWordsName(id))), 'kept beside its requests').to.equal(true);
            // the requests gone: the list still answers, from memory and (a new session) from its file
            for (const f of fs.readdirSync(folder)) if (f !== runWordsName(id)) fs.rmSync(path.join(folder, f));
            expect(await storage.searchExecutionBodies([id], 'prod-7'), 'a response\'s words too').to.deep.equal([id]);
            // (as a new session: nothing held in memory)
            (storage as unknown as { wordsKept: Map<string, unknown> }).wordsKept.clear();
            expect(await storage.searchExecutionBodies([id], 'item-0042'), 'from its file').to.deep.equal([id]);
            expect(await storage.searchExecutionBodies([id], 'widg'), 'a part of a word').to.deep.equal([id]);
            expect(await storage.searchExecutionBodies([id], 'item-0099')).to.deep.equal([]);
        });

        it('is made again when the batch changed (a rerun or a resume finishing), and not kept while it is still going', async () => {
            const { id, folder } = await batchIn('batch-b', 5, 'running');
            expect(await storage.searchExecutionBodies([id], 'item-0003')).to.deep.equal([id]);
            expect(fs.existsSync(path.join(folder, runWordsName(id))), 'a batch still going gets more requests').to.equal(false);
            await storage.updateExecution(id, { status: 'completed', completedAt: new Date() });
            expect(await storage.searchExecutionBodies([id], 'item-0003')).to.deep.equal([id]);
            expect(fs.existsSync(path.join(folder, runWordsName(id)))).to.equal(true);
            // reprocessed: a request now says something else
            fs.writeFileSync(path.join(folder, 't3.json'), '{"ItemId":"ITEM-7777"}');
            await storage.updateExecution(id, { status: 'completed', completedAt: new Date(Date.now() + 5000) });
            expect(await storage.searchExecutionBodies([id], 'item-7777'), 'the new list').to.deep.equal([id]);
        });

        it('a single run has one too, named for it in its endpoint\'s folder (shared with the endpoint\'s other runs)', async () => {
            const folder = path.join(tempDir, 'get-carriers');
            fs.mkdirSync(folder);
            const put = (name: string, text: string) => { const p = path.join(folder, name); fs.writeFileSync(p, text); return p; };
            const a = await storage.createExecution(row('individual', { requestFile: put('a.json', '{}'), responseFile: put('a-response.json', '{"carrier":"FEDEX-GROUND"}') }));
            const b = await storage.createExecution(row('individual', { requestFile: put('b.json', '{}'), responseFile: put('b-response.json', '{"carrier":"UPS"}') }));
            expect(await storage.searchExecutionBodies([a, b], 'fedex')).to.deep.equal([a]);
            expect(fs.existsSync(path.join(folder, runWordsName(a))) && fs.existsSync(path.join(folder, runWordsName(b)))).to.equal(true);
            fs.rmSync(path.join(folder, 'a-response.json'));
            (storage as unknown as { wordsKept: Map<string, unknown> }).wordsKept.clear();
            expect(await storage.searchExecutionBodies([a, b], 'ground'), 'from its list').to.deep.equal([a]);
        });

        it('a phrase or a piece of JSON looks for each of its words in the run, through the list', async () => {
            const { id, folder } = await batchIn('batch-c', 5);
            expect(await storage.searchExecutionBodies([id], 'blue widget')).to.deep.equal([id]);
            expect(await storage.searchExecutionBodies([id], 'blue gadget')).to.deep.equal([]);
            for (const f of fs.readdirSync(folder)) if (f !== runWordsName(id)) fs.rmSync(path.join(folder, f));
            expect(await storage.searchExecutionBodies([id], '"itemid":"item-0003"'), 'from the list: the requests are gone').to.deep.equal([id]);
            expect(await storage.searchExecutionBodies([id], 'widget blue'), 'both words, in any order').to.deep.equal([id]);
        });

        it('made in the background: every finished run without one, never a run still going', async () => {
            const done = await batchIn('batch-e', 20);
            const going = await batchIn('batch-f', 20, 'running');
            expect(await storage.indexWords(), 'one made').to.equal(1);
            expect(fs.existsSync(path.join(done.folder, runWordsName(done.id)))).to.equal(true);
            expect(fs.existsSync(path.join(going.folder, runWordsName(going.id)))).to.equal(false);
            expect(await storage.indexWords(), 'none the second time: it has one').to.equal(0);
        });

        it('made a few seconds after a run finishes, when the storage is told to keep them', async () => {
            storage.close();
            storage = new SqlJsExecutionStorage(tempStorageOptions(tempDir, { indexWordsAfterMs: 60_000 }));
            await storage.initialize();
            const { id, folder } = await batchIn('batch-g', 10, 'running');
            const clock = (global as unknown as { setTimeout: typeof setTimeout });
            const real = clock.setTimeout;
            // (the few seconds, at once)
            clock.setTimeout = ((fn: () => void, ms?: number) => real(fn, ms === 3000 ? 0 : ms)) as typeof setTimeout;
            try {
                await storage.updateExecution(id, { status: 'completed', completedAt: new Date() });
                for (let i = 0; i < 100 && !fs.existsSync(path.join(folder, runWordsName(id))); i++) await new Promise(r => real(r, 20));
            } finally { clock.setTimeout = real; }
            expect(fs.existsSync(path.join(folder, runWordsName(id)))).to.equal(true);
        });

        it('goes with its run when the run is deleted', async () => {
            const { id, folder } = await batchIn('batch-h', 5);
            await storage.searchExecutionBodies([id], 'item-0001');
            expect(fs.existsSync(path.join(folder, runWordsName(id)))).to.equal(true);
            await storage.deleteExecutions([id]);
            expect(fs.existsSync(path.join(folder, runWordsName(id)))).to.equal(false);
        });

        it('a list half made when the search stopped is not kept', async () => {
            const { id, folder } = await batchIn('batch-d', 3000);
            let asked = 0;
            expect(await storage.searchExecutionBodies([id], 'item-2999', () => ++asked > 2)).to.deep.equal([]);
            expect(fs.existsSync(path.join(folder, runWordsName(id)))).to.equal(false);
            expect(await storage.searchExecutionBodies([id], 'item-2999'), 'made whole the next time').to.deep.equal([id]);
        });
    });
});
