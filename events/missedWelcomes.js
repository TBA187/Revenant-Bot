// Welcomes members who joined while the bot was offline or had lost its Discord session.
'use strict';

const { Events, SnowflakeUtil } = require('discord.js');
const { fetchGuildMemberRoster } = require('../utils/guildMemberRoster.js');
const { availableGuild } = require('../utils/networkErrors.js');
const { RetryingTask, runPart } = require('../utils/retryingTask.js');
const welcome = require('./guildMemberAdd.js');

const DAY_MS = 24 * 60 * 60_000;
const MAX_AGE_MS = 30 * DAY_MS;
// More joins than this in one gap are a raid or a very long absence, so nobody is pinged.
const MAX_WELCOMES = 25;
const PAGE_SIZE = 100;
// A bot that is killed can leave the last joins without a welcome.
const INTERRUPTED_MS = 5 * 60_000;

// IDs of the members whom the bot has mentioned in the channel, with the time of the last mention.
async function mentionedSince(channel, since, botId) {
    const mentioned = new Map();
    for (let after = String(SnowflakeUtil.generate({ timestamp: since })); ;) {
        const page = [...(await channel.messages.fetch({ limit: PAGE_SIZE, after, cache: false })).values()];
        for (const message of page) if (message.author.id === botId) {
            for (const id of message.mentions.users.keys()) mentioned.set(id, Math.max(mentioned.get(id) ?? 0, message.createdTimestamp));
        }
        if (page.length < PAGE_SIZE) return mentioned;
        after = page.map(message => message.id).reduce((newest, id) => (BigInt(id) > BigInt(newest) ? id : newest));
    }
}

// Members who joined between the two times sent no event. Revenant does not save who joined, so its messages in the
// welcome channel show who was welcomed.
async function welcomeMissedMembers(guild, config, since, readyAt, { consoleObject = console } = {}) {
    const channel = guild.channels.cache.get(config.welcomeChannelID);
    if (!channel?.isTextBased()) return;
    const start = Math.max(since, readyAt - MAX_AGE_MS) - INTERRUPTED_MS;
    const members = await fetchGuildMemberRoster(guild, { signal: config.shutdownSignal });
    const joined = [...members.values()].filter(member => member.joinedTimestamp >= start && member.joinedTimestamp < readyAt)
        .sort((first, second) => first.joinedTimestamp - second.joinedTimestamp);
    const mentioned = joined.length ? await mentionedSince(channel, start, guild.client.user.id) : new Map();
    const missed = joined.filter(member => !(mentioned.get(member.id) >= member.joinedTimestamp));
    if (config.shutdownSignal?.aborted) return;
    if (!missed.length) {
        consoleObject.log('[REVENANT LOG] Member catch-up: no missing welcomes found.');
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
        const { lastOnline } = config;
        const task = new RetryingTask({ name: 'Member catch-up', signal: config.shutdownSignal, work: async () => {
            const readyAt = Date.now(), { missedSince: since, latestGap } = lastOnline;
            if (since === null) return;
            await welcomeMissedMembers(availableGuild(client, config.guildId), config, since, readyAt);
            if (!config.shutdownSignal?.aborted) lastOnline.caughtUp(latestGap);
        } });
        const catchUp = () => { void task.start(); };
        const missed = ({ since }) => lastOnline.missed(since);
        client.on('missedEvents', missed);
        // An outage on Discord's side withholds the server's events although the connection stays up.
        const withheld = () => lastOnline.missed(Date.now());
        client.on(Events.GuildUnavailable, withheld);
        client.once(Events.ClientReady, () => {
            // Without a saved time, only the last day is checked.
            if (lastOnline.missedSince === null) lastOnline.missed(Date.now() - DAY_MS);
            lastOnline.start();
            for (const event of [Events.ShardReady, Events.GuildAvailable]) client.on(event, catchUp);
            catchUp();
        });
        config.shutdownSignal?.addEventListener('abort', () => {
            client.removeListener('missedEvents', missed);
            client.removeListener(Events.GuildUnavailable, withheld);
            for (const event of [Events.ShardReady, Events.GuildAvailable]) client.removeListener(event, catchUp);
        }, { once: true });
    }
};
