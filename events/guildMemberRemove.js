'use strict';

const path = require('node:path');
const { AttachmentBuilder, EmbedBuilder } = require('discord.js');
const { buildMemberFooter } = require('../features/welcomeMessages.js');

const GOODBYE_IMAGE_FILENAME = 'bulbasaur_bye.webp';
const GOODBYE_IMAGE_PATH = path.join(__dirname, '..', 'images', GOODBYE_IMAGE_FILENAME);

module.exports = {
    name: 'guildMemberRemove',
    once: false,
    async execute(member, config) {
        try {
            const channelID = String(config?.leaveChannelID || '').trim();
            const channel = channelID ? member.guild.channels.cache.get(channelID) : null;
            if (!channel || !channel.isTextBased()) return;

            const goodbyeEmbed = new EmbedBuilder()
                .setColor(0xD9534F)
                .setDescription(`### ${member.user.username} ¡Hasta la vista, veiveee! 😢`)
                .setThumbnail('attachment://' + GOODBYE_IMAGE_FILENAME)
                .setFooter(buildMemberFooter(member.guild.memberCount))
                .setTimestamp();

            await channel.send({
                embeds: [goodbyeEmbed],
                files: [new AttachmentBuilder(GOODBYE_IMAGE_PATH, { name: GOODBYE_IMAGE_FILENAME })],
                allowedMentions: { parse: [] }
            });
        } catch (error) {
            console.error('[REVENANT LOG] Leave message failed:', error);
        }
    }
};
