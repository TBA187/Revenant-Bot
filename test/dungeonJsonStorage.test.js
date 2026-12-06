'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const DungeonRecruitment = require('../commands/dungeon_recruitment.js');

function makeStoredRun(id, overrides = {}) {
    return {
        id, guildId: 'guild', channelId: 'channel', messageId: 'message-' + id,
        partyLeaderId: 'leader-' + id, partyLeaderName: 'Leader', dungeonKey: 'forlorn',
        startTime: Date.now() + 60 * 60 * 1000, registrationEndTime: null,
        assignments: {}, memberNames: {}, joinOrder: [], status: 'open', closed: false,
        createdAt: Date.now(), remindersEnabled: true, ...overrides
    };
}

function makeCommand(t, storageFile, config = {}) {
    const command = new DungeonRecruitment({ client: new EventEmitter(), dungeonRunsFile: storageFile, ...config });
    t.after(() => command.stop());
    return command;
}

test('dungeon recruitment persists runs only in local JSON', async t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'revenant-dungeon-json-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    let databaseCalls = 0;
    const command = makeCommand(t, path.join(directory, 'dungeon_runs.json'), {
        db: { async query() { databaseCalls++; throw new Error('Unexpected database access'); } },
        scoutDb: { async query() { databaseCalls++; throw new Error('Scouting pool must not be used by dungeons'); } }
    });
    const run = command.deserializeRun(makeStoredRun('active'));
    command.activeRuns.set(run.id, run);

    await command.saveRunsNow();
    const saved = JSON.parse(fs.readFileSync(command.storageFile, 'utf8'));
    assert.equal('db' in command, false);
    assert.equal(databaseCalls, 0);
    assert.deepEqual(Object.keys(saved).sort(), ['runs', 'version']);
    assert.deepEqual(saved.runs.map(value => value.id), ['active']);

    run.closed = true;
    await command.saveRunsNow();
    assert.deepEqual(JSON.parse(fs.readFileSync(command.storageFile, 'utf8')).runs, []);
});

test('dungeon recovery reloads only active JSON runs', async t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'revenant-dungeon-reload-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const storageFile = path.join(directory, 'dungeon_runs.json');
    fs.writeFileSync(storageFile, JSON.stringify({
        version: 1,
        runs: [
            makeStoredRun('open-run'),
            makeStoredRun('closed-run', { status: 'closed_deadline', closed: true })
        ]
    }));
    const command = makeCommand(t, storageFile);

    assert.deepEqual([...command.activeRuns.keys()], ['open-run']);
    await command.saveRunsNow();
    const saved = JSON.parse(fs.readFileSync(storageFile, 'utf8'));
    assert.deepEqual(saved.runs.map(value => value.id), ['open-run']);
});
