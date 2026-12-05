# Revenant Bot

Revenant is a Node.js Discord bot for Silver PvP scouting in Pokémon Revolution Online. Its scouting features use one Silver scouting channel and the shared PvP scouting MySQL schema.

## Setup

1. Install Node.js 22 or later (Node.js 24 recommended).
2. Copy `.env.example` to `.env`, then set `TOKEN` and `CLIENT_ID`.
3. Add the Discord guild, role and channel IDs to `config.json`. Set `pvpScoutingChannelID` to the Silver scout channel.
4. Add `DB_HOST`, `DB_USER`, `DB_PASSWORD` and `DB_NAME` to `.env` when connecting the shared scouting database.
5. Run `npm ci`, then `npm start`.

The bot registers its slash commands to `guildId` when that ID is configured. Database-backed scouting stays unavailable until MySQL is configured.

## Scout commands

- `/scout` opens Silver reports by default and lets you choose Gold, Silver or Cross Server.
- `/scout-review` reviews reports from the configured Silver scout channel.
- `/scout-settings` manages scout lists and Silver reports for staff.
- `/scout-stats` shows the available scout statistics.