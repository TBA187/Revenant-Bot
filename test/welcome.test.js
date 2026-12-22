'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const { Events, MessageFlags } = require('discord.js');
const Welcome = require('../commands/welcome.js');
const guildMemberAdd = require('../events/guildMemberAdd.js');
const guildMemberRemove = require('../events/guildMemberRemove.js');
const missedWelcomes = require('../events/missedWelcomes.js');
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

test('members who joined unnoticed are welcomed once, and nobody is pinged after a raid', async () => {
    const readyAt = Date.now(), minutes = count => readyAt - count * 60_000;
    const cache = new Map(), sent = [], logs = [];
    const posted = (mentioned, at, authorId = 'bot') => ({ author: { id: authorId }, createdTimestamp: at, mentions: { users: new Map([[mentioned, {}]]) } });
    let messages = [posted('welcomed', minutes(20)), posted('returned', minutes(500)), posted('greeted by a member', minutes(5), 'officer')];
    const channel = { isTextBased: () => true, send: async payload => { sent.push(payload.allowedMentions.users[0]); },
        messages: { fetch: async ({ limit }) => new Map(messages.slice(0, limit).map((message, index) => [index, message])) } };
    const guild = { id: 'guild', memberCount: 5, channels: { cache: new Map([['welcome', channel]]) },
        members: { _add: data => cache.get(data.user.id) } };
    guild.client = { user: { id: 'bot' }, rest: { get: async () => [...cache.keys()].map(id => ({ user: { id } })) } };
    const setMembers = joins => {
        cache.clear();
        for (const [id, joinedTimestamp] of Object.entries(joins)) cache.set(id, { ...member(guild), id, joinedTimestamp });
    };
    const run = () => missedWelcomes.welcomeMissedMembers(guild, { welcomeChannelID: 'welcome' }, readyAt, { consoleObject: { log: line => logs.push(line) } });

    setMembers({ old: minutes(3_000), welcomed: minutes(21), returned: minutes(30), 'greeted by a member': minutes(10), live: readyAt + 50 });
    await run();
    assert.deepEqual(sent, ['returned', 'greeted by a member'], 'a join after the new session reaches the normal event');
    assert.match(logs[0], /2 member\(s\) joined while the bot received no events; welcoming them now\./u);

    messages = [...sent.map(id => posted(id, readyAt)), ...messages];
    await run();
    assert.equal(sent.length, 2);
    assert.match(logs[1], /no missing welcomes found/u);

    // A full page that starts after the join cannot show whether the member was welcomed.
    messages = Array.from({ length: 100 }, () => posted('someone', minutes(1)));
    setMembers({ unknown: minutes(2) });
    await run();
    messages = [];
    setMembers(Object.fromEntries(Array.from({ length: 11 }, (_, index) => [`raid${index}`, minutes(3)])));
    await run();
    assert.equal(sent.length, 2);
    assert.match(logs.at(-1), /11 member\(s\).+too many to welcome each one\./u);
});

test('a missed welcome is sent later when Discord is unreachable, and one that Discord refuses is only logged', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const lines = [], sent = [], controller = new AbortController(), joinedTimestamp = Date.now() - 60_000;
    for (const level of ['log', 'error']) t.mock.method(console, level, (...args) => lines.push(`${level} ${args.map(value => value?.message ?? value).join(' ')}`));
    t.after(() => controller.abort());
    const failures = { second: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) };
    const channel = { isTextBased: () => true, send: async ({ allowedMentions: { users: [id] } }) => {
        if (failures[id]) throw failures[id];
        sent.push({ author: { id: 'bot' }, createdTimestamp: Date.now(), mentions: { users: new Map([[id, {}]]) }, id });
    }, messages: { fetch: async () => new Map(sent.map((message, index) => [index, message])) } };
    const client = Object.assign(new EventEmitter(), { user: { id: 'bot' } }), cache = new Map();
    const guild = { id: 'guild', memberCount: 3, client, channels: { cache: new Map([['welcome', channel]]) }, members: { _add: data => cache.get(data.user.id) } };
    client.rest = { get: async () => [...cache.keys()].map(id => ({ user: { id } })) };
    client.guilds = { cache: new Map([['guild', guild]]) };
    for (const [index, id] of ['first', 'second', 'third'].entries()) cache.set(id, { ...member(guild), id, joinedTimestamp: joinedTimestamp + index });
    const settle = async () => { for (let turn = 0; turn < 20; turn++) await new Promise(resolve => setImmediate(resolve)); };

    missedWelcomes.register(client, { guildId: 'guild', welcomeChannelID: 'welcome', shutdownSignal: controller.signal });
    client.emit(Events.ClientReady);
    await settle();
    assert.deepEqual(sent.map(({ id }) => id), ['first']);
    assert.match(lines.at(-1), /^log \[REVENANT LOG\] Member catch-up is waiting for a connection \(ECONNRESET\); trying again in 1m\.$/u);

    failures.second = Object.assign(new Error('Missing Permissions'), { code: 50013, status: 403 });
    t.mock.timers.tick(60_000);
    await settle();
    assert.deepEqual(sent.map(({ id }) => id), ['first', 'third'], 'nobody is welcomed twice');
    assert.deepEqual(lines.slice(-2), ['error [REVENANT LOG] Missed welcome of second failed: Missing Permissions',
        'log [REVENANT LOG] Member catch-up succeeded after 1 failed attempt(s).']);
    t.mock.timers.tick(60 * 60_000);
    await settle();
    assert.equal(sent.length, 2);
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
