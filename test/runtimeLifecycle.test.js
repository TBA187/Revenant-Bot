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
const { LastOnline } = require('../utils/lastOnline.js');
const { RunningWork } = require('../utils/runningWork.js');

function applicationFixture({ databaseConfigured = false } = {}) {
    const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'revenant-runtime-'));
    const client = new EventEmitter();
    const calls = { exits: [], login: [], destroy: 0, scoutingDatabaseEnd: 0, scoutStarts: 0, scoutStops: 0, auditFlushes: 0, logStops: 0, healthStarts: 0, healthStops: 0, presence: [] };
    const processObject = Object.assign(new EventEmitter(), { exit: code => calls.exits.push(code) });
    client.guilds = { cache: new Map() };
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
    const lastOnline = new LastOnline({ filePath: path.join(tempDirectory, 'last_online.json') });
    const commandConfig = { client, lastOnline, shutdownSignal: lifecycle.signal, guildId: '', pvpScoutStore: null, pvpScoutIngestor: null,
        scoutServer: 'silver', dungeonRunsFile: path.join(tempDirectory, 'dungeon_runs.json') };
    const app = new BotApplication({
        appConfig: { guildId: '' }, runtimeLogging: { stop() { calls.logStops++; } }, processObject,
        rootPath: path.resolve(__dirname, '..'), token: 'test-token', clientId: 'test-client', client,
        commandConfig, commandMap: new Map(), scoutServers,
        scoutAuditLogger: { async flush() { calls.auditFlushes++; } },
        runtimeHealth: { start() { calls.healthStarts++; }, stop() { calls.healthStops++; } },
        crashRestart: { previousError: null },
        lifecycle, runningWork: new RunningWork(), scoutDb, lastOnline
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
    assert.deepEqual(f.calls.exits, [0]);
    assert.equal(f.processObject.listenerCount('SIGINT'), 0);
    assert.equal(f.processObject.listenerCount('SIGTERM'), 0);
    assert.equal(f.processObject.listenerCount('unhandledRejection'), 0);
    assert.equal(f.client.listenerCount(Events.ShardReconnecting), 0);
    assert.equal(f.client.listenerCount(Events.ShardReady), 0);
    assert.equal(f.client.listenerCount(Events.ShardResume), 0);
    assert.equal(f.client.listenerCount(Events.ShardError), 0);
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

test('CommandRegistration retries failed guild command registration with backoff and cancels on abort', async () => {
    const { CommandRegistration } = require('../utils/commandRegistration.js');
    const logs = [];
    const errors = [];
    const scheduled = [];
    const canceled = [];
    let nextId = 1;
    let attempts = 0;
    const controller = new AbortController();
    const registration = new CommandRegistration({
        signal: controller.signal,
        consoleObject: { log: msg => logs.push(msg), error: (...args) => errors.push(args) },
        schedule: (fn, ms) => {
            const id = nextId++;
            scheduled.push({ id, fn, ms, unref() {} });
            return id;
        },
        cancel: id => canceled.push(id),
        retryMs: 1000,
        maxRetryMs: 3000,
        register: async () => {
            attempts++;
            if (attempts <= 2) throw new Error('temporary REST outage');
            return 15;
        }
    });

    await registration.start();
    assert.equal(attempts, 1);
    assert.equal(errors.length, 1);
    assert.equal(scheduled[0].ms, 1000);

    await scheduled[0].fn();
    assert.equal(attempts, 2);
    assert.equal(errors.length, 2);
    assert.equal(scheduled[1].ms, 2000);

    await scheduled[1].fn();
    assert.equal(attempts, 3);
    assert.equal(registration.complete, true);
    assert.ok(logs.some(line => line.includes('Registered 15 guild commands.')));

    const abortScheduled = [];
    const abortCanceled = [];
    const abortController = new AbortController();
    const abortRegistration = new CommandRegistration({
        signal: abortController.signal,
        consoleObject: { log: () => {}, error: () => {} },
        schedule: (fn, ms) => {
            abortScheduled.push({ id: 99, fn, ms });
            return 99;
        },
        cancel: id => abortCanceled.push(id),
        register: async () => { throw new Error('outage'); }
    });
    await abortRegistration.start();
    assert.equal(abortScheduled.length, 1);
    abortController.abort();
    assert.deepEqual(abortCanceled, [99]);
    assert.equal(abortRegistration.stopped, true);
});

test('a failed catch-up runs again with growing waits until it succeeds, and raises one alert per cause', async t => {
    const { PvpScoutIngestor } = require('../features/pvp-scouting/PvpScoutIngestor.js');
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const warnings = [];
    t.mock.method(console, 'log', () => {});
    t.mock.method(console, 'warn', line => warnings.push(line));
    const store = { ensureSchema: async () => {}, autocomplete: async () => [], refreshAutomaticRecords: async () => 0,
        listMessagesAfter: async () => [], promoteRootIgn: async () => {}, setRootLinks: async () => {} };
    const client = Object.assign(new EventEmitter(), { guilds: { cache: new Map() } });
    const ingestor = new PvpScoutIngestor({ client, store, ocr: {}, channelId: '9',
        feedback: { restorePending: async () => {}, stop: async () => {} } });
    const failures = [Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' }), new Error('Unknown column'), new Error('Unknown column')];
    let runs = 0;
    ingestor.catchUpMessages = async () => {
        const failure = failures[runs++];
        if (failure) throw failure;
        ingestor.catchupReady = true;
    };
    const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); };

    await ingestor.start();
    await settle();
    for (const [minutes, expectedRuns] of [[1, 2], [2, 3], [4, 4]]) {
        t.mock.timers.tick(minutes * 60_000 - 1);
        await settle();
        assert.equal(runs, expectedRuns - 1, `waits ${minutes} minute(s)`);
        t.mock.timers.tick(1);
        await settle();
        assert.equal(runs, expectedRuns);
    }
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /Catch-up paused: Unknown column; retrying automatically\.$/u);
    t.mock.timers.tick(24 * 60 * 60_000);
    await settle();
    assert.equal(runs, 4, 'a completed catch-up does not repeat');

    // A live message that could not be archived leaves a gap for the next catch-up.
    ingestor.saveMessage = async () => { throw new Error('MySQL is temporarily unavailable'); };
    await assert.rejects(ingestor.handleCreate({ id: '10', attachments: new Map(), embeds: [] }), /temporarily unavailable/u);
    t.mock.timers.tick(60_000);
    await settle();
    assert.equal(runs, 5);
    ingestor.catchupReady = false;
    ingestor.retryCatchup();
    await ingestor.stop();
    t.mock.timers.tick(24 * 60 * 60_000);
    await settle();
    assert.equal(runs, 5, 'no catch-up starts after stop()');
});

test('PvpScoutIngestor runs non-overlapping catch-up after missing events, ignores ShardResume and removes listeners on stop', async t => {
    const { PvpScoutIngestor } = require('../features/pvp-scouting/PvpScoutIngestor.js');
    t.mock.method(console, 'log', () => {});
    t.mock.method(console, 'warn', () => {});

    const client = Object.assign(new EventEmitter(), { guilds: { cache: new Map() } });
    const store = {
        ensureSchema: async () => {},
        autocomplete: async () => [],
        refreshAutomaticRecords: async () => 0,
        listMessagesAfter: async () => [],
        promoteRootIgn: async () => {},
        setRootLinks: async () => {}
    };
    const ingestor = new PvpScoutIngestor({
        client,
        store,
        ocr: {},
        channelId: '9',
        server: 'silver',
        feedback: { restorePending: async () => {}, stop: async () => {} }
    });
    let catchupCalls = 0;
    let maxConcurrent = 0;
    let active = 0;
    let releaseFirst = null;
    ingestor.catchUpMessages = async () => {
        catchupCalls++;
        active++;
        maxConcurrent = Math.max(maxConcurrent, active);
        if (catchupCalls === 1) {
            await new Promise(resolve => { releaseFirst = resolve; });
        }
        active--;
    };

    await ingestor.start();
    assert.equal(catchupCalls, 1);
    assert.equal(client.listenerCount(Events.ShardReady), 1);

    client.emit(Events.ShardResume, 0, 1);
    await new Promise(setImmediate);
    assert.equal(catchupCalls, 1, 'ShardResume must not trigger history catch-up');

    client.emit(Events.ShardReady, 0);
    client.emit(Events.ShardReady, 0);
    await new Promise(setImmediate);
    assert.equal(catchupCalls, 1, 'overlapping ShardReady events must not start concurrent catch-ups');

    releaseFirst();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(catchupCalls, 2, 'multiple overlapping ShardReady events coalesce into one follow-up catch-up');
    assert.equal(maxConcurrent, 1);

    client.emit(Events.GuildUnavailable, {});
    await new Promise(setImmediate);
    assert.equal(catchupCalls, 2);
    client.emit(Events.GuildAvailable, {});
    await new Promise(setImmediate);
    assert.equal(catchupCalls, 3, 'the end of a server outage without a new session is caught up too');

    await ingestor.stop();
    for (const event of [Events.ShardReady, Events.GuildUnavailable, Events.GuildAvailable]) assert.equal(client.listenerCount(event), 0);
    client.emit(Events.ShardReady, 0);
    await new Promise(setImmediate);
    assert.equal(catchupCalls, 3);
});
