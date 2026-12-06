# Revenant Bot

Revenant is a Node.js Discord bot for Pokémon Revolution Online. Its features include Silver PvP scouting, `/randompvp`, welcome messages, staff embed tools, and dungeon recruitment.

## Requirements

- Node.js 22 or later (Node.js 24 is recommended).
- A Discord application and bot token.
- MySQL or MariaDB for scouting and dungeon storage. Configure the databases separately; `/randompvp` uses local data and does not require MySQL.

## Setup

1. Install dependencies with `npm ci`.
2. Copy `.env.example` to `.env` and set `TOKEN` and `CLIENT_ID`.
3. Set `guildId`, role IDs, and channel IDs in `config.json`. `pvpScoutingChannelID` must be the single Silver scouting channel. Welcome destinations use the `welcome*ChannelID` fields; dungeon recruitment uses `dungeonChannelID` and `dungeonRoleID`. Leave IDs as strings.
4. Enable the Server Members and Message Content gateway intents for the bot in the Discord Developer Portal. Scouting reads messages and maintains member-linked records.
5. Configure `SCOUT_DB_HOST`, `SCOUT_DB_USER`, `SCOUT_DB_PASSWORD`, and `SCOUT_DB_NAME` for the shared CC-Bot scouting database. Configure standard `DB_HOST`, `DB_USER`, `DB_PASSWORD`, and `DB_NAME` for Revenant storage. Keep `SCOUT_DB_NAME` different from `DB_NAME`. Apply `sql/create_pvp_scout_tables.sql` to the shared scouting database and `sql/create_dungeon_tables.sql` to the Revenant database.
6. Start the bot with `npm start`.

The bot registers guild slash commands when `guildId` is set. Scouting uses only the shared scouting database. Dungeon recruitment uses the Revenant database, with JSON recovery available until it is configured. Other commands do not require MySQL. Keep `.env` private and do not commit it.

## Commands

- `/scout` searches Silver by default. It also offers Gold and Cross Server searches against the shared archive when the database is configured. Revenant ingests reports only from its Silver channel.
- `/scout-review` lets staff review uncertain reports from the Silver channel.
- `/scout-settings` lets staff manage scout lists and Silver reports.
- `/scout-stats` shows scout statistics.
- `/randompvp` looks up sets for up to six Pokémon. Use autocomplete or enter names separated by commas or spaces. Results are private to the command user.

Random PvP cards use Pokémon and item emojis uploaded to the Revenant application when matching names are available. The command still displays readable names if an emoji is missing.

- `/welcome` lets Leaders, Admins, and Officers post a member welcome. New members are welcomed in `welcomeChannelID`; channel references are added when their matching `welcome*ChannelID` value is configured.
- `/send_message` opens the private message and embed builder. Right-click a Revenant-authored message and select **Edit Bot Embed (Officer)** to edit its content and embed.
- `/forlorn`, `/victini`, `/meloetta`, `/hoopa`, and `/xmas_dungeon` create recruitment panels. `/dungeon_reminders` updates reminders for open runs. Set `dungeonChannelID` and, when role pings are needed, `dungeonRoleID`.
- The bot presence displays **Watching Revenant**.

## Configuration files

- `config.json` contains the guild, role, welcome, dungeon, audit, and Silver scouting channel IDs, plus the blocked/ignored channel lists for message editing and logs.
- `.env` contains bot credentials, `SCOUT_DB_*` for the shared scouting database, `DB_*` for Revenant storage, and the database `STORAGE_MODE`.
- `sql/create_pvp_scout_tables.sql` defines the scouting tables used by the bot.
- `sql/create_dungeon_tables.sql` defines the dungeon recruitment storage table.
- `features/random-pvp/randomPvpSets.json` contains the Random PvP set catalog.