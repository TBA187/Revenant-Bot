// Checks the shared scouting tables and the Revenant write scope.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PvpScoutStore } = require('../features/pvp-scouting/PvpScoutStore.js');
const { ScoutRosterStore } = require('../features/pvp-scouting/ScoutRosterStore.js');
const { publishedScoutDatabase, verifyScoutTables, archiveTables } = require('../features/pvp-scouting/ScoutDatabase.js');

test('Revenant verifies the existing scouting tables through SELECT only', async () => {
    const statements = [];
    const db = { async query(sql) { statements.push(sql); return [[]]; } };
    const silver = new PvpScoutStore({ db, channelId: 'silver', server: 'silver' });
    const roster = new ScoutRosterStore({ db });
    const shared = new PvpScoutStore({ db: publishedScoutDatabase(db), searchAllServer: true });
    const verify = () => Promise.all([silver.ensureSchema(), roster.ensureSchema(), shared.ensureSchema()]);
    await Promise.all([verify(), verify()]);
    assert.deepEqual(statements.sort(), [...archiveTables.map(table => `SELECT 1 FROM ${table} LIMIT 0`),
        'SELECT 1 FROM pvp_scout_messages LIMIT 0'].sort());
});

test('schema checks recover after a failed read and validate all identifiers first', async () => {
    let calls = 0;
    const db = { async query() {
        calls++;
        if (calls === 1) throw new Error('Database unreachable');
    } };
    await assert.rejects(verifyScoutTables(db, ['pvp_scout_messages', 'unknown']), /Unknown scouting table/u);
    assert.equal(calls, 0);
    await assert.rejects(verifyScoutTables(db, ['pvp_scout_messages']), /Database unreachable/u);
    await verifyScoutTables(db, ['pvp_scout_messages']);
    assert.equal(calls, 2);
});

test('published lookups have no write path or transaction', async () => {
    const calls = [];
    const raw = { query: (...args) => { calls.push(args); return Promise.resolve([[]]); },
        getConnection: () => { throw new Error('Public lookups cannot borrow a transaction'); } };
    const shared = publishedScoutDatabase(raw);
    assert.equal(shared.getConnection, undefined);
    for (const sql of ['DELETE FROM pvp_scout_messages', 'UPDATE pvp_scout_messages SET is_deleted = 1',
        'CREATE TABLE pvp_scout_messages (id int)']) assert.throws(() => shared.query(sql), /only be read/u);
    assert.deepEqual(calls, []);
    await shared.query('SELECT * FROM pvp_scout_messages WHERE server = ?', ['silver']);
    assert.deepEqual(calls, [['SELECT * FROM pvp_scout_messages WHERE server = ?', ['silver'], undefined]]);
});

test('Revenant rejects writes for a foreign channel or guild before accessing shared storage', async () => {
    const db = { query() { assert.fail('Foreign write reached the database'); } };
    const silver = new PvpScoutStore({ db, channelId: 'rev-channel', guildId: 'rev-guild', server: 'silver' });
    await assert.rejects(silver.saveMessage({ messageId: '1', channelId: 'cc-channel' }), /another server archive/u);
    await assert.rejects(silver.saveMessage({ messageId: '1', guildId: 'cc-guild' }), /another Discord guild/u);
    await assert.rejects(silver.saveMessageFeedback('1', { reaction: '👍' }, 'cc-channel'), /another server archive/u);
    await assert.rejects(silver.markDeleted('1', 'cc-channel'), /another server archive/u);
    const roster = new ScoutRosterStore({ db, guildId: 'rev-guild' });
    await assert.rejects(roster.removeMember('cc-guild', '1'), /another Discord guild/u);
});

test('duplicate messages and feedback can only update rows in the same channel', async () => {
    const upserts = [];
    const db = { async query(sql) {
        if (sql.includes('ON DUPLICATE KEY UPDATE')) upserts.push(sql.split('ON DUPLICATE KEY UPDATE')[1].trim());
        return [[]];
    } };
    const silver = new PvpScoutStore({ db, channelId: 'rev-channel', guildId: 'rev-guild', server: 'silver' });
    await silver.saveMessage({ messageId: '100000000000000001', content: 'Player' });
    await silver.saveMessageFeedback('100000000000000001', { reaction: '👍' });
    assert.equal(upserts.length, 2);
    for (const update of upserts) {
        const assignments = update.split(/,\s*\n/u);
        assert.ok(assignments.length > 1);
        for (const assignment of assignments) assert.match(assignment.trim(), /^\w+ = IF\(channel_id = VALUES\(channel_id\),/u);
        assert.doesNotMatch(update, /^\s*channel_id =/mu);
    }
});
