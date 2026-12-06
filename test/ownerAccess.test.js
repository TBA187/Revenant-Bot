// Exercises the Revenant owner's command and control access without Discord roles.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Scout = require('../commands/scout.js');
const ScoutStats = require('../commands/scout-stats.js');
const RandomPvp = require('../commands/randompvp.js');
const ScoutReview = require('../commands/scout-review.js');
const ScoutSettings = require('../commands/scout-settings.js');
const DungeonRecruitment = require('../commands/dungeon_recruitment.js');
const SendMessage = require('../commands/send_message.js');
const Welcome = require('../commands/welcome.js');
const { ScoutSourceManager } = require('../features/pvp-scouting/ScoutSourceManager.js');
const { handleScoutDeletionInteraction } = require('../features/pvp-scouting/ScoutDeletionReview.js');

const config = { tbaUserID: '100000000000000001', guildId: '100000000000000002', officerRoleID: 'officer' };
function interaction(userId = config.tbaUserID, guildId = config.guildId) {
    return { user: { id: userId }, member: { roles: [] }, guildId, inGuild: () => Boolean(guildId) };
}

test('the configured owner can use member commands, scouting staff tools, and dungeon reminders', async t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'revenant-owner-'));
    const dungeon = new DungeonRecruitment({ ...config, dungeonRunsFile: path.join(directory, 'runs.json') });
    t.after(async () => {
        await dungeon.stop();
        fs.rmSync(directory, { recursive: true, force: true });
    });
    const commands = [
        [new Scout(config), 'canUse'],
        [new ScoutStats(config), 'canUse'],
        [new RandomPvp(config), 'canUse'],
        [new ScoutReview(config), 'isStaff'],
        [new ScoutSettings(config), 'isStaff'],
        [new ScoutSourceManager(config), 'isStaff'],
        [dungeon, 'hasReminderPermission']
    ];
    for (const [command, check] of commands) {
        assert.equal(Boolean(command[check](interaction())), true, command.constructor.name);
        assert.equal(Boolean(command[check](interaction('100000000000000003'))), false, command.constructor.name);
        assert.equal(Boolean(command[check](interaction(config.tbaUserID, '100000000000000004'))), false,
            command.constructor.name);
    }
});

test('the owner can open a message builder and welcome a member without staff roles', async () => {
    const owner = interaction();
    const replies = [];
    const bannerMember = { id: '100000000000000003', displayAvatarURL: () => 'https://example.com/avatar.png' };
    const channel = { send: () => assert.fail('Opening the private preview must not publish the message') };
    Object.assign(owner, {
        guild: { id: config.guildId, memberCount: 2 },
        channel,
        isMessageContextMenuCommand: () => false,
        options: { getMember: () => bannerMember, getChannel: () => null, getString: () => null },
        async reply(payload) { replies.push(payload); },
        async deferReply() {},
        async editReply(payload) { replies.push(payload); }
    });
    await new Welcome(config).execute(owner);
    assert.deepEqual(replies[0].allowedMentions, { users: [bannerMember.id] });
    const send = new SendMessage(config);
    await send.execute(owner);
    const [session] = send.sessions.values();
    assert.ok(session);
    assert.equal(session.accessError(owner), null);
    assert.match(session.accessError(interaction(bannerMember.id)), /another user/u);
    assert.match(session.accessError(interaction(config.tbaUserID, '100000000000000004')), /No permission/u);

    for (const method of ['handleButton', 'handleSelect', 'handleModal']) {
        const control = { ...owner, customId: 'send_message:session:action' };
        send.controller[method] = async received => {
            assert.strictEqual(received, control);
            return true;
        };
        assert.equal(await send[method](control), true);
    }
});

test('the owner can handle persistent scout deletion controls without staff roles', async () => {
    const messageId = '100000000000000005';
    const calls = [];
    const authorized = { ...interaction(), customId: `scout-deleted:keep:silver:${messageId}` };
    const options = { ...config, scoutServers: { get: server => {
        assert.equal(server, 'silver');
        return { ingestor: { deletions: { async handleInteraction(interaction, action, id) {
            calls.push([interaction.user.id, action, id]);
            return true;
        } } } };
    } } };
    assert.equal(await handleScoutDeletionInteraction(authorized, options), true);
    assert.deepEqual(calls, [[config.tbaUserID, 'keep', messageId]]);
    const replies = [];
    const otherMember = { ...authorized, ...interaction('100000000000000003'),
        async reply(payload) { replies.push(payload); } };
    assert.equal(await handleScoutDeletionInteraction(otherMember, options), true);
    assert.equal(calls.length, 1);
    assert.match(replies[0].content, /Only the guild leader/u);
});
