// Imports the full history of a retired Revenant scouting channel into Revenant's live Silver scouting archive.
// Usage: node scripts/import-scout-channel.js <channel-id>           (dry run: reads Discord only)
//        node scripts/import-scout-channel.js <channel-id> --apply   (archives with OCR, grouping and review)
// Run it while Revenant is stopped: both write the same archive rows.
'use strict';

const path = require('node:path');

const SNOWFLAKE = /^\d{17,20}$/u;
const PAGE_SIZE = 100;
const PROGRESS_EVERY = 100;

function parseArguments(argv, config) {
    const channelId = argv.find(arg => !arg.startsWith('--')) || '';
    const unknown = argv.filter(arg => arg.startsWith('--') && arg !== '--apply');
    if (unknown.length) throw new Error(`Unknown option: ${unknown.join(', ')}`);
    if (!SNOWFLAKE.test(channelId)) throw new Error('Usage: node scripts/import-scout-channel.js <channel-id> [--apply]');
    if (!SNOWFLAKE.test(String(config.guildId || ''))) throw new Error('Set guildId in config.json.');
    if (!SNOWFLAKE.test(String(config.pvpScoutingChannelID || ''))) throw new Error('Set pvpScoutingChannelID in config.json.');
    if (channelId === String(config.pvpScoutingChannelID)) {
        throw new Error('This is the live scouting channel. Revenant archives it itself while running.');
    }
    return { channelId, apply: argv.includes('--apply') };
}

async function sourceChannel(client, channelId, guildId) {
    const channel = client.channels.cache.get(channelId) || await client.channels.fetch(channelId);
    if (!channel?.messages?.fetch || String(channel.guildId || '') !== String(guildId)) {
        throw new Error('The channel must be a text channel in the Revenant server that the bot can read.');
    }
    return channel;
}

// Yields every message, newest first.
async function* channelHistory(channel) {
    let before;
    for (;;) {
        const page = [...(await channel.messages.fetch({ limit: PAGE_SIZE, cache: false, ...(before ? { before } : {}) })).values()]
            .sort((a, b) => BigInt(b.id) > BigInt(a.id) ? 1 : BigInt(b.id) < BigInt(a.id) ? -1 : 0);
        if (!page.length) return;
        yield* page;
        const oldestId = page.at(-1).id;
        if (page.length < PAGE_SIZE || oldestId === before) return;
        before = oldestId;
    }
}

async function summarizeHistory(channel, botId, { canArchiveMessage, attachmentIsImage }) {
    const summary = { messages: 0, archivable: 0, withImages: 0, oldest: null, newest: null };
    for await (const message of channelHistory(channel)) {
        summary.messages++;
        if (!canArchiveMessage(message, botId)) continue;
        summary.archivable++;
        if ([...(message.attachments?.values?.() || [])].some(attachmentIsImage)) summary.withImages++;
        const created = new Date(message.createdTimestamp);
        if (!summary.oldest || created < summary.oldest) summary.oldest = created;
        if (!summary.newest || created > summary.newest) summary.newest = created;
    }
    return summary;
}

async function importChannel({ client, db, config, channel, signal, log = console.log,
    Store, Ingestor, Roster, canArchiveMessage }) {
    const guildId = String(config.guildId);
    const liveChannelId = String(config.pvpScoutingChannelID);
    const rosterStore = new Roster({ db, guildId, guildMemberRoleID: config.guildMemberRoleID });
    const store = new Store({ db, channelId: liveChannelId, server: 'silver', guildId, rosterStore });
    await store.ensureSchema();
    // OCR uses the saved member list to tell the reporting member's name apart from the opponent's.
    if (!(await rosterStore.memberRowsForGuild(guildId)).length) {
        throw new Error('No Revenant members are saved in the scouting database. Start Revenant once with scouting '
            + 'enabled so it saves the member list, stop it, then run the import again.');
    }
    // No officer channel: imported history must not post review alerts.
    const ingestor = new Ingestor({ client, store, server: 'silver', channelId: liveChannelId, rosterStore, guildId });
    let stopping = null;
    const stop = () => (stopping ||= ingestor.stop());
    signal?.addEventListener('abort', stop, { once: true });
    const counts = { checked: 0, imported: 0 };
    try {
        for await (const message of channelHistory(channel)) {
            if (signal?.aborted) break;
            counts.checked++;
            if (counts.checked % PROGRESS_EVERY === 0) log(`Checked ${counts.checked} messages; imported ${counts.imported}.`);
            if (!canArchiveMessage(message, client.user?.id) || await store.getMessage(message.id)) continue;
            const record = await ingestor.buildRecord(message);
            if (signal?.aborted) break;
            // Saved as a live-channel row so both bots treat it as a Revenant Silver report.
            // Its source link still points to the original message.
            record.channelId = liveChannelId;
            const saved = await store.saveMessage(record);
            await store.syncSections(saved, record.extraSections || []);
            counts.imported++;
        }
        if (counts.imported && !signal?.aborted) await ingestor.enqueue(() => ingestor.rebuildGroups());
    } finally {
        signal?.removeEventListener('abort', stop);
        await stop();
    }
    if (signal?.aborted) return null;
    return { ...counts, reports: await store.publicReportCount(null), pending: await store.pendingReviewCount() };
}

async function main(argv = process.argv.slice(2)) {
    require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
    const config = require('../config.json');
    process.env.TZ = config.botTimezone || 'Etc/UTC';
    const { channelId, apply } = parseArguments(argv, config);
    if (!process.env.TOKEN) throw new Error('TOKEN must be configured in .env.');

    const { Client, Events, GatewayIntentBits } = require('discord.js');
    const { PvpScoutStore } = require('../features/pvp-scouting/PvpScoutStore.js');
    const { PvpScoutIngestor, attachmentIsImage, canArchiveMessage } = require('../features/pvp-scouting/PvpScoutIngestor.js');
    const { ScoutRosterStore } = require('../features/pvp-scouting/ScoutRosterStore.js');
    const createDatabaseConnection = require('../db/createDatabaseConnection.js');

    const controller = new AbortController();
    const interrupt = () => {
        console.log('Stopping after the current message. Run the same command again to continue.');
        controller.abort();
    };
    process.once('SIGINT', interrupt);
    const client = new Client({ intents: [GatewayIntentBits.Guilds] });
    let db = null;
    try {
        const ready = new Promise(resolve => client.once(Events.ClientReady, resolve));
        await client.login(process.env.TOKEN);
        await ready;
        const channel = await sourceChannel(client, channelId, config.guildId);
        const name = `#${channel.name} (${channelId})`;
        if (!apply) {
            console.log(`Reading the history of ${name}. Nothing is saved in a dry run.`);
            const summary = await summarizeHistory(channel, client.user.id, { canArchiveMessage, attachmentIsImage });
            console.log(`Messages: ${summary.messages}; member messages to archive: ${summary.archivable}; `
                + `with screenshots: ${summary.withImages}.`);
            if (summary.oldest) console.log(`Date range: ${summary.oldest.toISOString()} to ${summary.newest.toISOString()} (UTC).`);
            console.log('Run the same command with --apply to archive them.');
            return;
        }
        db = createDatabaseConnection({ env: process.env, envPrefix: 'SCOUT_DB', logPrefix: 'SCOUT DB LOG' });
        if (!db.hasRequiredConfig || !await db.initPromise) {
            throw new Error('The scouting database is unavailable. Check SCOUT_DB_* and STORAGE_MODE in .env.');
        }
        console.log(`Importing ${name} into the Revenant Silver archive (${config.pvpScoutingChannelID}).`);
        const result = await importChannel({ client, db, config, channel, signal: controller.signal,
            Store: PvpScoutStore, Ingestor: PvpScoutIngestor, Roster: ScoutRosterStore, canArchiveMessage });
        if (result) {
            console.log(`Import finished: ${result.checked} messages checked, ${result.imported} archived.`);
            console.log(`Revenant Silver archive: ${result.reports} searchable reports; ${result.pending} awaiting staff review.`);
        }
    } finally {
        process.removeListener('SIGINT', interrupt);
        await db?.end().catch(() => {});
        await client.destroy();
    }
}

if (require.main === module) {
    main().catch(error => {
        console.error(`Import failed: ${error.message}`);
        process.exitCode = 1;
    });
}

module.exports = { channelHistory, importChannel, parseArguments, sourceChannel, summarizeHistory };
