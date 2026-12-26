// Keep scout menus bound to the archive they opened by adding its server to their control IDs.
'use strict';


function interactionServer(interaction, fallback = 'silver') {
    const value = String(interaction.customId || '').split(':').at(-1);
    return value === 'silver' || value === 'gold' || value === 'cross' ? value : fallback;
}

async function staffServer(config, interaction) {
    const explicit = interaction.options?.getString?.('server');
    return explicit === 'gold' || explicit === 'silver' ? explicit : 'silver';
}
function bindServer(payload, server) {
    if (!server) return payload;
    for (const row of payload.components || []) {
        for (const component of row.components || row.data?.components || []) {
            const data = component.data || component;
            if (data.custom_id && /^(?:pvp-scout:|pvp-scout-review|scout-settings:reports-|scout-sources:)/u.test(data.custom_id)
                && !/:(?:gold|silver|cross)$/u.test(data.custom_id)) {
                data.custom_id += `:${server}`;
            }
        }
    }
    return payload;
}

module.exports = { interactionServer, staffServer, bindServer };
