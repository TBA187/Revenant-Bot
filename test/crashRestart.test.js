// Checks that a crash stops the bot cleanly, starts it again in place and never loops without end.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Events } = require('discord.js');
const { BotApplication } = require('../app/BotApplication.js');
const { CrashRestart } = require('../utils/crashRestart.js');

function fakeProcess({ env = {}, platform = 'linux', execve = true, uptimeSeconds = 60 } = {}) {
    const calls = [];
    return Object.assign(new EventEmitter(), {
        calls, uptime: () => uptimeSeconds, env: { ...env }, platform, execPath: '/usr/local/bin/node', execArgv: [], argv: ['/usr/local/bin/node', '/home/container/index.js'],
        exit(code) { calls.push(['exit', code]); },
        ...(execve ? { execve(file, args, nextEnv) { calls.push(['execve', file, args, nextEnv]); } } : {})
    });
}

function captureConsole(t) {
    const lines = [];
    for (const level of ['log', 'warn', 'error']) {
        t.mock.method(console, level, (...args) => lines.push(`${level} ${args.map(value => value?.message ?? value).join(' ')}`));
    }
    return lines;
}

function createApplication(processObject, { delay = async () => {}, scoutServers = { stop: async () => {} } } = {}) {
    const events = [];
    const controller = new AbortController();
    const client = Object.assign(new EventEmitter(), { isReady: () => true, destroy() { events.push('client destroyed'); } });
    const application = new BotApplication({
        client, processObject, scoutServers, commandMap: new Map(), commandConfig: {},
        lifecycle: { stopping: false, controller, signal: controller.signal },
        scoutAuditLogger: { flush: async () => {} },
        scoutDb: { end: async () => { events.push('database closed'); } },
        runtimeLogging: { stop() { events.push('logging stopped'); } },
        crashRestart: new CrashRestart({ hostEnv: { PATH: '/usr/bin' }, processObject, delay })
    });
    application.bootstrap = async () => {};
    void application.start();
    return { application, client, events };
}

test('an uncaught exception shuts the bot down cleanly and starts it again with the host environment', async t => {
    const lines = captureConsole(t);
    const processObject = fakeProcess({ env: { PATH: '/usr/bin', TOKEN: 'from-env-file' } });
    const { application, events } = createApplication(processObject);
    processObject.emit('uncaughtException', new Error('Opening handshake has timed out for from-env-file'));
    await application.shutdownPromise;

    assert.deepEqual(events, ['client destroyed', 'database closed', 'logging stopped']);
    const [name, file, args, env] = processObject.calls[0];
    assert.deepEqual([name, file, args], ['execve', '/usr/local/bin/node', ['/usr/local/bin/node', '/home/container/index.js']]);
    assert.deepEqual(Object.keys(env), ['PATH', 'BOT_CRASH_STATE'], 'values from .env are read again by the new process');
    const [report] = lines.filter(line => line.startsWith('error'));
    assert.match(report, /^error \[REVENANT LOG\] Unexpected error; the bot is stopping: Error: Opening handshake has timed out for \[redacted\]\n\s+at /u);
    // Reached only because the fake execve returns.
    assert.deepEqual(processObject.calls[1], ['exit', 1]);

    lines.length = 0;
    const restarted = fakeProcess({ env });
    const next = createApplication(restarted);
    assert.match(lines.find(line => line.startsWith('warn')), /^warn \[REVENANT LOG\] The bot restarted after an unexpected error: Error: Opening handshake/u);
    assert.equal(restarted.env.BOT_CRASH_STATE, undefined, 'child processes do not receive the crash state');
    await next.application.shutdown('test');
});

test('crashes in a row wait longer each time but never leave the bot stopped', async t => {
    const lines = captureConsole(t);
    let env = {};
    const waits = [];
    const crashAfter = async uptimeSeconds => {
        lines.length = 0;
        const restart = new CrashRestart({ hostEnv: {}, processObject: fakeProcess({ env, uptimeSeconds }),
            delay: async ms => { waits.push(ms / 1000); } });
        env = await restart.waitForRestart(new Error('persistent fault'));
        return [...lines];
    };
    for (let crash = 1; crash <= 9; crash++) await crashAfter(60);
    assert.deepEqual(waits, [1, 10, 30, 60, 120, 300, 900, 900, 900]);
    assert.deepEqual(await crashAfter(60), ['log [REVENANT LOG] Restarting in 15m (10 crashes in a row).']);
    assert.deepEqual(await crashAfter(30 * 60), ['log [REVENANT LOG] Restarting in 1s.'], 'a stable run starts a new series');
});

test('the bot exits for the host to handle when it cannot replace itself or is asked to stop', async t => {
    captureConsole(t);
    for (const options of [{ platform: 'win32' }, { execve: false }]) {
        const processObject = fakeProcess(options);
        const { application } = createApplication(processObject);
        processObject.emit('uncaughtException', new Error('crash'));
        await application.shutdownPromise;
        assert.deepEqual(processObject.calls, [['exit', 1]]);
    }

    const processObject = fakeProcess();
    const { application } = createApplication(processObject, { delay: (_ms, signal) => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true });
        processObject.emit('uncaughtException', new Error('late error'));
        processObject.emit('SIGTERM');
    }) });
    processObject.emit('uncaughtException', new Error('crash'));
    await application.shutdownPromise;
    assert.deepEqual(processObject.calls, [['exit', 1]]);
});

test('a normal stop never restarts the bot, even when an error follows', async t => {
    captureConsole(t);
    const processObject = fakeProcess();
    const { application } = createApplication(processObject);
    processObject.emit('SIGTERM');
    processObject.emit('uncaughtException', new Error('late error'));
    await application.shutdownPromise;
    assert.deepEqual(processObject.calls, [['exit', 0]]);
});

test('a part that fails or never finishes stopping does not keep the bot from exiting', async t => {
    const lines = captureConsole(t);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const processObject = fakeProcess();
    const { application, events } = createApplication(processObject, { scoutServers: { stop: () => new Promise(() => {}) } });
    application.discordTransport = { stop() { throw new Error('already closed'); } };
    const stopping = application.shutdown('SIGTERM');
    for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual([events, processObject.calls], [['client destroyed'], []], 'the database stays open for work that is finishing');
    t.mock.timers.tick(5_000);
    await stopping;
    assert.deepEqual(events, ['client destroyed', 'database closed', 'logging stopped']);
    assert.deepEqual(processObject.calls, [['exit', 0]]);
    assert.ok(lines.includes('error [REVENANT LOG] Cleanup failed: already closed'));
});

test('the bot restarts when Discord ends the connection for good, but not while it is still logging in', async t => {
    captureConsole(t);
    const processObject = fakeProcess();
    const { application, client } = createApplication(processObject);
    client.isReady = () => false;
    client.emit(Events.ShardDisconnect, { code: 4014 }, 0);
    assert.equal(application.shutdownPromise, null);
    client.isReady = () => true;
    client.emit(Events.ShardDisconnect, { code: 4004 }, 0);
    await application.shutdownPromise;
    assert.match(JSON.parse(processObject.calls[0][3].BOT_CRASH_STATE).error, /close code 4004/u);
});

test('a damaged crash state is ignored', () => {
    for (const text of ['', 'not json', '{}', 'null', '{"crashes":"x"}', '{"crashes":-1,"error":"x"}', '{"crashes":[1,2],"error":"x"}']) {
        const restart = new CrashRestart({ hostEnv: {}, processObject: fakeProcess({ env: { BOT_CRASH_STATE: text } }) });
        assert.deepEqual([restart.crashes, restart.previousError], [0, null]);
    }
});
