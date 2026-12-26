// Routes Silver channel ingestion and Gold/Silver database searches.
'use strict';

const path = require('node:path');
const { PvpScoutStore } = require('./PvpScoutStore.js');
const { setTermLanguages } = require('./PokemonTeamParser.js');
const { publishedScoutDatabase } = require('./ScoutDatabase.js');
const { PvpScoutIngestor } = require('./PvpScoutIngestor.js');
const { ScoutOcrHandoffRequests } = require('./ScoutOcrHandoffRequests.js');

class ScoutServerRegistry {
    constructor(options = {}) {
        const config = options.config || {};
        // The shared parser reads English and Spanish; this bot's primary language decides between them.
        setTermLanguages(config.scoutLanguages);
        const channels = { gold: '', silver: config.pvpScoutingChannelID || config.pvpScoutingSilverChannelID };
        const learningChannelIds = Object.values(channels).filter(Boolean).map(String);
        const dataPath = options.dataPath || path.join(__dirname, '../../data');
        this.byServer = new Map();
        this.byChannel = new Map();
        const Store = options.Store || PvpScoutStore;
        const Ingestor = options.Ingestor || PvpScoutIngestor;
        for (const server of ['gold', 'silver']) {
            const channelId = String(channels[server] || '');
            const store = server === 'silver' ? new Store({ db: options.db, channelId, server, guildId: config.guildId,
                rosterStore: options.rosterStore, auditLogger: options.auditLogger, learningChannelIds,
                onLearningChanged: () => this.invalidateLearning(),
                onDataChanged: () => this.invalidatePublished(server) }) : null;
            const ingestor = channelId ? new Ingestor({ client: options.client, store, server, channelId,
                rosterStore: options.rosterStore, guildId: config.guildId,
                diagnostics: options.diagnostics, officerChannelId: config.logChannelID,
                // Revenant keeps its console warnings local; warnings about unreadable screenshots also go to its log
                // channel, untagged.
                failureAlert: options.auditLogger ? event => options.auditLogger.diagnostic({ ...event, mentionOwner: false }) : null,
                // CC-Bot has more memory and reads the screenshots Revenant's OCR cannot; it creates the table.
                ocrHandoff: new ScoutOcrHandoffRequests({ db: options.db, channelId, helperName: 'CC-Bot' }) })
                : null;
            const context = Object.freeze({ server, label: server === 'gold' ? 'Gold' : 'Silver', channelId, store, ingestor, readOnly: server === 'gold' });
            this.byServer.set(server, context);
            if (channelId) {
                this.byChannel.set(channelId, context);
            }
        }
        this.addPublishedSearch(Store, options.db, dataPath, config.guildId);
        this.byServer.set('gold', this.published[0]);
    }

    get(server = 'silver') { return this.byServer.get(String(server).toLowerCase()) || null; }
    forChannel(channelId) { return this.byChannel.get(String(channelId || '')) || null; }
    contexts() { return [...this.byServer.values()].filter(context => context.channelId); }
    searchContexts() { return this.published; }

    addPublishedSearch(Store, db, dataPath, guildId) {
        const ownChannel = this.get('silver').channelId;
        const published = publishedScoutDatabase(db);
        this.published = ['gold', 'silver'].map(server => {
            const channelId = this.get(server).channelId;
            const store = new Store({ db: published, channelId, server, searchAllServer: true,
                reportOrigin: row => row.channel_id === ownChannel || (guildId && row.guild_id === String(guildId))
                    ? 'revenant' : 'crow_control',
                autocompleteCachePath: path.join(dataPath, `scout-shared-${server}-cache.json`) });
            return Object.freeze({ server, label: this.get(server).label, channelId, store, ingestor: null, readOnly: true });
        });
    }

    invalidatePublished(server) {
        this.published?.find(context => context.server === server)?.store.invalidateAutocompleteCache?.();
    }

    invalidateLearning() {
        for (const context of this.byServer.values()) {
            context.store.reviewLearningAt = 0;
            context.store.reviewLearningRevision = Number(context.store.reviewLearningRevision || 0) + 1;
        }
    }

    async warmAutocomplete() {
        return Promise.all(this.searchContexts().map(context => context.store.autocomplete('', context.channelId)));
    }

    async start() {
        return Promise.all(this.contexts().map(context => context.ingestor.start()));
    }

    async stop() {
        return Promise.allSettled(this.contexts().map(context => context.ingestor.stop()));
    }
}

module.exports = { ScoutServerRegistry };
