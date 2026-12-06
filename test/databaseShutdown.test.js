// Cover database shutdown and refusing work after the pool has closed.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { DatabaseHealthTracker } = require('../db/DatabaseHealthTracker.js');
const abortHelpers = require('../utils/abortable.js');

function databaseFixture({ wrapperEnv = { STORAGE_MODE: 'json' } } = {}) {
    const pools = [];
    const factoryModule = { exports: {} };
    const consoleObject = { log() {}, warn() {}, error() {} };
    const factoryContext = {
        module: factoryModule,
        process: { env: wrapperEnv },
        console: consoleObject,
        setTimeout,
        clearTimeout,
        AbortController,
        require(name) {
            if (name === 'mysql2/promise') return { createPool(config) {
                const pool = {
                    config, calls: 0, endCalls: 0,
                    query: async () => { pool.calls++; return [[{ ok: 1 }]]; },
                    getConnection: async () => ({ query: pool.query, release() {}, destroy() {} }),
                    end: async () => { pool.endCalls++; }
                };
                pools.push(pool);
                return pool;
            } };
            if (name === './DatabaseHealthTracker.js') return { DatabaseHealthTracker };
            if (name === '../utils/abortable.js') return abortHelpers;
            throw new Error(`Unexpected factory import: ${name}`);
        }
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../db/createDatabaseConnection.js'), 'utf8'), factoryContext);

    const wrapperModule = { exports: {} };
    const wrapperContext = {
        module: wrapperModule,
        process: { env: wrapperEnv },
        require(name) {
            if (name === 'dotenv') return { config() {} };
            if (name === './createDatabaseConnection.js') return factoryModule.exports;
            throw new Error(`Unexpected wrapper import: ${name}`);
        }
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../db/db-conn.js'), 'utf8'), wrapperContext);
    return { db: wrapperModule.exports, pools, createDatabaseConnection: factoryModule.exports };
}

test('database creates the standard Revenant pool with no lease pool', async () => {
    const { db, pools } = databaseFixture();
    assert.equal(pools.length, 1);
    assert.equal(db.createLeasePool, undefined);
    await db.end();
});

test('standard DB_* config belongs to Revenant and ignores SCOUT_DB_*', async () => {
    const env = {
        STORAGE_MODE: 'json',
        DB_HOST: 'revenant-host', DB_USER: 'revenant-user', DB_NAME: 'revenant',
        SCOUT_DB_HOST: 'shared-host', SCOUT_DB_USER: 'shared-user', SCOUT_DB_NAME: 'cc_scouting'
    };
    const { db, pools } = databaseFixture({ wrapperEnv: env });
    assert.equal(db.hasRequiredConfig, true);
    assert.equal(pools[0].config.host, 'revenant-host');
    assert.equal(pools[0].config.database, 'revenant');
    await db.end();
});
test('the scouting pool reads only SCOUT_DB_* and remains separate from DB_*', async () => {
    const { createDatabaseConnection, pools } = databaseFixture();
    const env = {
        STORAGE_MODE: 'auto',
        DB_HOST: 'revenant-host', DB_USER: 'revenant-user', DB_NAME: 'revenant',
        SCOUT_DB_HOST: 'shared-host', SCOUT_DB_USER: 'shared-user',
        SCOUT_DB_PASSWORD: 'shared-password', SCOUT_DB_NAME: 'cc_scouting', SCOUT_DB_PORT: '3307'
    };
    const scoutingDb = createDatabaseConnection({
        env, envPrefix: 'SCOUT_DB', logPrefix: 'SCOUT DB LOG',
        validateConfig: ({ database }, values) => database.toLowerCase() === values.DB_NAME.toLowerCase()
            ? 'Scouting and Revenant databases must be distinct.' : null
    });
    assert.equal(scoutingDb.hasRequiredConfig, true);
    const config = pools.at(-1).config;
    assert.equal(config.host, 'shared-host');
    assert.equal(config.user, 'shared-user');
    assert.equal(config.password, 'shared-password');
    assert.equal(config.database, 'cc_scouting');
    assert.equal(config.port, '3307');
    assert.equal(await scoutingDb.initPromise, true);
    await scoutingDb.end();
});

test('DB_* credentials alone never enable shared scouting database access', async () => {
    const { createDatabaseConnection, pools } = databaseFixture();
    const scoutingDb = createDatabaseConnection({
        env: { STORAGE_MODE: 'auto', DB_HOST: 'revenant-host', DB_USER: 'revenant-user', DB_NAME: 'revenant' },
        envPrefix: 'SCOUT_DB', logPrefix: 'SCOUT DB LOG'
    });
    assert.equal(scoutingDb.hasRequiredConfig, false);
    assert.equal(pools.at(-1).config.database, undefined);
    assert.equal(await scoutingDb.initPromise, false);
    assert.equal(pools.at(-1).calls, 0);
    await scoutingDb.end();
});

test('scouting configuration using the Revenant database name stays disconnected', async () => {
    const { createDatabaseConnection, pools } = databaseFixture();
    const env = {
        STORAGE_MODE: 'auto', DB_NAME: 'REVENANT',
        SCOUT_DB_HOST: 'db-host', SCOUT_DB_USER: 'scout-user', SCOUT_DB_NAME: 'revenant'
    };
    const scoutingDb = createDatabaseConnection({
        env, envPrefix: 'SCOUT_DB', logPrefix: 'SCOUT DB LOG',
        validateConfig: ({ database }, values) => database.trim().toLowerCase() === values.DB_NAME.trim().toLowerCase()
            ? 'SCOUT_DB_NAME must differ from DB_NAME.' : null
    });
    assert.equal(scoutingDb.hasRequiredConfig, false);
    assert.equal(pools.at(-1).config.database, undefined);
    assert.equal(await scoutingDb.initPromise, false);
    assert.equal(pools.at(-1).calls, 0);
    await scoutingDb.end();
});

test('closing the database is idempotent and refuses further queries and borrows cleanly', async () => {
    const { db } = databaseFixture();
    await db.initPromise;
    await db.end();
    await db.end();
    assert.equal(db.endCalls, 1);
    await assert.rejects(db.query('late query'), { code: 'BOT_SHUTTING_DOWN' });
    await assert.rejects(db.getConnection(), { code: 'BOT_SHUTTING_DOWN' });
    assert.equal(db.calls, 0);
});