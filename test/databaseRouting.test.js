'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createBotApplication } = require('../app/createBotApplication.js');

test('application creates only the shared scouting pool and routes scout stores through it', async t => {
    const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'revenant-db-routing-'));
    t.after(() => fs.rmSync(tempDirectory, { recursive: true, force: true }));
    const env = {
        TOKEN: 'unit-test-token', CLIENT_ID: 'unit-test-client', STORAGE_MODE: 'auto',
        DB_HOST: 'unused-host', DB_USER: 'unused-user', DB_NAME: 'unused-database',
        SCOUT_DB_HOST: 'shared-host', SCOUT_DB_USER: 'crow_control_database_user', SCOUT_DB_NAME: 'shared-database'
    };
    const queries = [];
    const scoutingDb = { hasRequiredConfig: false, initPromise: Promise.resolve(false), async end() {},
        async query(sql) { queries.push(sql); return [[]]; } };
    let factoryCalls = 0;
    let scoutingFactoryOptions;
    const app = createBotApplication({
        appConfig: { guildId: '', pvpScoutingChannelID: '' },
        processObject: { env }, rootPath: tempDirectory,
        dependencies: { createDatabaseConnection(options) {
            factoryCalls++;
            scoutingFactoryOptions = options;
            return scoutingDb;
        } }
    });
    t.after(() => app.client.destroy());

    assert.equal(factoryCalls, 1);
    assert.equal(app.db, undefined);
    assert.strictEqual(app.scoutDb, scoutingDb);
    assert.equal(app.commandConfig.db, undefined);
    assert.equal(app.commandConfig.scoutDb, undefined);
    const owned = app.commandConfig.scoutRosterStore.db;
    assert.strictEqual(owned, scoutingDb);
    assert.strictEqual(app.commandConfig.guildMemberStore.db, owned);
    assert.strictEqual(app.commandConfig.pvpScoutStore.db, owned);
    assert.strictEqual(app.scoutServers.get('silver').store.db, owned);
    await app.scoutServers.get('gold').store.ensureSchema();
    await owned.query('SELECT * FROM guild_members');
    assert.deepEqual(queries, ['SELECT 1 FROM pvp_scout_messages LIMIT 0', 'SELECT * FROM guild_members']);
    assert.strictEqual(scoutingFactoryOptions.env, env);
    assert.equal(scoutingFactoryOptions.envPrefix, 'SCOUT_DB');
    assert.equal(scoutingFactoryOptions.logPrefix, 'SCOUT DB LOG');
    assert.equal(scoutingFactoryOptions.validateConfig, undefined);
});
