---
name: wire-bot-feature
description: Checklist for wiring a new Revenant feature, store, background task, configuration value, or database table into the app lifecycle.
---

# Wiring a Revenant feature

Use this skill when a feature needs configuration, a store, an event listener, a monitor, a database table, runtime data, or shutdown cleanup. A command that only reads the local Random PvP catalog does not need extra application wiring.

## Configuration and dependencies

- Put Discord guild, channel, and role IDs in `config.json`; keep IDs as strings. Put bot credentials and the shared scouting connection values in `.env` and `.env.example`, never in JSON tracked by Git. Only scouting uses `SCOUT_DB_*`; Revenant has no separate database connection.
- Create shared services once in `app/createBotApplication.js` and pass them through `commandConfig`. Do not construct database stores or long-lived services inside a command.
- Keep user-facing commands in `commands/`, shared feature code in `features/`, event modules in `events/`, and generic helpers in `utils/`.

## Database and durable files

- Use the `SCOUT_DB_*` connection only for PvP scouting. No non-scout Revenant feature should use that pool. Add durable feature state through local JSON where appropriate; the scouting archive requires MySQL. Crow Control owns the scouting schema. Revenant shares the existing tables and verifies them with SELECT.
- Store durable recovery state through `utils/jsonFile.js` where appropriate. Do not delete ignored runtime state during routine cleanup.

## Startup, event registration, and shutdown

- Inspect `index.js`, `app/moduleLoader.js`, `app/createBotApplication.js`, and `app/BotApplication.js` before changing startup wiring.
- Use the module loader's existing command and event contracts. Keep helpers outside discovery directories or below the loader's discovery depth.
- Start monitors after the Discord client is ready and the required configuration/database checks pass. Register listeners and background loops once.
- Give every timer, worker, monitor, and listener a bounded shutdown path. Reuse `shutdownSignal`, existing abort helpers, and the `BotApplication.shutdown()` lifecycle, which lets running commands and events finish (15 seconds, or 5 after a crash), allows 5 seconds for cleanup, then 2 seconds for the database pool, and exits.
- Return or await the work of a listener. `utils/runningWork.js` tracks the promises that client listeners return, so a stop does not wait for anything else.
- An uncaught exception goes to `BotApplication.handleCrash()`, which stops the bot the same way and replaces the process (`utils/crashRestart.js`, `utils/replaceProcess.js`). A failed start and an error while `index.js` loads the bot are repeated the same way. Handle expected failures where they occur.
- A new gateway session, a restart and an outage on Discord's side that withholds the server deliver no earlier events; `onEventsRestored(client, handler)` in `utils/discordGateway.js` calls a handler after the first and the last of them. Work that must not miss any uses `RetryingTask` (`utils/retryingTask.js`), as `events/missedWelcomes.js` does. `utils/lastOnline.js` saves in `data/last_online.json` when events last arrived and keeps the start of a gap until it is caught up.
- The router answers a control that nothing handles, for example after a restart, one second later with "This control has expired".
- Preserve reconnect behavior and ensure an outstanding operation cannot restart work after shutdown.

## Logs and checks

- Follow the existing log format with `[REVENANT LOG]`, redact credentials, and avoid repeated staff alerts for routine retries.
- Syntax-check changed JavaScript, validate configuration JSON, and run relevant existing tests when available. Do not import `index.js` as a smoke test or start the production bot to validate offline wiring.