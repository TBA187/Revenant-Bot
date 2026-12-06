---
name: wire-bot-feature
description: Checklist for wiring a new Revenant feature, store, background task, configuration value, or database table into the app lifecycle.
---

# Wiring a Revenant feature

Use this skill when a feature needs configuration, a store, an event listener, a monitor, a database table, runtime data, or shutdown cleanup. A command that only reads the local Random PvP catalog does not need extra application wiring.

## Configuration and dependencies

- Put Discord guild, channel, and role IDs in `config.json`; keep IDs as strings. Put bot credentials and database connection values in `.env` and `.env.example`, never in JSON tracked by Git. Standard `DB_*` is Revenant storage; only scouting uses shared `SCOUT_DB_*`.
- Create shared services once in `app/createBotApplication.js` and pass them through `commandConfig`. Do not construct database stores or long-lived services inside a command.
- Keep user-facing commands in `commands/`, shared feature code in `features/`, event modules in `events/`, and generic helpers in `utils/`.

## Database and durable files

- Reuse `db/db-conn.js` for Revenant features and the separate `SCOUT_DB_*` pool only for scouting. Parameterize values, preserve transaction and retry behavior, and provide SQL definitions for new tables in `sql/` when needed.
- Do not add a database dependency for a feature that can use static data. Scouting requires MySQL; JSON caches are not a replacement for its archive.
- Store durable recovery state through `utils/jsonFile.js` where appropriate. Do not delete ignored runtime state during routine cleanup.

## Startup, event registration, and shutdown

- Inspect `index.js`, `app/moduleLoader.js`, `app/createBotApplication.js`, and `app/BotApplication.js` before changing startup wiring.
- Use the module loader's existing command and event contracts. Keep helpers outside discovery directories or below the loader's discovery depth.
- Start monitors after the Discord client is ready and the required configuration/database checks pass. Register listeners and background loops once.
- Give every timer, worker, monitor, and listener a bounded shutdown path. Reuse `shutdownSignal`, existing abort helpers, and the `BotApplication.shutdown()` lifecycle.
- Preserve reconnect behavior and ensure an outstanding operation cannot restart work after shutdown.

## Logs and checks

- Follow the existing log format with `[REVENANT LOG]`, redact credentials, and avoid repeated staff alerts for routine retries.
- Syntax-check changed JavaScript, validate configuration JSON, and run relevant existing tests when available. Do not import `index.js` as a smoke test or start the production bot to validate offline wiring.