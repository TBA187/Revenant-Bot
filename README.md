# Revenant Bot

Revenant is a Node.js Discord bot for Pokémon Revolution Online. Its current features are PvP scouting for the Silver server and the `/randompvp` set lookup.

## Requirements

- Node.js 22 or later (Node.js 24 is recommended).
- A Discord application and bot token.
- MySQL or MariaDB for scouting. The database connection can be configured later; `/randompvp` uses local data and does not require the database.

## Setup

1. Install dependencies with `npm ci`.
2. Copy `.env.example` to `.env` and set `TOKEN` and `CLIENT_ID`.
3. Set `guildId`, the role IDs, and the channel IDs in `config.json`. `pvpScoutingChannelID` must be the single Silver scouting channel. Leave IDs as strings.
4. Enable the Server Members and Message Content gateway intents for the bot in the Discord Developer Portal. Scouting reads messages and maintains member-linked records.
5. When the shared scouting database is ready, set `DB_HOST`, `DB_USER`, `DB_PASSWORD`, and `DB_NAME` in `.env`.
6. Start the bot with `npm start`.

The bot registers guild slash commands when `guildId` is set. Scouting commands need the MySQL database; the other commands can still load without it. Keep `.env` private and do not commit it.

## Commands

- `/scout` searches Silver by default. It also offers Gold and Cross Server searches against the shared archive when the database is configured. Revenant ingests reports only from its Silver channel.
- `/scout-review` lets staff review uncertain reports from the Silver channel.
- `/scout-settings` lets staff manage scout lists and Silver reports.
- `/scout-stats` shows scout statistics.
- `/randompvp` looks up sets for up to six Pokémon. Use autocomplete or enter names separated by commas or spaces. Results are private to the command user.

Random PvP cards use Pokémon and item emojis uploaded to the Revenant application when matching names are available. The command still displays readable names if an emoji is missing.

## Configuration files

- `config.json` contains the guild, role, log, and Silver scouting channel IDs.
- `.env` contains bot credentials and optional database connection settings.
- `sql/create_pvp_scout_tables.sql` defines the scouting tables used by the bot.
- `features/random-pvp/randomPvpSets.json` contains the Random PvP set catalog.