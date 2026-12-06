'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { MessageFlags } = require('discord.js');
const Welcome = require('../commands/welcome.js');
const guildMemberAdd = require('../events/guildMemberAdd.js');
const guildMemberRemove = require('../events/guildMemberRemove.js');
const { BotApplication } = require('../app/BotApplication.js');
const { REVENANT_EMOJI_URL } = require('../features/welcomeMessages.js');

const MEMBER_ID = '123456789012345678';
const CONFIG = { leaderRoleID: 'leader', adminRoleID: 'admin', officerRoleID: 'officer' };
function member(guild) {
    return { id: MEMBER_ID, guild, user: { username: 'NewMember' }, displayAvatarURL: () => 'https://example.com/avatar.png' };
}
function interaction(target, role = 'officer') {
    const calls = [];
    const i = { calls, user: { id: 'caller' }, member: { roles: [role] }, guild: { memberCount: 42 },
        options: { getMember: () => target } };
    for (const name of ['reply', 'deferReply', 'editReply', 'followUp']) i[name] = async payload => { calls.push([name, payload]); };
    return i;
}

test('/welcome answers with one public reply, Revenant branding and only the selected member mention', async () => {
    const i = interaction(member());
    await new Welcome(CONFIG).execute(i);
    assert.deepEqual(i.calls.map(call => call[0]), ['reply']);
    const payload = i.calls[0][1];
    assert.equal(payload.flags, undefined);
    assert.match(payload.content, /Welcome to Revenant/u);
    assert.deepEqual(payload.allowedMentions, { users: [MEMBER_ID] });
    const embed = payload.embeds[0].toJSON();
    assert.match(embed.footer.text, /Revenant Server.*42 members/u);
    assert.equal(embed.footer.icon_url, 'attachment://revenant_logo.webp');
    assert.equal(payload.files[0].name, 'revenant_logo.webp');
    assert.ok(fs.existsSync(payload.files[0].attachment));
    assert.doesNotMatch(JSON.stringify(payload), /<#\s*>/u);
});

test('/welcome links configured channels and remains limited to Leaders, Admins and Officers', async () => {
    const config = { ...CONFIG, welcomeRulesChannelID: 'rules', welcomeHelpChannelID: 'help' };
    for (const role of ['leader', 'admin', 'officer']) {
        const i = interaction(member(), role);
        await new Welcome(config).execute(i);
        assert.match(i.calls[0][1].embeds[0].toJSON().description, /<#rules>/u);
        assert.match(i.calls[0][1].embeds[0].toJSON().description, /<#help>/u);
    }
    for (const unauthorizedConfig of [CONFIG, {}]) {
        const i = interaction(member(), 'member');
        i.options.getMember = () => assert.fail('The selected member must not be read.');
        await new Welcome(unauthorizedConfig).execute(i);
        assert.deepEqual(i.calls, [['reply', { content: '### ❌  No permission!', flags: MessageFlags.Ephemeral }]]);
    }
});

test('/welcome rejects a user who is not in the server privately', async () => {
    const i = interaction(null);
    await new Welcome(CONFIG).execute(i);
    assert.equal(i.calls[0][1].flags, MessageFlags.Ephemeral);
    assert.equal(i.calls[0][1].embeds, undefined);
});

test('the join message uses Spanish channel guidance, the member avatar and the optimized banner', async t => {
    const sent = [];
    const channel = { isTextBased: () => true, send: async payload => { sent.push(payload); } };
    const guild = { memberCount: 42, channels: { cache: new Map([['welcome', channel]]) } };
    t.mock.method(process, 'cwd', () => 'elsewhere');
    await guildMemberAdd.execute(member(guild), { welcomeChannelID: 'welcome' });
    assert.equal(sent.length, 1);
    const [payload] = sent;
    assert.equal(payload.flags, undefined);
    assert.equal(payload.content, '**🎉 ¡Bienvenido, <@' + MEMBER_ID + '>! 🎉**');
    assert.deepEqual(payload.allowedMentions, { users: [MEMBER_ID] });
    const embed = payload.embeds[0].toJSON();
    assert.match(embed.description, /\*\*Bienvenido al servidor de ¡REVENANT! Disfruta tu estadía aquí\.\*\*/u);
    assert.match(embed.description, /\*\*📖 Reglas y roles: <#689618210458173490>\*\*/u);
    assert.match(embed.description, /\*\*🚨 Anuncios: <#536748676970971172>\*\*/u);
    assert.match(embed.description, /\*\*📚 Guías: <#1413715159775576114>\*\*/u);
    assert.doesNotMatch(embed.description, /Equipos PvP|Dungeon Top/u);
    assert.equal(embed.thumbnail.url, 'https://example.com/avatar.png');
    assert.equal(embed.image.url, 'attachment://revenant_banner.webp');
    assert.equal(embed.footer.text, 'Revenant Server • 42 members');
    assert.equal(embed.footer.icon_url, REVENANT_EMOJI_URL);
    assert.ok(embed.timestamp);
    assert.deepEqual(payload.files.map(file => file.name), ['revenant_banner.webp']);
    assert.ok(fs.existsSync(payload.files[0].attachment));
    await guildMemberAdd.execute(member(guild), { welcomeChannelID: 'missing' });
    await guildMemberAdd.execute(member(guild), { welcomeChannelID: '' });
    assert.equal(sent.length, 1);
});

test('the leave embed uses the plain username, shared footer and goodbye thumbnail', async () => {
    const sent = [];
    const channel = { isTextBased: () => true, send: async payload => { sent.push(payload); } };
    const guild = { memberCount: 42, channels: { cache: new Map([['leave', channel]]) } };
    await guildMemberRemove.execute(member(guild), { leaveChannelID: 'leave' });

    assert.equal(sent.length, 1);
    const [payload] = sent;
    assert.equal(payload.content, undefined);
    assert.deepEqual(payload.allowedMentions, { parse: [] });
    const embed = payload.embeds[0].toJSON();
    assert.equal(embed.description, '### NewMember ¡Hasta la vista, veiveee! 😢');
    assert.equal(embed.color, 0xD9534F);
    assert.equal(embed.thumbnail.url, 'attachment://bulbasaur_bye.webp');
    assert.equal(embed.image, undefined);
    assert.equal(embed.footer.text, 'Revenant Server • 42 members');
    assert.equal(embed.footer.icon_url, REVENANT_EMOJI_URL);
    assert.ok(embed.timestamp);
    assert.equal(payload.files[0].name, 'bulbasaur_bye.webp');
    assert.ok(fs.existsSync(payload.files[0].attachment));
});

test('the activity reads Watching Revenant at startup', async t => {
    t.mock.method(console, 'log', () => {});
    const presence = [];
    const app = Object.create(BotApplication.prototype);
    Object.assign(app, { lifecycle: { stopping: false }, client: { user: { tag: 'Revenant#0000', setPresence: value => presence.push(value) } },
        scoutDb: { hasRequiredConfig: false } });
    await app.onReady();
    assert.equal(presence.length, 1);
    assert.equal(presence[0].activities[0].name, 'Revenant');
    assert.equal(presence[0].activities[0].type, require('discord.js').ActivityType.Watching);
});
