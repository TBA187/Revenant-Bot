# Revenant Bot

Revenant is a Node.js Discord bot for Pokémon Revolution Online. Its features include Silver PvP scouting, `/randompvp`, welcome messages, staff embed tools, and dungeon recruitment.

## Requirements

- Node.js 22 or later (Node.js 24 is recommended).
- A Discord application and bot token.
- MySQL or MariaDB for PvP scouting. Dungeon recruitment stores active runs in a local JSON file; other non-scout features do not require a database.

## Setup

1. Install dependencies with `npm ci`.
2. Copy `.env.example` to `.env` and set `TOKEN` and `CLIENT_ID`.
3. Set `guildId`, role IDs, and channel IDs in `config.json`. `pvpScoutingChannelID` must be the single Silver scouting channel. Welcome destinations use the `welcome*ChannelID` fields; dungeon recruitment uses `dungeonChannelID` and `dungeonRoleID`. `logChannelID` receives scout audit logs, staff review alerts, and message-builder audit entries; without it, those are skipped. `scoutLanguages` lists the languages scouts write in, primary first (`["es", "en"]`): both are read, the first decides when an English and a Spanish word name different things, and `/scout` shows known scout remarks in the first language. Leave IDs as strings.
4. Enable the Server Members and Message Content gateway intents for the Revenant application under **Bot → Privileged Gateway Intents** in the [Discord Developer Portal](https://discord.com/developers/applications). Server Members supports welcome messages and roster tracking. Message Content supports scouting text and screenshots.
5. Set `STORAGE_MODE=json` to run with local dungeon storage and scouting disabled. To enable scouting, copy Crow Control’s MySQL connection details into `SCOUT_DB_*` and set `STORAGE_MODE=auto`. The bots use the existing scouting tables. Set `revenantScoutingChannelID` in Crow Control to Revenant’s Silver scouting channel ID to enable shared lookup and moderation there.
6. Start the bot with `npm start`.

The bot registers guild slash commands when `guildId` is set. Scouting is the only feature that uses MySQL, through the shared scouting connection. Dungeon recruitment stores active runs in `data/dungeon_runs.json`. Other commands do not require MySQL. Keep `.env` private and do not commit it.

## Hosting limits

FPS.ms installs dependencies with `npm install` on start. Deploy the project files, including `package-lock.json` and `scripts/`, and let npm build `node_modules` on the host. The install hook removes Tesseract’s unused browser bundles.

File logs under `data/logs/` rotate at 4 MiB per active file and retain up to three months, with a 12 MiB total cleanup target. The FPS.ms console continues to show the bot’s current output.

After an unexpected error or a failed start, the bot on Linux restarts itself (Node.js 22.15 or later) and logs the error again at startup. It waits longer after each failure, from 1 second up to 15 minutes, and keeps trying until it runs again. The host sees one running server during this time, so stop the server there before starting a copy anywhere else, even when the bot looks offline in Discord. The host itself can also be down, for example because of a DDoS attack; if the bot stays offline after that, start its server in the FPS.ms panel. When the host stops the bot, it first finishes the commands, clicks and events that it is already handling, for up to 15 seconds. The next start completes dungeon recruitments that were cut off anyway, and open `/send_message` drafts keep working. After a restart or a long connection loss, it welcomes members who joined meanwhile and have no welcome message yet, up to 30 days back.

Memory warnings (80% and 90% of the host's limit), recoveries and a summary 15 minutes after start and every 6 hours appear in the console and log files only. A scout screenshot that Revenant's OCR cannot read, for example because the host ran out of memory, is logged and posted to `logChannelID` without tagging anyone. Crow Control's bot then reads it and Revenant updates the report with its text. This needs Crow Control's bot to have started once with `revenantScoutingChannelID` set, which creates the `pvp_scout_ocr_handoffs` table.

## Commands

- `/scout` searches Silver by default. Silver includes published reports from both guilds. Gold and Cross Server are also available. Reports display their Discord guild of origin. Revenant ingests reports only from its Silver channel. Reports about players who currently hold the Guild Member role in this server are not shown by `/scout`; `/scout-stats` still counts them.
- `/scout-review` lets staff review uncertain reports from the Silver channel.
- `/scout-settings` lets staff manage scout lists and Silver reports.
- `/scout-stats` shows scout statistics for both servers together (Total) or for Crow Control or Revenant alone. The Contributors page can list all contributors, tagged CC or RVNT, or only one server's contributors.
- `/randompvp` looks up sets for up to six Pokémon. Use autocomplete or enter names separated by commas or spaces. Results are private to the command user.

Random PvP cards use Pokémon and item emojis uploaded to the Revenant application when matching names are available. The command still displays readable names if an emoji is missing.

- `/welcome` lets Leaders, Admins, and Officers post a member welcome. New members are welcomed in `welcomeChannelID`; channel references are added when their matching `welcome*ChannelID` value is configured.
- `/send_message` opens the private message and embed builder. Right-click a Revenant-authored message and select **Edit Bot Embed (Officer)** to edit its content and embed.
- `/forlorn`, `/victini`, `/meloetta`, `/hoopa`, and `/xmas_dungeon` create recruitment panels. `/dungeon_reminders` updates reminders for open runs. Set `dungeonChannelID` and, when role pings are needed, `dungeonRoleID`.
- The bot presence displays **Watching Revenant**.

## Configuration files

- `config.json` contains the guild, role, welcome, dungeon, audit, and Silver scouting channel IDs, plus the blocked/ignored channel lists for message editing and logs. Set `tbaUserID` to the owner's Discord user ID to grant access to every command in the configured guild.
- `.env` contains bot credentials, `SCOUT_DB_*` for the shared scouting database, and its `STORAGE_MODE`.
- `features/random-pvp/randomPvpSets.json` contains the Random PvP set catalog.

## Attribution

The bundled Pokémon species data is derived from [Pokémon Showdown's Pokédex](https://github.com/smogon/pokemon-showdown/blob/a5df8274e85b0889bf2a9b3422a08b39732374fc/data/pokedex.ts). Its [license notice](features/pvp-scouting/POKEMON_SHOWDOWN_LICENSE.txt) is included in the repository.

The Spanish move, item, ability and nature names and the Pokémon learnsets are derived from [PokéAPI's data](https://github.com/PokeAPI/pokeapi/tree/5787c890a4d0650e4c624bf1d17e5e7286b4500c/data/v2/csv) (BSD-3-Clause). Its [license notice](features/pvp-scouting/POKEAPI_LICENSE.txt) is included in the repository.
