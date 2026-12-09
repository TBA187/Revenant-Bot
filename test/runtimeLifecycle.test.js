'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { Events } = require('discord.js');
const { BotApplication } = require('../app/BotApplication.js');
const { createBotApplication } = require('../app/createBotApplication.js');
const { OcrWorkerPool, ocrWorkerPoolFor } = require('../utils/runtimeMemoryOcr.js');

function applicationFixture({ databaseConfigured = false } = {}) {
    const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'revenant-runtime-'));
    const client = new EventEmitter();
    const processObject = new EventEmitter();
    const calls = { login: [], destroy: 0, scoutingDatabaseEnd: 0, scoutStarts: 0, scoutStops: 0, auditFlushes: 0, logStops: 0, healthStarts: 0, healthStops: 0, presence: [] };
    client.user = { tag: 'Revenant Test Bot', setPresence: value => calls.presence.push(value) };
    client.login = async token => { calls.login.push(token); return 'connected'; };
    client.destroy = () => { calls.destroy++; };
    const lifecycle = { stopping: false, controller: new AbortController() };
    Object.defineProperty(lifecycle, 'signal', { get: () => lifecycle.controller.signal });
    const scoutDb = { hasRequiredConfig: databaseConfigured, initPromise: Promise.resolve(false), async end() { calls.scoutingDatabaseEnd++; } };
    const scoutServers = {
        contexts: () => [], searchContexts: () => [],
        async start() { calls.scoutStarts++; },
        async stop() { calls.scoutStops++; }
    };
    const commandConfig = { client, guildId: '', pvpScoutStore: null, pvpScoutIngestor: null,
        scoutServer: 'silver', dungeonRunsFile: path.join(tempDirectory, 'dungeon_runs.json') };
    const app = new BotApplication({
        appConfig: { guildId: '' }, runtimeLogging: { stop() { calls.logStops++; } }, processObject,
        rootPath: path.resolve(__dirname, '..'), token: 'test-token', clientId: 'test-client', client,
        commandConfig, commandMap: new Map(), scoutServers,
        scoutAuditLogger: { async flush() { calls.auditFlushes++; } },
        runtimeHealth: { start() { calls.healthStarts++; }, stop() { calls.healthStops++; } },
        lifecycle, scoutDb
    });
    return { app, calls, client, lifecycle, processObject, cleanup: () => fs.rmSync(tempDirectory, { recursive: true, force: true }) };
}

test('bot bootstrap starts with only scouting storage and shuts down idempotently', async t => {
    const f = applicationFixture();
    t.after(f.cleanup);
    await f.app.start();
    assert.equal(f.app.db, undefined);
    assert.equal(f.app.commandConfig.db, undefined);
    assert.equal(f.app.commandConfig.scoutDb, undefined);
    assert.deepEqual(f.calls.login, ['test-token']);
    assert.deepEqual([...f.app.commandMap.keys()].sort(), ['Edit Bot Embed (Officer)', 'dungeon_recruitment', 'dungeon_reminders', 'forlorn', 'hoopa', 'meloetta', 'randompvp', 'scout', 'scout-review', 'scout-settings', 'scout-stats', 'send_message', 'victini', 'welcome', 'xmas_dungeon']);
    assert.equal(f.client.listenerCount(Events.MessageCreate), 2);

    f.client.emit(Events.ClientReady, f.client);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.calls.presence.length, 1);
    assert.equal(f.calls.scoutStarts, 0);
    assert.equal(f.calls.healthStarts, 1, 'memory monitoring starts once Discord is ready');

    const firstShutdown = f.app.shutdown('unit test');
    assert.equal(f.app.shutdown('duplicate request'), firstShutdown);
    await firstShutdown;
    assert.equal(f.lifecycle.signal.aborted, true);
    assert.equal(f.calls.destroy, 1);
    assert.equal(f.calls.scoutingDatabaseEnd, 1);
    assert.equal(f.calls.scoutStops, 1);
    assert.equal(f.calls.auditFlushes, 1);
    assert.equal(f.calls.logStops, 1);
    assert.equal(f.calls.healthStops, 1);
    assert.equal(f.processObject.listenerCount('SIGINT'), 0);
    assert.equal(f.processObject.listenerCount('SIGTERM'), 0);
});

test('ready starts scout ingestion only when the shared scouting database is configured', async t => {
    const f = applicationFixture({ databaseConfigured: true });
    t.after(f.cleanup);
    await f.app.onReady();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.calls.scoutStarts, 1);
    assert.equal(f.calls.presence[0].activities[0].name, 'Revenant');
});

test('ready does not start scout ingestion without the shared scouting database', async t => {
    const f = applicationFixture();
    t.after(f.cleanup);
    await f.app.onReady();
    assert.equal(f.calls.scoutStarts, 0);
    await f.app.shutdown('unit test');
});

test('application creation rejects missing Discord credentials before constructing database access', () => {
    assert.throws(() => createBotApplication({ appConfig: {}, processObject: { env: {} } }), /TOKEN and CLIENT_ID/u);
    assert.throws(() => createBotApplication({ appConfig: {}, processObject: { env: { TOKEN: 'test-token' } } }), /TOKEN and CLIENT_ID/u);
});

test('OCR tasks run serially, keep activity scopes balanced and close after queued work', async () => {
    let releaseFirst;
    let firstStarted;
    const started = new Promise(resolve => { firstStarted = resolve; });
    const blocked = new Promise(resolve => { releaseFirst = resolve; });
    const calls = [], activity = { begin(label) { calls.push(['begin', label]); return () => calls.push(['finish', label]); } };
    const worker = { async recognize(value) {
        calls.push(['recognize-start', value]);
        if (value === 'first') { firstStarted(); await blocked; }
        calls.push(['recognize-end', value]);
        return value;
    }, async terminate() { calls.push(['terminate']); } };
    const pool = new OcrWorkerPool({ worker, activity, idleTimeoutMs: 0 });
    const first = pool.run(() => pool.recognize('first'), { label: 'Silver scout' });
    await started;
    const second = pool.run(() => pool.recognize('second'), { label: 'Random scan' });
    const close = pool.close();
    assert.equal(pool.snapshot().pending, 3);
    assert.deepEqual(calls.filter(([kind]) => kind === 'recognize-start'), [['recognize-start', 'first']]);
    releaseFirst();
    assert.deepEqual(await Promise.all([first, second, close]), ['first', 'second', undefined]);
    assert.equal(pool.healthSnapshot().tasksCompleted, 2);
    assert.deepEqual(calls.filter(([kind]) => kind === 'recognize-start'), [
        ['recognize-start', 'first'], ['recognize-start', 'second']
    ]);
    assert.equal(calls.filter(([kind]) => kind === 'terminate').length, 1);
    assert.equal(calls.filter(([kind]) => kind === 'begin').length, 2);
    assert.equal(calls.filter(([kind]) => kind === 'finish').length, 2);
});

test('failed OCR workers are discarded and the next task can create a healthy worker', async () => {
    let created = 0;
    const terminated = [];
    const pool = new OcrWorkerPool({ idleTimeoutMs: 0, workerFactory: async () => {
        const id = ++created;
        return { async recognize() { if (id === 1) throw new Error('bad image'); return 'read'; }, async terminate() { terminated.push(id); } };
    } });
    await assert.rejects(pool.run(() => pool.recognize('image')), /bad image/u);
    assert.equal(pool.snapshot().workers, 0);
    assert.deepEqual(terminated, [1]);
    assert.equal(await pool.run(() => pool.recognize('image')), 'read');
    assert.equal(created, 2);
    assert.deepEqual(pool.healthSnapshot(), {
        workers: 1, creating: false, pending: 0, tasksStarted: 2, tasksCompleted: 1, tasksFailed: 1, peakProcessRss: 0
    });
    await pool.close();
    assert.deepEqual(terminated, [1, 2]);
});

test('injected OCR factories receive isolated pools', () => {
    assert.notEqual(ocrWorkerPoolFor({ workerFactory: async () => ({}) }), ocrWorkerPoolFor({ workerFactory: async () => ({}) }));
});
test('OCR recycles at the Revenant memory budget even if the host limit is larger or missing', async () => {
    const MiB = 1024 * 1024;
    let container = { used: 120 * MiB, workingSet: 100 * MiB, limit: 512 * MiB };
    const pool = new OcrWorkerPool({ containerMemory: async () => container, rssUsage: () => 110 * MiB });
    assert.equal(await pool.memoryPressure(), false);
    container = { used: 110 * MiB, limit: 512 * MiB };
    assert.equal(await pool.memoryPressure(), true);
    container = null;
    assert.equal(await pool.memoryPressure(), true);
});
