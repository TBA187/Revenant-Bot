// Checks the one-time import of a retired scouting channel without Discord or MySQL.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { importChannel, parseArguments, sourceChannel, summarizeHistory } = require('../scripts/import-scout-channel.js');
const { attachmentIsImage, canArchiveMessage } = require('../features/pvp-scouting/PvpScoutIngestor.js');

const config = { guildId: '200000000000000001', pvpScoutingChannelID: '200000000000000002', guildMemberRoleID: '200000000000000003' };
const RETIRED = '200000000000000009';

function message(id, { bot = false, image = false } = {}) {
    return { id: String(id), channelId: RETIRED, url: `https://discord.com/channels/${config.guildId}/${RETIRED}/${id}`,
        author: { id: bot ? 'bot' : `member${id}`, bot }, createdTimestamp: Date.UTC(2026, 0, 1) + id * 1000,
        attachments: new Map(image ? [['a', { name: 'shot.png', contentType: 'image/png', url: 'https://cdn.discordapp.com/x.png' }]] : []) };
}

function historyChannel(history, requests = []) {
    return { messages: { async fetch(options) {
        requests.push(options.before || null);
        const page = history.filter(item => !options.before || BigInt(item.id) < BigInt(options.before))
            .sort((a, b) => Number(b.id) - Number(a.id)).slice(0, options.limit);
        // Discord does not promise an order inside a page.
        return new Map(page.reverse().map(item => [item.id, item]));
    } } };
}

test('arguments name one retired channel and never the live scouting channel', () => {
    assert.deepEqual(parseArguments([RETIRED], config), { channelId: RETIRED, apply: false });
    assert.deepEqual(parseArguments([RETIRED, '--apply'], config), { channelId: RETIRED, apply: true });
    assert.throws(() => parseArguments([config.pvpScoutingChannelID, '--apply'], config), /live scouting channel/u);
    assert.throws(() => parseArguments([RETIRED], { ...config, pvpScoutingChannelID: '' }), /pvpScoutingChannelID/u);
    assert.throws(() => parseArguments(['not-a-channel'], config), /Usage/u);
    assert.throws(() => parseArguments([RETIRED, '--force'], config), /Unknown option/u);
});

test('the source channel must be a readable channel in the Revenant guild', async () => {
    const client = channel => ({ channels: { cache: new Map(), async fetch() { return channel; } } });
    const readable = { guildId: config.guildId, messages: { fetch() {} } };
    assert.equal(await sourceChannel(client(readable), RETIRED, config.guildId), readable);
    await assert.rejects(sourceChannel(client({ ...readable, guildId: 'other' }), RETIRED, config.guildId), /Revenant server/u);
    await assert.rejects(sourceChannel(client({ guildId: config.guildId }), RETIRED, config.guildId), /text channel/u);
});

test('a dry run pages through the full history and counts only member messages', async () => {
    const history = Array.from({ length: 150 }, (_, index) => message(1000 + index, { bot: index % 50 === 0, image: index % 3 === 0 }));
    const requests = [];
    const summary = await summarizeHistory(historyChannel(history, requests), 'bot', { canArchiveMessage, attachmentIsImage });
    assert.deepEqual(requests, [null, '1050']);
    assert.equal(summary.messages, 150);
    assert.equal(summary.archivable, 147);
    assert.equal(summary.withImages, history.filter((item, index) => !item.author.bot && index % 3 === 0).length);
    assert.equal(summary.oldest.toISOString(), new Date(Date.UTC(2026, 0, 1) + 1001 * 1000).toISOString());
});

function fakes({ members = [{ discord_id: '1' }], existing = [] } = {}) {
    const calls = { store: null, ingestor: null, saved: [], sections: [], rebuilds: 0, stops: 0, built: 0 };
    class Roster {
        constructor(options) { this.options = options; }
        async memberRowsForGuild(guildId) { assert.equal(guildId, config.guildId); return members; }
    }
    // A checkpoint write would move the live channel's catch-up past its own unread messages.
    class Store {
        constructor(options) { calls.store = options; }
        async ensureSchema() {}
        async getMessage(id) { return existing.includes(String(id)) || calls.saved.some(row => row.messageId === String(id)) ? {} : null; }
        async saveMessage(record) { calls.saved.push(record); return { message_id: record.messageId }; }
        async syncSections(saved, sections) { calls.sections.push([saved.message_id, sections]); }
        async publicReportCount(ign) { assert.equal(ign, null); return 12; }
        async pendingReviewCount() { return 3; }
    }
    class Ingestor {
        constructor(options) { calls.ingestor = options; }
        async buildRecord(item) {
            calls.built++;
            await calls.during?.(item);
            return { messageId: item.id, channelId: item.channelId, sourceUrl: item.url, extraSections: [{ content: 'second report' }] };
        }
        async enqueue(task) { return task(); }
        async rebuildGroups() { calls.rebuilds++; }
        async stop() { calls.stops++; }
    }
    return { calls, Store, Ingestor, Roster };
}

test('imported messages join the live Silver archive and keep their original source links', async () => {
    const history = [message(1001), message(1002, { bot: true }), message(1003, { image: true }), message(1004)];
    const { calls, Store, Ingestor, Roster } = fakes({ existing: ['1004'] });
    const result = await importChannel({ client: { user: { id: 'bot' } }, db: {}, config, channel: historyChannel(history),
        log: () => {}, Store, Ingestor, Roster, canArchiveMessage });
    assert.deepEqual(result, { checked: 4, imported: 2, reports: 12, pending: 3 });
    assert.equal(calls.store.channelId, config.pvpScoutingChannelID);
    assert.equal(calls.store.server, 'silver');
    assert.equal(calls.ingestor.channelId, config.pvpScoutingChannelID);
    assert.equal(calls.ingestor.officerChannelId, undefined);
    assert.deepEqual(calls.saved.map(record => record.messageId), ['1003', '1001']);
    assert.ok(calls.saved.every(record => record.channelId === config.pvpScoutingChannelID));
    assert.ok(calls.saved.every(record => record.sourceUrl.includes(`/${RETIRED}/`)));
    assert.deepEqual(calls.sections, [['1003', [{ content: 'second report' }]], ['1001', [{ content: 'second report' }]]]);
    assert.equal(calls.rebuilds, 1);
    assert.equal(calls.stops, 1);
});

test('the import needs the saved member list and stops once when interrupted', async () => {
    const empty = fakes({ members: [] });
    await assert.rejects(importChannel({ client: {}, db: {}, config, channel: historyChannel([message(1001)]),
        canArchiveMessage, ...empty }), /member list/u);
    assert.equal(empty.calls.built, 0);

    const interrupted = fakes();
    const controller = new AbortController();
    interrupted.calls.during = async () => controller.abort();
    const result = await importChannel({ client: {}, db: {}, config, channel: historyChannel([message(1001), message(1002)]),
        signal: controller.signal, log: () => {}, canArchiveMessage,
        Store: interrupted.Store, Ingestor: interrupted.Ingestor, Roster: interrupted.Roster });
    assert.equal(result, null);
    assert.equal(interrupted.calls.built, 1);
    assert.equal(interrupted.calls.saved.length, 0);
    assert.equal(interrupted.calls.rebuilds, 0);
    assert.equal(interrupted.calls.stops, 1);
});
