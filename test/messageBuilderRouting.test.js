'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const SendMessage = require('../commands/send_message.js');
const { createInteractionHandler } = require('../app/interactionRouter.js');

function contextInteraction(overrides = {}) {
    return {
        commandName: 'Edit Bot Embed (Officer)', user: { id: 'officer' }, member: { roles: ['officer'] },
        guild: { id: 'guild' }, channel: { id: 'invocation-channel' }, client: { user: { id: 'bot' } },
        targetMessage: { id: 'message', channelId: 'target-channel', author: { id: 'bot' },
            channel: { id: 'target-channel' }, content: 'Existing bot message', embeds: [] },
        isAutocomplete: () => false, isMessageContextMenuCommand: () => true, isChatInputCommand: () => false,
        ...overrides
    };
}

test('send_message registers its slash command and edit embed context menu', () => {
    const command = new SendMessage({});
    const definitions = command.data.map(builder => builder.toJSON());
    assert.deepEqual(definitions.map(definition => definition.name), ['send_message', 'Edit Bot Embed (Officer)']);
    assert.equal(definitions[1].type, 3);
});

test('the context menu routes to the private Revenant embed editor for an authorized member', async () => {
    const command = new SendMessage({ officerRoleID: 'officer' });
    const opened = [];
    command.controller.createSession = options => ({ open: async interaction => opened.push({ options, interaction }) });
    const interaction = contextInteraction();
    const map = new Map(command.data.map(builder => [builder.toJSON().name, command]));
    const route = createInteractionHandler({ lifecycle: { stopping: false }, commandMap: map,
        commandConfig: {}, consoleObject: { error() {} } });
    await route(interaction);
    assert.equal(opened.length, 1);
    assert.equal(opened[0].options.target.message, interaction.targetMessage);
    assert.equal(opened[0].options.ownerId, 'officer');
});

test('the context menu rejects non-staff and messages authored by another bot', async () => {
    const command = new SendMessage({ officerRoleID: 'officer' });
    const replies = [];
    const unauthorized = contextInteraction({ member: { roles: ['member'] }, async reply(payload) { replies.push(payload); } });
    await command.execute(unauthorized);
    assert.match(replies[0].content, /No permission/u);
    const otherBot = contextInteraction({ targetMessage: { id: 'message', author: { id: 'another-bot' }, channelId: 'channel' },
        async reply(payload) { replies.push(payload); } });
    await command.execute(otherBot);
    assert.match(replies.at(-1).content, /Only Revenant bot messages/u);
});

test('the shared router dispatches message-builder controls', async () => {
    const command = new SendMessage({ officerRoleID: 'officer' });
    const calls = [];
    command.controller.handleButton = async interaction => { calls.push(interaction); return true; };
    const interaction = { customId: 'send_message:session:action', member: { roles: ['officer'] },
        isAutocomplete: () => false, isButton: () => true, isStringSelectMenu: () => false,
        isUserSelectMenu: () => false, isChannelSelectMenu: () => false, isModalSubmit: () => false,
        isMessageContextMenuCommand: () => false, isChatInputCommand: () => false };
    const route = createInteractionHandler({ lifecycle: { stopping: false }, commandMap: new Map([['send_message', command]]),
        commandConfig: {}, consoleObject: { error() {} } });
    await route(interaction);
    assert.deepEqual(calls, [interaction]);
});

test('message edit audit diffs retain the original line grouping', () => {
    const { formatMessageDiff } = require('../features/message-builder/messageDiff.js');
    const diff = formatMessageDiff('old line\nkept line', 'new line\nkept line');
    assert.match(diff, /- old line/u);
    assert.match(diff, /\+ new line/u);
    assert.match(diff, /  kept line/u);
});