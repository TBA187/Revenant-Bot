'use strict';

const { MessageFlags } = require('discord.js');
const { redactDiagnostic } = require('../utils/discordDiagnostics.js');
const { handleScoutDeletionInteraction } = require('../features/pvp-scouting/ScoutDeletionReview.js');

const CONTROL_EXPIRED = '### ⌛ This control has expired or belongs to another member.\n- Run the command again to get your own.';
// Collectors receive the same interaction and answer it themselves, so they go first.
const COLLECTOR_HEAD_START_MS = 1000;

function createInteractionHandler({ lifecycle, commandMap, commandConfig, consoleObject = console }) {
    return async interaction => {
        if (lifecycle.stopping) return;
        try {
            if (interaction.isAutocomplete()) {
                const command = commandMap.get(interaction.commandName);
                if (typeof command?.handleAutocomplete === 'function') await command.handleAutocomplete(interaction);
                return;
            }
            if (interaction.isMessageContextMenuCommand?.()) {
                const command = commandMap.get(interaction.commandName);
                if (command) await command.execute(interaction);
                return;
            }
            if (interaction.isChatInputCommand()) {
                const command = commandMap.get(interaction.commandName);
                if (command) await command.execute(interaction);
                return;
            }
            if (interaction.customId?.startsWith('scout-sources:')) {
                const sources = commandMap.get('scout-review')?.sourceManager || commandMap.get('scout-settings')?.sourceManager;
                if (sources && await sources.handleInteraction(interaction)) return;
            }
            if ((interaction.isButton() || interaction.isModalSubmit())
                && interaction.customId?.startsWith('scout-deleted:')
                && await handleScoutDeletionInteraction(interaction, commandConfig)) return;

            const method = interaction.isButton() ? 'handleButton'
                : interaction.isStringSelectMenu() || interaction.isUserSelectMenu?.() || interaction.isChannelSelectMenu?.()
                    ? 'handleSelect'
                    : interaction.isModalSubmit() ? 'handleModal' : null;
            if (!method) return;
            for (const command of new Set(commandMap.values())) {
                if (typeof command[method] === 'function' && await command[method](interaction)) return;
            }

            // Nothing in this process handles the control, for example because a restart ended its session.
            await new Promise(resolve => setTimeout(resolve, COLLECTOR_HEAD_START_MS));
            if (!interaction.deferred && !interaction.replied) {
                await interaction.reply({ content: CONTROL_EXPIRED, flags: MessageFlags.Ephemeral }).catch(() => {});
            }
        } catch (error) {
            const message = redactDiagnostic(error?.message || String(error), [interaction.token].filter(Boolean));
            consoleObject.error('[REVENANT LOG] Interaction failed:', message);
            if (interaction.isAutocomplete()) return;
            const payload = { content: '⚠️ Something went wrong!', flags: MessageFlags.Ephemeral };
            try {
                if (interaction.isChatInputCommand() && (interaction.deferred || interaction.replied)) {
                    await interaction.editReply({ content: payload.content, embeds: [], components: [] });
                } else if (interaction.deferred || interaction.replied) {
                    await interaction.followUp(payload);
                } else {
                    await interaction.reply(payload);
                }
            } catch {}
        }
    };
}

module.exports = { createInteractionHandler };