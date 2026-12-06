// Grants the configured Revenant owner access to command permissions in the bot's guild.
'use strict';

function isBotOwner(interaction, config) {
    const ownerId = String(config?.tbaUserID || '');
    if (!ownerId || interaction?.user?.id !== ownerId) return false;
    const guildId = interaction.guildId || interaction.guild?.id;
    return Boolean(guildId && (!config.guildId || String(guildId) === String(config.guildId)));
}

module.exports = { isBotOwner };
