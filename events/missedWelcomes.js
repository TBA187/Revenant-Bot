// Welcomes members who joined while the bot was offline or had lost its Discord session.
'use strict';

const { Events } = require('discord.js');
const { fetchGuildMemberRoster } = require('../utils/guildMemberRoster.js');
const { RetryingTask, runPart } = require('../utils/retryingTask.js');
const welcome = require('./guildMemberAdd.js');

const MAX_AGE_MS = 24 * 60 * 60_000;
// More joins than this in one gap are a raid or a long absence, so nobody is pinged.
const MAX_WELCOMES = 10;
const PAGE_SIZE = 100;

// Members who joined before readyAt sent no event to this session. Revenant stores no members, so its messages in the
// welcome channel show who was welcomed.
async function welcomeMissedMembers(guild, config, readyAt, { consoleObject = console } = {}) {
    const channel = guild.channels.cache.get(config.welcomeChannelID);
    if (!channel?.isTextBased()) return;
    const members = await fetchGuildMemberRoster(guild, { signal: config.shutdownSignal });
    const recent = [...members.values()].filter(member => member.joinedTimestamp < readyAt && readyAt - member.joinedTimestamp < MAX_AGE_MS);
    const messages = [...(await channel.messages.fetch({ limit: PAGE_SIZE, cache: false })).values()];
    const readBackTo = messages.length < PAGE_SIZE ? 0 : Math.min(...messages.map(message => message.createdTimestamp));
    const welcomed = member => messages.some(message => message.author.id === guild.client.user.id
        && message.createdTimestamp >= member.joinedTimestamp && message.mentions.users.has(member.id));
    const missed = recent.filter(member => member.joinedTimestamp > readBackTo && !welcomed(member))
        .sort((first, second) => first.joinedTimestamp - second.joinedTimestamp);
    if (config.shutdownSignal?.aborted) return;
    if (!missed.length) {
        consoleObject.log('[REVENANT LOG] Member catch-up: no missing welcomes found for the last 24 hours.');
        return;
    }
    const skipped = missed.length > MAX_WELCOMES;
    consoleObject.log(`[REVENANT LOG] Member catch-up: ${missed.length} member(s) joined while the bot received no events; `
        + (skipped ? 'too many to welcome each one.' : 'welcoming them now.'));
    if (skipped) return;
    // Another attempt finds the welcomes that were already sent in the channel.
    for (const member of missed) await runPart(`Missed welcome of ${member.id}`, () => welcome.sendWelcome(member, config), consoleObject);
}

module.exports = {
    welcomeMissedMembers,
    register(client, config) {
        let readyAt = 0;
        const task = new RetryingTask({ name: 'Member catch-up', signal: config.shutdownSignal, work: async () => {
            const guild = client.guilds.cache.get(config.guildId);
            if (guild) await welcomeMissedMembers(guild, config, readyAt);
        } });
        const catchUp = () => {
            readyAt = Date.now();
            void task.start();
        };
        client.once(Events.ClientReady, () => {
            client.on(Events.ShardReady, catchUp);
            catchUp();
        });
        config.shutdownSignal?.addEventListener('abort', () => client.removeListener(Events.ShardReady, catchUp), { once: true });
    }
};
