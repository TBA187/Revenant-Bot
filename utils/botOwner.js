// The owner in tbaUserID passes the bot's staff and member checks in its guild without holding a role.
'use strict';

function isBotOwner(interaction, config) {
    const ownerId = String(config?.tbaUserID || '');
    if (!ownerId || interaction?.user?.id !== ownerId) return false;
    const guildId = interaction.guildId || interaction.guild?.id;
    return Boolean(guildId && (!config.guildId || String(guildId) === String(config.guildId)));
}

module.exports = { isBotOwner };
