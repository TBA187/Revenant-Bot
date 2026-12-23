'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { EventEmitter } = require('node:events');
const { loadCommands } = require('../app/moduleLoader.js');
const { createInteractionHandler } = require('../app/interactionRouter.js');
const { ScoutServerRegistry } = require('../features/pvp-scouting/ScoutServerRegistry.js');
const { PvpScoutStore } = require('../features/pvp-scouting/PvpScoutStore.js');
const scoutingEvents = require('../events/pvpScouting.js');
const Scout = require('../commands/scout.js');
const { MessageFlags } = require('discord.js');
const { createFakeDatabase } = require('./helpers/fakeDatabase.js');

class FakeStore {
    constructor(options) {
        this.options = options;
        this.server = options.server;
        this.channelId = options.channelId;
        this.dataRevision = 0;
        this.reportCountCalls = [];
    }

    async publicReportCount(ign, channelId) {
        this.reportCountCalls.push([ign, channelId]);
        return 0;
    }
}

class FakeIngestor {
    constructor(options) {
        this.options = options;
        this.started = 0;
        this.stopped = 0;
        this.calls = { create: [], update: [], delete: [], bulk: [] };
    }

    async start() { this.started++; }
    async stop() { this.stopped++; }
    async handleCreate(message) { this.calls.create.push(message); }
    async handleUpdate(message) { this.calls.update.push(message); }
    async handleDelete(message) { this.calls.delete.push(message); }
    async handleDeleteBulk(messages) { this.calls.bulk.push([...messages]); }
}

function registry(config = {}) {
    return new ScoutServerRegistry({
        config: { pvpScoutingChannelID: 'silver-intake', pvpScoutingGoldChannelID: 'gold-intake', ...config },
        db: { async query() { throw new Error('test registry must not query a database'); } },
        Store: FakeStore,
        Ingestor: FakeIngestor,
        dataPath: path.join(__dirname, 'tmp')
    });
}

test('Revenant registers one Silver intake channel while Gold remains searchable and read-only', async () => {
    const scoutServers = registry();
    assert.deepEqual(scoutServers.contexts().map(context => [context.server, context.channelId]), [['silver', 'silver-intake']]);
    assert.equal(scoutServers.forChannel('silver-intake').server, 'silver');
    assert.equal(scoutServers.forChannel('gold-intake'), null);
    assert.equal(scoutServers.get('gold').channelId, '');
    assert.equal(scoutServers.get('gold').ingestor, null);
    assert.equal(scoutServers.get('gold').readOnly, true);
    assert.deepEqual(scoutServers.searchContexts().map(context => context.server), ['gold', 'silver']);

    await scoutServers.start();
    assert.equal(scoutServers.get('silver').ingestor.started, 1);
    assert.equal(scoutServers.get('gold').ingestor, null);
    await scoutServers.stop();
    assert.equal(scoutServers.get('silver').ingestor.stopped, 1);
});

test('scouting message create, edit, delete and bulk-delete events route only to Silver', async () => {
    const scoutServers = registry();
    const client = new EventEmitter();
    client.user = { id: 'revenant-bot' };
    const errors = [];
    const originalError = console.error;
    console.error = (...args) => errors.push(args);
    try {
        scoutingEvents.register(client, { scoutServers });
        const memberMessage = channelId => ({ channelId, id: `${channelId}-message`, author: { id: 'member', bot: false } });
        client.emit('messageCreate', memberMessage('silver-intake'));
        client.emit('messageCreate', memberMessage('gold-intake'));
        client.emit('messageUpdate', {}, memberMessage('silver-intake'));
        client.emit('messageUpdate', {}, memberMessage('gold-intake'));
        client.emit('messageDelete', memberMessage('silver-intake'));
        client.emit('messageDelete', memberMessage('gold-intake'));
        client.emit('messageDeleteBulk', new Map([['1', memberMessage('silver-intake')]]), { id: 'silver-intake' });
        client.emit('messageDeleteBulk', new Map([['2', memberMessage('gold-intake')]]), { id: 'gold-intake' });
        await new Promise(resolve => setImmediate(resolve));
    } finally {
        console.error = originalError;
    }
    const ingestor = scoutServers.get('silver').ingestor;
    assert.equal(ingestor.calls.create.length, 1);
    assert.equal(ingestor.calls.update.length, 1);
    assert.equal(ingestor.calls.delete.length, 1);
    assert.equal(ingestor.calls.bulk.length, 1);
    assert.deepEqual(errors, []);
});

test('/scout defaults to Silver and exposes Gold, Silver and Cross Server in both selectors', async () => {
    const scoutServers = registry();
    const command = new Scout({ scoutServers, scoutArchiveRegistry: scoutServers });
    assert.equal(command.server, 'silver');
    assert.equal(command.viewFor('silver').server, 'silver');
    assert.deepEqual(command.data.toJSON().options.find(option => option.name === 'server').choices.map(({ name, value }) => ({ name, value })),
        [{ name: 'Gold', value: 'gold' }, { name: 'Silver', value: 'silver' }, { name: 'Cross Server', value: 'cross' }]);

    const payload = await command.bindControls({ content: 'Scout results' },
        { ownerId: 'member', token: 'session', ign: 'Blacku', globalSearch: false }, 'session', []);
    const select = payload.components[0].components[0].toJSON();
    assert.deepEqual(select.options.map(option => option.value), ['gold', 'silver', 'cross']);
    assert.equal(select.options.find(option => option.default).value, 'silver');
});

test('command registration contains Revenant features without a server setup prompt', t => {
    const commandMap = new Map();
    const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'revenant-command-load-'));
    t.after(async () => {
        await Promise.allSettled([...new Set(commandMap.values())].map(command => command.stop?.()));
        fs.rmSync(tempDirectory, { recursive: true, force: true });
    });
    const definitions = loadCommands({ rootPath: path.resolve(__dirname, '..'),
        commandConfig: { dungeonRunsFile: path.join(tempDirectory, 'dungeon_runs.json') }, commandMap });
    const names = definitions.map(definition => definition.name).sort();
    assert.deepEqual(names, ['Edit Bot Embed (Officer)', 'dungeon_reminders', 'forlorn', 'hoopa', 'meloetta', 'randompvp', 'scout', 'scout-review', 'scout-settings', 'scout-stats', 'send_message', 'victini', 'welcome', 'xmas_dungeon']);
    assert.equal(names.includes('scout-server-settings'), false);
    const settings = definitions.find(definition => definition.name === 'scout-settings');
    assert.equal(settings.options.some(option => option.name === 'server'), false);
    assert.equal(settings.description.toLowerCase().includes('select server roles'), false);
});
test('a fake database serves Silver report counts without a MySQL service', async () => {
    const fake = createFakeDatabase({ reportCount: 2 });
    const store = new PvpScoutStore({ db: fake.db, server: 'silver', channelId: 'silver-intake' });
    assert.equal(await store.publicReportCount('blacku'), 2);
    const countQuery = fake.calls.find(call => /SELECT COUNT\(\*\) AS total/u.test(call.sql));
    assert.deepEqual(countQuery.params, ['silver-intake', 'blacku']);
    const countQueries = fake.calls.filter(call => /SELECT COUNT\(\*\) AS total/u.test(call.sql)).length;
    assert.equal(await store.publicReportCount('blacku'), 2);
    assert.equal(fake.calls.filter(call => /SELECT COUNT\(\*\) AS total/u.test(call.sql)).length, countQueries);
});

test('an unexpected command error uses the generic interaction fallback', async () => {
    const replies = [], logs = [];
    const secret = 'temporary-interaction-token';
    const handler = createInteractionHandler({
        lifecycle: { stopping: false },
        commandMap: new Map([['randompvp', { async execute() { throw new Error(`failed ${secret}`); } }]]),
        commandConfig: {},
        consoleObject: { error: (...args) => logs.push(args) }
    });
    const interaction = {
        commandName: 'randompvp', token: secret, deferred: false, replied: false,
        isAutocomplete: () => false, isChatInputCommand: () => true,
        isButton: () => false, isStringSelectMenu: () => false, isModalSubmit: () => false,
        async reply(payload) { replies.push(payload); }
    };
    await handler(interaction);
    assert.equal(replies[0].content, '⚠️ Something went wrong!');
    assert.equal(replies[0].flags, MessageFlags.Ephemeral);
    assert.equal(JSON.stringify(logs).includes(secret), false);
});
test('source controls route to the scout manager and user menus route to their command', async () => {
    const calls = [];
    const sourceManager = { async handleInteraction(interaction) { calls.push(interaction.customId); return true; } };
    const settings = { async handleSelect(interaction) { calls.push(interaction.customId); return true; } };
    const handler = createInteractionHandler({ lifecycle: { stopping: false }, commandConfig: {},
        commandMap: new Map([['scout-review', { sourceManager }], ['scout-settings', settings]]) });
    const base = { isAutocomplete: () => false, isChatInputCommand: () => false, isButton: () => false,
        isStringSelectMenu: () => false, isModalSubmit: () => false };
    await handler({ ...base, customId: 'scout-sources:edit:owner:token:silver', isButton: () => true });
    await handler({ ...base, customId: 'scout-settings:member:owner', isUserSelectMenu: () => true });
    assert.deepEqual(calls, ['scout-sources:edit:owner:token:silver', 'scout-settings:member:owner']);
});

test('scout staff interactions use Silver unless they explicitly target Gold', async () => {
    const { interactionServer, staffServer } = require('../features/pvp-scouting/ScoutStaffServers.js');
    const implicit = { options: { getString: () => null }, customId: 'scout-review:queue' };
    assert.equal(await staffServer({}, implicit), 'silver');
    assert.equal(await staffServer({}, { options: { getString: () => 'gold' } }), 'gold');
    assert.equal(interactionServer(implicit), 'silver');
    assert.equal(interactionServer({ customId: 'scout-source:edit:gold' }), 'gold');
});

test('an unexpected failure after defer edits the command reply with the generic message', async () => {
    const edits = [];
    const handler = createInteractionHandler({ lifecycle: { stopping: false },
        commandMap: new Map([['scout', { async execute() { throw new Error('test error'); } }]]),
        commandConfig: {}, consoleObject: { error() {} } });
    const interaction = {
        commandName: 'scout', deferred: true, replied: false,
        isAutocomplete: () => false, isChatInputCommand: () => true,
        isButton: () => false, isStringSelectMenu: () => false, isModalSubmit: () => false,
        async editReply(payload) { edits.push(payload); }
    };
    await handler(interaction);
    assert.deepEqual(edits, [{ content: '⚠️ Something went wrong!', embeds: [], components: [] }]);
});

test('component failures after acknowledgement use one private follow-up', async () => {
    const followUps = [];
    const handler = createInteractionHandler({ lifecycle: { stopping: false },
        commandMap: new Map([['scout', { async handleButton() { throw new Error('test error'); } }]]),
        commandConfig: {}, consoleObject: { error() {} } });
    const interaction = {
        customId: 'pvp-scout:page:owner:1', deferred: true, replied: false,
        isAutocomplete: () => false, isChatInputCommand: () => false,
        isButton: () => true, isStringSelectMenu: () => false, isModalSubmit: () => false,
        async followUp(payload) { followUps.push(payload); }
    };
    await handler(interaction);
    assert.equal(followUps[0].content, '⚠️ Something went wrong!');
    assert.equal(followUps[0].flags, MessageFlags.Ephemeral);
});

test('shutdown ignores new interactions and autocomplete failures never attempt a late response', async () => {
    const logs = [];
    const commandMap = new Map([['scout', {
        async execute() { throw new Error('must not execute while stopping'); },
        async handleAutocomplete() { throw new Error('autocomplete failed'); }
    }]]);
    const handler = createInteractionHandler({ lifecycle: { stopping: true }, commandMap, commandConfig: {},
        consoleObject: { error: (...args) => logs.push(args) } });
    const stopped = { commandName: 'scout', isAutocomplete: () => false, isChatInputCommand: () => true };
    await handler(stopped);
    assert.deepEqual(logs, []);

    const active = createInteractionHandler({ lifecycle: { stopping: false }, commandMap, commandConfig: {},
        consoleObject: { error: (...args) => logs.push(args) } });
    const autocomplete = { commandName: 'scout', isAutocomplete: () => true, isChatInputCommand: () => false,
        async respond() { throw new Error('should not respond after failure'); } };
    await active(autocomplete);
    assert.equal(logs.length, 1);
});
test('/scout execution uses Silver when the server option is omitted and defers privately', async () => {
    const calls = [];
    const command = new Scout({ pvpScoutStore: {} });
    command.canUse = () => true;
    command.viewFor = server => { calls.push(['server', server]); return {
        async teamsPayload(ign, owner, guild) { calls.push(['lookup', ign, owner, guild]); return { content: 'Silver results' }; }
    }; };
    const interaction = {
        user: { id: 'member' }, guild: { id: 'guild' }, options: { getString: name => name === 'in_game_name' ? 'Blacku' : null },
        async deferReply(payload) { calls.push(['defer', payload]); },
        async editReply(payload) { calls.push(['edit', payload]); }
    };
    await command.execute(interaction);
    assert.deepEqual(calls.map(call => call[0]), ['defer', 'server', 'lookup', 'edit']);
    assert.equal(calls.find(call => call[0] === 'server')[1], 'silver');
    assert.equal(calls[0][1].flags, MessageFlags.Ephemeral);
    assert.equal(calls[3][1].content, 'Silver results');
});

test('/scout execution honors an explicit server and reports unavailable archives privately', async () => {
    const command = new Scout({ pvpScoutStore: {} });
    command.canUse = () => true;
    const servers = [];
    command.viewFor = server => { servers.push(server); return server === 'silver' ? {} : null; };
    const edits = [];
    const interaction = {
        user: { id: 'member' }, options: { getString: name => name === 'in_game_name' ? 'Blacku' : name === 'server' ? 'gold' : null },
        async deferReply() {}, async editReply(payload) { edits.push(payload); }
    };
    await command.execute(interaction);
    assert.deepEqual(servers, ['gold']);
    assert.equal(edits[0].content, 'Scouting for that server is temporarily unavailable.');
});

test('/scout denies unauthorized users before opening a response', async () => {
    const command = new Scout({ pvpScoutStore: {} });
    command.canUse = () => false;
    const replies = [], deferred = [];
    await command.execute({
        user: { id: 'outsider' }, options: { getString: () => 'Blacku' },
        async reply(payload) { replies.push(payload); }, async deferReply(payload) { deferred.push(payload); }
    });
    assert.equal(replies[0].content, 'No permission!');
    assert.equal(replies[0].flags, MessageFlags.Ephemeral);
    assert.deepEqual(deferred, []);
});

test('Revenant posts scouting failure warnings to its log channel untagged and hands unread screenshots to CC-Bot', async () => {
    const posted = [];
    const scoutServers = new ScoutServerRegistry({
        config: { pvpScoutingChannelID: 'silver-intake', guildId: 'guild', logChannelID: 'log' },
        db: { async query() { throw new Error('test registry must not query a database'); } },
        Store: FakeStore, Ingestor: FakeIngestor, dataPath: path.join(__dirname, 'tmp'),
        auditLogger: { diagnostic: event => posted.push(event) }
    });
    await scoutServers.get('silver').ingestor.options.failureAlert({ level: 'warn', component: 'PvP scouting', message: 'Could not read screenshot' });
    assert.deepEqual(posted, [{ level: 'warn', component: 'PvP scouting', message: 'Could not read screenshot', mentionOwner: false }]);
    const handoff = scoutServers.get('silver').ingestor.options.ocrHandoff;
    assert.equal(handoff.helperName, 'CC-Bot');
    assert.equal(handoff.channelId, 'silver-intake');
});

test('a control without a handler explains itself, unless a collector has answered it', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const click = async answered => {
        const replies = [], interaction = { customId: 'dungeon:page', deferred: answered, replied: false, isAutocomplete: () => false, isChatInputCommand: () => false,
            isButton: () => true, isModalSubmit: () => false, isStringSelectMenu: () => false, reply: async payload => { replies.push(payload); } };
        const handler = createInteractionHandler({ lifecycle: { stopping: false }, commandConfig: {}, consoleObject: { error: assert.fail },
            commandMap: new Map([['dungeon', { handleButton: async () => false }]]) });
        const handled = handler(interaction);
        for (let turn = 0; turn < 5; turn++) await new Promise(resolve => setImmediate(resolve));
        t.mock.timers.tick(1000);
        await handled;
        return replies;
    };
    const [hint, ...rest] = await click(false);
    assert.match(hint.content, /has expired or belongs to another member/u);
    assert.deepEqual([hint.flags, rest], [MessageFlags.Ephemeral, []]);
    assert.deepEqual(await click(true), []);
});
