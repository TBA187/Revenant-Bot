'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const vm = require('node:vm');
const mysql = require('mysql2');
const { DatabaseHealthTracker } = require('../db/DatabaseHealthTracker.js');
const abortHelpers = require('../utils/abortable.js');

function databaseFixture() {
    const pools = [];
    const moduleObject = { exports: {} };
    const context = {
        module: moduleObject, process: { env: {} }, console: { log() {}, warn() {}, error() {} },
        setTimeout, clearTimeout, AbortController,
        require(name) {
            if (name === 'mysql2/promise') return { createPool(config) {
                const pool = {
                    config, calls: 0, endCalls: 0,
                    query: async () => { pool.calls++; return [[{ ok: 1 }]]; },
                    getConnection: async () => ({ query: pool.query, release() {}, destroy() {} }),
                    end: async () => { pool.endCalls++; },
                    listeners: {}, on(event, handler) { pool.listeners[event] = handler; }
                };
                pools.push(pool);
                return pool;
            } };
            if (name === './DatabaseHealthTracker.js') return { DatabaseHealthTracker };
            if (name === '../utils/abortable.js') return abortHelpers;
            throw new Error('Unexpected connection import: ' + name);
        }
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../db/createDatabaseConnection.js'), 'utf8'), context);
    return { createDatabaseConnection: moduleObject.exports, pools };
}

const scoutEnv = {
    STORAGE_MODE: 'auto', SCOUT_DB_HOST: 'shared-host', SCOUT_DB_USER: 'shared-user',
    SCOUT_DB_PASSWORD: 'shared-password', SCOUT_DB_NAME: 'cc_scouting', SCOUT_DB_PORT: '3307'
};

test('a query without an answer ends its connection, while an idle connection stays open', async () => {
    const { createDatabaseConnection, pools } = databaseFixture();
    const scoutingDb = createDatabaseConnection({ env: scoutEnv });
    const stream = { setTimeout(ms, onTimeout) { Object.assign(stream, { ms, onTimeout }); }, destroy(error) { stream.error = error; } };
    const connection = { stream };
    pools[0].listeners.connection(connection);
    assert.equal(stream.ms, 30_000);
    stream.onTimeout();
    assert.equal(stream.error, undefined);
    connection._command = {};
    stream.onTimeout();
    assert.equal(stream.error.code, 'ETIMEDOUT');
    await scoutingDb.end();

    // The installed driver uses these names, and this error reaches a waiting query.
    const real = mysql.createConnection({ stream: new PassThrough() });
    assert.ok(real.stream instanceof PassThrough && real._command);
    const failed = new Promise(resolve => real.query('SELECT 1', error => resolve(error)));
    real.stream.destroy(Object.assign(new Error('No answer'), { code: 'ETIMEDOUT' }));
    assert.equal((await failed).code, 'ETIMEDOUT');
});

test('the default pool reads only SCOUT_DB_*', async () => {
    const { createDatabaseConnection, pools } = databaseFixture();
    const scoutingDb = createDatabaseConnection({ env: {
        ...scoutEnv, DB_HOST: 'unused-host', DB_USER: 'unused-user', DB_NAME: 'unused-database'
    } });
    assert.equal(scoutingDb.hasRequiredConfig, true);
    assert.equal(pools.length, 1);
    assert.deepEqual({
        host: pools[0].config.host, user: pools[0].config.user,
        password: pools[0].config.password, database: pools[0].config.database,
        port: pools[0].config.port
    }, {
        host: 'shared-host', user: 'shared-user', password: 'shared-password',
        database: 'cc_scouting', port: '3307'
    });
    assert.equal(await scoutingDb.initPromise, true);
    await scoutingDb.end();
});

test('DB_* credentials alone never enable a database pool', async () => {
    const { createDatabaseConnection, pools } = databaseFixture();
    const scoutingDb = createDatabaseConnection({ env: {
        STORAGE_MODE: 'auto', DB_HOST: 'revenant-host', DB_USER: 'revenant-user', DB_NAME: 'revenant'
    } });
    assert.equal(scoutingDb.hasRequiredConfig, false);
    assert.equal(pools[0].config.database, undefined);
    assert.equal(await scoutingDb.initPromise, false);
    assert.equal(pools[0].calls, 0);
    await scoutingDb.end();
});

test('scouting does not compare its name with unused DB_NAME', async () => {
    const { createDatabaseConnection, pools } = databaseFixture();
    const scoutingDb = createDatabaseConnection({ env: { ...scoutEnv, DB_NAME: 'cc_scouting' } });
    assert.equal(scoutingDb.hasRequiredConfig, true);
    assert.equal(pools[0].config.database, 'cc_scouting');
    await scoutingDb.end();
});

test('closing the scouting pool is idempotent and refuses later queries and borrows', async () => {
    const { createDatabaseConnection } = databaseFixture();
    const scoutingDb = createDatabaseConnection({ env: scoutEnv });
    await scoutingDb.initPromise;
    const callsBeforeClose = scoutingDb.calls;
    await scoutingDb.end();
    await scoutingDb.end();
    assert.equal(scoutingDb.endCalls, 1);
    await assert.rejects(scoutingDb.query('late query'), { code: 'BOT_SHUTTING_DOWN' });
    await assert.rejects(scoutingDb.getConnection(), { code: 'BOT_SHUTTING_DOWN' });
    assert.equal(scoutingDb.calls, callsBeforeClose);
});

test('JSON-only startup cannot query MySQL even with scouting credentials present', async () => {
    const { createDatabaseConnection, pools } = databaseFixture();
    const db = createDatabaseConnection({ env: { ...scoutEnv, STORAGE_MODE: 'json' } });
    assert.equal(db.hasRequiredConfig, false);
    assert.equal(await db.initPromise, false);
    await assert.rejects(db.query('SELECT 1'), { code: 'DATABASE_UNAVAILABLE' });
    await assert.rejects(db.getConnection(), { code: 'DATABASE_UNAVAILABLE' });
    assert.equal(pools[0].calls, 0);
    await db.end();
});
