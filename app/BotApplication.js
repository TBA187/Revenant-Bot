'use strict';

const { REST, Routes, Events, ActivityType } = require('discord.js');
const { abortable } = require('../utils/abortable.js');
const { loadCommands, loadEvents, registerEvents } = require('./moduleLoader.js');
const { createInteractionHandler } = require('./interactionRouter.js');
const { CommandRegistration } = require('../utils/commandRegistration.js');
const { watchGatewayLogs } = require('../utils/discordGateway.js');
const { redactDiagnostic } = require('../utils/discordDiagnostics.js');
const { replaceProcess } = require('../utils/replaceProcess.js');

const FINISH_WORK_MS = 15_000;
const FINISH_WORK_AFTER_CRASH_MS = 5_000;

class BotApplication {
    constructor(context) {
        Object.assign(this, context);
        this.startPromise = null;
        this.shutdownPromise = null;
        this.commandRegistration = null;
        this.gatewayCleanup = null;
        this.processHandlers = new Map();
    }

    start() {
        if (this.startPromise) return this.startPromise;
        this.client.on('error', error => console.error('[REVENANT LOG] Discord client error:', error.message));
        const { previousError } = this.crashRestart;
        if (previousError) console.warn(`[REVENANT LOG] The bot restarted after an unexpected error: ${previousError}`);
        this.gatewayCleanup = watchGatewayLogs(this.client);
        this.client.on(Events.ShardDisconnect, event => {
            // Discord refuses further connections, for example after a token change. A restart shows the reason at login.
            if (!this.lifecycle.stopping && this.client.isReady()) {
                this.handleCrash(new Error(`Discord ended the gateway connection (close code ${event.code}).`));
            }
        });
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
        const onProcess = (event, handler, once = false) => {
            this.processHandlers.set(event, handler);
            this.processObject[once ? 'once' : 'on'](event, handler);
        };
        for (const signal of ['SIGINT', 'SIGTERM']) onProcess(signal, () => { void this.shutdown(signal); }, true);
        onProcess('unhandledRejection', reason =>
            console.error('[REVENANT LOG] Unhandled promise rejection:', this.describeError(reason)));
        onProcess('uncaughtException', error => { void this.handleCrash(error); });
    }

    // The stack trace, without credentials.
    describeError(error) {
        const secrets = Object.entries(this.processObject.env || {})
            .filter(([name]) => /TOKEN|PASSWORD|SECRET|API_KEY/iu.test(name)).map(([, value]) => value);
        return redactDiagnostic(error?.stack || String(error), secrets);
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
                this.commandRegistration = new CommandRegistration({
                    signal: this.lifecycle.signal,
                    consoleObject: console,
                    register: async () => {
                        await rest.put(Routes.applicationGuildCommands(this.clientId, this.appConfig.guildId), { body: definitions });
                        return definitions.length;
                    }
                });
                await this.commandRegistration.start();
            } else {
                console.warn('[REVENANT LOG] config.json guildId is blank; slash-command registration is waiting for that ID.');
            }

            const scoutingConnected = await (this.scoutDb?.initPromise ?? false);
            if (!scoutingConnected && this.scoutDb?.hasRequiredConfig) console.warn('[REVENANT LOG] The scouting database cannot be reached yet; scouting starts once it can.');

            await this.client.login(this.token);
        } catch (error) {
            if (this.lifecycle.stopping) return;
            const message = error.code === 4014 || /used disallowed intents/iu.test(error.message)
                ? 'Discord rejected the gateway intents. Enable Server Members Intent and Message Content Intent on the Bot page for the Revenant application.'
                : error.message;
            console.error('[REVENANT LOG] Startup failed:', message);
            await this.shutdown('startup failure', 1, error);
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

    // The bot's state is unknown after an uncaught exception, so it starts again instead of continuing.
    handleCrash(error) {
        console.error('[REVENANT LOG] Unexpected error; the bot is stopping:', this.describeError(error));
        return this.shutdown('unexpected error', 1, error);
    }

    shutdown(reason, exitCode = 0, crash = null) {
        if (!this.shutdownPromise) {
            // New commands and events are refused from now on. Running ones may finish before the rest is stopped.
            this.lifecycle.stopping = true;
            this.shutdownPromise = this.stopAndExit(reason, exitCode, crash);
        }
        return this.shutdownPromise;
    }

    async stopAndExit(reason, exitCode, crash) {
        await this.runningWork.finish(crash ? FINISH_WORK_AFTER_CRASH_MS : FINISH_WORK_MS);
        this.lifecycle.controller.abort();
        // One part that fails or hangs must not keep the others, or the process, from stopping.
        const cleanUp = (timeoutMs, parts) => abortable(Promise.all(parts.map(part => Promise.resolve().then(part)
            .catch(error => console.error('[REVENANT LOG] Cleanup failed:', error.message)))), { timeoutMs }).catch(() => {});
        await cleanUp(5_000, [
            ...[...new Set(this.commandMap.values())].map(command => () => command.stop?.()),
            () => this.lastOnline.stop(),
            () => this.commandRegistration?.stop(),
            () => this.runtimeHealth?.stop(),
            () => this.scoutServers.stop(),
            () => this.scoutAuditLogger.flush(),
            () => this.client.destroy(),
            () => this.discordTransport?.stop?.()
        ]);
        await cleanUp(2_000, [() => this.scoutDb?.end?.()]);
        this.gatewayCleanup?.();
        for (const [event, handler] of this.processHandlers) this.processObject.removeListener(event, handler);
        console.log(`[REVENANT LOG] Shutdown complete (${reason}).`);
        const restartEnv = crash ? await this.crashRestart.waitForRestart(crash) : null;
        this.runtimeLogging?.stop?.();
        if (restartEnv) replaceProcess(restartEnv, this.processObject);
        this.processObject.exit(exitCode);
    }
}

module.exports = { BotApplication };