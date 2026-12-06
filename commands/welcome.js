'use strict';

const { SlashCommandBuilder, MessageFlags, EmbedBuilder } = require('discord.js');
const { hasAllowedRole, currentMember } = require('../features/message-builder/permissions.js');
const { logoAttachment, LOGO_FILENAME, buildManualWelcomeDescription } = require('../features/welcomeMessages.js');

class Welcome {
    constructor(config = {}) {
        this.name = 'welcome';
        this.config = config;
        this.allowedRoles = [config.leaderRoleID, config.adminRoleID, config.officerRoleID].filter(Boolean);
        this.data = new SlashCommandBuilder()
            .setName('welcome')
            .setDescription('Welcome a guild member to the Discord server')
            .addUserOption(option => option.setName('user').setDescription('Select a member to welcome').setRequired(true));
    }

    async execute(interaction) {
        if (!hasAllowedRole(currentMember(interaction), this.allowedRoles)) {
            return interaction.reply({ content: '### ❌  No permission!', flags: MessageFlags.Ephemeral });
        }
        const member = interaction.options.getMember('user');
        if (!member) {
            return interaction.reply({ content: '### ❌  User not found.', flags: MessageFlags.Ephemeral });
        }

        const logo = logoAttachment();
        const welcomeEmbed = new EmbedBuilder()
            .setColor(0x452366)
            .setThumbnail(member.displayAvatarURL({ size: 256 }))
            .setDescription(buildManualWelcomeDescription(this.config))
            .setFooter({ text: 'Revenant Server  •  ' + interaction.guild.memberCount + ' members',
                iconURL: 'attachment://' + LOGO_FILENAME })
            .setTimestamp();

        await interaction.reply({
            content: '### 🎉  Welcome to Revenant, <@' + member.id + '> — We\'re happy to have you here!  🎉',
            embeds: [welcomeEmbed],
            files: [logo],
            allowedMentions: { users: [member.id] }
        });
    }
}

module.exports = Welcome;
