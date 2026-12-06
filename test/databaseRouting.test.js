'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createBotApplication } = require('../app/createBotApplication.js');

test('application composition routes all scout stores to SCOUT_DB and exposes only DB to commands', t => {
    const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'revenant-db-routing-'));
    t.after(() => fs.rmSync(tempDirectory, { recursive: true, force: true }));
    const env = {
        TOKEN: 'unit-test-token', CLIENT_ID: 'unit-test-client',
        STORAGE_MODE: 'json', DB_NAME: 'revenant', SCOUT_DB_NAME: 'cc-scouting'
    };
    const revenantDb = { hasRequiredConfig: false, initPromise: Promise.resolve(false), async end() {} };
    const scoutingDb = { hasRequiredConfig: false, initPromise: Promise.resolve(false), async end() {} };
    let scoutingFactoryOptions;
    const app = createBotApplication({
        appConfig: { guildId: '', pvpScoutingChannelID: '' },
        processObject: { env },
        rootPath: tempDirectory,
        dependencies: {
            revenantDb,
            createDatabaseConnection(options) {
                scoutingFactoryOptions = options;
                return scoutingDb;
            }
        }
    });
    t.after(() => app.client.destroy());

    assert.strictEqual(app.db, revenantDb);
    assert.strictEqual(app.scoutDb, scoutingDb);
    assert.strictEqual(app.commandConfig.db, revenantDb);
    assert.equal(app.commandConfig.scoutDb, undefined);
    assert.strictEqual(app.commandConfig.scoutRosterStore.db, scoutingDb);
    assert.strictEqual(app.commandConfig.guildMemberStore.db, scoutingDb);
    assert.strictEqual(app.commandConfig.pvpScoutStore.db, scoutingDb);
    assert.strictEqual(app.scoutServers.get('silver').store.db, scoutingDb);
    assert.strictEqual(app.scoutServers.get('gold').store.db, scoutingDb);
    assert.strictEqual(scoutingFactoryOptions.env, env);
    assert.equal(scoutingFactoryOptions.envPrefix, 'SCOUT_DB');
    assert.equal(scoutingFactoryOptions.logPrefix, 'SCOUT DB LOG');
    assert.equal(scoutingFactoryOptions.validateConfig({ database: 'cc-scouting' }, env), null);
    assert.match(scoutingFactoryOptions.validateConfig({ database: 'REVENANT' }, env), /must differ from DB_NAME/u);
});