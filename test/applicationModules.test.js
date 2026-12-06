// Check module discovery, event failures and cooldown cleanup without starting the bot.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { discoverModules, registerEvents } = require('../app/moduleLoader.js');
const { CommandCooldowns } = require('../app/CommandCooldowns.js');

test('module discovery preserves the one-level boundary that keeps nested helpers out of command loading', () => {
    const rootPath = path.resolve('offline');
    const modules = discoverModules(rootPath, 'commands', { readdirSync(directory, options) {
        if (options) return [{ name: 'pvp-king', isDirectory: () => true },
            { name: 'ping.js', isDirectory: () => false }, { name: 'old.js.backup', isDirectory: () => false }];
        assert.equal(directory, path.join(rootPath, 'commands/pvp-king'));
        return ['pvp_crown.js', 'utils', 'old.js.backup'];
    } });
    assert.deepEqual(modules.map(entry => entry.basePath + entry.file), ['./commands/pvp-king/pvp_crown.js', './commands/ping.js']);
});

test('registered events observe sync throws and async rejections and preserve once listeners', async () => {
    const client = new EventEmitter(), errors = [];
    const lifecycle = { stopping: false };
    const syncError = new Error('sync'), asyncError = new Error('async');
    registerEvents({ client, lifecycle, commandConfig: {},
        consoleObject: { log() {}, error: (...args) => errors.push(args) },
        modules: [
            { file: 'sync.js', event: { name: 'sync', once: true, execute() { throw syncError; } } },
            { file: 'async.js', event: { name: 'async', async execute() { throw asyncError; } } }
        ] });
    client.emit('sync'); client.emit('sync'); client.emit('async');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(errors.map(args => args[1]), [syncError, asyncError]);
    lifecycle.stopping = true;
    client.emit('async');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(errors.length, 2);
});

test('cooldowns retain expiry and server keys while sweeping inactive users', () => {
    let now = 1000;
    const cooldowns = new CommandCooldowns({ now: () => now, sweepIntervalMs: 1000 });
    assert.equal(cooldowns.onCooldown('user', 'gold:crown', 2), false);
    assert.equal(cooldowns.onCooldown('user', 'gold:crown', 2), true);
    assert.equal(cooldowns.onCooldown('user', 'silver:crown', 2), false);
    cooldowns.onCooldown('inactive-user', 'xp_msg', 1);
    now = 2000;
    assert.equal(cooldowns.onCooldown('user', 'gold:crown', 2), true);
    assert.equal(cooldowns.entries.has('inactive-user:xp_msg'), false);
    now = 3000;
    assert.equal(cooldowns.onCooldown('user', 'gold:crown', 2), false);
    assert.equal(cooldowns.entries.has('user:silver:crown'), false);
});
