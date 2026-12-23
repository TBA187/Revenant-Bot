'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { BotApplication } = require('../app/BotApplication.js');
const { RunningWork } = require('../utils/runningWork.js');
const DungeonRecruitment = require('../commands/dungeon_recruitment.js');
const messageCreate = require('../events/dungeonRecruitmentReminder.js');
const { registerEvents } = require('../app/moduleLoader.js');

test('all dungeon recruitment and reminder commands are exposed', () => {
    const command = Object.create(DungeonRecruitment.prototype);
    const names = ['forlorn', 'victini', 'meloetta', 'hoopa', 'xmas_dungeon']
        .map(name => command.buildCommand(name).toJSON().name);
    names.push(command.buildReminderCommand().toJSON().name);
    assert.deepEqual(names, ['forlorn', 'victini', 'meloetta', 'hoopa', 'xmas_dungeon', 'dungeon_reminders']);
});

test('the registered messageCreate event dispatches once to each stateful command', async () => {
    const calls = [];
    const command = { async handleMessageCreate(message) { calls.push(message); } };
    const message = { author: { bot: false } };
    const client = new EventEmitter();
    registerEvents({ modules: [{ file: 'dungeonRecruitmentReminder.js', basePath: './events/', event: messageCreate }],
        client, commandConfig: { commandMap: new Map([['forlorn', command], ['meloetta', command]]) },
        lifecycle: { stopping: false }, consoleObject: { log() {}, error(error) { throw error; } } });
    client.emit('messageCreate', message);
    client.emit('messageCreate', { author: { bot: true } });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, [message]);
});

test('application shutdown stops each loaded command once', async t => {
    t.mock.method(console, 'log', () => {});
    let stops = 0;
    const command = { async stop() { stops++; } };
    const exits = [];
    const processObject = Object.assign(new EventEmitter(), { exit: code => exits.push(code) });
    const app = Object.create(BotApplication.prototype);
    Object.assign(app, {
        shutdownPromise: null,
        lifecycle: { stopping: false, controller: new AbortController() }, runningWork: new RunningWork(),
        commandMap: new Map([['first command', command], ['second command name', command]]),
        processHandlers: new Map(), processObject, runtimeLogging: { stop() {} },
        scoutServers: { async stop() {} }, scoutAuditLogger: { async flush() {} },
        client: { destroy() {} }
    });
    await app.shutdown('test');
    assert.equal(stops, 1);
    assert.deepEqual(exits, [0]);
});
