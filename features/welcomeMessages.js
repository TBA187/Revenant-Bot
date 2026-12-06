'use strict';

const path = require('node:path');
const { AttachmentBuilder } = require('discord.js');

const LOGO_FILENAME = 'revenant_logo.webp';
const LOGO_PATH = path.join(__dirname, '..', 'images', LOGO_FILENAME);
const BANNER_FILENAME = 'revenant_banner.webp';
const BANNER_PATH = path.join(__dirname, '..', 'images', BANNER_FILENAME);
const REVENANT_EMOJI_URL = 'https://cdn.discordapp.com/emojis/1578656496240037998.webp?size=64&quality=lossless';

function logoAttachment() {
    return new AttachmentBuilder(LOGO_PATH, { name: LOGO_FILENAME });
}

function bannerAttachment() {
    return new AttachmentBuilder(BANNER_PATH, { name: BANNER_FILENAME });
}

function channelLine(config, key, label, prefix = '') {
    const id = String(config?.[key] || '').trim();
    return id ? prefix + label + ' <#' + id + '>' : null;
}

function compactLines(config, definitions) {
    return definitions.map(([key, label, prefix]) => channelLine(config, key, label, prefix)).filter(Boolean);
}

function buildJoinDescription() {
    return [
        '**Bienvenido al servidor de ¡REVENANT! Disfruta tu estadía aquí.**',
        '',
        '**📖 Reglas y roles: <#689618210458173490>**',
        '**🚨 Anuncios: <#536748676970971172>**',
        '**📚 Guías: <#1413715159775576114>**'
    ].join('\n');
}

function buildMemberFooter(memberCount) {
    return {
        text: 'Revenant Server • ' + memberCount + ' members',
        iconURL: REVENANT_EMOJI_URL
    };
}

function buildManualWelcomeDescription(config) {
    const lines = compactLines(config, [
        ['welcomeRulesChannelID', '**Guild Rules:**', '📜\u2002'],
        ['welcomeInfoChannelID', '**Discord Information:**', '📑\u2002'],
        ['welcomeAnnouncementsChannelID', '**Guild Announcements:**', '📢\u2002']
    ]);
    const suggestions = compactLines(config, [
        ['welcomeIntroductionChannelID', 'Introduce yourself to the guild in', '- **'],
        ['welcomeSelfRolesChannelID', 'Get yourself some roles in', '- **'],
        ['welcomePvpQuestionsChannelID', 'Feel free to ask any PvP questions in', '- **'],
        ['welcomeTeamBuildingChannelID', 'Get help building your PvP team in', '- **'],
        ['welcomeDungeonChannelID', 'Arrange Dungeon runs in', '- **']
    ]);
    if (suggestions.length) lines.push('', ...suggestions.map(line => line + '**'));
    const king = compactLines(config, [
        ['welcomePvpKingGoldChannelID', '**Gold:**', '  - '],
        ['welcomePvpKingSilverChannelID', '**Silver:**', '  - ']
    ]);
    if (king.length) lines.push('', '- **Participate in our PvP King mini-games:**', ...king, '  - *Read Channel description for more info*');
    const help = String(config?.welcomeHelpChannelID || '').trim();
    lines.push('', help
        ? '**If you have any questions, feel free to ask in <#' + help + '> or send a DM to an Officer. Enjoy your stay!**'
        : '**If you have any questions, feel free to send a DM to an Officer. Enjoy your stay!**');
    return lines.join('\n');
}

module.exports = {
    LOGO_FILENAME,
    LOGO_PATH,
    logoAttachment,
    BANNER_FILENAME,
    BANNER_PATH,
    bannerAttachment,
    REVENANT_EMOJI_URL,
    buildJoinDescription,
    buildMemberFooter,
    buildManualWelcomeDescription
};
