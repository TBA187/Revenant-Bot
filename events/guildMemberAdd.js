'use strict';

const { EmbedBuilder } = require('discord.js');
const { BANNER_FILENAME, bannerAttachment, buildJoinDescription, buildMemberFooter } = require('../features/welcomeMessages.js');

module.exports = {
    name: 'guildMemberAdd',
    once: false,
    async execute(member, config) {
        try {
            const channel = member.guild.channels.cache.get(config.welcomeChannelID);
            if (!channel || !channel.isTextBased()) return;

            const welcomeEmbed = new EmbedBuilder()
                .setColor(0x452366)
                .setDescription(buildJoinDescription())
                .setThumbnail(member.displayAvatarURL({ size: 256 }))
                .setImage('attachment://' + BANNER_FILENAME)
                .setFooter(buildMemberFooter(member.guild.memberCount))
                .setTimestamp();

            await channel.send({
                content: '**🎉 ¡Bienvenido, <@' + member.id + '>! 🎉**',
                embeds: [welcomeEmbed],
                files: [bannerAttachment()],
                allowedMentions: { users: [member.id] }
            });
        } catch (error) {
            console.error('[REVENANT LOG] Welcome message failed:', error);
        }
    }
};
