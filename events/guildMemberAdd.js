'use strict';

const {
    MessageFlags,
    ContainerBuilder,
    SectionBuilder,
    TextDisplayBuilder,
    ThumbnailBuilder,
    MediaGalleryBuilder,
    MediaGalleryItemBuilder,
    SeparatorBuilder,
    SeparatorSpacingSize
} = require('discord.js');
const { LOGO_FILENAME, logoAttachment, buildJoinDescription } = require('../features/welcomeMessages.js');

module.exports = {
    name: 'guildMemberAdd',
    once: false,
    async execute(member, config) {
        try {
            const channel = member.guild.channels.cache.get(config.welcomeChannelID);
            if (!channel || !channel.isTextBased()) return;

            const total = member.guild.memberCount;
            const welcomeHeader = new TextDisplayBuilder()
                .setContent('### 🎉  Welcome to Revenant, <@' + member.id + '> — We\'re happy to have you here!  🎉');
            const mainSection = new SectionBuilder()
                .addTextDisplayComponents(new TextDisplayBuilder().setContent(buildJoinDescription(config)))
                .setThumbnailAccessory(new ThumbnailBuilder()
                    .setURL(member.displayAvatarURL({ size: 256 }))
                    .setDescription(member.user.username + '\'s avatar'));
            const bannerGallery = new MediaGalleryBuilder()
                .addItems(new MediaGalleryItemBuilder().setURL('attachment://' + LOGO_FILENAME));
            const footerSeparator = new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
            const timestamp = Math.floor(Date.now() / 1000);
            const footerText = new TextDisplayBuilder()
                .setContent('-# Revenant Server **•** **' + total + '** members **•** <t:' + timestamp + ':f>');
            const welcomeContainer = new ContainerBuilder()
                .setAccentColor(0x452366)
                .addSectionComponents(mainSection)
                .addMediaGalleryComponents(bannerGallery)
                .addSeparatorComponents(footerSeparator)
                .addTextDisplayComponents(footerText);

            await channel.send({
                components: [welcomeHeader, welcomeContainer],
                files: [logoAttachment()],
                flags: MessageFlags.IsComponentsV2,
                allowedMentions: { users: [member.id] }
            });
        } catch (error) {
            console.error('[REVENANT LOG] Welcome message failed:', error);
        }
    }
};
