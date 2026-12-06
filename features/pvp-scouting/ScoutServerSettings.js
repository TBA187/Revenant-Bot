'use strict';

const { isBotOwner } = require('../../utils/botOwner.js');

const { PermissionFlagsBits } = require('discord.js');

const SERVERS = Object.freeze({
    gold: Object.freeze({ label: 'Gold', emoji: '🥇', markup: '🥇', color: 0xc9a227 }),
    silver: Object.freeze({ label: 'Silver', emoji: '🥈', markup: '🥈', color: 0x9fc1ff }),
    cross: Object.freeze({ label: 'Cross Server', emoji: '🔀', markup: '🔀', color: 0x7c5cfc })
});

function canUseGuildSettings(interaction, config) {
    if (!interaction.inGuild?.()) return false;
    if (String(interaction.guildId || interaction.guild?.id || '') !== String(config.guildId || '')) return false;
    if (isBotOwner(interaction, config)) return true;
    const roles = interaction.member?.roles;
    const permittedRoles = [config.guildMemberRoleID, config.officerRoleID, config.adminRoleID, config.leaderRoleID]
        .filter(Boolean).map(String);
    return permittedRoles.some(id => roles?.cache?.has(id) || (Array.isArray(roles) && roles.includes(id)))
        || Boolean((interaction.memberPermissions || interaction.member?.permissions)?.has?.(PermissionFlagsBits.Administrator));
}

module.exports = { SERVERS, canUseGuildSettings };
