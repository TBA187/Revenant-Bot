'use strict';

const path = require('node:path');
const { Client, GatewayIntentBits, Options, Partials } = require('discord.js');
const { ScoutServerRegistry } = require('../features/pvp-scouting/ScoutServerRegistry.js');
const { ScoutRosterStore } = require('../features/pvp-scouting/ScoutRosterStore.js');
const { createDiscordTransport } = require('../utils/discordTransport.js');
const { createGatewayStrategy, passOnRepeatedMemberEvents } = require('../utils/discordGateway.js');
const { createCallbackRecovery } = require('../utils/interactionCallbackRecovery.js');
const { CrashRestart } = require('../utils/crashRestart.js');
const { ScoutAuditLogger } = require('../features/pvp-scouting/ScoutAuditLogger.js');
const { RuntimeHealth } = require('../utils/runtimeHealth.js');
const { sharedOcrWorkerPool } = require('../utils/runtimeMemoryOcr.js');
const { LastOnline } = require('../utils/lastOnline.js');
const { RunningWork } = require('../utils/runningWork.js');
const { CommandCooldowns } = require('./CommandCooldowns.js');
const { BotApplication } = require('./BotApplication.js');

function createBotApplication({ appConfig, runtimeLogging, processObject = process, hostEnv = processObject.env,
    rootPath = path.resolve(__dirname, '..'), dependencies = {} }) {
    const token = processObject.env.TOKEN;
    const clientId = processObject.env.CLIENT_ID;
    if (!token || !clientId) throw new Error('TOKEN and CLIENT_ID must be configured in .env.');

    const createDatabaseConnection = dependencies.createDatabaseConnection ?? require('../db/createDatabaseConnection.js');
    const scoutDb = createDatabaseConnection({
        env: processObject.env,
        envPrefix: 'SCOUT_DB',
        logPrefix: 'SCOUT DB LOG'
    });
    const lifecycle = { stopping: false, controller: new AbortController() };
    Object.defineProperty(lifecycle, 'signal', { get: () => lifecycle.controller.signal });
    const config = {
        ...appConfig,
        scoutServer: 'silver',
        pvpScoutingGoldChannelID: '',
        pvpScoutingSilverChannelID: String(appConfig.pvpScoutingChannelID || '')
    };
    const discordTransport = createDiscordTransport();
    const lastOnline = new LastOnline({ filePath: path.join(rootPath, 'data', 'last_online.json') });
    const client = new Client({
        intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages,
            GatewayIntentBits.MessageContent, GatewayIntentBits.GuildMessageReactions],
        partials: [Partials.GuildMember, Partials.User, Partials.Message, Partials.Reaction],
        makeCache: Options.cacheWithLimits({ ...Options.DefaultMakeCacheSettings, MessageManager: 25 }),
        sweepers: { ...Options.DefaultSweeperSettings, messages: { interval: 1800, lifetime: 1800 } },
        ws: { buildStrategy: createGatewayStrategy({ signal: lifecycle.signal,
            onMissedEvents: missed => client.emit('missedEvents', missed), onReceived: at => lastOnline.seen(at) }) },
        rest: { makeRequest: createCallbackRecovery(discordTransport.makeRequest) }
    });
    passOnRepeatedMemberEvents(client);
    const runningWork = new RunningWork();
    runningWork.follow(client);
    const crashRestart = new CrashRestart({ hostEnv, processObject });
    const cooldowns = new CommandCooldowns();
    // Memory warnings, recoveries and periodic summaries go to the console and log file only.
    const runtimeHealth = dependencies.runtimeHealth ?? new RuntimeHealth({ client, ocrSnapshot: () => sharedOcrWorkerPool.healthSnapshot() });
    const scoutRosterStore = new ScoutRosterStore({ db: scoutDb, guildId: config.guildId, guildMemberRoleID: config.guildMemberRoleID });
    const scoutAuditLogger = new ScoutAuditLogger({ client, guildId: config.guildId,
        channelId: config.logChannelID, officerChannelId: config.logChannelID, ownerId: config.ownerID });
    const scoutServers = new ScoutServerRegistry({ client, db: scoutDb, config, rosterStore: scoutRosterStore,
        auditLogger: scoutAuditLogger, dataPath: path.join(rootPath, 'data') });
    const silver = scoutServers.get('silver');
    const commandMap = new Map();
    const commandConfig = {
        ...config,
        client,
        shutdownSignal: lifecycle.signal,
        scoutServers,
        scoutArchiveRegistry: scoutServers,
        scoutRosterStore,
        scoutingEnabled: scoutDb.hasRequiredConfig,
        pvpScoutStore: silver.store,
        pvpScoutIngestor: silver.ingestor,
        onCooldown: cooldowns.onCooldown.bind(cooldowns),
        messageDraftDirectory: path.join(rootPath, 'data', 'message_drafts'),
        lastOnline,
        commandMap
    };

    return new BotApplication({ appConfig: config, runtimeLogging, processObject, rootPath, scoutDb, lifecycle, runningWork,
        token, clientId, client, commandConfig, commandMap, scoutServers, scoutAuditLogger, discordTransport, runtimeHealth, crashRestart, lastOnline });
}

module.exports = { createBotApplication };