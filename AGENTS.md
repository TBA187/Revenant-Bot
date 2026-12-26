# Revenant Development Instructions

## Project overview

Revenant is a Discord bot for Pokémon Revolution Online built with Node.js, CommonJS, and discord.js v14. PvP scouting uses MySQL/MariaDB through `mysql2/promise`. Its features include Silver PvP scouting, `/randompvp`, welcome messages, staff bot-message editing, and dungeon recruitment. `/randompvp` reads a local set catalog. Scouting ingests from one Silver channel; Gold, Silver, and Cross Server lookup read published reports from both guilds. The bot is intended to grow with additional guild features over time.

## Development commands

Use Node.js 22 or later (Node.js 24 is recommended). Dependencies and resolved versions are in `package.json` and `package-lock.json`.

- Install dependencies when needed with `npm ci`. Keep `package.json` and `package-lock.json` consistent when intentionally changing dependencies.
- Run the bot with `npm start` or `node index.js`. Startup can register guild commands, connect to Discord and the shared scouting database, and start scouting ingestion. Do not start a production instance for offline checks.
- Run targeted tests with `node --test path/to/test.js` and the full suite with `npm test` when relevant test files are present. `npm test` also makes every fake database answer like MySQL (`scripts/strictTestDatabase.js`).
- Syntax-check changed JavaScript with `node --check path/to/file.js`. Do not import `index.js` as a smoke test because it starts the bot.
- There are no configured lint, build, or typecheck scripts. Do not assume the TypeScript dependency makes this a TypeScript project.
- Keep bot credentials in `.env`. Never print or commit token values, database passwords, or private diagnostic data.

## General rules and project structure

- Preserve existing functionality unless the task changes or removes it. Keep edits focused, avoid unrelated refactoring, and preserve existing work in the working tree.
- Inspect the closest relevant implementation before editing. Reuse established commands, interaction handlers, feature services, stores, builders, and helpers rather than duplicating logic.
- Follow the existing layout: `app/` for application wiring, loading, routing and lifecycle, `commands/` for slash and context-menu commands, `events/` for Discord event handlers, `tasks/` for scheduled notifications, `features/` for feature services, `utils/` for shared helpers, `db/` for database connectivity, `sql/` for schemas, `test/` for automated tests, and `scripts/` for manual utilities. Configuration belongs in `config.json`, `config/`, or the existing environment settings as appropriate.
- Inspect `index.js` and the relevant `app/` modules when changing command loading, event registration, component routing, or lifecycle wiring. Commands are constructed dynamically, and events use existing registration/export contracts. Helpers placed in command or event discovery paths can be loaded as executable modules; keep them in the appropriate utility or feature location.
- Match the surrounding code's formatting and CommonJS exports. Consult official documentation for the installed dependency versions when Node.js, discord.js, MySQL, Sharp, or Tesseract behavior is unclear.
- Add dependencies only with a clear justification. Keep credentials in the existing environment configuration; never commit or expose tokens, passwords, or private diagnostic data.
- Before deleting code, check dynamic loaders, component IDs, callbacks, scheduled jobs, tests, and manual scripts. A static unused-code warning alone does not prove code is unused.

## Consistency across related functionality

- Start with the affected command or feature. Follow its related commands, events, components, services, stores, SQL, and recovery paths where shared behavior could be affected.
- Revenant ingests scouting messages from one configured Silver channel. Do not add a Gold intake channel or server-preference prompt. `/scout` defaults to Silver and keeps Gold, Silver, and Cross Server as search choices; Gold and Cross Server searches read shared database records without starting a Gold ingestor.
- Keep each scouting row's original server identity, source message ID, reply links, dates, and review history. A Cross Server result must continue to show which server supplied each report.
- Scout submissions and staff tools write only to Revenant’s Silver archive. Crow Control staff can moderate Revenant records through their own bot.
- `SCOUT_DB_*` is shared with CC-Bot only for scouting. Revenant has no separate database connection; do not pass the scouting pool into non-scout features. Dungeon recruitment stores active runs in local JSON.
- `/randompvp` reads `features/random-pvp/randomPvpSets.json` and shared Pokémon parsing helpers. It must not depend on MySQL or other bot features to resolve the local catalog.
- Keep welcome and message-builder permissions, channel references, private drafts, and Revenant asset usage aligned with `config.json`. Dungeon recruitment must retain its run locks, JSON recovery, deadline retry behavior, role mention controls, reminders, and shutdown cleanup.
- Preserve meaningful differences in permissions, audiences, state changes, destinations, and retry behavior. Explain an intentional exclusion when a related flow is left unchanged.

## Discord interface and interactions

- Make commands, embeds, buttons, selects, and modals clear for their intended guild members or staff. Keep labels concise and readable on desktop and mobile.
- Preserve the existing Revenant branding, Silver labels, command names, links, and status meanings unless a task changes them.
- Enforce guild, role, channel, and interaction-ownership checks in commands and component callbacks. Use `canUseGuildSettings` where its member and staff rules fit.
- Limit mentions to intended recipients with appropriate `allowedMentions`. Treat player names, imported messages, and external content as untrusted text.
- Acknowledge slow interactions with the existing reply/defer patterns. Autocomplete must respond within Discord's deadline and should use the current cached fallback behavior.
- Preserve stable component IDs and the routing contract in `app/interactionRouter.js`. Old controls must remain compatible where supported or fail clearly without changing unrelated state.
- Handle expired interactions, partial Discord objects, missing channels, and permission failures with actionable feedback that does not expose stack traces or private data.
- Keep `/randompvp` responses ephemeral and within Discord's Components V2 size and component limits.

## JavaScript and asynchronous behavior

- Keep code compatible with the supported Node.js versions and installed dependencies. Validate command, modal, imported JSON, forum, and image inputs at their boundaries.
- Keep Discord snowflakes and other large identifiers as strings across JSON, SQL, maps, and component IDs. Do not convert them to JavaScript `Number` and lose precision.
- Await asynchronous work or attach deliberate error handling. Avoid unhandled promise rejections, overlapping scans, unbounded request batches, and long synchronous work on the Discord event loop.
- Preserve existing queues, locks, in-flight promise sharing, and per-server state. Keep mutable state in the appropriate client, service, store, or session rather than adding unnecessary globals.
- Reuse `utils/abortable.js` and the existing startup/shutdown lifecycle. Preserve abort signals, bounded retries, timeouts, and cleanup. Shutdown must not rearm timers or restart a stopped monitor when an outstanding operation completes.
- Preserve background-task ownership and reconnect behavior. Register listeners and start jobs only once where intended; give new long-lived work a matching stop/cleanup path and wire it into shutdown.
- Follow existing logging, transport, and diagnostic patterns. Preserve credential redaction, incident deduplication, delayed outage alerts, and recovery notifications. Routine reconnects and successful operations should not create repeated staff alerts.

### Dates, times, and timezones

- Use UTC+0 by default for calculations, stored timestamps, fixed schedules, logs, and integrations unless a different timezone is explicitly specified. `index.js` sets `process.env.TZ` from `config.json`'s `botTimezone`, falling back to `Etc/UTC`; honor explicit configured display/calendar behavior without changing the instant represented.
- JavaScript `Date` represents an instant. Prefer explicit UTC or offset-bearing input, `Date.UTC`, UTC accessors, and `toISOString()` where appropriate. Convert known source timezones correctly; do not rely on the host's local timezone or append `Z` to a value without establishing that it is UTC.
- Preserve timestamp units and existing storage contracts: JavaScript timestamps are generally milliseconds, while Discord `<t:...>` timestamps use Unix seconds. Serialize new textual instants as ISO 8601 with `Z` or an explicit UTC offset unless an existing SQL or JSON format requires otherwise.
- For database time changes, check SQL writers, MySQL session timezone, driver conversion, and record readers together. The Node process timezone alone does not establish the database session timezone. Preserve the meaning of older records.
- Label fixed UTC dates and times `UTC` when shown to users. Preserve dynamic Discord timestamps so each viewer sees their local time; do not manually apply a viewer offset or label a localized display as UTC.

## Database and durable state

- PvP scouting is the only feature that uses MySQL, through `db/createDatabaseConnection.js` and `SCOUT_DB_*`. No Revenant-owned database is configured; do not use the scouting pool for non-scout features.
- `STORAGE_MODE=json` disables the scouting connection. Supported non-scout state is kept in feature-specific local files.
- Preserve stable record IDs, statuses, source links, and delivery state in each feature's configured storage. Retries must not duplicate records or external delivery.
- Persist durable local recovery state before relying on later work. Use feature-specific JSON formats and preserve pending operations until their intended actions complete.
- Reuse `utils/jsonFile.js` for applicable JSON reads and writes. Preserve atomic replacement, write-failure handling, and corrupt-file preservation.
- Treat ignored files under `data/` as potentially essential recovery data. Do not delete, reset, or regenerate them during routine cleanup. Avoid editing live state while the bot is running; use temporary paths for checks.
- Both bots use Crow Control’s scouting tables. Revenant verifies the existing tables with SELECT and scopes archive writes to its configured Discord channel and roster writes to its guild.

## Scouting, Random PvP, and OCR

- Preserve scouting source message IDs, reply links, server identity, report dates, and review history. Distinct battles remain distinct records; explicit replies and linked continuations follow the existing merge rules.
- Preserve staff overrides, correction windows, source selection, and review-learning behavior when reports are reparsed or refreshed. Keep uncertain OCR evidence distinguishable from confirmed player or staff input.
- Use the shared OCR queue and helper process in `utils/runtimeMemoryOcr.js`, `utils/ocrProcessWorker.js`, and `utils/ocrProcessEntry.js`. Preserve worker recycling, memory checks, failure recovery, and shutdown behavior.
- Preserve download timeouts, response-size limits, content checks, and URL restrictions. Reuse attachment-refresh helpers for expiring Discord image URLs while preserving staff-selected images and source references.
- Keep `/randompvp` catalog data and attribution intact. Name resolution shares Pokémon species and parsing helpers with scouting; changes to those helpers can affect both features.
- Dungeon recruitment stores active runs only in `data/dungeon_runs.json`. Preserve its lock, recovery, deadline, and shutdown behavior; review the dungeon-recruitment skill before changing it.
- Message-builder sessions are private and role-gated. Preserve attachment validation, confirm-before-publish behavior, stable component IDs, and Revenant branding as described by its skill.
- Keep previews, diagnostics, and manual recovery separate from bot startup. Review dry-run output before applying live repairs or deliveries.

## Writing style, documentation, and comments

- Write added or revised text in clear, natural, professional language. Use plain, specific wording with enough context; avoid robotic phrasing, filler, unnecessary jargon, and overly elaborate explanations.
- Use neutral wording in project text and reports. Avoid first-person language such as "I", "we", "us", "my", and "our". Addressing the user as "you" or "your" is acceptable when helpful.
- This covers bot feedback (error, failure, permission, validation and status replies), logs, code comments and documentation. Never reword content the owner wrote for members, such as welcome and onboarding messages, guides, rules, announcements and greetings, even when it uses "we" or "our".
- The comment rules below apply to comments and docstrings in source, test, script and SQL files, and in `.env.example`.
- Add comments only for useful context that is not obvious from the code: reasoning, constraints, non-obvious behavior, or relevant references. Do not restate self-explanatory operations ("Send the message", "Check if the member is staff"), number the steps of a function, or describe the requested edit, prompt, or conversation.
- Describe the code as it is now. A comment never compares the code with earlier code, names or behavior ("as X was", "no longer", "the earlier code", "from before this rule") and never justifies it against a request or a rejected alternative ("so this button cannot be blue", "instead of adding a queue"). Put such explanations in the task response. Words such as "no longer" or "older" are fine for what happens while the bot runs and for stored data it still reads ("a giveaway that is no longer due", "older records have no review date").
- Keep comments true. When code changes, update or remove every comment that describes it, including option values, numbers, and file, table and function names. A comment that contradicts the code is worse than none.
- Before finishing, reread every comment added or edited. Remove it if it explains a standard project pattern (such as deferring before slow work), explains why the change was made, or would not be needed had the code always been written that way. Keep it if it states a constraint, non-obvious behavior or reference that a maintainer needs.

### Documentation

- Keep `README.md` focused on the overview, setup, configuration, and essential command usage.
- Add operations or recovery guidance only when users need instructions that do not fit in the README. Keep `AGENTS.md` focused on development instructions.
- Put task-specific change summaries, test results, deployment status, and one-time migration steps in the task response, not in general documentation.
- Preserve user edits and removals throughout documentation. Do not restore user-removed details unless explicitly requested.
### Agent skills

- `.agents/skills/<name>/SKILL.md` holds the shared skill text for all AI coding agents. Each `.claude/skills/<name>/SKILL.md` is a pointer to that file with identical `name` and `description` frontmatter; keep the frontmatter in sync and edit only the shared copy's body.
- When a change alters behavior, file locations, commands, tests, configuration, or invariants that a skill describes, update that skill in the same change, even when user documentation stays unchanged. Correct or remove statements that no longer hold, and describe current behavior rather than change history.
- Add a skill, with its pointer, only for a substantial new feature or a recurring multi-step workflow whose details are not evident from the code or this file. Small features and one-off procedures do not need one, and skills must not repeat guidance already in this file or `docs/operations.md`.

## Tests and validation

- Add or update meaningful `node:test` coverage for new logic, regressions, and changed behavior when a relevant test harness exists. Keep tests independent of production Discord, MySQL, and runtime files.
- Syntax-check changed executable JavaScript with `node --check`, and find misspelled names with `node --test test/unknownNames.test.js`. Validate JSON configuration and data files after editing them.
- For Discord changes, review command registration data, labels, permissions, interaction lifecycle, visibility, and existing-message compatibility. Do not imply live Discord behavior was verified unless it was.
- For database and recovery changes, verify failed writes, replay, stable IDs, and duplicate prevention with the available offline checks.
- Do not use production bot credentials or database state for development checks.

## Reporting

- List changed files, what changed, and why. Report check commands and results, skipped checks and reasons, remaining work, and material verification limits. Include equivalence assumptions or intentional exclusions when applicable; keep detail proportional to the task.
- Remove leftover, temporary, compatibility, migration, legacy, or one-time code and scripts, including code that a change makes unused, as soon as they are no longer needed. If any must stay for now, report what it is, why it remains, and when it can be safely removed, for example after a manual database change is confirmed.
- Distinguish local checks from actual Discord, database, forum, or deployment verification. Do not imply the bot was restarted, commands registered, messages delivered, or production behavior verified unless those actions occurred.
