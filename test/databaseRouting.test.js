'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createBotApplication } = require('../app/createBotApplication.js');

test('application creates only the shared scouting pool and routes scout stores through it', t => {
    const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'revenant-db-routing-'));
    t.after(() => fs.rmSync(tempDirectory, { recursive: true, force: true }));
    const env = {
        TOKEN: 'unit-test-token', CLIENT_ID: 'unit-test-client', STORAGE_MODE: 'auto',
        DB_HOST: 'unused-host', DB_USER: 'unused-user', DB_NAME: 'unused-database'
    };
    const scoutingDb = { hasRequiredConfig: false, initPromise: Promise.resolve(false), async end() {} };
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
    assert.strictEqual(app.commandConfig.scoutRosterStore.db, scoutingDb);
    assert.strictEqual(app.commandConfig.guildMemberStore.db, scoutingDb);
    assert.strictEqual(app.commandConfig.pvpScoutStore.db, scoutingDb);
    assert.strictEqual(app.scoutServers.get('silver').store.db, scoutingDb);
    assert.strictEqual(app.scoutServers.get('gold').store.db, scoutingDb);
    assert.strictEqual(scoutingFactoryOptions.env, env);
    assert.equal(scoutingFactoryOptions.envPrefix, 'SCOUT_DB');
    assert.equal(scoutingFactoryOptions.logPrefix, 'SCOUT DB LOG');
    assert.equal(scoutingFactoryOptions.validateConfig, undefined);
});
