'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const DungeonRecruitment = require('../commands/dungeon_recruitment.js');

function commandFixture(t, { scoutingDb, revenantDb }) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'revenant-dungeon-db-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const command = new DungeonRecruitment({
        db: revenantDb,
        scoutDb: scoutingDb,
        dungeonRunsFile: path.join(directory, 'dungeon_runs.json')
    });
    command.storageMode = 'auto';
    t.after(() => command.stop());
    return command;
}

test('dungeon recruitment receives the Revenant pool and not the shared scouting pool', t => {
    const scoutingDb = { hasRequiredConfig: true, async query() { assert.fail('Scouting DB was queried by dungeon recruitment.'); } };
    const revenantDb = { hasRequiredConfig: false, async query() { assert.fail('Unconfigured Revenant DB was queried.'); } };
    const command = commandFixture(t, { scoutingDb, revenantDb });
    assert.strictEqual(command.db, revenantDb);
    assert.equal(command.hasMysqlCredentials(), false);
    assert.equal(command.canUseMysql(), false);
});

test('dungeon reads run records through the standard Revenant pool only', async t => {
    let scoutingQueries = 0;
    let revenantQueries = 0;
    const scoutingDb = { hasRequiredConfig: true, async query() { scoutingQueries++; return [[]]; } };
    const revenantDb = { hasRequiredConfig: true, async query() { revenantQueries++; return [[]]; } };
    const command = commandFixture(t, { scoutingDb, revenantDb });
    assert.equal(command.canUseMysql(), true);
    assert.equal(await command.loadMysqlRuns(), true);
    assert.equal(revenantQueries, 1);
    assert.equal(scoutingQueries, 0);
});