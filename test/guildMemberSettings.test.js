// Check that server preferences survive roster changes and that settings-only accounts never count as guild members.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ScoutRosterStore } = require('../features/pvp-scouting/ScoutRosterStore.js');

function fixture(row) {
    const calls = [];
    const store = new ScoutRosterStore({ guildMemberRoleID: 'role', db: { async query(sql, params) {
        calls.push({ query: sql, params });
        return [row ? [{ ...row }] : []];
    } } });
    store.schemaReady = true;
    return { store, calls };
}

function member(current = true) {
    return { user: { id: 'user', username: 'Account', globalName: 'Global' }, nickname: 'IGN',
        roles: { cache: new Set(current ? ['role'] : []) } };
}

test('roster profile updates and role changes leave the server preference untouched', async () => {
    const f = fixture({ selected_server: 'silver' });
    await f.store.saveMember(member(), 'guild', 'current');
    await f.store.saveMember(member(false), 'guild', 'former');
    await f.store.updateMemberProfile(member(), 'guild');
    await f.store.handleMemberRemove(member(false), 'guild');
    for (const call of f.calls.filter(value => value.query)) assert.doesNotMatch(call.query, /selected_server/u);
    const remove = f.calls.find(call => call.query?.includes("status = IF(status = 'current', 'former', status)"));
    assert.ok(remove, 'leaving the server must not turn settings-only accounts into former guild members');
});

test('settings-only names are excluded from scout member warnings and OCR member context', async () => {
    const f = fixture({ discord_id: 'user', status: 'other', server_nickname: 'IGN', username: 'Account' });
    assert.deepEqual(await f.store.ocrMemberContext('guild', 'user'), { memberNames: [], authorNames: [] });
    f.store.friendlyRowForIgn = async () => null;
    assert.equal(await f.store.noticeForIgn('guild', 'IGN'), null);
});
