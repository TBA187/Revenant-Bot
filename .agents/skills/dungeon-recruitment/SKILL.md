---
name: dungeon-recruitment
description: Architecture, storage behavior, command options, button routing, reminders, and lifecycle tests for Revenant dungeon recruitment.
---

# Dungeon recruitment

## Module map

- `commands/dungeon_recruitment.js` registers `/forlorn`, `/victini`, `/meloetta`, `/hoopa`, `/xmas_dungeon`, and `/dungeon_reminders`.
- `events/dungeonRecruitmentReminder.js` forwards member messages to command modules with `handleMessageCreate`.
- `sql/create_dungeon_tables.sql` defines the MySQL `dungeon_runs` table in the separate Revenant dungeon database. `data/dungeon_runs.json` stores pending and fallback run state.
- `config.json` contains `dungeonChannelID` and `dungeonRoleID`; reminder changes use the configured Admin and Officer role IDs.

## Invariants

- Recruitment creation is restricted to the configured dungeon channel. A missing channel ID disables creation with an actionable reply; role pings are available only when the dungeon role ID is configured.
- Keep all dungeon command names, role layouts, custom IDs, response visibility, allowed mentions, notification destinations, and deadline/reminder timing stable.
- Serialize button changes per run. Persist state before confirming roster changes or notifications, and roll back the in-memory change if saving fails.
- Preserve JSON recovery when MySQL is unavailable. Do not clear pending close operations before the database confirms them. Keep retries bounded and prevent stopped instances from scheduling new work.
- `BotApplication.shutdown()` must call each loaded command's `stop()` once so reminder loops, restore work, and deadline timers are cleaned up.
- Dungeon recruitment uses the standard Revenant `DB_*` connection through `db/db-conn.js`. The shared scouting connection uses `SCOUT_DB_*`; `SCOUT_DB_NAME` must differ from `DB_NAME`, and same-name configuration is rejected. Never pass the shared scouting pool to dungeon or other non-scout features.

## Tests

- `test/dungeonStart.test.js` covers new runs and invalid times.
- `test/dungeonReminderInteractions.test.js` covers reminder permissions, acknowledgement, persistence, and run closure.
- `test/dungeonRecruitmentReliability.test.js` covers queued changes, storage recovery, retries, and shutdown.
- `test/dungeonDatabaseIsolation.test.js` verifies dungeon reads use the standard Revenant pool rather than the shared scouting pool.
- `test/durations.test.js` covers relative time parsing and UTC calendar month handling.

Use temporary file paths and fake clients or databases for storage checks. Do not start the bot against either configured database as an offline test.
