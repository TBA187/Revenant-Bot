'use strict';

const path = require('node:path');
const { Client, GatewayIntentBits, Partials } = require('discord.js');
const { ScoutServerRegistry } = require('../features/pvp-scouting/ScoutServerRegistry.js');
const { ScoutRosterStore } = require('../features/pvp-scouting/ScoutRosterStore.js');
const { ScoutAuditLogger } = require('../features/pvp-scouting/ScoutAuditLogger.js');
const { CommandCooldowns } = require('./CommandCooldowns.js');
const { BotApplication } = require('./BotApplication.js');

function createBotApplication({ appConfig, runtimeLogging, processObject = process,
    rootPath = path.resolve(__dirname, '..'), dependencies = {} }) {
    const token = processObject.env.TOKEN;
    const clientId = processObject.env.CLIENT_ID;
    if (!token || !clientId) throw new Error('TOKEN and CLIENT_ID must be configured in .env.');

    const db = dependencies.revenantDb ?? require('../db/db-conn.js');
    const createDatabaseConnection = dependencies.createDatabaseConnection ?? require('../db/createDatabaseConnection.js');
    const scoutDb = createDatabaseConnection({
        env: processObject.env,
        envPrefix: 'SCOUT_DB',
        logPrefix: 'SCOUT DB LOG',
        validateConfig: ({ database }, env) => {
            const revenantDatabase = env.DB_NAME;
            if (database && revenantDatabase && database.trim().toLowerCase() === revenantDatabase.trim().toLowerCase()) {
                return 'SCOUT_DB_NAME must differ from DB_NAME to keep the shared scouting database separate from Revenant storage.';
            }
            return null;
        }
    });
    const lifecycle = { stopping: false, controller: new AbortController() };
    Object.defineProperty(lifecycle, 'signal', { get: () => lifecycle.controller.signal });
    const config = {
        ...appConfig,
        scoutServer: 'silver',
        pvpScoutingGoldChannelID: '',
        pvpScoutingSilverChannelID: String(appConfig.pvpScoutingChannelID || '')
    };
    const client = new Client({
        intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages,
            GatewayIntentBits.MessageContent, GatewayIntentBits.GuildMessageReactions],
        partials: [Partials.GuildMember, Partials.User, Partials.Message, Partials.Reaction]
    });
    const cooldowns = new CommandCooldowns();
    const scoutRosterStore = new ScoutRosterStore({ db: scoutDb, guildMemberRoleID: config.guildMemberRoleID });
    const scoutAuditLogger = new ScoutAuditLogger({ client, guildId: config.guildId,
        channelId: config.logChannelID, officerChannelId: config.officerChannelID, ownerId: config.ownerID });
    const scoutServers = new ScoutServerRegistry({ client, db: scoutDb, config, rosterStore: scoutRosterStore,
        auditLogger: scoutAuditLogger, dataPath: path.join(rootPath, 'data') });
    const silver = scoutServers.get('silver');
    const commandMap = new Map();
    const commandConfig = {
        ...config,
        client,
        db,
        shutdownSignal: lifecycle.signal,
        scoutServers,
        scoutArchiveRegistry: scoutServers,
        scoutRosterStore,
        guildMemberStore: scoutRosterStore,
        pvpScoutStore: silver.store,
        pvpScoutIngestor: silver.ingestor,
        onCooldown: cooldowns.onCooldown.bind(cooldowns),
        commandMap
    };

    return new BotApplication({ appConfig: config, runtimeLogging, processObject, rootPath, db, scoutDb, lifecycle,
        token, clientId, client, commandConfig, commandMap, scoutServers, scoutAuditLogger });
}

module.exports = { createBotApplication };