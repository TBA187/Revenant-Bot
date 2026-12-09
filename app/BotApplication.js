'use strict';

const { REST, Routes, Events, ActivityType } = require('discord.js');
const { loadCommands, loadEvents, registerEvents } = require('./moduleLoader.js');
const { createInteractionHandler } = require('./interactionRouter.js');

class BotApplication {
    constructor(context) {
        Object.assign(this, context);
        this.startPromise = null;
        this.shutdownPromise = null;
        this.processHandlers = new Map();
    }

    start() {
        if (this.startPromise) return this.startPromise;
        this.client.on('error', error => console.error('[REVENANT LOG] Discord client error:', error.message));
        this.client.once(Events.ClientReady, () => {
            void this.onReady().catch(error => console.error('[REVENANT LOG] Ready handler failed:', error.message));
        });
        this.installProcessHandlers();
        this.client.on(Events.InteractionCreate, createInteractionHandler({
            lifecycle: this.lifecycle,
            commandMap: this.commandMap,
            commandConfig: this.commandConfig,
            consoleObject: console
        }));
        this.startPromise = this.bootstrap();
        return this.startPromise;
    }

    installProcessHandlers() {
        for (const signal of ['SIGINT', 'SIGTERM']) {
            const handler = () => { void this.shutdown(signal); };
            this.processHandlers.set(signal, handler);
            this.processObject.once(signal, handler);
        }
    }

    async bootstrap() {
        try {
            const definitions = loadCommands({ rootPath: this.rootPath, commandConfig: this.commandConfig,
                commandMap: this.commandMap });
            const modules = loadEvents({ rootPath: this.rootPath });
            registerEvents({ modules, client: this.client, commandConfig: this.commandConfig,
                lifecycle: this.lifecycle, consoleObject: console });

            if (this.appConfig.guildId) {
                const rest = new REST({ version: '10' }).setToken(this.token);
                await rest.put(Routes.applicationGuildCommands(this.clientId, this.appConfig.guildId), { body: definitions });
                console.log(`[REVENANT LOG] Registered ${definitions.length} guild commands.`);
            } else {
                console.warn('[REVENANT LOG] config.json guildId is blank; slash-command registration is waiting for that ID.');
            }

            const scoutingConnected = await (this.scoutDb?.initPromise ?? false);
            if (!scoutingConnected && this.scoutDb?.hasRequiredConfig) console.warn('[REVENANT LOG] Scouting database is not connected; configure SCOUT_DB_HOST, SCOUT_DB_USER and SCOUT_DB_NAME when ready.');

            await this.client.login(this.token);
        } catch (error) {
            const message = error.code === 4014 || /used disallowed intents/iu.test(error.message)
                ? 'Discord rejected the gateway intents. Enable Server Members Intent and Message Content Intent on the Bot page for the Revenant application.'
                : error.message;
            console.error('[REVENANT LOG] Startup failed:', message);
            await this.shutdown('startup failure', 1);
        }
    }

    async onReady() {
        if (this.lifecycle.stopping) return;
        console.log(`[REVENANT LOG] Logged in as ${this.client.user.tag}`);
        this.runtimeHealth?.start();
        void this.discordTransport?.startWarmup?.();
        this.client.user.setPresence({ status: 'online', activities: [{ name: 'Revenant', type: ActivityType.Watching }] });
        if (this.scoutDb?.hasRequiredConfig) {
            void this.scoutServers.warmAutocomplete?.().catch(error =>
                console.warn('[REVENANT LOG] Could not preload scout autocomplete:', error.message));
            this.scoutServers.start().catch(error => console.error('[REVENANT LOG] Scout ingestion failed to start:', error.message));
        }
    }

    shutdown(reason, exitCode = 0) {
        if (this.shutdownPromise) return this.shutdownPromise;
        this.lifecycle.stopping = true;
        this.lifecycle.controller.abort();
        this.shutdownPromise = (async () => {
            const commandStops = [...new Set(this.commandMap.values())]
                .map(command => Promise.resolve().then(() => command.stop?.()));
            const cleanup = [
                ...commandStops,
                Promise.resolve().then(() => this.runtimeHealth?.stop()),
                this.scoutServers.stop(),
                this.scoutAuditLogger.flush(),
                this.client.destroy(),
                this.discordTransport?.stop?.(),
                this.scoutDb?.end?.()
            ];
            await Promise.allSettled(cleanup);
            for (const [signal, handler] of this.processHandlers) this.processObject.removeListener(signal, handler);
            this.runtimeLogging?.stop?.();
            this.processObject.exitCode = exitCode;
            console.log(`[REVENANT LOG] Shutdown complete (${reason}).`);
        })();
        return this.shutdownPromise;
    }
}

module.exports = { BotApplication };