---
name: dungeon-recruitment
description: Architecture, storage behavior, command options, button routing, reminders, and lifecycle tests for Revenant dungeon recruitment.
---

# Dungeon recruitment

## Module map

- `commands/dungeon_recruitment.js` registers `/forlorn`, `/victini`, `/meloetta`, `/hoopa`, `/xmas_dungeon`, and `/dungeon_reminders`.
- `events/dungeonRecruitmentReminder.js` forwards member messages to command modules with `handleMessageCreate`.
- `data/dungeon_runs.json` is the durable local store for active dungeon runs. It is the only dungeon persistence backend.
- `config.json` contains `dungeonChannelID` and `dungeonRoleID`; the bot owner and members with the configured Admin or Officer roles can manage reminders.

## Invariants

- Recruitment creation is restricted to the configured dungeon channel. A missing channel ID disables creation with an actionable reply; role pings are available only when the dungeon role ID is configured.
- Keep all dungeon command names, role layouts, custom IDs, response visibility, allowed mentions, notification destinations, and deadline/reminder timing stable.
- Serialize button changes per run. Persist state before confirming roster changes or notifications, and roll back the in-memory change if saving fails.
- A run is saved before its panel is shown, and it stays open in the storage until its closing message is out, so that the next start can complete both. Only Discord's answer that a message or channel does not exist ends a run; after any other failure the lookup is repeated.
- Persist active run changes to JSON before confirming roster changes or notifications. Preserve corrupt files, surface write failures, and prevent stopped instances from scheduling new work.
- `BotApplication.shutdown()` must call each loaded command's `stop()` once so reminder loops, restore work, and deadline timers are cleaned up.
- Dungeon recruitment does not use a database connection. The shared `SCOUT_DB_*` pool is reserved for scouting and must not be passed to dungeon or other non-scout features.

## Tests

- `test/dungeonStart.test.js` covers new runs and invalid times.
- `test/dungeonReminderInteractions.test.js` covers reminder permissions, acknowledgement, persistence, and run closure.
- `test/dungeonRecruitmentReliability.test.js` covers queued changes, storage recovery, retries, and shutdown.
- `test/dungeonJsonStorage.test.js` verifies dungeon snapshots use local JSON and never access either database pool.
- `test/durations.test.js` covers relative time parsing and UTC calendar month handling.

Use temporary file paths and fake clients for storage checks. Do not connect to the shared scouting database for dungeon persistence tests.
